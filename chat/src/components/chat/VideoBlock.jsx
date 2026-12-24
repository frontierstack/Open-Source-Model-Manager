import React, { useState, useRef, useEffect } from 'react';

// Inline video renderer for the find_video native tool result. Receives the
// videoSpec object the server returned in tool_result.result.videoSpec:
//   { query, videos: [{ url, embedUrl, videoUrl, thumbnail, title, duration,
//                        source, publisher, uploader, sourceUrl, views }] }
//
// Each tile is a click-to-play poster — the heavy provider <iframe> / native
// <video> is only mounted after the user clicks (a grid of auto-loading
// embeds is slow and noisy). All elements are phrasing-content (span/button/
// iframe/video/img — NO div) so a single tile is also valid inside a markdown
// <p>, which is how InlineVideoLink renders model-emitted video links.
function withAutoplay(url) {
    if (!url) return url;
    return url + (url.includes('?') ? '&' : '?') + 'autoplay=1';
}

// Map a single URL (a model-emitted markdown link, or a web-search hit) to a
// playable video descriptor — the same per-item shape find_video returns.
// Recognizes YouTube / Vimeo / Dailymotion watch+embed links and direct video
// files in a wide range of formats. Returns null for non-video URLs.
export function videoDescriptorFromUrl(rawUrl, title) {
    if (!rawUrl || typeof rawUrl !== 'string') return null;
    const url = /^http:\/\//i.test(rawUrl) ? rawUrl.replace(/^http:\/\//i, 'https://') : rawUrl;
    if (!/^https?:\/\//i.test(url)) return null;
    let m = url.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|v\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i);
    if (m) return { embedUrl: `https://www.youtube-nocookie.com/embed/${m[1]}`, thumbnail: `https://i.ytimg.com/vi/${m[1]}/hqdefault.jpg`, url, sourceUrl: url, title: title || '', source: 'youtube' };
    m = url.match(/vimeo\.com\/(?:video\/)?(\d+)/i);
    if (m) return { embedUrl: `https://player.vimeo.com/video/${m[1]}`, url, sourceUrl: url, title: title || '', source: 'vimeo' };
    m = url.match(/(?:dailymotion\.com\/(?:video|embed\/video)\/|dai\.ly\/)([A-Za-z0-9]+)/i);
    if (m) return { embedUrl: `https://www.dailymotion.com/embed/video/${m[1]}`, url, sourceUrl: url, title: title || '', source: 'dailymotion' };
    if (/\.(mp4|webm|ogg|ogv|mov|m4v|mkv|avi|3gp|3g2|mpeg|mpg|m2ts|ts|flv|wmv)(?:[?#]|$)/i.test(url)) {
        return { videoUrl: url, url, sourceUrl: url, title: title || '', source: 'video' };
    }
    // HLS / DASH adaptive-stream manifests — played via hls.js (HlsVideo).
    if (/\.m3u8(?:[?#]|$)/i.test(url)) {
        return { videoUrl: url, streamType: 'hls', url, sourceUrl: url, title: title || '', source: 'stream' };
    }
    if (/\.mpd(?:[?#]|$)/i.test(url)) {
        return { videoUrl: url, streamType: 'dash', url, sourceUrl: url, title: title || '', source: 'stream' };
    }
    return null;
}

// Plays a direct media URL inside the tile's <video>. Routes HLS (.m3u8 /
// streamType 'hls') through hls.js on browsers without native HLS (everything
// except Safari/iOS); a plain .mp4/.webm/DASH is handed straight to the
// element. The hls.js instance is destroyed on unmount / src change so
// switching tiles doesn't leak media decoders.
function HlsVideo({ src, poster, streamType }) {
    const ref = useRef(null);
    useEffect(() => {
        const video = ref.current;
        if (!video || !src) return undefined;
        const isHls = streamType === 'hls' || /\.m3u8(?:[?#]|$)/i.test(src);
        let hls = null;
        let cancelled = false;
        const playNative = () => {
            try { video.src = src; const p = video.play(); if (p && p.catch) p.catch(() => {}); } catch (_) { /* ignore */ }
        };
        // Safari/iOS play HLS natively; everywhere else use hls.js (MSE).
        if (isHls && !video.canPlayType('application/vnd.apple.mpegurl')) {
            import(/* webpackChunkName: "hls" */ 'hls.js').then(({ default: Hls }) => {
                if (cancelled) return;
                if (!Hls.isSupported()) { playNative(); return; }
                hls = new Hls({ enableWorker: true });
                hls.loadSource(src);
                hls.attachMedia(video);
                hls.on(Hls.Events.MANIFEST_PARSED, () => {
                    if (cancelled) return;
                    const p = video.play(); if (p && p.catch) p.catch(() => {});
                });
                hls.on(Hls.Events.ERROR, (_evt, data) => {
                    if (data && data.fatal) { try { hls.destroy(); } catch (_) { /* ignore */ } hls = null; if (!cancelled) playNative(); }
                });
            }).catch(() => { if (!cancelled) playNative(); });
        } else {
            playNative();
        }
        return () => { cancelled = true; if (hls) { try { hls.destroy(); } catch (_) { /* ignore */ } } };
    }, [src, streamType]);
    // eslint-disable-next-line jsx-a11y/media-has-caption
    return <video ref={ref} poster={poster || undefined} controls autoPlay />;
}

function VideoTile({ video }) {
    const [playing, setPlaying] = useState(false);
    const [posterFailed, setPosterFailed] = useState(false);
    const caption = video.title || '';
    const meta = [video.source, video.duration, video.uploader].filter(Boolean).join(' · ');
    const poster = !posterFailed ? (video.thumbnail || null) : null;
    const canEmbed = !!video.embedUrl;
    const canFile = !!video.videoUrl;
    const playable = canEmbed || canFile;

    const captionLines = (caption || meta) ? (
        <span className="media-cap">
            {caption && <span className="media-cap-title">{caption}</span>}
            {meta && <span className="media-cap-meta">{meta}</span>}
        </span>
    ) : null;

    if (playing && (canEmbed || canFile)) {
        return (
            <span className="media-item is-video is-playing">
                <span className="media-frame">
                    {canEmbed ? (
                        <iframe
                            src={withAutoplay(video.embedUrl)}
                            title={caption || 'video'}
                            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                            allowFullScreen
                        />
                    ) : (
                        <HlsVideo src={video.videoUrl} streamType={video.streamType} poster={poster} />
                    )}
                </span>
                {captionLines}
            </span>
        );
    }

    // Poster / click-to-play state — all phrasing-content elements.
    const cover = (
        <>
            <span className="media-frame">
                {poster
                    ? <img src={poster} alt={caption} loading="lazy" onError={() => setPosterFailed(true)} />
                    : <span className="media-blank" />}
                <span className="media-play">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                        <path d="M8 5v14l11-7z" />
                    </svg>
                </span>
            </span>
            {captionLines}
        </>
    );

    if (playable) {
        return (
            <button type="button" onClick={() => setPlaying(true)} title={caption} aria-label={`Play ${caption || 'video'}`} className="media-item is-video">
                {cover}
            </button>
        );
    }
    return (
        <a href={video.sourceUrl || video.url} target="_blank" rel="noopener noreferrer" title={caption} className="media-item is-video">
            {cover}
        </a>
    );
}

// Single inline player for a markdown video link — span wrapper so it's valid
// inside a <p>, capped width so it doesn't blow out the bubble.
export function InlineVideoLink({ video }) {
    if (!video) return null;
    return (
        <span className="media-inline">
            <VideoTile video={video} />
        </span>
    );
}

export default function VideoBlock({ spec }) {
    const videos = Array.isArray(spec?.videos)
        ? spec.videos.filter(v => v && (v.embedUrl || v.videoUrl || v.url))
        : [];
    if (videos.length === 0) return <div className="media-none">No videos to display.</div>;
    // One video reads better large; multiples go in a 2-up grid.
    return (
        <div className={`media-grid is-videos${videos.length === 1 ? ' is-one' : ''}`}>
            {videos.map((v, i) => (
                <VideoTile key={`${v.url || v.embedUrl || v.videoUrl}-${i}`} video={v} />
            ))}
        </div>
    );
}
