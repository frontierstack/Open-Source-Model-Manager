import React from 'react';
import { injectSandboxPreview } from '../../utils/sandboxPreview';

// Sandboxed at an OPAQUE origin: deliberately NO allow-same-origin. The
// artifact is served from the app's own origin, so allow-scripts +
// allow-same-origin together would let model-generated code reach the
// parent app, its cookies and storage (the browser even warns it "can
// escape its sandboxing"). With an opaque origin the page's scripts run
// (button handlers, canvas, timers) but cannot touch the app — the real
// security boundary that makes the relaxed artifact CSP safe.
// `allow-downloads` lets Ctrl+S / right-click-save work (Chrome blocks
// it otherwise); `allow-popups-to-escape-sandbox` opens links externally
// with their own origin (Leaflet/Mapbox tiles).
const SANDBOX = 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads';
const MAX_INLINE = 500_000; // longer files are cut at this length when their text is fetched

const usable = (text) => typeof text === 'string' && text.length < MAX_INLINE;
/** False for a page that is too long to inline and has no address of its own. */
export const canFrame = ({ text, url }) => usable(text) || !!url;

/**
 * A page written by the model. Its markup goes in through srcDoc, with an
 * in-memory localStorage / sessionStorage (the opaque origin makes the real ones
 * throw, which crashes pages that save state) and a <base href> so relative
 * addresses still resolve against where it was served. Until the text is here,
 * or when it is too long, the frame loads the address itself.
 */
export default function HtmlFrame({ title, text, url }) {
    const src = usable(text) ? { srcDoc: injectSandboxPreview(text, { baseHref: url }) } : { src: url };
    return <iframe title={title || 'preview'} sandbox={SANDBOX} className="html-frame" {...src} />;
}
