'use strict';
// The sandbox network: a Docker network with no route to the internet.
//
// Tool containers (sandboxed skills, the browser agent) used to sit on the
// ordinary project network. Their HTTP clients go through the egress proxy —
// and so through Tor / Proton VPN — but anything that opens a socket itself
// (a script's socket.connect, a DNS lookup, a client that ignores the proxy
// setting) went straight out from this server's own address.
//
// While a private route is switched on, those containers join this network
// instead. It is `internal` (Docker gives it no gateway to the outside), and
// this server is attached to it, so the only things a container can reach are
//   - the egress proxy   (services/egressProxy.js, routed)
//   - the DNS forwarder  (services/dnsForwarder.js, routed)
// Everything else has nowhere to go.
//
// With Tor and Proton VPN both off there is nothing to protect, and the
// containers stay on the project network as before. SANDBOX_NET_ISOLATION=0
// turns the feature off.

const os = require('os');
const Docker = require('dockerode');
const webRoute = require('./webRoute');
const dnsForwarder = require('./dnsForwarder');

const docker = new Docker({ socketPath: '/var/run/docker.sock' });
const PROJECT = process.env.COMPOSE_PROJECT_NAME || 'modelserver';
const NAME = process.env.SANDBOX_NETWORK_NAME || `${PROJECT}_sandbox`;
const RECHECK_MS = 60000;
const RETRY_AFTER_FAIL_MS = 30000;

let state = null;            // { name, selfIp, subnet, checkedAt }
let pending = null;
let lastError = '';
let lastFailAt = 0;
let allowInternal = () => false;

function log(msg) { console.log(`[sandbox-net] ${msg}`); }

function enabled() { return process.env.SANDBOX_NET_ISOLATION !== '0'; }

/** Should tool containers be kept off the internet right now? */
function wanted() {
    if (!enabled()) return false;
    try { return webRoute.privateRoutes().length > 0; } catch (_) { return false; }
}

async function findNetwork() {
    const list = await docker.listNetworks({ filters: JSON.stringify({ name: [NAME] }) });
    return (list || []).find(n => n.Name === NAME) || null;
}

async function setUp() {
    let info = await findNetwork();
    if (info && !info.Internal) {
        // A network of this name that can reach the internet is not ours to use.
        throw new Error(`Docker network ${NAME} exists but is not internal`);
    }
    if (!info) {
        await docker.createNetwork({
            Name: NAME, Driver: 'bridge', Internal: true, CheckDuplicate: true,
            Labels: { 'modelserver.role': 'sandbox-net' },
        });
        log(`created Docker network ${NAME} (internal: no route to the internet)`);
    }
    const net = docker.getNetwork(NAME);
    const self = os.hostname();
    const read = async () => {
        const c = await docker.getContainer(self).inspect();
        const n = c.NetworkSettings && c.NetworkSettings.Networks && c.NetworkSettings.Networks[NAME];
        return n && n.IPAddress ? n.IPAddress : '';
    };
    let selfIp = await read();
    if (!selfIp) {
        try { await net.connect({ Container: self }); }
        catch (e) { if (!/already exists|already attached/i.test(String(e && e.message))) throw e; }
        for (let i = 0; i < 20 && !selfIp; i++) { selfIp = await read(); if (!selfIp) await new Promise(r => setTimeout(r, 100)); }
        if (!selfIp) throw new Error(`this server could not join ${NAME}`);
        log(`this server joined ${NAME} as ${selfIp}`);
    }
    info = await net.inspect();
    const subnet = info && info.IPAM && info.IPAM.Config && info.IPAM.Config[0] && info.IPAM.Config[0].Subnet;
    await dnsForwarder.start({ address: selfIp, allowInternal });
    return { name: NAME, selfIp, subnet: subnet || '', checkedAt: Date.now() };
}

/**
 * The network tool containers must use right now: { name, selfIp } — or null
 * when isolation is not wanted (no private route is on) or could not be set
 * up (logged; the containers then use the project network as before).
 */
async function current() {
    if (!wanted()) return null;
    if (state && Date.now() - state.checkedAt < RECHECK_MS) return state;
    if (!state && lastFailAt && Date.now() - lastFailAt < RETRY_AFTER_FAIL_MS) return null;
    if (!pending) {
        pending = setUp().then((s) => { state = s; lastError = ''; lastFailAt = 0; return s; }, (e) => {
            lastError = String(e && e.message || e).slice(0, 300);
            lastFailAt = Date.now();
            state = null;
            log(`NOT ISOLATED — tool containers stay on the project network, where a raw socket leaves from this server's own address: ${lastError}`);
            return null;
        }).finally(() => { pending = null; });
    }
    return pending;
}

function init({ allowInternal: allow } = {}) {
    if (typeof allow === 'function') allowInternal = allow;
    if (wanted()) current().catch(() => {});
}

function status() {
    return {
        enabled: enabled(),
        wanted: wanted(),
        active: !!(state && wanted()),
        network: NAME,
        address: state ? state.selfIp : null,
        subnet: state ? state.subnet : null,
        error: lastError || null,
        dns: dnsForwarder.status(),
    };
}

module.exports = { init, current, wanted, status, NAME };
