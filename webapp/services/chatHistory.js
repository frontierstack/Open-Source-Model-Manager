/**
 * What to store when a browser saves a chat.
 *
 * A save carries the whole list of messages and replaces the stored one. A
 * browser that has not received the chat's history yet (a phone on a slow
 * connection, a chat opened a moment ago) knows only the message just typed,
 * or still holds the messages of the chat before: replacing would erase the
 * history. Every complete list contains the chat's first message, so a list
 * without it is taken as an addition, and only its newest turn is added.
 */
function listToStore(stored, incoming) {
    const list = Array.isArray(stored) ? stored : [];
    const idOf = (m) => (m && m.id) || null;
    const first = idOf(list[0]);
    if (!first || !incoming.some(idOf) || incoming.some((m) => idOf(m) === first)) return { messages: keepFiles(list, incoming), added: false };

    const known = new Set(list.map(idOf).filter(Boolean));
    let from = incoming.length - 1;
    while (from > 0 && !(incoming[from] && incoming[from].role === 'user')) from -= 1;
    const turn = incoming.slice(from);
    const newer = new Map(turn.filter((m) => known.has(idOf(m))).map((m) => [m.id, m]));
    return {
        messages: [...list.map((m) => newer.get(idOf(m)) || m), ...turn.filter((m) => !known.has(idOf(m)))],
        added: true,
    };
}

/**
 * A page that did not send a message itself knows its attached files by name
 * only: their contents (a picture, a short text) stay as they were stored.
 */
function keepFiles(list, incoming) {
    const data = (a) => a && (a.dataUrl || a.content || a.sheets);
    const full = new Map(list.filter((m) => m && m.id && Array.isArray(m.attachments) && m.attachments.some(data)).map((m) => [m.id, m.attachments]));
    if (!full.size) return incoming;
    return incoming.map((m) => {
        const files = m && full.get(m.id);
        if (!files || !Array.isArray(m.attachments) || m.attachments.length !== files.length) return m;
        return { ...m, attachments: m.attachments.map((a, i) => (data(files[i]) && !data(a) && a && a.filename === files[i].filename ? { ...files[i], ...a } : a)) };
    });
}

module.exports = { listToStore };
