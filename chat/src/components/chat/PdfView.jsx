import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2, Minus, Plus } from 'lucide-react';
import { usePhone } from '../../utils/overlay';
import { pageZoom } from '../../utils/viewport';

// The address is a data: URL (a file that is still in the message) or one of ours.
async function bytesOf(src) {
    if (src.startsWith('data:')) {
        const bin = atob(src.split(',')[1] || '');
        return Uint8Array.from(bin, c => c.charCodeAt(0));
    }
    const r = await fetch(src, { credentials: 'include' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return new Uint8Array(await r.arrayBuffer());
}

/**
 * Opens a PDF with pdf.js. A phone browser has no PDF viewer inside a page
 * (Android shows nothing, iOS only page 1), so the pages are drawn here. The
 * library and its worker (~1 MB) load on the first PDF.
 */
function usePdf(src) {
    const [state, setState] = useState({ doc: null, error: '' });
    useEffect(() => {
        let gone = false;
        let task = null;
        setState({ doc: null, error: '' });
        (async () => {
            try {
                const [data, pdfjs, worker] = await Promise.all([
                    bytesOf(src),
                    import('pdfjs-dist/build/pdf.mjs'),
                    import('pdfjs-dist/build/pdf.worker.min.mjs'),
                ]);
                if (gone) return;
                pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
                task = pdfjs.getDocument({ data });
                const doc = await task.promise;
                if (!gone) setState({ doc, error: '' });
            } catch (e) {
                if (gone) return;
                console.error('[PdfView] load failed:', e);
                setState({ doc: null, error: e.message || String(e) });
            }
        })();
        return () => {
            gone = true;
            if (task && typeof task.destroy === 'function') task.destroy();
        };
    }, [src]);
    return state;
}

// Draws one page `width` CSS pixels wide, `dpr` picture pixels to each of them.
function drawPage(page, canvas, width, dpr) {
    const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
    const sharp = Math.min(window.devicePixelRatio || 1, dpr);
    canvas.width = viewport.width * sharp;
    canvas.height = viewport.height * sharp;
    // Drawn in memory, not on the GPU: there WebKit forgets the canvas state half
    // way through a page and puts the rest of it upside down.
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.setTransform(sharp, 0, 0, sharp, 0, 0);
    return { viewport, task: page.render({ canvasContext: ctx, viewport }) };
}

function PageAtATime({ doc }) {
    const canvasRef = useRef(null);
    const [n, setN] = useState(1);
    const draw = useCallback(async () => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        try {
            const page = await doc.getPage(n);
            const { viewport, task } = drawPage(page, canvas, Math.min(900, canvas.parentElement?.clientWidth || 900), 2);
            canvas.style.width = `${viewport.width}px`;
            canvas.style.height = `${viewport.height}px`;
            await task.promise;
        } catch (e) {
            console.error('[PdfView] render failed:', e);
        }
    }, [doc, n]);
    useEffect(() => { draw(); }, [draw]);
    return (
        <div>
            <div className="pdf-nav">
                <button onClick={() => setN(n - 1)} disabled={n <= 1} aria-label="Previous page"><ChevronLeft /></button>
                <span>Page {n} of {doc.numPages}</span>
                <button onClick={() => setN(n + 1)} disabled={n >= doc.numPages} aria-label="Next page"><ChevronRight /></button>
            </div>
            <div className="pdf-sheet"><canvas ref={canvasRef} /></div>
        </div>
    );
}

// A page of the phone view. It is drawn when it comes near the screen and its
// picture is dropped again when it is far away: phones have little memory for canvases.
function LazyPage({ doc, n, width, box, ratio, onRatio }) {
    const holder = useRef(null);
    const [near, setNear] = useState(false);
    useEffect(() => {
        const io = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { root: box.current, rootMargin: '120% 0px' });
        io.observe(holder.current);
        return () => io.disconnect();
    }, [box]);
    useEffect(() => {
        if (!near || !width) return undefined;
        let gone = false;
        let run = null;
        const canvas = document.createElement('canvas');
        (async () => {
            try {
                const page = await doc.getPage(n);
                if (gone) return;
                const v = page.getViewport({ scale: 1 });
                const tall = v.height / v.width;
                onRatio(n, tall);
                // At most 9 million picture pixels, however far it is zoomed in.
                run = drawPage(page, canvas, width, Math.min(3, Math.sqrt(9e6 / (width * width * tall)))).task;
                await run.promise;
                if (!gone) holder.current.replaceChildren(canvas);
            } catch (e) {
                if (!gone) console.error('[PdfView] render failed:', e);
            }
        })();
        return () => { gone = true; if (run) run.cancel(); };
    }, [doc, n, near, width, onRatio]);
    useEffect(() => { if (!near && holder.current) holder.current.replaceChildren(); }, [near]);
    return <div className="pdf-page" ref={holder} style={{ width: width || undefined, height: width ? width * ratio : undefined }} aria-label={`Page ${n}`} />;
}

