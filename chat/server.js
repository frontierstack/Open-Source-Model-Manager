const express = require('express');
const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { createProxyMiddleware } = require('http-proxy-middleware');
const { compressedAssets } = require('./staticAssets');

const app = express();

// Configuration
const PORT = process.env.PORT || 3002;
// Prefer the sibling service name over host.docker.internal — it's a direct
// Docker DNS lookup on the shared compose network, doesn't depend on the
// host-gateway mapping being intact (which gets corrupted when dockerd is
// reloaded, e.g. during the gVisor runtime install).
const WEBAPP_URL = process.env.WEBAPP_URL || 'https://webapp:3001';

// Sign-in lives in the webapp alone: the session cookie passes through with every
// proxied request. (This server used to open the same session files as well,
// for nothing it read, and one unreadable file took the whole process down.)

// Note: We intentionally DO NOT use express.json() or express.urlencoded() here
// because it would consume the request body before the proxy can forward it.
// All API requests are proxied to the main webapp which handles body parsing.

// Build stamp from the bundle's mtime: the page asks for its assets with ?v=<stamp>,
// so browsers refetch after each rebuild, regardless of any aggressive HTTP caching.
const INDEX_HTML_PATH = path.join(__dirname, 'public', 'index.html');
const BUNDLE_PATH = path.join(__dirname, 'public', 'bundle.js');
const STYLES_PATH = path.join(__dirname, 'public', 'styles.css');
function assetVersion() {
    try {
        const b = fs.statSync(BUNDLE_PATH).mtimeMs;
        const s = fs.existsSync(STYLES_PATH) ? fs.statSync(STYLES_PATH).mtimeMs : 0;
        return String(Math.floor(Math.max(b, s)));
    } catch { return String(Date.now()); }
}
// With the current stamp (or a content hash in its name) a file can be kept for
// good; asked for in any other way it is checked on every load.
const assetCacheControl = (req, filePath) => (req.query.v === assetVersion() || /\.[0-9a-f]{16,}\.(js|mjs|css)$/.test(filePath)
    ? 'public, max-age=31536000, immutable' : 'no-cache, must-revalidate');

// Serve static files (no-cache on unstamped JS/CSS so rebuilds are picked up immediately).
// `index: false` disables express.static's default behavior of serving
// public/index.html for `/`, so our custom handler below (which rewrites
// bundle/styles URLs with a cache-bust stamp) always runs for HTML requests.
// No other page may show the chat in a frame (a live app is the same site on another port).
app.use((req, res, next) => { res.setHeader('X-Frame-Options', 'SAMEORIGIN'); res.setHeader('Content-Security-Policy', "frame-ancestors 'self'"); next(); });
app.use(compressedAssets(path.join(__dirname, 'public'), assetCacheControl));
app.use(express.static(path.join(__dirname, 'public'), {
    index: false,
    setHeaders: (res, filePath) => {
        if (/\.(js|mjs|css)$/.test(filePath)) res.setHeader('Cache-Control', assetCacheControl(res.req, filePath));
    },
}));

// A tab from before an update asks for a chunk that is gone: say so, instead of
// answering with the page below, which the browser would try to run as a script.
app.use('/chunks', (req, res) => res.status(404).end());

// Proxy all /api/* requests to the main webapp
const apiProxy = createProxyMiddleware({
    target: WEBAPP_URL,
    changeOrigin: true,
    secure: false, // Allow self-signed certs
    ws: true, // Proxy WebSocket connections
    proxyTimeout: 0,   // Disable proxy read timeout — let the backend stream as long as it needs
    timeout: 0,        // Disable socket idle timeout on the proxy side
    onProxyReq: (proxyReq, req, res) => {
        // Forward session cookie
        if (req.headers.cookie) {
            proxyReq.setHeader('Cookie', req.headers.cookie);
        }
        // The proxy library does not notice a browser that leaves after its
        // request was sent, so every closed tab left its event feed open on the
        // webapp for good. Reads only: a chat turn (POST) goes on in the background.
        if (req.method === 'GET') {
            res.on('close', () => { if (!res.writableFinished) proxyReq.destroy(); });
        }
    },
    onProxyRes: (proxyRes, req, res) => {
        // Handle CORS for streaming responses
        proxyRes.headers['Access-Control-Allow-Origin'] = '*';
        // The webapp went away mid-answer (a restart): cut the browser off too,
        // or it waits for the rest forever.
        proxyRes.on('close', () => { if (!proxyRes.complete) res.destroy(); });
    },
    onError: (err, req, res) => {
        console.error(`[proxy] ${req.method} ${req.url} -> ${err.code || err.message}`);
        // For a WebSocket this is the bare socket, not a response: calling
        // status() on it threw and took this server down whenever the webapp restarted.
        if (typeof res.status !== 'function') return res.destroy();
        if (!res.headersSent) {
            // Include the error code so the browser devtools show something
            // useful instead of a bare 502. Most 502s during development are
            // caused by the webapp container restarting during a rebuild;
            // the frontend should simply retry the request.
            res.status(502).json({
                error: 'Backend service unavailable',
                code: err.code || 'PROXY_ERROR',
                retryable: true
            });
        }
    },
});

