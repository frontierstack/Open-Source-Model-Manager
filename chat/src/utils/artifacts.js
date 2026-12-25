import { codeFromToolCall, languageForTool, PREVIEWABLE_LANGS } from './toolCodeArtifacts';
import { originOf } from './artifactOrigin';

/**
 * Everything in a chat that opens in the artifacts panel. It comes from two places:
 *   - fenced code blocks in an answer: kind='code', the text is in `source`
 *   - files written by tools (`_artifacts` on the tool result): kind='file',
 *     `url` points at /api/tool-artifacts/<runId>/<name>
 */
const FILE_LANG_BY_EXT = {
    html: 'html', htm: 'html', xhtml: 'html',
    js: 'javascript', mjs: 'javascript', cjs: 'javascript',
    ts: 'typescript', tsx: 'typescript',
    jsx: 'javascript',
    css: 'css', scss: 'scss', less: 'less',
    json: 'json', md: 'markdown', txt: 'text', csv: 'csv', tsv: 'tsv',
    py: 'python', rb: 'ruby', go: 'go', rs: 'rust',
    java: 'java', kt: 'kotlin', swift: 'swift',
    sh: 'bash', bash: 'bash', zsh: 'bash',
    yaml: 'yaml', yml: 'yaml', toml: 'toml', ini: 'ini',
    xml: 'xml', svg: 'xml',
    png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', bmp: 'image',
    pdf: 'pdf', zip: 'archive', tar: 'archive', gz: 'archive',
    // Office files and databases: the panel used to print their raw bytes.
    xlsx: 'document', xls: 'document', docx: 'document', doc: 'document', pptx: 'document', ppt: 'document',
    db: 'document', sqlite: 'document', '7z': 'archive', rar: 'archive', xz: 'archive', tgz: 'archive',
    bz2: 'archive', zst: 'archive', tbz2: 'archive', txz: 'archive', cab: 'archive', iso: 'archive', dmg: 'archive',
    // Programs, packages and captures: nothing to read as text.
    exe: 'document', dll: 'document', sys: 'document', msi: 'document', so: 'document', dylib: 'document', bin: 'document', elf: 'document', o: 'document', a: 'document',
    deb: 'document', rpm: 'document', apk: 'document', jar: 'document', whl: 'document', vsix: 'document', appimage: 'document', wasm: 'document', class: 'document', pyc: 'document',
    pcap: 'document', pcapng: 'document', evtx: 'document', dmp: 'document', parquet: 'document',
    mp3: 'audio', wav: 'audio', ogg: 'audio', m4a: 'audio', flac: 'audio', mp4: 'video', webm: 'video', mov: 'video', mkv: 'video',
};
export function langFromName(name) {
    const ext = (name || '').toLowerCase().split('.').pop();
    return FILE_LANG_BY_EXT[ext] || 'text';
}

/** The files attached to the tool calls of one reply, saved or still running. */
export function fileArtifacts(calls, msgIdx = 0, createdAt = null) {
    const out = [];
    (calls || []).forEach((call, tcIdx) => {
        const tc = (call && call.chip) || call || {};
        const list = Array.isArray(tc.artifacts) ? tc.artifacts : (tc.result && Array.isArray(tc.result._artifacts) ? tc.result._artifacts : []);
        list.forEach((a, aIdx) => {
            if (!a || typeof a !== 'object' || !a.url || !a.name) return;
            out.push({
                id: `m${msgIdx}_t${tcIdx}_a${aIdx}`,
                title: a.name,
                language: langFromName(a.name),
                // The text is fetched when the file is opened (useArtifact).
                source: '',
                url: a.url,
                fileSize: typeof a.size === 'number' ? a.size : undefined,
                fileName: a.name,
                messageIdx: msgIdx,
                createdAt,
                kind: 'file',
                origin: originOf(tc, a.name),
            });
        });
    });
    return out;
}

