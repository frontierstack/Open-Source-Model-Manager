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
//   ple    the family runs with an n-gram table (a start without one fails)
//   links  Strata looks for the companions under the stock names
//   gguf   GGUF files of the family that Strata's own engine runs as a build
//          (Mistral 5 Nano: the GSQ-RCO files; Strata refuses its other GGUFs).
//          The GGUF repo has no draft layer or tokenizer of Strata's: both
//          come from this repo.
//   cards  how many GPUs the family's engine uses at most (default 1)
const BASE_REPOS = [
    { re: /qwen[-_ ]?4[-_ ]?35b[-_ ]?a3b/i, repo: 'strata-engine/Qwen4-35B-A3B-Strata', prefix: 'Qwen4-35B-A3B', ple: true, links: true },
    { re: /nemo[-_ ]?chonk[-_ ]?nano/i, repo: 'strata-engine/NemoChonk-Nano-95B-A7B-Preview-Strata', prefix: 'NemoChonk-Nano-95B-A7B',
        gguf: (name) => /^nemochonk/i.test(name) && /gsq[-_]?rco/i.test(name), tokenizer: true, cards: 2 },
];
const TOKENIZER_FILES = ['tokenizer.json', 'tokenizer_config.json', 'chat_template.jinja', 'generation_config.json'];

const baseName = (p) => String(p || '').split('/').pop();
const dirName = (p) => { const s = String(p || ''); const i = s.lastIndexOf('/'); return i < 0 ? '' : s.slice(0, i); };

// Role of one file: pack | ple | mtp | vision | loop | table | tokenizer | null.
function roleOf(path) {
    const name = baseName(path);
    const low = name.toLowerCase();
    if (/(^|\/)(strata-)?tokenizer\//i.test(path) || /^(tokenizer(_config)?\.json|chat_template\.jinja|generation_config\.json|tiktoken\.model)$/.test(low)) return 'tokenizer';
    if (low.endsWith('.gguf')) {
        if (/(^|[-_.])ple([-_.]|$)/.test(low)) return 'ple';
        // A GGUF that Strata runs as a build of its own (never the mtp- /
        // mmproj- companions llama.cpp uses).
        return !/^(mtp|mmproj)-/.test(low) && BASE_REPOS.some(b => b.gguf && b.gguf(name)) ? 'pack' : null;
    }
    if (low.endsWith('.safetensors')) return /(^|[-_.])loop([-_.]|$)/.test(low) ? 'loop' : null;
    if (!low.endsWith('.strata')) return null;
    // Draft layers: -MTP.strata, and Mistral 5 Nano's -DMTP5.strata.
    if (/(^|[-_.])d?mtp\d*([-_.]|$)/.test(low)) return 'mtp';
    if (/(^|[-_.])vision(-v\d+)?([-_.]|$)/.test(low)) return 'vision';
    // A lookup table shipped as .strata (Hy4-Flash-Engram-Q8.strata).
    if (/(^|[-_.])engram([-_.]|$)/.test(low)) return 'table';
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

// GPU memory a build can use: the biggest card, or the biggest `cards` of them
// for a family whose engine takes more than one (hw.cardsGiB: every card).
function gpuRoomGiB(hw = {}, cards = 1) {
    const all = (hw.cardsGiB || []).filter(n => n > 0).sort((a, b) => b - a);
    if (cards > 1 && all.length) return all.slice(0, cards).reduce((a, b) => a + b, 0);
    return hw.gpuGiB || all[0] || 0;
}
// gpu: runs entirely in GPU memory. partial: some experts stay in RAM (slower).
// path: the pack's file name, for a family that runs on more than one card
// (each card keeps about 2 GiB for the engine itself and the conversation).
function fitOf(packBytes, hw = {}, path = null) {
    const base = path ? baseRepoFor(path) : null;
    const cards = Math.max(1, Math.min((base && base.cards) || 1, (hw.cardsGiB || []).length || 1));
    const room = gpuRoomGiB(hw, cards);
    const need = packBytes / GIB + (cards > 1 ? 2 * cards : 2.5);
    if (!room) return 'unknown';
    if (need <= room) return 'gpu';
    return need <= room + Math.max(0, (hw.ramGiB || 0) - 18) ? 'partial' : 'no';
}
// The pack to suggest: the largest that fits in GPU memory, else the smallest.
function bestPack(packs, hw) {
    const sorted = [...packs].sort((a, b) => a.size - b.size);
    return [...sorted].reverse().find(p => fitOf(p.size, hw, p.path) === 'gpu') || sorted[0] || null;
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
    const fam = baseRepoFor(pack.path);
    const isGguf = /\.gguf$/i.test(pack.path);
    const needsPle = list.some(f => roleOf(f.path) === 'ple') || !!(fam && fam.ple);
    take('ple', (t) => { const p = pickPle(t, pack.size, hw); return p ? [p] : []; }, needsPle);
    take('mtp', (t) => t, false);
    // A GGUF build is also llama.cpp's, whose picture reader is the repo's own
    // mmproj file: Strata's 1.6 GB one is left out.
    if (!isGguf) take('vision', (t) => t, false);
    take('loop', (t) => t, false);
    take('table', (t) => t, false);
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
    const fams = [...packs, ...tables].map(f => baseRepoFor(f.path)).filter(Boolean);
    if (fams.some(b => b.ple)) {
        if (!tables.length) missing.push('table');
        if (!list.some(f => baseName(f.path) === 'tokenizer.json')) missing.push('tokenizer');
    } else if (fams.some(b => b.tokenizer) && !list.some(f => baseName(f.path) === 'tokenizer.json')) missing.push('tokenizer');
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
    if (!base || !base.links) return [];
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
    const stem = baseName(path).replace(/\.(strata|gguf)$/i, '');
    // The last one named: "Nano" is also part of a model's name
    // (NemoChonk-Nano-95B-A7B-Compact is the Compact build).
    const tiers = stem.match(/(Compact|Balanced|Ultra|Nano|Quality)(-v\d+)?|I?Q\d+_[A-Z0-9_]+|SQv?\d*-\d+/gi);
    return tiers ? tiers[tiers.length - 1] : stem;
}
// Labels for a list of packs: the short name, or what the file names differ in
// when two packs share one (IQ2_S-GSQ-Repair and IQ2_S-RCO-Repair).
function packLabels(packs) {
    const paths = packs.map(p => p.path);
    const short = paths.map(packLabel);
    const stems = paths.map(p => baseName(p).replace(/\.(strata|gguf)$/i, ''));
    let cut = 0;
    while (stems.length > 1 && stems.every(x => x[cut] && x[cut] === stems[0][cut])) cut++;
    cut = stems[0] ? stems[0].lastIndexOf('-', cut) + 1 : 0;
    return Object.fromEntries(paths.map((p, i) => [p, short.filter(x => x === short[i]).length > 1 ? stems[i].slice(cut) || stems[i] : short[i]]));
}

module.exports = { gpuRoomGiB, packLabels, GIB, BASE_REPOS, roleOf, pleKind, baseRepoFor, packsIn, preferredPle, fitOf, bestPack, bundleFor, inspectFolder, missingWords, linksFor, packLabel };
