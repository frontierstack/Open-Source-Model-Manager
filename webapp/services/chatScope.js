/**
 * Which conversation a tool call belongs to, and what it may therefore see.
 *
 * Background agents run without a conversationId: they carry the conversation's
 * workspace bucket instead ("conv-<id>"). Every lookup that read only
 * ctx.conversationId fell back to account-wide storage for them, so an agent of
 * a NEW chat opened an archive another chat had downloaded and reported its
 * contents as a finding about the new sample. Resolve scope here, never inline.
 */
const CONV_BUCKET_RE = /^conv-(.+)$/;
const safeId = (id) => String(id).replace(/[^A-Za-z0-9_-]/g, '_');

/** The conversation a call works for (its own, or the one its agent serves), or null. */
function conversationOf(ctx) {
    if (!ctx) return null;
    // An explicit bucket wins: it is where the call's files really are.
    const m = ctx.workspaceBucket ? CONV_BUCKET_RE.exec(String(ctx.workspaceBucket)) : null;
    if (m) return m[1];
    return ctx.conversationId ? String(ctx.conversationId) : null;
}

function sameConversation(a, b) { return !!a && !!b && safeId(a) === safeId(b); }

/** `?conv=…` for an artifact URL, so the file is only ever looked up in its own chat. */
function convQuery(ctx) {
    const id = conversationOf(ctx);
    return id ? `?conv=${encodeURIComponent(id)}` : '';
}

/** ensureWorkspace for a tool context — always the caller's own bucket. */
function workspaceFor(ctx) {
    return require('./sandboxRunner').ensureWorkspace(ctx?.userId ?? null, ctx?.conversationId ?? null, ctx?.workspaceBucket ?? null);
}

/** Ids of archives whose upload marker appears in these messages. */
function archiveIdsIn(messages) {
    const out = new Set();
    const scan = (t) => { for (const m of String(t || '').matchAll(/archiveId=([a-f0-9]{32})\b/g)) out.add(m[1]); };
    for (const m of (Array.isArray(messages) ? messages : [])) {
        if (!m) continue;
        if (typeof m.content === 'string') scan(m.content);
        else if (Array.isArray(m.content)) for (const p of m.content) if (p && typeof p.text === 'string') scan(p.text);
    }
    return out;
}

/** Do two file names share a distinctive word ("app-64.7z" / "app-64-setup.zip")? */
function namesRelated(a, b) {
    const GENERIC = new Set(['tar', 'zip', 'rar', 'gz', 'xz', 'bz2', 'zst', 'archive', 'archives', 'file', 'download', 'linux', 'windows', 'x86', 'x64', 'amd64', 'arm64', 'setup', 'installer']);
    const words = (s) => new Set(String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 3 && !GENERIC.has(w)));
    const wb = words(b);
    for (const w of words(a)) if (wb.has(w)) return true;
    return false;
}

module.exports = { conversationOf, sameConversation, convQuery, workspaceFor, archiveIdsIn, namesRelated };