// Apply proxy to all API routes. 502s still happen momentarily when the
// webapp container restarts during a dev rebuild, but the client should
// see a clearer error and the browser's Retry behaviour (or a page
// reload) recovers immediately once the target is back up.
app.use('/api', apiProxy);

// Health check endpoint
app.get('/health', (req, res) => {
    res.json({ status: 'ok', service: 'chat-webapp' });
});

// Serve React app for all other routes — rewrite bundle/styles URLs with a
// version query string so the browser is forced to pull the latest build.
app.get('*', (req, res) => {
    try {
        const v = assetVersion();
        const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8')
            .replace(/\/bundle\.js(\?[^"']*)?/g, `/bundle.js?v=${v}`)
            .replace(/\/styles\.css(\?[^"']*)?/g, `/styles.css?v=${v}`);
        res.setHeader('Content-Type', 'text/html; charset=UTF-8');
        res.setHeader('Cache-Control', 'no-cache, must-revalidate');
        res.send(html);
    } catch (err) {
        res.sendFile(INDEX_HTML_PATH);
    }
});

// Start server with HTTPS
const startServer = () => {
    const certPath = path.join(__dirname, 'certs');
    const keyFile = path.join(certPath, 'server.key');
    const certFile = path.join(certPath, 'server.crt');

    // Generate self-signed certs if they don't exist
    if (!fs.existsSync(keyFile) || !fs.existsSync(certFile)) {
        console.log('Generating self-signed SSL certificates...');
        const { execSync } = require('child_process');
        fs.mkdirSync(certPath, { recursive: true });

        try {
            // A CN-only certificate has no Subject Alternative Name, and every
            // modern browser rejects those outright — so the emergency cert
            // must carry SANs for localhost plus whatever addresses this host
            // actually answers on, or the UI is unreachable over the LAN.
            const os = require('os');
            const sans = ['DNS:localhost', 'DNS:host.docker.internal', 'IP:127.0.0.1'];
            for (const list of Object.values(os.networkInterfaces() || {})) {
                for (const ni of list || []) {
                    if (ni.family === 'IPv4' && !ni.internal && !sans.includes(`IP:${ni.address}`)) {
                        sans.push(`IP:${ni.address}`);
                    }
                }
            }
            execSync(`openssl req -x509 -newkey rsa:4096 -keyout ${keyFile} -out ${certFile} -days 365 -nodes -subj "/CN=localhost" -addext "subjectAltName=${sans.join(',')}"`, {
                stdio: 'pipe'
            });
            console.log(`SSL certificates generated successfully (SAN: ${sans.join(',')})`);
        } catch (error) {
            console.error('Failed to generate SSL certificates:', error.message);
            console.log('Falling back to HTTP...');

            const httpServer = http.createServer(app);
            httpServer.listen(PORT, '0.0.0.0', () => {
                console.log(`Chat webapp running on http://localhost:${PORT}`);
            });
            return;
        }
    }

    const httpsOptions = {
        key: fs.readFileSync(keyFile),
        cert: fs.readFileSync(certFile),
    };

    const server = https.createServer(httpsOptions, app);

    server.listen(PORT, '0.0.0.0', () => {
        // Bound on 0.0.0.0 — reachable at localhost AND at this host's own
        // addresses. Logged explicitly because "localhost" alone made LAN
        // access look unsupported.
        console.log(`Chat webapp listening on 0.0.0.0:${PORT} — https://localhost:${PORT}`);
    });

    // Handle WebSocket upgrade
    server.on('upgrade', (req, socket, head) => {
        apiProxy.upgrade(req, socket, head);
    });
};

startServer();
