#!/bin/bash
set -e

# Require root / sudo for Docker access
if [ "$(id -u)" -ne 0 ]; then
    echo ""
    echo "  This script requires root privileges (for Docker)."
    echo "  Run with:  sudo $0 $*"
    echo ""
    exit 1
fi

# Resolve symlinks to get actual script location
SCRIPT_PATH="$(readlink -f "$0")"
SCRIPT_DIR="$(dirname "$SCRIPT_PATH")"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
cd "$PROJECT_DIR"

# Shared network / certificate helpers (host IP detection, SAN list, WSL mode).
. "$SCRIPT_DIR/lib/netaccess.sh"
# Shared build-input checksum (same one ./update.sh uses).
. "$SCRIPT_DIR/lib/buildinputs.sh"
# Engines turned off in the console (My Models > Inference engines) are not built.
if [ -f "$SCRIPT_DIR/lib/engineswitch.sh" ]; then . "$SCRIPT_DIR/lib/engineswitch.sh"; else ms_engine_off() { return 1; }; fi

# Build state tracking directory
BUILD_STATE_DIR="$PROJECT_DIR/.build-state"
mkdir -p "$BUILD_STATE_DIR"

# ============================================================================
# TERMINAL OUTPUT HELPERS
# ============================================================================

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
DIM='\033[2m'
BOLD='\033[1m'
NC='\033[0m'

# Status symbols
SYM_OK="${GREEN}✓${NC}"
SYM_FAIL="${RED}✗${NC}"
SYM_SKIP="${DIM}–${NC}"
SYM_WARN="${YELLOW}!${NC}"
SYM_ARROW="${CYAN}→${NC}"

# Logging — compact, single-line where possible
log_info()    { echo -e "  ${BLUE}ℹ${NC}  $1"; }
log_success() { echo -e "  ${SYM_OK}  $1"; }
log_warning() { echo -e "  ${SYM_WARN}  ${YELLOW}$1${NC}"; }
log_error()   { echo -e "  ${SYM_FAIL}  ${RED}$1${NC}"; }
log_step()    { echo -e "  ${SYM_ARROW}  $1"; }

# Section header — visually separates build phases
section() {
    echo ""
    echo -e "  ${BOLD}${CYAN}$1${NC}"
    echo -e "  ${DIM}$(printf '%.0s─' $(seq 1 ${#1}))${NC}"
}

# Spinner for long-running tasks (runs in background, call stop_spinner to end)
SPINNER_PID=""
start_spinner() {
    local msg="$1"
    local frames=('⠋' '⠙' '⠹' '⠸' '⠼' '⠴' '⠦' '⠧' '⠇' '⠏')
    (
        local i=0
        while true; do
            printf "\r  ${CYAN}${frames[$i]}${NC}  %s" "$msg"
            i=$(( (i + 1) % ${#frames[@]} ))
            sleep 0.1
        done
    ) &
    SPINNER_PID=$!
    disown $SPINNER_PID 2>/dev/null
}

stop_spinner() {
    if [ -n "$SPINNER_PID" ] && kill -0 "$SPINNER_PID" 2>/dev/null; then
        kill "$SPINNER_PID" 2>/dev/null
        wait "$SPINNER_PID" 2>/dev/null || true
    fi
    SPINNER_PID=""
    printf "\r\033[K"  # clear the spinner line
}

# Format seconds as "Xm Ys"
fmt_duration() {
    local secs=$1
    if [ "$secs" -ge 60 ]; then
        echo "$((secs / 60))m $((secs % 60))s"
    else
        echo "${secs}s"
    fi
}

# Print banner
echo ""
echo -e "  ${BOLD}Model Server Build System${NC}"
echo -e "  ${DIM}$(date '+%Y-%m-%d %H:%M:%S')${NC}"
echo ""

# ============================================================================
# PARSE ARGUMENTS
# ============================================================================

NO_CACHE=false
CLEANUP=true
PARALLEL=true
RETRY_COUNT=2
RESUME=true
SKIP_SSL_CHECK=false

while [[ $# -gt 0 ]]; do
    case $1 in
        --no-cache)
            NO_CACHE=true
            shift
            ;;
        --no-cleanup)
            CLEANUP=false
            shift
            ;;
        --no-parallel)
            PARALLEL=false
            shift
            ;;
        --no-resume)
            RESUME=false
            rm -rf "$BUILD_STATE_DIR"
            mkdir -p "$BUILD_STATE_DIR"
            shift
            ;;
        --engines)
            OPTIONAL_ENGINES="$2"
            shift 2
            ;;
        --retry)
            RETRY_COUNT="$2"
            shift 2
            ;;
        --skip-ssl-check)
            SKIP_SSL_CHECK=true
            shift
            ;;
        -h|--help)
            echo "Usage: $0 [OPTIONS]"
            echo ""
            echo "Options:"
            echo "  --no-cache       Force rebuild all images without Docker cache"
            echo "  --no-cleanup     Skip Docker system cleanup after build"
            echo "  --no-parallel    Build images sequentially instead of parallel"
            echo "  --no-resume      Start fresh build (ignore previous state)"
            echo "  --engines LIST   Also install optional engines: strata, vllm or all (comma separated)"
            echo "  --retry <n>      Number of retries on failure (default: 2)"
            echo "  --skip-ssl-check Skip SSL inspection detection"
            echo "  -h, --help       Show this help message"
            echo ""
            echo "Corporate Proxy/SSL Environment Variables:"
            echo "  HTTP_PROXY                    HTTP proxy URL"
            echo "  HTTPS_PROXY                   HTTPS proxy URL"
            echo "  NO_PROXY                      Hosts to bypass proxy"
            echo "  NODE_TLS_REJECT_UNAUTHORIZED  Set to 0 to skip SSL verification"
            echo "  GIT_SSL_NO_VERIFY             Set to true to skip git SSL verification"
            echo "  PIP_TRUSTED_HOST              pip trusted hosts"
            echo ""
            echo "Example:"
            echo "  HTTP_PROXY=http://proxy:8080 ./build.sh"
            exit 0
            ;;
        *)
            echo "Unknown option: $1"
            exit 1
            ;;
    esac
