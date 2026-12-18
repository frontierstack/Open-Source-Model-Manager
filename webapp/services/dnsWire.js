'use strict';
// DNS wire format: build a query, read a response. Pure (no I/O), so the same
// bytes can travel over DNS-over-HTTPS, UDP or TCP. See services/routedDns.js.

const net = require('net');

const TYPES = {
    A: 1, NS: 2, CNAME: 5, SOA: 6, PTR: 12, MX: 15, TXT: 16, AAAA: 28, SRV: 33, NAPTR: 35,
    DS: 43, RRSIG: 46, NSEC: 47, DNSKEY: 48, TLSA: 52, SVCB: 64, HTTPS: 65, SPF: 99, CAA: 257,
};
const TYPE_NAMES = Object.fromEntries(Object.entries(TYPES).map(([k, v]) => [v, k]));
const RCODES = ['NOERROR', 'FORMERR', 'SERVFAIL', 'NXDOMAIN', 'NOTIMP', 'REFUSED', 'YXDOMAIN', 'YXRRSET', 'NXRRSET', 'NOTAUTH', 'NOTZONE'];

function typeCode(t) {
    if (typeof t === 'number') return t;
    const s = String(t || 'A').trim().toUpperCase();
    if (TYPES[s]) return TYPES[s];
    const m = /^TYPE(\d+)$/.exec(s);
    if (m) return Number(m[1]);
    return 0;
}
function typeName(code) { return TYPE_NAMES[code] || `TYPE${code}`; }

/** A domain as the user may write it → the plain ASCII name, or '' when it is not one. */
function cleanName(raw) {
    let s = String(raw == null ? '' : raw).trim();
    if (!s) return '';
    s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');            // scheme
    s = s.replace(/^[^@/\s]*@/, '');                            // user@
    if (s.startsWith('[')) return s.slice(1).replace(/\].*$/, '');   // [v6]:port
    if (net.isIPv6(s)) return s;
    s = s.replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/\.$/, '');
    if (/[^\x00-\x7f]/.test(s)) {
        try { s = new URL(`http://${s}`).hostname; } catch (_) { return ''; }
    }
    s = s.toLowerCase();
    if (net.isIP(s)) return s;
    if (!s || s.length > 253) return '';
    if (!s.split('.').every(l => l.length >= 1 && l.length <= 63 && /^[a-z0-9_*-]+$/.test(l))) return '';
    return s;
}

/** The reverse-lookup name of an IP address (in-addr.arpa / ip6.arpa). */
function ptrName(ip) {
    if (net.isIPv4(ip)) return ip.split('.').reverse().join('.') + '.in-addr.arpa';
    if (net.isIPv6(ip)) {
        const full = expandV6(ip);
        if (!full) return '';
        return full.replace(/:/g, '').split('').reverse().join('.') + '.ip6.arpa';
    }
    return '';
}

function expandV6(ip) {
    let s = String(ip).toLowerCase().replace(/%.*$/, '');
    const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
    if (v4) {
        const p = v4[1].split('.').map(Number);
        s = s.slice(0, -v4[1].length) + ((p[0] << 8) | p[1]).toString(16) + ':' + ((p[2] << 8) | p[3]).toString(16);
    }
    const halves = s.split('::');
    if (halves.length > 2) return '';
    const head = halves[0] ? halves[0].split(':') : [];
    const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
    const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
    if (fill < 0) return '';
    const groups = [...head, ...Array(fill).fill('0'), ...tail];
    if (groups.length !== 8) return '';
    return groups.map(g => g.padStart(4, '0')).join(':');
}

function encodeName(name) {
    const parts = String(name || '').replace(/\.$/, '').split('.').filter(Boolean);
    const bufs = [];
    for (const p of parts) {
        const b = Buffer.from(p, 'latin1');
        if (b.length > 63) throw new Error(`DNS label too long in ${name}`);
        bufs.push(Buffer.from([b.length]), b);
    }
    bufs.push(Buffer.from([0]));
    return Buffer.concat(bufs);
}

/** One question, recursion desired. `id` 0 is what DNS-over-HTTPS asks for (cache friendly). */
function encodeQuery(name, type = 'A', { id = 0, edns = true } = {}) {
    const code = typeCode(type);
    if (!code) throw new Error(`unknown DNS record type "${type}"`);
    const head = Buffer.alloc(12);
    head.writeUInt16BE(id & 0xffff, 0);
    head.writeUInt16BE(0x0100, 2);                 // RD
    head.writeUInt16BE(1, 4);                      // QDCOUNT
    head.writeUInt16BE(edns ? 1 : 0, 10);          // ARCOUNT
    const q = Buffer.alloc(4);
    q.writeUInt16BE(code, 0);
    q.writeUInt16BE(1, 2);                         // IN
    const parts = [head, encodeName(name), q];
    // OPT record: 4096-byte answers, no client subnet is sent.
    if (edns) parts.push(Buffer.from([0, 0, 41, 0x10, 0x00, 0, 0, 0, 0, 0, 0]));
    return Buffer.concat(parts);
}

