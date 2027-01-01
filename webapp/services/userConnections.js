'use strict';
// Connections: services a person has keys for, defined by them. Nothing here
// knows any particular service: a connection is a name, what it is for, the
// hosts its credentials may be sent to, and one or more credentials with the
// place each one goes (a bearer token, a header, a query parameter, basic
// auth). The model refers to a connection by NAME (or simply calls a URL on
// one of its hosts); the server adds the credentials and takes them back out
// of whatever comes back. A credential is never shown to the model and never
// leaves for a host the connection does not list.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { encrypt, decrypt } = require('../utils/encryption');

const ROOT = process.env.CONNECTIONS_DIR || '/models/.modelserver/connections';
const MAX_CONNECTIONS = 60;
const MAX_FIELDS = 8;
const PLACEMENTS = ['bearer', 'header', 'query', 'basic'];
const NAME_RE = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/;      // an HTTP header / parameter name

const safeId = (id) => String(id || 'anonymous').replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 120);
const fileOf = (account) => path.join(ROOT, `${safeId(account)}.json`);
const queues = new Map();
function queued(account, fn) {
    const key = safeId(account);
    const prev = queues.get(key) || Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    queues.set(key, next.finally(() => { if (queues.get(key) === next) queues.delete(key); }));
    return next;
}