done

# ============================================================================
# UTILITY FUNCTIONS
# ============================================================================

# Calculate checksum of a file
get_checksum() {
    if [ -f "$1" ]; then
        md5sum "$1" | awk '{print $1}'
    else
        echo "missing"
    fi
}

# Checksum EVERY build input of a component (all files Docker COPYs into the
# image, via scripts/lib/buildinputs.sh). The older md5 over Dockerfile/*.sh/*.py
# never saw webapp/server.js or chat/src, so those images were reported "up to
# date" after every code change — the chat image in particular was only ever
# built once, by the first `docker compose up`.
get_component_checksum() {
    ms_build_inputs_hash "$PROJECT_DIR" "$1"
}

# Legacy checksum format (pre-2026-09-10 state files). Accepted only for the
# images whose build inputs ARE just Dockerfile+sh+py at the top level, so an
# existing install is not forced through a 1.5 h llamacpp compile on upgrade.
get_legacy_component_checksum() {
    local dir="$PROJECT_DIR/$1"
    [ -d "$dir" ] || { echo "missing"; return; }
    find "$dir" -maxdepth 1 -type f \( -name 'Dockerfile' -o -name '*.sh' -o -name '*.py' \) -print0 2>/dev/null \
        | sort -z | xargs -0 md5sum 2>/dev/null | md5sum | awk '{print $1}'
}

# Check if build state is valid
is_build_complete() {
    local component=$1
    local state_file="$BUILD_STATE_DIR/${component}.state"

    if [ ! -f "$state_file" ]; then
        return 1
    fi

    local saved_checksum=$(cat "$state_file" 2>/dev/null || echo "")
    local current_checksum=$(get_component_checksum "$component")

    if [ "$saved_checksum" = "$current_checksum" ]; then
        return 0
    fi
    case "$component" in
        llamacpp|sglang|sandbox-runtime)
            if [ "$saved_checksum" = "$(get_legacy_component_checksum "$component")" ]; then
                # Upgrade the record to the full-tree format in place.
                echo "$current_checksum" > "$state_file"
                return 0
            fi
            ;;
    esac
    return 1
}

# Mark build as complete
mark_build_complete() {
    local component=$1
    local checksum=$(get_component_checksum "$component")
    echo "$checksum" > "$BUILD_STATE_DIR/${component}.state"
    # update.sh keeps the same value under .tree
    echo "$checksum" > "$BUILD_STATE_DIR/${component}.tree"
}

# Build a single image with retry logic
# Runs silently to a log file. Use build_with_progress() for spinner + checkpoints.
build_image() {
    local component=$1
    local image_name=$2

    local -a profile_args=()
    if [ "$component" = "llamacpp" ] || [ "$component" = "sglang" ]; then
        profile_args=(--profile build-only)
    fi

    # Build args for corporate proxy/SSL environments. Use an array (not a
    # string + eval) so values containing spaces — notably PIP_TRUSTED_HOST,
    # which is naturally a space-separated host list — survive intact.
    local -a build_args=()
    [ -n "$HTTP_PROXY" ]                   && build_args+=(--build-arg "HTTP_PROXY=$HTTP_PROXY")
    [ -n "$HTTPS_PROXY" ]                  && build_args+=(--build-arg "HTTPS_PROXY=$HTTPS_PROXY")
    [ -n "$NO_PROXY" ]                     && build_args+=(--build-arg "NO_PROXY=$NO_PROXY")
    [ -n "$NODE_TLS_REJECT_UNAUTHORIZED" ] && build_args+=(--build-arg "NODE_TLS_REJECT_UNAUTHORIZED=$NODE_TLS_REJECT_UNAUTHORIZED")
    [ -n "$GIT_SSL_NO_VERIFY" ]            && build_args+=(--build-arg "GIT_SSL_NO_VERIFY=$GIT_SSL_NO_VERIFY")
    [ -n "$PIP_TRUSTED_HOST" ]             && build_args+=(--build-arg "PIP_TRUSTED_HOST=$PIP_TRUSTED_HOST")
    [ -n "$PIP_CERT" ]                     && build_args+=(--build-arg "PIP_CERT=$PIP_CERT")

    # A release installed by scripts/engine-upgrade.sh (newer than the
    # Dockerfile pin) stays the version a rebuild produces.
    if [ "$component" = "llamacpp" ] && [ -x "$SCRIPT_DIR/engine-upgrade.sh" ]; then
        local eref; eref=$("$SCRIPT_DIR/engine-upgrade.sh" effective-ref llamacpp 2>/dev/null)
        [ -n "$eref" ] && build_args+=(--build-arg "LLAMACPP_REF=$eref")
    fi
    if [ "$component" = "sglang" ] && [ -x "$SCRIPT_DIR/engine-upgrade.sh" ]; then
        local sref; sref=$("$SCRIPT_DIR/engine-upgrade.sh" effective-ref sglang 2>/dev/null)
        [ -n "$sref" ] && build_args+=(--build-arg "SGLANG_VERSION=$sref")
    fi

    # Once a month a webapp build installs the current Google Chrome.
    [ "$component" = "webapp" ] && build_args+=(--build-arg "CHROME_REFRESH=$(date +%Y-%m)")

    local -a no_cache_args=()
    [ "$NO_CACHE" = true ] && no_cache_args=(--no-cache)

    local attempt=1
    local max_attempts=$((RETRY_COUNT + 1))
    while [ $attempt -le $max_attempts ]; do
        if [ $attempt -gt 1 ]; then
            log_warning "${component}: retry ${attempt}/${max_attempts}"
            sleep 2
        fi

        local start_time=$(date +%s)

        if docker compose "${profile_args[@]}" build "${build_args[@]}" "${no_cache_args[@]}" "$component" \
                > "$BUILD_STATE_DIR/${component}.log" 2>&1; then
            local duration=$(( $(date +%s) - start_time ))
            mark_build_complete "$component"
            echo "$duration" > "$BUILD_STATE_DIR/${component}.duration"
            return 0
        fi

        attempt=$((attempt + 1))
    done

    log_error "${component} build failed after ${max_attempts} attempts"
    echo ""
    echo -e "  ${DIM}Last 15 lines of build log:${NC}"
    tail -15 "$BUILD_STATE_DIR/${component}.log" 2>/dev/null | sed 's/^/    /'
    echo ""
    return 1
}

