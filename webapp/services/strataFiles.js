'use strict';
// What files a Strata build needs.
//
// A Strata model is not one file: the pack (`.strata`, the weights) runs with an
// n-gram (PLE) table, a draft layer, a tokenizer and two small optional parts
// beside it. Repos publish several packs next to ONE set of companions, so
// "download this file" must mean "download this pack and everything it needs",
// and a folder can only be loaded when the set is complete.
//
// Pure: it takes file lists ({ path, size, sha256? }) and returns plans. The
// download route, the Library and the load route all use it.

const GIB = 1024 ** 3;

// Repo that publishes the stock companions of a family. Fine-tunes keep them
// unchanged, so it fills the gaps of a repo that ships only its pack.
const BASE_REPOS = [
    { re: /qwen[-_ ]?4[-_ ]?35b[-_ ]?a3b/i, repo: 'strata-engine/Qwen4-35B-A3B-Strata', prefix: 'Qwen4-35B-A3B' },
];
const TOKENIZER_FILES = ['tokenizer.json', 'tokenizer_config.json', 'chat_template.jinja', 'generation_config.json'];

const baseName = (p) => String(p || '').split('/').pop();
const dirName = (p) => { const s = String(p || ''); const i = s.lastIndexOf('/'); return i < 0 ? '' : s.slice(0, i); };

