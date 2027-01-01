// Inlines the strings an obfuscated JavaScript file hides behind decoder
// functions (one function called everywhere with a number or short key:
// obfuscator.io, custom XOR tables, ...).
//
// Only the decoder is run: top-level function declarations, top-level
// variables made of literals, and the array-rotation call that obfuscators put
// next to them. That runs in an empty `vm` context (no require, no process, no
// timers, no network objects), inside the sandbox container. The rest of the
// file is never evaluated.
//
// usage: node jsdeob.js <input.js> <result.json>
'use strict';
const fs = require('fs');
const vm = require('vm');

const MAX_SOURCE = 12 * 1024 * 1024;
const MAX_SITES = 40000;
const BUDGET_MS = 25000;
const DENY_RE = /\b(require|process|import|fetch|XMLHttpRequest|WebSocket|child_process|eval|Function|globalThis|module|exports|Deno|Bun|Worker|setTimeout|setInterval)\b/;

function walk(node, fn, parent) {
    if (!node || typeof node.type !== 'string') return;
    fn(node, parent);
    for (const k of Object.keys(node)) {
        if (k === 'loc' || k === 'range') continue;
        const v = node[k];
        if (Array.isArray(v)) { for (const c of v) if (c && typeof c.type === 'string') walk(c, fn, node); }
        else if (v && typeof v.type === 'string') walk(v, fn, node);
    }
}

function isLiteralArg(n) {
    if (!n) return false;
    if (n.type === 'Literal') return typeof n.value === 'number' || typeof n.value === 'string';
    if (n.type === 'UnaryExpression' && n.operator === '-' && n.argument.type === 'Literal') return typeof n.argument.value === 'number';
    return false;
}

function pure(n, depth = 0) {
    if (!n || depth > 6) return false;
    switch (n.type) {
        case 'Literal': return true;
        case 'TemplateLiteral': return n.expressions.length === 0;
        case 'UnaryExpression': return pure(n.argument, depth + 1);
        case 'ArrayExpression': return n.elements.every(e => e === null || pure(e, depth + 1));
        case 'ObjectExpression': return n.properties.every(p => p.type === 'Property' && !p.computed && pure(p.value, depth + 1));
        case 'FunctionExpression': case 'ArrowFunctionExpression': return true;
        case 'BinaryExpression': return pure(n.left, depth + 1) && pure(n.right, depth + 1);
        default: return false;
    }
}

function parse(src) {
    const acorn = require('acorn');
    const base = { ecmaVersion: 'latest', allowHashBang: true, allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true };
    try { return acorn.parse(src, { ...base, sourceType: 'script' }); }
    catch (_) { return acorn.parse(src, { ...base, sourceType: 'module' }); }
}