# Spinner with periodic checkpoint monitoring.
# Watches one or more log files and prints key milestones below the spinner.
# Usage: start_build_spinner "label" logfile1 [logfile2 ...]
#   Stores PID in BUILD_SPINNER_PID. Call stop_build_spinner to end.
BUILD_SPINNER_PID=""

# Maps raw grep matches to friendly checkpoint descriptions
friendly_checkpoint() {
    local raw="$1"
    case "$(echo "$raw" | tr '[:upper:]' '[:lower:]')" in
        *"downloading cuda"*)  echo "Downloading CUDA toolkit" ;;
        *"installing cuda"*)   echo "Installing CUDA toolkit" ;;
        *"compiling llama"*)   echo "Compiling llama.cpp (CUDA)" ;;
        *"cmake"*)             echo "Running CMake" ;;
        *"make -j"*)           echo "Compiling native code" ;;
        *"pip install"*)       echo "Installing Python packages" ;;
        *"potion-retrieval"*)  echo "Caching Knowledge Base embedding model" ;;
        *"installing sglang"*)   echo "Installing sglang" ;;
        *"npm ci"*)            echo "Installing npm packages" ;;
        *"npm install"*)       echo "Installing npm packages" ;;
        *"npm run build"*)     echo "Building frontend bundle" ;;
        *"webpack"*)           echo "Bundling with webpack" ;;
        *"apt-get update"*)    echo "Updating package lists" ;;
        *"apt-get install"*)   echo "Installing system packages" ;;
        *"exporting layers"*)  echo "Exporting image layers" ;;
        *"exporting manifest"*) echo "Finalizing image" ;;
        *)                     echo "$raw" ;;
    esac
}

CHECKPOINT_PATTERNS='downloading cuda|installing cuda|compiling llama|cmake|make -j|pip install|potion-retrieval|installing sglang|npm install|npm run build|npm ci|webpack|apt-get install|apt-get update|exporting layers|exporting manifest'

start_build_spinner() {
    local label="$1"
    shift
    local log_files=("$@")
    local frames=('⠋' '⠙' '⠹' '⠸' '⠼' '⠴' '⠦' '⠧' '⠇' '⠏')

    (
        local i=0
        local last_display=""
        local tick=0
        local display="$label"
        local seen_checkpoints=""
        while true; do
            printf "\r\033[K  \033[0;36m${frames[$i]}\033[0m  %s" "$display"
            i=$(( (i + 1) % ${#frames[@]} ))
            tick=$((tick + 1))

            # Check logs every ~20 ticks (~3s)
            if [ $((tick % 20)) -eq 0 ]; then
                for lf in "${log_files[@]}"; do
                    if [ -f "$lf" ]; then
                        local latest
                        latest=$(grep -oiE "$CHECKPOINT_PATTERNS" "$lf" 2>/dev/null | tail -1)
                        if [ -n "$latest" ]; then
                            local new_display
                            new_display=$(friendly_checkpoint "$latest")
                            # Skip if this checkpoint was already shown or is currently active
                            if echo "$seen_checkpoints" | grep -qxF "$new_display"; then
                                continue
                            fi
                            # Print the previous checkpoint as completed above the spinner
                            if [ -n "$last_display" ] && [ "$last_display" != "$label" ]; then
                                printf "\r\033[K  \033[0;32m✓\033[0m  \033[2m%s\033[0m\n" "$last_display"
                                seen_checkpoints="${seen_checkpoints}${last_display}"$'\n'
                            fi
                            last_display="$new_display"
                            display="$new_display"
                            seen_checkpoints="${seen_checkpoints}${new_display}"$'\n'
                        fi
                    fi
                done
            fi

            sleep 0.15
        done
    ) &
    BUILD_SPINNER_PID=$!
    disown $BUILD_SPINNER_PID 2>/dev/null
}

stop_build_spinner() {
    if [ -n "$BUILD_SPINNER_PID" ] && kill -0 "$BUILD_SPINNER_PID" 2>/dev/null; then
        kill "$BUILD_SPINNER_PID" 2>/dev/null
        wait "$BUILD_SPINNER_PID" 2>/dev/null || true
    fi
    BUILD_SPINNER_PID=""
    printf "\r\033[K"
}

# Verify image exists
verify_image() {
    local image_name=$1
    if [[ -z $(docker images -q "$image_name" 2>/dev/null) ]]; then
        log_error "Image $image_name not found after build"
        return 1
    fi
    return 0
}

# Install gVisor (runsc) + register it as a Docker runtime. Idempotent: returns
# success without doing anything if runsc is already registered. Writes all
# output to /tmp/install-gvisor.log so the caller can tail it on failure.
# Returns 0 on success, non-zero on failure.
install_gvisor() {
    {
        echo "[install_gvisor] starting at $(date)"

        local arch gvisor_url tmp
        arch=$(uname -m)
        case "$arch" in
            x86_64)  gvisor_url="https://storage.googleapis.com/gvisor/releases/release/latest/x86_64" ;;
            aarch64) gvisor_url="https://storage.googleapis.com/gvisor/releases/release/latest/aarch64" ;;
            *)       echo "Unsupported architecture: $arch (gVisor supports x86_64 and aarch64)"; return 1 ;;
        esac

        tmp=$(mktemp -d)
        trap "rm -rf '$tmp'" RETURN

        # Step 1: Download runsc + containerd-shim if not already installed.
        if ! command -v runsc >/dev/null 2>&1; then
            echo "Downloading runsc + containerd-shim-runsc-v1 for $arch"
            local fetcher
            if command -v curl >/dev/null 2>&1; then
                fetcher="curl -fsSL -o"
            elif command -v wget >/dev/null 2>&1; then
                fetcher="wget -q -O"
            else
                echo "Neither curl nor wget is installed."
                return 1
            fi
            (
                cd "$tmp" || exit 1
                $fetcher runsc "$gvisor_url/runsc" || exit 1
                $fetcher runsc.sha512 "$gvisor_url/runsc.sha512" || exit 1
                $fetcher containerd-shim-runsc-v1 "$gvisor_url/containerd-shim-runsc-v1" || exit 1
                $fetcher containerd-shim-runsc-v1.sha512 "$gvisor_url/containerd-shim-runsc-v1.sha512" || exit 1
                sha512sum -c runsc.sha512 >/dev/null || exit 1
                sha512sum -c containerd-shim-runsc-v1.sha512 >/dev/null || exit 1
            ) || { echo "Download or checksum verification failed."; return 1; }
            install -m 0755 -o root -g root "$tmp/runsc" /usr/local/bin/runsc || return 1
            install -m 0755 -o root -g root "$tmp/containerd-shim-runsc-v1" /usr/local/bin/containerd-shim-runsc-v1 || return 1
            echo "Installed runsc $(runsc --version 2>&1 | head -1)"
        fi

        # Step 2: Register runsc in /etc/docker/daemon.json (merge semantics —
        # preserve other keys). python3 is used because we can't assume jq.
        local need_reload=0
        if docker info 2>/dev/null | grep -qw runsc; then
            echo "Docker already knows the runsc runtime."
        else
            echo "Registering runsc as a Docker runtime"
            mkdir -p /etc/docker
            local daemon_json=/etc/docker/daemon.json
            if [ -f "$daemon_json" ]; then
                cp -a "$daemon_json" "${daemon_json}.lmstudio.bak"
                echo "Backup of daemon.json saved to ${daemon_json}.lmstudio.bak"
            fi
            python3 - "$daemon_json" <<'PY' || return 1
import json, sys
path = sys.argv[1]
try:
    with open(path) as f:
        cfg = json.load(f)
except FileNotFoundError:
    cfg = {}
except json.JSONDecodeError as e:
    print(f"daemon.json is not valid JSON: {e}", file=sys.stderr)
    sys.exit(2)
runtimes = cfg.setdefault('runtimes', {})
runtimes['runsc'] = {'path': '/usr/local/bin/runsc'}
with open(path, 'w') as f:
    json.dump(cfg, f, indent=2)
    f.write('\n')
PY
            need_reload=1
            echo "daemon.json updated"
        fi

        # Step 3: Reload (preferred) or restart docker so it picks up the new runtime.
        if [ "$need_reload" -eq 1 ]; then
            echo "Reloading docker daemon (systemctl reload docker)"
            if systemctl reload docker 2>/dev/null; then
                echo "dockerd reloaded"
            else
                echo "reload not supported; restarting docker (running containers will be paused)"
                systemctl restart docker || return 1
                echo "dockerd restarted"
            fi
            sleep 2
        fi

        # Step 4: Smoke test — confirm a container can launch with --runtime=runsc.
        echo "Smoke test: docker run --runtime=runsc alpine echo ok"
        docker pull alpine:3 >/dev/null 2>&1 || true
        local output
        if output=$(docker run --rm --runtime=runsc alpine:3 echo ok 2>&1); then
            local last_line
            last_line=$(echo "$output" | tail -1)
            if [ "$last_line" = "ok" ]; then
                echo "gVisor sandbox runs containers successfully."
                return 0
            else
                echo "Container ran but returned unexpected output: $output"
                return 1
            fi
        else
            echo "Smoke test failed:"
            echo "$output"
            echo "Check kernel support:"
            echo "  cat /proc/sys/kernel/unprivileged_userns_clone  (should be 1)"
            echo "  docker info | grep -A2 Runtimes"
            return 1
        fi
    } > /tmp/install-gvisor.log 2>&1
}