// `startIndex` offsets the message index used to build artifact ids. The live
// streaming message is extracted on its own (startIndex = committed length) so
// per-token re-extraction stays cheap AND its id matches the id the same block
// will get once it commits into `messages` at that index.
export function extractArtifacts(messages = [], startIndex = 0) {
    const artifacts = [];
    messages.forEach((msg, i) => {
        const msgIdx = startIndex + i;
        if (msg.role !== 'assistant') return;
        // Timestamp of the message this artifact came from — used in the list
        // to show when each was produced and to flag the most recent one.
        const createdAt = msg.timestamp || null;
        // Fenced code blocks in prose ----------------------------------
        const content = msg.content || '';
        const fenceRegex = /```(\w+)?\s*(?:\[([^\]]+)\])?\n([\s\S]*?)```/g;
        let match;
        let blockIdx = 0;
        while ((match = fenceRegex.exec(content)) !== null) {
            const lang = match[1] || 'text';
            const label = match[2] || '';
            const source = match[3].trimEnd();
            const firstLine = source.split('\n').find(l => l.trim().length > 0) || '';
            const title = label
                || (firstLine.length > 0 ? firstLine.slice(0, 60) : `${lang} snippet`);
            artifacts.push({
                id: `m${msgIdx}_b${blockIdx}`,
                title,
                language: lang,
                source,
                messageIdx: msgIdx,
                createdAt,
                kind: 'code',
            });
            blockIdx++;
        }

        // Streaming: capture a trailing UNCLOSED fenced block — code still being
        // written THIS turn (the closed-fence regex above can't match it because
        // there is no closing ```). This makes the in-progress code show LIVE in
        // the Artifacts panel as it streams. When the block finally closes, the
        // regex above matches it instead (same id, same blockIdx position), so
        // the artifact transitions seamlessly from streaming to final.
        const tail = content.slice(fenceRegex.lastIndex);
        const openFence = /```([A-Za-z0-9_+#.-]*)[^\n]*\n([\s\S]*)$/.exec(tail);
        if (openFence && tail.indexOf('```', openFence.index + 3) === -1) {
            const lang = openFence[1] || 'text';
            const source = openFence[2].trimEnd();
            if (source.trim().length > 0) {
                const firstLine = source.split('\n').find(l => l.trim().length > 0) || '';
                artifacts.push({
                    id: `m${msgIdx}_b${blockIdx}`,
                    title: firstLine.length > 0 ? firstLine.slice(0, 60) : `${lang} snippet`,
                    language: lang,
                    source,
                    messageIdx: msgIdx,
                    createdAt,
                    kind: 'code',
                    streaming: true,
                });
                blockIdx++;
            }
        }

        // Tool-call artifacts (files written by skills) ----------------
        const tcalls = Array.isArray(msg.toolCalls) ? msg.toolCalls : [];
        artifacts.push(...fileArtifacts(tcalls, msgIdx, createdAt));

        // Code written THROUGH a tool call (create_file / run_python …) ----
        // The source lives in the call's arguments, not in a prose fence, so
        // it never reached this panel unless the write happened to land under
        // artifacts/ (and then only as a file to fetch). Surface it as a code
        // artifact — same id the live draft used while it streamed, so the
        // panel transitions seamlessly. Skipped when the same file already
        // surfaced as a downloadable file artifact above.
        tcalls.forEach((tc, tcIdx) => {
            const c = codeFromToolCall(tc);
            if (!c) return;
            const base = (c.filePath || '').split('/').pop();
            const arts = Array.isArray(tc?.artifacts) ? tc.artifacts : [];
            if (base && arts.some(a => a && a.name === base)) return;
            artifacts.push({
                id: `m${msgIdx}_tc${tcIdx}_src`,
                title: base || `${tc.name} source`,
                language: languageForTool(tc.name, c.filePath, langFromName),
                source: c.source,
                messageIdx: msgIdx,
                createdAt,
                kind: 'code',
            });
        });
    });
    // Delivered files always; code only when it is something to preview (a
    // page, a diagram, a document). A script shown in the reply stays in the
    // reply as a code block.
    return artifacts.filter(a => a.kind !== 'code' || PREVIEWABLE_LANGS.has(String(a.language || '').toLowerCase()));
}