const STEPS = [1, 1.5, 2, 3];

function AllPages({ doc }) {
    const box = useRef(null);
    const [room, setRoom] = useState(0);        // width of the screen for one page
    const [step, setStep] = useState(0);
    const [at, setAt] = useState(1);            // the page in the middle of the screen
    const [ratios, setRatios] = useState({ 0: 1.414 }); // page -> height / width; 0 = a guess for the others
    const keep = useRef(null);                  // what was in the middle before a zoom
    const width = Math.round(room * STEPS[step]);

    useLayoutEffect(() => {
        const el = box.current;
        const fit = () => setRoom(el.clientWidth);
        fit();
        const ro = new ResizeObserver(fit);
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    const onRatio = useCallback((n, r) => setRatios(old => (old[n] === r ? old : { ...old, 0: old[0] === 1.414 ? r : old[0], [n]: r })), []);

    // `spot`: the point of the screen that moves to the middle, else the middle stays.
    const zoom = (next, spot) => {
        const el = box.current;
        const x = spot ? spot.x : el.clientWidth / 2;
        const y = spot ? spot.y : el.clientHeight / 2;
        keep.current = { x: (el.scrollLeft + x) / el.scrollWidth, y: (el.scrollTop + y) / el.scrollHeight };
        setStep(next);
    };
    const onDoubleClick = (e) => {
        const r = box.current.getBoundingClientRect();
        zoom(step ? 0 : 2, { x: (e.clientX - r.left) / pageZoom(), y: (e.clientY - r.top) / pageZoom() });
    };
    useLayoutEffect(() => {
        const el = box.current;
        if (!keep.current) return;
        el.scrollLeft = keep.current.x * el.scrollWidth - el.clientWidth / 2;
        el.scrollTop = keep.current.y * el.scrollHeight - el.clientHeight / 2;
        keep.current = null;
    }, [step]);
    const onScroll = () => {
        const el = box.current;
        const middle = el.scrollTop + el.clientHeight / 2;
        const atEnd = el.scrollTop + el.clientHeight > el.scrollHeight - 4;
        const i = [...el.children].findIndex(p => p.offsetTop + p.offsetHeight > middle);
        setAt(atEnd || i < 0 ? doc.numPages : i + 1);
    };

    return (
        <>
            <div className="pdf-pages" ref={box} onScroll={onScroll} onDoubleClick={onDoubleClick}>
                {Array.from({ length: doc.numPages }, (_, i) => (
                    <LazyPage key={i} doc={doc} n={i + 1} width={width} box={box} ratio={ratios[i + 1] || ratios[0]} onRatio={onRatio} />
                ))}
            </div>
            <div className="pdf-pill">
                <button type="button" className="ctl ctl-icon-md" onClick={() => zoom(step - 1)} disabled={!step} aria-label="Smaller"><Minus strokeWidth={2} /></button>
                <span>{at} / {doc.numPages}</span>
                <button type="button" className="ctl ctl-icon-md" onClick={() => zoom(step + 1)} disabled={step === STEPS.length - 1} aria-label="Bigger"><Plus strokeWidth={2} /></button>
            </div>
        </>
    );
}

/** A PDF: one page at a time with buttons, on a phone all pages in one scroll. */
export default function PdfView({ src }) {
    const phone = usePhone();
    const { doc, error } = usePdf(src);
    if (error) return <div className="fv-problem">Failed to render PDF: {error}</div>;
    if (!doc) return <div className="fv-wait"><Loader2 className="animate-spin" /><span>Loading PDF…</span></div>;
    return phone ? <AllPages doc={doc} /> : <PageAtATime doc={doc} />;
}
