import React from 'react';
import { ImageOff } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeWordTags from '../../utils/rehypeWordTags';
import { completeStreamingMarkdown, splitTopLevelBlocks } from '../../utils/streamingMarkdown';
import CodePreviewBlock from './CodePreviewBlock';
import ImageLightbox from './ImageLightbox';
import SideScroll from './SideScroll';
import { InlineVideoLink, videoDescriptorFromUrl } from './VideoBlock';

function MarkdownImage({ src, alt }) {
    const [open, setOpen] = React.useState(false);
    const [failed, setFailed] = React.useState(false);
    if (failed) {
        return (
            <a href={src} target="_blank" rel="noopener noreferrer" className="md-img-gone" title="This picture did not load">
                <ImageOff strokeWidth={1.75} />
                {alt || 'Picture'}
            </a>
        );
    }
    return (
        <>
            <a href={src} className="md-img-link"
               onClick={(e) => { e.preventDefault(); setOpen(true); }}>
                <img src={src} alt={alt || ''} loading="lazy" className="md-img max-w-full h-auto" onError={() => setFailed(true)} />
            </a>
            {open && <ImageLightbox src={src} alt={alt} onClose={() => setOpen(false)} />}
        </>
    );
}

// Flatten a react-markdown link's children to plain text (used as the video
// title when we render a video link inline as a player).
function childrenToText(children) {
    if (children == null) return '';
    if (typeof children === 'string') return children;
    if (Array.isArray(children)) return children.map(childrenToText).join('');
    if (children.props && children.props.children != null) return childrenToText(children.props.children);
    return '';
}

/**
 * MessageContent - Renders markdown content with Tailwind styling
 *
 * Streaming phase renders the accumulating text as a single plain-text
 * <div> (whitespace-pre-wrap) — grows monotonically, no block/inline
 * layout shifts per token. Final markdown (syntax-highlighted code,
 * tables, headings, etc.) is rendered once, after stream-end, via the
 * atomic swap in commitStreamingMessage — so there's no visible flash
 * when the stream finishes either.
 */

// Shared markdown component maps — built once outside the component to keep
// stable references (prevents ReactMarkdown from re-mounting internals each
// render). The `code` renderer is the only streaming-sensitive piece: while
// the stream is live we pass isStreaming through so CodePreviewBlock keeps its
// Run buttons / iframes inert until a fenced block has fully arrived;
// everything else is identical between the two maps.
const makeCodeComponent = (isStreaming) => function CodeRenderer({ node, inline, className, children, ...props }) {
    const match = /language-(\w+)/.exec(className || '');
    const code = String(children).replace(/\n$/, '');

    if (!inline && (match || code.includes('\n'))) {
        // CodePreviewBlock gates on the codePreviewEnabled setting
        // internally — when off, it falls through to a plain
        // CodeBlock with zero Run-related rendering.
        return (
            <CodePreviewBlock
                code={code}
                language={match ? match[1] : 'text'}
                isStreaming={isStreaming}
            />
        );
    }

    return (
        <code {...props}>
            {children}
        </code>
    );
};