export function fmtBytes(b) {
    if (typeof b !== 'number' || !Number.isFinite(b) || b < 0) return '';
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${(b / (1024 * 1024)).toFixed(1)} MB`;
}

// Compact "when" label for an artifact: "just now" / "5m ago" / "2h ago" for
// recent items, falling back to an absolute date+time for older ones. Returns
// '' when the source message had no usable timestamp.
export function fmtWhen(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const t = d.getTime();
    if (!Number.isFinite(t)) return '';
    const diff = Date.now() - t;
    if (diff < 0) return 'just now';
    if (diff < 60_000) return 'just now';
    if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
    if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
    return d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

const FILE_LABEL = { xlsx: 'Spreadsheet', xls: 'Spreadsheet', docx: 'Word document', doc: 'Word document', pptx: 'Presentation', ppt: 'Presentation', db: 'Database', sqlite: 'Database',
    exe: 'Windows program', msi: 'Windows installer', dll: 'Library', so: 'Library', dylib: 'Library', sys: 'Driver', deb: 'Linux package', rpm: 'Linux package',
    apk: 'Android app', jar: 'Java archive', whl: 'Python package', vsix: 'VS Code extension', pcap: 'Network capture', pcapng: 'Network capture', evtx: 'Event log' };
const CODE_NAMES = { javascript: 'JavaScript', typescript: 'TypeScript', jsx: 'React code', tsx: 'React code', json: 'JSON', css: 'CSS', scss: 'SCSS', xml: 'XML', yaml: 'YAML', toml: 'TOML', bash: 'Shell script', mermaid: 'Diagram code' };

/** How a phone shows an artifact (`view`) and what a person calls it (`label`). */
export function describeArtifact(a) {
    const lang = String(a.language || '').toLowerCase();
    const ext = a.kind === 'file' ? String(a.fileName || a.title || '').toLowerCase().split('.').pop() : '';
    if (lang === 'html' || lang === 'htm') return { view: 'page', label: 'Web page' };
    if (lang === 'svg' || ext === 'svg') return { view: 'picture', label: 'Picture (SVG)' };
    if (lang === 'image') return { view: 'picture', label: 'Picture' };
    if (lang === 'pdf') return { view: 'pdf', label: 'PDF' };
    if (lang === 'markdown' || lang === 'md') return { view: 'doc', label: 'Document' };
    if (lang === 'csv' || lang === 'tsv') return { view: 'table', label: 'Table' };
    if (lang === 'audio') return { view: 'audio', label: 'Sound' };
    if (lang === 'video') return { view: 'video', label: 'Video' };
    if (lang === 'archive') return { view: 'none', label: 'Archive' };
    if (lang === 'document') return { view: 'none', label: FILE_LABEL[ext] || 'File' };
    if (lang === 'python' || lang === 'java') return { view: 'run', label: lang === 'java' ? 'Java code' : 'Python code' };
    if (lang === 'text') return { view: 'text', label: 'Text' };
    return { view: 'code', label: CODE_NAMES[lang] || `${lang.charAt(0).toUpperCase()}${lang.slice(1)} code` };
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' };

/** The name a phone shows. A code block has no file name, so its title is its
 *  first line of code; the title the page or document gives itself reads better. */
export function artifactName(a) {
    const source = a.source || '';
    if (a.kind === 'file' || !source.trimStart().startsWith(a.title)) return a.title;
    const { view, label } = describeArtifact(a);
    const head = source.slice(0, 6000);
    const own = view === 'doc' ? /^\s{0,3}#{1,3}\s+(.+?)\s*#*\s*$/m.exec(head)
        : view === 'code' ? /(?:function|const|class)\s+([A-Z]\w+)/.exec(head)
        : /<title[^>]*>([^<]+)<\/title>/i.exec(head) || /<h1[^>]*>([^<]+)<\/h1>/i.exec(head);
    const text = own ? own[1].replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, e) => ENTITIES[e]).replace(/[*_`]/g, '').trim() : '';
    return text.slice(0, 80) || label;
}

/** Saves an artifact as a file. Chrome refuses a plain download link on a
 *  self-signed https address ("Network issue"), so the bytes go through a blob. */
export async function downloadArtifact(a, name) {
    const save = (blob, fileName) => {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = fileName;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    };
    if (a.kind !== 'file' || !a.url) {
        save(new Blob([a.source], { type: 'text/plain' }), name);
        return;
    }
    const url = `${a.url}${a.url.includes('?') ? '&' : '?'}download=1`;
    try {
        const r = await fetch(url, { credentials: 'same-origin' });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        save(await r.blob(), name);
    } catch (_) {
        window.location.href = url;
    }
}
