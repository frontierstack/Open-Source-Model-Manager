import React from 'react';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogContent from '@mui/material/DialogContent';
import Switch from '@mui/material/Switch';
import { ChevronDown, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import ActionSheet, { useSheetItem } from './shared/ActionSheet';
import DialogHead from './shared/DialogHead';
import useBackClose from './shared/useBackClose';

const ORIGIN = { user: 'Created by a user.', model: 'Created by a model.' };

// A filter as a chip; tapping it opens the phone's own list.
const FilterChip = ({ label, value, options, onChange }) => {
    const chosen = options.find(([id]) => id === value) || options[0];
    return (
        <label className="mchip mchip--select" data-active={value !== options[0][0]}>
            <span>{chosen[1]}</span>
            <ChevronDown size={16} strokeWidth={1.75} aria-hidden="true" />
            <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
                {options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
        </label>
    );
};

// Phone: the tools library as its own screen. Tap a tool for its description
// and actions. `filters`: [{ label, value, options: [[id, name]], onChange }].
export default function ToolLibrary({ open, onClose, total, tools, query, setQuery, filters, originOf, onCreate, onToggle, onEdit, onDelete }) {
    const sheet = useSheetItem();
    const tool = sheet.item;
    useBackClose(open, onClose);
    return (
        <Dialog fullScreen open={open} onClose={onClose}>
            <DialogHead onClose={onClose}>Tools</DialogHead>
            <DialogContent>
                <div className="mfind" role="search">
                    <Search size={18} strokeWidth={1.75} aria-hidden="true" />
                    <input type="text" inputMode="search" placeholder="Search tools" aria-label="Search tools" value={query} onChange={(e) => setQuery(e.target.value)} />
                    {query && <button type="button" aria-label="Clear search" onClick={() => setQuery('')}><X size={16} strokeWidth={2} /></button>}
                </div>
                <div className="mchips mt-2.5">{filters.map((f) => <FilterChip key={f.label} {...f} />)}</div>
                <div className="mbar mt-3">
                    <p>{tools.length === total ? `${total} tools` : `${tools.length} of ${total} tools`}</p>
                    <Button variant="contained" size="small" startIcon={<Plus size={16} strokeWidth={2} />} onClick={onCreate}>New tool</Button>
                </div>
                {tools.length === 0 ? <p className="mnone">{total ? 'No tool matches.' : 'No tools yet.'}</p> : (
                    <ul className="mlist">
                        {tools.map((t) => (
                            <li key={t.id} className="mlist__split">
                                <button type="button" onClick={() => sheet.show(t)}>
                                    <span className="mlist__text">
                                        <span className="mlist__name">{t.name}</span>
                                        <span className="mlist__one">{t.description || 'No description'}</span>
                                    </span>
                                </button>
                                <Switch checked={t.enabled !== false} onChange={(e) => onToggle(t, e.target.checked)} inputProps={{ 'aria-label': `${t.name} enabled` }} />
                            </li>
                        ))}
                    </ul>
                )}
                <ActionSheet
                    open={sheet.open}
                    onClose={sheet.close}
                    title={tool?.name || ''}
                    actions={tool ? [
                        { icon: Pencil, label: 'Edit tool', onClick: () => onEdit(tool) },
                        { icon: Trash2, label: 'Delete tool', danger: true, onClick: () => onDelete(tool.id) },
                    ] : []}
                >
                    {tool && <p className="msheet__note">{tool.description || 'No description.'} {ORIGIN[originOf(tool)]}</p>}
                </ActionSheet>
            </DialogContent>
        </Dialog>
    );
}
