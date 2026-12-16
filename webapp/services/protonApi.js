'use strict';
// Proton account sign-in and the few VPN API calls the web routing needs
// (services/protonVpn.js): SRP login with the account's email + password
// (+ optional two-factor code), token refresh, the server list, and
// registering a WireGuard key. The password is used for the sign-in only and
// is never stored; what is kept afterwards is the session (services/protonVpn.js
// encrypts it at rest).

const crypto = require('crypto');
const https = require('https');
const bcrypt = require('bcryptjs');

const API_HOST = process.env.PROTON_API_HOST || 'account.proton.me';
const API_PREFIX = process.env.PROTON_API_PREFIX === undefined ? '/api' : process.env.PROTON_API_PREFIX;
const APP_VERSION = process.env.PROTON_APP_VERSION || 'web-vpn-settings@5.0.999.999';
const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

class ProtonError extends Error {
    constructor(message, { code, status, details } = {}) {
        super(message);
        this.name = 'ProtonError';
        this.code = code;
        this.status = status;
        this.details = details;
    }
}

/** One JSON request to the Proton API, always straight from this host. */
function request(method, path, { body, session, timeoutMs = 30000, humanVerification } = {}) {
    return new Promise((resolve, reject) => {
        const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
        const headers = {
            'x-pm-appversion': APP_VERSION,
            'User-Agent': USER_AGENT,
            Accept: 'application/vnd.protonmail.v1+json',
        };
        if (data) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = data.length; }
        if (session && session.uid) headers['x-pm-uid'] = session.uid;
        if (session && session.accessToken) headers.Authorization = `Bearer ${session.accessToken}`;
        if (humanVerification && humanVerification.token) {
            // The answer to Proton's human check, solved by the person signing in.
            headers['x-pm-human-verification-token-type'] = String(humanVerification.type || 'captcha');
            headers['x-pm-human-verification-token'] = String(humanVerification.token);
        }
        const req = https.request({ host: API_HOST, path: API_PREFIX + path, method, headers, timeout: timeoutMs }, (res) => {
            const chunks = [];
            res.on('data', d => chunks.push(d));
            res.on('end', () => {
                const text = Buffer.concat(chunks).toString('utf8');
                let json = null;
                try { json = JSON.parse(text); } catch (_) { /* not JSON */ }
                if (res.statusCode >= 200 && res.statusCode < 300 && json && (json.Code === undefined || json.Code === 1000 || json.Code === 1001)) return resolve(json);
                const msg = (json && (json.Error || json.ErrorDescription)) || `HTTP ${res.statusCode}`;
                reject(new ProtonError(msg, { code: json && json.Code, status: res.statusCode, details: json && json.Details }));
            });
        });
        req.on('timeout', () => req.destroy(new ProtonError('Proton did not answer in time', { status: 0 })));
        req.on('error', e => reject(e instanceof ProtonError ? e : new ProtonError(`Could not reach Proton: ${e.message}`, { status: 0 })));
        if (data) req.write(data);
        req.end();
    });
}

// ---------------------------------------------------------------------------
// SRP (Proton's variant: little-endian numbers, 2048-bit group, a hash that is
// four SHA-512 digests in a row, bcrypt as the password stretch)
// ---------------------------------------------------------------------------

const SRP_LEN = 256;

function pmHash(...parts) {
    const buf = Buffer.concat(parts);
    return Buffer.concat([0, 1, 2, 3].map(i => crypto.createHash('sha512').update(buf).update(Buffer.from([i])).digest()));
}

function leToBig(buf) {
    let hex = Buffer.from(buf).reverse().toString('hex');
    return BigInt('0x' + (hex || '0'));
}

function bigToLe(n, len = SRP_LEN) {
    let hex = n.toString(16);
    if (hex.length % 2) hex = '0' + hex;
    const be = Buffer.from(hex, 'hex');
    const out = Buffer.alloc(len);
    Buffer.from(be).reverse().copy(out, 0, 0, Math.min(len, be.length));
    return out;
}

