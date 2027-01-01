// Model Server extension for omp (https://omp.sh — oh-my-pi).
//
// On load, this extension:
//   1. Registers the local model server as an OpenAI-compatible provider
//      named "modelserver", populated from /v1/models.
//   2. Fetches /api/skills with the user's bearer key and registers every
//      enabled skill as an omp tool. Each tool's execute handler proxies to
//      /api/skills/:name/execute, so the 120+ default skills become callable
//      from any conversation.
//
// Required env vars (set before launching `omp`):
//   MODELSERVER_BASE_URL   e.g. https://localhost:3001
//   MODELSERVER_API_KEY    bearer-mode key created in the API Keys tab
//
// Optional:
//   MODELSERVER_INSECURE_TLS=1         accept self-signed certs (default for
//                                      localhost / RFC-1918 addresses)
//   MODELSERVER_INCLUDE_LOCAL_SHADOW=1 also register skills that shadow omp's
//                                      built-in local tools (read_file,
//                                      list_directory, git_status, run_*, …).
//                                      Off by default so omp operates on the
//                                      user's $PWD via its own bash/read/
//                                      edit/write — the modelserver versions
//                                      target /workspace inside the webapp
//                                      container, which is rarely what you
//                                      want when running omp as a CLI agent.
//
// omp is a fork of Pi (pi-coding-agent); "Pi" in the comments below refers to
// the agent runtime both share. The server-side routes keep their /api/pi/*
// names (aliased as /api/omp/*).

import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
// omp resolves `typebox` to its bundled TypeBox shim, so the extension needs no
// node_modules of its own (and no Node/npm on the user's machine).
import { Type } from "typebox";
import * as fs from "fs";
import { StringDecoder } from "string_decoder";
import * as os from "os";
import { spawn, type ChildProcess } from "child_process";
import { basename, dirname, join, resolve as resolvePath } from "path";

// Largest host file the auto-bridge will upload into the server workspace.
const MAX_BRIDGE_BYTES = 1024 * 1024 * 1024;

interface SkillParam {
    [key: string]: string | { type?: string };
}

interface Skill {
    id?: string;
    name: string;
    description?: string;
    systemPrompt?: string;
    parameters?: SkillParam;
    enabled?: boolean;
    code?: string;
}

// A few catalog entries are stubs (no def execute) because the real
// implementation is a chat-side native registered in webapp/services/
// chatTools.js, reachable only via /api/chat/stream. From Pi we route
// around the stub and hit the relevant first-party endpoint directly.
type NativeRoute = {
    method: "GET" | "POST";
    path: string | ((args: any) => string);
    mapBody?: (args: any) => any;
};
const NATIVE_TOOL_ROUTES: Record<string, NativeRoute> = {
    web_search: {
        method: "GET",
        path: (a: any) => {
            const q = encodeURIComponent(String(a?.query ?? a?.q ?? ""));
            const limit = Number(a?.maxResults ?? a?.limit ?? 5);
            const fc = a?.fetchContent === false ? "false" : "true";
            return `/api/search?q=${q}&limit=${limit}&fetchContent=${fc}`;
        }
    },
    playwright_fetch: {
        method: "POST",
        path: "/api/playwright/fetch"
    },
    playwright_interact: {
        method: "POST",
        path: "/api/playwright/interact"
    },
};

interface ModelInfo {
    id: string;
    name?: string;
    context_window?: number;
    // What one request gets on this model itself; context_window can be larger
    // for a model in a two-model pair (the server routes a request that
    // outgrows it to the other model). Absent on older servers.
    served_context_window?: number;
    max_tokens?: number;
}

// __MODELSERVER_BASE_URL__ is replaced by the webapp at serve time
// (/api/pi/extension/modelserver.ts) so the file already knows where
// to phone home even when the user forgets to export the env var.
const SERVER_BAKED_BASE_URL = "__MODELSERVER_BASE_URL__";

// Skills that look like local-cwd ops but actually execute inside the
// webapp container's sandbox — the model would call list_directory and
// see /workspace, not the user's $PWD. Pi already ships built-in tools
// (read, bash, edit, write, search) for local files; skipping these
// keeps the model on Pi's local-file path by default.
//
// Set MODELSERVER_INCLUDE_LOCAL_SHADOW=1 to register these too. Useful
// when running pi on the same box as the modelserver and you actually
// want server-side fs access (e.g. to inspect /workspace artifacts).
const LOCAL_SHADOW_SKILLS = new Set<string>([
    // file r/w
    "read_file", "tail_file", "head_file",
    "create_file", "update_file", "append_to_file", "write_to_file",
    "delete_file", "delete_directory", "create_directory",
    "move_file", "copy_file",
    "list_directory", "search_files",
    "get_file_metadata", "hash_file",
    // edit
    "search_replace_file", "replace_lines",
    // code navigation (server fs)
    "grep_code", "outline_file", "scan_source_files", "analyze_code",
    // shell / exec
    "run_python", "run_node", "run_npm", "run_powershell",
    // git (operates on server-side repos cloned via git_clone_shallow)
    "git_status", "git_diff", "git_log", "git_branch",
    "git_clone_shallow", "git_show_commit", "git_blame",
    "git_file_history", "git_list_tree",
    // archives (server fs)
    "tar_extract", "tar_create", "unzip_file", "zip_files",
    "diff_files",
    // host inventory — server's, not user's
    "system_info", "list_processes", "disk_usage", "get_uptime",
    "list_ports", "list_services", "which_command",
    "get_env_var", "set_env_var",
    // chat-only artifact plumbing
    "make_downloadable", "screenshot", "download_file",
]);

// HOST-FIRST. We do NOT register the server's workspace file tools
// (create_file / append_to_file / read_file / list_directory) for Pi — they
// stay shadowed (LOCAL_SHADOW_SKILLS). The agent's primary filesystem is the
// user's host: it uses Pi's own read/write/edit/bash for all file work. The
// server /workspace exists only for sandbox skills (create_pdf, html_to_pdf,
// transform_image, read_pdf, …), and the auto-bridge moves host files in and
// workspace_get moves outputs back — so the agent never has to touch /workspace
// directly. (Earlier the workspace file tools were registered to assemble a
// contentFile in /workspace; the auto-bridge made that unnecessary and the
// extra tools just made the model treat /workspace as a general FS.)

// Canonical working model, attached to workspace_get (always registered).
const HOST_FIRST_DOCTRINE =
    "[HOST-FIRST WORKING MODEL] You work across TWO filesystems. (1) The user's " +
    "LOCAL HOST is primary — your built-in read / write / edit / ls / grep / bash " +
    "act ONLY here (the current directory, /mnt/c/..., etc.). (2) The model " +
    "server's SANDBOX is a separate machine where the server skills run " +
    "(create_pdf, html_to_pdf, transform_image, read_pdf, read_xlsx, query_sqlite, " +
    "sandbox_bash, …); its files live under /workspace and your built-in tools " +
    "CANNOT see them. Pass real HOST paths to server skills — host files are " +
    "uploaded for you automatically. Use workspace_list to see what the sandbox " +
    "holds, workspace_get(workspacePath, hostPath) to bring a skill's OUTPUT " +
    "(e.g. 'artifacts/<name>') back to the host, and workspace_put(hostPath) to " +
    "push a file in explicitly. The sandbox persists for your whole session.";

// Shorter override prepended to any sandbox skill whose prompt still talks about
// /workspace or create_file (those notes are written for the web chat UI).
const HOST_FIRST_OVERRIDE =
    "[PI: HOST-FIRST] Pass real host file paths to this skill — they are uploaded " +
    "to the sandbox automatically; do NOT use create_file. Inspect the sandbox with " +
    "workspace_list and retrieve output with workspace_get(workspacePath, hostPath). " +
    "The create_file mentions below are for the web chat UI only — ignore them here. " +
    "/workspace paths below refer to the SERVER sandbox, never to your host.\n\n";

// Sandbox skills whose NAME reads like one of Pi's own local tools while they
// actually execute inside the model server's container. "run_bash" sitting next
// to Pi's built-in "bash" is the single most expensive confusion in a long
// session: the agent interleaves the two, sees a file with one and ENOENT with
// the other, decides the filesystem is corrupt, and starts inventing results.
// Registering them under an unmistakable `sandbox_` name puts the target
// filesystem in every call. The server-side skill name (the dispatch path) is
// unchanged, so this is purely what the model sees.
const SANDBOX_TOOL_RENAMES: Record<string, string> = {
    run_bash: "sandbox_bash",
    run_powershell: "sandbox_powershell",
    run_cmd: "sandbox_cmd",
    // Shadowed by default; renamed too so MODELSERVER_INCLUDE_LOCAL_SHADOW=1
    // can't reintroduce the ambiguity.
    run_python: "sandbox_python",
    run_node: "sandbox_node",
    run_npm: "sandbox_npm",
};

// Appended to the description of every registered skill that takes a path
// argument. Systemic on purpose: any skill the operator enables later (skills
// are user-toggleable, and `run_bash` reached this session precisely because it
// was enabled after the fact) gets the disambiguation without a code change.
const SANDBOX_FS_MARKER =
    " [Runs in the MODEL SERVER SANDBOX, not on your machine: its paths are " +
    "/workspace/... on the server. Host paths you pass are uploaded automatically; " +
    "call workspace_list to see what the sandbox already holds.]";

// Stronger wording for the shell family, where picking the wrong one silently
// runs the command on the wrong computer.
const SANDBOX_SHELL_MARKER =
    " [Runs INSIDE the model server's sandbox container — NOT on the user's machine. " +
    "Use it to inspect or manipulate /workspace on the server. To run a command on the " +
    "machine the user is sitting at, use your own built-in bash tool instead.]";

// Param names that denote a filesystem path (mirrors the server's PATH_ARG_NAMES
// policy, which is what decides that an arg gets rewritten into /workspace).
const PATHY_PARAM_RE = /(path|file|dir|directory|folder)s?\d*$/i;

// Pi's own built-in tools. These act on the HOST, always.
const HOST_BUILTIN_TOOLS = new Set([
    "read", "write", "edit", "multiedit", "ls", "grep", "find", "bash",
]);

// Where a Windows drive shows up on a POSIX host, in probe order:
// WSL, cygwin, then git-bash/msys (loosest, tried last).
const WIN_MOUNT_PREFIXES = ["/mnt/", "/cygdrive/", "/"];

/**
 * Resolve a destination path supplied by the model or the user into something
 * this process can actually write to.
 *
 * The failure this closes is silent, which is why it cost a whole session:
 * `fs.writeFileSync("C:\\Users\\me\\Desktop\\r.pdf", buf)` on Linux/WSL does
 * NOT throw. Backslash and colon are legal filename characters on POSIX, so it
 * cheerfully creates a single file literally named `C:\Users\me\Desktop\r.pdf`
 * in the process cwd and returns success. The user is told the report is on
 * their Desktop, finds nothing, and there is no error anywhere to explain it.
 */
