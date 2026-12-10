#!/bin/bash
# Engines turned off in the console (My Models > Inference engines).
#
#   ms_engine_off <llamacpp|sglang|strata|vllm>   # exit 0 when the engine is off
#   ms_engines_off_file                            # path of the switch file
#
# An engine that is off gets no automatic changes: update.sh does not rebuild
# or upgrade it, build.sh does not build it, scripts/engines.sh refresh and
# scripts/engine-upgrade.sh upgrade-all skip it. The webapp writes the file
# (models/.modelserver/engine-upgrade/engines.json, {"off": ["vllm", ...]});
# a missing or unreadable file means every engine is on.

ms_engines_models_dir() {
    local root="${1:-}" p
    [ -z "$root" ] && root="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/../.." && pwd)"
    p=$(docker inspect "${WEBAPP_CONTAINER:-modelserver-webapp-1}" --format '{{range .Mounts}}{{if eq .Destination "/models"}}{{.Source}}{{end}}{{end}}' 2>/dev/null)
    if [ -n "$p" ] && [ -d "$p" ]; then echo "$p"; else echo "$root/models"; fi
}

ms_engines_off_file() {
    [ -n "${MS_ENGINES_OFF_FILE:-}" ] && { echo "$MS_ENGINES_OFF_FILE"; return; }
    MS_ENGINES_OFF_FILE="$(ms_engines_models_dir "${1:-}")/.modelserver/engine-upgrade/engines.json"
    echo "$MS_ENGINES_OFF_FILE"
}

ms_engine_off() {
    local f; f="$(ms_engines_off_file)"
    [ -f "$f" ] || return 1
    python3 - "$f" "$1" <<'PY' 2>/dev/null
import json, sys
try:
    off = json.load(open(sys.argv[1])).get("off") or []
except Exception:
    sys.exit(1)
sys.exit(0 if sys.argv[2] in off else 1)
PY
}

ms_engine_label() {
    case "$1" in llamacpp) echo llama.cpp ;; sglang) echo SGLang ;; strata) echo Strata ;; vllm) echo vLLM ;; *) echo "$1" ;; esac
}