// Role of one file: pack | ple | mtp | vision | loop | tokenizer | null.
function roleOf(path) {
    const name = baseName(path);
    const low = name.toLowerCase();
    if (/(^|\/)(strata-)?tokenizer\//i.test(path) || /^(tokenizer(_config)?\.json|chat_template\.jinja|generation_config\.json|tiktoken\.model)$/.test(low)) return 'tokenizer';
    if (low.endsWith('.gguf')) return /(^|[-_.])ple([-_.]|$)/.test(low) ? 'ple' : null;
    if (low.endsWith('.safetensors')) return /(^|[-_.])loop([-_.]|$)/.test(low) ? 'loop' : null;
    if (!low.endsWith('.strata')) return null;
    if (/(^|[-_.])mtp([-_.]|$)/.test(low)) return 'mtp';
    if (/(^|[-_.])vision([-_.]|$)/.test(low)) return 'vision';
    return 'pack';
}
const pleKind = (path) => (/q8/i.test(baseName(path)) ? 'q8' : 'q4');

function baseRepoFor(text) { return BASE_REPOS.find(b => b.re.test(String(text || ''))) || null; }

const normalize = (files) => (files || []).map(f => (typeof f === 'string' ? { path: f, size: 0 } : { ...f, size: Number(f.size) || 0 }));
const packsIn = (files) => normalize(files).filter(f => roleOf(f.path) === 'pack');

// Companions published for one pack: the ones in its own folder first, then the
// repo root's (a repo may hold one folder per build).
function near(files, pack, role) {
    const all = files.filter(f => roleOf(f.path) === role);
    const dir = dirName(pack.path);
    const inDir = (d) => all.filter(f => { const x = dirName(f.path); return x === d || (role === 'tokenizer' && x === (d ? `${d}/tokenizer` : 'tokenizer')); });
    const own = inDir(dir);
    return own.length ? own : (dir ? inDir('') : []);
}

// The table Strata itself would choose (strata_control/qwen4_fit.py ple_for):
// Q8_0 when RAM holds it, the part of the pack that spills, and the system.
function preferredPle(packBytes, { ramGiB = 0, gpuGiB = 0 } = {}) {
    const spill = Math.max(0, packBytes / GIB + 3 - gpuGiB);
    return ramGiB >= 20.3 + spill + 10 ? 'q8' : 'q4';
}
function pickPle(tables, packBytes, hw) {
    if (!tables.length) return null;
    const want = preferredPle(packBytes, hw);
    return tables.find(t => pleKind(t.path) === want) || tables[0];
}

// gpu: runs entirely on one card. partial: some experts stay in RAM (slower).
function fitOf(packBytes, { gpuGiB = 0, ramGiB = 0 } = {}) {
    const need = packBytes / GIB + 2.5;
    if (!gpuGiB) return 'unknown';
    if (need <= gpuGiB) return 'gpu';
    return need <= gpuGiB + Math.max(0, ramGiB - 18) ? 'partial' : 'no';
}
// The pack to suggest: the largest that fits a card, else the smallest.
function bestPack(packs, hw) {
    const sorted = [...packs].sort((a, b) => a.size - b.size);
    return [...sorted].reverse().find(p => fitOf(p.size, hw) === 'gpu') || sorted[0] || null;
}

/**
 * Everything to download for one pack.
 * files / baseFiles: repo trees ({path,size,sha256}); baseFiles is the family's
 * stock repo, used only for companions this repo does not publish.
 * Returns { pack, files: [{ path, size, sha256, role, repo? }], totalBytes, missing }.
 */
function bundleFor(files, packPath, { hw = {}, baseRepo = null, baseFiles = [] } = {}) {
    const list = normalize(files);
    const pack = list.find(f => f.path === packPath && roleOf(f.path) === 'pack');
    if (!pack) return null;
    const base = normalize(baseFiles).map(f => ({ ...f, repo: baseRepo }));
    const out = [{ ...pack, role: 'pack' }];
    const missing = [];
    const take = (role, choose, required) => {
        let found = choose(near(list, pack, role));
        if (!found.length && base.length) found = choose(base.filter(f => roleOf(f.path) === role && !/\//.test(f.path.replace(/^tokenizer\//, ''))));
        if (!found.length && required) missing.push(role);
        for (const f of found) out.push({ ...f, role });
    };
    const needsPle = list.some(f => roleOf(f.path) === 'ple') || !!baseRepoFor(pack.path);
    take('ple', (t) => { const p = pickPle(t, pack.size, hw); return p ? [p] : []; }, needsPle);
    take('mtp', (t) => t, false);
    take('vision', (t) => t, false);
    take('loop', (t) => t, false);
    take('tokenizer', (t) => t, true);
    return { pack: pack.path, files: out, totalBytes: out.reduce((n, f) => n + f.size, 0), missing };
}

/**
 * Is a local folder a Strata model, and can it be loaded?
 * Returns null when it is not one (no pack and nothing that only Strata uses).
 */
function inspectFolder(files) {
    const list = normalize(files);
    const packs = packsIn(list);
    const tables = list.filter(f => roleOf(f.path) === 'ple');
    const otherGguf = list.some(f => /\.gguf$/i.test(f.path) && roleOf(f.path) !== 'ple' && !/mmproj|engram/i.test(f.path));
    if (!packs.length && (!tables.length || otherGguf)) return null;
    const missing = [];
    if (!packs.length) missing.push('weights');
    const qwen4 = packs.some(p => baseRepoFor(p.path)) || tables.some(t => baseRepoFor(t.path));
    if (qwen4) {
        if (!tables.length) missing.push('table');
        if (!list.some(f => baseName(f.path) === 'tokenizer.json')) missing.push('tokenizer');
    }
    return { packs, tables, missing, complete: !missing.length };
}
const MISSING_WORDS = { weights: 'the model weights (the .strata file)', table: 'the n-gram table (PLE .gguf)', tokenizer: 'the tokenizer files' };
const missingWords = (missing) => missing.map(m => MISSING_WORDS[m] || m).join(', ').replace(/, ([^,]*)$/, ' and $1');

// Strata looks for the companions beside the pack under their stock names. A
// repo that renames them (…-Uncensored-PLE-Q8_0.gguf) or keeps them one folder
// up needs a link: [{ from, to }], paths inside the folder.
function linksFor(files, packPath) {
    const list = normalize(files);
    const pack = list.find(f => f.path === packPath);
    const base = pack && baseRepoFor(pack.path);
    if (!base) return [];
    const dir = dirName(pack.path);
    const at = (name) => (dir ? `${dir}/${name}` : name);
    const have = new Set(list.map(f => f.path));
    const links = [];
    const want = (role, stock, match = () => true) => {
        if (have.has(at(stock))) return;
        const src = near(list, pack, role).find(match);
        if (src) links.push({ from: src.path, to: at(stock) });
    };
    want('ple', `${base.prefix}-PLE-Q8_0.gguf`, f => pleKind(f.path) === 'q8');
    want('ple', `${base.prefix}-PLE-Q4.gguf`, f => pleKind(f.path) === 'q4');
    want('mtp', `${base.prefix}-MTP.strata`);
    want('vision', `${base.prefix}-Vision.strata`);
    for (const name of TOKENIZER_FILES) {
        if (!have.has(at(`tokenizer/${name}`)) && !have.has(at(name))) want('tokenizer', `tokenizer/${name}`, f => baseName(f.path) === name);
    }
    return links;
}

// Short name of a build: what its file name adds to the repo's name.
function packLabel(path) {
    const stem = baseName(path).replace(/\.strata$/i, '');
    const tier = stem.match(/(Compact|Balanced|Ultra|Nano|Quality)(-v\d+)?|I?Q\d+_[A-Z0-9_]+|SQv?\d*-\d+/i);
    return tier ? tier[0] : stem;
}
// Labels for a list of packs: the short name, or what the file names differ in
// when two packs share one (IQ2_S-GSQ-Repair and IQ2_S-RCO-Repair).
function packLabels(packs) {
    const paths = packs.map(p => p.path);
    const short = paths.map(packLabel);
    const stems = paths.map(p => baseName(p).replace(/\.strata$/i, ''));
    let cut = 0;
    while (stems.length > 1 && stems.every(x => x[cut] && x[cut] === stems[0][cut])) cut++;
    cut = stems[0] ? stems[0].lastIndexOf('-', cut) + 1 : 0;
    return Object.fromEntries(paths.map((p, i) => [p, short.filter(x => x === short[i]).length > 1 ? stems[i].slice(cut) || stems[i] : short[i]]));
}

module.exports = { packLabels, GIB, BASE_REPOS, roleOf, pleKind, baseRepoFor, packsIn, preferredPle, fitOf, bestPack, bundleFor, inspectFolder, missingWords, linksFor, packLabel };