# ============================================================================
# PHASE 1: PREREQUISITES
# ============================================================================

section "Prerequisites"

# SSL certificates. The SAN list covers localhost AND this host's real
# addresses (see scripts/lib/netaccess.sh) so the UI also loads over the LAN
# IP instead of failing with ERR_CERT_COMMON_NAME_INVALID.
if [ ! -f "$PROJECT_DIR/certs/server.key" ] || [ ! -f "$PROJECT_DIR/certs/server.crt" ]; then
    start_spinner "Generating SSL certificates"
    if [ -f "$PROJECT_DIR/certs/generate-certs.sh" ]; then
        chmod +x "$PROJECT_DIR/certs/generate-certs.sh"
        "$PROJECT_DIR/certs/generate-certs.sh" >/dev/null 2>&1 || ms_generate_certs "$PROJECT_DIR/certs"
    else
        ms_generate_certs "$PROJECT_DIR/certs"
    fi
    stop_spinner
    log_success "SSL certificates generated"
elif ! ms_cert_is_current "$PROJECT_DIR/certs/server.crt"; then
    log_warning "SSL certificate doesn't cover this host's IP — ./start.sh will refresh it"
else
    log_success "SSL certificates found"
fi

# .env file — Docker Compose warns on every invocation when a referenced
# variable isn't defined ("HUGGING_FACE_HUB_TOKEN is not set"). Seed an
# empty default if the user hasn't supplied one. Existing values are
# preserved untouched.
_env_file="$PROJECT_DIR/.env"
if [ ! -f "$_env_file" ]; then
    touch "$_env_file"
fi
if ! grep -q '^HUGGING_FACE_HUB_TOKEN=' "$_env_file" 2>/dev/null; then
    echo "HUGGING_FACE_HUB_TOKEN=" >> "$_env_file"
    log_success ".env seeded with empty HUGGING_FACE_HUB_TOKEN (silences Compose warning)"
fi

# gVisor / sandbox runtime — required for the tool-execution sandbox the
# webapp uses to run skills and tool calls. Idempotent: no-ops when runsc is
# already registered as a Docker runtime. Honors SKIP_SANDBOX_SETUP=1 for
# environments that can't / don't want gVisor.
_is_wsl=false
if grep -qiE 'microsoft|wsl' /proc/version 2>/dev/null \
   || grep -qiE 'microsoft|wsl' /proc/sys/kernel/osrelease 2>/dev/null; then
    _is_wsl=true
