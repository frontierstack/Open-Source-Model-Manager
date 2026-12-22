'use strict';
// Compressed delivery of the built JS/CSS (express.static sends it as it is).
// Each file is compressed once, off the main thread, and kept until it changes
// on disk. Only whole-file GET/HEAD requests for text assets under `root` are
// answered here; everything else (ranges, clients that accept no compression,
// other types, missing files) goes on to express.static untouched.
// chat/staticAssets.js and webapp/services/staticAssets.js are the same file: the
// two images share no code.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { promisify } = require('util');

const TEXT_ASSET_RE = /\.(js|mjs|css|svg|json|txt)$/i;
const ENCODERS = {
    br: (buf) => promisify(zlib.brotliCompress)(buf, { params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: 9, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } }),
    gzip: (buf) => promisify(zlib.gzip)(buf, { level: 9 }),
};

/** @param {(req, filePath) => string} cacheControl - the Cache-Control for a file */
function compressedAssets(root, cacheControl) {
    const ready = new Map(); // `${encoding}:${file}` -> { stamp, body: Promise<Buffer> }
    return async (req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next();
        let file;
        try { file = path.join(root, decodeURIComponent(req.path)); } catch (_) { return next(); }
        if (!TEXT_ASSET_RE.test(file) || !file.startsWith(root + path.sep) || /[\\/]\.|\0/.test(file.slice(root.length))) return next();
        res.vary('Accept-Encoding');
        const encoding = !req.headers.range && ['br', 'gzip'].find(e => req.acceptsEncodings(e));
        if (!encoding) return next();
        try {
            const st = await fs.promises.stat(file);
            if (!st.isFile() || st.size < 1024) return next();
            const stamp = `${st.size.toString(16)}-${st.mtimeMs.toString(16)}`;
            const key = `${encoding}:${file}`;
            let entry = ready.get(key);
            if (!entry || entry.stamp !== stamp) {
                entry = { stamp, body: fs.promises.readFile(file).then(ENCODERS[encoding]) };
                ready.set(key, entry);
                entry.body.catch(() => ready.delete(key));
            }
            const body = await entry.body;
            res.set({ 'Cache-Control': cacheControl(req, file), 'ETag': `W/"${stamp}-${encoding}"`, 'Last-Modified': st.mtime.toUTCString() });
            res.type(path.extname(file));
            if (req.fresh) return res.status(304).end();
            res.set({ 'Content-Encoding': encoding, 'Content-Length': body.length });
            res.end(req.method === 'HEAD' ? undefined : body);
        } catch (_) {
            if (!res.headersSent) next(); // gone or unreadable: express.static answers
        }
    };
}

module.exports = { compressedAssets };
