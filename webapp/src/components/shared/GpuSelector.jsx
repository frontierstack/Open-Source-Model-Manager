import React from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';

//
// Every model container used to take ALL GPUs, and llama.cpp layer-splits one
// model across them — which runs the cards in SEQUENCE, so extra cards buy
// VRAM, not speed. Pinning a model to a subset lets a second model run at full
// speed on the others (the primary/checker pairing). Empty selection = all
// cards, i.e. the historical behaviour.
//
// Module scope on purpose: a component defined inside the dialog body remounts
// on every render and loses focus/checkbox state.
// ---------------------------------------------------------------------------
const GpuSelector = ({ gpus, value, onChange, disabled }) => {
    const list = Array.isArray(gpus) ? gpus : [];
    if (list.length < 2) return null;   // nothing to choose on a single-GPU host
    const selected = Array.isArray(value) ? value : [];
    const allSelected = selected.length === 0 || selected.length === list.length;
    const gb = (bytes) => (bytes / 1024 / 1024 / 1024).toFixed(1);
    const toggle = (index) => {
        const current = selected.length === 0 ? list.map(g => g.index) : selected;
        const next = current.includes(index)
            ? current.filter(i => i !== index)
            : [...current, index].sort((a, b) => a - b);
        // Deselecting everything is meaningless — treat it as "all".
        onChange(next.length === 0 || next.length === list.length ? [] : next);
    };
    return (
        <Box sx={{ border: { md: '1px solid' }, borderColor: { md: 'divider' }, borderRadius: 1, p: { md: 1.25 } }}>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 0.75, gap: 1 }}>
                <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 600 }}>
                    GPUs for this model
                </Typography>
                <Button
                    size="small"
                    onClick={() => onChange([])}
                    disabled={disabled || allSelected}
                    sx={{ minWidth: 0, fontSize: '0.7rem', py: 0 }}
                >
                    Use all
                </Button>
            </Box>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
                {list.map(g => {
                    const on = allSelected || selected.includes(g.index);
                    const busy = (g.instances || []).filter(i => i.pinned);
                    return (
                        <Tooltip
                            key={g.index}
                            title={
                                `${g.name || 'GPU'} — ${gb(g.freeMemory)} GB free of ${gb(g.totalMemory)} GB` +
                                (busy.length ? ` · running ${busy.map(i => i.modelName).join(', ')}` : '')
                            }
                        >
                            <Chip
                                label={`GPU ${g.index} · ${gb(g.freeMemory)}G free`}
                                size="small"
                                color={on ? 'primary' : 'default'}
                                variant={on ? 'filled' : 'outlined'}
                                onClick={disabled ? undefined : () => toggle(g.index)}
                                disabled={disabled}
                                // The theme's filled-primary is only 20% alpha,
                                // so dim the unselected chips for real contrast.
                                sx={{ fontSize: '0.7rem', opacity: on ? 1 : 0.5 }}
                            />
                        </Tooltip>
                    );
                })}
            </Box>
            <Typography variant="caption" sx={{ display: 'block', mt: 0.75, color: 'text.secondary', fontSize: '0.68rem' }}>
                {allSelected
                    ? `All ${list.length} GPUs — one model split across every card (more VRAM, not more speed).`
                    : `Pinned to GPU ${selected.join(', ')} — ${gb(list.filter(g => selected.includes(g.index)).reduce((sum, g) => sum + g.freeMemory, 0))} GB free there. Other cards stay free for a second model.`}
            </Typography>
        </Box>
    );
};

export default GpuSelector;