const sharedMarkdownComponents = {
    p({ children }) {
        return <p>{children}</p>;
    },
    h1({ children }) {
        return <h1>{children}</h1>;
    },
    h2({ children }) {
        return <h2>{children}</h2>;
    },
    h3({ children }) {
        return <h3>{children}</h3>;
    },
    a({ href, children }) {
        // A model-emitted video link (YouTube/Vimeo/Dailymotion or a direct
        // video file) renders inline as a playable player instead of a bare
        // link — videos belong IN the chat, mirroring the markdown img
        // renderer. find_video renders its own grid via VideoBlock; this
        // catches the common case where the model just lists the URL.
        const vid = videoDescriptorFromUrl(href, childrenToText(children));
        if (vid) return <InlineVideoLink video={vid} />;
        return (
            <a href={href} target="_blank" rel="noopener noreferrer" className="break-all">
                {children}
            </a>
        );
    },
    img({ src, alt }) {
        // react-markdown drops images unless we provide a renderer. Only render
        // remote http(s)/data images (no javascript: etc.); cap the size so a
        // huge original doesn't blow out the bubble, lazy-load, and click-through
        // to the full image. The find_image tool renders its own grid via
        // ImageBlock — this covers any markdown image the model emits directly.
        // Same-origin sandbox artifacts (/api/tool-artifacts/<run>/<file>) are
        // what a model embeds after make_downloadable — allow those too.
        if (!src || !/^(https?:|data:image\/|\/api\/tool-artifacts\/)/i.test(src)) return null;
        // The page is HTTPS — an http:// image is blocked as mixed content.
        // Upgrade to https (most hosts serve the same path over both).
        const safeSrc = /^http:\/\//i.test(src) ? src.replace(/^http:\/\//i, 'https://') : src;
        return <MarkdownImage src={safeSrc} alt={alt} />;
    },
    ul({ children }) {
        return <ul className="list-disc">{children}</ul>;
    },
    ol({ children }) {
        return <ol className="list-decimal">{children}</ol>;
    },
    li({ children, className }) {
        return <li className={className || undefined}>{children}</li>;
    },
    blockquote({ children }) {
        // A leading "Note:/Tip:/Warning:/Caution:/Important:/Danger:" turns the
        // quote into a colored callout (scan the first bit of text).
        const head = childrenToText(children).replace(/^[\s>*_]+/, '').slice(0, 16).toLowerCase();
        let cls = '';
        if (/^(warning|caution)\b/.test(head)) cls = 'callout-warn';
        else if (/^(danger|critical)\b/.test(head)) cls = 'callout-danger';
        else if (/^(tip|success|done)\b/.test(head)) cls = 'callout-ok';
        else if (/^(note|important|info)\b/.test(head)) cls = 'callout-warn';
        return <blockquote className={cls || undefined}>{children}</blockquote>;
    },
    table({ children }) {
        // The frame stays put, the table scrolls sideways inside it.
        return (
            <div className="md-table-wrap">
                <SideScroll className="md-table-scroll"><table>{children}</table></SideScroll>
            </div>
        );
    },
    // Only a formula on its own is a div here (utils/mathPlugins.js).
    div({ children, className }) {
        return <SideScroll className={className}>{children}</SideScroll>;
    },
    thead({ children }) {
        return <thead>{children}</thead>;
    },
    tbody({ children }) {
        return <tbody>{children}</tbody>;
    },
    tr({ children }) {
        return <tr>{children}</tr>;
    },
    th({ children, className, style }) {
        return <th className={className || undefined} style={style}>{children}</th>;
    },
    td({ children, className, style }) {
        return <td className={className || undefined} style={style}>{children}</td>;
    },
    hr() {
        return <hr />;
    },
    strong({ children, className }) {
        return <strong className={className || undefined}>{children}</strong>;
    },
    em({ children, className }) {
        return <em className={['italic', className].filter(Boolean).join(' ')}>{children}</em>;
    },
};

// Two frozen maps: live stream (code previews inert) vs finalized message.
const streamingMarkdownComponents = { ...sharedMarkdownComponents, code: makeCodeComponent(true) };
const markdownComponents = { ...sharedMarkdownComponents, code: makeCodeComponent(false) };

// remark-math parses both inline ($...$) and block ($$...$$) math; rehype-katex
// renders it via KaTeX. Models emit chemistry like $\text{C}_{16}\text{H}_8...$
// and physics/units like $466.36 \text{ g/mol}$ — without these plugins the raw
// `$...$` syntax leaks through and reads as gibberish.
// KaTeX is 280 KB and few messages hold math, so both plugins load with the
// first message that does; until then its text shows as typed.
const MATH_RE = /(^|[^\\])\$|(```|~~~)\s*math\b/;
let math = null;
let mathLoading = null;
const loadMath = () => {
    if (!mathLoading) {
        mathLoading = import(/* webpackChunkName: "math" */ '../../utils/mathPlugins')
            .then(m => { math = m.default; })
            .catch(() => { mathLoading = null; });
    }
    return mathLoading;
};
// Word-tagging runs ONLY on the finalized message — mid-stream a half-typed
// token would tag wrong (an IP or keyword completes token by token).
const remarkPlain = [remarkGfm];
const rehypePlain = [];
const rehypePlainFinal = [rehypeWordTags];
let remarkMathSet, rehypeMathSet, rehypeMathFinal; // same objects on every render
const pluginsFor = (withMath, isStreaming) => {
    if (!withMath || !math) return [remarkPlain, isStreaming ? rehypePlain : rehypePlainFinal];
    if (!remarkMathSet) {
        remarkMathSet = [remarkGfm, math.remark];
        rehypeMathSet = math.rehype;
        rehypeMathFinal = [...math.rehype, rehypeWordTags];
    }
    return [remarkMathSet, isStreaming ? rehypeMathSet : rehypeMathFinal];
};

// Currency vs math. remark-math treats single `$...$` as inline math, so a reply
// like "it's $289.99 (Amazon) ... or $275.49 used" gets the two `$` paired and
// everything between them rendered as (mangled) KaTeX — spaces stripped, `*`→`∗`,
// `-`→`−`. Prices are far more common than inline LaTeX in chat, so escape a `$`
// that begins a currency amount (digit-led number ending at a NON-math boundary)
// to a literal `\$`, while leaving real math untouched: `$\alpha$` and number-led
// math like `$466.36 \text{ g/mol}$` (number followed by a LaTeX command) are NOT
// escaped because the lookahead sees the `\`/`^`/`_`/`{`. Code spans/blocks are
// skipped (there `$` is already literal and a backslash would show through).
function escapeCurrency(md) {
    if (!md || md.indexOf('$') === -1) return md;
    // Split keeps code regions (odd indices) verbatim; only even segments get escaped.
    // The two `(?!\d)(?!\.\d)` lookaheads stop the optional-decimal group from
    // backtracking to a shorter number (e.g. matching "$466" out of "$466.36
    // \text{…}$" and escaping it); the last lookahead leaves real math alone.
    return md.split(/(```[\s\S]*?```|`[^`\n]*`)/g).map((seg, i) => (
        i % 2 === 1
            ? seg
            : seg.replace(/\$(\d[\d,]*(?:\.\d+)?)(?!\d)(?!\.\d)(?!\s*[\\^_{}])/g, '\\$$$1')
    )).join('');
}

