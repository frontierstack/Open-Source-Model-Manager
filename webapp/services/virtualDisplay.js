'use strict';
// A virtual screen (Xvfb) for the real Google Chrome, plus where that Chrome is.
//
// Sites refuse automated browsers by what they are, not by what they claim: a
// headless build, Playwright's test build of Chromium, no window metrics.
// Measured 2026-12-24 on this server: the installed Google Chrome in a normal
// window read Zillow, Realtor, Lowe's, Yelp and Yellow Pages, all of which
// refused the headless test build. A window needs a screen; this is it.
//
// An earlier version started Xvfb once with its output thrown away; it died
// unnoticed and every launch then failed. Here the socket is checked before
// each use, a dead server is started again on the SAME number (the web engine
// keeps DISPLAY from its own start), and without a screen the callers fall
// back to the headless browsers.

const fs = require('fs');
const net = require('net');
const { spawn } = require('child_process');

const NUMBER = parseInt(process.env.VIRTUAL_DISPLAY, 10) || 88;
const SOCKET = `/tmp/.X11-unix/X${NUMBER}`;
const LOCK = `/tmp/.X${NUMBER}-lock`;
const CHROME_PATHS = [process.env.GOOGLE_CHROME_PATH, '/opt/google/chrome/chrome', '/usr/bin/google-chrome-stable'];
const DISABLED = process.env.REAL_BROWSER === '0';

let proc = null;
let starting = null;
let retryAt = 0;
let failures = 0;
let chrome;

function chromePath() {
    if (chrome === undefined) chrome = CHROME_PATHS.find((p) => { try { return p && fs.statSync(p).isFile(); } catch (_) { return false; } }) || null;
    return DISABLED ? null : chrome;
}

function socketAnswers() {
    return new Promise((resolve) => {
        if (!fs.existsSync(SOCKET)) return resolve(false);
        const s = net.connect(SOCKET);
        const end = (v) => { s.destroy(); resolve(v); };
        s.setTimeout(1000, () => end(false));
        s.once('connect', () => end(true));
        s.once('error', () => end(false));
    });
}

async function start() {
    // Another process of this container may already run it (a test script).
    if (await socketAnswers()) return `:${NUMBER}`;
    if (proc && proc.exitCode === null) { try { proc.kill('SIGKILL'); } catch (_) { /* gone */ } }
    // Left over from a container restart: the lock names a process that is gone.
    for (const f of [LOCK, SOCKET]) { try { fs.unlinkSync(f); } catch (_) { /* none */ } }
    try { fs.mkdirSync('/tmp/.X11-unix', { recursive: true, mode: 0o1777 }); } catch (_) { /* exists */ }
    let err = '';
    const p = spawn('Xvfb', [`:${NUMBER}`, '-screen', '0', '1920x1080x24', '-nolisten', 'tcp', '-nolisten', 'local', '-ac', '-noreset'], { stdio: ['ignore', 'ignore', 'pipe'] });
    proc = p;
    p.stderr.on('data', (d) => { err = (err + d).slice(-600); });
    p.on('error', (e) => { err = e.message; });
    p.on('exit', (code, sig) => { if (proc === p) { proc = null; console.warn(`[VirtualDisplay] Xvfb ended (code ${code}, signal ${sig}); it starts again with the next page`); } });
    for (let i = 0; i < 60; i++) {
        if (await socketAnswers()) { console.log(`[VirtualDisplay] screen :${NUMBER} ready for ${chromePath()}`); return `:${NUMBER}`; }
        if (p.exitCode !== null || (!p.pid && err)) break;
        await new Promise((r) => setTimeout(r, 50));
    }
    try { p.kill('SIGKILL'); } catch (_) { /* gone */ }
    throw new Error(`Xvfb did not start: ${err.trim().split('\n').pop() || 'no answer on its socket'}`);
}

/** ":88" once a window can open there, or null (no Chrome, no Xvfb, or it keeps failing). */
async function ensure() {
    if (!chromePath() || Date.now() < retryAt) return null;
    if (await socketAnswers()) return `:${NUMBER}`;
    if (!starting) {
        starting = start().then((d) => { failures = 0; return d; }, (e) => {
            failures++;
            retryAt = Date.now() + Math.min(10 * 60 * 1000, 15000 * 2 ** Math.min(failures, 5));
            console.warn(`[VirtualDisplay] ${e.message}; using the headless browsers for now`);
            return null;
        }).finally(() => { starting = null; });
    }
    return starting;
}

module.exports = { ensure, chromePath, display: `:${NUMBER}` };
