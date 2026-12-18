'use strict';
// A small DNS server for the sandbox network. Containers there have no path
// to the internet of their own, so their resolver is this: it answers every
// question through the routed lookup (services/routedDns.js — Tor, then
// Proton VPN, this server's resolver last), so a script's gethostbyname() or
// dig leaves the same way its HTTP requests do.
//
// Names that are not on the public internet (container names, *.local …) are
// answered "no such name" unless the admin allowed internal network access.

const net = require('net');
const dgram = require('dgram');
const wire = require('./dnsWire');
const routedDns = require('./routedDns');

const PORT = parseInt(process.env.SANDBOX_DNS_PORT || '53', 10);
const MAX_INFLIGHT = 200;

let udp = null;
let tcp = null;
let boundTo = null;
let allowInternal = () => false;
let inflight = 0;
const stats = { queries: 0, answered: 0, failed: 0, refusedInternal: 0, dropped: 0 };

function log(msg) { console.log(`[dns-forwarder] ${msg}`); }

async function answer(query) {
    stats.queries++;
    const q = wire.questionOf(query);
    if (!q || (query.readUInt16BE(2) & 0x8000)) return wire.emptyReply(query, 1);        // FORMERR
    try {
        if (!routedDns.isPublicName(q.name) && !allowInternal()) {
            stats.refusedInternal++;
            return wire.emptyReply(query, 3);                                           // NXDOMAIN
        }
        const r = await routedDns.exchange(query);
        stats.answered++;
        return r.response;
    } catch (e) {
        stats.failed++;
        // A name that may not be looked up from here reads as refused; anything
        // else as a server failure (the client may retry).
        return wire.emptyReply(query, e && e.code === 'ENOROUTE' ? 5 : 2);
    }
}

/** The largest UDP answer the asker takes: its EDNS size, or the classic 512. */
function udpLimit(query) {
    try {
        if (query.readUInt16BE(10) < 1) return 512;
        // The OPT record is the last one; its CLASS field carries the size.
        const tail = query.slice(query.length - 11);
        if (tail[0] === 0 && tail.readUInt16BE(1) === 41) return Math.max(512, Math.min(4096, tail.readUInt16BE(3)));
    } catch (_) {}
    return 512;
}

function onUdp(msg, rinfo) {
    if (msg.length < 12) return;
    if (inflight >= MAX_INFLIGHT) { stats.dropped++; return; }
    inflight++;
    answer(msg).then((response) => {
        let out = response;
        if (out.length > udpLimit(msg)) {
            // Too big for a datagram: say so, the client asks again over TCP.
            out = wire.emptyReply(msg, 0);
            out.writeUInt16BE(out.readUInt16BE(2) | 0x0200, 2);
        }
        try { udp.send(out, rinfo.port, rinfo.address); } catch (_) {}
    }).catch(() => {}).finally(() => { inflight--; });
}

function onTcp(sock) {
    let buf = Buffer.alloc(0);
    sock.setTimeout(15000, () => sock.destroy());
    sock.on('error', () => {});
    sock.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        if (buf.length > 70000) return sock.destroy();
        while (buf.length >= 2) {
            const len = buf.readUInt16BE(0);
            if (buf.length < 2 + len) break;
            const query = buf.slice(2, 2 + len);
            buf = buf.slice(2 + len);
            if (query.length < 12) continue;
            if (inflight >= MAX_INFLIGHT) { stats.dropped++; continue; }
            inflight++;
            answer(query).then((response) => {
                const head = Buffer.alloc(2);
                head.writeUInt16BE(response.length);
                try { sock.write(Buffer.concat([head, response])); } catch (_) {}
            }).catch(() => {}).finally(() => { inflight--; });
        }
    });
}

function stop() {
    try { if (udp) udp.close(); } catch (_) {}
    try { if (tcp) tcp.close(); } catch (_) {}
    udp = null; tcp = null; boundTo = null;
}

/**
 * Listen on address:53 (UDP and TCP). Resolves the address it serves on.
 * Calling it again with the same address is a no-op; with another one the
 * listener moves.
 */
async function start({ address, allowInternal: allow } = {}) {
    if (typeof allow === 'function') allowInternal = allow;
    if (!address) throw new Error('dns forwarder: no address to listen on');
    if (boundTo === address && udp && tcp) return address;
    stop();
    const u = dgram.createSocket(net.isIPv6(address) ? 'udp6' : 'udp4');
    const t = net.createServer(onTcp);
    await new Promise((resolve, reject) => {
        u.once('error', reject);
        u.bind(PORT, address, () => { u.removeListener('error', reject); resolve(); });
    });
    try {
        await new Promise((resolve, reject) => {
            t.once('error', reject);
            t.listen(PORT, address, () => { t.removeListener('error', reject); resolve(); });
        });
    } catch (e) { try { u.close(); } catch (_) {} throw e; }
    u.on('message', onUdp);
    u.on('error', (e) => log(`udp: ${e.message}`));
    t.on('error', (e) => log(`tcp: ${e.message}`));
    udp = u; tcp = t; boundTo = address;
    log(`answering the sandbox network on ${address}:${PORT} (lookups go through the web routing)`);
    return address;
}

function status() { return { listening: !!(udp && tcp), address: boundTo, port: PORT, stats: { ...stats } }; }

module.exports = { start, stop, status, _answer: answer };