// "$$ … $$" on a line of its own is a formula to show on its own, but
// remark-math reads it as part of the text unless the dollars have their own
// lines. Fenced code is left as it is.
const formulaLines = (md) => md.replace(
    /(```[\s\S]*?```|~~~[\s\S]*?~~~)|^([ \t]*)\$\$[ \t]*([^\n$]+?)[ \t]*\$\$[ \t]*$/gm,
    (all, code, indent, formula) => (code ? all : `${indent}$$\n${indent}${formula}\n${indent}$$`),
);

// One finished block of a reply that is still being written.
const StreamedBlock = React.memo(function StreamedBlock({ text, remarkPlugins, rehypePlugins }) {
    return (
        <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={streamingMarkdownComponents}>
            {text}
        </ReactMarkdown>
    );
});

export default React.memo(function MessageContent({ content, isStreaming }) {
    const [, mathReady] = React.useState(false);
    const hasMath = !!content && content.includes('$') ? MATH_RE.test(escapeCurrency(content)) : MATH_RE.test(content || '');
    React.useEffect(() => {
        if (!hasMath || math) return undefined;
        let on = true;
        loadMath().then(() => { if (on && math) mathReady(true); });
        return () => { on = false; };
    }, [hasMath]);
    if (!content) return null;

    // Render markdown for BOTH the in-progress stream and the finalized
    // message, so formatting and ```html / code previews appear progressively
    // as tokens arrive. Previously the stream rendered as raw plain text and
    // only swapped to markdown at stream-end, which (a) made HTML/markdown
    // "only show up once the response was done" and (b) produced a visible
    // layout reflow at the swap. The smooth-reveal pump in ChatContainer feeds
    // this a steadily-growing prefix, so structure forms at a readable cadence
    // rather than per-token; the streaming map keeps code-block previews inert
    // until a fenced block is complete (makeCodeComponent(true)).
    // Repair GFM tables emitted on a single line (models sometimes skip
    // the newlines between rows, leaving remark-gfm to render raw pipes).
    const repairedTables = content.includes('|')
        ? content.split('\n').map((line) => (
            /\|\s*:?-{3,}:?\s*\|/.test(line)
                ? line.replace(/\s*\|\s*\|\s*/g, ' |\n| ')
                : line
        )).join('\n')
        : content;
    // Normalize a ``` fence that the model glued onto the end of a prose line
    // (e.g. "Here's the code:```python\n…" or "…return x;```\nDone"). Markdown
    // only treats ``` as a code fence when it starts a line, so a glued fence
    // makes the whole code block render as PLAIN TEXT. Break it onto its own
    // line — but ONLY when the ``` is followed by an optional language tag and a
    // newline (the fence opener/closer shape), so explanatory prose like
    // "use ``` to start a block" is left untouched.
    const fenced = repairedTables.includes('```')
        ? repairedTables.replace(/([^\n`])(```[A-Za-z0-9_+#.-]*\n)/g, '$1\n$2')
        : repairedTables;
    // While streaming, close whatever the tail has opened (an unfinished
    // **bold**, a table header without its delimiter row, an open ``` fence)
    // so the answer renders formatted as it is built, not as raw symbols.
    const tail = isStreaming ? completeStreamingMarkdown(fenced) : fenced;
    const lines = tail.replace(/<br\s*\/?>/gi, '  \n');
    const processed = escapeCurrency(hasMath ? formulaLines(lines) : lines);
    const [remarkPlugins, rehypePlugins] = pluginsFor(hasMath, isStreaming);
    if (isStreaming) {
        return (
            <div className="markdown-content">
                {splitTopLevelBlocks(processed).map((text, i) => (
                    <StreamedBlock key={i} text={text} remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} />
                ))}
            </div>
        );
    }
    return (
        <div className="markdown-content">
            <ReactMarkdown
                remarkPlugins={remarkPlugins}
                rehypePlugins={rehypePlugins}
                components={markdownComponents}
            >
                {processed}
            </ReactMarkdown>
        </div>
    );
});
