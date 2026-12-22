// Helpers for GGUF file names, sizes and times, shared by the console tabs.

export const extractParameterSize = (filename) => {
    const match = filename.match(/(\d+\.?\d*)[Bb]/);
    return match ? match[1] + 'B' : null;
};

export const extractQuantization = (filename) => {
    const base = filename.split('/').pop();
    // Match real quant tokens, capturing the FULL token incl. trailing size letters
    // (XL/XXS/NL...), an optional UD- (unsloth dynamic) prefix, and float types.
    // Examples: UD-Q4_K_XL, Q4_0, Q8_0, IQ4_XS, IQ2_XXS, TQ1_0, BF16, F16, F32, MXFP4.
    const match = base.match(
        /(?:UD[-_])?(?:I?Q\d+(?:_[0-9A-Z]+)*|TQ\d+_\d+|MXFP4|BF16|FP16|F16|FP8|F32)/i
    );
    if (match) {
        return match[0].toUpperCase().replace(/-/g, '-').replace(/_+/g, '_');
    }
    return null;
};

// Classify a GGUF sibling into a main model quant, a vision projector (mmproj),
// or a speculative-decoding draft head (MTP / *-assistant). Draft heads and
// projectors are NOT standalone-loadable models, so the picker must mark them
// and the loader must never auto-select one as the primary model.
export const classifyGgufFile = (rfilename) => {
    const lower = rfilename.toLowerCase();
    // A Strata build (.strata): the label and the files it needs come from the server.
    if (lower.endsWith('.strata')) return { kind: 'strata', quant: null, label: rfilename.split('/').pop().replace(/\.strata$/i, '') };
    const base = rfilename.split('/').pop().replace(/\.gguf$/i, '');
    const quant = extractQuantization(rfilename);
    if (lower.includes('mmproj') || /(vision|audio|text)-?encoder|-encoder\.gguf$/.test(lower)) {
        return { kind: 'mmproj', quant, label: quant ? `mmproj · ${quant}` : base };
    }
    // Genuine standalone draft head: an MTP/ subfolder, an MTP tag immediately
    // before .gguf (model-F16-MTP.gguf, optionally split), or a *-assistant drafter.
    // A mid-name "MTP-Preserved" / "Native-MTP" marks a MAIN model that keeps its
    // built-in MTP heads (loads standalone with spec-type=draft-mtp) — NOT a draft.
    if (/(?:^|\/)mtp\//i.test(rfilename)
        || /[._-]mtp(?:-\d{5}-of-\d{5})?\.gguf$/i.test(lower)
        || /-assistant\.gguf$/i.test(lower)) {
        return { kind: 'draft', quant, label: quant ? `MTP · ${quant}` : base };
    }
    return { kind: 'main', quant, label: quant || base };
};

export const isSplitFile = (filename) => {
    return /-\d{5}-of-\d{5}\.gguf$/i.test(filename);
};

export const getSplitInfo = (filename) => {
    const match = filename.match(/-(\d{5})-of-(\d{5})\.gguf$/i);
    if (match) {
        return { part: parseInt(match[1]), total: parseInt(match[2]) };
    }
    return null;
};

export const formatFileSize = (bytes) => {
    if (!bytes) return '';
    const gb = bytes / (1024 * 1024 * 1024);
    if (gb < 1) {
        const mb = bytes / (1024 * 1024);
        return `${mb.toFixed(0)} MB`;
    }
    return `${gb.toFixed(2)} GB`;
};

export const formatDuration = (seconds) => {
    if (!seconds || seconds <= 0 || !Number.isFinite(seconds)) return null;
    const s = Math.round(seconds);
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    const rem = s % 60;
    if (m < 60) return rem ? `${m}m ${rem}s` : `${m}m`;
    const h = Math.floor(m / 60);
    const mRem = m % 60;
    return mRem ? `${h}h ${mRem}m` : `${h}h`;
};

export const formatBytes = (n) => {
    if (!n || n < 0) return '—';
    const u = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
    let i = 0; let v = n;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return `${v.toFixed(v >= 100 ? 0 : v >= 10 ? 1 : 2)} ${u[i]}`;
};

// "3 hours ago" for a partial's updatedAt (ISO string or epoch ms).
export const timeAgo = (ts) => {
    if (!ts) return null;
    const then = typeof ts === 'number' ? ts : Date.parse(ts);
    if (!then || Number.isNaN(then)) return null;
    const secs = Math.max(0, Math.floor((Date.now() - then) / 1000));
    if (secs < 60) return 'just now';
    const mins = Math.floor(secs / 60);
    if (mins < 60) return `${mins} min ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs} hour${hrs > 1 ? 's' : ''} ago`;
    const days = Math.floor(hrs / 24);
    return `${days} day${days > 1 ? 's' : ''} ago`;
};
