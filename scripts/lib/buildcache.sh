#!/bin/bash
# Docker build cache clean-up that removes whole chains of old layers.
#
#   ms_prune_build_cache [days]    # default 30; prints what was removed
#   ms_old_cache_ids <seconds>     # reads `docker buildx du --verbose` on stdin,
#                                  # prints the ids to remove, "a|b|c" per line
#
# Why not `docker builder prune --filter until=720h`: once Docker has been
# restarted, that removes only the LAST layer of a chain and marks the layer
# below it as just used. Every run then takes one layer per chain and the rest
# is safe for another 30 days, so old builds pile up (120 GB on one host).
# Here the chains are chosen from the listing BEFORE anything is removed: a
# layer goes when it and every layer built on it are old, not part of an image
# and not in use. `prune` gets exactly those ids.
#
# Docker prints ages in words, rounded down ("4 weeks ago" is 28 to 34 days),
# so with the default of 30 days a layer goes after five weeks without use.

ms_old_cache_ids() {
    # Plain awk (mawk and busybox too): no regex intervals, no gawk functions.
    awk -v min="$1" -v per_line=500 '
    function age(s,    n) {
        sub(/^About /, "", s)
        if (s ~ /^Less than/) return 0
        n = (s ~ /^an? /) ? 1 : s + 0
        if (s ~ /second/) return n
        if (s ~ /minute/) return n * 60
        if (s ~ /hour/)   return n * 3600
        if (s ~ /day/)    return n * 86400
        if (s ~ /week/)   return n * 604800
        if (s ~ /month/)  return n * 2592000
        if (s ~ /year/)   return n * 31536000
        return 0
    }
    function value(    s) { s = $0; sub(/^[^:]*:[ \t]*/, "", s); sub(/[ \t\r]+$/, "", s); return s }
    function parent(list,    a, k, i) {
        k = split(list, a, /[, \t]+/)
        for (i = 1; i <= k; i++) if (a[i] ~ /^[a-z0-9]+$/) up[id, ++ups[id]] = a[i]
    }
    /^ID:[ \t]+[a-z0-9]+\*?[ \t\r]*$/ { id = value(); sub(/\*$/, "", id); order[++count] = id; known[id] = 1; in_parents = in_text = 0; next }
    id == "" { next }
    in_parents && /^[ \t]*-[ \t]/ { s = $0; sub(/^[ \t]*-[ \t]*/, "", s); parent(s); next }
    { in_parents = 0 }
    # A step written over several lines: its text may look like a field.
    /^Description:/ { in_text = 1; next }
    /^Last used:/  { unused[id] = age(value()); next }
    /^Type:/       { type[id] = value(); next }
    in_text { next }
    /^Parents?:/ { in_parents = 1; parent(value()); next }
    # true/false only: the totals at the end of the listing use the same names.
    /^Reclaimable:[ \t]+(true|false)/ { free[id] = (value() == "true"); next }
    /^Shared:[ \t]+(true|false)/      { shared[id] = (value() == "true"); next }
    END {
        # Layers to keep, and with them everything they are built on.
        for (i = 1; i <= count; i++) {
            r = order[i]
            if (!free[r] || shared[r] || unused[r] < min || type[r] == "internal" || type[r] == "frontend")
                if (!(r in keep)) { keep[r] = 1; todo[++last] = r }
        }
        while (last > 0) {
            r = todo[last--]
            for (i = 1; i <= ups[r]; i++) { p = up[r, i]; if (!(p in keep)) { keep[p] = 1; todo[++last] = p } }
        }
        # The rest, last layers first: a layer can only go after those built on it.
        for (i = 1; i <= count; i++) { r = order[i]; if (!(r in keep)) for (j = 1; j <= ups[r]; j++) children[up[r, j]]++ }
        for (i = 1; i <= count; i++) if (!(order[i] in keep) && !children[order[i]]) out[++n] = order[i]
        for (i = 1; i <= n; i++) {
            r = out[i]
            for (j = 1; j <= ups[r]; j++) { p = up[r, j]; if (--children[p] == 0 && (p in known) && !(p in keep)) out[++n] = p }
        }
        for (i = 1; i <= n; i++) printf "%s%s", out[i], ((i % per_line == 0 || i == n) ? "\n" : "|")
    }'
}

ms_prune_build_cache() {
    local days="${1:-30}" min listing ids line layers=0 log="" freed
    min="${MS_CACHE_MIN_AGE:-$(( days * 86400 ))}"      # seconds; for tests
    listing=$(docker buildx du --verbose 2>/dev/null) || listing=""
    # (Not `| grep -q`: under pipefail its early exit makes the pipe fail.)
    if [[ $'\n'"$listing" != *$'\nID:'* ]]; then
        # Empty cache, or no buildx to list it with: Docker's own rule.
        docker builder prune -f --filter "until=$(( days * 24 ))h" 2>/dev/null | tail -1 || true
        return 0
    fi
    ids=$(printf '%s\n' "$listing" | ms_old_cache_ids "$min") || ids=""
    while IFS= read -r line; do
        [ -n "$line" ] || continue
        layers=$(( layers + $(printf '%s' "$line" | tr '|' '\n' | grep -c .) ))
        log+=$(docker buildx prune -f --filter "id=\"^(${line})\$\"" 2>/dev/null | grep '^Total:' || true)$'\n'
    done <<< "$ids"
    freed=$(printf '%s' "$log" | awk '
        { v = $2 + 0; u = $2; sub(/^[0-9.]+/, "", u)
          s += v * (u == "TB" ? 1e12 : u == "GB" ? 1e9 : u == "MB" ? 1e6 : u == "kB" ? 1e3 : 1) }
        END { if (s >= 1e9) printf "%.1f GB", s / 1e9; else printf "%.0f MB", s / 1e6 }')
    if [ "$layers" -eq 0 ]; then echo "nothing that old"; else echo "$layers layers, $freed"; fi
    return 0
}