function readName(buf, offset) {
    const labels = [];
    let pos = offset, end = -1, hops = 0;
    for (;;) {
        if (pos >= buf.length) throw new Error('DNS name runs past the message');
        const len = buf[pos];
        if (len === 0) { pos += 1; break; }
        if ((len & 0xc0) === 0xc0) {
            if (pos + 1 >= buf.length) throw new Error('DNS pointer runs past the message');
            if (end < 0) end = pos + 2;
            pos = ((len & 0x3f) << 8) | buf[pos + 1];
            if (++hops > 40) throw new Error('DNS name pointer loop');
            continue;
        }
        if (len > 63) throw new Error('bad DNS label');
        labels.push(buf.slice(pos + 1, pos + 1 + len).toString('latin1'));
        pos += 1 + len;
    }
    return { name: labels.join('.'), next: end >= 0 ? end : pos };
}

function v6Text(b) {
    const g = [];
    for (let i = 0; i < 16; i += 2) g.push(b.readUInt16BE(i).toString(16));
    // Longest run of zero groups → "::"
    let best = -1, bestLen = 0, cur = -1, curLen = 0;
    g.forEach((x, i) => {
        if (x === '0') { if (cur < 0) { cur = i; curLen = 0; } curLen++; if (curLen > bestLen) { best = cur; bestLen = curLen; } }
        else cur = -1;
    });
    if (bestLen < 2) return g.join(':');
    return `${g.slice(0, best).join(':')}::${g.slice(best + bestLen).join(':')}`;
}

function txtStrings(buf, start, end) {
    const out = [];
    let p = start;
    while (p < end) {
        const l = buf[p];
        out.push(buf.slice(p + 1, Math.min(end, p + 1 + l)).toString('utf8'));
        p += 1 + l;
    }
    return out;
}

function readRdata(buf, type, start, len) {
    const end = start + len;
    try {
        switch (type) {
            case 1: return len === 4 ? { data: [...buf.slice(start, end)].join('.') } : null;
            case 28: return len === 16 ? { data: v6Text(buf.slice(start, end)) } : null;
            case 2: case 5: case 12: return { data: readName(buf, start).name };
            case 15: {
                const exchange = readName(buf, start + 2).name;
                const priority = buf.readUInt16BE(start);
                return { data: `${priority} ${exchange || '.'}`, priority, exchange };
            }
            case 16: case 99: {
                const strings = txtStrings(buf, start, end);
                return { data: strings.join(''), strings };
            }
            case 6: {
                const m = readName(buf, start), r = readName(buf, m.next);
                const p = r.next;
                const soa = { mname: m.name, rname: r.name, serial: buf.readUInt32BE(p), refresh: buf.readUInt32BE(p + 4), retry: buf.readUInt32BE(p + 8), expire: buf.readUInt32BE(p + 12), minimum: buf.readUInt32BE(p + 16) };
                return { data: `${soa.mname} ${soa.rname} ${soa.serial} ${soa.refresh} ${soa.retry} ${soa.expire} ${soa.minimum}`, ...soa };
            }
            case 33: {
                const target = readName(buf, start + 6).name;
                const srv = { priority: buf.readUInt16BE(start), weight: buf.readUInt16BE(start + 2), port: buf.readUInt16BE(start + 4), target };
                return { data: `${srv.priority} ${srv.weight} ${srv.port} ${target || '.'}`, ...srv };
            }
            case 257: {
                const flags = buf[start], tl = buf[start + 1];
                const tag = buf.slice(start + 2, start + 2 + tl).toString('latin1');
                const value = buf.slice(start + 2 + tl, end).toString('utf8');
                return { data: `${flags} ${tag} "${value}"`, flags, tag, value };
            }
            case 64: case 65: {
                const priority = buf.readUInt16BE(start);
                const t = readName(buf, start + 2);
                const params = [];
                let p = t.next;
                const KEYS = ['mandatory', 'alpn', 'no-default-alpn', 'port', 'ipv4hint', 'ech', 'ipv6hint'];
                while (p + 4 <= end) {
                    const key = buf.readUInt16BE(p), l = buf.readUInt16BE(p + 2);
                    const v = buf.slice(p + 4, p + 4 + l);
                    const k = KEYS[key] || `key${key}`;
                    if (key === 1) params.push(`alpn=${txtStrings(v, 0, v.length).join(',')}`);
                    else if (key === 3 && l === 2) params.push(`port=${v.readUInt16BE(0)}`);
                    else if (key === 4) { const a = []; for (let i = 0; i + 4 <= l; i += 4) a.push([...v.slice(i, i + 4)].join('.')); params.push(`ipv4hint=${a.join(',')}`); }
                    else if (key === 6) { const a = []; for (let i = 0; i + 16 <= l; i += 16) a.push(v6Text(v.slice(i, i + 16))); params.push(`ipv6hint=${a.join(',')}`); }
                    else params.push(l ? `${k}=…` : k);
                    p += 4 + l;
                }
                return { data: `${priority} ${t.name || '.'}${params.length ? ' ' + params.join(' ') : ''}`, priority, target: t.name };
            }
            default: return null;
        }
    } catch (_) { return null; }
}