async function read(account) {
    try {
        const raw = await fs.promises.readFile(fileOf(account), 'utf8');
        const data = JSON.parse(raw);
        return Array.isArray(data.connections) ? data.connections : [];
    } catch (_) { return []; }
}
async function write(account, connections) {
    await fs.promises.mkdir(ROOT, { recursive: true, mode: 0o700 });
    const file = fileOf(account);
    const tmp = `${file}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fs.promises.writeFile(tmp, JSON.stringify({ connections }, null, 1), { mode: 0o600 });
    await fs.promises.rename(tmp, file);
}

/** "https://api.example.com/v3, example.org" -> ['api.example.com', 'example.org'] */
function parseHosts(input) {
    const out = [];
    for (const part of String(Array.isArray(input) ? input.join(' ') : input || '').split(/[\s,;]+/)) {
        let h = part.trim().toLowerCase();
        if (!h) continue;
        h = h.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/[/?#].*$/, '').replace(/^[^@]*@/, '').replace(/^\*\./, '');
        if (h.startsWith('[')) continue;
        const bare = h.replace(/:\d+$/, '');
        if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(bare) || bare.length > 253) continue;
        if (!out.includes(h)) out.push(h);
    }
    return out.slice(0, 12);
}

function hostAllowed(conn, host, port) {
    const h = String(host || '').toLowerCase();
    if (!h) return false;
    return (conn.hosts || []).some((entry) => {
        const [eh, ep] = entry.split(':');
        if (ep && String(port || '') !== ep) return false;
        return h === eh || h.endsWith(`.${eh}`);
    });
}

const mask = (secret) => {
    const s = String(secret || '');
    if (!s) return '';
    return s.length <= 6 ? '•'.repeat(s.length) : `${'•'.repeat(Math.min(12, s.length - 4))}${s.slice(-4)}`;
};

function cleanField(f, before) {
    if (!f || typeof f !== 'object') return null;
    const placement = PLACEMENTS.includes(f.placement) ? f.placement : 'bearer';
    const out = {
        id: (before && before.id) || crypto.randomBytes(5).toString('hex'),
        label: String(f.label || '').trim().slice(0, 60),
        placement,
    };
    if (placement === 'header' || placement === 'query') {
        const name = String(f.name || '').trim();
        if (!NAME_RE.test(name)) return { error: `"${name || '(empty)'}" is not a valid ${placement === 'header' ? 'header' : 'parameter'} name` };
        out.name = name;
        if (placement === 'header') out.prefix = String(f.prefix || '').slice(0, 40);
    }
    if (placement === 'basic') out.username = String(f.username || '').slice(0, 200);
    // An empty value on an edit keeps the stored one.
    const value = typeof f.value === 'string' ? f.value : '';
    if (value) {
        if (value.length > 8000) return { error: 'a credential is longer than 8,000 characters' };
        if (/[\r\n]/.test(value) && placement !== 'basic') return { error: 'a credential cannot contain a line break' };
        out.value = encrypt(value);
    } else if (before && before.value) out.value = before.value;
    else return { error: 'a credential needs a value' };
    return out;
}

function validate(input, before = null, others = []) {
    const name = String(input.name == null ? (before ? before.name : '') : input.name).trim().replace(/\s+/g, ' ').slice(0, 60);
    if (!name) return { error: 'Give the connection a name' };
    if (others.some((o) => o.name.toLowerCase() === name.toLowerCase())) return { error: `There is already a connection called "${name}"` };
    const hosts = input.hosts == null && before ? before.hosts : parseHosts(input.hosts);
    if (!hosts.length) return { error: 'Say where the credentials may be sent: the service\'s address, for example api.example.com' };
    const rawFields = Array.isArray(input.fields) ? input.fields : (before ? null : []);
    let fields;
    if (rawFields === null) fields = before.fields;
    else {
        if (!rawFields.length) return { error: 'Add at least one credential' };
        if (rawFields.length > MAX_FIELDS) return { error: `At most ${MAX_FIELDS} credentials per connection` };
        fields = [];
        for (const f of rawFields) {
            const prev = before && f && f.id ? (before.fields || []).find((x) => x.id === f.id) : null;
            const c = cleanField(f, prev);
            if (!c) continue;
            if (c.error) return { error: c.error };
            fields.push(c);
        }
        if (!fields.length) return { error: 'Add at least one credential' };
        if (fields.filter((f) => f.placement === 'bearer' || f.placement === 'basic').length > 1) return { error: 'Only one credential can go into the Authorization header (bearer or basic)' };
    }
    return {
        value: {
            id: (before && before.id) || crypto.randomBytes(8).toString('hex'),
            name,
            description: String(input.description == null ? (before ? before.description : '') : input.description).trim().slice(0, 1200),
            hosts,
            fields,
            enabled: input.enabled == null ? (before ? before.enabled !== false : true) : input.enabled !== false,
            createdAt: (before && before.createdAt) || new Date().toISOString(),
            updatedAt: new Date().toISOString(),
        },
    };
}

/** What the page may see: everything but the credential values. */
function publicView(c) {
    return {
        id: c.id, name: c.name, description: c.description || '', hosts: c.hosts || [], enabled: c.enabled !== false,
        createdAt: c.createdAt, updatedAt: c.updatedAt, lastUsedAt: c.lastUsedAt || null, uses: c.uses || 0,
        fields: (c.fields || []).map((f) => {
            let shown = '';
            try { shown = mask(decrypt(f.value)); } catch (_) { shown = '••••'; }
            return { id: f.id, label: f.label || '', placement: f.placement, name: f.name || '', prefix: f.prefix || '', username: f.username || '', masked: shown, hasValue: !!f.value };
        }),
    };
}

async function list(account) { return (await read(account)).map(publicView); }

function create(account, input) {
    return queued(account, async () => {
        const all = await read(account);
        if (all.length >= MAX_CONNECTIONS) return { error: `At most ${MAX_CONNECTIONS} connections` };
        const v = validate(input || {}, null, all);
        if (v.error) return v;
        all.push(v.value);
        await write(account, all);
        return { connection: publicView(v.value) };
    });
}

function update(account, id, input) {
    return queued(account, async () => {
        const all = await read(account);
        const i = all.findIndex((c) => c.id === id);
        if (i < 0) return { error: 'No such connection', status: 404 };
        const v = validate(input || {}, all[i], all.filter((_, j) => j !== i));
        if (v.error) return v;
        v.value.lastUsedAt = all[i].lastUsedAt;
        v.value.uses = all[i].uses;
        all[i] = v.value;
        await write(account, all);
        return { connection: publicView(v.value) };
    });
}

function remove(account, id) {
    return queued(account, async () => {
        const all = await read(account);
        const next = all.filter((c) => c.id !== id);
        if (next.length === all.length) return { error: 'No such connection', status: 404 };
        await write(account, next);
        return { ok: true };
    });
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/** The enabled connection a model means by `ref` (its name, loosely), or null. */
function pick(connections, ref) {
    const on = connections.filter((c) => c.enabled !== false);
    const want = norm(ref);
    if (!want) return null;
    return on.find((c) => norm(c.name) === want)
        || (() => { const part = on.filter((c) => norm(c.name).includes(want) || want.includes(norm(c.name))); return part.length === 1 ? part[0] : null; })();
}

function secretsOf(conn) {
    const out = [];
    for (const f of conn.fields || []) {
        try {
            const v = decrypt(f.value);
            if (v) out.push(v);
            if (f.placement === 'basic') out.push(Buffer.from(`${f.username || ''}:${v}`).toString('base64'));
        } catch (_) { /* unreadable: nothing to add or hide */ }
    }
    return out;
}

/**
 * Put a connection's credentials on a request.
 * @returns {{url, headers, secrets}} or {error}
 */
function apply(conn, { url, headers = {} } = {}) {
    let u;
    try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(String(url)) ? String(url) : `https://${url}`); } catch (_) { return { error: 'the url is not valid' }; }
    if (!/^https?:$/.test(u.protocol)) return { error: 'connections are used with http(s) addresses only' };
    if (!hostAllowed(conn, u.hostname, u.port)) {
        return { error: `The connection "${conn.name}" is only for ${conn.hosts.join(', ')}; its credentials are not sent to ${u.hostname}.` };
    }
    // Credentials do not travel in the clear: a plain-http address of a public
    // host is called over https (an address on the local network stays as given).
    if (u.protocol === 'http:' && !/^(?:\d{1,3}\.){3}\d{1,3}$/.test(u.hostname) && u.hostname.includes('.') && !/\.(?:local|lan|internal|home|test)$/.test(u.hostname) && !u.port) u.protocol = 'https:';
    const out = {};
    for (const [k, v] of Object.entries(headers && typeof headers === 'object' ? headers : {})) out[k] = v;
    const drop = (name) => { for (const k of Object.keys(out)) if (k.toLowerCase() === name.toLowerCase()) delete out[k]; };
    for (const f of conn.fields || []) {
        let value;
        try { value = decrypt(f.value); } catch (_) { return { error: `A credential of "${conn.name}" could not be read; save it again in Settings → Connections.` }; }
        if (f.placement === 'bearer') { drop('authorization'); out.Authorization = `Bearer ${value}`; }
        else if (f.placement === 'basic') { drop('authorization'); out.Authorization = `Basic ${Buffer.from(`${f.username || ''}:${value}`).toString('base64')}`; }
        else if (f.placement === 'header') { drop(f.name); out[f.name] = `${f.prefix || ''}${value}`; }
        else if (f.placement === 'query') u.searchParams.set(f.name, value);
    }
    return { url: u.toString(), headers: out, secrets: secretsOf(conn) };
}