fi

# gVisor install requires a real systemd-managed Docker daemon — meaning
# systemd is PID 1 *and* docker.service exists as a unit. Both fail under
# Docker Desktop on WSL (the daemon lives in a separate hidden distro and
# isn't a systemctl unit). Detect the actual capability instead of guessing
# from "are we on WSL", so native-Docker WSL setups install gVisor normally.
_has_systemd_docker=false
if [ -d /run/systemd/system ] \
   && command -v systemctl >/dev/null 2>&1 \
   && systemctl list-unit-files docker.service >/dev/null 2>&1; then
    _has_systemd_docker=true
fi

if [ "${SKIP_SANDBOX_SETUP:-0}" = "1" ]; then
    log_warning "SKIP_SANDBOX_SETUP=1 set — skipping gVisor install (tools will run with the default runtime)"
elif [ "$_has_systemd_docker" = false ]; then
    log_warning "No systemd-managed docker.service — skipping gVisor install"
    if [ "$_is_wsl" = true ]; then
        log_info "On WSL: run ./wsl-setup.sh first to install native Docker (replaces Docker Desktop integration)"
    else
        log_info "gVisor needs systemd + a real docker.service. Set SKIP_SANDBOX_SETUP=1 to silence on hosts that lack both."
    fi
else
    if docker info 2>/dev/null | grep -qw runsc; then
        log_success "gVisor (runsc) runtime already registered"
    else
        log_step "Installing gVisor sandbox runtime (runsc)"
        if install_gvisor; then
            log_success "gVisor installed — tool exec containers will use --runtime=runsc"
        else
            log_warning "gVisor install failed — tool exec will fall back to the default runtime"
            echo ""
            echo -e "  ${DIM}── gVisor install output (tail) ────────────────────────${NC}"
            # Prefer the last error/fatal lines if present; otherwise show the tail
            err_lines=$(grep -iE '(error|fail|fatal|cannot|denied|not found|unable)' /tmp/install-gvisor.log 2>/dev/null | tail -8)
            if [ -n "$err_lines" ]; then
                echo "$err_lines" | sed 's/^/    /'
                echo -e "  ${DIM}── (last 5 log lines) ──${NC}"
                tail -5 /tmp/install-gvisor.log 2>/dev/null | sed 's/^/    /'
            else
                tail -15 /tmp/install-gvisor.log 2>/dev/null | sed 's/^/    /'
            fi
            echo -e "  ${DIM}─────────────────────────────────────────────────────────${NC}"
            echo ""
            log_info "Continuing without sandbox — set SKIP_SANDBOX_SETUP=1 to silence this step"
        fi
    fi
fi

# ============================================================================
# PHASE 2: SSL INSPECTION DETECTION
# ============================================================================

SSL_INSPECTION_DETECTED=false
ENV_FILE="$PROJECT_DIR/.env"

# Helper function to run a command with timeout (works across different environments)
run_with_timeout() {
    local timeout_secs=$1
    shift
    if command -v timeout &> /dev/null; then
        timeout "$timeout_secs" "$@" 2>&1
    else
        "$@" 2>&1
    fi
}