function modPow(base, exp, mod) {
    let result = 1n;
    base %= mod;
    while (exp > 0n) {
        if (exp & 1n) result = (result * base) % mod;
        exp >>= 1n;
        base = (base * base) % mod;
    }
    return result;
}

/** The modulus arrives as a PGP clear-signed message; the body is the base64 value. */
function modulusFromSigned(signed) {
    const m = /-----BEGIN PGP SIGNED MESSAGE-----[\s\S]*?\r?\n\r?\n([\s\S]*?)\r?\n-----BEGIN PGP SIGNATURE-----/.exec(String(signed || ''));
    const b64 = (m ? m[1] : String(signed || '')).trim();
    const buf = Buffer.from(b64, 'base64');
    if (buf.length !== SRP_LEN) throw new ProtonError('Proton sent a sign-in modulus of an unexpected size');
    return buf;
}

function hashPassword(password, salt, modulus, version) {
    if (version !== 3 && version !== 4) throw new ProtonError(`This account uses an old sign-in version (${version}) that is not supported here. Sign in once at account.proton.me to update it.`);
    const raw = Buffer.concat([salt, Buffer.from('proton')]).subarray(0, 16);
    const bsalt = '$2y$10$' + bcrypt.encodeBase64(raw, 16).slice(0, 22);
    const hashed = bcrypt.hashSync(password, bsalt);
    return pmHash(Buffer.from(hashed, 'utf8'), modulus);
}

function srpProofs({ password, salt, modulus, serverEphemeral, version }) {
    const N = leToBig(modulus);
    const g = 2n;
    const B = leToBig(serverEphemeral);
    if (B % N === 0n) throw new ProtonError('Proton sent an invalid sign-in value');
    const k = leToBig(pmHash(bigToLe(g), modulus));
    const x = leToBig(hashPassword(password, salt, modulus, version));
    const v = modPow(g, x, N);
    let a, A, u;
    do {
        a = leToBig(crypto.randomBytes(SRP_LEN)) % (N - 1n);
        A = modPow(g, a, N);
        u = leToBig(pmHash(bigToLe(A), bigToLe(B)));
    } while (a < 2n || A === 0n || u === 0n);
    let base = (B - (k * v) % N) % N;
    if (base < 0n) base += N;
    const S = modPow(base, a + u * x, N);
    const K = bigToLe(S);
    const M = pmHash(bigToLe(A), bigToLe(B), K);
    const expected = pmHash(bigToLe(A), M, K);
    return { clientEphemeral: bigToLe(A), clientProof: M, expectedServerProof: expected };
}

// ---------------------------------------------------------------------------
// Sign-in
// ---------------------------------------------------------------------------

function friendlyAuthError(e) {
    if (!(e instanceof ProtonError)) return e;
    if (e.code === 9001) {
        const d = e.details || {};
        const captcha = (d.HumanVerificationMethods || []).includes('captcha') && d.HumanVerificationToken;
        return new ProtonError(captcha
            ? 'Proton asks for a human check before this sign-in. Complete the CAPTCHA below.'
            : 'Proton asks for a human check this page cannot show (email or SMS code). Sign in once at account.proton.me and try again, or paste a WireGuard configuration instead.',
        { code: 9001, status: e.status, details: { captchaToken: captcha || null, methods: d.HumanVerificationMethods || [] } });
    }
    if (e.code === 8002) return new ProtonError('Proton did not accept that email and password.', { code: e.code, status: e.status });
    if (e.code === 5003) return new ProtonError('Proton rejected this client version. Set PROTON_APP_VERSION to a current one, or paste a WireGuard configuration instead.', { code: e.code, status: e.status });
    return e;
}

/**
 * Sign in. Resolves { session:{uid, accessToken, refreshToken}, needsTwoFactor }.
 * With `twoFactorCode` the second step is done here too.
 */
