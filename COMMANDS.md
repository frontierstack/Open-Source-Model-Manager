# Command Reference

Complete command reference for Open Source Model Manager utilities and management scripts.

---

## Table of Contents

- [Service Management](#service-management)
- [Build System](#build-system)
- [Inference Engines](#inference-engines)
- [WSL2 Setup (Windows hosts without Docker Desktop)](#wsl2-setup-windows-hosts-without-docker-desktop)
- [Model Instance Management](#model-instance-management)
- [Monitoring & Debugging](#monitoring--debugging)
- [Chat UI Features](#chat-ui-features)
- [Argus](#argus)
- [Docker Commands](#docker-commands)
- [Troubleshooting Commands](#troubleshooting-commands)
- [Advanced Usage](#advanced-usage)
- [Tips & Best Practices](#tips--best-practices)
- [Support](#support)

---

## Service Management

> All utility scripts (`./start.sh`, `./stop.sh`, `./reload.sh`, `./reset.sh`, `./update.sh`, `./build.sh`) require root for Docker access. Run with `sudo` — the scripts will exit immediately otherwise. The top-level names are symlinks into `scripts/`.

### Start Services

```bash
sudo ./start.sh
```

Starts all services in detached mode:
- Webapp (port 3001) - Main management UI
- Chat (port 3002) - Lightweight chat-only UI
- Base model containers (llamacpp, sglang)

### Stop Services

```bash
sudo ./stop.sh
```

Stops all services and cleans up:
- Stops all Docker Compose services
- Removes dynamic model instances (llamacpp-*, sglang-*)
- Preserves data volumes (models, user data, sessions)

### Reload Services

Rebuild and restart services without data loss:

```bash
# Reload specific service
sudo ./reload.sh webapp         # Rebuild and restart webapp only (local files, no pull)
sudo ./reload.sh all            # Rebuild webapp + chat and restart all services

# Examples
sudo ./reload.sh webapp         # After code changes to webapp
```

**Use Cases:**
- Code changes to webapp
- Apply configuration changes

### Reset System

System reset with various options:

```bash
# Basic reset (preserves models)
sudo ./reset.sh

# Reset with options
sudo ./reset.sh --rebuild       # Reset and rebuild all images from scratch
sudo ./reset.sh --full          # Full factory reset (removes EVERYTHING including models)
sudo ./reset.sh --full -f       # Full factory reset without prompts
```

**Reset Levels:**

| Option | Models | Webapp Users | API Keys |
|--------|--------|--------------|----------|
| `./reset.sh` | KEPT | Removed | Removed |
| `./reset.sh --full` | Removed | Removed | Removed |

**Warning:** The `--full` flag will permanently delete all downloaded models!

### Update from GitHub

Pull the latest code, rebuild only what changed, test, and clean up:

```bash
sudo ./update.sh                     # full update
sudo ./update.sh --dry-run           # show incoming commits + what would rebuild, change nothing
sudo ./update.sh --stop-instances    # stop model instances first (they keep the old llamacpp/sglang image otherwise)
sudo ./update.sh --no-pull           # skip the pull; rebuild whatever changed locally
sudo ./update.sh --force webapp      # rebuild one image regardless of checksum (webapp|chat|sandbox-runtime|llamacpp|sglang|all)
sudo ./update.sh --ref <branch>      # pull a specific branch
sudo ./update.sh --repo <url>        # pull from a fork / mirror (also: MODELSERVER_REPO=<url>)
sudo ./update.sh --discard-local     # throw away uncommitted edits to tracked files instead of stashing them
sudo ./update.sh --skip-tests        # skip the post-update checks
sudo ./update.sh --no-cleanup        # keep dangling images / stale build cache
sudo ./update.sh --deep-clean        # also prune ALL unused build cache (next full rebuild is slower)
```

What it does, in order:

1. **Preflight** — root, git, Docker, free disk, WSL detection.
2. **Pull** — `git fetch` + fast-forward from GitHub. Local edits to tracked files are stashed and restored afterward; a local branch that is *ahead* of the remote is refused (push or rebase first). A zip-download install with no `.git` is bootstrapped into a proper checkout (any hand-edited file is backed up under `.build-state/pre-bootstrap-*/`). `.env`, `certs/`, `models/` and other ignored files are never touched.
3. **Checksum** — every image's build inputs (all tracked + untracked-not-ignored files under `webapp/`, `chat/`, `sandbox-runtime/`, `llamacpp/`, `sglang/`, minus that context's `.dockerignore`) are hashed and compared with the hash recorded at the last successful build (`.build-state/<component>.tree`). On the first run there is no record, so the plan is decided from what the pull changed plus a comparison of the running container's files with the checkout, and a baseline is recorded.
4. **Build** — only the images whose inputs changed (parallel by default, `--no-parallel` for low-memory hosts). Build logs: `.build-state/<component>.log`. A failed build leaves the running containers untouched.
5. **Deploy** — rebuilt services are force-recreated; a container found running an older image than its tag (e.g. after a `./build.sh` that nobody redeployed) is recreated too; otherwise containers are left alone. `scripts/` is bind-mounted into the webapp, so script changes are live without a rebuild. Running model instances keep the old `llamacpp`/`sglang` image until reloaded (or use `--stop-instances`).
6. **Test** — images present, containers running with no restarts, `/api/auth/me` → 401, both UIs → 200, the bundle/stylesheet each UI actually serves is byte-identical to the file inside its container and sent with `no-cache` headers (no stale copy anywhere between the build and the browser), the webapp/chat containers run byte-identical copies of the checkout's runtime files, core services `require()` cleanly, boot log free of fatal errors; rebuilt base images get a sanity run (Python imports, `llama-server --version`).
7. **Cleanup** — dangling images left by the rebuild (never `docker image prune -a` — model instances only reference the base images while running), build cache older than 30 days, stale `.build-state` files for removed components, `__pycache__` under the mounted `scripts/`.

Exit codes: `0` ok · `1` preflight/usage · `2` pull failed · `3` build failed · `4` deploy failed · `5` tests failed.

**If the app is not running** the updater says so and still pulls and rebuilds the images; deploy and the runtime checks are skipped, and it tells you to `sudo ./start.sh` (which brings the containers up on the new images).

**"Changes show on :3001 but not :3002"** — before 2026-09-10 nothing ever rebuilt the chat image after the first `docker compose up`: `build.sh` did not know the `chat` component, `reload.sh all` and `reset.sh --rebuild` built only the webapp, and the old checksum only looked at `Dockerfile`/`*.sh`/`*.py`, so UI source changes never counted as "inputs changed". All of those now build `chat` too, `./start.sh` rebuilds the chat image whenever its build inputs no longer match the last recorded build (and warns when the webapp image is stale), and every script shares one full-tree build-input checksum (`scripts/lib/buildinputs.sh`). Run `sudo ./update.sh` (or `sudo ./build.sh && sudo ./start.sh`) once and the chat UI catches up.

**WSL2 notes:** the updater detects WSL, works with Docker Desktop or the native daemon, ignores POSIX file modes on a Windows-filesystem checkout (`/mnt/c/...`, where every file reports the same mode), and reminds you about `./wsl-expose.sh` in NAT mode.

---

## Build System

### Basic Build

```bash
# Build all images (parallel mode, incremental)
sudo ./build.sh

# View all options
sudo ./build.sh --help
```

### Build Options

```bash
# Parallel vs Sequential
sudo ./build.sh                      # Default: parallel builds (saves ~10-15 min)
sudo ./build.sh --no-parallel        # Sequential builds (for low RAM systems)

# Cache Control
sudo ./build.sh --no-cache           # Force rebuild without Docker cache
sudo ./build.sh --no-cleanup         # Skip Docker build cache cleanup after build

# Build State
sudo ./build.sh --no-resume          # Start fresh (ignore previous build state)
sudo ./build.sh --retry 5            # Set retry attempts on failure (default: 2)
sudo ./build.sh --engines strata,vllm  # Also install optional engines

# Combined Examples
sudo ./build.sh --no-parallel        # Sequential builds for low memory
sudo ./build.sh --no-cache --no-resume  # Complete fresh rebuild
sudo ./build.sh --retry 3            # Allow 3 retry attempts per image
```

### Build Features

- **Incremental Builds**: Automatically skips images that already exist
- **Build State Tracking**: Saves checksums in `.build-state/` directory
- **Dockerfile Change Detection**: Rebuilds only when Dockerfiles are modified
- **Parallel Builds**: Builds llamacpp and sglang simultaneously (default)
- **Resume Capability**: Interrupted builds automatically resume
- **Retry Logic**: Automatically retries failed builds (configurable)

### Build State Management

```bash
# Clear corrupted build state
rm -rf .build-state/

# Force rebuild all images
sudo ./build.sh --no-cache --no-resume

# Resume interrupted build
sudo ./build.sh                 # Automatically resumes
```

---

## Inference Engines

llama.cpp and SGLang are built by `build.sh`. Strata and vLLM are optional:

```bash
sudo ./engines.sh status                # Installed engines and versions
sudo ./engines.sh install strata        # Strata; compiles an SSE4.2 engine when the CPU has no AVX2
sudo ./engines.sh install vllm          # vLLM
sudo ./engines.sh install all           # Both
sudo ./engines.sh refresh               # Move installed engines to the pinned versions (update.sh runs this)
```

Pinned versions: llama.cpp in `llamacpp/Dockerfile` (`LLAMACPP_REF`), SGLang in `sglang/Dockerfile`, Strata and vLLM in `webapp/services/engineVersions.json`.

Which engine a model will use:

```bash
curl -k -X POST https://localhost:3001/api/engines/plan \
  -H "X-API-Key: $KEY" -H "X-API-Secret: $SECRET" -H "Content-Type: application/json" \
  -d '{"hfRepoId": "Qwen/Qwen3-1.7B"}'
```

Load Qwen3.8-Flash-Next (sizes: `q2_0`, `iq2_xs`, `iq3_xxs`, `iq3_s`, `coder`):

```bash
curl -k -X POST https://localhost:3001/api/engines/strata/load \
  -H "X-API-Key: $KEY" -H "X-API-Secret: $SECRET" -H "Content-Type: application/json" \
  -d '{"size": "q2_0", "context": 262144}'
docker logs -f strata-Qwen3.8-Flash-Next
```

Strata keeps its downloads and prepared packs in `models/.strata-data`, so deleting that folder is what frees the space. Keep `models/` on an SSD: Strata reads its lookup table from disk constantly and stalls on a hard drive. Instances are named `strata-*` and `vllm-hf-*`.

### Speed Settings Measured on This Machine

Strata's defaults are chosen for one graphics card. A model split over several cards wants other values, and the right ones differ from machine to machine, so they are measured and stored per model size and card count in `models/.modelserver/strata-tuning.json`. A load adds them for every setting the request does not name; the instance card shows "Speed settings: Measured here".

```bash
# What is stored
curl -k https://localhost:3001/api/engines/strata/tuning -H "X-API-Key: $KEY" -H "X-API-Secret: $SECRET"

# Store settings for q2_0 on 4 cards (admin). "settings": null removes the entry.
curl -k -X PUT https://localhost:3001/api/engines/strata/tuning \
  -H "X-API-Key: $KEY" -H "X-API-Secret: $SECRET" -H "Content-Type: application/json" \
  -d '{"size": "q2_0", "cards": 4, "settings": {"prefill-pipe": "448", "resident-experts": "on", "ple-io": "ram", "conversation-cache-mib": "8192", "conversation-cache-slots": "8"}}'

# Load without them, or with one of them left at Strata's default
curl -k -X POST https://localhost:3001/api/engines/strata/load \
  -H "X-API-Key: $KEY" -H "X-API-Secret: $SECRET" -H "Content-Type: application/json" \
  -d '{"size": "q2_0", "context": 204800, "tuned": false}'
curl -k -X POST https://localhost:3001/api/engines/strata/load \
  -H "X-API-Key: $KEY" -H "X-API-Secret: $SECRET" -H "Content-Type: application/json" \
  -d '{"size": "q2_0", "context": 204800, "engineSettings": {"ple-io": "default"}}'
```

What the settings do:

- `prefill-pipe`: a prompt is read in smaller pieces so all cards work on it at once instead of one after another. The best value depends on the machine; a wrong one is slower than the default.
- `resident-experts`: no copy in RAM of the model parts the cards already hold (about 32 GB for Flash-Next Q2_0).
- `ple-io=ram`: the lookup table is held in RAM (about 27 GB) instead of being read from the SSD for every token and prompt.
- `conversation-cache-mib`, `conversation-cache-slots`, `conversation-cache-min-free-mib`: how much RAM parked conversations may use, how many are kept, and how much RAM must stay free. A conversation that is not parked is read again from the start when its next turn comes after another request.

Strata keeps every setting a preset was started with. To take one back out, load once with the value `default`.

---

## WSL2 Setup (Windows hosts without Docker Desktop)

`wsl-setup.sh` installs a real systemd-managed Docker Engine inside the WSL distro so `./build.sh` and the gVisor sandbox both work without Docker Desktop. It is idempotent — re-running picks up where it left off, including across the `wsl --shutdown` that's required after enabling systemd.

### Setup

```bash
sudo ./wsl-setup.sh                  # Auto-detect GPU, install gVisor, run smoke tests
sudo ./wsl-setup.sh --gpu            # Force nvidia-container-toolkit install
sudo ./wsl-setup.sh --no-gpu         # Skip GPU container toolkit
sudo ./wsl-setup.sh --no-gvisor      # Skip gVisor (runsc) runtime install
sudo ./wsl-setup.sh --no-smoke       # Skip the GPU/Docker smoke test at the end
sudo ./wsl-setup.sh --help           # Full option reference
```

The script is run from inside WSL. If systemd isn't enabled yet, the first invocation writes `/etc/wsl.conf`, prints the `wsl --shutdown` PowerShell command, and exits. Run that from PowerShell, reopen the WSL terminal, and re-run `sudo ./wsl-setup.sh`.

### Cleanup Mode

```bash
sudo ./wsl-setup.sh --cleanup        # Wipe ALL containers/images/volumes/user networks/build cache
sudo ./wsl-setup.sh --cleanup -y     # Same, no confirmation prompt
```

**Destructive** — named-volume data (Postgres dirs, model server data, etc.) is permanently lost. Asks for an explicit `yes` confirmation unless `-y`/`--yes` is passed. After cleanup, rebuild from scratch with `sudo ./build.sh --no-resume`.

### LAN Access (other computers reaching the server)

By default WSL2 runs in NAT mode — services bound to `0.0.0.0` inside WSL are reachable from the Windows host via `localhost` only, not from the LAN. To expose `:3001` and `:3002` to other machines on the network, switch WSL to mirrored networking mode.

**Requires Windows 11 build 22621+ and WSL 2.0.0+.** Verify with `wsl --version` and `winver`.

1. On the Windows host, create `%UserProfile%\.wslconfig` (PowerShell):

   ```powershell
   @"
   [wsl2]
   networkingMode=mirrored
   firewall=true
   dnsTunneling=true
   autoProxy=true

   [experimental]
   hostAddressLoopback=true
   "@ | Out-File -Encoding ASCII -NoNewline $env:USERPROFILE\.wslconfig
   ```

2. Restart WSL:

   ```powershell
   wsl --shutdown
   Start-Sleep -Seconds 10
   ```

3. Verify mirrored mode is active. Inside WSL after restart:

   ```bash
   ip -4 addr | grep inet     # should show your Windows host's LAN IP, not just 172.x
   ```

4. Open the Windows firewall (Admin PowerShell):

   ```powershell
   New-NetFirewallRule -DisplayName "ModelServer 3001" -Direction Inbound `
     -LocalPort 3001 -Protocol TCP -Profile Any -Action Allow
   New-NetFirewallRule -DisplayName "ModelServer 3002" -Direction Inbound `
     -LocalPort 3002 -Protocol TCP -Profile Any -Action Allow
   ```

5. If LAN access still fails, the Hyper-V firewall (separate from Windows Defender) may be gating WSL traffic. Open it (Admin PowerShell):

   ```powershell
   Set-NetFirewallHyperVVMSetting -Name '{40E0AC32-46A5-438A-A0B2-2B479E8F2E90}' -DefaultInboundAction Allow
   ```

6. Test from another LAN machine:

   ```bash
   curl -sk https://<windows-host-ip>:3001/api/has-users
   ```

**Older Windows fallback:** If mirrored mode isn't supported, use `netsh interface portproxy add v4tov4` rules instead. WSL's NAT IP changes on each restart, so the rules need to be rebuilt at boot via Task Scheduler.

---

## Model Instance Management

### List Running Instances

```bash
# List all model instances
docker ps --filter "name=llamacpp"    # llama.cpp instances only
docker ps --filter "name=sglang"      # sglang instances only
docker ps                             # All containers
```

### View Instance Logs

```bash
# Follow logs in real-time
docker logs -f llamacpp-{modelName}   # llama.cpp
docker logs -f sglang-{modelName}     # sglang

# View last 100 lines
docker logs --tail 100 llamacpp-{modelName}

# View logs since specific time
docker logs --since 30m llamacpp-{modelName}
```

### Stop Instance

```bash
# Stop specific instance
docker stop llamacpp-{modelName}      # llama.cpp
docker stop sglang-{modelName}        # sglang

# Stop all model instances
docker ps --filter "name=llamacpp" -q | xargs docker stop
docker ps --filter "name=sglang" -q | xargs docker stop
```

### Instance Resource Usage

```bash
# Real-time resource monitoring
docker stats llamacpp-{modelName}     # Single instance
docker stats                          # All containers

# One-time stats
docker stats --no-stream llamacpp-{modelName}
```

### Test Instance Health

```bash
# Test instance endpoint
curl http://localhost:8001/health

# Test model completion
curl http://localhost:8001/v1/completions \
  -H "Content-Type: application/json" \
  -d '{"prompt": "Hello", "max_tokens": 10}'
```

---

## Monitoring & Debugging

### Service Status

```bash
# Check all services
docker compose ps

# Check specific service
docker compose ps webapp

# Detailed container inspection
docker inspect webapp
```

### View Logs

```bash
# Follow logs (real-time)
docker compose logs -f webapp         # Webapp logs
docker compose logs -f                # All services

# View last 100 lines
docker compose logs --tail 100 webapp

# View logs since specific time
docker compose logs --since 30m webapp

# Search logs
docker compose logs webapp | grep ERROR
docker compose logs webapp | grep -i "session"
```

### GPU Monitoring

```bash
# Real-time GPU monitoring
nvidia-smi                            # One-time snapshot
watch -n 1 nvidia-smi                 # Update every 1 second

# GPU process list
nvidia-smi pmon

# GPU utilization history
nvidia-smi dmon
```

### Network & Port Checks

```bash
# Check listening ports
netstat -tulpn | grep 3001            # Webapp
netstat -tulpn | grep 8001            # First model instance

# Check port conflicts
lsof -i :3001

# Test HTTPS endpoints
curl -sk https://localhost:3001
```

### Disk Usage

```bash
# Docker disk usage
docker system df

# Model storage usage
du -sh /home/webapp/lmstudio/models
du -sh /home/webapp/lmstudio/webapp/models

# Container volume usage
docker volume ls
docker volume inspect lmstudio_webapp_data
```

### Container Shell Access

```bash
# Access webapp shell
docker compose exec webapp bash

# Access running model instance
docker exec -it llamacpp-{modelName} sh
docker exec -it sglang-{modelName} bash

# Run commands in container
docker compose exec webapp ls -la /models
docker compose exec webapp cat /etc/os-release
```

---

## Chat UI Features

The Chat UI (https://localhost:3002) exposes enabled skills to the model as native tool calls and surfaces a handful of composer-level conveniences (attachments, clipboard paste, paste-as-file). Legacy globe/link toggles have been removed — web search and URL fetch are now invoked by the model on demand through the native tool interface.

### Native Tool Calling

Every enabled skill is surfaced to the chat model as a native tool. The model decides when to call them; the UI renders each invocation as a chip with the tool name, arguments, and (on click) the full result.

- **Tool catalog**: built from the server-side skill registry; toggling a skill off in Settings removes it from the catalog immediately.
- **Rendering**: the server streams `tool_call_delta` (one per token of the call's JSON arguments), then `tool_executing` on dispatch and `tool_result` with the outcome; the chips appear inline in the message flow. `native_tool_call` is **not** a stream event — it is the `type` of the chip persisted on the saved message for re-rendering, so tooling that watches the SSE stream must key on `tool_executing` / `tool_result`.
- **No user toggle required**: the model calls `web_search`, `fetch_url`, `crawl_pages`, etc. when the query warrants it. There is no longer a globe or link button to enable these.
- **Iteration cap**: a silent no-response path when the tool loop hit its cap was fixed in `d9bf5f5` — the model now always produces a final user-visible message.

**Notable native tools added recently:**
- `web_search` — fallback chain: DuckDuckGo → Scrapling → Brave → Playwright
- `fetch_url` — direct file download for PDF/DOCX/XLSX/CSV, then Scrapling → Playwright → axios for HTML
- `crawl_pages` — multi-page crawl with depth/limit controls
- `playwright_fetch` / `playwright_interact` — JS-rendered pages and scripted interactions
- `scrapling_fetch` — CAPTCHA-evading fetch via StealthyFetcher
- `virustotal_lookup` — indicator / hash / URL reputation lookup
- `base64_decode` — auto-invoked server-side on chat input and output; also callable as a tool in scan mode
- `extract_strings` — extract printable ASCII + UTF-16LE strings from a binary file or inline blob (hex/base64/text), like the Unix `strings` utility

### File Attachments (Paperclip Icon)

Upload files to include in the conversation:
- Images (PNG, JPG, etc.) - sent to vision-capable models with OCR text extraction
- Documents (PDF, DOCX, TXT, MD)
- Email files (.eml, .msg) with nested attachment extraction
- Code files (JS, PY, etc.)
- Drag-and-drop or click to browse
- GIF/BMP/TIFF images auto-converted to PNG for vision API compatibility

### Clipboard Image Paste

Paste images directly from your clipboard into the chat:
- Screenshots (PrtSc/Cmd+Shift+4) paste automatically
- Copied images from other applications paste automatically
- Pasted images are uploaded as file attachments with OCR text extraction
- Non-vision models receive OCR-extracted text instead of the image

### Paste-as-File (Large Text)

When pasting 500+ characters, text is automatically converted to a file attachment:
- Creates a `pasted-text-{timestamp}.txt` file
- Keeps the chat input clean for large pastes (code blocks, logs, documents)
- Short pastes (< 500 chars) work normally as inline text

### Vision Model Support

Send images to vision-capable models:
- Images included using OpenAI vision format (base64 data URLs)
- Non-vision models automatically receive OCR-extracted text instead
- Prevents errors when switching between vision and non-vision models

### Thinking Model Support

Models that use `<think>` tags (Qwen, DeepSeek R1, etc.):
- Reasoning content displayed in a collapsible "thinking" area
- Supports both streaming and final message processing
- Continue button for length-limited responses

### Chat Layouts

Select from 6 layout options in Settings:
- **Default** - Classic chat layout
- **Centered** - Messages centered
- **Timeline** - Vertical timeline flow
- **Bubbles** - Rounded speech-bubble style
- **Slack** - Flat, left-aligned messages
- **Minimal** - Clean dividers, no bubbles
- Slack/Minimal layouts include a Message Borders slider (0-40%)

### Themes

18 themes available in Settings:
- **Standard**: dark, light
- **Nature**: ocean, sunset, sand
- **Warm Tones**: copper, mocha
- **Neutral**: slate, storm
- **Dev Classics**: solarized, kanagawa, palenight, ayu
- **Vibrant**: matrix, andromeda, poimandres, oxocarbon, crimson

### Background Streaming

If you refresh the page or switch conversations during model generation:
- The server continues processing in the background
- Response is saved to the conversation when complete
- You see the completed response when returning to the conversation

### Auto-Continuation

When a model response is cut off due to length limits:
- Server automatically continues generation (up to 8 times)
- Continue button shown as fallback UI
- Partial responses preserved if continuation fails

### System Prompts (Document Icon)

Select from saved system prompts to customize the AI's behavior:
- Click the scroll icon to select a prompt
- Create/edit prompts in Settings

### Argus (Background Agent)

The chat app hosts **Argus**, the background agent. Click **"Argus"** in the sidebar to open its full-screen view:
- On the **Tasks** screen, describe a task in plain words. Argus answers with a plan card: **Start task** runs it, **Discard** drops it. Running and finished tasks are listed below the box.
- Approve or decline the steps it stops at, and pause, resume, retry or skip from the task's page.
- Turn on **Persistent** for something that has to work at the end (a website, a game, a script). Argus then tests the result and keeps fixing it until a check passes.
- Set what it may do without asking under **Permissions**, and what it can reach under **Connections**.
- In a normal chat, write "send this to Argus" or use **Send to Argus** on a message to hand the work over. The chat shows a live card for the task.

See [Argus](#argus) for how it works and the scripting API.

---

## Argus

A background agent that runs **in-process**, with no extra service. A task is a goal broken into 1 to 10 steps. Each step is one full agent turn with the chat's tools (web, browser, files, code) in the task's own sandbox folder. Argus stops to ask where your permissions say so, and tasks keep running after you close the page. Argus replaced the automation engine; saved automations are carried over as paused schedules.

The API calls a task a job: the routes are `/api/argus/jobs…` and the JSON fields are `job`, `jobs`, `jobId` and `lastJobId`.

A task starts:

- from the **Tasks** screen of the Argus view: describe it in the box, and Argus answers with a plan card (**Start task** / **Discard**). Running and finished tasks are listed below the box,
- from a **normal chat** ("send this to Argus", the **Send to Argus** action, or the chat model's `send_to_argus` tool),
- on a **schedule** (a time of day on chosen weekdays, or every N minutes),
- or through the **API**.

An answer that is not a plan, and the result of a finished task, have a **Continue in chat** button. It creates a new conversation that starts with that result, so you can go on with it in a normal chat. No Argus route is involved.

Inside Argus the model has the tools `chats`, `plan_job`, `job_result`, `notify_user` and `add_step`; a normal chat has `send_to_argus`.

### Tasks, Steps and Approvals

| Task status | Meaning |
|-------------|---------|
| `plan` | Not started (created with `start: false`); `resume` starts it |
| `work` | In progress, a step is running |
| `you` | Needs approval; `approve` goes on, `decline` blocks the task |
| `wait` | Waiting for a free model or for another task's step; also after a server restart |
| `stuck` | Blocked: a step failed, you declined it, or persistent mode used up its rounds; `retry` or `skip` |
| `done` | Done; `result` holds the answer, `artifacts` the files |
| `off` | Paused; `resume` continues |

Step status is `todo`, `run`, `done`, `failed` or `skipped`. You can add a step, remove one that has not started, or put an approval on a single step. The server runs two steps at the same time (`ARGUS_MAX_PARALLEL`); a step may take up to 25 minutes (`ARGUS_STEP_TIMEOUT_MS`).

### Persistent Mode

A task in persistent mode does not end with the plan's last step. Argus adds a step "Check the work against what was asked" and tests the real result with its tools: it runs the script, builds the project, opens the page. When the check finds anything missing or broken, Argus adds a step "Fix what the check found" and checks again, round after round, until a check passes. It is meant for building things: a website, a game, a script.

After 8 rounds (`ARGUS_PERSIST_ROUNDS`) the task stops as blocked (`stuck`) and says what is still open. **Keep going** (the `retry` route) gives it another 8 rounds. **Accept as it is** (the `skip` route) finishes the task as it stands.

Persistent mode is switched on:

- with the **Persistent** switch under the task box or on a plan card,
- with the switch on a running task's page,
- in words: "keep going until it works", "until it is done",
- through the API: `persist: true` in the body of `POST /api/argus/chat` and `POST /api/argus/jobs`, `{ "persist": true|false }` in the body of `POST /api/argus/plans/:msgId/start`, and `POST /api/argus/jobs/:id/persist` with `{ "on": true|false }`.

A job object then carries `persist: { on, round, max, done }`. The steps Argus added carry `check: true` or `fix: true`; a fix step also has `detail`, the list of what the check found.

### Permissions

Every step has a kind, and each kind has one rule: `do` (allow), `tell` (allow and notify) or `ask` (ask first).

| Kind | What it covers | Default |
|------|----------------|---------|
| `look` | Look things up: search the web, read pages, files and your chats | `do` |
| `draft` | Write files and reports in its own workspace | `do` |
| `code` | Run scripts and builds inside the sandbox | `tell` |
| `act` | Act on websites through a browser: forms, clicks, downloads | `ask` |
| `msg` | Send messages, uploads and requests that change something outside this server | `ask` |

Inside a step, tools of a kind that still needs approval are not offered. If the task cannot be finished without one, Argus adds it as its own step and asks.

### Connections

- **Your chats**: off / read only. Lets a task read your saved conversations.
- **The web**: off / read only / read and act.
- **Files and code**: off / files only / files and code.
- **Telegram** (bot token and chat ID): results and approval requests with Approve and Decline buttons.
- **Slack** (incoming webhook): results, and approval requests as text that you answer in Argus.

A connection that is off wins over any permission. Secrets are stored encrypted and are never returned by the API.

### Schedules, Activity and Notifications

- **Schedules**: `time` (`HH:MM`), `days` (0 = Sunday to 6 = Saturday) and `every` (minutes between runs, 5 to 1440; 0 = once a day at `time`). `on: false` pauses a schedule, `auto: true` runs it without asking. The runs of a schedule share one folder, so a run can compare with the one before. A run that finds nothing new sends no message.
- **Activity log**: what Argus did and who decided (you, automatic, or automatic with a notification).
- **Notifications**: approvals only, also results, or every step, with quiet hours.

### Where the Data Lives

```
models/.modelserver/argus/<account>/state.json       # permissions, connections, schedules, preferences, exchange with Argus, activity log
models/.modelserver/argus/<account>/jobs/<id>.json   # one task with every step's result
```

Files a task writes are in its own sandbox workspace folder and are removed with the task. Server log lines are prefixed `[Argus]`.

### `download_html` Skill

`download_html` is a sandbox skill that downloads a page's **raw HTML** into the workspace, so you can then parse it with `read_file` / `grep_code` rather than relying on inline extraction. Useful inside Argus tasks (and chat) when you need the full unprocessed markup.

### Argus API

Authentication is the same as for the other `/api` routes: a session cookie, an API key + secret, or a bearer-mode key (`Authorization: Bearer <key>`). There is no separate Argus permission; a key works on the data of the account that owns it. Errors come back as `{ "error": "plain sentence" }`. `-k` skips verification of the self-signed dev cert.

```bash
BASE=https://localhost:3001
AUTH="Authorization: Bearer your_bearer_token"

# Everything in one read: jobs, rules, access, schedules, log, prefs, chat, usage
curl -sk "$BASE/api/argus" -H "$AUTH"
# Counts only: { approvals, running, waiting, stuck }
curl -sk "$BASE/api/argus/summary" -H "$AUTH"
# Live events (SSE): sync, job, notice and chat_* frames
curl -sk -N "$BASE/api/argus/events" -H "$AUTH"

# Give Argus a task. It plans the steps and starts at once.
curl -sk -X POST "$BASE/api/argus/jobs" -H "$AUTH" \
  -H "Content-Type: application/json" \
  -d '{"goal":"Compare the three most used open source vector databases and write a one-page report"}'
# The same in persistent mode: after the plan Argus tests the result and keeps fixing until a check passes
curl -sk -X POST "$BASE/api/argus/jobs" -H "$AUTH" \
  -H "Content-Type: application/json" \
  -d '{"goal":"Build a snake game as one HTML page with a score counter and a restart button","persist":true}'
# With your own plan (kinds: look, draft, code, act, msg), a saved chat as context, and not started yet
curl -sk -X POST "$BASE/api/argus/jobs" -H "$AUTH" \
  -H "Content-Type: application/json" \
  -d '{"goal":"Weekly report on new llama.cpp releases","conversationId":"<conversationId>","plan":{"title":"llama.cpp release report","steps":[{"t":"Read the release notes of the last seven days","k":"look"},{"t":"Write a one-page summary as a PDF","k":"draft"}]},"start":false}'

# One task with step results and files (404 when it is gone)
curl -sk "$BASE/api/argus/jobs/<id>" -H "$AUTH"
# Approve / decline the waiting step; pause / resume; retry / skip a failed step
curl -sk -X POST "$BASE/api/argus/jobs/<id>/approve" -H "$AUTH"
curl -sk -X POST "$BASE/api/argus/jobs/<id>/decline" -H "$AUTH"
curl -sk -X POST "$BASE/api/argus/jobs/<id>/pause"   -H "$AUTH"
curl -sk -X POST "$BASE/api/argus/jobs/<id>/resume"  -H "$AUTH"
curl -sk -X POST "$BASE/api/argus/jobs/<id>/retry"   -H "$AUTH"
curl -sk -X POST "$BASE/api/argus/jobs/<id>/skip"    -H "$AUTH"
# Persistent mode on or off for a task that is not finished -> { job } with persist: { on, round, max, done }
curl -sk -X POST "$BASE/api/argus/jobs/<id>/persist" -H "$AUTH" \
  -H "Content-Type: application/json" -d '{"on":true}'
# A persistent task that stopped after its 8 rounds (status stuck):
curl -sk -X POST "$BASE/api/argus/jobs/<id>/retry" -H "$AUTH"         # keep going: another 8 rounds
curl -sk -X POST "$BASE/api/argus/jobs/<id>/skip"  -H "$AUTH"         # accept as it is: the task finishes as it stands
# End a running task / remove a finished one; clear all finished tasks
curl -sk -X DELETE "$BASE/api/argus/jobs/<id>" -H "$AUTH"
curl -sk -X DELETE "$BASE/api/argus/jobs?done=1" -H "$AUTH"

# Steps: add one, remove one that has not started (index from 0), ask before one step
curl -sk -X POST "$BASE/api/argus/jobs/<id>/steps" -H "$AUTH" \
  -H "Content-Type: application/json" -d '{"text":"Also list the license of each project"}'
curl -sk -X DELETE "$BASE/api/argus/jobs/<id>/steps/2" -H "$AUTH"
curl -sk -X POST "$BASE/api/argus/jobs/<id>/steps/2/hold" -H "$AUTH" \
  -H "Content-Type: application/json" -d '{"hold":true}'

# Permissions: send only the kinds you change (do | tell | ask)
curl -sk -X PUT "$BASE/api/argus/rules" -H "$AUTH" \
  -H "Content-Type: application/json" -d '{"code":"ask","act":"ask"}'
# Connections: chats | web | files | telegram | slack
curl -sk -X PUT "$BASE/api/argus/access/web" -H "$AUTH" \
  -H "Content-Type: application/json" -d '{"mode":"read"}'
curl -sk -X PUT "$BASE/api/argus/access/telegram" -H "$AUTH" \
  -H "Content-Type: application/json" \
  -d '{"mode":"act","fields":{"botToken":"<bot token>","chatId":"<chat id>"}}'
curl -sk -X POST "$BASE/api/argus/access/telegram/test" -H "$AUTH"   # { ok, message }

# Schedules: create, change or pause, delete, run now
curl -sk -X POST "$BASE/api/argus/schedules" -H "$AUTH" \
  -H "Content-Type: application/json" \
  -d '{"text":"Check the llama.cpp releases page and tell me what is new","time":"08:00","days":[1,2,3,4,5],"every":0,"auto":false}'
curl -sk -X PUT "$BASE/api/argus/schedules/<id>" -H "$AUTH" \
  -H "Content-Type: application/json" -d '{"on":false}'
curl -sk -X DELETE "$BASE/api/argus/schedules/<id>" -H "$AUTH"
curl -sk -X POST "$BASE/api/argus/schedules/<id>/run" -H "$AUTH"

# Preferences: name, voice (brief | warm), ping (ask | done | all), quiet hours, model, effort, skin
curl -sk -X PUT "$BASE/api/argus/prefs" -H "$AUTH" \
  -H "Content-Type: application/json" -d '{"ping":"done","quietFrom":"22:00","quietTo":"07:30"}'

# The Tasks screen: send a task or a question to Argus. 202 at once; the reply (a plan card or an answer)
# arrives over the event stream (409 while one is being written). "persist": true asks for persistent mode.
curl -sk -X POST "$BASE/api/argus/chat" -H "$AUTH" \
  -H "Content-Type: application/json" \
  -d '{"text":"Every weekday at 8, check the llama.cpp releases and send me what is new"}'
curl -sk -X POST "$BASE/api/argus/chat" -H "$AUTH" \
  -H "Content-Type: application/json" \
  -d '{"text":"Build a one-page website for my bakery with opening hours and a menu","persist":true}'
curl -sk -X POST "$BASE/api/argus/chat/stop" -H "$AUTH"               # stop the reply
curl -sk -X DELETE "$BASE/api/argus/chat" -H "$AUTH"                  # clear the exchange with Argus
# Start or discard a plan (msgId = the id of the message that carries the plan card)
curl -sk -X POST "$BASE/api/argus/plans/<msgId>/start" -H "$AUTH"     # { job, schedule? }
curl -sk -X POST "$BASE/api/argus/plans/<msgId>/start" -H "$AUTH" \
  -H "Content-Type: application/json" -d '{"persist":true}'           # start it in persistent mode (false = without)
curl -sk -X POST "$BASE/api/argus/plans/<msgId>/discard" -H "$AUTH"

# Hand a saved chat to Argus (text = optional extra instruction, messageId = up to that message)
curl -sk -X POST "$BASE/api/argus/send" -H "$AUTH" \
  -H "Content-Type: application/json" \
  -d '{"conversationId":"<conversationId>","text":"Finish this comparison and write it up as a PDF"}'
# Saved chats to attach to a task
curl -sk "$BASE/api/argus/chats?q=report" -H "$AUTH"

# Erase ALL Argus data of this account (cannot be undone)
curl -sk -X DELETE "$BASE/api/argus" -H "$AUTH"
```

---

## Docker Commands

### Container Management

```bash
# Start all services
docker compose up -d

# Stop all services
docker compose down

# Restart specific service
docker compose restart webapp

# Remove all containers (preserves volumes)
docker compose down
```

### Image Management

```bash
# List images
docker images

# Remove unused images
docker image prune

# Remove specific image
docker rmi modelserver-webapp:latest
docker rmi modelserver-llamacpp:latest
docker rmi modelserver-sglang:latest

# Force remove image
docker rmi -f modelserver-webapp:latest
```

### Volume Management

```bash
# List volumes
docker volume ls

# Inspect volume
docker volume inspect lmstudio_webapp_data

# Remove unused volumes
docker volume prune

# Backup volume
docker run --rm -v lmstudio_webapp_data:/data -v $(pwd):/backup \
  ubuntu tar czf /backup/webapp-data-backup.tar.gz /data
```

### Build Commands

```bash
# Build specific service
docker compose build webapp

# Build with no cache
docker compose build --no-cache webapp

# Build base images manually
docker build -t modelserver-llamacpp:latest ./llamacpp
docker build -t modelserver-sglang:latest ./sglang
docker build -t modelserver-webapp:latest ./webapp
```

### Cleanup

```bash
# Remove all stopped containers
docker container prune

# Remove all unused images
docker image prune -a

# Remove all unused volumes
docker volume prune

# Full system cleanup
docker system prune -a --volumes
```

---

## Troubleshooting Commands

### Webapp Crashes

**Check logs for errors:**
```bash
docker compose logs --tail 200 webapp | grep -i error
docker compose logs --tail 200 webapp | grep -i exception
```

**Check session corruption:**
```bash
# Delete corrupted sessions inside container
docker compose exec webapp bash -c "rm -rf /models/.modelserver/sessions/*"

# Restart webapp
docker compose restart webapp
```

**Monitor webapp stability:**
```bash
# Watch logs in real-time
docker compose logs -f webapp

# Check if webapp is responding
curl -sk https://localhost:3001/api/models
```

### Model Won't Load

**Check instance logs:**
```bash
docker logs llamacpp-{modelName}      # Look for OOM errors
docker logs sglang-{modelName}
```

**Common issues:**
```bash
# OOM (Out of Memory) - Reduce GPU layers
# Edit launch settings: GPU Layers = 20 (instead of -1)

# Wrong backend - Switch in Launch Settings UI
# llama.cpp: Maxwell 5.2+ (GTX 900+)
# sglang: Turing 7.5+ (RTX 20-series, T4) with driver R570+
```

**Test model manually:**
```bash
curl http://localhost:8001/v1/completions \
  -H "Content-Type: application/json" \
  -d '{"prompt": "Test", "max_tokens": 5}'
```

### GPU Not Detected

**Check GPU access:**
```bash
# Test GPU in container
docker run --rm --runtime=nvidia nvidia/cuda:12.1.0-base-ubuntu22.04 nvidia-smi

# Check GPU status
nvidia-smi

# Verify NVIDIA Container Toolkit
docker run --rm --gpus all nvidia/cuda:12.1.0-base-ubuntu22.04 nvidia-smi
```

**If GPU not detected:**
```bash
# Reinstall NVIDIA Container Toolkit
distribution=$(. /etc/os-release;echo $ID$VERSION_ID)
curl -s -L https://nvidia.github.io/nvidia-docker/gpgkey | sudo apt-key add -
curl -s -L https://nvidia.github.io/nvidia-docker/$distribution/nvidia-docker.list | \
  sudo tee /etc/apt/sources.list.d/nvidia-docker.list

sudo apt-get update
sudo apt-get install -y nvidia-container-toolkit
sudo systemctl restart docker
```

### Build Failures

**Resume interrupted build:**
```bash
./build.sh                      # Automatically resumes
```

**Clear corrupted build state:**
```bash
rm -rf .build-state/
./build.sh
```

**Out of memory during build:**
```bash
./build.sh --no-parallel        # Build sequentially
```

**Force complete rebuild:**
```bash
./build.sh --no-cache --no-resume
```

**Increase retry attempts:**
```bash
./build.sh --retry 5
```

### Port Conflicts

**Check what's using ports:**
```bash
netstat -tulpn | grep 3001
lsof -i :3001
```

**Kill process using port:**
```bash
# Find PID
lsof -ti :3001

# Kill process
kill -9 $(lsof -ti :3001)
```

**Change ports (edit docker-compose.yml):**
```yaml
services:
  webapp:
    ports:
      - "3001:3001"   # Change first number (host port)
```

### SSL/TLS Corporate Proxy Issues

Corporate networks often use SSL inspection (MITM proxies) that break certificate verification.

**Symptoms:**
- `curl: (60) SSL certificate problem: unable to get local issuer certificate`
- `UNABLE_TO_VERIFY_LEAF_SIGNATURE` errors
- Web search/URL fetch failures

**Auto-detection:**
```bash
# build.sh automatically detects SSL inspection and configures bypass
./build.sh
```

**Manual bypass:**
```bash
# Option 1: One-time (for current session)
NODE_TLS_REJECT_UNAUTHORIZED=0 ./start.sh

# Option 2: Persistent (add to .env)
echo "NODE_TLS_REJECT_UNAUTHORIZED=0" >> .env
docker compose up -d webapp

# Option 3: Test manually in container
docker compose exec webapp bash -c 'NODE_TLS_REJECT_UNAUTHORIZED=0 python3 /usr/src/app/services/scrapling_fetch.py --action fetch --url "https://example.com"'
```

**When bypass is active, logs show:**
```
[SSL] Corporate proxy bypass enabled - SSL verification disabled
[Scrapling] SSL bypass enabled for corporate proxy environment
[Scrapling] curl_cffi SSL verification disabled
```

**Note:** SSL bypass only activates when `NODE_TLS_REJECT_UNAUTHORIZED=0` is set. Normal environments use standard SSL verification.

### Download Failures

**Check download logs:**
```bash
docker compose logs -f webapp | grep -i download
```

**HuggingFace authentication:**
```bash
# Verify token in .env file
cat .env | grep HUGGING_FACE_HUB_TOKEN

# Test token
curl -H "Authorization: Bearer $HUGGING_FACE_HUB_TOKEN" \
  https://huggingface.co/api/whoami
```

**Disk space:**
```bash
df -h /home/webapp/lmstudio/models
du -sh /home/webapp/lmstudio/models/*
```

### Performance Issues

**Check resource usage:**
```bash
# Container resources
docker stats

# GPU usage
nvidia-smi

# System resources
htop
free -h
```

**Optimize model settings:**
```bash
# In Launch Settings UI:
# - Enable Flash Attention
# - Use q8_0 or q4_0 cache type
# - Reduce context size (4096 -> 2048)
# - Reduce parallel slots (8 -> 1)
# - Reduce batch size
```

**Check logs for bottlenecks:**
```bash
docker compose logs webapp | grep -i slow
docker compose logs webapp | grep -i timeout
docker logs llamacpp-{modelName} | grep -i performance
```

---

## Advanced Usage

### Custom Docker Compose

```bash
# Use custom compose file
docker compose -f docker-compose.custom.yml up -d

# Override specific service
docker compose -f docker-compose.yml -f docker-compose.override.yml up -d
```

### Environment Variables

The `.env` file in project root configures runtime behavior. It's gitignored and auto-created by `build.sh` when needed.

**Available Settings:**

| Variable | Default | Description |
|----------|---------|-------------|
| `HUGGING_FACE_HUB_TOKEN` | (none) | HuggingFace API token for model downloads |
| `HOST_IP` | auto-detected | Host IP for container networking |
| `HOST_MODELS_PATH` | auto-detected | Override models directory path (Windows+WSL) |
| `NODE_TLS_REJECT_UNAUTHORIZED` | `1` | Set to `0` to bypass SSL verification (corporate proxies) |
| `SESSION_SECRET` | auto-generated | Session encryption key |

**Example .env files:**

```bash
# Minimal (most users)
HUGGING_FACE_HUB_TOKEN=hf_xxxxxxxxxxxxxxxxxxxx

# Corporate network with SSL inspection
HUGGING_FACE_HUB_TOKEN=hf_xxxxxxxxxxxxxxxxxxxx
NODE_TLS_REJECT_UNAUTHORIZED=0

# Windows+WSL with custom paths
HUGGING_FACE_HUB_TOKEN=hf_xxxxxxxxxxxxxxxxxxxx
HOST_MODELS_PATH=/mnt/d/models
HOST_IP=192.168.1.100

# Full example with all options
HUGGING_FACE_HUB_TOKEN=hf_xxxxxxxxxxxxxxxxxxxx
NODE_TLS_REJECT_UNAUTHORIZED=0
HOST_IP=192.168.1.100
HOST_MODELS_PATH=/mnt/d/models
SESSION_SECRET=my-custom-secret-key
```

**Applying changes:**
```bash
# After editing .env, restart services
docker compose up -d webapp
```

### Database Backup

```bash
# Backup user data
docker compose exec webapp bash -c "tar czf /tmp/backup.tar.gz /models/.modelserver"
docker cp webapp:/tmp/backup.tar.gz ./webapp-backup-$(date +%Y%m%d).tar.gz

# Restore
docker cp ./webapp-backup.tar.gz webapp:/tmp/backup.tar.gz
docker compose exec webapp bash -c "tar xzf /tmp/backup.tar.gz -C /"
```

### SSL Certificate Renewal

```bash
# Generate new certificates
cd certs/
openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
  -keyout server.key -out server.crt \
  -subj "/C=US/ST=State/L=City/O=Organization/CN=localhost"

# Restart services
docker compose restart webapp
```

---

## Tips & Best Practices

### Performance

- Use **llama.cpp** for Maxwell 5.2+ GPUs (GTX 900, Quadro M series)
- Use **sglang** for Turing 7.5+ GPUs (RTX 20-series and newer) — high-throughput concurrent serving, GGUF + safetensors + AWQ/GPTQ/FP8/NVFP4 with RadixAttention prefix caching and native tool/reasoning parsers
- Enable Flash Attention for memory savings
- Use q8_0/q4_0 cache for low VRAM
- Monitor GPU with `watch -n 1 nvidia-smi`

### Debugging

- Always check logs first: `docker compose logs -f webapp`
- Test instances: `curl http://localhost:8001/health`
- Use `docker stats` to monitor resource usage
- Check GPU: `nvidia-smi`

### Maintenance

- Regularly clean Docker: `docker system prune`
- Monitor disk space: `df -h`
- Backup user data before major updates
- Keep HuggingFace token updated in .env

### Development

- Use `./reload.sh webapp` to rebuild the webapp from local files (no pull)
- Use `./update.sh` to pull from GitHub and rebuild only what changed
- Test changes with `docker compose logs -f webapp`
- Access container: `docker compose exec webapp bash`

---

## Support

For additional help:
- Check the main README.md for overview and setup
- Check logs: `docker compose logs -f`
- GitHub Issues: Report bugs and request features