function main() {
    const [, , input, output] = process.argv;
    const out = { parsed: false, decoders: [], strings: [], failed: 0 };
    const finish = () => { fs.writeFileSync(output, JSON.stringify(out)); };
    let src = fs.readFileSync(input, 'utf8');
    if (src.length > MAX_SOURCE) { out.note = 'file too large to parse'; return finish(); }
    let ast;
    try { ast = parse(src); } catch (e) { out.note = 'could not be parsed as JavaScript: ' + String(e.message).slice(0, 160); return finish(); }
    out.parsed = true;

    // Top-level things that can be defined without running the program.
    const body = ast.body.length === 1 && ast.body[0].type === 'ExpressionStatement' && ast.body[0].expression.type === 'CallExpression'
        && /FunctionExpression$/.test((ast.body[0].expression.callee.type === 'UnaryExpression' ? ast.body[0].expression.callee.argument : ast.body[0].expression.callee).type || '')
        ? null : ast.body;
    // A file wrapped in one big (function(){ ... })() keeps its decoder inside:
    // use that function's body as the top level.
    let top = body;
    if (!top) {
        const call = ast.body[0].expression;
        const fnNode = call.callee.type === 'UnaryExpression' ? call.callee.argument : call.callee;
        top = fnNode.body && fnNode.body.body ? fnNode.body.body : ast.body;
    }
    const topFns = new Map();
    const topVars = new Map();
    for (const st of top) {
        if (st.type === 'FunctionDeclaration' && st.id) topFns.set(st.id.name, st);
        else if (st.type === 'VariableDeclaration') {
            for (const d of st.declarations) if (d.id.type === 'Identifier' && d.init && pure(d.init)) topVars.set(d.id.name, { st, d });
        }
    }

    // Call sites with literal arguments, per callee name; and plain aliases.
    const sites = new Map();
    const alias = new Map();
    walk(ast, (n) => {
        if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && n.init && n.init.type === 'Identifier') alias.set(n.id.name, n.init.name);
        if (n.type === 'AssignmentExpression' && n.left.type === 'Identifier' && n.right.type === 'Identifier' && n.operator === '=') alias.set(n.left.name, n.right.name);
        if (n.type === 'CallExpression' && n.callee.type === 'Identifier' && n.arguments.length >= 1 && n.arguments.length <= 3 && n.arguments.every(isLiteralArg)) {
            if (!sites.has(n.callee.name)) sites.set(n.callee.name, []);
            sites.get(n.callee.name).push(n);
        }
    });
    const resolve = (name) => { const seen = new Set(); while (alias.has(name) && !seen.has(name) && !topFns.has(name) && !topVars.has(name)) { seen.add(name); name = alias.get(name); } return name; };
    const perDecoder = new Map();
    for (const [name, list] of sites) {
        const real = resolve(name);
        const def = topFns.get(real) || (topVars.get(real) && /Function/.test(topVars.get(real).d.init.type) ? topVars.get(real).st : null);
        if (!def) continue;
        if (!perDecoder.has(real)) perDecoder.set(real, []);
        for (const n of list) perDecoder.get(real).push(n);
    }
    const decoders = [...perDecoder.entries()].filter(([, l]) => l.length >= 4).sort((a, b) => b[1].length - a[1].length).slice(0, 8);
    if (!decoders.length) { out.note = 'no string-decoder function found (no top-level function is called with constant arguments in 4 or more places)'; return finish(); }

    // The definitions the decoders need: every top-level function, literal
    // variables, and rotation calls that take one of them as an argument.
    const parts = [];
    for (const st of top) {
        const text = src.slice(st.start, st.end);
        if (st.type === 'FunctionDeclaration') parts.push(text);
        else if (st.type === 'VariableDeclaration' && st.declarations.every(d => d.id.type === 'Identifier' && (!d.init || pure(d.init)))) parts.push(text.replace(/^(const|let)\b/, 'var'));
        else if (st.type === 'ExpressionStatement') {
            const exprs = st.expression.type === 'SequenceExpression' ? st.expression.expressions : [st.expression];
            for (let e of exprs) {
                if (e.type === 'UnaryExpression') e = e.argument;
                if (e.type !== 'CallExpression') continue;
                const callee = e.callee;
                if (!/FunctionExpression$/.test(callee.type)) continue;
                if (!e.arguments.some(a => a.type === 'Identifier' && (topFns.has(a.name) || topVars.has(a.name)))) continue;
                const t = src.slice(e.start, e.end);
                if (DENY_RE.test(t) || t.length > 20000) continue;
                parts.push('try{(' + t + ')}catch(e){}');
            }
        }
    }
    const b64 = (s) => Buffer.from(String(s), 'base64').toString('latin1');
    const ctx = vm.createContext({ atob: b64, btoa: (s) => Buffer.from(String(s), 'latin1').toString('base64'), console: { log() {}, warn() {}, error() {}, info() {}, debug() {} } },
        { codeGeneration: { strings: false, wasm: false } });
    const started = Date.now();
    for (const p of parts) {
        try { vm.runInContext(p, ctx, { timeout: 4000 }); } catch (_) { /* a definition that does not stand alone */ }
        if (Date.now() - started > 12000) break;
    }

    const edits = [];
    const seen = new Set();
    let count = 0;
    for (const [name, list] of decoders) {
        let ok = 0;
        for (const n of list) {
            if (++count > MAX_SITES || Date.now() - started > BUDGET_MS) break;
            const call = name + '(' + n.arguments.map(a => src.slice(a.start, a.end)).join(',') + ')';
            let v;
            try { v = vm.runInContext(call, ctx, { timeout: 250 }); } catch (_) { out.failed++; continue; }
            if (typeof v !== 'string' || v.length > 20000) { out.failed++; continue; }
            ok++;
            edits.push([n.start, n.end, JSON.stringify(v)]);
            if (!seen.has(v)) { seen.add(v); out.strings.push(v); }
        }
        out.decoders.push({ name, calls: list.length, decoded: ok });
    }
    if (!edits.length) { out.note = 'the decoder candidates did not return strings when run alone'; return finish(); }

    // Replace the calls, then drop the decoder bodies (tables of numbers).
    for (const [name] of decoders) {
        const def = topFns.get(name);
        if (def && def.end - def.start > 400) edits.push([def.start, def.end, `/* string decoder ${name}() removed: its strings are written in place below */`]);
    }
    edits.sort((a, b) => b[0] - a[0]);
    let text = src;
    let lastStart = Infinity;
    for (const [s, e, r] of edits) {
        if (e > lastStart) continue;          // inside something already replaced
        text = text.slice(0, s) + r + text.slice(e);
        lastStart = s;
    }
    // "a" + "b" -> "ab"
    for (let i = 0; i < 6; i++) {
        const next = text.replace(/"((?:[^"\\\n]|\\.)*)"\s*\+\s*"((?:[^"\\\n]|\\.)*)"/g, '"$1$2"');
        if (next === text) break;
        text = next;
    }
    const lines = text.split('\n');
    if (text.length / Math.max(lines.length, 1) > 400) {
        try { text = require('js-beautify').js(text, { indent_size: 2 }); } catch (_) { /* leave as is */ }
    }
    out.source = text;
    finish();
}

try { main(); } catch (e) {
    try { fs.writeFileSync(process.argv[3], JSON.stringify({ parsed: false, note: 'de-obfuscator error: ' + String(e && e.message).slice(0, 200), decoders: [], strings: [], failed: 0 })); } catch (_) { /* nothing to do */ }
}