async function login({ username, password, twoFactorCode, humanVerification }) {
    username = String(username || '').trim();
    if (!username || !password) throw new ProtonError('Enter the Proton account email and password.');
    try {
        // The web API hands out an anonymous session first; the sign-in runs inside it.
        const anon = await request('POST', '/auth/v4/sessions', { body: {} });
        const pre = { uid: anon.UID, accessToken: anon.AccessToken };
        const info = await request('POST', '/core/v4/auth/info', { session: pre, humanVerification, body: { Username: username } });
        const modulus = modulusFromSigned(info.Modulus);
        const proofs = srpProofs({
            password: String(password),
            salt: Buffer.from(info.Salt, 'base64'),
            modulus,
            serverEphemeral: Buffer.from(info.ServerEphemeral, 'base64'),
            version: info.Version,
        });
        const auth = await request('POST', '/core/v4/auth', {
            session: pre, humanVerification,
            body: {
                Username: username,
                ClientEphemeral: proofs.clientEphemeral.toString('base64'),
                ClientProof: proofs.clientProof.toString('base64'),
                SRPSession: info.SRPSession,
                PersistentCookies: 0,
            },
        });
        const serverProof = Buffer.from(String(auth.ServerProof || ''), 'base64');
        if (serverProof.length !== proofs.expectedServerProof.length || !crypto.timingSafeEqual(serverProof, proofs.expectedServerProof)) {
            throw new ProtonError('The sign-in answer could not be verified as coming from Proton.');
        }
        const session = { uid: auth.UID || anon.UID, accessToken: auth.AccessToken, refreshToken: auth.RefreshToken };
        const twoFa = auth['2FA'] || {};
        let needsTwoFactor = !!(twoFa.Enabled && (twoFa.Enabled & 1));
        if (twoFa.Enabled && !(twoFa.Enabled & 1)) {
            throw new ProtonError('This account signs in with a security key only. Paste a WireGuard configuration instead.');
        }
        if (needsTwoFactor && twoFactorCode) {
            await request('POST', '/core/v4/auth/2fa', { session, body: { TwoFactorCode: String(twoFactorCode).replace(/\s+/g, '') } });
            needsTwoFactor = false;
        }
        return { session, needsTwoFactor };
    } catch (e) { throw friendlyAuthError(e); }
}

async function submitTwoFactor(session, code) {
    await request('POST', '/core/v4/auth/2fa', { session, body: { TwoFactorCode: String(code || '').replace(/\s+/g, '') } });
}

async function refresh(session) {
    const r = await request('POST', '/auth/v4/refresh', {
        session: { uid: session.uid },
        body: { ResponseType: 'token', GrantType: 'refresh_token', RefreshToken: session.refreshToken, RedirectURI: 'https://protonmail.com' },
    });
    return { uid: r.UID || session.uid, accessToken: r.AccessToken, refreshToken: r.RefreshToken || session.refreshToken };
}

async function logout(session) {
    try { await request('DELETE', '/core/v4/auth', { session, timeoutMs: 10000 }); } catch (_) { /* best effort */ }
}

// ---------------------------------------------------------------------------
// Human check (CAPTCHA). Proton's CAPTCHA page only lets Proton's own sites
// frame it, so the admin page cannot show it straight from Proton. The server
// relays Proton's page instead (the same thing a desktop client's web view
// does): the person signing in solves it in the admin page, and the answer is
// sent with the next sign-in request. Nothing here solves or skips the check.
// ---------------------------------------------------------------------------

const CAPTCHA_HOST = process.env.PROTON_CAPTCHA_HOST || 'verify-api.proton.me';
const CAPTCHA_TOKEN_RE = /^[A-Za-z0-9_-]{8,128}$/;

