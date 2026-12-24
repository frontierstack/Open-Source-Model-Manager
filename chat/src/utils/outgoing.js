// What a message of the user carries besides its words: the attached files as
// text the model reads, the record stored with the message, and the copies the
// server puts into the chat's workspace.

const bytes = (b) => {
    if (typeof b !== 'number' || !isFinite(b) || b < 0) return null;
    if (b < 1024) return `${b} bytes`;
    if (b < 1024 * 1024) return `${b.toLocaleString()} bytes (${(b / 1024).toFixed(1)} KB)`;
    return `${b.toLocaleString()} bytes (${(b / 1024 / 1024).toFixed(2)} MB)`;
};

// " (8,224,768 bytes (7.84 MB); 1,234,567 chars)": the size on disk and the
// length of the text, named so that the model never takes one for the other.
// The server reads the bytes back out of this header (describeUploadedSize).
const sizes = (file) => {
    const chars = file.charCount != null ? file.charCount : (file.content ? file.content.length : null);
    const parts = [bytes(file.size), chars != null ? `${chars.toLocaleString()} chars` : null].filter(Boolean);
    return parts.length ? ` (${parts.join('; ')})` : '';
};

// Every file is numbered and named, so the model can refer to all of them. No
// instructions here: "use read_file …" made it describe the upload instead of
// answering.
export function withFiles(content, files) {
    const list = (files || []).filter(f => f.type !== 'image').map(f => [f.filename, f])
        .concat((files || []).filter(f => f.type === 'image' && f.content).map(f => [`${f.filename} (OCR)`, f]));
    if (!list.length) return content;
    const blocks = list.map(([name, f], i) => `=== FILE ${i + 1}: ${name}${sizes(f)} ===\n${f.content}\n=== END FILE ${i + 1} ===`);
    return `${blocks.join('\n\n')}\n\n---\n\nUser message: ${content}`;
}

// What stays with the message, enough to open the file again later. PDFs and
// tables are kept in the attachment store (attachmentId); a text is repeated
// here only when it is not, or when it is small; a picture only has its data.
const KEEP_TEXT_UP_TO = 65536;
const stored = (f) => ({
    filename: f.filename,
    type: f.type,
    ...(f.attachmentId ? { attachmentId: f.attachmentId } : {}),
    ...(f.content && (!f.attachmentId || f.content.length <= KEEP_TEXT_UP_TO) ? { content: f.content } : {}),
    ...(f.dataUrl ? { dataUrl: f.dataUrl } : {}),
    ...(Array.isArray(f.sheets) ? { sheets: f.sheets } : {}),
    ...(f.mimeType ? { mimeType: f.mimeType } : {}),
    ...(f.size != null ? { size: f.size } : {}),
    ...(f.charCount != null ? { charCount: f.charCount } : {}),
    ...(f.pageCount != null ? { pageCount: f.pageCount } : {}),
    ...(f.sheetCount != null ? { sheetCount: f.sheetCount } : {}),
    ...(f.estimatedTokens != null ? { estimatedTokens: f.estimatedTokens } : {}),
});

/** The message as it is shown and saved; apiContent is what the model reads, when that is more. */
export const userMessage = (content, files, apiContent = withFiles(content, files)) => ({
    id: crypto.randomUUID(),
    role: 'user',
    content,
    ...(apiContent !== content ? { apiContent } : {}),
    attachments: files?.map(stored),
    timestamp: new Date().toISOString(),
});

/** The files of a message for the server, which writes them to /workspace/uploads/. */
export const filesForServer = (files) => (files || []).map(f => ({
    filename: f.filename,
    type: f.type,
    ...(f.attachmentId ? { attachmentId: f.attachmentId } : {}),
    ...(f.content ? { content: f.content } : {}),
    ...(f.dataUrl ? { dataUrl: f.dataUrl } : {}),
    ...(f.mimeType ? { mimeType: f.mimeType } : {}),
}));

/**
 * What the model gets to see of a chat. Error notes are for the reader: sent
 * back, a model repeated them as its answer. A part of a reply that only ran
 * tools has no text to send.
 */
export const modelReads = (m) => !m.isError && !(m.role === 'assistant' && !String(m.content || '').trim());

/**
 * A message sent while a reply ran, directly after another one of the user
 * (the reply had not begun): both are one request. Strict chat templates do not
 * take two user messages in a row. `list` holds the API form of `messages`.
 */
export function joinSteered(messages, list) {
    const out = [];
    list.forEach((m, i) => {
        const last = out[out.length - 1];
        const joins = messages[i].steer && last && last.role === 'user' && typeof last.content === 'string' && typeof m.content === 'string';
        if (joins) out[out.length - 1] = { ...last, content: `${last.content}\n\n${m.content}` };
        else out.push(m);
    });
    return out;
}
