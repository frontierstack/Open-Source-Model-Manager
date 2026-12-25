import { artifactName, describeArtifact } from './artifacts';

/**
 * The files of a chat, sorted by where they come from: what the model wrote
 * for the reader first, what it only fetched last. The section follows from the
 * tool that produced a file, so chats saved earlier are sorted the same way.
 *
 *   entry   { key, section, name, formats, newest, purpose, host, delivered }
 *   format  { label, ext, versions }   the same document as HTML and as PDF is
 *                                      one entry; saved again it is a version
 */
export const SECTIONS = [
    { id: 'reports', label: 'Reports & pages', hint: 'Written by the model' },
    { id: 'pictures', label: 'Pictures & media', hint: 'Images, charts, sound and video' },
    { id: 'working', label: 'Working files', hint: 'Data, scripts and archives from the work' },
    { id: 'downloads', label: 'Downloads', hint: 'Fetched from the internet, unchanged' },
];

const DOCUMENT_EXT = new Set(['html', 'htm', 'xhtml', 'md', 'markdown', 'pdf', 'docx', 'doc', 'odt', 'rtf', 'pptx', 'ppt', 'odp', 'xlsx', 'xls', 'ods', 'epub', 'eml', 'tex']);
const MEDIA_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico', 'svg', 'mp3', 'wav', 'ogg', 'm4a', 'flac', 'mp4', 'webm', 'mov', 'mkv']);
const WRITTEN_TEXT = /report|finding|summary|analysis|notes|readme|write-?up/i;
const PICTURE_LANGS = new Set(['svg', 'mermaid', 'image']);

const extOf = (name) => { const m = /\.([a-z0-9]{1,8})$/i.exec(String(name || '')); return m ? m[1].toLowerCase() : ''; };
const stemOf = (name) => String(name || '').replace(/\.[a-z0-9]{1,8}$/i, '');

function sectionByName(name) {
    const ext = extOf(name);
    if (DOCUMENT_EXT.has(ext)) return 'reports';
    if (MEDIA_EXT.has(ext)) return 'pictures';
    return ext === 'txt' && WRITTEN_TEXT.test(name) ? 'reports' : 'working';
}

/** @param {Array} artifacts as extractArtifacts returns them, oldest first */
export function buildEntries(artifacts) {
    // Per file name: the call that made it. One that names the file is right,
    // else the first that listed it; handing a file over does not make it.
    const makers = new Map();
    for (const a of artifacts) {
        if (a.kind !== 'file') continue;
        const o = a.origin || {}, had = makers.get(a.title);
        const rank = o.delivered ? 0 : o.sure ? 2 : 1;
        if (!had || rank > had.rank) makers.set(a.title, { rank, o });
    }
    const makerOf = (a) => {
        const { o } = makers.get(a.title);
        // Handed over under a new name: what it was before that counts.
        const before = o.delivered && o.source !== a.title && makers.get(o.source);
        return before ? before.o : o;
    };
    const entries = new Map();
    for (const a of artifacts) {
        const file = a.kind === 'file';
        const name = artifactName(a);
        const maker = file ? makerOf(a) : {};
        const section = !file ? (PICTURE_LANGS.has(String(a.language).toLowerCase()) ? 'pictures' : 'reports')
            : maker.fetched ? 'downloads' : sectionByName(name);
        const { label } = describeArtifact(a);
        const key = `${section}|${(section === 'reports' ? stemOf(name) : name).toLowerCase()}`;
        const e = entries.get(key) || { key, section, name, formats: [], purpose: maker.purpose || '', host: maker.host || '', delivered: false };
        entries.delete(key); // back to the end of the order: a new version makes the file the newest
        entries.set(key, e);
        if (a.origin && a.origin.delivered) e.delivered = true;
        const ext = extOf(name) || label;
        let f = e.formats.find(x => x.ext === ext);
        if (!f) { f = { ext, label, versions: [] }; e.formats.push(f); }
        const last = f.versions[f.versions.length - 1];
        // Listed twice (calls side by side, handed over again): still one file.
        const same = last && (last.id === a.id || (file && last.kind === 'file' && last.fileSize === a.fileSize)
            || (!file && last.kind === 'code' && last.source === a.source));
        if (same) f.versions[f.versions.length - 1] = a; else f.versions.push(a);
        e.newest = a;
    }
    const list = [...entries.values()].reverse();
    for (const e of list) {
        e.formats.sort((x, y) => rankOf(x) - rankOf(y));
        if (e.formats.length > 1) e.name = stemOf(e.name);
    }
    return list;
}

const FORMAT_ORDER = ['html', 'htm', 'pdf', 'docx', 'pptx', 'xlsx', 'md'];
const rankOf = (f) => { const i = FORMAT_ORDER.indexOf(f.ext); return i < 0 ? FORMAT_ORDER.length : i; };

/** The entries by section, in reading order; empty sections are left out. */
export function bySection(entries) {
    return SECTIONS.map(s => ({ ...s, entries: entries.filter(e => e.section === s.id) })).filter(s => s.entries.length);
}

/** Which entry, format and version an open artifact is. */
export function locate(entries, active) {
    if (!active) return null;
    for (const entry of entries) {
        for (const format of entry.formats) {
            const at = format.versions.findIndex(v => v.id === active.id || (v.url && v.url === active.url));
            if (at >= 0) return { entry, format, at };
        }
    }
    // Listed a second time elsewhere: the entry shows its newest copy.
    const name = artifactName(active);
    for (const entry of entries) {
        const format = entry.formats.find(f => f.versions.some(v => artifactName(v) === name));
        if (format) return { entry, format, at: format.versions.length - 1 };
    }
    return null;
}

/** What a click on an entry opens: its first format, the newest version. */
export const openable = (entry) => { const v = entry.formats[0].versions; return v[v.length - 1]; };