function rawGet(host, path, { headers = {}, timeoutMs = 20000 } = {}) {
    return new Promise((resolve, reject) => {
        const req = https.request({ host, path, method: 'GET', timeout: timeoutMs, headers: { 'User-Agent': USER_AGENT, ...headers } }, resolve);
        req.on('timeout', () => req.destroy(new ProtonError('Proton did not answer in time', { status: 0 })));
        req.on('error', e => reject(e instanceof ProtonError ? e : new ProtonError(`Could not reach Proton: ${e.message}`, { status: 0 })));
        req.end();
    });
}

/** Proton's CAPTCHA wrapper page for a human-verification token, as HTML text. */
async function captchaPage(token) {
    if (!CAPTCHA_TOKEN_RE.test(String(token || ''))) throw new ProtonError('That is not a Proton verification token.');
    const res = await rawGet(API_HOST, `${API_PREFIX}/core/v4/captcha?Token=${encodeURIComponent(token)}&ForceWebMessaging=1`, { headers: { 'x-pm-appversion': APP_VERSION, Accept: 'text/html' } });
    const chunks = [];
    for await (const c of res) chunks.push(c);
    const html = Buffer.concat(chunks).toString('utf8');
    if (res.statusCode !== 200 || !/pm_captcha/.test(html)) throw new ProtonError(`Proton did not return its CAPTCHA page (HTTP ${res.statusCode}).`, { status: res.statusCode });
    return html;
}

/** One file of the CAPTCHA itself (script, picture, challenge data): the upstream response stream. */
function captchaAsset(pathAndQuery, reqHeaders = {}) {
    if (!/^\/captcha\/v1\//.test(pathAndQuery) || /\.\.|[\r\n]/.test(pathAndQuery)) return Promise.reject(new ProtonError('Not a CAPTCHA path.'));
    const headers = { Accept: reqHeaders.accept || '*/*', Referer: `https://${CAPTCHA_HOST}/captcha/v1/assets/` };
    if (reqHeaders['accept-language']) headers['Accept-Language'] = reqHeaders['accept-language'];
    return rawGet(CAPTCHA_HOST, pathAndQuery, { headers });
}

// ---------------------------------------------------------------------------
// VPN
// ---------------------------------------------------------------------------

const vpnInfo = (session) => request('GET', '/vpn/v2', { session });
const logicals = (session) => request('GET', '/vpn/v1/logicals?SecureCoreFilter=all', { session, timeoutMs: 60000 });

/**
 * A new WireGuard identity. Proton registers an Ed25519 public key; the
 * WireGuard private key is the X25519 form of the same secret.
 */
function newWireguardKey() {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const seed = privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32);
    const h = crypto.createHash('sha512').update(seed).digest().subarray(0, 32);
    h[0] &= 248; h[31] &= 127; h[31] |= 64;
    const spki = publicKey.export({ format: 'der', type: 'spki' });
    return {
        publicKeyPem: `-----BEGIN PUBLIC KEY-----\n${spki.toString('base64')}\n-----END PUBLIC KEY-----`,
        wireguardPrivateKey: Buffer.from(h).toString('base64'),
    };
}

/** Register the key. `persistent` keys show up under WireGuard configurations in the account. */
function registerKey(session, { publicKeyPem, deviceName, persistent = true, features }) {
    const body = { ClientPublicKey: publicKeyPem, ClientPublicKeyMode: 'EC', Features: features || {} };
    if (persistent) { body.Mode = 'persistent'; body.DeviceName = deviceName || 'Model server'; }
    else { body.Mode = 'session'; body.Duration = '10080 min'; }
    return request('POST', '/vpn/v1/certificate', { session, body });
}

module.exports = {
    ProtonError, request, login, submitTwoFactor, captchaPage, captchaAsset, refresh, logout, vpnInfo, logicals, newWireguardKey, registerKey,
    _internals: { pmHash, leToBig, bigToLe, modPow, modulusFromSigned, hashPassword, srpProofs },
};