/** Take credential values back out of anything that is shown or kept. */
function redact(value, secrets) {
    const list = (secrets || []).filter((s) => typeof s === 'string' && s.length >= 4).sort((a, b) => b.length - a.length);
    if (!list.length) return value;
    const fix = (s) => {
        let t = s;
        for (const sec of list) {
            if (t.includes(sec)) t = t.split(sec).join('[credential]');
            const enc = encodeURIComponent(sec);
            if (enc !== sec && t.includes(enc)) t = t.split(enc).join('[credential]');
        }
        return t;
    };
    const walk = (v, depth) => {
        if (typeof v === 'string') return fix(v);
        if (!v || typeof v !== 'object' || depth > 12) return v;
        if (Array.isArray(v)) return v.map((x) => walk(x, depth + 1));
        const o = {};
        for (const [k, x] of Object.entries(v)) o[fix(k)] = walk(x, depth + 1);
        return o;
    };
    return walk(value, 0);
}

function noteUse(account, id) {
    return queued(account, async () => {
        const all = await read(account);
        const c = all.find((x) => x.id === id);
        if (!c) return;
        c.lastUsedAt = new Date().toISOString();
        c.uses = (c.uses || 0) + 1;
        await write(account, all);
    }).catch(() => {});
}

/**
 * For a request the model is about to make: the connection to use.
 * `ref` is what the model named; without it, the one enabled connection whose
 * hosts cover the URL is used (so a plain call to a connected service works).
 * @returns {{conn}|{error}|null}  null = no connection involved
 */
async function forRequest(account, { ref, url } = {}) {
    const all = await read(account);
    const on = all.filter((c) => c.enabled !== false);
    if (ref) {
        const conn = pick(all, ref);
        if (conn) return { conn };
        const off = all.find((c) => norm(c.name) === norm(ref) && c.enabled === false);
        if (off) return { error: `The connection "${off.name}" is switched off (Settings → Connections).` };
        return { error: on.length ? `There is no connection called "${ref}". Connections that are on: ${on.map((c) => `${c.name} (${c.hosts.join(', ')})`).join('; ')}.` : 'No connection is set up or switched on (Settings → Connections).' };
    }
    let host = '';
    let port = '';
    try { const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(String(url)) ? String(url) : `https://${url}`); host = u.hostname; port = u.port; } catch (_) { return null; }
    const match = on.filter((c) => hostAllowed(c, host, port));
    return match.length === 1 ? { conn: match[0], automatic: true } : null;
}

/** The first credential of an enabled connection for `host` (for built-in integrations). */
async function secretForHost(account, host) {
    const all = await read(account);
    const conn = all.find((c) => c.enabled !== false && hostAllowed(c, host, ''));
    if (!conn || !(conn.fields || []).length) return null;
    try { return { value: decrypt(conn.fields[0].value), connection: conn.name, id: conn.id }; } catch (_) { return null; }
}

/** Lines for the model: which services are connected and how to call them. */
async function promptLines(account) {
    const on = (await read(account)).filter((c) => c.enabled !== false);
    if (!on.length) return [];
    return on.slice(0, 20).map((c) => `- ${c.name}: ${c.hosts.join(', ')}${c.description ? ` — ${c.description.replace(/\s+/g, ' ').slice(0, 300)}` : ''}`);
}

module.exports = { list, create, update, remove, forRequest, apply, redact, noteUse, secretForHost, promptLines, parseHosts, hostAllowed, pick, validate, publicView, PLACEMENTS };
