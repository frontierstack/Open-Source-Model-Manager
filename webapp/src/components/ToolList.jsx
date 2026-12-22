import React from 'react';
import Switch from '@mui/material/Switch';
import { Pencil, Trash2 } from 'lucide-react';
import ActionSheet, { useSheetItem } from './shared/ActionSheet';

const ORIGIN = { user: 'created by a user', model: 'created by a model' };

// Phone: the tools as compact rows; tap one for its description and actions.
export default function ToolList({ tools, originOf, onToggle, onEdit, onDelete }) {
    const sheet = useSheetItem();
    const tool = sheet.item;
    return (
        <>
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
            <ActionSheet
                open={sheet.open}
                onClose={sheet.close}
                title={tool?.name || ''}
                actions={tool ? [
                    { icon: Pencil, label: 'Edit tool', onClick: () => onEdit(tool) },
                    { icon: Trash2, label: 'Delete tool', danger: true, onClick: () => onDelete(tool.id) },
                ] : []}
            >
                {tool && <p className="msheet__facts">{tool.description || 'No description'}{ORIGIN[originOf(tool)] ? ` (${ORIGIN[originOf(tool)]})` : ''}</p>}
            </ActionSheet>
        </>
    );
}
