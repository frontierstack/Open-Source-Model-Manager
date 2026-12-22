// on light themes (the previous rgba(255,255,255,...) literals washed out
// to invisible borders against a white background).
// Phones: render a wide table as a stack of cards — the header row is hidden,
// each row becomes a bordered card, the first cell is its title and every
// other cell shows its column name on the left. Nothing is cut off or hidden
export const stackedTableSx = (labels) => (theme) => {
    const before = {};
    labels.forEach((label, i) => {
        if (i === 0) return;
        if (!label) { before[`& tbody td:nth-of-type(${i + 1})`] = { justifyContent: 'flex-end' }; return; }
        before[`& tbody td:nth-of-type(${i + 1})::before`] = { content: `"${label}"` };
    });
    return {
        [theme.breakpoints.down('md')]: {
            display: 'block',
            '& thead': { display: 'none' },
            '& tbody': { display: 'block' },
            '& tbody tr': {
                display: 'block',
                border: '1px solid var(--border-primary)',
                borderRadius: '12px',
                background: 'var(--bg-secondary)',
                padding: '10px 12px',
                marginBottom: '10px',
            },
            '& tbody td': {
                display: 'flex',
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '6px 12px',
                border: 0,
                padding: '5px 0',
                textAlign: 'right',
                minWidth: 0,
                wordBreak: 'break-word',
            },
            '& tbody td > *': { minWidth: 0, maxWidth: '100%', marginLeft: 'auto' },
            // index.css forces nowrap !important on boxes inside table cells
            // (desktop rows stay one line); a stacked card must wrap instead.
            '& tbody td > .MuiBox-root': { flexWrap: 'wrap !important', justifyContent: 'flex-end', whiteSpace: 'normal' },
            '& tbody td::before': {
                flexShrink: 0,
                fontSize: '0.72rem',
                fontWeight: 600,
                letterSpacing: '0.04em',
                textTransform: 'uppercase',
                color: 'var(--text-secondary)',
                textAlign: 'left',
            },
            '& tbody td:first-of-type > *': { marginLeft: 0 },
            '& tbody td:first-of-type': {
                display: 'block',
                textAlign: 'left',
                fontWeight: 600,
                fontSize: '0.95rem',
                paddingBottom: '8px',
                marginBottom: '4px',
                borderBottom: '1px solid var(--border-secondary)',
            },
            ...before,
        },
    };
};

// Compact table styling for docs — theme tokens, so it reads on light themes.
export const compactTableSx = {
    // On phones let each table scroll horizontally inside its own box instead of
    // widening the page (several of these have fixed-width, nowrap cells).
    display: { xs: 'block', md: 'table' },
    overflowX: { xs: 'auto', md: 'visible' },
    maxWidth: '100%',
    '& .MuiTableCell-root': {
        py: 0.75,
        px: 1.5,
        fontSize: '0.8rem',
        color: 'var(--text-primary)',
        borderBottom: '1px solid var(--border-secondary)',
    },
    '& .MuiTableCell-head': {
        fontWeight: 600,
        color: 'var(--text-secondary)',
        fontSize: '0.7rem',
        textTransform: 'uppercase',
        letterSpacing: '0.5px',
        bgcolor: 'var(--bg-hover)',
        borderBottom: '1px solid var(--border-primary)',
    },
};
