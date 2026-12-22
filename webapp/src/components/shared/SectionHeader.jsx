import React from 'react';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';

const SectionHeader = ({ icon, title, subtitle, action }) => (
    <Box sx={{ mb: { xs: 1.5, md: 2 } }}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 0.5, gap: 1, flexWrap: 'wrap' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
                {icon && React.cloneElement(icon, { sx: { fontSize: 18, color: 'primary.main' } })}
                <Typography variant="h5" sx={{ color: 'text.primary', fontSize: { xs: '1.15rem', md: '1.5rem' }, lineHeight: 1.2 }}>{title}</Typography>
            </Box>
            {action}
        </Box>
        {subtitle && (
            <Typography variant="caption" sx={{ color: 'text.secondary', ml: icon ? 3.5 : 0, display: 'block' }}>
                {subtitle}
            </Typography>
        )}
    </Box>
);

export default SectionHeader;