export function resolveHostPath(input: string): { path: string; note?: string } {
    let p = String(input || "").trim().replace(/^["']|["']$/g, "");
    if (!p) throw new Error("empty path");

    if (p === "~" || p.startsWith("~/") || p.startsWith("~\\")) {
        p = join(os.homedir(), p.slice(1).replace(/^[\\/]+/, ""));
    }

    // On real Windows a drive-letter path is already correct.
    if (process.platform === "win32") return { path: resolvePath(p) };

    const drive = p.match(/^([A-Za-z]):[\\/]?(.*)$/);
    if (drive) {
        const letter = drive[1].toLowerCase();
        const rest = drive[2].replace(/\\/g, "/").replace(/^\/+/, "");
        for (const prefix of WIN_MOUNT_PREFIXES) {
            const root = `${prefix}${letter}`;
            try {
                if (fs.statSync(root).isDirectory()) {
                    const mapped = rest ? `${root}/${rest}` : root;
                    return { path: mapped, note: `Windows path ${input} resolved to ${mapped}` };
                }
            } catch { /* drive not mounted under this prefix — try the next */ }
        }
        throw new Error(
            `"${input}" is a Windows path, but this machine has no ${letter.toUpperCase()}: drive mounted ` +
            `(checked ${WIN_MOUNT_PREFIXES.map((x) => x + letter).join(", ")}). ` +
            `omp is running on ${process.platform}; give a path that exists here, ` +
            `e.g. ${join(os.homedir(), "Desktop", "file.ext")}. Writing the Windows path verbatim ` +
            `would create one oddly-named file in the current directory instead of delivering it.`
        );
    }

    if (p.includes("\\") && !p.includes("/")) {
        throw new Error(
            `"${input}" looks like a Windows path but carries no drive letter, so it cannot be mapped ` +
            `onto this machine. Use a path valid here, e.g. ${join(os.homedir(), "file.ext")}.`
        );
    }

    return { path: resolvePath(p) };
}

/** Does this path exist on the machine omp is running on? */
export function existsOnHost(p: string): boolean {
    try { fs.statSync(p); return true; } catch { return false; }
}

/**
 * Collect every "/workspace..." reference in a tool's arguments.
 *
 * The trailing boundary matters: devcontainers put real host projects under
 * "/workspaces/<name>", so matching "/workspace" as a prefix would flag — and
 * then block — perfectly valid local paths. Require the next character to end
 * the segment.
 */
export function collectWorkspaceRefs(input: unknown, out: string[] = []): string[] {
    if (typeof input === "string") {
        for (const m of input.matchAll(/(^|[\s"'`=(:,])(\/workspace(?![A-Za-z0-9_.-])(?:\/[^\s"'`;|)&,]*)?)/g)) {
            if (!out.includes(m[2])) out.push(m[2]);
        }
    } else if (Array.isArray(input)) {
        for (const v of input) collectWorkspaceRefs(v, out);
    } else if (input && typeof input === "object") {
        for (const v of Object.values(input)) collectWorkspaceRefs(v, out);
    }
    return out;
}

export function humanBytes(n: number | null | undefined): string {
    if (typeof n !== "number" || !isFinite(n)) return "";
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
    return `${(n / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

interface WorkspaceInventory {
    bucket: string;
    mountPath: string;
    empty: boolean;
    repos: Array<{ path: string; url: string | null; ref: string | null }>;
    files: Array<{ rel: string; size: number | null }>;
    dirs: Array<{ rel: string; fileCount: number; capped: boolean }>;
    truncated: boolean;
}

const MAX_LISTED_WORKSPACE_FILES = 40;

/**
 * The sandbox-state block appended to the system prompt on every turn.
 *
 * Why the system prompt and not a message: pi's compaction summarizes old
 * messages away, and tool results are truncated to 2000 chars before the
 * summarizer even sees them. So everything the agent learned about the sandbox
 * from tool output — which files it uploaded, that /workspace means the server
 * and not the host — is gone after a /compact. That is exactly when a long
 * session starts insisting the workspace was wiped, "re-discovers" a same-named
 * host directory, and reconstructs deliverables from a stale summary instead of
 * re-reading the files that are still sitting there.
 *
 * The system prompt is rebuilt and re-sent on every request, so state stated
 * here survives compaction by construction.
 */
/**
 * THIS MACHINE — the host Pi's own read / write / edit / bash act on.
 *
 * Pi's system prompt names the working directory but never the operating
 * system, and our sandbox doctrine below describes a LINUX /workspace at
 * length. On a Windows host the model therefore drove Git Bash as if it were
 * Linux (measured 2026-10-25: /home/Tay, /root/.ssh, `%APPDATA%` inside bash,
 * the same known_hosts grep three times — 32 calls, no answer). The facts are
 * read once at load, so the block is byte-identical on every request.
 */
export type HostInfo = {
    platform: string; release: string; user: string; home: string;
    shell: "git-bash" | "bash" | "wsl" | "native";
    windowsUsers?: string[]; distro?: string;
};

export function detectHostInfo(): HostInfo {
    const platform = process.platform;
    let user = "";
    try { user = os.userInfo().username; } catch { /* no passwd entry */ }
    const info: HostInfo = { platform, release: os.release(), user, home: os.homedir(), shell: "native" };
    if (platform === "win32") {
        // Same order Pi uses to pick its bash (utils/shell.js): Git Bash in
        // the standard locations, else whatever bash is on PATH.
        const roots = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"]].filter(Boolean) as string[];
        info.shell = roots.some(r => { try { return fs.existsSync(join(r, "Git", "bin", "bash.exe")); } catch { return false; } }) ? "git-bash" : "bash";
    } else if (platform === "linux") {
        try {
            const v = fs.readFileSync("/proc/version", "utf8");
            if (/microsoft|wsl/i.test(v)) {
                info.shell = "wsl";
                try {
                    info.windowsUsers = fs.readdirSync("/mnt/c/Users")
                        .filter(n => !/^(?:Public|Default|Default User|All Users|desktop\.ini|WsiAccount)$/i.test(n)).slice(0, 4);
                } catch { /* C: not mounted */ }
            }
        } catch { /* no /proc */ }
        try {
            const m = /^PRETTY_NAME="?([^"\n]+)"?/m.exec(fs.readFileSync("/etc/os-release", "utf8"));
            if (m) info.distro = m[1];
        } catch { /* minimal image */ }
    }
    return info;
}

export function renderHostBlock(h: HostInfo): string {
    const L: string[] = [];
    L.push("[THIS MACHINE — where your own read / write / edit / ls / grep / bash run]");
    if (h.platform === "win32") {
        const build = Number((h.release.split(".")[2]) || 0);
        const win = build >= 22000 ? "Windows 11" : "Windows 10";
        const posixHome = h.home.replace(/^([A-Za-z]):/, (_m, d) => `/${d.toLowerCase()}`).replace(/\\/g, "/");
        L.push(`${win} (build ${build || h.release})${h.user ? `, user "${h.user}"` : ""}, home ${h.home}.`);
        // omp runs Git Bash when it is installed (its installer sets shellPath),
        // otherwise its own built-in bash-compatible shell.
        L.push(`Your bash tool is ${h.shell === "git-bash" ? "Git Bash (MSYS2)" : "omp's built-in bash-compatible shell"} running ON WINDOWS — this is not a Linux machine:`);
        L.push(`- ${h.home} is ${posixHome} (~ works). Linux paths such as /home, /root, /etc/ssh, /var/log do not exist here; do not probe them.`);
        L.push("- %VAR% is cmd syntax and does NOT expand in bash. Use $USERPROFILE, $APPDATA, $LOCALAPPDATA, $PROGRAMDATA (they hold Windows paths; `cygpath -u \"$APPDATA\"` converts one).");
        L.push("- For PowerShell use the `powershell` tool (script as-is, no bash quoting); never wrap a PowerShell pipeline in `powershell.exe -Command \"…\"` inside bash — bash eats $_ and runs pipes outside the quotes itself.");
        L.push("- Installed software: Store/UWP apps = `Get-AppxPackage | Where-Object { -not $_.IsFramework -and $_.SignatureKind -eq 'Store' }` (Name, Version, PackageFamilyName; -AllUsers needs admin) or `winget list --source msstore`; desktop programs = the Uninstall keys `HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*`, its WOW6432Node twin and HKCU's, or `winget list`.");
        L.push("- Other Windows tools from bash: `reg query`, `cmd //c …`."
            + (h.shell === "git-bash" ? " Git Bash rewrites a /flag into a path — prefix such commands with MSYS_NO_PATHCONV=1, e.g. `MSYS_NO_PATHCONV=1 reg query \"HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run\" /s`." : ""));
        L.push("- Programs keep their settings and history in %APPDATA% (Roaming), %LOCALAPPDATA%, %PROGRAMDATA% and the registry (HKCU\\Software, HKLM\\SOFTWARE), not in dotfiles. Shell history: ~/.bash_history (Git Bash) and $APPDATA/Microsoft/Windows/PowerShell/PSReadLine/ConsoleHost_history.txt (PowerShell). OpenSSH: ~/.ssh and C:\\ProgramData\\ssh.");
    } else if (h.shell === "wsl") {
        const wu = h.windowsUsers && h.windowsUsers.length ? h.windowsUsers.map(u => `/mnt/c/Users/${u}`).join(", ") : "/mnt/c/Users/<name>";
        L.push(`Linux under WSL on a Windows PC${h.distro ? ` (${h.distro})` : ""}${h.user ? `, user "${h.user}"` : ""}, home ${h.home}.`);
        L.push(`- Windows drives are mounted at /mnt/<letter> (C: = /mnt/c). The Windows user profile is ${wu}: Windows programs keep their settings and history THERE (AppData/Roaming, AppData/Local), not in ${h.home}.`);
        L.push("- Windows tools run from this shell: cmd.exe, reg.exe. For PowerShell use the `powershell` tool (script as-is, no bash quoting).");
    } else if (h.platform === "darwin") {
        L.push(`macOS (Darwin ${h.release})${h.user ? `, user "${h.user}"` : ""}, home ${h.home}.`);
        L.push("- Programs keep settings in ~/Library/Application Support and ~/Library/Preferences (`defaults read <domain>`); BSD tools, so GNU-only flags may fail.");
    } else {
        L.push(`${h.distro || `${h.platform} ${h.release}`}${h.user ? `, user "${h.user}"` : ""}, home ${h.home}.`);
    }
    L.push("- A search that came back empty is an answer for that place: look somewhere else instead of re-running it with another spelling.");
    return L.join("\n");
}

/**
 * PREFIX-CACHE SPLIT (don't regress). The block used to be ONE string in the
 * system prompt, inventory included. Pi resends the whole history on every LLM
 * call and llama.cpp (like every server) reuses its KV cache only for the
 * longest common PREFIX of consecutive requests — so any byte that changes at
 * the top of the prompt re-prefills the ENTIRE context. The inventory changes
 * whenever a file is written (sizes, counts, new names), and the
 * "just compacted" note flips on for one turn and off again — each flip cost a
 * full re-prefill (measured: ~75 s on a 99k-token Pi context at ~1k tok/s).
 *
 * Now the STATIC doctrine (what the sandbox is, how to reach it, the host
 * /workspace warning) stays in the system prompt, byte-identical every turn,
 * and the VOLATILE inventory listing rides in the LATEST USER MESSAGE via the
 * `context` hook (frozen per turn — see below), where a change only re-prefills
 * the current turn. Survives compaction exactly as before: the doctrine is in
 * the system prompt, and the listing is re-attached on every call.
 */
export function renderSandboxStaticBlock(opts: { hostHasWorkspaceDir: boolean }): string {
    const L: string[] = [];
    L.push("[MODEL SERVER SANDBOX]");
    L.push(
        "This is a SECOND filesystem, separate from the host that your built-in " +
        "read / write / edit / ls / grep / bash act on. It belongs to your API key and " +
        "PERSISTS for the whole session: across turns, across compaction, across restarts. " +
        "Its CURRENT contents are listed at the end of the latest user message under " +
        "\"[MODEL SERVER SANDBOX — live inventory]\"; that listing is re-read every turn."
    );
    L.push("");
    L.push("Reaching it:");
    L.push("  workspace_list()                    re-read the inventory");
    L.push("  workspace_get(wsPath, hostPath)     copy sandbox -> host (deliver a result)");
    L.push("  workspace_put(hostPath[, wsPath])   copy host -> sandbox (also automatic whenever");
    L.push("                                      you pass a host path to a server skill)");
    L.push(
        "  server skills (read_pdf, create_pdf, sandbox_bash, query_sqlite, …) see these paths directly."
    );
    L.push(
        "Your OWN read / write / edit / ls / grep / bash CANNOT see any of it — they run on the host. " +
        "A /workspace path handed to one of them is a bug, not a missing file."
    );
    L.push(
        "Server skills have a time limit. If one times out, or you expect a long job such as a large " +
        "download, pass timeoutSeconds (up to 1800) to give it longer; a timeout does not mean the tool is broken."
    );
    if (opts.hostHasWorkspaceDir) {
        L.push("");
        L.push(
            "WARNING: this host ALSO has a directory literally named /workspace. It is a DIFFERENT " +
            "directory with different contents from the sandbox. Listing it with your own bash " +
            "tells you nothing about the sandbox — the two are unrelated despite the identical path."
        );
    }
    return L.join("\n");
}

export function renderSandboxInventoryBlock(
    inv: WorkspaceInventory | null,
    opts: { justCompacted: boolean; unreachable: boolean }
): string {
    const L: string[] = [];
    L.push("[MODEL SERVER SANDBOX — live inventory]");
    if (opts.justCompacted) {
        L.push(
            "NOTE: the conversation was just compacted. Older tool output is no longer in your " +
            "context, but the sandbox itself was untouched — everything listed below is still on " +
            "disk. Do not conclude that files were lost, and do not rebuild a deliverable from " +
            "remembered/summarized content: re-read the real files with the server skills."
        );
    }

    if (opts.unreachable) {
        L.push(
            "The inventory could not be refreshed this turn (the model server did not answer). " +
            "Treat the listing below as possibly stale and re-check with workspace_list before " +
            "concluding anything about what the sandbox contains."
        );
    }

    if (inv) {
        L.push("");
        L.push(`Bucket ${inv.bucket}, mounted at ${inv.mountPath} inside every server skill.`);
        if (inv.empty) {
            L.push("The sandbox is currently EMPTY — nothing has been uploaded or generated yet.");
        } else {
            const rows: string[] = [];
            for (const r of inv.repos) {
                rows.push(`  ${r.path}/  (git repo${r.url ? ` — ${r.url}` : ""}${r.ref ? ` @ ${r.ref}` : ""})`);
            }
            for (const d of inv.dirs) {
                rows.push(`  ${d.rel}/  (${d.fileCount}${d.capped ? "+" : ""} files)`);
            }
            for (const f of inv.files) {
                const sz = humanBytes(f.size);
                rows.push(`  ${f.rel}${sz ? `  ${sz}` : ""}`);
            }
            const shown = rows.slice(0, MAX_LISTED_WORKSPACE_FILES);
            const hidden = rows.length - shown.length;
            L.push(`Contents of ${inv.mountPath} (${rows.length}${inv.truncated ? "+" : ""} entries):`);
            L.push(...shown);
            if (hidden > 0) L.push(`  …and ${hidden} more — call workspace_list for the full listing.`);
            if (inv.truncated) L.push("  (server-side listing was truncated; workspace_list can show more)");
        }
    } else {
        L.push("(no inventory available — call workspace_list to read the sandbox)");
    }
    L.push("(Server skills see these paths directly; your own read/write/bash cannot — see the system prompt.)");
    return L.join("\n");
}

/** Back-compat: the old single-block renderer (static doctrine + inventory). */
export function renderSandboxStateBlock(
    inv: WorkspaceInventory | null,
    opts: { hostHasWorkspaceDir: boolean; justCompacted: boolean; unreachable: boolean }
): string {
    return renderSandboxStaticBlock({ hostHasWorkspaceDir: opts.hostHasWorkspaceDir }) + "\n\n" +
        renderSandboxInventoryBlock(inv, { justCompacted: opts.justCompacted, unreachable: opts.unreachable });
}

/**
 * Append `text` to the LAST user message of a Pi `context` snapshot (a deep
 * copy — safe to mutate). Returns true when it found one. Pi user messages are
 * `{ role: "user", content: string | (TextContent | ImageContent)[] }`.
 */
export function appendToLatestUserMessage(messages: any[], text: string): boolean {
    for (let i = messages.length - 1; i >= 0; i--) {
        const m = messages[i];
        if (!m || m.role !== "user") continue;
        if (typeof m.content === "string") {
            m.content = `${m.content}\n\n${text}`;
            return true;
        }
        if (Array.isArray(m.content)) {
            m.content = [...m.content, { type: "text", text: `\n\n${text}` }];
            return true;
        }
        return false;
    }
    return false;
}

// omp registers extension tools as "discoverable" by default: they leave the
// request's tools array and are reached through its `xd://` read/write device
// protocol. Local models do not drive that protocol (measured: the two-model
// handover tools never reached the server), and this catalog is already
// budgeted to the model's window — so every tool here stays top-level.
function withEssentialTools(api: ExtensionAPI): ExtensionAPI {
    return new Proxy(api as any, {
        get(target, prop) {
            if (prop === "registerTool") {
                return (def: any) => target.registerTool({ loadMode: "essential", ...def });
            }
            const value = target[prop];
            return typeof value === "function" ? value.bind(target) : value;
        },
    }) as ExtensionAPI;
}

export default async function (ompApi: ExtensionAPI) {
    const pi = withEssentialTools(ompApi);
    const baseUrl = (process.env.MODELSERVER_BASE_URL || SERVER_BAKED_BASE_URL).replace(/\/+$/, "");
    const apiKey = process.env.MODELSERVER_API_KEY;

    // Interactive shell sessions (ssh_connect / shell_open / shell_exec /
    // shell_send / shell_read / shell_close / shell_list). Purely local —
    // register FIRST so they work even when the server is unreachable or
    // the API key is missing.
    registerInteractiveShellTools(pi);
    registerPowerShellTool(pi);
    registerLoopGuard(pi);

    if (!apiKey) {
        console.warn("[modelserver] MODELSERVER_API_KEY not set; skill catalog and provider registration skipped.");
        return;
    }

    const insecure = process.env.MODELSERVER_INSECURE_TLS === "1"
        || isPrivateOrLoopbackUrl(baseUrl);

    if (insecure && process.env.NODE_TLS_REJECT_UNAUTHORIZED !== "0") {
        process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
    }

    const authedFetch = (path: string, init: RequestInit = {}) => fetch(`${baseUrl}${path}`, {
        ...init,
        headers: {
            "Authorization": `Bearer ${apiKey}`,
            ...(init.body ? { "Content-Type": "application/json" } : {}),
            ...(init.headers || {})
        }
    });

    registerSubagentCapacityGuard(pi, authedFetch);

    // ---- live sandbox state (the anti-compaction machinery) -----------------
    // Everything the agent learns about the sandbox arrives as tool OUTPUT, and
    // tool output is what compaction throws away first (results are truncated to
    // 2000 chars before the summarizer even reads them). So a long session
    // reliably reaches a point where the agent still has filenames but no longer
    // knows they live on the server — it probes them with its own host tools,
    // gets ENOENT, decides the workspace was wiped, and starts fabricating.
    //
    // Fix: restate the sandbox in the SYSTEM PROMPT every turn. Pi writes a
    // before_agent_start override into agent.state.systemPrompt, which is re-sent
    // on every LLM call for that turn — including calls after a mid-turn
    // auto-compaction — so this state cannot be summarized away.
    const INVENTORY_TTL_MS = 5000;
    const INVENTORY_TIMEOUT_MS = 4000;
    let inventoryCache: { at: number; inv: WorkspaceInventory | null } | null = null;
    let lastGoodInventory: WorkspaceInventory | null = null;
    let justCompacted = false;

    // Does the HOST have its own directory called /workspace? If so the agent can
    // list it with its own bash, get a completely different set of files, and
    // "confirm" that the sandbox lost everything. Cheap to detect, worth warning
    // about explicitly.
    const hostHasWorkspaceDir = (() => {
        try { return fs.statSync("/workspace").isDirectory(); } catch { return false; }
    })();

    const invalidateWorkspaceInventory = () => { inventoryCache = null; };

    const fetchWorkspaceInventory = async (): Promise<WorkspaceInventory | null> => {
        const now = Date.now();
        if (inventoryCache && now - inventoryCache.at < INVENTORY_TTL_MS) return inventoryCache.inv;
        let inv: WorkspaceInventory | null = null;
        try {
            const ac = new AbortController();
            const timer = setTimeout(() => ac.abort(), INVENTORY_TIMEOUT_MS);
            try {
                const r = await authedFetch("/api/agent-workspaces/inventory?maxEntries=80", { signal: ac.signal });
                if (r.ok) inv = await r.json() as WorkspaceInventory;
            } finally { clearTimeout(timer); }
        } catch { /* server down / slow — fall back to last known good */ }
        if (inv) lastGoodInventory = inv;
        inventoryCache = { at: now, inv };
        return inv;
    };

    // The inventory block is rendered ONCE per turn and reused verbatim for
    // every LLM call of that turn (tool rounds), so the prompt prefix — system
    // prompt + history + the user message carrying the listing — stays
    // byte-identical across rounds and the server's KV cache keeps hitting.
    // Mid-turn writes are visible to the agent through the tool results
    // anyway; the listing refreshes at the next turn (or right after a
    // compaction, when the history was rewritten regardless).
    let turnInventoryBlock: string | null = null;
    const renderTurnInventoryBlock = async (): Promise<string> => {
        const inv = await fetchWorkspaceInventory();
        return renderSandboxInventoryBlock(inv || lastGoodInventory, {
            justCompacted,
            unreachable: !inv,
        });
    };
    let hostBlock = "";
    try { hostBlock = renderHostBlock(detectHostInfo()) + "\n\n"; } catch (e) { console.error("[modelserver] host detection failed:", (e as Error).message); }
    const staticSandboxBlock = hostBlock + renderSandboxStaticBlock({ hostHasWorkspaceDir });

    // Never let a slow or broken server break the user's turn: on any failure the
    // block is simply omitted for that turn. The system-prompt part is STATIC
    // (same bytes every turn — see renderSandboxStaticBlock).
    pi.on("before_agent_start", async (event: any) => {
        try {
            turnInventoryBlock = await renderTurnInventoryBlock();
            justCompacted = false;
            // omp hands the system prompt over as an array of sections (Pi used a
            // single string); append ours as one more section either way.
            return Array.isArray(event.systemPrompt)
                ? { systemPrompt: [...event.systemPrompt, staticSandboxBlock] }
                : { systemPrompt: `${event.systemPrompt}\n\n${staticSandboxBlock}` };
        } catch (e) {
            console.error("[modelserver] sandbox state injection failed:", (e as Error).message);
            return undefined;
        }
    });

    // Attach the (per-turn frozen) inventory listing to the latest user message
    // of every LLM call. event.messages is a deep copy, so the session itself is
    // never modified and the user never sees the listing in their transcript.
    pi.on("context", async (event: any) => {
        try {
            if (!Array.isArray(event?.messages) || !event.messages.length) return undefined;
            if (turnInventoryBlock == null) {
                // First call after a compaction (or a run that skipped
                // before_agent_start): render now, then freeze for the turn.
                turnInventoryBlock = await renderTurnInventoryBlock();
                justCompacted = false;
            }
            const messages = event.messages;
            if (!appendToLatestUserMessage(messages, turnInventoryBlock)) return undefined;
            return { messages };
        } catch (e) {
            console.error("[modelserver] sandbox inventory attach failed:", (e as Error).message);
            return undefined;
        }
    });

    // Compaction is precisely when the agent loses the thread. Re-read the
    // inventory and flag the next block so it says, in as many words, that
    // the sandbox was not touched. The history was just rewritten, so the
    // re-render costs nothing extra cache-wise.
    pi.on("session_compact", () => {
        justCompacted = true;
        turnInventoryBlock = null;
        invalidateWorkspaceInventory();
        // Prewarm: fetch the fresh inventory NOW (fire-and-forget) so the
        // next call's block reflects post-compaction reality without
        // spending its 4s fetch window — the first call after a compaction
        // is exactly when the agent most needs an accurate, fast listing.
        void fetchWorkspaceInventory().catch(() => { /* next call falls back */ });
    });

    // ---- host <-> server-workspace bridge -----------------------------------
    // Pi lives on the user's machine; the model server's skills (read_pdf,
    // create_pdf, transform_image, …) run in a sandbox whose /workspace is a
    // DIFFERENT filesystem. Without a bridge the agent can't feed a host file
    // to a server skill (it just gets "file not found" because the server
    // rewrites the path to /workspace/<basename>). These helpers carry bytes
    // across: upload pushes a host file into the caller's agent-<keyId> bucket
    // (so the very next skill call sees it at /workspace/<basename>); download
    // pulls a workspace file back out to the host.
    const uploadHostFileToWorkspace = async (hostPath: string, destRel?: string): Promise<string> => {
        const rel = (destRel || basename(hostPath)).replace(/^\/workspace\/?/, "").replace(/^\/+/, "");
        const buf = fs.readFileSync(hostPath);
        const r = await fetch(`${baseUrl}/api/agent-workspaces/file?path=${encodeURIComponent(rel)}`, {
            method: "POST",
            headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/octet-stream" },
            body: buf,
        });
        if (!r.ok) {
            let msg = `HTTP ${r.status}`;
            try { const j = await r.json() as any; if (j?.error) msg = j.error; } catch { /* keep status */ }
            throw new Error(`workspace upload failed: ${msg}`);
        }
        invalidateWorkspaceInventory();
        return rel;
    };

    // Heuristic: a string that names an existing host FILE, small enough to
    // ship. Gate purely on real host existence (fs.statSync) so ordinary string
    // args are never touched. We intentionally do NOT exclude "/workspace/..."
    // paths: Pi's own write tool can create a host file under a /workspace dir
    // (e.g. /workspace/artifacts/foo.html), and the agent then passes that path
    // to a server skill — the server's /workspace is a different filesystem, so
    // that file must still be uploaded. A path that's only in the SERVER
    // workspace (created via create_file) simply won't exist on the host, so
    // statSync fails and we leave it alone.
    const isBridgeableHostFile = (v: unknown): v is string => {
        if (typeof v !== "string" || !v) return false;
        if (!(v.includes("/") || v.includes("\\") || /^[A-Za-z]:/.test(v))) return false;
        try {
            const st = fs.statSync(v);
            return st.isFile() && st.size > 0 && st.size <= MAX_BRIDGE_BYTES;
        } catch { return false; }
    };

    // Transparently upload any host-file path argument to the workspace and
    // rewrite the arg to the ABSOLUTE /workspace/<basename>, so the agent can
    // pass real host paths to server skills and have them Just Work. Absolute
    // is required because some skills resolve the path literally (html_to_pdf
    // does os.path.exists(htmlPath) with no /workspace join); absolute also
    // works for create_pdf's contentFile and for PATH_ARG_NAMES rewriting.
    // Best-effort: on any failure the original arg is left untouched.
    const autoBridgeHostFiles = async (args: any): Promise<any> => {
        if (!args || typeof args !== "object" || Array.isArray(args)) return args;
        let out: Record<string, unknown> | null = null;
        for (const [k, v] of Object.entries(args)) {
            if (!isBridgeableHostFile(v)) continue;
            try {
                const base = await uploadHostFileToWorkspace(v);
                if (!out) out = { ...args };
                out[k] = "/workspace/" + base;
                console.error(`[modelserver] auto-bridged host file ${v} -> /workspace/${base}`);
            } catch (e) {
                console.error(`[modelserver] auto-bridge failed for ${v}:`, (e as Error).message);
            }
        }
        return out || args;
    };

    // ---- cross-filesystem guardrails ----------------------------------------
    // Handing a /workspace path to one of Pi's OWN tools is the concrete symptom
    // of the two-filesystem confusion. Left alone it yields a bare ENOENT, which
    // teaches the model nothing: in the session that motivated this work the
    // agent reissued that same class of call dozens of times — rotating between
    // read, bash, python and back — before concluding the files were gone and
    // writing a report from a stale summary. Replace the useless error with one
    // that names the tool that CAN reach the path.

    // Unreachable = neither the path nor its parent exists here. The parent check
    // matters: when the host has its own /workspace, writing a NEW file under it
    // is perfectly legitimate and must not be blocked.
    const unreachableOnHost = (p: string) => !existsOnHost(p) && !existsOnHost(dirname(p));

    const sandboxRedirectHint = (refs: string[]): string => {
        const inv = lastGoodInventory;
        const L: string[] = [];
        L.push(
            `${refs.join(", ")} ${refs.length > 1 ? "are paths" : "is a path"} in the MODEL SERVER ` +
            `SANDBOX, which is a different machine from the one you are running on. Your built-in ` +
            `read / write / edit / ls / grep / bash only see this host, so they will never find it.`
        );
        const wanted = refs.map((r) => r.replace(/^\/workspace\/?/, "")).filter(Boolean);
        const known = inv && !inv.empty
            ? wanted.filter((w) => inv.files.some((f) => f.rel === w || basename(f.rel) === basename(w)))
            : [];
        if (known.length) {
            L.push(`The sandbox does currently contain: ${known.join(", ")} — the file exists, you are just asking the wrong machine.`);
        }
        L.push("Use instead:");
        L.push("  workspace_list()                      see what the sandbox holds");
        L.push("  workspace_get(wsPath, hostPath)       copy it here, then use your own tools");
        L.push("  read_pdf / read_xlsx / sandbox_bash / … read it in place, on the server");
        return L.join("\n");
    };

    pi.on("tool_call", (event: any) => {
        try {
            if (!HOST_BUILTIN_TOOLS.has(event.toolName)) return;
            // bash commands are compound ("cd /workspace && ..."); blocking one
            // outright is too blunt, so it gets an explanatory note on the result.
            if (event.toolName === "bash") return;
            const refs = collectWorkspaceRefs(event.input).filter(unreachableOnHost);
            if (!refs.length) return;
            return { block: true, reason: sandboxRedirectHint(refs) };
        } catch { return; }
    });

    // When the host has its own /workspace the call SUCCEEDS and returns a
    // different directory's contents — the worst case, because it looks like
    // proof that the sandbox changed. Annotate the result so the agent cannot
    // mistake one for the other.
    pi.on("tool_result", (event: any) => {
        try {
            if (!hostHasWorkspaceDir) return;
            if (!HOST_BUILTIN_TOOLS.has(event.toolName)) return;
            if (!collectWorkspaceRefs(event.input).length) return;
            const inv = lastGoodInventory;
            const note =
                `[modelserver] This is the /workspace directory on the LOCAL HOST. It is NOT the ` +
                `model server sandbox, which has its own unrelated /workspace` +
                (inv && !inv.empty ? ` (bucket ${inv.bucket}, ${inv.files.length} file(s) — call workspace_list)` : "") +
                `. What you see above says nothing about what the sandbox contains.`;
            return { content: [...(event.content || []), { type: "text", text: note }] };
        } catch { return; }
    });

    // Smallest context window across every model this server advertises —
    // the tool catalog must fit in it, because Pi sends one catalog whichever
    // model the user picks. Infinity until /v1/models answers.
    let smallestContextWindow = Infinity;

    // 1) Register the model server as an OpenAI-compatible provider.
    try {
        // The header tells the server this is Pi, which compacts against the
        // advertised window: for a two-model pair that is the window the pair
        // can serve, not the fast model's own slot.
        const r = await authedFetch("/v1/models", { headers: { "X-Modelserver-Client": "omp-extension" } });
        if (r.ok) {
            const payload = await r.json() as { data?: ModelInfo[] };
            const served = new Map<string, number>();
            for (const m of payload.data || []) {
                const w = Number(m.served_context_window ?? m.context_window);
                if (Number.isFinite(w) && w > 0) served.set(/^\/models\/([^/]+)\//.exec(m.id)?.[1] || m.id, w);
            }
            // llama.cpp advertises its model FILE PATH as the id
            // (/models/<name>/<file>.gguf); the server routes the bare <name>
            // just as well, and `--model modelserver/<name>` is what a person
            // types. sglang ids (HF repo ids) and `auto` pass through.
            const friendlyId = (id: string) => /^\/models\/([^/]+)\//.exec(id)?.[1] || id;
            const models = (payload.data || []).map((m) => ({
                id: friendlyId(m.id),
                name: m.name ?? friendlyId(m.id),
                // Declared as a thinking model so omp SENDS its thinking level
                // (with `reasoning: false` omp dropped --thinking entirely and
                // every request ran at the template default, i.e. thinking ON).
                // "chat-template" = the switch rides chat_template_kwargs
                // (enable_thinking / reasoning_effort), which llama.cpp, Strata,
                // SGLang and vLLM all read; templates ignore kwargs they do not
                // declare, and the server maps the effort to the levels the
                // model's template offers.
                reasoning: process.env.MODELSERVER_REASONING === "0" ? false : true,
                compat: { thinkingFormat: "chat-template" },
                input: ["text"] as const,
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
                contextWindow: m.context_window ?? 32768,
                maxTokens: m.max_tokens ?? 4096
            }));
            // The tool catalog below has to fit in whatever model the user
            // points Pi at, and Pi sends the SAME catalog whichever one that
            // is — so budget against the SMALLEST window on offer.
            for (const m of models) {
                const w = Number(served.get(m.id) ?? m.contextWindow);
                if (Number.isFinite(w) && w > 0) smallestContextWindow = Math.min(smallestContextWindow, w);
            }
            (pi as any).registerProvider("modelserver", {
                baseUrl: `${baseUrl}/v1`,
                // omp resolves `apiKey` as: `!cmd` → command output, else an
                // environment variable of EXACTLY that name, else the literal
                // text. (Pi wanted "$MODELSERVER_API_KEY"; under omp that
                // `$` form would be sent verbatim and every call 401s.)
                apiKey: "MODELSERVER_API_KEY",
                api: "openai-completions",
                // Tells the server this client runs its own loop guard (it can
                // time each call; the server cannot), so the server only steps
                // in once a repeat has already been blocked here.
                ...(process.env.MODELSERVER_LOOP_GUARD === "0" ? {} : { headers: { "X-Modelserver-Loop-Guard": "1" } }),
                models
            });
        } else {
            console.warn(`[modelserver] /v1/models returned ${r.status}; provider not registered.`);
        }
    } catch (e) {
        console.error("[modelserver] failed to register provider:", e);
    }

    // ---- compaction on the fast model ----------------------------------------
    // Pi's own compaction summarizes with the session's model, from scratch,
    // with that model's reasoning on, while the agent waits. Instead:
    //   1. While the lead works, the older part of the session is summarized in
    //      the BACKGROUND on a model with a free slot (never the one the agent is
    //      working on — the server enforces that), and kept up to date as the
    //      session grows (a rolling summary).
    //   2. When Pi compacts, only the messages the background summary has not
    //      covered yet are summarized (usually a few), plus the split-turn
    //      prefix IN PARALLEL — on the fastest free model, thinking off,
    //      chunked to that model's window (POST /api/pi/summarize).
    // Same summary format as Pi's. Any failure falls back to Pi's own
    // compaction. MODELSERVER_COMPACTION=0 turns all of this off;
    // MODELSERVER_PRESUMMARIZE_AT (default 0.5) is the fraction of Pi's
    // compaction threshold at which background summarizing starts.
    if (process.env.MODELSERVER_COMPACTION !== "0") {
        try {
            let piSerialize: ((msgs: any[]) => string) | null = null;
            try {
                const mod: any = await import("@oh-my-pi/pi-coding-agent");
                if (typeof mod?.serializeConversation === "function" && typeof mod?.convertToLlm === "function") {
                    piSerialize = (msgs: any[]) => mod.serializeConversation(mod.convertToLlm(msgs));
                }
            } catch { /* not exported by this omp build: use the local serializer */ }
            const textOf = (c: any): string => typeof c === "string" ? c
                : Array.isArray(c) ? c.filter((p: any) => p && p.type === "text").map((p: any) => p.text || "").join("\n") : "";
            // Mirrors Pi's serializeConversation (tool results cut to 2000 chars).
            const localSerialize = (msgs: any[]): string => {
                const out: string[] = [];
                for (const m of msgs) {
                    if (!m) continue;
                    if (m.role === "assistant" && Array.isArray(m.content)) {
                        const think = m.content.filter((b: any) => b?.type === "thinking").map((b: any) => b.thinking || "");
                        const text = textOf(m.content);
                        const calls = m.content.filter((b: any) => b?.type === "toolCall")
                            .map((b: any) => `${b.name}(${Object.entries(b.arguments || {}).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(", ")})`);
                        if (think.length) out.push(`[Assistant thinking]: ${think.join("\n")}`);
                        if (text) out.push(`[Assistant]: ${text}`);
                        if (calls.length) out.push(`[Assistant tool calls]: ${calls.join("; ")}`);
                    } else if (m.role === "toolResult") {
                        const t = textOf(m.content);
                        if (t) out.push(`[Tool result]: ${t.length > 2000 ? `${t.slice(0, 2000)}\n\n[... ${t.length - 2000} more characters truncated]` : t}`);
                    } else if (m.role === "bashExecution") {
                        out.push(`[User]: ran \`${m.command || ""}\`${m.output ? `\n${String(m.output).slice(0, 2000)}` : ""}`);
                    } else if (m.role === "compactionSummary" || m.role === "branchSummary") {
                        if (m.summary) out.push(`[User]: (summary of earlier work)\n${m.summary}`);
                    } else {
                        const t = textOf(m.content);
                        if (t) out.push(`[User]: ${t}`);
                    }
                }
                return out.join("\n\n");
            };
            const serialize = (msgs: any[]): string => {
                if (piSerialize) { try { return piSerialize(msgs); } catch { /* fall through */ } }
                return localSerialize(msgs);
            };
            const msgKey = (m: any): string => `${m?.role}|${m?.timestamp ?? ""}|${m?.toolCallId ?? m?.id ?? ""}`;
            const msgChars = (m: any): number => {
                try { return JSON.stringify(m?.content ?? m?.summary ?? "").length; } catch { return 0; }
            };

            type Summarized = { summary: string; model: string; seconds: number };
            const summarizeRemote = async (body: any, signal?: AbortSignal): Promise<Summarized> => {
                const r = await authedFetch("/api/omp/summarize", { method: "POST", body: JSON.stringify(body), signal });
                const data: any = await r.json().catch(() => ({}));
                if (!r.ok || typeof data?.summary !== "string" || !data.summary.trim()) {
                    const err: any = new Error(data?.error || `HTTP ${r.status}`);
                    err.status = r.status;
                    throw err;
                }
                return { summary: data.summary, model: String(data.model || ""), seconds: Number(data.seconds) || 0 };
            };

            // Under omp's 30 s limit for an extension handler (see session_before_compact).
            const COMPACT_BUDGET_MS = Math.min(28000, Math.max(5000, Number(process.env.MODELSERVER_COMPACT_BUDGET_MS) || 24000));
            const PRESUMMARIZE_AT = Math.min(0.95, Math.max(0.1, Number(process.env.MODELSERVER_PRESUMMARIZE_AT) || 0.5));
            // Below this much new (serialized) text a background update is not
            // worth a model call: Pi's own compaction of it takes seconds anyway.
            const BG_MIN_NEW_CHARS = Math.max(1000, Number(process.env.MODELSERVER_PRESUMMARIZE_MIN_CHARS) || 20000);
            // omp's compaction trigger, mirrored from its resolveThresholdTokens:
            // an explicit thresholdTokens wins, then thresholdPercent of the
            // window, else window − reserve (reserve = reserveTokens, default
            // 16384, never under 15% of the window). The real settings arrive
            // with every compaction (preparation.settings); until the first one
            // the defaults apply (config.yml is YAML — not worth a parser here).
            let settings: { reserveTokens?: number; keepRecentTokens: number; thresholdPercent?: number; thresholdTokens?: number } = { keepRecentTokens: 20000 };
            const compactionThreshold = (window: number): number => {
                const t = Number(settings.thresholdTokens);
                if (Number.isFinite(t) && t > 0 && t < window) return t;
                const pct = Number(settings.thresholdPercent);
                if (Number.isFinite(pct) && pct > 0 && pct <= 100) return Math.floor(window * pct / 100);
                const reserve = Math.max(Number(settings.reserveTokens) || 16384, Math.floor(window * 0.15));
                return window - reserve;
            };
            // The rolling background summary: `summary` covers `keys` (the
            // session's messages after the last compaction, in order) on top of
            // `base` (that compaction's summary).
            let bg: { base: string | undefined; keys: string[]; summary: string; model: string } | null = null;
            let bgRun: Promise<void> | null = null;
            let bgPauseUntil = 0;
            let compactions = 0;

            // The session as the model sees it: the last compaction's summary
            // plus the messages from its first kept entry on. omp exposes the
            // branch as entries (root → leaf); a compaction entry names the
            // first entry it kept, which sits EARLIER in the branch.
            const sessionMessages = (ctx: any): { base: string | undefined; msgs: any[] } | null => {
                const sm = ctx?.sessionManager;
                if (!sm || typeof sm.getBranch !== "function") return null;
                const entries = sm.getBranch();
                if (!Array.isArray(entries)) return null;
                let base: string | undefined;
                let list: { id: string; m: any }[] = [];
                for (const e of entries) {
                    if (!e) continue;
                    if (e.type === "compaction") {
                        base = e.summary;
                        const at = list.findIndex((x) => x.id === e.firstKeptEntryId);
                        list = at >= 0 ? list.slice(at) : [];
                        continue;
                    }
                    if (e.type === "message" && e.message && e.message.role !== "system") list.push({ id: e.id, m: e.message });
                }
                return { base, msgs: list.map((x) => x.m) };
            };
            const coversPrefix = (msgs: any[], keys: string[]): boolean =>
                keys.length <= msgs.length && keys.every((k, i) => msgKey(msgs[i]) === k);

            const presummarize = async (ctx: any) => {
                if (bgRun || Date.now() < bgPauseUntil) return;
                const usage = ctx?.getContextUsage?.();
                if (!usage || !usage.tokens || !usage.contextWindow) return;
                const threshold = compactionThreshold(usage.contextWindow);
                if (threshold <= 0 || usage.tokens < threshold * PRESUMMARIZE_AT) return;
                const snap = sessionMessages(ctx);
                if (!snap) return;
                // Leave out what Pi will keep verbatim (with margin: Pi's cut is
                // estimated at chars/4, ours too, plus a turn boundary).
                let keepChars = (settings.keepRecentTokens * 1.3 + 2000) * 4;
                let cut = snap.msgs.length;
                while (cut > 0 && keepChars > 0) { cut--; keepChars -= msgChars(snap.msgs[cut]); }
                const prefix = snap.msgs.slice(0, cut);
                const reuse = bg && bg.base === snap.base && coversPrefix(prefix, bg.keys) ? bg : null;
                const fresh = prefix.slice(reuse ? reuse.keys.length : 0);
                if (!fresh.length) return;
                const conversation = serialize(fresh);
                if (conversation.length < BG_MIN_NEW_CHARS) return;
                const seq = compactions;
                bgRun = (async () => {
                    try {
                        const r = await summarizeRemote({ conversation, previousSummary: reuse ? reuse.summary : snap.base, background: true });
                        if (seq !== compactions) return; // a compaction landed meanwhile: stale
                        bg = { base: snap.base, keys: [...(reuse ? reuse.keys : []), ...fresh.map(msgKey)], summary: r.summary, model: r.model };
                    } catch (e: any) {
                        // 409 = no free model besides the lead right now.
                        bgPauseUntil = Date.now() + (e?.status === 409 ? 20000 : 90000);
                    } finally { bgRun = null; }
                })();
            };

            pi.on("turn_end", (_e: any, ctx: any) => { void presummarize(ctx).catch(() => { /* best effort */ }); });
            pi.on("session_compact", () => { compactions++; bg = null; });
            pi.on("session_start", () => { bg = null; });

            pi.on("session_before_compact", async (event: any, ctx: any) => {
                const prep = event?.preparation;
                if (!prep) return undefined;
                if (prep.settings) settings = {
                    reserveTokens: prep.settings.reserveTokens ?? settings.reserveTokens,
                    keepRecentTokens: prep.settings.keepRecentTokens ?? settings.keepRecentTokens,
                    thresholdPercent: prep.settings.thresholdPercent,
                    thresholdTokens: prep.settings.thresholdTokens,
                };
                const started = Date.now();
                // omp ends an extension handler after 30 s ("handler timed out
                // after 30000ms") and the compaction with it. This one gets a
                // budget under that: when the summary is not there in time, it
                // steps aside and omp compacts by itself.
                const budget = new AbortController();
                const budgetTimer = setTimeout(() => budget.abort(), COMPACT_BUDGET_MS);
                const outer: AbortSignal | undefined = event.signal;
                const onOuter = () => budget.abort();
                if (outer) { if (outer.aborted) budget.abort(); else outer.addEventListener("abort", onOuter, { once: true }); }
                const signal: AbortSignal = budget.signal;
                const inBudget = <T,>(p: Promise<T>): Promise<T> => new Promise<T>((resolve, reject) => {
                    if (signal.aborted) { reject(new Error("time budget used up")); return; }
                    signal.addEventListener("abort", () => reject(new Error("time budget used up")), { once: true });
                    p.then(resolve, reject);
                });
                try {
                    // A background run that is nearly done is worth a short wait.
                    if (bgRun) await Promise.race([bgRun, new Promise((r) => setTimeout(r, Math.min(6000, COMPACT_BUDGET_MS / 3)))]);
                    const msgs: any[] = Array.isArray(prep.messagesToSummarize) ? prep.messagesToSummarize : [];
                    const prefixMsgs: any[] = prep.isSplitTurn && Array.isArray(prep.turnPrefixMessages) ? prep.turnPrefixMessages : [];
                    const custom = typeof event.customInstructions === "string" && event.customInstructions.trim() ? event.customInstructions : undefined;
                    // Everything Pi drops: earlier turns, then (split turn) the
                    // start of the current one. A long agent task is usually ONE
                    // turn, so the background summary mostly covers the latter.
                    const all = [...msgs, ...prefixMsgs];
                    const models = new Set<string>();
                    const run = (body: any) => inBudget(summarizeRemote(body, signal)).then((r) => { models.add(r.model); return r.summary; });
                    let summary: string;
                    let reused = 0;
                    if (!custom && bg && bg.base === prep.previousSummary && bg.keys.length && coversPrefix(all, bg.keys)) {
                        // One rolling summary: the background one + what came after it.
                        reused = bg.keys.length;
                        const rest = all.slice(reused);
                        summary = rest.length ? await run({ conversation: serialize(rest), previousSummary: bg.summary }) : bg.summary;
                    } else {
                        // Nothing usable in the background: earlier turns and the
                        // current turn's start in PARALLEL (Pi does them in series).
                        const history = msgs.length
                            ? run({ conversation: serialize(msgs), previousSummary: prep.previousSummary, customInstructions: custom })
                            : Promise.resolve(prep.previousSummary ?? "No prior history.");
                        const turnPrefix = prefixMsgs.length ? run({ conversation: serialize(prefixMsgs), mode: "turn_prefix" }) : Promise.resolve(null);
                        const [hist, pre] = await Promise.all([history, turnPrefix]);
                        summary = pre ? `${hist}\n\n---\n\n**Turn Context (split turn):**\n\n${pre}` : hist;
                    }
                    // File lists, as Pi's own compaction appends them. Pi only
                    // carries lists forward from ITS compactions, so ours carry
                    // the previous extension compaction's lists themselves.
                    const read = new Set<string>(prep.fileOps?.read || []);
                    const modified = new Set<string>([...(prep.fileOps?.written || []), ...(prep.fileOps?.edited || [])]);
                    const entries: any[] = Array.isArray(event.branchEntries) ? event.branchEntries : [];
                    for (let i = entries.length - 1; i >= 0; i--) {
                        const e = entries[i];
                        if (e?.type !== "compaction") continue;
                        if ((e.fromExtension || e.fromHook) && e.details) {
                            for (const f of e.details.readFiles || []) read.add(f);
                            for (const f of e.details.modifiedFiles || []) modified.add(f);
                        }
                        break;
                    }
                    const modifiedFiles = [...modified].sort();
                    const readFiles = [...read].filter((f) => !modified.has(f)).sort();
                    const sections: string[] = [];
                    if (readFiles.length) sections.push(`<read-files>\n${readFiles.join("\n")}\n</read-files>`);
                    if (modifiedFiles.length) sections.push(`<modified-files>\n${modifiedFiles.join("\n")}\n</modified-files>`);
                    if (sections.length) summary += `\n\n${sections.join("\n\n")}`;
                    const secs = Math.round((Date.now() - started) / 100) / 10;
                    if (ctx?.hasUI) {
                        ctx.ui.notify(`Compacted in ${secs}s on ${[...models].join(" + ") || "the background summary"}`
                            + (reused ? ` (${reused} of ${all.length} messages already summarized in the background)` : ""), "info");
                    }
                    return {
                        compaction: {
                            summary,
                            firstKeptEntryId: prep.firstKeptEntryId,
                            tokensBefore: prep.tokensBefore,
                            details: { readFiles, modifiedFiles },
                        },
                    };
                } catch (e: any) {
                    if (outer?.aborted) return undefined;
                    if (budget.signal.aborted) {
                        try { if (ctx?.hasUI) ctx.ui.notify(`The fast summary was not ready within ${Math.round(COMPACT_BUDGET_MS / 1000)}s; omp is compacting by itself`, "info"); } catch { /* status only */ }
                        return undefined;
                    }
                    console.error(`[modelserver] fast compaction failed (${e?.message || e}); using omp's own compaction`);
                    return undefined;
                } finally {
                    clearTimeout(budgetTimer);
                    try { outer?.removeEventListener("abort", onOuter); } catch { /* gone */ }
                }
            });
        } catch (e) {
            console.error("[modelserver] compaction hooks not installed:", (e as Error).message);
        }
    }

    // 2) Pull the skill catalog and expose each as a Pi tool.
    //
    // BUDGETED, because an unbounded catalog makes Pi unusable on a small
    // model. Measured with a tee proxy on Pi's very first request ("hi"):
    // 97 tools — 4 of Pi's own plus 93 of ours — cost ~48 KB of JSON schema
    // and ~46 KB of system prompt, ~27k tokens on the wire. Against a
    // 16,384-token model the server's context guard (correctly) rejected it,
    // Pi retried with a byte-identical payload, and `pi -p` printed NOTHING
    // and exited 0. The extension already knows every model's context window
    // from /v1/models and simply never consulted it.
    //
    // So: spend at most TOOL_SCHEMA_BUDGET_FRACTION of the smallest window on
    // tool schemas, and register in catalog order until that is used up. A
    // large model is unaffected (the whole catalog fits); a small one gets a
    // usable subset instead of a hard failure. MODELSERVER_TOOL_BUDGET
    // overrides the fraction, and 0 disables the cap entirely.
    let skills: Skill[] = [];
    try {
        const r = await authedFetch("/api/skills");
        if (!r.ok) {
            console.warn(`[modelserver] /api/skills returned ${r.status}; tool catalog empty.`);
            return;
        }
        skills = await r.json() as Skill[];
    } catch (e) {
        console.error("[modelserver] failed to load skill catalog:", e);
        return;
    }

    const includeLocalShadow = process.env.MODELSERVER_INCLUDE_LOCAL_SHADOW === "1";
    // When the budget forces a trim, WHICH tools survive matters more than how
    // many. Catalog order is arbitrary, so register the load-bearing ones
    // first: an agent that can run code, read and search files, fetch a page
    // and hand a file back is still a useful agent on a small model; one left
    // with a random third of the catalog is not.
    const PRIORITY_SKILLS = [
        "run_python", "run_node", "run_bash", "run_npm",
        "read_file", "grep_code", "scan_source_files", "outline_file", "list_directory",
        "create_file", "append_to_file", "replace_lines", "make_downloadable",
        "fetch_url", "http_request", "download_file",
        "extract_archive", "tar_extract", "unzip_file",
        "query_sqlite", "read_xlsx", "create_pdf",
        "git_status", "git_diff", "git_log", "git_clone_shallow",
    ];
    const priorityRank = (name: string) => {
        const i = PRIORITY_SKILLS.indexOf(name);
        return i === -1 ? PRIORITY_SKILLS.length : i;
    };
    // ~4 chars per token; a tool's wire cost is its name + description +
    // parameter schema. Leave the rest of the window for the system prompt,
    // the conversation and the reply.
    const budgetFraction = (() => {
        const raw = process.env.MODELSERVER_TOOL_BUDGET;
        if (raw === undefined || raw === "") return 0.18;
        const n = Number(raw);
        return Number.isFinite(n) && n >= 0 && n < 1 ? n : 0.18;
    })();
    const schemaCharBudget = budgetFraction > 0 && Number.isFinite(smallestContextWindow)
        ? Math.floor(smallestContextWindow * 4 * budgetFraction)
        : Infinity;
    let schemaCharsUsed = 0;
    let registered = 0;
    let skippedStub = 0;
    let skippedShadow = 0;
    let skippedBudget = 0;
    const orderedSkills = schemaCharBudget === Infinity
        ? skills
        : [...skills].sort((a, b) => priorityRank(a?.name || "") - priorityRank(b?.name || ""));
    for (const skill of orderedSkills) {
        if (!skill || !skill.name || skill.enabled === false) continue;
        // The server marks a skill that cannot run on its OS (run_cmd on a Linux server).
        if ((skill as any).runnable === false) continue;

        const nativeRoute = NATIVE_TOOL_ROUTES[skill.name];
        const code = String(skill.code || "");
        const hasExecute = /\bdef\s+execute\s*\(/.test(code);

        // Skip stub catalog entries that have no working Python and no
        // native HTTP fallback — registering them would just give the
        // model "name 'execute' is not defined" on dispatch.
        if (!hasExecute && !nativeRoute) {
            skippedStub++;
            continue;
        }

        // Skip server-fs / host-inventory skills that shadow Pi's built-in
        // local tools (read/write/edit/bash). Without this the model sees both
        // and routinely picks the modelserver one — operating on the server
        // /workspace instead of the user's host. HOST-FIRST: file ops stay
        // shadowed; the agent works on the host and the auto-bridge handles
        // sandbox skill inputs.
        if (!includeLocalShadow && LOCAL_SHADOW_SKILLS.has(skill.name)) {
            skippedShadow++;
            continue;
        }

        // Native routes manage their own time; a Python skill's limit can be raised per call.
        const params = toTypeboxSchema(nativeRoute ? (skill.parameters || {}) : { ...(skill.parameters || {}), timeoutSeconds: "number?" }, (skill as any).hints);
        const baseDescription = skill.description
            || (skill.systemPrompt ? skill.systemPrompt.split(/[.\n]/)[0] : skill.name);
        // Sandbox skills whose chat-written prompt pushes /workspace or
        // create_file get a HOST-FIRST override prepended so the Pi agent
        // doesn't follow that web-chat-only guidance.
        const rawPrompt = skill.systemPrompt || "";
        const pushesWorkspace = /\/workspace|create_file|append_to_file/.test(rawPrompt + " " + baseDescription);
        const promptSnippet = pushesWorkspace
            ? HOST_FIRST_OVERRIDE + rawPrompt
            : (rawPrompt || undefined);

        // Which filesystem does this tool act on? Anything taking a path arg is
        // rewritten into /workspace server-side, so it is sandbox-scoped by
        // definition. Stating that in the description is systemic: a skill the
        // operator enables later inherits the disambiguation with no code change
        // (run_bash reached the failing session exactly that way — it ships
        // disabled and was turned on in the UI afterwards).
        const toolName = SANDBOX_TOOL_RENAMES[skill.name] || skill.name;
        const isRenamedShell = toolName !== skill.name;
        const takesPath = Object.keys(skill.parameters || {}).some((k) => PATHY_PARAM_RE.test(k));
        const description = baseDescription
            + (isRenamedShell ? SANDBOX_SHELL_MARKER : (takesPath ? SANDBOX_FS_MARKER : ""));

        // What this tool will actually cost on the wire.
        const schemaCost = toolName.length + description.length
            + (JSON.stringify(params || {}) || "").length
            + (promptSnippet ? promptSnippet.length : 0);
        if (schemaCharsUsed + schemaCost > schemaCharBudget) {
            skippedBudget++;
            continue;
        }
        schemaCharsUsed += schemaCost;

        try {
            (pi as any).registerTool({
                // The model-facing name may be rewritten (run_bash -> sandbox_bash);
                // dispatch below still uses the real skill name.
                name: toolName,
                label: toolName,
                description,
                promptSnippet,
                parameters: params,
                async execute(_toolCallId: string, args: unknown, signal: AbortSignal | undefined) {
                    let r: Response;
                    if (nativeRoute) {
                        const path = typeof nativeRoute.path === "function"
                            ? nativeRoute.path(args)
                            : nativeRoute.path;
                        const init: RequestInit = { method: nativeRoute.method, signal };
                        if (nativeRoute.method === "POST") {
                            const body = nativeRoute.mapBody ? nativeRoute.mapBody(args) : args;
                            init.body = JSON.stringify(body ?? {});
                        }
                        r = await authedFetch(path, init);
                    } else {
                        // Auto-bridge: ship any host-file path args into the
                        // server workspace first so this skill can read them.
                        const bridged = await autoBridgeHostFiles(args);
                        r = await authedFetch(`/api/skills/${encodeURIComponent(skill.name)}/execute`, {
                            method: "POST",
                            body: JSON.stringify(bridged ?? {}),
                            signal,
                            // omp runs on Bun, whose fetch gives up at 5 minutes by default.
                            timeout: false
                        } as RequestInit);
                    }
                    const raw = await r.text();
                    let parsed: any;
                    try { parsed = JSON.parse(raw); } catch { parsed = { raw }; }
                    if (!r.ok) {
                        const msg = (parsed && parsed.error) ? parsed.error : `HTTP ${r.status}`;
                        throw new Error(`[${toolName}] ${msg}`);
                    }
                    // Any server skill may have written into the sandbox; make the
                    // next system-prompt block reflect it rather than a cached view.
                    invalidateWorkspaceInventory();
                    // Skills that write files (create_pdf, create_docx,
                    // create_xlsx, render_chart, image transforms, …) drop them
                    // in the server-side sandbox at /workspace/artifacts/ and
                    // return `_artifacts: [{ name, url, … }]`. Two things break
                    // this for Pi: (1) the URL is relative to the webapp, and
                    // (2) the skills bake in a chat-UI note ("shown as a
                    // download chip — do NOT copy_file") that is actively wrong
                    // here — there is no chip in a terminal, the copy/move
                    // skills aren't even registered (LOCAL_SHADOW_SKILLS), and
                    // the sandbox path does not exist on the user's machine.
                    // Absolutize the URL, drop the misleading note, and rewrite
                    // the result into host-correct download guidance so the
                    // agent fetches the file to wherever the user asked instead
                    // of cp-ing from a /workspace path that isn't on its fs.
                    if (parsed && typeof parsed === "object"
                        && Array.isArray(parsed._artifacts) && parsed._artifacts.length) {
                        for (const a of parsed._artifacts) {
                            if (a && typeof a.url === "string" && a.url.startsWith("/")) {
                                a.url = `${baseUrl}${a.url}`;
                            }
                        }
                        if ("note" in parsed) delete parsed.note;
                        return {
                            content: [{ type: "text", text: describeArtifacts(parsed, insecure) }],
                            details: parsed
                        };
                    }
                    return {
                        content: [{ type: "text", text: summarize(parsed) }],
                        details: parsed
                    };
                }
            });
            registered++;
        } catch (e) {
            console.error(`[modelserver] failed to register skill ${skill.name}:`, e);
        }
    }
    // ---- the explicit half of the bridge ------------------------------------
    // host->workspace is automatic (any host path passed to a server skill is
    // uploaded), but the agent still needs to SEE the sandbox and to deliver
    // results back to a chosen place on the user's machine.
    try {
        (pi as any).registerTool({
            name: "workspace_list",
            label: "workspace_list",
            description:
                "List what is currently in the model server's sandbox workspace — the /workspace that " +
                "server skills (read_pdf, create_pdf, sandbox_bash, …) read and write. Use it whenever " +
                "you are unsure whether a file is still there, and after a compaction: the sandbox " +
                "persists for the whole session even when the conversation history describing it does not. " +
                "Your own ls/bash cannot see this — they run on the host.",
            promptSnippet: HOST_FIRST_DOCTRINE,
            parameters: Type.Object({}),
            async execute() {
                invalidateWorkspaceInventory();
                const inv = await fetchWorkspaceInventory();
                if (!inv) {
                    throw new Error(
                        "[workspace_list] could not reach the model server. The sandbox contents are " +
                        "unknown right now — do not assume the workspace is empty."
                    );
                }
                const L: string[] = [`Sandbox workspace ${inv.bucket} (mounted at ${inv.mountPath}):`];
                if (inv.empty) {
                    L.push("  (empty — nothing uploaded or generated yet)");
                } else {
                    for (const r of inv.repos) {
                        L.push(`  ${r.path}/  git repo${r.url ? ` — ${r.url}` : ""}${r.ref ? ` @ ${r.ref}` : ""}`);
                    }
                    for (const d of inv.dirs) L.push(`  ${d.rel}/  (${d.fileCount}${d.capped ? "+" : ""} files)`);
                    for (const f of inv.files) {
                        const sz = humanBytes(f.size);
                        L.push(`  ${f.rel}${sz ? `  ${sz}` : ""}`);
                    }
                    if (inv.truncated) L.push("  …listing truncated");
                }
                L.push("");
                L.push("These are SERVER paths. To use one on this machine, workspace_get it first.");
                return { content: [{ type: "text", text: L.join("\n") }], details: inv };
            },
        });
        registered++;

        (pi as any).registerTool({
            name: "workspace_put",
            label: "workspace_put",
            description:
                "Copy a file FROM this machine INTO the model server's sandbox workspace, so server " +
                "skills can operate on it. Usually unnecessary — passing a host path straight to a " +
                "server skill uploads it for you — but useful to stage several files up front or to " +
                "control the name they get in the sandbox.",
            promptSnippet: HOST_FIRST_DOCTRINE,
            parameters: Type.Object({
                hostPath: Type.String({ description: "Path of the file on this machine" }),
                workspacePath: Type.Optional(Type.String({ description: "Destination inside the sandbox, relative to /workspace. Defaults to the file's basename." })),
            }),
            async execute(_id: string, a: any) {
                const resolved = resolveHostPath(String(a?.hostPath || ""));
                const st = fs.statSync(resolved.path);
                if (!st.isFile()) throw new Error(`[workspace_put] ${resolved.path} is not a file`);
                if (st.size > MAX_BRIDGE_BYTES) {
                    throw new Error(`[workspace_put] ${resolved.path} is ${humanBytes(st.size)}, over the ${humanBytes(MAX_BRIDGE_BYTES)} bridge limit`);
                }
                const rel = await uploadHostFileToWorkspace(resolved.path, a?.workspacePath ? String(a.workspacePath) : undefined);
                const lines = [`Uploaded ${humanBytes(st.size)} to /workspace/${rel} in the sandbox.`];
                if (resolved.note) lines.push(resolved.note);
                lines.push(`Server skills should now be given the path /workspace/${rel}.`);
                return {
                    content: [{ type: "text", text: lines.join("\n") }],
                    details: { hostPath: resolved.path, workspacePath: `/workspace/${rel}`, bytes: st.size },
                };
            },
        });
        registered++;

        (pi as any).registerTool({
            name: "workspace_get",
            label: "workspace_get",
            description:
                "Copy a file FROM the server workspace TO this machine. " +
                "Use it to deliver outputs that server skills produced — e.g. after create_pdf, " +
                "workspace_get('artifacts/report.pdf', '~/Desktop/report.pdf'). " +
                "workspacePath is relative to /workspace (rendered files land under 'artifacts/'). " +
                "hostPath must be valid on the machine omp is running on; if that is WSL, a Windows " +
                "path like C:\\Users\\you\\Desktop is translated to /mnt/c/... automatically. " +
                "The reverse direction is automatic — when you pass a host path to a server skill " +
                "(read_pdf, create_pdf contentFile, transform_image, …) the file is uploaded for you.",
            promptSnippet: HOST_FIRST_DOCTRINE,
            parameters: Type.Object({
                workspacePath: Type.String({ description: "Path inside the server workspace, e.g. 'artifacts/report.pdf' or 'report.md'" }),
                hostPath: Type.String({ description: "Destination on this machine — a file path, or a directory to drop the file into" }),
            }),
            async execute(_id: string, a: any, signal: AbortSignal | undefined) {
                const wp = String(a?.workspacePath || "").replace(/^\/workspace\/?/, "");
                if (!wp || !String(a?.hostPath || "").trim()) {
                    throw new Error("workspace_get needs workspacePath and hostPath");
                }
                // Resolve BEFORE downloading so a bad destination fails fast and
                // loudly. Writing a Windows path verbatim on WSL does not throw —
                // it silently creates one file named "C:\Users\..." in the cwd and
                // reports success, which is how a delivered file goes missing.
                const resolved = resolveHostPath(String(a.hostPath));
                let target = resolved.path;
                try {
                    if (fs.statSync(target).isDirectory()) target = join(target, basename(wp));
                } catch { /* doesn't exist yet — treated as a file path */ }

                const r = await fetch(`${baseUrl}/api/agent-workspaces/file?path=${encodeURIComponent(wp)}`, {
                    headers: { "Authorization": `Bearer ${apiKey}` },
                    signal,
                });
                if (!r.ok) {
                    let msg = `HTTP ${r.status}`;
                    try { const j = await r.json() as any; if (j?.error) msg = j.error; } catch { /* keep status */ }
                    if (r.status === 404) {
                        msg += ` — '${wp}' is not in the sandbox. Call workspace_list to see what is.`;
                    }
                    throw new Error(`[workspace_get] ${msg}`);
                }
                const buf = Buffer.from(await r.arrayBuffer());
                fs.mkdirSync(dirname(target), { recursive: true });
                fs.writeFileSync(target, buf);

                // Confirm it actually landed, and report the path we really wrote.
                let written: number;
                try { written = fs.statSync(target).size; } catch {
                    throw new Error(`[workspace_get] wrote ${target} but it is not there afterwards — the destination is not writable`);
                }
                if (written !== buf.length) {
                    throw new Error(`[workspace_get] ${target} is ${written} bytes, expected ${buf.length} — the write was incomplete`);
                }
                const lines = [`Saved ${humanBytes(written)} to ${target}`];
                if (resolved.note) lines.push(resolved.note);
                return {
                    content: [{ type: "text", text: lines.join("\n") }],
                    details: { hostPath: target, requestedHostPath: String(a.hostPath), bytes: written },
                };
            },
        });
        registered++;
    } catch (e) {
        console.error("[modelserver] failed to register workspace bridge tools:", e);
    }

    // ---- two models (primary + secondary) ------------------------------------
    // The server plans the pairing per task inside the /v1 proxy (routes the
    // task to the lead, appends the brief, starts legwork on the other model).
    // What only the extension can do: give the lead tools to hand work over,
    // fold finished results back into the conversation, start a follow-up turn
    // when results land after the lead already answered, and SHOW the user
    // both models working (status line + widget).
    try {
        // A failed lookup at load (server restarting, network blip) must not
        // leave delegation dead for the whole session: register the handover
        // tools anyway — the server answers them with pair_not_active until a
        // pair is actually running.
        let pair: any = null;
        try {
            const pr = await authedFetch("/api/omp/pair", { signal: AbortSignal.timeout(8000) });
            if (!pr.ok) throw new Error(`GET /api/omp/pair -> HTTP ${pr.status}`);
            pair = await pr.json();
        } catch (e: any) {
            console.error(`[modelserver] could not read the two-model setup at load (${e && e.message ? e.message : e}) — registering the handover tools anyway`);
            pair = { enabled: false, fetchFailed: true, legwork: true };
        }
        // Register whenever the account has CONFIGURED a pair, not only when both
        // models happen to be loaded this second. Tools can only be registered at
        // extension load, so gating on "enabled" meant that loading the second
        // model after starting Pi left delegation dead for the whole session with
        // nothing logged to explain it. When a model is missing the server answers
        // these tools with `pair_not_active` and the lead just does the work
        // itself; the moment the model is loaded, delegation starts working.
        const configuredPair = !!(pair && pair.configured && pair.configured.primary && pair.configured.secondary
            && pair.configured.primary !== pair.configured.secondary && pair.configured.mode !== "off");
        if (pair && !pair.enabled) {
            console.error(`[modelserver] two models NOT active: ${pair.detail || "pairing is off"}`
                + (configuredPair ? " (handover tools are registered and start working as soon as it is)" : ""));
        }
        if (pair && (pair.enabled || configuredPair || pair.fetchFailed) && pair.legwork !== false) {
            const short = (name: string) => {
                const base = String(name || "").split("/").pop() || "";
                const segs = base.split(/[-_]/).filter(Boolean);
                let last = -1;
                segs.forEach((seg, i) => { if (/^(?:\d+(?:\.\d+)?x\d+(?:\.\d+)?B|A\d+(?:\.\d+)?B|\d+(?:\.\d+)?B)$/i.test(seg)) last = i; });
                return last >= 0 ? segs.slice(0, last + 1).join("-") : (base.length > 24 ? base.slice(0, 23) + "…" : base);
            };
            let uiCtx: any = null;
            let lastPoll = 0;
            let outstanding = 0;
            let pollTimer: ReturnType<typeof setInterval> | null = null;
            let ownCallsThisRun = 0;
            let dispatchedThisRun = false;
            let nudgedThisRun = false;
            let runSeq = 0;

            const renderResults = (results: any[]): string => {
                const parts = results.map((j) => j.status === "done"
                    ? `• "${j.name}" (${j.id}, ${Math.round(j.seconds || 0)}s on ${short(j.model)})${(j.filesWritten || []).length ? ` — wrote ${j.filesWritten.join(", ")} in the SERVER sandbox` : ""}:\n${j.answer || "(no report)"}`
                    : `• "${j.name}" (${j.id}) ${String(j.status).toUpperCase()}${j.error ? `: ${j.error}` : ""} — do it yourself or work around it.`);
                return `[ASSISTANT RESULTS — your assistant finished ${results.length} job${results.length === 1 ? "" : "s"}. Use them; do not redo that work.]\n${parts.join("\n\n")}`;
            };

            const updateStatus = (data: any) => {
                if (!uiCtx || !uiCtx.hasUI || !data) return;
                try {
                    const jobs: any[] = Array.isArray(data.jobs) ? data.jobs : [];
                    if (!data.active || (!jobs.length && !data.lead)) {
                        uiCtx.ui.setStatus("modelserver-pair", undefined);
                        uiCtx.ui.setWidget("modelserver-pair", undefined);
                        return;
                    }
                    const running = jobs.filter((j) => j.status === "running" || j.status === "queued");
                    const done = jobs.filter((j) => j.status === "done").length;
                    uiCtx.ui.setStatus("modelserver-pair",
                        `${short(data.lead)} leads · ${short(data.assistant)}: ` +
                        (running.length ? `${running.length} job${running.length === 1 ? "" : "s"} running` : jobs.length ? `${done}/${jobs.length} jobs done` : "standing by"));
                    if (jobs.length) {
                        const lines = [`Two models — ${short(data.lead)} leads, ${short(data.assistant)} assists (${jobs.length} job${jobs.length === 1 ? "" : "s"})`];
                        for (const j of jobs.slice(-8)) {
                            const glyph = j.status === "done" ? "✓" : (j.status === "failed" || j.status === "cancelled") ? "×" : j.status === "queued" ? "…" : "◌";
                            const tail = j.status === "running" ? (j.current || "working") : j.status === "queued" ? "queued" : `${j.calls || 0} calls · ${Math.round(j.seconds || 0)}s`;
                            lines.push(`  ${glyph} ${j.name} — ${tail}`);
                        }
                        uiCtx.ui.setWidget("modelserver-pair", lines);
                    } else {
                        uiCtx.ui.setWidget("modelserver-pair", undefined);
                    }
                } catch { /* never break a turn over the status line */ }
            };

            const poll = async (deliver: boolean, waitMs = 0, ids?: string[]): Promise<any> => {
                const q = new URLSearchParams();
                if (!deliver) q.set("peek", "1");
                if (waitMs) q.set("wait", String(waitMs));
                if (ids && ids.length) q.set("ids", ids.join(","));
                const r = await authedFetch(`/api/omp/assistant/jobs?${q.toString()}`, { signal: AbortSignal.timeout(waitMs ? waitMs + 10000 : 4000) });
                if (!r.ok) return null;
                const data: any = await r.json();
                lastPoll = Date.now();
                outstanding = (data.pending || 0) + (data.undelivered || 0);
                updateStatus(data);
                return data;
            };

            (pi as any).registerTool({
                name: "ask_assistant",
                label: "ask_assistant",
                description: "Start background web research on the other loaded model: a question that needs a search plus reading several pages. It runs on the SERVER and returns at once; results come back on your next tool result. "
                    + "Good jobs: current versions, docs, release notes, prices or news; comparing several sources. It CANNOT see files or run commands on this machine — do those yourself, and read a single known page yourself too. "
                    + "Never hand over the whole task or anything that depends on output you have not written yet. Each request is {name, task}.",
                parameters: Type.Object({
                    requests: Type.Array(Type.Object({
                        name: Type.String({ description: "Short label for the job" }),
                        task: Type.String({ description: "Exactly what to find or do and what to report back" }),
                    }), { description: "One entry per job; they run in parallel and queue past the limit" }),
                }),
                async execute(_id: string, args: any, signal: AbortSignal | undefined, _u: any, ctx: any) {
                    if (ctx) uiCtx = ctx;
                    const r = await authedFetch("/api/omp/assistant/jobs", { method: "POST", body: JSON.stringify(args || {}), signal });
                    const data: any = await r.json().catch(() => ({}));
                    if (!r.ok) throw new Error(`[ask_assistant] ${data.note || data.error || `HTTP ${r.status}`}`);
                    outstanding += (data.dispatched || []).length;
                    void poll(false).catch(() => {});
                    const names = (data.dispatched || []).map((d: any) => `"${d.name}" (${d.id}, ${d.status})`).join(", ");
                    return {
                        content: [{ type: "text", text: `Handed to ${short(data.assistant)}: ${names}. ${data.running} running, ${data.queued} queued (${data.jobsUsed}). ${data.note}` }],
                        details: data,
                    };
                },
            });
            (pi as any).registerTool({
                name: "await_assistant",
                label: "await_assistant",
                description: "Wait for the jobs you handed to the other model and get their results; call it before your final answer while any job is still running.",
                parameters: Type.Object({
                    ids: Type.Optional(Type.Array(Type.String(), { description: "Job ids or names to wait for; omit for all" })),
                    timeoutSeconds: Type.Optional(Type.Number({ description: "Maximum wait, default 120, at most 300" })),
                }),
                async execute(_id: string, args: any, _signal: AbortSignal | undefined, _u: any, ctx: any) {
                    if (ctx) uiCtx = ctx;
                    const waitMs = Math.min(300, Math.max(5, Number(args?.timeoutSeconds) || 120)) * 1000;
                    const data = await poll(true, waitMs, Array.isArray(args?.ids) ? args.ids : undefined);
                    if (!data || !data.active) return { content: [{ type: "text", text: "No assistant jobs for this task." }], details: data };
                    const results = data.results || [];
                    const still = (data.jobs || []).filter((j: any) => j.status === "running" || j.status === "queued");
                    const text = (results.length ? renderResults(results) : "No new results.")
                        + (still.length ? `\n\nStill running after the wait: ${still.map((j: any) => `"${j.name}"`).join(", ")}.` : "");
                    return { content: [{ type: "text", text }], details: data };
                },
            });

            // Deliver finished results on whatever tool result comes next —
            // the newest message, so the prompt prefix before it stays cached,
            // and Pi keeps the appended text in its history for later rounds.
            pi.on("tool_result", async (event: any, ctx: any) => {
                try {
                    if (ctx) uiCtx = ctx;
                    if (event.toolName === "ask_assistant" || event.toolName === "await_assistant") { dispatchedThisRun = true; return; }
                    // Only WEB lookups count toward the nudge: host reads, edits
                    // and shell commands are this agent's own work — the server-
                    // side assistant cannot do them — and a single lookup is
                    // faster done here than as a background job.
                    if (/^(?:web|web_search|fetch_url|http_request|scrapling_fetch|playwright_fetch|crawl_pages)$/.test(String(event.toolName || ""))) ownCallsThisRun++;
                    let extra = "";
                    if (outstanding > 0 || Date.now() - lastPoll >= 5000) {
                        const data = await poll(true);
                        const results = data && data.results;
                        if (results && results.length) extra = `\n\n${renderResults(results)}`;
                        if (data && Array.isArray(data.jobs) && data.jobs.length) dispatchedThisRun = true;
                    }
                    // Same one-shot nudge the chat uses: the lead doing every
                    // lookup itself while the other model sits idle is exactly
                    // what "I don't see the two models working" looks like.
                    if (!extra && !nudgedThisRun && !dispatchedThisRun && ownCallsThisRun >= 3) {
                        nudgedThisRun = true;
                        extra = `\n\n[TWO MODELS — ${short(pair.primary || "the other model")} is idle while you have made ${ownCallsThisRun} web lookups yourself. If questions are still open that each need a search plus several pages, hand them over with ONE ask_assistant call (they run in parallel) and keep working on this machine. If nothing like that is left, carry on.]`;
                    }
                    if (!extra) return;
                    return { content: [...(event.content || []), { type: "text", text: extra }] };
                } catch { return; }
            });

            // Keep the status line moving while the agent works, even between tool calls.
            pi.on("agent_start", (_e: any, ctx: any) => {
                if (ctx) uiCtx = ctx;
                ownCallsThisRun = 0; dispatchedThisRun = false; nudgedThisRun = false;
                runSeq++;
                if (pollTimer) clearInterval(pollTimer);
                pollTimer = setInterval(() => { void poll(false).catch(() => {}); }, 3000);
                (pollTimer as any).unref?.();
            });
            // Results that land after the lead has already answered would be
            // lost, so one follow-up turn carries them in. Pi AWAITS agent_end
            // handlers before it reports the run finished, and this used to
            // wait for pending jobs right here (up to 90 s): after every answer
            // with a job still running the agent sat "working" with nothing on
            // screen, and after an Esc it waited, then started a turn with the
            // results anyway. Now the handler returns at once and the wait runs
            // in the background; the follow-up is sent only if the run was not
            // aborted and no new run has started (a new run picks the results
            // up on its next tool result instead).
            pi.on("agent_end", (event: any, ctx: any) => {
                if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
                if (ctx) uiCtx = ctx;
                const msgs: any[] = Array.isArray(event?.messages) ? event.messages : [];
                const lastAssistant = [...msgs].reverse().find((m: any) => m && m.role === "assistant");
                const aborted = !!lastAssistant && (lastAssistant.stopReason === "aborted" || lastAssistant.stopReason === "error");
                const seq = runSeq;
                void (async () => {
                    try {
                        let data = await poll(false);
                        if (!data || !data.active || ((data.pending || 0) + (data.undelivered || 0)) === 0 || aborted) { updateStatus(data); return; }
                        if (data.pending) data = await poll(false, 90000);
                        if (runSeq !== seq || !data || !data.undelivered) return;
                        data = await poll(true);
                        const results = (data && data.results) || [];
                        if (!results.length || runSeq !== seq) return;
                        (pi as any).sendMessage({
                            customType: "modelserver-assistant-results",
                            content: `${renderResults(results)}\n\nThese arrived after your answer. Revise the answer so it uses them — correct anything they contradict and fill in what you left out. Reply with the complete answer; do not mention the assistant or the revision.`,
                            display: true,
                        }, { triggerTurn: true, deliverAs: "followUp" });
                    } catch { /* nothing to deliver */ }
                })();
            });
            const leadName = short(pair.secondary || pair.configured?.secondary);
            const asstName = short(pair.primary || pair.configured?.primary);
            console.error(pair.enabled
                ? `[modelserver] two models: ${leadName} leads substantial tasks, ${asstName} assists (mode ${pair.mode})`
                : `[modelserver] two models configured (${leadName} leads, ${asstName} assists) but NOT active yet — handover tools registered anyway`);
        }
    } catch (e) {
        console.error("[modelserver] two-model tools not registered:", (e as Error).message);
    }

    if (skippedStub > 0) {
        console.warn(`[modelserver] skipped ${skippedStub} stub skill(s) with no def execute and no native route`);
    }
    if (skippedBudget > 0) {
        console.warn(
            `[modelserver] registered ${registered} tool(s) (~${Math.round(schemaCharsUsed / 4)} tokens of schema); `
            + `skipped ${skippedBudget} to fit the SMALLEST loaded model's context (${smallestContextWindow} tokens). `
            + `omp sends one catalog whichever model you pick, so the smallest one sets the budget: `
            + `unload it, or set MODELSERVER_TOOL_BUDGET (fraction of the window, default 0.18; 0 disables the cap) to register more.`
        );
    }
    if (skippedShadow > 0) {
        console.warn(`[modelserver] skipped ${skippedShadow} skill(s) that shadow omp's local tools (set MODELSERVER_INCLUDE_LOCAL_SHADOW=1 to register them)`);
    }
    void registered;
}

// ============================================================================
// Interactive shell sessions
// ============================================================================
// Pi's built-in bash tool is one-shot: every call is a fresh process, so
// state (cwd, env, an SSH connection, a REPL) is lost between calls and the
// model compensates by writing throwaway scripts — slow and brittle. These
// tools hold a PERSISTENT interactive process open across turns and let the
// model drive it like a human at a terminal:
//
//   ssh_connect  – open a persistent SSH session (the dedicated remote-shell
//                  path: ssh -tt + keepalive, one connection reused for the
//                  whole task)
//   shell_open   – same mechanism for any long-lived interactive process
//                  (local bash, docker exec -it, mysql, python, a serial
//                  console via picocom, …)
//   shell_exec   – type a command line into the session and wait for the
//                  output to settle (the fast path for navigation)
//   shell_send   – raw keystrokes: password prompts, y/n confirmations,
//                  REPL input, control keys (ctrl-c, arrows, tab, …)
//   shell_read   – poll a long-running command for new output
//   shell_close / shell_list
//
// PTY without native modules: on Linux/macOS the process is wrapped in
// `script` (util-linux / BSD), which allocates a real pty — so remote
// programs see a terminal, prompts appear, and interactive tools behave.
// No node-pty, so the installer never needs a compiler toolchain. On
// platforms without `script` we fall back to plain pipes (ssh still works
// because ssh_connect always passes -tt).

interface ShellSession {
    id: string;
    proc: ChildProcess;
    command: string;
    pending: string;          // unread output (post-ANSI-strip), capped
    lastDataAt: number;       // ms timestamp of last output chunk
    lastUsedAt: number;
    alive: boolean;
    exit: string | null;      // "exit 0" / "signal SIGKILL" once dead
    truncated: boolean;       // pending overflowed and lost its head
}

const shellSessions = new Map<string, ShellSession>();
let shellSessionSeq = 0;
let lastShellSessionId: string | null = null;

const SHELL_MAX_SESSIONS = 8;
const SHELL_PENDING_CAP = 200_000;   // chars buffered per session
const SHELL_RETURN_CAP = 12_000;     // chars returned per tool call (tail)
const SHELL_IDLE_KILL_MS = 30 * 60_000;

const SHELL_CONTROL_KEYS: Record<string, string> = {
    "ctrl-c": "\x03", "ctrl-d": "\x04", "ctrl-z": "\x1a", "ctrl-l": "\x0c",
    "ctrl-r": "\x12", "ctrl-u": "\x15",
    "esc": "\x1b", "tab": "\t", "enter": "\r", "space": " ", "backspace": "\x7f",
    "up": "\x1b[A", "down": "\x1b[B", "right": "\x1b[C", "left": "\x1b[D",
};

// Strip ANSI escapes and resolve carriage-return overwrites so the model
// reads clean text instead of raw terminal control noise.
function cleanTerminalOutput(s: string): string {
    let out = s
        .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")       // OSC (title etc.)
        .replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, "")               // CSI
        .replace(/\x1b[@-Z\\-_]/g, "")                            // 2-byte escapes
        .replace(/\r+\n/g, "\n")
        .replace(/[\x00\x0b\x0c\x0e-\x1a\x1c-\x1f]/g, "");
    // Progress bars redraw lines with bare \r — keep only the final draw.
    out = out.split("\n").map((line) => {
        const i = line.lastIndexOf("\r");
        return i >= 0 ? line.slice(i + 1) : line;
    }).join("\n");
    return out;
}

// Output arrives in arbitrary slices. A slice that ends inside a multi-byte
// character, an escape sequence or a "\r\n" is held back until the rest comes:
// a pty line cut between \r and \n used to lose its whole text.
export function terminalReader(append: (text: string, overwrite: boolean) => void) {
    const dec = new StringDecoder("utf8");
    let held = "";
    const feed = (raw: string, end: boolean) => {
        let text = held + raw;
        const cut = end ? null : /(?:\r+|\x1b(?:\[[0-9;?]*[ -\/]*|\][^\x07\x1b]{0,2000}\x1b?)?)$/.exec(text);
        held = cut ? cut[0] : "";
        if (cut) text = text.slice(0, cut.index);
        // A bare \r in its first line redraws the line that is already there.
        const overwrite = /^[^\n]*\r(?![\r\n])/.test(text);
        if (text) append(cleanTerminalOutput(text), overwrite);
    };
    return { data: (chunk: Buffer) => feed(dec.write(chunk), false), end: () => feed(dec.end(), true) };
}

// Spawn `command` under a pty when the platform allows it.
function spawnInteractive(command: string, cwd?: string): ChildProcess {
    const env = { ...process.env, TERM: "xterm-256color" };
    const plat = os.platform();
    try {
        if (plat === "linux") {
            // util-linux script: -q quiet, -e propagate exit code, -f flush,
            // -c run command; log to /dev/null.
            return spawn("script", ["-qefc", command, "/dev/null"], { cwd, env });
        }
        if (plat === "darwin") {
            // BSD script: -q quiet, -F flush; command follows the log file.
            return spawn("script", ["-qF", "/dev/null", "/bin/sh", "-c", command], { cwd, env });
        }
    } catch { /* fall through to pipes */ }
    return spawn(command, { shell: true, cwd, env: { ...process.env, TERM: "dumb" } });
}

function openShellSession(command: string, cwd?: string): ShellSession | { error: string } {
    // Reap dead sessions first so their slots free up.
    for (const [id, s] of shellSessions) {
        if (!s.alive && !s.pending) shellSessions.delete(id);
    }
    if (shellSessions.size >= SHELL_MAX_SESSIONS) {
        return { error: `Session limit (${SHELL_MAX_SESSIONS}) reached — shell_close an old session first (see shell_list).` };
    }
    let proc: ChildProcess;
    try {
        proc = spawnInteractive(command, cwd);
    } catch (e) {
        return { error: `Failed to spawn: ${(e as Error).message}` };
    }
    const id = `s${++shellSessionSeq}`;
    const sess: ShellSession = {
        id, proc, command,
        pending: "", lastDataAt: Date.now(), lastUsedAt: Date.now(),
        alive: true, exit: null, truncated: false,
    };
    const append = (text: string, overwrite: boolean) => {
        if (overwrite) sess.pending = sess.pending.slice(0, sess.pending.lastIndexOf("\n") + 1);
        sess.pending += text;
        if (sess.pending.length > SHELL_PENDING_CAP) {
            sess.pending = sess.pending.slice(-SHELL_PENDING_CAP);
            sess.truncated = true;
        }
    };
    for (const stream of [proc.stdout, proc.stderr]) {
        const reader = terminalReader(append);
        stream?.on("data", (chunk: Buffer) => { sess.lastDataAt = Date.now(); reader.data(chunk); });
        stream?.on("end", () => reader.end());
    }
    proc.on("error", (e) => {
        sess.pending += `\n[spawn error: ${e.message}]`;
        sess.alive = false;
        sess.exit = sess.exit || "spawn-error";
    });
    proc.on("exit", (code, signal) => {
        sess.alive = false;
        sess.exit = signal ? `signal ${signal}` : `exit ${code}`;
        sess.lastDataAt = Date.now();
    });
    shellSessions.set(id, sess);
    lastShellSessionId = id;
    return sess;
}

function getShellSession(idArg: unknown): ShellSession | { error: string } {
    const id = (typeof idArg === "string" && idArg.trim()) ? idArg.trim() : lastShellSessionId;
    if (!id) return { error: "No shell session open — call ssh_connect or shell_open first." };
    const s = shellSessions.get(id);
    if (!s) {
        const open = [...shellSessions.keys()].join(", ") || "none";
        return { error: `Unknown session '${id}'. Open sessions: ${open}.` };
    }
    s.lastUsedAt = Date.now();
    lastShellSessionId = s.id;
    return s;
}

// Collect output until it goes quiet (no new bytes for settleMs) or
// timeoutMs elapses. Returns whatever accumulated either way.
// silentAfterMs: give up on a command that produces NOTHING after this long
// (e.g. a cd that prints nothing — though pty echo usually yields at least
// the echoed command). shell_read overrides it to the full timeout so
// polling a quiet long-running job actually waits for the first byte.
async function waitForQuiet(sess: ShellSession, timeoutMs: number, settleMs: number, silentAfterMs?: number): Promise<void> {
    const start = Date.now();
    const silentCutoff = silentAfterMs ?? Math.max(settleMs * 4, 2000);
    while (Date.now() - start < timeoutMs) {
        await new Promise((r) => setTimeout(r, 100));
        if (!sess.alive) return;
        const sinceData = Date.now() - sess.lastDataAt;
        if (sess.pending.length > 0 && sinceData >= settleMs) return;
        if (sess.pending.length === 0 && Date.now() - start >= silentCutoff) return;
    }
}

function takePending(sess: ShellSession): { output: string; note?: string } {
    let out = sess.pending;
    const wasTruncated = sess.truncated;
    sess.pending = "";
    sess.truncated = false;
    let note: string | undefined;
    if (out.length > SHELL_RETURN_CAP) {
        out = "…[earlier output omitted — " + (out.length - SHELL_RETURN_CAP) + " chars]…\n" + out.slice(-SHELL_RETURN_CAP);
    }
    if (wasTruncated) note = "Output buffer overflowed; oldest output was dropped.";
    return { output: out, note };
}

function shellResult(sess: ShellSession, extra?: Record<string, unknown>) {
    const { output, note } = takePending(sess);
    const status = sess.alive ? "running" : `ended (${sess.exit})`;
    const details: Record<string, unknown> = {
        session: sess.id, status, command: sess.command, ...(note ? { note } : {}), ...extra,
    };
    const head = `[session ${sess.id} — ${status}]`;
    const hint = sess.alive && !output.trim()
        ? "\n(no new output yet — a long-running command may still be working; call shell_read to poll, or shell_send a key if it is waiting at a prompt)"
        : "";
    return {
        content: [{ type: "text", text: `${head}\n${output || ""}${hint}${note ? `\n[${note}]` : ""}` }],
        details,
    };
}

// Idle reaper — kill sessions nobody has touched in 30 minutes.
setInterval(() => {
    const now = Date.now();
    for (const [id, s] of shellSessions) {
        if (s.alive && now - s.lastUsedAt > SHELL_IDLE_KILL_MS) {
            try { s.proc.kill("SIGKILL"); } catch { /* ignore */ }
            s.alive = false;
            s.exit = s.exit || "idle-killed";
        }
        if (!s.alive && now - s.lastUsedAt > SHELL_IDLE_KILL_MS * 2) shellSessions.delete(id);
    }
}, 60_000).unref?.();

// Make sure children die with Pi.
process.on("exit", () => {
    for (const s of shellSessions.values()) {
        if (s.alive) { try { s.proc.kill("SIGKILL"); } catch { /* ignore */ } }
    }
});

const SHELL_DOCTRINE =
    "[INTERACTIVE SHELL SESSIONS] For remote/interactive shell work, do NOT write " +
    "throwaway scripts and do NOT re-run ssh per command. Open ONE persistent session " +
    "(ssh_connect for remote hosts, shell_open for local bash / docker exec / REPLs / " +
    "consoles) and drive it: shell_exec runs a command line and returns its output with " +
    "cwd/env/connection state preserved between calls; shell_send types raw keystrokes " +
    "(passwords, y/n prompts, REPL input, ctrl-c); shell_read polls a long-running " +
    "command. Sessions persist across your turns until shell_close.";

/**
 * POWERSHELL TOOL (2026-11-05, don't regress). On a Windows host the model
 * drove PowerShell THROUGH bash: `powershell.exe -Command "… $_.Name …"` —
 * bash expands $_ inside double quotes (to its last argument), and a pipe
 * outside the quotes (`… 2>&1 | Select-String`) runs the cmdlet in bash
 * ("command not found: Select-String"). Every retry changed the quoting, so
 * no repeat guard fired, and the "list my Store apps" turn never produced the
 * table. This tool takes the script VERBATIM and hands it to powershell.exe as
 * -EncodedCommand (UTF-16LE base64), so no shell ever re-parses it.
 */
export function powershellAvailable(): boolean {
    if (process.env.MODELSERVER_POWERSHELL_EXE) return true;   // test override (e.g. pwsh on Linux)
    if (process.platform === "win32") return true;
    if (process.platform !== "linux") return false;
    try { return /microsoft|wsl/i.test(fs.readFileSync("/proc/version", "utf8")); } catch { return false; }
}

export const POWERSHELL_MAX_SCRIPT = 10_000;

export function encodePowerShell(script: string, width = 400): string {
    const wrapped =
        "$ProgressPreference='SilentlyContinue'\n" +
        "try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}\n" +
        "$Error.Clear()\n" +
        `& {\n${script}\n} *>&1 | Out-String -Width ${width}\n` +
        "if ($Error.Count) { [Console]::Error.WriteLine(\"[$($Error.Count) error(s) above]\"); exit 1 }\n";
    return Buffer.from(wrapped, "utf16le").toString("base64");
}

function runPowerShell(script: string, timeoutMs: number, cwd?: string): Promise<{ out: string; code: number | null; timedOut: boolean }> {
    return new Promise((resolveP) => {
        const args = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodePowerShell(script)];
        let out = "";
        let timedOut = false;
        let child: ChildProcess;
        try {
            child = spawn(process.env.MODELSERVER_POWERSHELL_EXE || "powershell.exe", args, { cwd, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] } as any);
        } catch (e) {
            resolveP({ out: `failed to start powershell.exe: ${(e as Error).message}`, code: -1, timedOut: false });
            return;
        }
        const add = (b: string) => { out += b; if (out.length > 400_000) out = out.slice(-300_000); };
        child.stdout?.setEncoding("utf8").on("data", add);
        child.stderr?.setEncoding("utf8").on("data", add);
        const t = setTimeout(() => { timedOut = true; try { child.kill("SIGKILL"); } catch { /* gone */ } }, timeoutMs);
        child.on("error", (e) => { out += `\n[powershell.exe: ${e.message}]`; });
        child.on("close", (code) => { clearTimeout(t); resolveP({ out, code, timedOut }); });
    });
}

function registerPowerShellTool(pi: ExtensionAPI): boolean {
    if (!powershellAvailable() || process.env.MODELSERVER_POWERSHELL_TOOL === "0") return false;
    try {
        (pi as any).registerTool({
            name: "powershell",
            label: "powershell",
            description:
                "Run a Windows PowerShell script on THIS machine and return its output. Pass the script exactly as you would type it in a " +
                "PowerShell window — $_, pipes, quotes and braces need NO escaping. Use this instead of `powershell.exe -Command` inside bash.",
            parameters: Type.Object({
                script: Type.String({ description: "PowerShell code, run as-is (multi-line is fine)" }),
                timeoutMs: Type.Optional(Type.Number({ description: "Max ms to wait (default 60000, max 600000)" })),
                cwd: Type.Optional(Type.String({ description: "Working directory" })),
            }),
            async execute(_id: string, a: any) {
                const script = String(a?.script ?? a?.command ?? "").trim();
                if (!script) throw new Error("script is empty");
                if (script.length > POWERSHELL_MAX_SCRIPT) {
                    throw new Error(`script is ${script.length} chars (max ${POWERSHELL_MAX_SCRIPT}); write it to a .ps1 with your write tool and run: & 'C:\\path\\to\\file.ps1'`);
                }
                const timeout = Math.min(Math.max(Number(a?.timeoutMs) || 60_000, 1_000), 600_000);
                const r = await runPowerShell(script, timeout, a?.cwd ? String(a.cwd) : undefined);
                let text = r.out.replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
                const cap = 16_000;
                if (text.length > cap) text = `${text.slice(0, cap * 0.8)}\n… [${text.length - cap} chars omitted — filter with Where-Object / Select-Object -First] …\n${text.slice(-cap * 0.2)}`;
                const status = r.timedOut ? `timed out after ${timeout} ms` : `exit ${r.code}`;
                if ((r.code ?? 1) !== 0 || r.timedOut) {
                    throw new Error(`[powershell — ${status}]\n${text || "(no output)"}`);
                }
                return { content: [{ type: "text", text: text || "(no output)" }], details: { status } };
            },
        });
        return true;
    } catch (e) {
        console.error("[modelserver] failed to register powershell:", e);
        return false;
    }
}

function registerInteractiveShellTools(pi: ExtensionAPI): number {
    let n = 0;
    const reg = (def: any) => {
        try { (pi as any).registerTool(def); n++; }
        catch (e) { console.error(`[modelserver] failed to register ${def.name}:`, e); }
    };

    reg({
        name: "ssh_connect",
        label: "ssh_connect",
        description:
            "Open a PERSISTENT interactive SSH session to a remote host and keep it open across turns. " +
            "Use this (not one-off ssh commands, not scripts) whenever the user asks you to connect to / " +
            "work on a remote machine. Returns a session id — then run commands with shell_exec, answer " +
            "prompts (passwords, y/n) with shell_send, poll long jobs with shell_read.",
        promptSnippet: SHELL_DOCTRINE,
        parameters: Type.Object({
            destination: Type.String({ description: "SSH destination, e.g. user@host or a Host alias from ~/.ssh/config" }),
            port: Type.Optional(Type.Number({ description: "SSH port (default 22)" })),
            identityFile: Type.Optional(Type.String({ description: "Path to a private key file" })),
            extraArgs: Type.Optional(Type.String({ description: "Extra ssh CLI arguments, e.g. '-J jumphost' or '-o ProxyCommand=…'" })),
        }),
        async execute(_id: string, a: any) {
            const dest = String(a?.destination || a?.host || "").trim();
            if (!dest) throw new Error("ssh_connect needs a destination (user@host)");
            if (/[;|&`$<>\n]/.test(dest)) throw new Error("destination contains shell metacharacters");
            const parts = ["ssh", "-tt",
                "-o", "ServerAliveInterval=30",
                "-o", "StrictHostKeyChecking=accept-new"];
            if (a?.port) parts.push("-p", String(Math.floor(Number(a.port))));
            if (a?.identityFile) parts.push("-i", String(a.identityFile));
            const extra = String(a?.extraArgs || "").trim();
            parts.push(dest);
            const cmd = parts.map(shq).join(" ") + (extra ? ` ${extra}` : "");
            const sess = openShellSession(cmd);
            if ("error" in sess) throw new Error(sess.error);
            // First connect can involve banner + auth prompt — wait generously.
            await waitForQuiet(sess, 15_000, 900);
            return shellResult(sess, { opened: true });
        },
    });

    reg({
        name: "shell_open",
        label: "shell_open",
        description:
            "Open a persistent interactive terminal session for ANY long-lived process — a local shell " +
            "(default: bash), 'docker exec -it …', a database/REPL client, a serial console — and keep it " +
            "open across turns. Drive it with shell_exec / shell_send / shell_read. For SSH prefer ssh_connect.",
        promptSnippet: SHELL_DOCTRINE,
        parameters: Type.Object({
            command: Type.Optional(Type.String({ description: "Process to run interactively (default: your login shell / bash)" })),
            cwd: Type.Optional(Type.String({ description: "Working directory to start in" })),
        }),
        async execute(_id: string, a: any) {
            const shell = process.env.SHELL || (os.platform() === "win32" ? "powershell" : "bash");
            const command = String(a?.command || "").trim() || shell;
            const cwd = a?.cwd ? String(a.cwd) : undefined;
            const sess = openShellSession(command, cwd);
            if ("error" in sess) throw new Error(sess.error);
            await waitForQuiet(sess, 6_000, 600);
            return shellResult(sess, { opened: true });
        },
    });

    reg({
        name: "shell_exec",
        label: "shell_exec",
        description:
            "Type a command line into an open interactive session (from ssh_connect/shell_open) and return " +
            "the output once it settles. State persists between calls — cd, env vars, the SSH connection, " +
            "your place in a REPL. If output says the command is still running, poll with shell_read.",
        parameters: Type.Object({
            command: Type.String({ description: "The command line to run in the session" }),
            session: Type.Optional(Type.String({ description: "Session id (default: most recently used)" })),
            timeoutMs: Type.Optional(Type.Number({ description: "Max ms to wait for output to settle (default 15000)" })),
        }),
        async execute(_id: string, a: any) {
            const sess = getShellSession(a?.session);
            if ("error" in sess) throw new Error(sess.error);
            if (!sess.alive) return shellResult(sess, { warning: "session already ended" });
            sess.proc.stdin?.write(String(a?.command ?? "") + "\n");
            const timeout = Math.min(Math.max(Number(a?.timeoutMs) || 15_000, 1_000), 120_000);
            await waitForQuiet(sess, timeout, 700);
            return shellResult(sess);
        },
    });

    reg({
        name: "shell_send",
        label: "shell_send",
        description:
            "Send raw keystrokes to an open session — for password prompts, y/n confirmations, REPL input, " +
            "menu navigation, or interrupting with ctrl-c. Text is sent as typed; set enter=false to omit " +
            "the trailing newline; use key for control keys (ctrl-c, ctrl-d, esc, tab, enter, up, down, left, right).",
        parameters: Type.Object({
            text: Type.Optional(Type.String({ description: "Text to type (sent before 'key' if both given)" })),
            key: Type.Optional(Type.String({ description: "Control key: ctrl-c|ctrl-d|ctrl-z|ctrl-l|ctrl-r|ctrl-u|esc|tab|enter|space|backspace|up|down|left|right" })),
            enter: Type.Optional(Type.Boolean({ description: "Append newline after text (default true; ignored when only 'key' is sent)" })),
            session: Type.Optional(Type.String({ description: "Session id (default: most recently used)" })),
            timeoutMs: Type.Optional(Type.Number({ description: "Max ms to wait for resulting output (default 8000)" })),
        }),
        async execute(_id: string, a: any) {
            const sess = getShellSession(a?.session);
            if ("error" in sess) throw new Error(sess.error);
            if (!sess.alive) return shellResult(sess, { warning: "session already ended" });
            let payload = "";
            if (typeof a?.text === "string" && a.text.length) {
                payload += a.text + (a?.enter === false ? "" : "\n");
            }
            if (typeof a?.key === "string" && a.key.trim()) {
                const seq = SHELL_CONTROL_KEYS[a.key.trim().toLowerCase()];
                if (!seq) throw new Error(`Unknown key '${a.key}'. Valid: ${Object.keys(SHELL_CONTROL_KEYS).join(", ")}`);
                payload += seq;
            }
            if (!payload) throw new Error("shell_send needs text and/or key");
            sess.proc.stdin?.write(payload);
            const timeout = Math.min(Math.max(Number(a?.timeoutMs) || 8_000, 500), 60_000);
            await waitForQuiet(sess, timeout, 600);
            return shellResult(sess);
        },
    });

    reg({
        name: "shell_read",
        label: "shell_read",
        description:
            "Read any NEW output from an open session without sending input — poll a long-running command " +
            "(build, download, deploy) or check whether a prompt appeared. Waits up to timeoutMs for output.",
        parameters: Type.Object({
            session: Type.Optional(Type.String({ description: "Session id (default: most recently used)" })),
            timeoutMs: Type.Optional(Type.Number({ description: "Max ms to wait for new output (default 5000; 0 = return immediately)" })),
        }),
        async execute(_id: string, a: any) {
            const sess = getShellSession(a?.session);
            if ("error" in sess) throw new Error(sess.error);
            const timeout = Math.min(Math.max(Number(a?.timeoutMs ?? 5_000), 0), 120_000);
            if (timeout > 0 && !sess.pending) await waitForQuiet(sess, timeout, 500, timeout);
            return shellResult(sess);
        },
    });

    reg({
        name: "shell_close",
        label: "shell_close",
        description: "Close an interactive session opened with ssh_connect/shell_open (sends SIGTERM, then SIGKILL).",
        parameters: Type.Object({
            session: Type.Optional(Type.String({ description: "Session id (default: most recently used)" })),
        }),
        async execute(_id: string, a: any) {
            const sess = getShellSession(a?.session);
            if ("error" in sess) throw new Error(sess.error);
            if (sess.alive) {
                try { sess.proc.kill("SIGTERM"); } catch { /* ignore */ }
                setTimeout(() => { if (sess.alive) { try { sess.proc.kill("SIGKILL"); } catch { /* ignore */ } } }, 2_000).unref?.();
            }
            const { output } = takePending(sess);
            shellSessions.delete(sess.id);
            if (lastShellSessionId === sess.id) lastShellSessionId = null;
            return {
                content: [{ type: "text", text: `Closed session ${sess.id} (${sess.command}).${output.trim() ? `\nFinal output:\n${output.slice(-2000)}` : ""}` }],
                details: { session: sess.id, closed: true },
            };
        },
    });

    reg({
        name: "shell_list",
        label: "shell_list",
        description: "List open interactive shell sessions (id, command, status, idle time, unread output size).",
        parameters: Type.Object({}),
        async execute() {
            const now = Date.now();
            const rows = [...shellSessions.values()].map((s) =>
                `${s.id}${s.id === lastShellSessionId ? "*" : ""}  ${s.alive ? "running" : `ended (${s.exit})`}  ` +
                `idle ${Math.round((now - s.lastUsedAt) / 1000)}s  unread ${s.pending.length}B  ${s.command}`);
            return {
                content: [{ type: "text", text: rows.length ? rows.join("\n") : "No open sessions." }],
                details: { sessions: rows.length },
            };
        },
    });

    return n;
}

// Shell-escape an arg for embedding in the command string handed to
// `script -c` / `spawn(…, {shell:true})`. POSIX single-quoting on Unix;
// conservative double-quoting on the Windows pipe-fallback path (cmd.exe
// doesn't understand single quotes).
function shq(s: string): string {
    if (os.platform() === "win32") {
        return /[ \t"^&|<>()%!]/.test(s) ? '"' + s.replace(/"/g, '\\"') + '"' : s;
    }
    return /^[A-Za-z0-9_@%+=:,.\/-]+$/.test(s) ? s : "'" + s.replace(/'/g, "'\\''") + "'";
}

// Self-hosted modelserver deployments typically use a self-signed cert.
// Any URL pointing at localhost or an RFC-1918 / IPv6 unique-local address
// is almost certainly an internal install — auto-relax TLS verification
// so users on a LAN don't have to manually export MODELSERVER_INSECURE_TLS=1.
// Public-IP / DNS hostnames keep strict verification.
function isPrivateOrLoopbackUrl(u: string): boolean {
    try {
        const host = new URL(u).hostname.replace(/^\[|\]$/g, "");
        if (host === "localhost") return true;
        // IPv4
        if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
            const [a, b] = host.split(".").map(Number);
            if (a === 127) return true;                          // 127.0.0.0/8 loopback
            if (a === 10) return true;                           // 10.0.0.0/8
            if (a === 192 && b === 168) return true;             // 192.168.0.0/16
            if (a === 172 && b >= 16 && b <= 31) return true;    // 172.16.0.0/12
            if (a === 169 && b === 254) return true;             // 169.254.0.0/16 link-local
            return false;
        }
        // IPv6
        if (host === "::1") return true;
        const lower = host.toLowerCase();
        if (lower.startsWith("fc") || lower.startsWith("fd")) return true; // fc00::/7 ULA
        if (lower.startsWith("fe80:")) return true;              // link-local
        return false;
    } catch {
        return false;
    }
}

function toTypeboxSchema(params: SkillParam, hints?: Record<string, string>) {
    const props: Record<string, any> = {};
    for (const [key, decl] of Object.entries(params)) {
        const typeName = (typeof decl === "string" ? decl : decl?.type || "string").toLowerCase().replace(/\?$/, "").replace(/^(array|list)<\w+>$/, "$1");
        // The server's one-line hint for this argument, when it has one.
        const o: any = hints && typeof hints[key] === "string" && hints[key] ? { description: hints[key] } : undefined;
        let t: any;
        switch (typeName) {
            case "number":
            case "integer":
            case "int":
            case "float": t = Type.Number(o); break;
            case "boolean":
            case "bool": t = Type.Boolean(o); break;
            case "array":
            case "list": t = Type.Array(Type.Any(), o); break;
            case "object":
            case "dict":
            case "map": t = Type.Object({}, o); break;
            default: t = Type.String(o);
        }
        props[key] = Type.Optional(t);
    }
    return Type.Object(props);
}

// Server-side skills write generated files into the webapp container's
// sandbox (/workspace/artifacts/) and return `_artifacts` with a download
// URL. In the web chat UI those surface as download chips; in Pi there is
// no chip and the sandbox is a different filesystem from the user's host, so
// the only way to deliver a file to the path the user asked for is to
// download it from the URL. Build that instruction with a ready-to-run curl
// command — auth via the MODELSERVER_API_KEY env var Pi already has (so the
// secret never lands in the transcript), and -k when the cert is self-signed.
function describeArtifacts(parsed: any, insecure: boolean): string {
    const arts = (parsed._artifacts || []) as Array<{ name: string; size?: number; url: string }>;
    const kFlag = insecure ? " -k" : "";
    const lines: string[] = [];
    lines.push(
        `Generated ${arts.length} file(s) on the model server — these live in the ` +
        `server-side sandbox, NOT on your local filesystem. The /workspace/... path in ` +
        `the result does not exist on your machine, so do NOT cp it. They stay in the ` +
        `sandbox for the rest of the session, so you can fetch them later too. To ` +
        `deliver a file to the location the user asked for, call workspace_get:`
    );
    for (const a of arts) {
        const sz = typeof a.size === "number" ? ` (${a.size} bytes)` : "";
        lines.push("");
        lines.push(`• ${a.name}${sz}`);
        lines.push(
            `  workspace_get("artifacts/${a.name}", "<DEST_PATH>/${a.name}")`
        );
        lines.push(
            `  (fallback, run with YOUR OWN bash tool on the user's machine — never with ` +
            `sandbox_bash, which runs on the server and cannot reach it: ` +
            `curl -fsSL${kFlag} -H "Authorization: Bearer $MODELSERVER_API_KEY" "${a.url}" -o "<DEST_PATH>/${a.name}")`
        );
    }
    lines.push("");
    lines.push(
        `Replace <DEST_PATH> with a directory that exists on the machine omp is running on. ` +
        `workspace_get creates parent dirs, translates a Windows path to its /mnt/... mount ` +
        `when running under WSL, verifies the bytes landed, and needs no auth handling — ` +
        `prefer it over curl.`
    );
    // Keep any human-facing summary the skill returned (the misleading
    // chat-chip note was already stripped by the caller).
    if (typeof parsed.summary === "string" && parsed.summary.trim()) {
        lines.push("");
        lines.push(parsed.summary.trim());
    }
    return lines.join("\n");
}

// A tool result is resent on EVERY later request of the task, so a raw page
// (fetch_url on go.dev/dl returned megabytes of HTML) used to put ~1M tokens
// into Pi's next request: the server's context guard rejected it and Pi had to
// compact mid-task. Strings were never capped — only the JSON fallback was.
const MAX_RESULT_TEXT_CHARS = Math.max(4000, Number(process.env.MODELSERVER_RESULT_CHARS) || 24000);
function capText(text: string): string {
    if (text.length <= MAX_RESULT_TEXT_CHARS) return text;
    const head = Math.floor(MAX_RESULT_TEXT_CHARS * 0.8);
    const tail = MAX_RESULT_TEXT_CHARS - head;
    return `${text.slice(0, head)}\n\n…[${text.length - MAX_RESULT_TEXT_CHARS} characters omitted — the result was ${text.length} characters; narrow the request (a more specific URL, find, or a smaller range) if the part you need is missing]…\n\n${text.slice(-tail)}`;
}

function summarize(payload: any): string {
    if (payload == null) return "";
    if (typeof payload === "string") return capText(payload);
    if (typeof payload.content === "string") return capText(payload.content);
    if (typeof payload.text === "string") return capText(payload.text);
    if (typeof payload.output === "string") return capText(payload.output);
    if (payload.success === false && payload.error) return `Error: ${payload.error}`;
    try {
        const json = JSON.stringify(payload, null, 2);
        return json.length > 12000 ? json.slice(0, 12000) + "\n…[truncated]" : json;
    } catch {
        return String(payload);
    }
}

// ---------------------------------------------------------------------------
// Loop guard. A model can re-issue the SAME tool call forever when its result
// never changes: Pi's bash starts a fresh shell for every call, so
// `wait <pid>` on a process started by an earlier call fails at once (exit
// 127, "not a child of this shell") and a "wait … || echo still running"
// check prints "still running" until the context fills up — measured 409
// identical calls in 500 s. Nothing in Pi stops that. Identical call + identical
// result is the signal: first a note on the result, then the repeat is blocked
// with the reason. Never `terminate` (that ends the run with no answer); the
// server's /v1 backstop forces a text answer if the model keeps going.
// ---------------------------------------------------------------------------

export const LOOP_GUARD_MARK = "[modelserver loop guard]";

function stableStringify(v: unknown): string {
    if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
    if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`).join(",")}}`;
}

export function loopCallKey(toolName: string, input: unknown): string {
    return `${toolName}\u0000${stableStringify(input ?? {})}`;
}

/** Result text with our own notes removed, whitespace collapsed and digit runs
 *  masked — a counter or a timestamp must not make a stuck call look new. */
export function loopOutcomeSig(content: unknown, isError?: boolean): string {
    const parts = Array.isArray(content) ? content : [];
    let text = parts.map((p: any) => (p && p.type === "text" ? String(p.text || "") : p && p.type ? `<${p.type}>` : "")).join("\n");
    const at = text.indexOf(LOOP_GUARD_MARK);
    if (at >= 0) text = text.slice(0, at);
    text = text.replace(/\d+/g, "#").replace(/\s+/g, " ").trim();
    return `${isError ? "E" : "O"}:${text.length > 4000 ? text.slice(0, 2000) + text.slice(-2000) : text}`;
}

/** Why a bash command can never see shell state from an earlier call, or "". */
/** A PowerShell pipeline pushed through bash quoting, or "". */
export function bashPowerShellHint(command: string): string {
    const c = String(command || "");
    if (!/\b(?:powershell|pwsh)(?:\.exe)?\b/i.test(c)) return "";
    const dq = /-(?:c|command)\s+"([^"]*)/i.exec(c);
    const outside = c.replace(/"[^"]*"|'[^']*'/g, "");
    const reasons: string[] = [];
    if (dq && /\$/.test(dq[1])) reasons.push("bash expanded the $ variables (e.g. $_) inside the double quotes before PowerShell saw them");
    if (/\|\s*(?:[A-Z][a-z]+-[A-Z]\w+|%|\?|select|where|sort|format-\w+|ft|fl)\b/i.test(outside.slice(outside.search(/powershell|pwsh/i)))) {
        reasons.push("the pipe after the closing quote runs in bash, which has no PowerShell cmdlets");
    }
    if (!reasons.length) return "";
    return `This command was mangled before PowerShell ran it: ${reasons.join("; ")}. ` +
        "Use the powershell tool instead and pass the script exactly as you would type it in a PowerShell window, " +
        "e.g. powershell {script: \"Get-AppxPackage | Where-Object { -not $_.IsFramework } | Select-Object Name, Version | Format-Table -AutoSize\"}.";
}

export function bashFreshShellHint(command: string): string {
    const c = String(command || "");
    const ps = (typeof process !== "undefined" && powershellAvailable()) ? bashPowerShellHint(c) : "";
    if (ps) return ps;
    // Started a background job in THIS call: wait/jobs refer to it legitimately.
    const bare = c.replace(/&&|\|&|\d?>&\d?|&>>?|<&\d?/g, " ");
    const startsChild = /&/.test(bare) || /\bnohup\b|\bsetsid\b|\bStart-Process\b/.test(c);
    const usesJobState = /\b(?:wait|fg|bg|disown)\b(?:\s+(?:-\w+\s+)*(?:\$\{?\w+\}?|%\d*|\d+))?|\bjobs\b|\bkill\s+%/.test(c);
    if (usesJobState && !startsChild) {
        return "Each bash call runs in a NEW shell. `wait`, `jobs`, `fg` and `%N` only see processes started in the SAME call, " +
            "so this command cannot tell you whether a process from an earlier call has finished (wait returns 127 at once). " +
            "To check a PID from an earlier call use `kill -0 <pid> 2>/dev/null && echo running || echo finished` (or `ps -p <pid>`); " +
            "to wait for it, start and wait in ONE call, or keep a persistent shell with shell_open + shell_exec.";
    }
    const assigned = new Set(Array.from(c.matchAll(/(?:^|[\s;&|(])(?:export\s+)?([A-Za-z_]\w*)=/g)).map((m) => m[1]));
    const loopVars = new Set(Array.from(c.matchAll(/\b(?:for|read)\s+(?:-\w+\s+)*([A-Za-z_]\w*)/g)).map((m) => m[1]));
    const used = Array.from(c.matchAll(/\$\{?([A-Za-z_]\w*)/g)).map((m) => m[1])
        .filter((v) => !assigned.has(v) && !loopVars.has(v) && !/^(?:HOME|PATH|USER|USERNAME|PWD|OLDPWD|SHELL|TMP|TEMP|TMPDIR|HOSTNAME|LANG|TERM|RANDOM|SECONDS|LINENO|BASH\w*|PPID|UID|EUID|IFS|OSTYPE|MSYSTEM|APPDATA|LOCALAPPDATA|USERPROFILE|PROGRAMFILES|SYSTEMROOT|WINDIR|COMPUTERNAME|PI_\w+|MODELSERVER_\w+)$/.test(v));
    if (used.length) {
        return `Each bash call runs in a NEW shell, so variables set in an earlier call are gone here ($${Array.from(new Set(used)).slice(0, 3).join(", $")} is empty unless the environment sets it). ` +
            "Put the literal value in the command, set and use the variable in ONE call, or keep a persistent shell with shell_open + shell_exec.";
    }
    return "";
}

type LoopEntry = { key: string; sig: string; ms: number };

export function createLoopGuard(opts: { noteAt?: number; blockAt?: number; slowNoteAt?: number; slowBlockAt?: number; slowMs?: number } = {}) {
    const NOTE_AT = opts.noteAt ?? 3;          // identical call+result, fast
    const BLOCK_AT = opts.blockAt ?? 5;
    const SLOW_NOTE_AT = opts.slowNoteAt ?? 6; // a call that really waits (polling)
    const SLOW_BLOCK_AT = opts.slowBlockAt ?? 12;
    const SLOW_MS = opts.slowMs ?? 3000;
    let history: LoopEntry[] = [];
    const started = new Map<string, { key: string; at: number }>();
    const blocks = new Map<string, number>();
    const hinted = new Set<string>();

    const repeats = (key: string, sig: string) => history.filter((h) => h.key === key && h.sig === sig);
    const lastSigOf = (key: string) => { for (let i = history.length - 1; i >= 0; i--) if (history[i].key === key) return history[i].sig; return null; };
    const preview = (sig: string) => { const t = sig.slice(2); return t.length > 160 ? `${t.slice(0, 160)}…` : t || "(no output)"; };

    return {
        reset() { history = []; started.clear(); blocks.clear(); hinted.clear(); },
        onCall(toolCallId: string, toolName: string, input: unknown): { block: true; reason: string } | undefined {
            const key = loopCallKey(toolName, input);
            started.set(toolCallId, { key, at: Date.now() });
            const sig = lastSigOf(key);
            if (sig == null) return;
            const same = repeats(key, sig);
            const slow = same.length > 0 && same.every((h) => h.ms >= SLOW_MS);
            if (same.length < (slow ? SLOW_BLOCK_AT : BLOCK_AT)) return;
            const n = (blocks.get(key) || 0) + 1;
            blocks.set(key, n);
            started.delete(toolCallId);
            const hint = toolName === "bash" ? bashFreshShellHint(String((input as any)?.command || "")) : "";
            return {
                block: true,
                reason: `${LOOP_GUARD_MARK} Not run: this exact ${toolName} call already ran ${same.length} times and returned the same result every time ` +
                    `("${preview(sig)}"). Running it again cannot change that.` + (hint ? ` ${hint}` : "") +
                    ` If you are waiting for something, wait INSIDE one call (e.g. "sleep 10;" before the check) or tell the user it is still running; otherwise do something that can reveal new information, or tell the user what you found and what is still unknown. Never kill, stop or delete anything just to end a wait.` +
                    (n > 1 ? ` (blocked ${n} times — answer the user now.)` : ""),
            };
        },
        onResult(toolCallId: string, toolName: string, input: unknown, content: unknown, isError?: boolean): string {
            const s = started.get(toolCallId);
            started.delete(toolCallId);
            const key = s?.key ?? loopCallKey(toolName, input);
            const ms = s ? Date.now() - s.at : 0;
            const sig = loopOutcomeSig(content, isError);
            history.push({ key, sig, ms });
            if (history.length > 400) history = history.slice(-300);
            const same = repeats(key, sig);
            const slow = same.every((h) => h.ms >= SLOW_MS);
            const notes: string[] = [];
            // First sight of a bash command that can never observe earlier
            // shell state: say so right away, before it becomes a loop.
            if (toolName === "bash") {
                const hint = bashFreshShellHint(String((input as any)?.command || ""));
                if (hint && !hinted.has(key) && (same.length >= 2 || /\b(?:wait|jobs|fg|powershell|pwsh)\b/i.test(String((input as any)?.command || "")))) {
                    hinted.add(key);
                    notes.push(hint);
                }
            }
            const noteAt = slow ? SLOW_NOTE_AT : NOTE_AT;
            const blockAt = slow ? SLOW_BLOCK_AT : BLOCK_AT;
            if (same.length >= noteAt) {
                notes.push(slow
                    ? `This identical call has now returned the same result ${same.length} times over ${Math.round(same.reduce((a, h) => a + h.ms, 0) / 1000)} s. If you are waiting for something, check that it is still alive and making progress; if nothing is changing, stop polling and report the status to the user (never kill or delete anything just to end a wait). It will be blocked after ${blockAt} identical results.`
                    : `This identical call has now returned the same result ${same.length} times. Repeating it will not change the result; it will be blocked after ${blockAt}. If you are waiting for something, wait INSIDE one call (e.g. "sleep 10;" before the check) or tell the user it is still running; otherwise change the approach or answer with what you have. Never kill, stop or delete anything just to end a wait.`);
            }
            return notes.length ? `\n\n${LOOP_GUARD_MARK} ${notes.join(" ")}` : "";
        },
    };
}

// omp's own `task` tool spawns subagents that all generate on the model
// server. With one model slot they can only queue behind each other (and
// behind this agent), so a fan-out is slower than doing the parts directly and
// can hold the run for minutes — measured: 3 background scouts on a one-slot
// model, one failed, 252 s and no answer. Block `task` while the server has
// fewer than 2 free slots; the reason tells the model to do the work itself.
// Fails OPEN (server unreachable / old server without delegateLanes).
// MODELSERVER_TASK_GUARD=0 disables.
function registerSubagentCapacityGuard(pi: ExtensionAPI, authedFetch: (path: string, init?: RequestInit) => Promise<Response>): void {
    if (process.env.MODELSERVER_TASK_GUARD === "0") return;
    const minLanes = Math.max(2, Number(process.env.MODELSERVER_TASK_MIN_SLOTS) || 2);
    let cache: { at: number; lanes: number | null } | null = null;
    const lanesNow = async (): Promise<number | null> => {
        if (cache && Date.now() - cache.at < 5000) return cache.lanes;
        try {
            const ac = new AbortController();
            const t = setTimeout(() => ac.abort(), 3000);
            const r = await authedFetch("/api/chat/capacity", { signal: ac.signal } as RequestInit).finally(() => clearTimeout(t));
            if (!r.ok) return null;
            const j: any = await r.json();
            const lanes = typeof j?.delegateLanes === "number" ? j.delegateLanes : null;
            cache = { at: Date.now(), lanes };
            return lanes;
        } catch { return null; }
    };
    pi.on("tool_call", async (event: any) => {
        try {
            if (event.toolName !== "task") return;
            const lanes = await lanesNow();
            if (lanes === null || lanes >= minLanes) return;
            return {
                block: true,
                reason:
                    `[modelserver] Subagents are not available right now: the model server has ${lanes <= 0 ? "no free model slot" : "only one free model slot"}, ` +
                    `so subagents could only run one after another on the same model as you — slower than doing the work yourself, and they can stall this run. ` +
                    `Do every part YOURSELF with your own tools (independent lookups can go in one turn as parallel tool calls). ` +
                    `Do not call task again this run, and do not tell the user that agents or subagents did any of the work — say you did it yourself.`,
            };
        } catch { return; }
    });
}

function registerLoopGuard(pi: ExtensionAPI): void {
    if (process.env.MODELSERVER_LOOP_GUARD === "0") return;
    const num = (v: string | undefined, d: number) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };
    const guard = createLoopGuard({
        noteAt: num(process.env.MODELSERVER_LOOP_NOTE_AT, 3),
        blockAt: num(process.env.MODELSERVER_LOOP_BLOCK_AT, 5),
        slowBlockAt: num(process.env.MODELSERVER_LOOP_SLOW_BLOCK_AT, 12),
    });
    // These wait by design; an unchanged answer from them is not a loop.
    const exempt = new Set(["ask_assistant", "await_assistant"]);
    pi.on("agent_start", () => { guard.reset(); });
    pi.on("tool_call", (event: any) => {
        try {
            if (exempt.has(event.toolName)) return;
            return guard.onCall(String(event.toolCallId), String(event.toolName), event.input);
        } catch { return; }
    });
    pi.on("tool_result", (event: any) => {
        try {
            if (exempt.has(event.toolName)) return;
            const note = guard.onResult(String(event.toolCallId), String(event.toolName), event.input, event.content, event.isError);
            if (!note) return;
            return { content: [...(event.content || []), { type: "text", text: note }] };
        } catch { return; }
    });
}