detect_ssl_inspection() {
    section "Network & SSL"

    local failures=0
    local inspection_indicators=0
    local service_failures=0

    # Quick connectivity check
    start_spinner "Checking network connectivity"
    local quick_check
    quick_check=$(curl -sS --connect-timeout 3 --max-time 5 -o /dev/null -w "%{http_code}" "https://google.com" 2>&1) || true
    stop_spinner

    if [ "$quick_check" != "200" ] && [ "$quick_check" != "301" ] && [ "$quick_check" != "302" ]; then
        log_warning "Network issues detected — skipping SSL checks"
        return 0
    fi
    log_success "Network connectivity OK"

    # Test certificate validation
    local test_urls=("https://curl.se" "https://pypi.org")
    for url in "${test_urls[@]}"; do
        local result exit_code
        result=$(curl -sS --connect-timeout 3 --max-time 5 "$url" -o /dev/null -w "%{ssl_verify_result}" 2>&1) || true
        exit_code=$?

        if [ $exit_code -ne 0 ]; then
            failures=$((failures + 1))
            if echo "$result" | grep -qiE "(certificate|ssl|tls|verify|self.signed|unable to get local issuer)"; then
                inspection_indicators=$((inspection_indicators + 1))
                log_warning "SSL issue with $url"
            fi
        fi
    done

    # Check for corporate proxy certificate
    local cert_check
    cert_check=$(curl -sS --connect-timeout 3 -v https://google.com 2>&1 | grep -i "issuer:" | head -1) || true
    if echo "$cert_check" | grep -qiE "(zscaler|bluecoat|fortigate|paloalto|mcafee|symantec.*proxy|websense|barracuda|cisco.*umbrella|checkpoint)"; then
        inspection_indicators=$((inspection_indicators + 1))
        log_warning "Corporate proxy certificate: $(echo "$cert_check" | sed 's/.*issuer: //')"
    fi

    # Service-specific tests
    start_spinner "Testing HuggingFace API"
    local hf_result hf_exit
    hf_result=$(curl -sS --connect-timeout 5 --max-time 10 "https://huggingface.co/api/models?limit=1" 2>&1) || true
    hf_exit=$?
    stop_spinner

    if [ $hf_exit -ne 0 ]; then
        service_failures=$((service_failures + 1))
        log_warning "HuggingFace API unreachable"
        if echo "$hf_result" | grep -qiE "(certificate|ssl|tls|verify)"; then
            inspection_indicators=$((inspection_indicators + 1))
        fi
    elif echo "$hf_result" | grep -q '"id"'; then
        log_success "HuggingFace API OK"
    else
        service_failures=$((service_failures + 1))
        log_warning "HuggingFace API returned invalid response"
    fi

    # Python SSL test
    if command -v python3 &> /dev/null; then
        local py_result
        py_result=$(python3 -c "
import sys
try:
    import urllib.request
    urllib.request.urlopen('https://pypi.org', timeout=5)
    print('OK')
except Exception as e:
    if 'certificate' in str(e).lower() or 'ssl' in str(e).lower():
        print('SSL_ERROR')
    else:
        print('FAILED: ' + str(e)[:50])
" 2>&1) || true
        if echo "$py_result" | grep -q "SSL_ERROR"; then
            service_failures=$((service_failures + 1))
            inspection_indicators=$((inspection_indicators + 1))
            log_warning "Python SSL verification failed"
        elif echo "$py_result" | grep -q "OK"; then
            log_success "Python SSL OK"
        fi
    fi

    # Decision
    if [ $inspection_indicators -ge 1 ] || [ $failures -ge 2 ] || [ $service_failures -ge 2 ]; then
        SSL_INSPECTION_DETECTED=true
        echo ""
        log_warning "SSL inspection / corporate proxy detected"
        log_step "Configuring automatic SSL bypass"

        # Update .env file
        if [ -f "$ENV_FILE" ]; then
            grep -v "^NODE_TLS_REJECT_UNAUTHORIZED=" "$ENV_FILE" > "$ENV_FILE.tmp" 2>/dev/null || true
            mv "$ENV_FILE.tmp" "$ENV_FILE"
        fi
        echo "# Auto-added by build.sh - SSL inspection detected" >> "$ENV_FILE"
        echo "NODE_TLS_REJECT_UNAUTHORIZED=0" >> "$ENV_FILE"

        export NODE_TLS_REJECT_UNAUTHORIZED=0
        export GIT_SSL_NO_VERIFY=true
        export PIP_TRUSTED_HOST="pypi.org pypi.python.org files.pythonhosted.org"

        # Disable BuildKit — it has its own HTTP client that ignores system CA certs,
        # causing TLS failures even when docker pull works fine through the proxy.
        export DOCKER_BUILDKIT=0
        log_step "BuildKit disabled (legacy builder respects system CA bundle)"

        log_success "SSL bypass configured"
    else
        log_success "No SSL inspection detected"
    fi
}

if [ "$SKIP_SSL_CHECK" = false ]; then
    detect_ssl_inspection
else
    log_info "SSL check skipped (--skip-ssl-check)"
fi

# ============================================================================
# PHASE 3: ANALYZE BUILD REQUIREMENTS
# ============================================================================

section "Build Plan"

BUILD_LLAMACPP=false
BUILD_SGLANG=false
BUILD_WEBAPP=false
BUILD_CHAT=false
BUILD_SANDBOX=false

# Track reasons for the summary
declare -A BUILD_REASON

analyze_component() {
    local component=$1
    local image=$2

    if { [ "$component" = llamacpp ] || [ "$component" = sglang ]; } && ms_engine_off "$component"; then
        eval "BUILD_$(echo $component | tr '[:lower:]' '[:upper:]')=false"
        BUILD_REASON[$component]="turned off in My Models — skipped"
        return
    fi

    if [ "$NO_CACHE" = true ] || [ "$RESUME" = false ]; then
        eval "BUILD_$(echo $component | tr '[:lower:]' '[:upper:]')=true"
        BUILD_REASON[$component]="rebuild requested"
        return
    fi

    if [[ -z $(docker images -q "$image" 2>/dev/null) ]]; then
        eval "BUILD_$(echo $component | tr '[:lower:]' '[:upper:]')=true"
        BUILD_REASON[$component]="image not found"
        return
    fi

    if ! is_build_complete "$component"; then
        eval "BUILD_$(echo $component | tr '[:lower:]' '[:upper:]')=true"
        BUILD_REASON[$component]="build inputs changed"
        return
    fi

    BUILD_REASON[$component]="up to date"
}

analyze_component "llamacpp" "modelserver-llamacpp:latest"
analyze_component "sglang" "modelserver-sglang:latest"
analyze_component "webapp" "modelserver-webapp:latest"
analyze_component "chat" "modelserver-chat:latest"

# sandbox-runtime — analyzed inline because the dash makes the
# BUILD_<UPPER> eval pattern produce an invalid variable name.
if [ "$NO_CACHE" = true ] || [ "$RESUME" = false ]; then
    BUILD_SANDBOX=true
    BUILD_REASON[sandbox-runtime]="rebuild requested"
elif [[ -z $(docker images -q "modelserver-sandbox-python:latest" 2>/dev/null) ]]; then
    BUILD_SANDBOX=true
    BUILD_REASON[sandbox-runtime]="image not found"
elif ! is_build_complete "sandbox-runtime"; then
    BUILD_SANDBOX=true
    BUILD_REASON[sandbox-runtime]="build inputs changed"
else
    BUILD_REASON[sandbox-runtime]="up to date"
fi

# Display build plan
for comp in llamacpp sglang webapp chat; do
    reason="${BUILD_REASON[$comp]}"
    needs_build=false
    eval "needs_build=\$BUILD_$(echo $comp | tr '[:lower:]' '[:upper:]')"

    if [ "$needs_build" = true ]; then
        log_step "${comp}  ${DIM}${reason}${NC}"
    else
        log_success "${comp}  ${DIM}${reason}${NC}"
    fi
done

if [ "$BUILD_SANDBOX" = true ]; then
    log_step "sandbox-runtime  ${DIM}${BUILD_REASON[sandbox-runtime]}${NC}"
else
    log_success "sandbox-runtime  ${DIM}${BUILD_REASON[sandbox-runtime]}${NC}"
fi

# Check if anything needs building
if [ "$BUILD_LLAMACPP" = false ] && [ "$BUILD_SGLANG" = false ] && [ "$BUILD_WEBAPP" = false ] && [ "$BUILD_CHAT" = false ] && [ "$BUILD_SANDBOX" = false ]; then
    echo ""
    log_success "All images up to date — nothing left to build"
    echo ""
    echo -e "  ${DIM}Use --no-cache to force rebuild, or --no-resume to start fresh${NC}"
    echo ""
    echo -e "  Next: ${BOLD}./start.sh${NC}"
    echo ""
    exit 0
fi

# ============================================================================
# PHASE 4: BUILD IMAGES
# ============================================================================

TOTAL_START_TIME=$(date +%s)

# Build backend images
if [ "$BUILD_LLAMACPP" = true ] || [ "$BUILD_SGLANG" = true ]; then
    section "Backend Images"

    if [ "$PARALLEL" = true ] && [ "$BUILD_LLAMACPP" = true ] && [ "$BUILD_SGLANG" = true ]; then
        log_info "Building llamacpp + sglang in parallel"
        echo ""

        # Clear any stale logs so the checkpoint monitor starts fresh
        > "$BUILD_STATE_DIR/llamacpp.log" 2>/dev/null || true
        > "$BUILD_STATE_DIR/sglang.log" 2>/dev/null || true

        # Build both in background
        (
            build_image "llamacpp" "modelserver-llamacpp:latest"
            echo $? > "$BUILD_STATE_DIR/llamacpp.exit"
        ) &
        PID_LLAMACPP=$!

        (
            build_image "sglang" "modelserver-sglang:latest"
            echo $? > "$BUILD_STATE_DIR/sglang.exit"
        ) &
        PID_SGLANG=$!

        # Spinner monitoring both log files for checkpoints
        start_build_spinner "Building backend images (~20–30 min)" \
            "$BUILD_STATE_DIR/llamacpp.log" "$BUILD_STATE_DIR/sglang.log"
        wait $PID_LLAMACPP 2>/dev/null || true
        wait $PID_SGLANG 2>/dev/null || true
        stop_build_spinner

        echo ""

        # Check exit codes and report
        LLAMACPP_EXIT=$(cat "$BUILD_STATE_DIR/llamacpp.exit" 2>/dev/null || echo "1")
        SGLANG_EXIT=$(cat "$BUILD_STATE_DIR/sglang.exit" 2>/dev/null || echo "1")

        if [ "$LLAMACPP_EXIT" = "0" ]; then
            local_dur=$(cat "$BUILD_STATE_DIR/llamacpp.duration" 2>/dev/null || echo "?")
            log_success "llamacpp  ${DIM}$(fmt_duration $local_dur)${NC}"
        else
            log_error "llamacpp build failed"
            echo ""
            echo -e "  ${DIM}Build log: $BUILD_STATE_DIR/llamacpp.log${NC}"
            tail -10 "$BUILD_STATE_DIR/llamacpp.log" 2>/dev/null | sed 's/^/    /'
            exit 1
        fi

        if [ "$SGLANG_EXIT" = "0" ]; then
            local_dur=$(cat "$BUILD_STATE_DIR/sglang.duration" 2>/dev/null || echo "?")
            log_success "sglang  ${DIM}$(fmt_duration $local_dur)${NC}"
        else
            log_error "sglang build failed"
            echo ""
            echo -e "  ${DIM}Build log: $BUILD_STATE_DIR/sglang.log${NC}"
            tail -10 "$BUILD_STATE_DIR/sglang.log" 2>/dev/null | sed 's/^/    /'
            exit 1
        fi

        verify_image "modelserver-llamacpp:latest" || exit 1
        verify_image "modelserver-sglang:latest" || exit 1

    else
        # Sequential builds
        if [ "$BUILD_LLAMACPP" = true ]; then
            > "$BUILD_STATE_DIR/llamacpp.log" 2>/dev/null || true
            start_build_spinner "Building llamacpp (~20–30 min)" "$BUILD_STATE_DIR/llamacpp.log"
            if build_image "llamacpp" "modelserver-llamacpp:latest"; then
                stop_build_spinner
                local_dur=$(cat "$BUILD_STATE_DIR/llamacpp.duration" 2>/dev/null || echo "?")
                log_success "llamacpp  ${DIM}$(fmt_duration $local_dur)${NC}"
            else
                stop_build_spinner
                exit 1
            fi
            verify_image "modelserver-llamacpp:latest" || exit 1
        fi

        if [ "$BUILD_SGLANG" = true ]; then
            > "$BUILD_STATE_DIR/sglang.log" 2>/dev/null || true
            start_build_spinner "Building sglang (~10–15 min)" "$BUILD_STATE_DIR/sglang.log"
            if build_image "sglang" "modelserver-sglang:latest"; then
                stop_build_spinner
                local_dur=$(cat "$BUILD_STATE_DIR/sglang.duration" 2>/dev/null || echo "?")
                log_success "sglang  ${DIM}$(fmt_duration $local_dur)${NC}"
            else
                stop_build_spinner
                exit 1
            fi
            verify_image "modelserver-sglang:latest" || exit 1
        fi
    fi
fi

# Build webapp
if [ "$BUILD_WEBAPP" = true ]; then
    section "Webapp Image"

    > "$BUILD_STATE_DIR/webapp.log" 2>/dev/null || true
    start_build_spinner "Building webapp (~3–6 min)" "$BUILD_STATE_DIR/webapp.log"
    if build_image "webapp" "modelserver-webapp:latest"; then
        stop_build_spinner
        local_dur=$(cat "$BUILD_STATE_DIR/webapp.duration" 2>/dev/null || echo "?")
        log_success "webapp  ${DIM}$(fmt_duration $local_dur)${NC}"
    else
        stop_build_spinner
        exit 1
    fi
    verify_image "modelserver-webapp:latest" || exit 1
fi

# Build chat (the :3002 UI). Its image was previously only ever built by the
# first `docker compose up`, so UI changes never reached :3002 on an existing
# install no matter how often build.sh ran.
if [ "$BUILD_CHAT" = true ]; then
    section "Chat Image"

    > "$BUILD_STATE_DIR/chat.log" 2>/dev/null || true
    start_build_spinner "Building chat (~1–3 min)" "$BUILD_STATE_DIR/chat.log"
    if build_image "chat" "modelserver-chat:latest"; then
        stop_build_spinner
        local_dur=$(cat "$BUILD_STATE_DIR/chat.duration" 2>/dev/null || echo "?")
        log_success "chat  ${DIM}$(fmt_duration $local_dur)${NC}"
    else
        stop_build_spinner
        exit 1
    fi
    verify_image "modelserver-chat:latest" || exit 1
fi

# Build sandbox-runtime. Not a docker-compose service, so this uses `docker
# build` directly. Image is referenced by webapp/services/sandboxRunner.js
# (SANDBOX_IMAGE='modelserver-sandbox-python:latest'); without it run_python,
# http_request and every other sandbox-executed skill fail with
# "No such image: modelserver-sandbox-python:latest".
if [ "$BUILD_SANDBOX" = true ]; then
    section "Sandbox Runtime Image"

    > "$BUILD_STATE_DIR/sandbox-runtime.log" 2>/dev/null || true

    # Mirror build_image's proxy/SSL build-args
    sandbox_build_args=()
    [ -n "$HTTP_PROXY" ]                   && sandbox_build_args+=(--build-arg "HTTP_PROXY=$HTTP_PROXY")
    [ -n "$HTTPS_PROXY" ]                  && sandbox_build_args+=(--build-arg "HTTPS_PROXY=$HTTPS_PROXY")
    [ -n "$NO_PROXY" ]                     && sandbox_build_args+=(--build-arg "NO_PROXY=$NO_PROXY")
    [ -n "$PIP_TRUSTED_HOST" ]             && sandbox_build_args+=(--build-arg "PIP_TRUSTED_HOST=$PIP_TRUSTED_HOST")
    [ -n "$PIP_CERT" ]                     && sandbox_build_args+=(--build-arg "PIP_CERT=$PIP_CERT")

    sandbox_no_cache=()
    [ "$NO_CACHE" = true ] && sandbox_no_cache=(--no-cache)

    start_build_spinner "Building sandbox-runtime (~3–8 min)" "$BUILD_STATE_DIR/sandbox-runtime.log"
    sandbox_start=$(date +%s)
    if docker build "${sandbox_no_cache[@]}" "${sandbox_build_args[@]}" \
            -t modelserver-sandbox-python:latest \
            "$PROJECT_DIR/sandbox-runtime" \
            > "$BUILD_STATE_DIR/sandbox-runtime.log" 2>&1; then
        stop_build_spinner
        sandbox_dur=$(( $(date +%s) - sandbox_start ))
        echo "$sandbox_dur" > "$BUILD_STATE_DIR/sandbox-runtime.duration"
        mark_build_complete "sandbox-runtime"
        log_success "sandbox-runtime  ${DIM}$(fmt_duration $sandbox_dur)${NC}"
    else
        stop_build_spinner
        log_error "sandbox-runtime build failed"
        echo ""
        echo -e "  ${DIM}Build log: $BUILD_STATE_DIR/sandbox-runtime.log${NC}"
        tail -15 "$BUILD_STATE_DIR/sandbox-runtime.log" 2>/dev/null | sed 's/^/    /'
        exit 1
    fi
    verify_image "modelserver-sandbox-python:latest" || exit 1
fi

# ============================================================================
# PHASE 5: CLEANUP & SUMMARY
# ============================================================================

if [ "$CLEANUP" = true ]; then
    start_spinner "Cleaning up build cache"
    docker builder prune -af > /dev/null 2>&1 || true
    stop_spinner
    log_success "Build cache cleaned"
fi

# Optional engines (Strata, vLLM) are extra downloads, so they are opt-in.
if [ -n "${OPTIONAL_ENGINES:-}" ]; then
    for engine in ${OPTIONAL_ENGINES//,/ }; do
        if "$SCRIPT_DIR/engines.sh" install "$engine"; then
            log_success "Optional engine installed: $engine"
        else
            log_warning "Optional engine failed: $engine (retry with sudo ./engines.sh install $engine)"
        fi
    done
else
    echo -e "  ${DIM}Optional engines: sudo ./engines.sh install strata|vllm${NC}"
fi

# Calculate total build time
TOTAL_DURATION=$(( $(date +%s) - TOTAL_START_TIME ))

section "Summary"

# Build results table
for comp in llamacpp sglang webapp chat; do
    needs_build=false
    eval "needs_build=\$BUILD_$(echo $comp | tr '[:lower:]' '[:upper:]')"
    dur_file="$BUILD_STATE_DIR/${comp}.duration"

    if [ "$needs_build" = true ] && [ -f "$dur_file" ]; then
        echo -e "  ${SYM_OK}  ${comp}  ${DIM}built in $(fmt_duration $(cat "$dur_file"))${NC}"
    elif [ "$needs_build" = true ]; then
        echo -e "  ${SYM_OK}  ${comp}  ${DIM}built${NC}"
    else
        echo -e "  ${SYM_SKIP}  ${comp}  ${DIM}skipped${NC}"
    fi
done

sandbox_dur_file="$BUILD_STATE_DIR/sandbox-runtime.duration"
if [ "$BUILD_SANDBOX" = true ] && [ -f "$sandbox_dur_file" ]; then
    echo -e "  ${SYM_OK}  sandbox-runtime  ${DIM}built in $(fmt_duration $(cat "$sandbox_dur_file"))${NC}"
elif [ "$BUILD_SANDBOX" = true ]; then
    echo -e "  ${SYM_OK}  sandbox-runtime  ${DIM}built${NC}"
else
    echo -e "  ${SYM_SKIP}  sandbox-runtime  ${DIM}skipped${NC}"
fi

echo ""
echo -e "  ${DIM}Total time:  $(fmt_duration $TOTAL_DURATION)${NC}"
echo -e "  ${DIM}Build mode:  $([ "$PARALLEL" = true ] && echo "parallel" || echo "sequential")${NC}"
if [ "$SSL_INSPECTION_DETECTED" = true ]; then
    echo -e "  ${DIM}SSL bypass:  enabled${NC}"
fi
echo ""
echo -e "  Next: ${BOLD}./start.sh${NC}"
if ms_is_wsl && [ "$(ms_wsl_networking_mode)" != "mirrored" ]; then
    echo ""
    echo -e "  ${DIM}WSL detected: the UI will be reachable at https://localhost:3001 on this${NC}"
    echo -e "  ${DIM}machine only. To reach it from other devices on your network, run${NC}"
    echo -e "  ${DIM}${BOLD}sudo ./wsl-expose.sh${NC}${DIM} after ./start.sh.${NC}"
fi
echo ""
