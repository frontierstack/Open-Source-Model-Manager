/**
 * Core memory — ONE living memory per THEME of work, per account.
 *
 * The model's memory of this account is not a pile of facts, preferences and
 * one-off lessons. It is a small set of CORE MEMORIES, one per kind of work
 * it does for the user — research, coding, data analysis, documents, media,
 * security analysis, automations — and every task the model completes flows
 * into the core memory for its theme and refines it: the run statistics move,
 * the best approach is kept, pitfalls and lessons accrue, and a background
 * refinement rewrites the theme's PLAYBOOK (the living guidance the model
 * reads on the next task of that theme) from the accumulated evidence. So the
 * research memory is "how I do research for this user", and it changes and
 * improves over time instead of sprawling.
 *
 * Why this replaced the fact/preference/limitation store (2026-09-22): the
 * user watched auto-extracted facts and typed "learnings" surface on turns
 * they had nothing to do with and steer answers wrong, while the experience
 * that would actually have helped (how the last research task went) was
 * fragmented across dozens of task-similarity records that rarely matched.
 * A theme is coarse enough to ALWAYS match when it applies and narrow enough
 * to be about the work at hand.
 *
 * What is injected on a turn: the ONE core memory whose theme the ask belongs
 * to (nothing when the ask has no theme — a greeting, a plain question),
 * rendered lean (playbook, proven approach, lessons, avoid list, the user's
 * own notes for that theme) and framed as the model's own working experience,
 * never as facts about the user.
 *
 * Pure logic + the JSON store live here. `server.js` wires the turn hooks and
 * the routes, and injects the LLM (refinement is optional: the deterministic
 * parts — stats, best approach, lessons, pitfalls — always land).
 *
 * Storage: /models/.modelserver/core-memory/<userIdSafe>.json (plain JSON,
 * temp+rename, one write queue per user). One file = all of an account's
 * core memories + its Pi cursors.
 */

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const memoryStats = require('./memoryStats');
const selfCorrect = require('./selfCorrect');
const experienceMemory = require('./experienceMemory');

const toolKnowledge = require('./toolKnowledge');
const DATA_DIR = '/models/.modelserver';
const STORE_DIR = path.join(DATA_DIR, 'core-memory');

const MAX_LESSONS = parseInt(process.env.CORE_MEMORY_MAX_LESSONS, 10) || 8;
const MAX_AVOID = parseInt(process.env.CORE_MEMORY_MAX_AVOID, 10) || 6;
const MAX_EPISODES = parseInt(process.env.CORE_MEMORY_MAX_EPISODES, 10) || 8;
const MAX_HISTORY = 6;                 // playbook versions kept for the panel
const PLAYBOOK_MAX_CHARS = parseInt(process.env.CORE_MEMORY_PLAYBOOK_CHARS, 10) || 1100;
const NOTES_MAX_CHARS = 1500;
const LESSON_MAX_CHARS = 220;
// The model rewrites a playbook only once a theme has this many completed
// tasks. Measured on the first live run: refining from ONE task produced
// specifics that would have hurt the next one ("switch to <that site>",
// "never retry web") — a single task cannot tell a pattern from an accident.
const MIN_REFINE_RUNS = parseInt(process.env.CORE_MEMORY_REFINE_MIN_RUNS, 10) || 2;

function log(...a) { console.log('[coreMemory]', ...a); }
function nowIso() { return new Date().toISOString(); }
function userIdSafe(userId) { return String(userId || 'default').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120); }
function estimateTokens(text) { return Math.ceil(String(text || '').length / 3); }
function clean(s, max) { return String(s || '').replace(/\s+/g, ' ').trim().slice(0, max); }

// ---------------------------------------------------------------------------
// Themes
// ---------------------------------------------------------------------------
// Ordered most-specific → most-generic; the order is the tie-break. Each theme
// owns a set of tools (a tool call is one vote), a text pattern (the ask), and
// the attachment kinds that imply it. Security sits FIRST and its text cue
// weighs more because its tools are coding's tools (run_python over a pcap).

// Tools of a terminal agent (omp/Pi) running on the USER'S OWN machine. Chat
// never has these names (its file tools are read_file/grep_code/run_bash), so a
// vote for them can only come from the /v1 bridge.
const HOST_TOOLS = ['bash', 'powershell', 'read', 'write', 'edit', 'grep', 'glob', 'find', 'ls', 'task', 'todo_write',
    'shell_open', 'shell_exec', 'shell_send', 'shell_read', 'shell_close', 'shell_list', 'ssh_connect', 'notebook_edit'];
const HOST_TEXT_RE = /\b((my|this|the) (computer|machine|pc|laptop|desktop|system|box)|on my (pc|computer|machine|laptop)|installed (apps|programs|software)|task manager|event viewer|registry|powershell|windows (defender|update|firewall|services?)|startup (apps|items|programs)|my (files|folders|downloads|desktop)|appdata)\b|[a-z]:[\\/]|%[a-z]+%/i;

