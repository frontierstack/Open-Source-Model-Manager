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