/** Parse a DNS message. Throws on a message that is not one. */
function decodeMessage(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 12) throw new Error('not a DNS message');
    const flags = buf.readUInt16BE(2);
    const counts = [buf.readUInt16BE(4), buf.readUInt16BE(6), buf.readUInt16BE(8), buf.readUInt16BE(10)];
    const msg = {
        id: buf.readUInt16BE(0),
        response: !!(flags & 0x8000),
        truncated: !!(flags & 0x0200),
        authenticated: !!(flags & 0x0020),
        rcode: flags & 0x000f,
        rcodeName: RCODES[flags & 0x000f] || `RCODE${flags & 0x000f}`,
        questions: [], answers: [], authority: [], additional: [],
    };
    let pos = 12;
    for (let i = 0; i < counts[0]; i++) {
        const n = readName(buf, pos);
        if (n.next + 4 > buf.length) throw new Error('DNS question runs past the message');
        msg.questions.push({ name: n.name, type: typeName(buf.readUInt16BE(n.next)), typeCode: buf.readUInt16BE(n.next) });
        pos = n.next + 4;
    }
    const sections = [msg.answers, msg.authority, msg.additional];
    for (let s = 0; s < 3; s++) {
        for (let i = 0; i < counts[s + 1]; i++) {
            if (pos >= buf.length) return msg;                     // truncated message: keep what was read
            const n = readName(buf, pos);
            pos = n.next;
            if (pos + 10 > buf.length) return msg;
            const type = buf.readUInt16BE(pos), ttl = buf.readUInt32BE(pos + 4), len = buf.readUInt16BE(pos + 8);
            pos += 10;
            if (pos + len > buf.length) return msg;
            if (type !== 41) {                                     // OPT is transport, not data
                const rd = readRdata(buf, type, pos, len);
                sections[s].push({ name: n.name, type: typeName(type), typeCode: type, ttl, ...(rd || { data: `\\# ${len} ${buf.slice(pos, pos + len).toString('hex')}` }) });
            }
            pos += len;
        }
    }
    return msg;
}

/** The question of a raw query (the forwarder reads it for its routing decision). */
function questionOf(buf) {
    try {
        if (!Buffer.isBuffer(buf) || buf.length < 17 || buf.readUInt16BE(4) < 1) return null;
        const n = readName(buf, 12);
        if (n.next + 4 > buf.length) return null;
        return { name: n.name.toLowerCase(), typeCode: buf.readUInt16BE(n.next), type: typeName(buf.readUInt16BE(n.next)) };
    } catch (_) { return null; }
}

/** An answerless reply to `query` with the given rcode (3 = NXDOMAIN, 2 = SERVFAIL, 5 = REFUSED). */
function emptyReply(query, rcode) {
    let qEnd = 12;
    try { qEnd = readName(query, 12).next + 4; } catch (_) { qEnd = 12; }
    const hasQ = qEnd > 12 && qEnd <= query.length;
    const out = Buffer.alloc(hasQ ? qEnd : 12);
    if (hasQ) query.copy(out, 0, 0, qEnd);
    else query.copy(out, 0, 0, Math.min(2, query.length));
    const rd = query.length >= 4 ? (query.readUInt16BE(2) & 0x0100) : 0;
    out.writeUInt16BE(0x8080 | rd | (rcode & 0x0f), 2);            // QR, RA
    out.writeUInt16BE(hasQ ? 1 : 0, 4);
    out.writeUInt16BE(0, 6); out.writeUInt16BE(0, 8); out.writeUInt16BE(0, 10);
    return out;
}

module.exports = { TYPES, RCODES, typeCode, typeName, cleanName, ptrName, encodeQuery, decodeMessage, questionOf, emptyReply };
