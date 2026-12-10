import React, { useEffect, useRef, useState } from 'react';
import { Tooltip } from '@mui/material';
import { X } from 'lucide-react';

// Live progress of a model download, shown on its Library card. `download` is
// an entry of /api/downloads, kept current by the WebSocket download_progress
// frames (bytes, speed, ETA, part n of m, the file being fetched).

function fmtBytes(n) {
    if (!(n > 0)) return '0 B';
    const u = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0; let v = n;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i += 1; }
    return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
}
function fmtDuration(sec) {
    if (!(sec > 0) || !Number.isFinite(sec)) return '';
    const s = Math.round(sec);
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
    return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

// Speed over the last couple of minutes, as a small line.
function SpeedLine({ samples }) {
    if (samples.length < 2) return null;
    const max = Math.max(...samples) || 1;
    const w = 120; const h = 22;
    const pts = samples.map((v, i) => `${(i / (samples.length - 1)) * w},${h - 2 - (v / max) * (h - 4)}`).join(' ');
    return (
        <svg className="mm-dl__spark" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
            <polyline points={`0,${h} ${pts} ${w},${h}`} className="mm-dl__spark-fill" />
            <polyline points={pts} className="mm-dl__spark-line" />
        </svg>
    );
}

export default function LibraryDownload({ download, onCancel }) {
    const d = download || {};
    const [, tick] = useState(0);
    const speeds = useRef([]);
    const lastSpeedAt = useRef(0);
    // Speed from the byte counter when the source reports none (a download the
    // server only sees on disk): smoothed over successive readings.
    const prevBytes = useRef(null);
    const [derived, setDerived] = useState(null);
    useEffect(() => {
        if (d.speed > 0) return;
        const now = Date.now(); const bytes = d.overallDownloaded || 0;
        const p = prevBytes.current;
        if (p && bytes > p.bytes && now - p.at > 1000) {
            const v = (bytes - p.bytes) / ((now - p.at) / 1000);
            setDerived(prev => (prev ? prev * 0.6 + v * 0.4 : v));
            speeds.current = [...speeds.current, v].slice(-60);
        }
        if (!p || bytes !== p.bytes) prevBytes.current = { bytes, at: now };
    }, [d.overallDownloaded, d.speed]);
    useEffect(() => {
        if (d.speed > 0 && Date.now() - lastSpeedAt.current > 1500) {
            lastSpeedAt.current = Date.now();
            speeds.current = [...speeds.current, d.speed].slice(-60);
        }
    }, [d.speed, d.overallDownloaded]);
    // Elapsed time keeps moving between progress frames.
    useEffect(() => { const t = setInterval(() => tick(x => x + 1), 1000); return () => clearInterval(t); }, []);

    const total = d.overallTotal || 0;
    const done = d.overallDownloaded || 0;
    const speed = d.speed > 0 ? d.speed : derived;
    const eta = d.eta > 0 ? d.eta : (speed > 0 && d.overallTotal ? (d.overallTotal - (d.overallDownloaded || 0)) / speed : null);
    const pct = total > 0 ? Math.min(100, (done / total) * 100) : (Number(d.overallPct ?? d.progress) || 0);
    const indeterminate = !(pct > 0);
    const split = (d.fileTotal || 0) > 1;
    const filePct = Number(d.filePct) || 0;
    const startedMs = d.startTime ? new Date(d.startTime).getTime() : null;
    const elapsed = startedMs ? (Date.now() - startedMs) / 1000 : null;
    const avg = elapsed && done > 0 ? done / elapsed : null;
    const stalled = d.status === 'downloading' && d.speed === 0 && !(derived > 0);

    return (
        <div className="mm-dl" role="group" aria-label="Download progress">
            <div className="mm-dl__head">
                <span className="mm-dl__label">
                    <span className="mm-dl__pulse" aria-hidden="true" />
                    {stalled ? 'Waiting for data' : 'Downloading'}
                </span>
                <span className="mm-dl__pct">{indeterminate ? 'Starting…' : `${pct.toFixed(pct < 10 ? 1 : 0)}%`}</span>
                {onCancel && (
                    <Tooltip title="Cancel the download (the part already fetched is kept and can be resumed)">
                        <button type="button" className="mm-icon-btn mm-icon-btn--danger" onClick={() => onCancel(d.downloadId)} aria-label="Cancel download">
                            <X size={14} />
                        </button>
                    </Tooltip>
                )}
            </div>
            <div className={`mm-dl__bar ${indeterminate ? 'is-indeterminate' : ''}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={indeterminate ? undefined : Math.round(pct)}>
                <div className="mm-dl__fill" style={indeterminate ? undefined : { width: `${pct}%` }} />
            </div>
            <div className="mm-dl__stats">
                <div><span>Downloaded</span><b>{total ? `${fmtBytes(done)} / ${fmtBytes(total)}` : fmtBytes(done)}</b></div>
                <div><span>Speed</span><b>{speed > 0 ? `${fmtBytes(speed)}/s` : '—'}</b></div>
                <div><span>Time left</span><b>{eta > 0 ? fmtDuration(eta) : '—'}</b></div>
                <div><span>Elapsed</span><b>{elapsed ? fmtDuration(elapsed) : '—'}{avg ? <em> · avg {fmtBytes(avg)}/s</em> : null}</b></div>
            </div>
            <SpeedLine samples={speeds.current} />
            {(split || d.fileName || d.ggufFile) && (
                <div className="mm-dl__file">
                    {split && <span className="mm-dl__part">Part {d.fileIndex || 1} of {d.fileTotal}</span>}
                    <span className="mm-dl__fname" title={d.fileName || d.ggufFile}>{d.fileName || d.ggufFile}</span>
                    {split && filePct > 0 && <span className="mm-dl__fpct">{Math.round(filePct)}%</span>}
                </div>
            )}
            {split && (
                <div className="mm-dl__filebar"><div style={{ width: `${Math.min(100, filePct)}%` }} /></div>
            )}
        </div>
    );
}
