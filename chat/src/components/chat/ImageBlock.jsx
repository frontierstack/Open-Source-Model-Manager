import React, { useState } from 'react';

// Inline image renderer for the find_image native tool result. Receives the
// imageSpec object the server returned in tool_result.result.imageSpec:
//   { query, images: [{ url, thumbnail, title, source, sourceUrl, license,
//                        attribution, width, height }] }
//
// The wrapping ToolCallBlock chip already shows the tool name + status — here
// we render the pictures themselves as a responsive thumbnail grid. Clicking a
// tile opens the original image in a new tab. A tile that fails to load (dead
// origin / hotlink block) hides itself rather than showing a broken-image icon.
function ImageTile({ image }) {
    const [failed, setFailed] = useState(false);
    if (failed) return null;
    const src = image.thumbnail || image.url;
    const caption = image.title || '';
    const meta = [image.source, image.license].filter(Boolean).join(' · ');
    return (
        <a
            href={image.sourceUrl || image.url}
            target="_blank"
            rel="noopener noreferrer"
            title={image.attribution ? `${caption} — ${image.attribution}` : caption}
            className="media-item"
        >
            <span className="media-frame">
                <img src={src} alt={caption} loading="lazy" onError={() => setFailed(true)} />
            </span>
            {(caption || meta) && (
                <span className="media-cap">
                    {caption && <span className="media-cap-title">{caption}</span>}
                    {meta && <span className="media-cap-meta">{meta}</span>}
                </span>
            )}
        </a>
    );
}

export default function ImageBlock({ spec }) {
    const images = Array.isArray(spec?.images) ? spec.images.filter(im => im && im.url) : [];
    if (images.length === 0) return <div className="media-none">No images to display.</div>;
    // One image reads better large; multiples go in a 2-up grid.
    return (
        <div className={`media-grid${images.length === 1 ? ' is-one' : ''}`}>
            {images.map((im, i) => (
                <ImageTile key={`${im.url}-${i}`} image={im} />
            ))}
        </div>
    );
}