const THEMES = [
    {
        // Work done by a terminal agent on the user's own computer. Kept apart
        // from everything else: its steps (bash/PowerShell on Windows, local
        // file reads) mean nothing to the web chat, and mixed in they filled the
        // Research/Coding playbooks with "validate via bash first" (2026-11-06).
        key: 'host', label: 'Your computer',
        description: 'Work the terminal agent (omp) does on your own machine: shell commands, PowerShell, local files, system checks.',
        tools: HOST_TOOLS,
        text: HOST_TEXT_RE,
        textWeight: 3,
        agentOnly: true,      // the text cue counts only on the terminal-agent surface
        attachments: [],
    },
    {
        key: 'security', label: 'Security analysis',
        description: 'Malware and packet-capture analysis, OSINT, binary/CTF work, IOC and vulnerability audits, log forensics.',
        // The reverse-engineering toolchain belongs here (2026-11-07): owned by
        // no theme, "reverse engineer the .exe in this repo" scored Coding on
        // the clone/scan/extract steps around it.
        tools: ['hex_dump', 'extract_strings', 'xor_bytes', 'hex_convert', 'virustotal_lookup', 'dns_lookup', 'whois_lookup', 'analyze_pe', 'yara_scan',
            'disassemble', 'decompile', 'binary_info', 'gdb_batch', 'unpack_upx', 'unpack_binary', 'deobfuscate_script', 'capabilities', 'emulate', 'inspect_msi', 'parse_pem'],
        text: /\b(malware|malicious|ioc|c2\b|beacon|pcap(ng)?|packet capture|wireshark|tcpdump|osint|ctf\b|reverse[- ]?engineer\w*|disassembl\w+|decompil\w+|keygen|shellcode|exploit|vulnerab\w+|cve[- ]?\d|phishing|ransomware|trojan|backdoor|infected|suspicious|threat|forensic\w*|virustotal|evtx|event logs?|security (audit|review|analysis)|pentest|penetration|attacker|compromise[ds]?|indicators? of compromise)\b/i,
        textWeight: 3,
        attachments: ['capture'],
    },
    {
        key: 'data-analysis', label: 'Data analysis',
        description: 'Spreadsheets, CSV/SQL, statistics, charts and time series.',
        tools: ['read_xlsx', 'create_xlsx', 'query_sqlite', 'csv_describe', 'spreadsheet_query', 'render_chart', 'fetch_timeseries', 'chart_plot', 'read_csv'],
        text: /\b(spreadsheet|excel|csv|tsv|xlsx?|pivot|charts?|graph(s| it| this)?|plot|visuali[sz]e|dashboard|histogram|scatter|dataset|statistic\w*|averages?|median|sql query|time ?series|stock (price|chart)|ticker|correlat\w+|forecast|retention|cohorts?|churn|funnel|conversion rates?|kpis?|metrics|installs|analy[sz]e (this|the|my) (data|csv|numbers|results)|(data|csv|spreadsheet) analysis|(new|newer|latest|updated) data)\b/i,
        textWeight: 1.5,
        attachments: ['spreadsheet'],
    },
    {
        key: 'media', label: 'Images, audio & video',
        description: 'Images and screenshots (OCR, transforms, finding pictures), audio transcription, video.',
        tools: ['ocr_image', 'transform_image', 'find_image', 'find_video', 'sniff_media_streams', 'transcribe_audio', 'analyze_video', 'download_video', 'screenshot', 'image_info'],
        text: /\b(images?|pictures?|photos?|screenshots?|ocr|videos?|audio|transcri\w+|voice memo|podcast|thumbnail|resize|crop|rotate|mp4|mp3|wav|png|jpe?g|gif|logo|wallpaper)\b/i,
        textWeight: 1.5,
        attachments: ['image', 'audio', 'video'],
    },
    {
        key: 'documents', label: 'Documents & email',
        description: 'Reading PDFs, Word files and emails; writing reports and documents.',
        tools: ['read_pdf', 'create_pdf', 'html_to_pdf', 'create_docx', 'read_docx', 'read_email_file', 'create_email', 'read_document_chunk', 'markdown_to_docx'],
        text: /\b(pdf|docx?|word (document|file)|report|emails?|\.eml|\.msg|inbox|memo|letter|invoice|contract|whitepaper|summari[sz]e (this|the) (document|file|paper|pdf)|write[- ]?up|documentation)\b/i,
        textWeight: 1.5,
        attachments: ['pdf', 'document', 'email'],
    },
    {
        key: 'automation', label: 'Scheduled work',
        description: 'Handing recurring or watched work to Argus, the background agent (monitors, digests, alerts).',
        tools: ['send_to_argus'],
        text: /\b(automat(e|ion|ions)|every (morning|day|hour|week|night|monday|weekday)|schedule[ds]?|recurring|cron|alert me|notify me|remind me|monitor (a|the|this|my) |digest|when(ever)? .{0,30}(changes|updates|posts))\b/i,
        textWeight: 2,
        attachments: [],
    },
    {
        key: 'coding', label: 'Coding',
        description: 'Writing, running, debugging and reviewing code; exploring repositories and archives.',
        tools: ['compile_code', 'build_web_app', 'run_app', 'code_libraries', 'run_python', 'run_node', 'run_npm', 'run_bash', 'run_powershell', 'create_file', 'append_to_file', 'replace_lines', 'preview_html', 'grep_code', 'outline_file', 'scan_source_files', 'git_clone_shallow', 'git_status', 'git_diff', 'git_log', 'git_branch', 'git_blame', 'list_directory', 'read_file', 'head_file', 'tail_file', 'extract_archive', 'tar_extract', 'unzip_file', 'search_files', 'get_file_metadata', 'move_file', 'copy_file', 'make_downloadable'],
        // Coding WORK (write, fix, build, run). Naming a language or a runtime
        // is only a TOPIC: "the latest versions of Node.js, Bun and Deno" is a
        // research question, and with the names counted as work it tied with
        // Research and won on list order, so research asks recalled the
        // Coding playbook (npm-tarball and decompiler tips).
        text: /\b(code|codebase|repo(sitory)?|scripts?|functions?|class(es)?|bug|debug|refactor|compile|(build|make|write|create) (me )?(a |an )?([\w-]+ ){0,2}(app|game|page|web ?site|site|tool|script|cli|program|bot|extension|plugin|web ?app)|endpoint|regex|package\.json|unit tests?|stack ?trace|traceback|web ?app|syntax error|exception|implement\w*)\b/i,
        textWeight: 1.5,
        topic: /\b(python|javascript|typescript|node\.?js|deno|bun|react|vue|angular|svelte|html|css|api|sql|npm|pip|library|framework|rust|golang|java|c\+\+|c#|php|ruby|kotlin|swift|game|website)\b/i,
        topicWeight: 0.5,
        attachments: ['code', 'archive'],
    },
    {
        key: 'research', label: 'Research',
        description: 'Looking things up on the web, comparing options, gathering sources, current events.',
        tools: ['web', 'web_search', 'fetch_url', 'crawl_pages', 'scrapling_fetch', 'playwright_fetch', 'playwright_interact', 'download_html', 'parse_rss'],
        text: /\b(research|search(es)?|look ?(it )?up|find (out|me|the|a|info)|latest|newest|news|current|recent|who is|what is (the )?(price|cost|status)|compare|comparison|vs\.?|versus|reviews? of|release dates?|released|versions?|what'?s new|changelog|best .{0,30} for|sources?|cite|citations?|articles?|according to|online|google|wikipedia|trending|announced|benchmarks?|(summari[sz]e|read|explain|what does) (this |the |that )?(article|page|post|blog|link|thread))\b/i,
        textWeight: 1.5,
        attachments: [],
    },
];
const GENERAL_THEME = { key: 'general', label: 'General tasks', description: 'Tool-using work that fits no other theme.' };
const THEME_BY_KEY = new Map(THEMES.map(t => [t.key, t]));
THEME_BY_KEY.set(GENERAL_THEME.key, GENERAL_THEME);
const TOOL_THEME = new Map();
for (const t of THEMES) for (const tool of t.tools) if (!TOOL_THEME.has(tool)) TOOL_THEME.set(tool, t.key);

function themeInfo(key) {
    const t = THEME_BY_KEY.get(key) || GENERAL_THEME;
    return { key: t.key, label: t.label, description: t.description };
}
function allThemes() { return [...THEMES.map(t => themeInfo(t.key)), themeInfo('general')]; }

/** Attachment kinds from the request's attachments (names + mime types). */
function deriveAttachmentKinds(attachments) {
    const kinds = new Set();
    let archiveRe = null;
    try { archiveRe = require('./archiveExtractor').ARCHIVE_EXT_RE; } catch (_) { archiveRe = /\.(zip|tar|tgz|gz|7z|rar)$/i; }
    for (const a of (Array.isArray(attachments) ? attachments : [])) {
        const name = String(a?.filename || a?.name || '').toLowerCase();
        const mime = String(a?.mimeType || a?.type || '').toLowerCase();
        if (/\.(eml|msg)$/.test(name) || mime.includes('message/')) kinds.add('email');
        else if (/\.(pcap|pcapng|cap|evtx|etl)$/.test(name)) kinds.add('capture');
        else if (/\.(xlsx|xls|csv|tsv)$/.test(name) || mime.includes('spreadsheet') || mime.includes('csv')) kinds.add('spreadsheet');
        else if (/\.pdf$/.test(name) || mime.includes('pdf')) kinds.add('pdf');
        else if (/\.(docx?|odt|rtf)$/.test(name) || mime.includes('word') || mime.includes('officedocument.wordprocessing')) kinds.add('document');
        else if (/\.(png|jpe?g|gif|bmp|tiff?|webp)$/.test(name) || mime.startsWith('image/')) kinds.add('image');
        else if (/\.(mp4|mov|webm|mkv|avi|m4v|mpe?g)$/.test(name) || mime.startsWith('video/')) kinds.add('video');
        else if (/\.(mp3|wav|m4a|flac|ogg|aac)$/.test(name) || mime.startsWith('audio/')) kinds.add('audio');
        else if (archiveRe && archiveRe.test(name)) kinds.add('archive');
        else if (/\.(jsx?|tsx?|py|go|rs|java|c|cpp|h|hpp|rb|php|sh|json|ya?ml|toml)$/.test(name)) kinds.add('code');
    }
    return kinds;
}

/**
 * Which theme a turn belongs to. Post-turn: the tools that ran carry the
 * decision (one vote each, successful calls only), the ask and attachments
 * add weight. Pre-turn (no tools yet): the ask + attachments alone, and a
 * plain question with no theme cue returns null so NOTHING is injected.
 * `{ theme, label, scores, confident }`.
 */
// Phrases whose "code" is not programming ("What area is zip code 55904" was
// filed under Coding and became its proven approach).
const NON_CODE_RE = /\b(zip|postal|post|area|country|dialing|promo|promotional|discount|coupon|voucher|gift|referral|qr|bar|morse|dress|tax|error|status|verification|confirmation|access|security|activation|product|license|airport|iata|naics|sic|icd|cpt)[ -]?codes?\b/gi;

const GENERIC_TOOLS = new Set(['run_python', 'run_node', 'run_bash', 'read_file', 'head_file', 'tail_file', 'list_directory',
    'search_files', 'get_file_metadata', 'make_downloadable', 'extract_archive', 'unzip_file', 'tar_extract', 'copy_file', 'move_file']);

const REPO_LINK_RE = /(?:^|[\s(<])(?:https?:\/\/)?(?:www\.)?(?:github\.com|gitlab\.com|bitbucket\.org)\/[\w.-]+\/[\w.-]+\/?(?=$|[\s)>#?])/i;

function classifyTheme({ toolLabels = [], userText = '', attachmentKinds = new Set(), hasTools = null, hostAgent = false } = {}) {
    const scores = new Map();
    const bump = (k, w) => scores.set(k, (scores.get(k) || 0) + w);
    // A bare repository link is coding work, and carries no other words to go on.
    if (REPO_LINK_RE.test(String(userText || ''))) bump('coding', 1.5);
    // Words inside a URL are its path, not the user's intent: the ".html"
    // of an article link filed "summarize <article>" under Coding.
    const q = clean(String(userText || '').replace(/\b(?:https?:\/\/|www\.)\S+/gi, ' link ').replace(NON_CODE_RE, ' '), 4000);
    for (const label of toolLabels) {
        const k = TOOL_THEME.get(label);
        // Interpreters and plain file reads serve every kind of work (a CSV
        // retention analysis is run_python + read_file); they lean, the ask decides.
        if (k) bump(k, GENERIC_TOOLS.has(label) ? 0.5 : 1);
    }
    for (const t of THEMES) {
        if (t.agentOnly && !hostAgent) continue;
        if (t.text && q && t.text.test(q)) bump(t.key, t.textWeight || 1.5);
        if (t.topic && q && t.topic.test(q)) bump(t.key, t.topicWeight || 0.5);
        for (const kind of t.attachments) if (attachmentKinds && attachmentKinds.has && attachmentKinds.has(kind)) bump(t.key, 2);
    }
    // Asking for reverse engineering IS the task, whatever repo/file tools get
    // the binary onto disk first (clone, scan, extract all score Coding).
    if (q && RE_TEXT.test(q)) bump('security', 2);
    let best = null;
    for (const t of THEMES) {
        const s = scores.get(t.key) || 0;
        if (s <= 0) continue;
        if (!best || s > best.score) best = { key: t.key, score: s };
    }
    const usedTools = hasTools == null ? toolLabels.length > 0 : !!hasTools;
    // Before the turn, a topic word alone ("game", "python") is not a theme:
    // "when does the new Zelda game come out?" recalled the Coding playbook.
    if (best && !usedTools && best.score < 1) best = null;
    if (!best) {
        if (usedTools) return { theme: 'general', label: GENERAL_THEME.label, scores: Object.fromEntries(scores), confident: false };
        return null;
    }
    const second = [...scores.entries()].filter(([k]) => k !== best.key).reduce((m, [, v]) => Math.max(m, v), 0);
    return { theme: best.key, label: themeInfo(best.key).label, scores: Object.fromEntries(scores), confident: best.score >= second + 1 };
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

// The two-model hand-off's own chips. They are the pair's plumbing (a brief,
// jobs handed to the other model), never a step of the task, and first_pass is
// not a tool any model can call. Older records learned them as method ("first
// use first_pass to prepare a brief"); scrubPairTools removes that on read.
const PAIR_TOOLS = ['first_pass', 'ask_assistant', 'await_assistant'];
const PAIR_TOOL_RE = /\b(?:first_pass|ask_assistant|await_assistant)\b/;

function scrubApproachText(text) {
    return String(text || '')
        .split(/\s*→\s*/)
        .filter(seg => seg && !/^(?:first_pass|ask_assistant|await_assistant)\b/.test(seg.trim()))
        .join(' → ');
}

// Returns true when the record changed. The playbook loses only the sentences
// that name a pair tool; a changed playbook is marked dirty so the next
// recorded task re-refines it from clean evidence.
function scrubPairTools(rec) {
    if (!rec || typeof rec !== 'object') return false;
    let changed = false;
    if (rec.bestApproach && Array.isArray(rec.bestApproach.steps)) {
        const steps = rec.bestApproach.steps.filter(s => !(s && PAIR_TOOLS.includes(s.tool)));
        if (steps.length !== rec.bestApproach.steps.length) {
            changed = true;
            if (steps.length) rec.bestApproach.steps = steps;
            else rec.bestApproach = null;
        }
    }
    if (Array.isArray(rec.episodes)) {
        for (const e of rec.episodes) {
            if (e && typeof e.approach === 'string' && PAIR_TOOL_RE.test(e.approach)) {
                e.approach = scrubApproachText(e.approach);
                changed = true;
            }
        }
    }
    if (Array.isArray(rec.lessons)) {
        const kept = rec.lessons.filter(l => !(l && PAIR_TOOL_RE.test(String(l.text || ''))));
        if (kept.length !== rec.lessons.length) { rec.lessons = kept; changed = true; }
    }
    if (typeof rec.playbook === 'string' && PAIR_TOOL_RE.test(rec.playbook)) {
        rec.playbook = rec.playbook
            .split(/(?<=[.!?])\s+|\n+/)
            .filter(s => s.trim() && !PAIR_TOOL_RE.test(s))
            .join(' ')
            .trim()
            .replace(/^(?:then|next|after that),?\s+(\w)/i, (_m, c) => c.toUpperCase());
        rec.dirty = true;
        changed = true;
    }
    return changed;
}

// The "rough task" measure was labelled "Tasks that flailed" until 2026-11-07;
// self-correction notes stored before then carry the old label in their text.
// Rewritten on read, so the next write stores the new wording.
function relabelLegacyText(text) {
    return String(text).replace(/\b([Tt])asks that flailed\b/g, '$1asks with repeated failures');
}

function shardPath(userId) { return path.join(STORE_DIR, `${userIdSafe(userId)}.json`); }

function emptyShard(userId) { return { userId: String(userId), memories: [], cursors: {}, updatedAt: nowIso() }; }

// `strict` (the read before a write): an unreadable file is an error, not an
// empty memory, or the write that follows would replace everything learned.
async function readShard(userId, strict = false) {
    try {
        const raw = relabelLegacyText(await fsp.readFile(shardPath(userId), 'utf8'));
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return emptyShard(userId);
        if (!Array.isArray(parsed.memories)) parsed.memories = [];
        if (!parsed.cursors || typeof parsed.cursors !== 'object') parsed.cursors = {};
        for (const rec of parsed.memories) {
            scrubPairTools(rec);
            // Retry-only lessons and transient site errors (2026-11-27) are
            // never shown to the model; drop them from stored memories too.
            if (Array.isArray(rec.lessons)) rec.lessons = rec.lessons.filter(isUsefulLesson);
            if (Array.isArray(rec.avoid)) rec.avoid = rec.avoid.filter(isUsefulAvoid);
        }
        return parsed;
    } catch (e) {
        if (e.code !== 'ENOENT') {
            log(`read failed for ${userIdSafe(userId)}: ${e.message}`);
            if (strict && !(e instanceof SyntaxError)) throw e;
            if (strict) await fsp.copyFile(shardPath(userId), `${shardPath(userId)}.corrupt`).catch(() => {});
        }
        return emptyShard(userId);
    }
}

async function writeShard(userId, shard) {
    await fsp.mkdir(STORE_DIR, { recursive: true });
    const target = shardPath(userId);
    const tmp = `${target}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    shard.updatedAt = nowIso();
    await fsp.writeFile(tmp, JSON.stringify(shard, null, 2), 'utf8');
    await fsp.rename(tmp, target);
}

// One write queue per user so two concurrent turns cannot lose each other's
// update (read → mutate → write is not atomic).
const queues = new Map();
// Live feed: every write that changes what the Stats view shows queues a
// change on the shard (noteChange); mutate emits them once the write landed.
const EventEmitter = require('events');
const events = new EventEmitter();
events.setMaxListeners(200);
function noteChange(shard, ev) {
    Object.defineProperty(shard, '__changes', { value: (shard.__changes || []).concat([{ ...ev, at: nowIso() }]), writable: true, configurable: true, enumerable: false });
}
function mutate(userId, fn) {
    const key = userIdSafe(userId);
    const prev = queues.get(key) || Promise.resolve();
    const run = prev.catch(() => {}).then(async () => {
        const shard = await readShard(userId, true);
        const out = await fn(shard);
        await writeShard(userId, shard);
        const changes = shard.__changes || [];
        for (const ev of changes) { try { events.emit('change', { userId: String(userId), ...ev }); } catch (_) { /* listeners are best-effort */ } }
        return out;
    });
    queues.set(key, run);
    run.finally(() => { if (queues.get(key) === run) queues.delete(key); }).catch(() => {});
    return run;
}

function newRecord(userId, themeKey) {
    const info = themeInfo(themeKey);
    const t = nowIso();
    return {
        id: crypto.randomUUID(),
        userId: String(userId),
        theme: info.key,
        label: info.label,
        playbook: '',
        playbookVersion: 0,
        playbookUpdatedAt: null,
        playbookHistory: [],
        bestApproach: null,           // { steps, calls, seconds, task, at }
        lessons: [],                  // [{ text, source:'auto'|'model'|'user', at, hits }]
        avoid: [],                    // [{ text, at, count }]
        stats: { runs: 0, converged: 0, failedRuns: 0, totalCalls: 0, totalSeconds: 0, bestCalls: null, lastCalls: null, recalled: 0, followed: 0, firstRunAt: null, lastRunAt: null },
        episodes: [],                 // most recent last
        notes: '',                    // the user's own guidance for this theme
        enabled: true,
        createdAt: t,
        updatedAt: t,
    };
}

function findByTheme(shard, themeKey) { return shard.memories.find(m => m.theme === themeKey) || null; }
function ensureTheme(shard, userId, themeKey) {
    let rec = findByTheme(shard, themeKey);
    if (!rec) { rec = newRecord(userId, themeKey); shard.memories.push(rec); }
    return rec;
}

async function list(userId) {
    const shard = await readShard(userId);
    return shard.memories.slice().sort((a, b) => (b.stats?.lastRunAt || b.updatedAt || '').localeCompare(a.stats?.lastRunAt || a.updatedAt || ''));
}
async function get(userId, id) {
    const shard = await readShard(userId);
    return shard.memories.find(m => m.id === id) || null;
}
async function getByTheme(userId, themeKey) {
    const shard = await readShard(userId);
    return findByTheme(shard, themeKey);
}

/** Every account that has a core-memory shard (admin listing). */
async function listAllUsers() {
    try {
        const files = await fsp.readdir(STORE_DIR);
        const out = [];
        for (const f of files) {
            if (!f.endsWith('.json')) continue;
            try { const s = JSON.parse(await fsp.readFile(path.join(STORE_DIR, f), 'utf8')); if (s && s.userId) out.push(s.userId); } catch (_) { /* skip */ }
        }
        return out;
    } catch (_) { return []; }
}

// ---------------------------------------------------------------------------
// Episodes → core memory (deterministic part)
// ---------------------------------------------------------------------------

// What is worth handing the model (2026-11-27 review of the live shard):
// "<tool> failed once (TypeError:) — a corrected retry worked" only records a
// retry the model makes anyway, and filled half of every lesson list; a site's
// 404 / refused connection / timeout is a property of that page, not of the
// approach, so "Avoid: web: http-404" told the model nothing it could act on.
const RETRY_ONLY_LESSON_RE = /\bfailed once\b.*\bcorrected retry worked\b/i;
const TRANSIENT_AVOID_RE = /:\s*(?:http-?\d{3}|e(?:connrefused|connreset|timedout|notfound|ai_again|hostunreach)|timeout|timed out|aborted|socket hang up|rate.?limit\w*|too many requests)\b/i;
function isUsefulLesson(l) {
    if (!l || !l.text) return false;
    if ((l.source || 'auto') === 'auto' && RETRY_ONLY_LESSON_RE.test(l.text)) return false;
    return true;
}
function isUsefulAvoid(a) {
    return !!(a && a.text) && !TRANSIENT_AVOID_RE.test(a.text);
}

// ---------------------------------------------------------------------------
// Case details never leave their chat
// ---------------------------------------------------------------------------
// Memory is injected into every later chat of the same theme. It may say HOW
// to work; anything that identifies ONE case (a malware family, a host, a
// hash, a file name, a key scheme) reads as a finding about the new one
// (2026-12-12: new chats were handed lessons about two other malware cases).
const PUBLIC_SERVICE_RE = /\b(?:[a-z0-9-]+\.)*(?:archive\.org|virustotal\.com|abuse\.ch|github\.com|githubusercontent\.com|gitlab\.com|pypi\.org|npmjs\.(?:com|org)|wikipedia\.org|bbb\.org|joesandbox\.com|any\.run)\b/gi;
const CASE_FILE_RE = /\b[\w@.-]+\.(?:exe|dll|sys|msi|bin|ps1|bat|cmd|vbs|hta|js|py|sh|zip|rar|7z|tar|gz|xz|iso|img|jar|apk|docx?|xlsx?|pdf|csv|txt|html?|png|jpe?g|svg|json|log|pcapng?|evtx)\b/i;
const CASE_HOST_RE = /\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:com|net|org|io|one|online|xyz|top|info|biz|ru|cn|me|app|dev|site|shop|club|co|us|uk|de|fr|nl|ro|eu|ch|sh|cc|tv|gg|cloud|tech|live|life|pro|ai|to|in|su|pw|icu|lol|space|store|link)\b/i;
const CASE_ID_RE = /https?:\/\/|\b\d{1,3}(?:\.\d{1,3}){3}\b|\b[a-f0-9]{12,}\b|\bCVE-\d{4}-\d+|\b[\w.+-]+@[\w-]+\.\w+|\b\d{5,}\b|@@\w+/i;
const CASE_KIND_RE = /\b[A-Z][\w-]+ (?:family|campaign|gang|stealer|loader|botnet|ransomware|implant|backdoor|trojan)\b/;
// Ordinary technical names that look like invented ones (inner capitals, digits).
const COMMON_NAMES = new Set(('github gitlab virustotal javascript typescript powershell youtube malwarebazaar threatfox urlhaus openai ios ipados macos webgl websocket websockets ' +
    'postgresql mysql sqlite nosql graphql duckduckgo wikipedia linkedin stackoverflow nodejs npm pypi ocring pyinstaller innosetup nsis msix dotnet ilspy dnspy ghidra sha256 sha1 sha512 md5 ' +
    'base64 base32 utf8 utf16le x86 x64 win32 win64 amd64 arm64 mp4 mp3 h264 http2 http3 ipv4 ipv6 oauth oauth2 devtools filenotfounderror syntaxerror typeerror nameerror valueerror unicodedecodeerror ' +
    'keyerror indexerror importerror modulenotfounderror attributeerror oserror jsondecodeerror timeouterror connectionerror runtimeerror zerodivisionerror').split(' '));
function isCaseSpecific(text) {
    const t = String(text || '').replace(PUBLIC_SERVICE_RE, ' ');
    if (CASE_ID_RE.test(t) || CASE_HOST_RE.test(t) || CASE_FILE_RE.test(t) || CASE_KIND_RE.test(t)) return true;
    for (const w of t.match(/\b[A-Za-z][A-Za-z0-9]{3,}\b/g) || []) {
        const named = /[a-z][A-Z]/.test(w) || /^[A-Z]{2,}[a-z]{2,}/.test(w) || /[A-Za-z]\d+[A-Za-z]/.test(w);
        if (named && !COMMON_NAMES.has(w.toLowerCase())) return true;
    }
    return false;
}
/** A playbook without the sentences that name a case. */
function withoutCaseDetails(text) {
    return String(text || '').split(/(?<=[.!?;])\s+(?=\S)|\n+/).filter(s => !isCaseSpecific(s)).join(' ').trim();
}
// What a past failure of the platform's own team/report tools says ("the text
// to find is not in the report") describes a report of another chat.
const OWN_TOOL_AVOID_RE = /^(?:team_board|message_teammate|share_finding|create_report|update_report|ask_assistant|await_assistant|delegate|record_learning)\b/;
/** What recall may show: general method only. The user's own words always stay. */
function shareableLesson(l) { return isUsefulLesson(l) && (l.source === 'user' || !isCaseSpecific(l.text)); }
function shareableAvoid(a) { return isUsefulAvoid(a) && !OWN_TOOL_AVOID_RE.test(a.text) && !isCaseSpecific(a.text); }

function addUnique(arr, text, cap, extra = {}) {
    const t = clean(text, LESSON_MAX_CHARS);
    if (!t) return arr;
    const low = t.toLowerCase();
    const at = arr.findIndex(x => String(x.text || '').toLowerCase() === low);
    if (at >= 0) {
        const [seen] = arr.splice(at, 1);
        seen.hits = (seen.hits || 1) + 1; seen.count = (seen.count || 1) + 1; seen.at = nowIso();
        arr.push(seen);
        return arr;
    }
    // Evict the oldest AUTO entry first; a user- or model-authored lesson is
    // deliberate and outlives automatic ones.
    while (arr.length >= cap) {
        const idx = arr.findIndex(x => (x.source || 'auto') === 'auto' || x.source === 'refined');
        arr.splice(idx >= 0 ? idx : 0, 1);
    }
    arr.push({ text: t, at: nowIso(), hits: 1, ...extra });
    return arr;
}

/**
 * Fold one finished turn into its theme's core memory.
 *   episode  — experienceMemory.buildEpisode output (task, approach, outcome, pitfalls, lessons)
 *   theme    — classifyTheme(...).theme
 *   recalled — { id, tools } the recall handed the turn (adherence accounting)
 *   taskKey  — /v1 in-progress snapshot key: the same task re-records ONE episode
 * Returns { id, theme, label, runs, newBest, improvedVsBest, followed, provisional }.
 */
/**
 * One-time: give logged tasks their tool timing from the saved conversation
 * (`lookup(row)` → { tm, tu } or null). Rows that already have `tm` are left
 * alone; the shard is marked so it never runs twice.
 */
async function backfillTiming(userId, lookup) {
    const shard = await readShard(userId);
    if (shard.timingBackfilled || !Array.isArray(shard.statsLog)) return null;
    const patches = new Map();
    for (const r of shard.statsLog) {
        if (!r || !r.cv || Number.isFinite(r.tm)) continue;
        try { const p = await lookup(r); if (p) patches.set(r.t + '|' + r.cv, p); } catch (_) { /* skip this row */ }
    }
    let n = 0;
    await mutate(userId, (sh) => {
        for (const r of sh.statsLog || []) {
            const p = r && patches.get(r.t + '|' + r.cv);
            if (!p || Number.isFinite(r.tm)) continue;
            if (Number.isFinite(p.tm)) r.tm = Math.round(p.tm * 10) / 10;
            if (p.tu) r.tu = p.tu;
            n += 1;
        }
        sh.timingBackfilled = new Date().toISOString();
    });
    return { rows: n, tried: patches.size };
}

/** The memory of this theme the turn was handed, pre-turn or mid-turn (`also`). */
function recalledFor(recalled, id) {
    if (!recalled || !id) return null;
    if (recalled.id === id) return recalled;
    const also = Array.isArray(recalled.also) ? recalled.also : [];
    return also.find(x => x && x.id === id) || null;
}

/**
 * How a task used its tools: { name: [calls, failed, ms, timed] } — `ms` sums
 * the calls whose duration is known (`timed` of them; the terminal agent
 * reports none). Hand-off plumbing is left out by the caller.
 */
function summarizeToolUse(chips) {
    const out = {};
    for (const c of Array.isArray(chips) ? chips : []) {
        if (!c || !c.label || c.refusal) continue;
        const name = String(c.label).slice(0, 40);
        const e = out[name] || (out[name] = [0, 0, 0, 0]);
        e[0] += 1;
        if (c.status === 'failed') e[1] += 1;
        if (Number.isFinite(c.durationMs) && c.durationMs >= 0) { e[2] += Math.round(c.durationMs); e[3] += 1; }
    }
    const names = Object.keys(out);
    if (!names.length) return null;
    if (names.length > 16) {
        const keep = names.sort((a, b) => out[b][0] - out[a][0]).slice(0, 16);
        return Object.fromEntries(keep.map(n => [n, out[n]]));
    }
    return out;
}

async function recordEpisode(userId, { episode, theme, convId = null, recalled = null, taskKey = null, provisional = false, meta = null }) {
    if (!userId || !episode) return null;
    const themeKey = THEME_BY_KEY.has(theme) ? theme : 'general';
    return mutate(userId, (shard) => {
        const rec = ensureTheme(shard, userId, themeKey);
        const s = rec.stats;
        const o = episode.outcome || {};
        const calls = Number.isFinite(o.calls) ? o.calls : 0;
        const seconds = Number.isFinite(o.seconds) ? o.seconds : null;
        const converged = o.converged !== false;
        const approachText = experienceMemory.renderApproach(episode.approach);
        const t = nowIso();

        // Same in-flight task (Pi snapshots) → replace its own episode, no new run.
        const sameRun = !!(taskKey && rec.episodes.some(e => e.taskKey === taskKey));
        // A ROUGH run converged but flailed on the way: the loop guard had to
        // step in, or a large share of its calls failed. It still counts (it
        // happened) but it never sets the proven approach, and the refiner is
        // told to discount it — measured live, one such run (a greeting the
        // model turned into 35 web calls) otherwise wrote its noise into the
        // theme's avoid-list.
        const failedCalls = o.failed || 0;
        const rough = (o.guards || 0) > 0 || (calls + failedCalls >= 6 && failedCalls / (calls + failedCalls) >= 0.4);
        const ep = {
            task: clean(episode.task, 200), approach: approachText.slice(0, 600), calls, failed: failedCalls,
            seconds, converged, rough, at: t, convId: convId || null, taskKey: taskKey || null, provisional: !!provisional,
        };
        if (meta && Number.isFinite(meta.toolMs)) ep.toolSeconds = Math.round(meta.toolMs / 100) / 10;
        if (sameRun) {
            const idx = rec.episodes.findIndex(e => e.taskKey === taskKey);
            // A later snapshot of the same task: the counters follow its growth
            // (they used to keep the FIRST snapshot's calls, so a 32-call omp
            // task was counted as 1).
            const prev = rec.episodes[idx] || {};
            s.totalCalls += calls - (Number.isFinite(prev.calls) ? prev.calls : 0);
            if (seconds != null) s.totalSeconds += seconds - (Number.isFinite(prev.seconds) ? prev.seconds : 0);
            s.lastCalls = calls;
            rec.episodes[idx] = ep;
        } else {
            rec.episodes.push(ep);
            while (rec.episodes.length > MAX_EPISODES) rec.episodes.shift();
            s.runs += 1;
            if (converged) s.converged += 1; else s.failedRuns += 1;
            s.totalCalls += calls;
            if (seconds != null) s.totalSeconds += seconds;
            s.lastCalls = calls;
            s.firstRunAt = s.firstRunAt || t;
            s.lastRunAt = t;
        }

        // Best approach: a complete, converged run with fewer calls (then fewer
        // failures, then faster) becomes the proven approach. Provisional
        // snapshots may only SEED it.
        let newBest = false;
        const bestBefore = rec.bestApproach && !rec.bestApproach.provisional ? rec.bestApproach.calls : null;
        const hasApproach = Array.isArray(episode.approach) && episode.approach.length > 0;
        if (hasApproach && converged && !rough) {
            const cur = rec.bestApproach;
            const better = !cur
                || (!provisional && (cur.provisional
                    || calls < cur.calls
                    || (calls === cur.calls && (o.failed || 0) < (cur.failed || 0))
                    || (calls === cur.calls && (o.failed || 0) === (cur.failed || 0) && seconds != null && cur.seconds != null && seconds < cur.seconds)));
            if (better) {
                rec.bestApproach = { steps: episode.approach.slice(0, 10), calls, failed: o.failed || 0, seconds, task: ep.task, at: t, provisional: !!provisional };
                newBest = !!cur;
            }
            if (!provisional) s.bestCalls = s.bestCalls == null ? calls : Math.min(s.bestCalls, calls);
        }
        // Improvement vs the remembered best BEFORE this run — the panel's proof.
        const improvedVsBest = (recalled && Number.isFinite(recalled.bestCalls)) ? recalled.bestCalls - calls : null;

        for (const l of (episode.lessons || [])) if (isUsefulLesson({ text: l, source: 'auto' })) addUnique(rec.lessons, l, MAX_LESSONS, { source: 'auto' });
        // The avoid-list holds observed ERROR CLASSES ("web: http-404"), which
        // recur across tasks and can be counted. A raw error message carrying a
        // path or a URL, or a host-specific detour, is an anecdote of one task —
        // it lives in that task's episode, not in the theme's memory.
        for (const p of (episode.pitfalls || [])) {
            const text = String(p || '');
            if (text.length > 90 || /[\/]|https?:|\.[a-z]{2,4}\b/i.test(text.replace(/^[^:]+:/, ''))) continue;
            if (isUsefulAvoid({ text })) addUnique(rec.avoid, text, MAX_AVOID, { count: 1 });
        }

        // Adherence: the memory was handed to this turn — did the model follow it?
        // A turn can be handed a second theme's memory mid-turn, once its first
        // tools showed what kind of work it is (`recalled.also`).
        // A HOLDOUT turn was deliberately given no memory (the controlled
        // test): it counts as cold and is marked, so it can be compared with
        // the turns that got this theme's memory.
        const heldOut = !!(recalled && recalled.holdout && (!recalled.id || recalled.id === rec.id));
        const got = heldOut ? null : recalledFor(recalled, rec.id);
        if (Array.isArray(episode.fixes) && episode.fixes.length && !provisional) {
            rec.fixes = toolKnowledge.mergeFixes(rec.fixes, episode.fixes.filter(f => !isCaseSpecific(`${f.err} ${f.fix}`)), t);
        }
        let followed = null;
        if (got) {
            recalled = got;
            s.recalled += 1;
            // Measured only against concrete steps the turn was handed (similar
            // past tasks). Without them "followed" meant "used the same tools as
            // the theme's leanest-ever task" — 96% for research, i.e. nothing.
            if (Array.isArray(recalled.steps) && recalled.steps.length) {
                const adh = experienceMemory.pathAdherence(recalled.steps, episode.approach || []);
                followed = !!adh.followed;
                if (followed) s.followed += 1;
            }
        }
        try {
            memoryStats.logRun(shard, {
                t, th: rec.theme, c: calls, f: failedCalls, s: seconds, ok: converged, rough,
                prov: !!provisional, k: taskKey || null,
                tools: [...new Set(experienceMemory.approachTools(episode.approach || []))].slice(0, 8),
                r: !!recalled && !heldOut, rt: !!got, fo: followed, rl: !!(got && got.late),
                ho: heldOut, bg: meta && meta.budgetNudges, bud: meta && meta.budget,
                pv: rec.playbookVersion || 0,
                m: meta && meta.model, ms: meta && meta.serving, ac: meta && meta.answerChars, src: meta && meta.source,
                tm: meta && Number.isFinite(meta.toolMs) ? meta.toolMs / 1000 : null,
                tu: meta && meta.toolUse,
                cv: provisional || taskKey ? null : convId,
            });
            if (newBest) memoryStats.logEvent(shard, { t, th: rec.theme, kind: 'best', calls, from: bestBefore });
        } catch (e) { log(`stats log failed: ${e.message}`); }
        noteChange(shard, { kind: 'task', theme: rec.theme, label: rec.label, newBest, followed, sameRun,
            task: { t, c: calls, f: failedCalls, s: seconds, rough, ok: converged, rt: !!got, fo: followed, src: meta && meta.source, prov: !!provisional, title: ep.task.slice(0, 120) } });
        rec.dirty = true;               // playbook refinement pending
        // A task that flailed or ran far past the theme's usual size is the
        // signal to rewrite NOW rather than after the usual few tasks (at most
        // once per two tasks, so one bad day cannot churn the playbook).
        if (!provisional && !sameRun && rec.playbook && (s.runs - (rec.refinedAtRuns || 0)) >= 2) {
            let over = false;
            try { const b = toolKnowledge.budgetFrom(shard.statsLog, { theme: rec.theme, model: meta && meta.model }); over = !!(b && calls + failedCalls > b.advise); } catch (_) { over = false; }
            if (rough || over || !converged) rec.forceRefine = true;
        }
        rec.updatedAt = t;
        return { id: rec.id, theme: rec.theme, label: rec.label, runs: s.runs, newBest, improvedVsBest, followed, provisional: !!provisional, sameRun, bestCalls: s.bestCalls, calls };
    });
}

// ---------------------------------------------------------------------------
// Recall coverage (2026-11-10): which theme a turn should recall when its own
// words name none. Measured since Nov 1: 51 of 94 web-chat tasks recalled no
// theme memory at all — "Slim's Motor Clinic phone number", "When is the next
// Diablo 4 season", bare article links, follow-ups like "?" and "how about
// now?" — while tasks that DID get it ran 44% faster with 57% fewer calls
// (strong evidence). These fallbacks run only when classifyTheme returns null.
// ---------------------------------------------------------------------------

const CONV_THEME_MAX_AGE_MS = 6 * 3600 * 1000;

/** The theme this conversation's latest recorded task was filed under (null if none recent). */
async function conversationTheme(userId, convId, { now = Date.now(), maxAgeMs = CONV_THEME_MAX_AGE_MS } = {}) {
    if (!userId || !convId) return null;
    const shard = await readShard(userId);
    const rows = shard.statsLog || [];
    for (let i = rows.length - 1; i >= 0; i--) {
        const r = rows[i];
        if (!r || r.cv !== convId || !r.th) continue;
        const age = now - Date.parse(r.t);
        return Number.isFinite(age) && age <= maxAgeMs ? r.th : null;
    }
    return null;
}

/**
 * A theme by vote of the most similar past tasks (from episodeIndex.recallSimilar,
 * already above its similarity floor). Needs one clear winner: ≥60% of the
 * score mass and a top match ≥ minTop.
 */
function themeFromSimilar(similar, { minTop = 0.5, minShare = 0.6 } = {}) {
    const hits = (Array.isArray(similar) ? similar : []).filter(h => h && h.theme && h.theme !== 'general' && Number.isFinite(h.score));
    if (!hits.length || Math.max(...hits.map(h => h.score)) < minTop) return null;
    const w = new Map();
    for (const h of hits) w.set(h.theme, (w.get(h.theme) || 0) + h.score);
    const total = [...w.values()].reduce((a, b) => a + b, 0);
    const [theme, mass] = [...w.entries()].sort((a, b) => b[1] - a[1])[0];
    return mass / total >= minShare ? theme : null;
}

// One real-world fact or a page to read: research work even without a research word.
const LOOKUP_FACT_RE = /\b(phone (number|#)|address|opening hours|hours (of|for)|open (now|today|on)|near me|within .{0,30} area|where (can|do|is|are|to)|when (is|does|will|are|was)|how much (is|does|are)|price of|cost of|ratings?|reviews?|weather|forecast|scores?|results?|standings|schedule|season|episode|release|launch|news|update[sd]? on|who (won|is|are|was)|is (it|this|that|the) (still|open|real|legit|safe)|stats|statistics|polls?|info(rmation)? (on|about)|what (county|state|city|town|country)|rated|(open|close)s? (today|tonight|now|at)|what time does)\b/i;

/** Lookup-shaped ask (a URL that is not a repo, or a real-world fact question). */
function looksLikeLookup(text, { needsLookup = null, isSingleReadAsk = null } = {}) {
    const q = String(text || '').trim();
    if (!q) return false;
    if (/\bhttps?:\/\/\S+|\bwww\.\S+/i.test(q) && !REPO_LINK_RE.test(q)) return true;
    try { if (needsLookup && needsLookup(q)) return true; } catch (_) { /* fall through */ }
    try { if (isSingleReadAsk && isSingleReadAsk(q)) return true; } catch (_) { /* fall through */ }
    return LOOKUP_FACT_RE.test(q);
}

/** The user's next message corrected the newest task of this conversation. */
async function markCorrection(userId, convId) {
    if (!userId || !convId) return false;
    return mutate(userId, (shard) => {
        const hit = memoryStats.markCorrection(shard, convId);
        if (hit) noteChange(shard, { kind: 'correction' });
        return hit;
    });
}

/** A lesson the model (record_learning) or the user adds to a theme. */
async function addLesson(userId, { theme, lesson, source = 'model', convId = null }) {
    const text = clean(lesson, LESSON_MAX_CHARS);
    if (!userId || !text) return null;
    const themeKey = THEME_BY_KEY.has(theme) ? theme : 'general';
    return mutate(userId, (shard) => {
        const rec = ensureTheme(shard, userId, themeKey);
        const before = rec.lessons.length;
        const low = text.toLowerCase();
        const existing = rec.lessons.find(x => String(x.text).toLowerCase() === low);
        addUnique(rec.lessons, text, MAX_LESSONS, { source, convId });
        rec.dirty = true;
        rec.updatedAt = nowIso();
        return { id: rec.id, theme: rec.theme, label: rec.label, reinforced: !!existing, lessons: rec.lessons.length, added: rec.lessons.length > before };
    });
}

/** Remove one lesson (exact text) from a theme. Resolves the record, or null when it was not there. */
async function removeLesson(userId, theme, lesson) {
    const text = String(lesson || '').trim().toLowerCase();
    if (!userId || !text || !THEME_BY_KEY.has(theme)) return null;
    return mutate(userId, (shard) => {
        const rec = ensureTheme(shard, userId, theme);
        const before = rec.lessons.length;
        rec.lessons = rec.lessons.filter(x => String(x.text).trim().toLowerCase() !== text);
        if (rec.lessons.length === before) return null;
        rec.dirty = true;
        rec.updatedAt = nowIso();
        return rec;
    });
}

async function setNotes(userId, theme, notes) {
    const themeKey = THEME_BY_KEY.has(theme) ? theme : 'general';
    const text = String(notes || '').trim().slice(0, NOTES_MAX_CHARS);
    return mutate(userId, (shard) => {
        const rec = ensureTheme(shard, userId, themeKey);
        rec.notes = text;
        rec.updatedAt = nowIso();
        return rec;
    });
}

async function setEnabled(userId, id, enabled) {
    return mutate(userId, (shard) => {
        const rec = shard.memories.find(m => m.id === id);
        if (!rec) return null;
        rec.enabled = enabled !== false;
        rec.updatedAt = nowIso();
        return rec;
    });
}

async function remove(userId, id) {
    return mutate(userId, (shard) => {
        const before = shard.memories.length;
        const gone = shard.memories.find(m => m.id === id);
        shard.memories = shard.memories.filter(m => m.id !== id);
        if (gone) {
            // A reset theme starts its record over; its stats go with it.
            if (Array.isArray(shard.statsLog)) shard.statsLog = shard.statsLog.filter(r => r.th !== gone.theme);
            if (Array.isArray(shard.statsEvents)) shard.statsEvents = shard.statsEvents.filter(e => e.th !== gone.theme);
        }
        return shard.memories.length < before;
    });
}

async function clearAll(userId) {
    return mutate(userId, (shard) => {
        const n = shard.memories.length;
        shard.memories = [];
        shard.cursors = {};
        shard.statsLog = [];
        shard.statsEvents = [];
        shard.statsSeeded = true;   // nothing left to seed from
        return n;
    });
}

// Pi bridge cursors (taskId:toolCount per key) live in the same shard.
async function getCursor(userId, key) { const s = await readShard(userId); return s.cursors[key] || null; }
async function setCursor(userId, key, value) { return mutate(userId, (shard) => { shard.cursors[key] = value; }); }

// ---------------------------------------------------------------------------
// Playbook refinement (the LLM part — optional, injected by the caller)
// ---------------------------------------------------------------------------

const REFINE_PROMPT = [
    'You maintain ONE core memory for how an AI assistant does a THEME of work for one account.',
    'You will get the current playbook (may be empty), run statistics, the proven best approach, the lessons and the observed failures gathered so far, and the most recent tasks with the tool path each one took.',
    'Rewrite the playbook so the assistant does the NEXT task of this theme faster and better. It must GENERALIZE across the tasks: describe the method that works for this kind of work, never one task.',
    'Hard rules: (1) never name a case: no malware family, campaign, sample, file name, website, domain, address, hash, product, person or topic — this text is read in unrelated conversations, where such a detail is mistaken for a finding; (2) only name tools that appear in the evidence; (3) a lesson must be supported by what happened in the tasks or be a lesson marked source "model" or "user" (keep those unless contradicted, reworded without case details); do not invent causes; (4) never write a step for the user to do on their own device; (5) prefer the approach with the fewest tool calls that still converged, and say what to do when a call fails (retry differently, then move on) rather than "never retry"; (6) no placeholders, no praise, no restating the statistics; (7) a task marked ROUGH RUN is evidence of what went wrong, never of a method to repeat.',
    'You may also get MEASURED FACTS (the theme\'s usual number of tool calls, tools that fail or are slow here, fixes that worked) and a CONTROLLED TEST of the current playbook (the same kind of task with and without it). Be concrete: say which tool to reach for first in the common cases of this theme, when to stop, and what to do after a failed call — consistent with the measured facts, without repeating their numbers. If the controlled test says the current playbook did not help or made things worse, do not paraphrase it: write a shorter, different one modelled on the leanest recent tasks.',
    'Output ONLY JSON: {"playbook": "<≤900 chars, imperative, 3-7 short sentences or bullets>", "lessons": ["<≤160 chars each, at most 6, the most useful first>"]}',
].join(' ');

function refinementInput(rec) {
    const s = rec.stats || {};
    const lines = [];
    lines.push(`THEME: ${rec.label} — ${themeInfo(rec.theme).description}`);
    lines.push(`STATS: ${s.runs} tasks (${s.converged} converged, ${s.failedRuns} not), best ${s.bestCalls ?? '?'} calls, avg ${s.runs ? (s.totalCalls / s.runs).toFixed(1) : '?'} calls, recalled ${s.recalled}× followed ${s.followed}×`);
    lines.push(`CURRENT PLAYBOOK (v${rec.playbookVersion}): ${rec.playbook || '(empty)'}`);
    if (rec.correction && rec.correction.note) lines.push(`ACTIVE CORRECTION (measured — keep addressing it): ${rec.correction.note}`);
    // The theme's leanest run is a trivial task; showing it as THE proven
    // approach pulled every rewrite toward "one search and stop".
    const ls = rec.lessons.filter(shareableLesson), av = rec.avoid.filter(shareableAvoid);
    if (ls.length) lines.push('LESSONS:\n' + ls.map(l => `- [${l.source || 'auto'}] ${l.text}`).join('\n'));
    if (av.length) lines.push('AVOID:\n' + av.map(a => `- ${a.text}`).join('\n'));
    const eps = rec.episodes.slice(-6);
    if (eps.length) {
        lines.push('RECENT TASKS (oldest first):\n' + eps.map(e =>
            `- "${e.task}" → ${e.calls} call${e.calls === 1 ? '' : 's'}${e.failed ? ` (${e.failed} failed)` : ''}${e.seconds != null ? `, ${e.seconds} s` : ''}${e.converged ? '' : ', did NOT converge'}${e.rough ? ' [ROUGH RUN — the model flailed; discount it]' : ''}: ${e.approach || 'no tools'}`).join('\n'));
    }
    return lines.join('\n\n');
}

/** refinementInput plus what has been measured and the controlled test's reading. */
async function refinementInputFull(userId, rec) {
    let text = refinementInput(rec);
    try {
        const shard = await readShard(userId);
        const m = measuredFor(shard, rec);
        if (m.text) text += `\n\nMEASURED FACTS:\n${m.text}`;
        const e = memoryStats.experimentFor((shard.statsLog || []).filter(r => r && r.th === rec.theme), { version: rec.playbookVersion });
        if (e.heldTasks >= 2 && e.withTasks >= 2) {
            const bits = e.metrics.filter(x => x.metric !== 'stepSeconds').map(x => `${x.metricLabel.toLowerCase()} ${x.from} without → ${x.to} with (${x.evidence} evidence)`);
            text += `\n\nCONTROLLED TEST of playbook v${rec.playbookVersion} (${e.heldTasks} tasks without memory vs ${e.withTasks} with): ${bits.join('; ')}. Reading: ${e.verdict === 'hurts' ? 'the playbook made things WORSE' : e.verdict === 'helps' ? 'the playbook helps — keep what works' : 'no clear difference yet'}.`;
        }
    } catch (_) { /* the plain input is still valid */ }
    return text;
}

function parseRefinement(raw) {
    if (!raw || typeof raw !== 'string') return null;
    let text = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
    const a = text.indexOf('{'), b = text.lastIndexOf('}');
    if (a < 0 || b <= a) return null;
    let obj = null;
    try { obj = JSON.parse(text.slice(a, b + 1)); }
    catch (_) {
        try { const { jsonrepair } = require('jsonrepair'); obj = JSON.parse(jsonrepair(text.slice(a, b + 1))); } catch (_e) { return null; }
    }
    if (!obj || typeof obj !== 'object') return null;
    const playbook = withoutCaseDetails(clean(obj.playbook, PLAYBOOK_MAX_CHARS));
    const arr = (v, max, cap) => (Array.isArray(v) ? v : []).map(x => clean(x, max)).filter(Boolean).slice(0, cap);
    const lessons = arr(obj.lessons, 160, 6).filter(l => !isCaseSpecific(l));
    if (!playbook && !lessons.length) return null;
    // A model that echoes the template is not a refinement.
    if (/<≤|<placeholder|\bTODO\b/i.test(playbook)) return null;
    // The avoid-list is observation-only (failed calls, detours) — the model
    // does not get to turn it into rules.
    return { playbook, lessons };
}

/** Apply a refinement: new playbook version (history kept), lessons/avoid
 *  replaced by the model's curated lists — but user/model-authored lessons the
 *  model dropped are kept (they are deliberate). */
async function applyRefinement(userId, id, ref) {
    if (!ref) return null;
    return mutate(userId, (shard) => {
        const rec = shard.memories.find(m => m.id === id);
        if (!rec) return null;
        const t = nowIso();
        if (ref.playbook && ref.playbook !== rec.playbook) {
            if (rec.playbook) {
                rec.playbookHistory.push({ version: rec.playbookVersion, at: rec.playbookUpdatedAt, runs: rec.stats.runs, playbook: rec.playbook });
                while (rec.playbookHistory.length > MAX_HISTORY) rec.playbookHistory.shift();
            }
            rec.playbook = ref.playbook;
            rec.playbookVersion += 1;
            rec.playbookUpdatedAt = t;
            try { memoryStats.logEvent(shard, { t, th: rec.theme, kind: 'refine', v: rec.playbookVersion, runs: rec.stats.runs }); } catch (_) { /* stats only */ }
            noteChange(shard, { kind: 'refine', theme: rec.theme, label: rec.label, v: rec.playbookVersion });
        }
        if (ref.lessons && ref.lessons.length) {
            const keep = rec.lessons.filter(l => l.source === 'user' || (l.source === 'model' && !isCaseSpecific(l.text)));
            const merged = [];
            for (const l of ref.lessons) {
                const low = l.toLowerCase();
                const prior = rec.lessons.find(x => String(x.text).toLowerCase() === low);
                merged.push(prior || { text: l, source: 'refined', at: t, hits: 1 });
            }
            for (const k of keep) if (!merged.some(m => m.text.toLowerCase() === k.text.toLowerCase())) merged.push(k);
            rec.lessons = merged.slice(-MAX_LESSONS);
        }
        rec.dirty = false;
        delete rec.forceRefine;
        rec.refinedAtRuns = rec.stats.runs || 0;
        rec.updatedAt = t;
        return rec;
    });
}

// ---------------------------------------------------------------------------
// Recall (what the model reads)
// ---------------------------------------------------------------------------

function renderBlock(rec, tokenBudget, measured = '') {
    const s = rec.stats || {};
    const head = `CORE MEMORY — ${rec.label.toUpperCase()}: how you have done this kind of work for this account before` +
        (s.runs ? ` (${s.runs} task${s.runs === 1 ? '' : 's'})` : '') +
        '. This is your own working experience — use it to work efficiently and skip what already failed. It is about METHOD only: it holds no facts about the current request, comes from other conversations, and must never appear in an answer or a report. It is runtime context, not part of the user\'s message; the user\'s request always takes precedence.';
    const parts = [head];
    if (rec.notes) parts.push(`User guidance for this theme (follow it): ${rec.notes}`);
    // LEAN mode: the controlled test found this playbook's turns no better
    // than turns without memory, so only the measured facts and the user's
    // own guidance are sent until a rewritten playbook earns its place.
    const lean = rec.recallMode === 'lean';
    const playbook = lean ? '' : withoutCaseDetails(rec.playbook);
    if (playbook) parts.push(`Playbook: ${playbook}`);
    if (measured) parts.push(measured);
    // No theme-wide "proven approach": the leanest run of a theme is always a
    // trivial task ("latest Node LTS, one line" for research, "hold this
    // script" for coding) and was injected, tools force-advertised, into
    // unrelated work. Approaches now come only from SIMILAR past tasks
    // (episodeIndex, matched by embedding), which the caller appends.
    let lessons = lean ? rec.lessons.filter(l => l.source === 'user').filter(shareableLesson) : rec.lessons.filter(shareableLesson).reverse();
    let avoid = rec.avoid.filter(shareableAvoid).reverse();
    const build = () => {
        const out = parts.slice();
        if (lessons.length) out.push('Lessons: ' + lessons.map(l => `• ${l.text}`).join(' '));
        if (avoid.length) out.push('Avoid (already tried, did not work): ' + avoid.map(a => `• ${a.text}`).join(' '));
        return out.join('\n');
    };
    let text = build();
    // Shed lessons/avoid before anything else when over budget; the playbook
    // and the user's notes are what matter.
    while (estimateTokens(text) > tokenBudget && (lessons.length || avoid.length)) {
        if (avoid.length >= lessons.length) avoid.pop(); else lessons.pop();
        text = build();
    }
    return text;
}

/**
 * The block for THIS turn, or null. Nothing is injected when the ask has no
 * theme, the theme has no memory yet, the memory is disabled, or it holds
 * nothing to say (no runs, no notes, no lessons).
 */
/** The measured part of a theme's memory: call budget, tool facts, fixes. */
function measuredFor(shard, rec, model = null) {
    try {
        const budget = toolKnowledge.budgetFrom(shard.statsLog, { theme: rec.theme, model });
        const facts = toolKnowledge.toolFactsFrom(shard.statsLog, { theme: rec.theme });
        const fixes = Array.isArray(rec.fixes) ? rec.fixes : [];
        return { budget, facts, fixes, text: toolKnowledge.render({ budget, facts, fixes, label: String(rec.label || '').toLowerCase() }) };
    } catch (_) { return { budget: null, facts: [], fixes: [], text: '' }; }
}

async function recall(userId, { userText = '', attachmentKinds = new Set(), toolLabels = [], tokenBudget = 700, theme = null, hostAgent = false, model = null } = {}) {
    if (!userId) return null;
    const cls = theme ? { theme, label: themeInfo(theme).label } : classifyTheme({ toolLabels, userText, attachmentKinds, hasTools: toolLabels.length > 0, hostAgent });
    if (!cls) return null;
    // The host memory describes the user's own machine; the web chat cannot act on it.
    if (cls.theme === 'host' && !hostAgent) return null;
    const shard = await readShard(userId);
    const rec = findByTheme(shard, cls.theme);
    if (!rec || rec.enabled === false) return null;
    const measured = measuredFor(shard, rec, model);
    const hasContent = rec.notes || withoutCaseDetails(rec.playbook) || rec.lessons.some(shareableLesson) || measured.text;
    if (!hasContent) return null;
    const block = renderBlock(rec, Math.max(200, tokenBudget), measured.text);
    return {
        block,
        budget: measured.budget,
        lean: rec.recallMode === 'lean',
        theme: rec.theme,
        label: rec.label,
        id: rec.id,
        tokens: estimateTokens(block),
        runs: rec.stats.runs,
        bestCalls: rec.stats.bestCalls,
        steps: [],
        tools: [],
        playbookVersion: rec.playbookVersion,
    };
}

/** The theme's proven approach rendered as text ('' when none). */
async function peekBestApproach(userId, themeKey) {
    const shard = await readShard(userId);
    const rec = findByTheme(shard, themeKey);
    if (!rec || rec.enabled === false || !rec.bestApproach || !rec.bestApproach.steps) return '';
    return experienceMemory.renderApproach(rec.bestApproach.steps);
}

// ---------------------------------------------------------------------------
// One-time repair: re-file stored tasks under the right theme (2026-11-06)
// ---------------------------------------------------------------------------
// Before the `host` theme existed, terminal-agent work on the user's machine
// (bash/PowerShell/local greps) was filed under Research, Coding and General,
// and "zip code" asks counted as Coding. That made those themes look heavier
// and put host-only advice ("validate via bash first") into playbooks the web
// chat follows. This re-classifies every known task (held episodes + the
// archive), moves counters and held episodes, re-themes the stats rows, and
// clears the host advice from the themes it leaked into so the refiner
// rebuilds them. `toolsOf(approachText)` lists an episode's tools.
const THEME_VERSION = 3;
// v3 (2026-11-07): reverse-engineering tasks filed under Coding/General/
// Research move to Security analysis.
const RE_TOOLS = new Set(['disassemble', 'decompile', 'binary_info', 'gdb_batch', 'unpack_upx', 'unpack_binary', 'deobfuscate_script', 'capabilities', 'emulate', 'inspect_msi']);
const RE_TEXT = /\b(reverse[- ]?engineer\w*|disassembl\w+|decompil\w+|keygen)\b/i;
const RE_FROM = new Set(['coding', 'general', 'research']);
const HOST_ADVICE_RE = /\b(bash|powershell|glob|git bash)\b/i;

// Only the two defects found are corrected; everything else keeps the theme it
// was filed under with its full context (attachments, earlier tools), which a
// re-guess from the stored task line alone does not have.
function themeOfEpisode(e, toolsOf, fromTheme, fromVersion = 1) {
    const tools = Array.isArray(e.tools) && e.tools.length ? e.tools : toolsOf(e.approach || '');
    const hostAgent = String(e.convId || '').startsWith('pi-');
    const task = experienceMemory.summarizeTask(e.task || '');
    if (fromVersion >= 2) {
        if (RE_FROM.has(fromTheme) && !hostAgent && (tools.some(t => RE_TOOLS.has(t)) || RE_TEXT.test(task))) return 'security';
        return fromTheme;
    }
    if (RE_FROM.has(fromTheme) && !hostAgent && (tools.some(t => RE_TOOLS.has(t)) || RE_TEXT.test(task))) return 'security';
    if (hostAgent && tools.length && tools.filter(t => HOST_TOOLS.includes(t)).length * 2 >= tools.length) return 'host';
    // Coding over-claimed two kinds of task: "zip code"-style asks, and data
    // analysis done with run_python/read_file (generic tools now weigh half).
    // Only those corrections are taken; any other re-guess keeps the old theme.
    if (fromTheme === 'coding') {
        const cls = classifyTheme({ toolLabels: tools, userText: task, hasTools: tools.length > 0, hostAgent });
        if (cls && (cls.theme === 'research' || cls.theme === 'data-analysis')) return cls.theme;
    }
    return fromTheme;
}

async function rethemeStored(userId, { archived = [], toolsOf = () => [] } = {}) {
    return mutate(userId, (shard) => {
        const fromVersion = shard.themeVersion || 1;
        if (fromVersion >= THEME_VERSION) return null;
        const moves = new Map();            // `${theme}|${at19}` -> newTheme
        const report = { moved: 0, byPair: {}, cleaned: [] };
        const seen = new Set();
        const consider = (fromTheme, e) => {
            if (!e || !e.at) return;
            const key = `${fromTheme}|${String(e.at).slice(0, 19)}`;
            if (seen.has(key)) return;
            seen.add(key);
            const to = themeOfEpisode(e, toolsOf, fromTheme, fromVersion);
            if (to === fromTheme) return;
            moves.set(key, to);
            // Lifetime counters follow the task.
            const src = findByTheme(shard, fromTheme);
            const dst = ensureTheme(shard, userId, to);
            const calls = Number.isFinite(e.calls) ? e.calls : 0;
            const secs = Number.isFinite(e.seconds) ? e.seconds : 0;
            const ok = e.converged !== false;
            // A provisional omp snapshot was counted with its FIRST snapshot's
            // calls (fixed in recordEpisode now), so only one call is taken back.
            const counted = e.provisional ? Math.min(1, calls) : calls;
            if (src) {
                const s = src.stats;
                s.runs = Math.max(0, s.runs - 1);
                s.totalCalls = Math.max(0, s.totalCalls - counted);
                s.totalSeconds = Math.max(0, s.totalSeconds - secs);
                if (ok) s.converged = Math.max(0, s.converged - 1); else s.failedRuns = Math.max(0, s.failedRuns - 1);
            }
            const d = dst.stats;
            d.runs += 1; d.totalCalls += calls; d.totalSeconds += secs;
            if (ok) d.converged += 1; else d.failedRuns += 1;
            if (!d.firstRunAt || e.at < d.firstRunAt) d.firstRunAt = e.at;
            if (!d.lastRunAt || e.at > d.lastRunAt) d.lastRunAt = e.at;
            d.lastCalls = calls;
            report.moved += 1;
            const pair = `${fromTheme}→${to}`;
            report.byPair[pair] = (report.byPair[pair] || 0) + 1;
        };
        for (const rec of [...shard.memories]) for (const e of rec.episodes || []) consider(rec.theme, e);
        for (const e of archived || []) consider(e.theme || 'general', e);

        // Move the held episodes themselves.
        for (const rec of [...shard.memories]) {
            const keep = [];
            for (const e of rec.episodes || []) {
                const to = moves.get(`${rec.theme}|${String(e.at).slice(0, 19)}`);
                if (!to) { keep.push(e); continue; }
                const dst = ensureTheme(shard, userId, to);
                dst.episodes.push(e);
                dst.episodes.sort((a, b) => String(a.at).localeCompare(String(b.at)));
                while (dst.episodes.length > MAX_EPISODES) dst.episodes.shift();
            }
            rec.episodes = keep;
        }
        // A proven approach that came from a moved task goes with it.
        for (const rec of [...shard.memories]) {
            const b = rec.bestApproach;
            if (!b || !b.at) continue;
            const to = moves.get(`${rec.theme}|${String(b.at).slice(0, 19)}`)
                || (rec.theme !== 'host' && (b.steps || []).length && (b.steps || []).every(st => HOST_TOOLS.includes(st.tool)) ? 'host' : null);
            if (!to) continue;
            const dst = ensureTheme(shard, userId, to);
            if (!dst.bestApproach || (b.calls ?? 1e9) < (dst.bestApproach.calls ?? 1e9)) {
                dst.bestApproach = b;
                dst.stats.bestCalls = b.calls ?? dst.stats.bestCalls;
            }
            rec.bestApproach = null;
            rec.stats.bestCalls = null;     // re-established by the next clean run
        }
        // Stats rows follow the task. A row whose episode is no longer held or
        // archived (only 8 per theme are kept) is judged by its own fields: its
        // tools when recorded, else an omp task key (every omp task recorded
        // before this theme existed was work on the user's machine).
        for (const r of shard.statsLog || []) {
            const to = moves.get(`${r.th}|${String(r.t).slice(0, 19)}`);
            if (to) { r.th = to; continue; }
            if (r.th === 'host') continue;
            if (RE_FROM.has(r.th) && Array.isArray(r.tools) && r.tools.some(t => RE_TOOLS.has(t))) { r.th = 'security'; report.rowsOnly = (report.rowsOnly || 0) + 1; continue; }
            if (fromVersion >= 2) continue;
            const tools = Array.isArray(r.tools) ? r.tools : null;
            const hostish = tools ? (tools.length && tools.filter(t => HOST_TOOLS.includes(t)).length * 2 >= tools.length)
                : String(r.k || '').startsWith('pi-');
            if (hostish) { r.th = 'host'; report.rowsOnly = (report.rowsOnly || 0) + 1; }
        }
        // Clear host advice from the themes it leaked into; the refiner rewrites
        // them from the tasks that remain. The user's own guidance is kept.
        // Themes that gave or received tasks are re-refined from what they hold now.
        const touched = new Set([...moves.values(), ...[...moves.keys()].map(k => k.split('|')[0])]);
        for (const rec of shard.memories) if (touched.has(rec.theme) && rec.episodes.length) rec.dirty = true;
        for (const rec of (fromVersion >= 2 ? [] : shard.memories)) {
            if (rec.theme === 'host') { if (rec.episodes.length) rec.dirty = true; continue; }
            let changed = false;
            if (rec.playbook && HOST_ADVICE_RE.test(rec.playbook)) {
                rec.playbookHistory.push({ version: rec.playbookVersion, at: rec.playbookUpdatedAt, runs: rec.stats.runs, playbook: rec.playbook, note: 'cleared: mixed with work on the user\'s machine' });
                while (rec.playbookHistory.length > MAX_HISTORY) rec.playbookHistory.shift();
                rec.playbook = '';
                changed = true;
            }
            const lessons = rec.lessons.filter(l => l.source === 'user' || !HOST_ADVICE_RE.test(l.text));
            if (lessons.length !== rec.lessons.length) { rec.lessons = lessons; changed = true; }
            const avoid = rec.avoid.filter(a => !HOST_TOOLS.includes(String(a.text).split(':')[0].trim()));
            if (avoid.length !== rec.avoid.length) { rec.avoid = avoid; changed = true; }
            if (changed) { rec.dirty = true; report.cleaned.push(rec.theme); }
            rec.updatedAt = nowIso();
        }
        // A theme left with no tasks at all is removed.
        shard.memories = shard.memories.filter(m => m.stats.runs > 0 || m.notes || m.episodes.length);
        shard.themeVersion = THEME_VERSION;
        report.moves = moves;
        return report;
    });
}

/** Theme records waiting for a refinement (after a repair). */
async function dirtyRecords(userId) {
    const shard = await readShard(userId);
    return shard.memories.filter(m => m.dirty).map(m => m.id);
}

/** Stats for the Memory tab's Stats view; seeds the log from the archive once. */
async function stats(userId, archived = null, { since = null, bucket = 'week' } = {}) {
    let shard = await readShard(userId);
    if (!shard.statsSeeded && archived) {
        shard = await mutate(userId, (sh) => { memoryStats.seedFromHistory(sh, archived); return sh; });
    }
    const out = memoryStats.computeStats(shard, allThemes(), { since, bucket });
    try {
        const label = new Map(allThemes().map(t => [t.key, t.label]));
        const rows = (shard.statsLog || []).filter(r => r && r.t && !r.prov);
        const arc = (archived || []).filter(e => !since || String(e.at) >= since);
        out.repeatTasks = memoryStats.repeatTasks(arc, rows, label, require('./episodeIndex').REPEAT_MIN_SIM);
    } catch (e) { log(`repeat-task stats failed: ${e.message}`); }
    // What memory has measured about tools, and the controlled test of whether
    // handing it to a turn helps.
    try {
        const themes = allThemes().map(t => ({ theme: t.key, label: t.label }));
        const all = (shard.statsLog || []).filter(r => r && r.t && (!since || String(r.t) >= since));
        out.experiment = { ...memoryStats.experiment(all, themes), rate: toolKnowledge.HOLDOUT_RATE, minRuns: toolKnowledge.HOLDOUT_MIN_RUNS };
        const budgets = new Map();
        out.knowledge = shard.memories.map((rec) => {
            const m = measuredFor(shard, rec);
            budgets.set(rec.theme, m.budget);
            return { theme: rec.theme, label: rec.label, budget: m.budget, recallMode: rec.recallMode || 'full',
                tools: m.facts.slice(0, 10).map(f => ({ tool: f.tool, calls: f.calls, failed: f.failed, failRate: Math.round(f.failRate * 1000) / 1000, avgMs: f.avgMs, tasks: f.tasks })),
                notable: toolKnowledge.notableTools(m.facts), fixes: (m.fixes || []).slice(-8).reverse(), text: m.text };
        }).filter(k => k.budget || k.tools.length || k.fixes.length);
        out.efficiency = memoryStats.efficiency(all, themes, (th) => budgets.get(th) || null);
    } catch (e) { log(`knowledge stats failed: ${e.message}`); }
    // Self-correction always works on the whole history, whatever the view's range.
    return { ...out, selfCorrect: { ...selfCorrect.publicState(shard, memoryStats.correctionFindings(shard, allThemes())), readiness: memoryStats.correctionReadiness(shard, allThemes()) } };
}

// ---------------------------------------------------------------------------
// Self-correction (services/selfCorrect.js decides; these apply)
// ---------------------------------------------------------------------------

/**
 * Act on the controlled test, per theme and per playbook VERSION: when the
 * turns that got this playbook did measurably worse than the turns held out,
 * stop sending the playbook (lean mode: measured facts and the user's notes
 * only) and ask for a rewrite now. A new playbook version starts clean.
 * Runs inside a mutate. Returns what changed.
 */
function applyExperiment(shard) {
    const changed = [];
    for (const rec of shard.memories) {
        if (rec.recallMode === 'lean' && rec.benchedVersion !== rec.playbookVersion) {
            rec.recallMode = 'full'; delete rec.benchedVersion;
            changed.push({ th: rec.theme, label: rec.label, to: 'full', why: `playbook v${rec.playbookVersion} replaces the one that was set aside` });
            continue;
        }
        if (rec.recallMode === 'lean' || !rec.playbook) continue;
        const rows = (shard.statsLog || []).filter(r => r && r.th === rec.theme);
        const e = memoryStats.experimentFor(rows, { version: rec.playbookVersion });
        if (e.verdict !== 'hurts') continue;
        rec.recallMode = 'lean'; rec.benchedVersion = rec.playbookVersion;
        rec.dirty = true; rec.forceRefine = true;
        const worst = e.metrics.find(x => x.direction === 'worse' && x.evidence !== 'weak');
        const why = worst ? `${worst.metricLabel.toLowerCase()} ${worst.from} without memory vs ${worst.to} with playbook v${rec.playbookVersion} (${e.heldTasks} vs ${e.withTasks} tasks)` : 'worse with the playbook than without';
        try { memoryStats.logEvent(shard, { t: nowIso(), th: rec.theme, kind: 'bench', v: rec.playbookVersion, why }); } catch (_) { /* stats only */ }
        noteChange(shard, { kind: 'self_correct', phase: 'benched', theme: rec.theme, label: rec.label, why });
        changed.push({ th: rec.theme, label: rec.label, to: 'lean', why });
    }
    return changed;
}

/** Judge finished corrections, roll back the ones that made things worse, and
 *  return what should be done next. One write. */
async function checkCorrections(userId, { now = Date.now() } = {}) {
    if (!userId) return { judged: [], plan: [] };
    const shard0 = await readShard(userId);
    const findings = memoryStats.correctionFindings(shard0, allThemes());
    return mutate(userId, (shard) => {
        const st = selfCorrect.state(shard);
        st.lastCheckAt = new Date(now).toISOString();
        const judged = selfCorrect.evaluate(shard, { now });
        for (const a of judged) {
            const rec = shard.memories.find(r => r.theme === a.th);
            if (rec && rec.correction && rec.correction.actionId === a.id) delete rec.correction;
            if (a.rollback && rec && a.prevPlaybook) {
                setPlaybook(rec, a.prevPlaybook, 'rolled back: the correction made this theme worse');
                a.status = 'rolled_back';
                a.rolledBackTo = rec.playbookVersion;
                memoryStats.logEvent(shard, { t: nowIso(), th: rec.theme, kind: 'correct', action: 'rollback', metric: a.metric, v: rec.playbookVersion });
            }
            delete a.rollback;
            noteChange(shard, { kind: 'self_correct', phase: 'judged', theme: a.th, label: a.label, action: { id: a.id, kind: a.kind, status: a.status, metricLabel: a.metricLabel, after: a.after } });
        }
        const benched = applyExperiment(shard);
        const planned = selfCorrect.plan(shard, findings, { now });
        return { judged, plan: planned, considered: planned.considered || [], benched };
    });
}

function setPlaybook(rec, text, note) {
    if (rec.playbook) {
        rec.playbookHistory.push({ version: rec.playbookVersion, at: rec.playbookUpdatedAt, runs: rec.stats.runs, playbook: rec.playbook, note });
        while (rec.playbookHistory.length > MAX_HISTORY) rec.playbookHistory.shift();
    }
    rec.playbook = clean(text, PLAYBOOK_MAX_CHARS);
    rec.playbookVersion += 1;
    rec.playbookUpdatedAt = nowIso();
    rec.updatedAt = rec.playbookUpdatedAt;
}

/** Apply one planned correction. For a refine, `ref` is the parsed model output. */
async function applyCorrection(userId, d, { ref = null, now = Date.now() } = {}) {
    return mutate(userId, (shard) => {
        const rec = shard.memories.find(r => r.theme === d.th);
        if (!rec) return null;
        const fromVersion = rec.playbookVersion;
        const prev = rec.playbook || null;
        if (d.kind === 'revert') {
            setPlaybook(rec, d.text, `replaced by self-correction (restored v${d.toVersion})`);
        } else {
            if (!ref || !ref.playbook || ref.playbook === rec.playbook) return null;
            setPlaybook(rec, ref.playbook, `replaced by self-correction (${d.metricLabel})`);
            if (Array.isArray(ref.lessons)) for (const l of ref.lessons.slice(0, 3)) addUnique(rec.lessons, l, MAX_LESSONS, { source: 'refined' });
        }
        rec.dirty = false;
        rec.refinedAtRuns = rec.stats.runs || 0;
        const a = selfCorrect.recordAction(shard, d, { now, fromVersion, toVersion: rec.playbookVersion, prevPlaybook: prev, newPlaybook: rec.playbook });
        const ms = (d.metrics || [{ metric: d.metric, metricLabel: d.metricLabel, trigger: d.trigger }]);
        const list = ms.map(x => `${x.metricLabel.toLowerCase()} ${selfCorrect.fmtMetric(x.metric, x.trigger && x.trigger.from)} → ${selfCorrect.fmtMetric(x.metric, x.trigger && x.trigger.to)}`).join('; ');
        rec.correction = {
            actionId: a.id,
            note: d.kind === 'revert'
                ? `These measures got worse under the newer playbook (${list}); it was restored from v${d.toVersion}, which measured better. Keep its method unless the tasks show a clear reason to change it.`
                : `These measures were getting worse (${list}); this playbook was rewritten to bring them back down. Keep that focus.`,
        };
        memoryStats.logEvent(shard, { t: a.t, th: rec.theme, kind: 'correct', action: d.kind, metric: d.metric, v: rec.playbookVersion });
        noteChange(shard, { kind: 'self_correct', phase: 'applied', theme: rec.theme, label: rec.label, action: { id: a.id, kind: a.kind, metricLabel: a.metricLabel, why: a.why, toVersion: a.toVersion } });
        return a;
    });
}

/** Append one self-correction check to the log the Stats view shows. */
async function logCorrectionCheck(userId, entry) {
    return mutate(userId, (shard) => {
        selfCorrect.logCheck(shard, entry);
        noteChange(shard, { kind: 'self_check', check: entry });
    });
}

module.exports = {
    measuredFor, refinementInputFull, applyExperiment,
    relabelLegacyText,
    events, checkCorrections, applyCorrection, logCorrectionCheck,
    conversationTheme, themeFromSimilar, looksLikeLookup,
    stats, rethemeStored, dirtyRecords, HOST_TOOLS, THEME_VERSION,
    peekBestApproach,
    THEMES, GENERAL_THEME, themeInfo, allThemes, classifyTheme, deriveAttachmentKinds,
    list, get, getByTheme, listAllUsers,
    isUsefulLesson, isUsefulAvoid,
    recordEpisode, summarizeToolUse, recalledFor, backfillTiming, markCorrection, addLesson, removeLesson, setNotes, setEnabled, remove, clearAll,
    getCursor, setCursor,
    REFINE_PROMPT, refinementInput, parseRefinement, applyRefinement,
    recall, renderBlock, isCaseSpecific, withoutCaseDetails,
    estimateTokens, userIdSafe, STORE_DIR, PAIR_TOOLS, scrubPairTools,
    PLAYBOOK_MAX_CHARS, NOTES_MAX_CHARS, MAX_LESSONS, MIN_REFINE_RUNS,
};
