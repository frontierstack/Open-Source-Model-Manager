import React from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardActions from '@mui/material/CardActions';
import CardContent from '@mui/material/CardContent';
import Chip from '@mui/material/Chip';
import Collapse from '@mui/material/Collapse';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import FormControl from '@mui/material/FormControl';
import Grid from '@mui/material/Grid';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import InputLabel from '@mui/material/InputLabel';
import MenuItem from '@mui/material/MenuItem';
import Select from '@mui/material/Select';
import Switch from '@mui/material/Switch';
import TextField from '@mui/material/TextField';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Typography from '@mui/material/Typography';
import { ChevronRight } from 'lucide-react';
import AppsPanel from './AppsPanel';
import { ExpandMoreIcon, SearchIcon, ClearIcon } from './Icons';
import ToolLibrary from './ToolList';
import ask from './shared/ask';
import DialogHead from './shared/DialogHead';
import { okJson } from './shared/http';
import useBackClose from './shared/useBackClose';
import { useKept } from './shared/useKept';

// Apps tab (admin): network settings (AppsPanel) and the tools library.
function AppsTab({ showSnackbar, fetchSkills, apps, handleAppStart, handleAppStop, handleAppRestart, skills, isMobile }) {
    const [skillDialogOpen, setSkillDialogOpen] = useKept('tools.skillDialogOpen', false);
    const [editingSkill, setEditingSkill] = useKept('tools.editingSkill', null);
    const [skillFormData, setSkillFormData] = useKept('tools.skillFormData', {
        name: '',
        description: '',
        type: 'tool',
        parameters: {},
        code: '',
        systemPrompt: ''
    });
    const [toolsSearchQuery, setToolsSearchQuery] = useKept('tools.toolsSearchQuery', '');
    const [toolsEnabledFilter, setToolsEnabledFilter] = useKept('tools.toolsEnabledFilter', 'all'); // all | enabled | disabled
    const [toolsTypeFilter, setToolsTypeFilter] = useKept('tools.toolsTypeFilter', 'all'); // 'all' or specific type
    const [toolsOriginFilter, setToolsOriginFilter] = useKept('tools.toolsOriginFilter', 'all'); // 'all' | 'default' | 'user' | 'model'
    // Tools Library opens collapsed — the catalog is long enough that the
    // tab landed on a wall of cards; collapsing keeps the page scannable
    // and the user opts in when they actually want to browse.
    const [toolsLibraryExpanded, setToolsLibraryExpanded] = useKept('tools.toolsLibraryExpanded', false);

    const handleCreateSkill = () => {
        if (!skillFormData.name || !skillFormData.type) {
            showSnackbar('Skill name and type are required', 'warning');
            return;
        }

        fetch('/api/skills', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(skillFormData)
        })
            .then(res => res.json())
            .then(data => {
                if (data.error) {
                    showSnackbar(data.error, 'error');
                } else {
                    showSnackbar('Skill created successfully', 'success');
                    setSkillDialogOpen(false);
                    setSkillFormData({ name: '', description: '', type: 'tool', parameters: {}, code: '', systemPrompt: '' });
                    fetchSkills();
                }
            })
            .catch(error => showSnackbar('Failed to create skill', 'error'));
    };

    const handleUpdateSkill = () => {
        if (!editingSkill) return;

        fetch(`/api/skills/${editingSkill.id}`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(skillFormData)
        })
            .then(res => res.json())
            .then(data => {
                if (data.error) {
                    showSnackbar(data.error, 'error');
                } else {
                    showSnackbar('Skill updated successfully', 'success');
                    setSkillDialogOpen(false);
                    setEditingSkill(null);
                    setSkillFormData({ name: '', description: '', type: 'tool', parameters: {}, code: '', systemPrompt: '' });
                    fetchSkills();
                }
            })
            .catch(error => showSnackbar('Failed to update skill', 'error'));
    };

    const handleDeleteSkill = async (skillId) => {
        if (!await ask(`Delete the tool "${skills.find((s) => s.id === skillId)?.name || skillId}"?`)) return;

        fetch(`/api/skills/${skillId}`, {
            method: 'DELETE',
        })
            .then(okJson)
            .then(data => {
                showSnackbar(data.message || 'Skill deleted successfully', 'success');
                fetchSkills();
            })
            .catch(error => showSnackbar(`Failed to delete skill: ${error.message}`, 'error'));
    };

    const toggleTool = (skill, enabled) => {
        fetch(`/api/skills/${skill.id}`, {
            credentials: 'include',
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...skill, enabled })
        })
            .then(okJson)
            .then(() => {
                showSnackbar(`Tool ${enabled ? 'enabled' : 'disabled'}`, 'success');
                fetchSkills();
            })
            .catch(error => showSnackbar(`Failed to update tool: ${error.message}`, 'error'));
    };
    const editTool = (skill) => {
        setEditingSkill(skill);
        setSkillFormData({ systemPrompt: '', ...skill });
        setSkillDialogOpen(true);
    };
    const newTool = () => {
        setEditingSkill(null);
        setSkillFormData({ name: '', description: '', type: 'tool', parameters: {}, code: '', systemPrompt: '' });
        setSkillDialogOpen(true);
    };
    const closeToolDialog = () => { setSkillDialogOpen(false); setEditingSkill(null); };
    useBackClose(isMobile && skillDialogOpen, closeToolDialog);

    const toolTypes = Array.from(new Set(skills.map(s => s.type).filter(Boolean)));
    const q = toolsSearchQuery.trim().toLowerCase();
    const toolOrigin = (skill) => skill.origin || (skill.createdBy === 'model' ? 'model' : skill.userId ? 'user' : 'default');
    const originCounts = skills.reduce((acc, s) => { const o = toolOrigin(s); acc[o] = (acc[o] || 0) + 1; return acc; }, {});
    const filteredTools = skills.filter(skill => {
        if (toolsOriginFilter !== 'all' && toolOrigin(skill) !== toolsOriginFilter) return false;
        if (toolsEnabledFilter === 'enabled' && skill.enabled === false) return false;
        if (toolsEnabledFilter === 'disabled' && skill.enabled !== false) return false;
        if (toolsTypeFilter !== 'all' && skill.type !== toolsTypeFilter) return false;
        if (q) {
            const name = (skill.name || '').toLowerCase();
            const desc = (skill.description || '').toLowerCase();
            if (!name.includes(q) && !desc.includes(q)) return false;
        }
        return true;
    });

    return (
        <>
        <AppsPanel
            apps={apps}
            onStart={handleAppStart}
            onStop={handleAppStop}
            onRestart={handleAppRestart}
        >
            {/* Integrated open-model-agents block stays
                MUI for now (the Tools library is a
                heavy form; deferred). Renders inside
                AppsPanel via {children}. */}
            {isMobile ? apps.some(app => app.integrated && app.name === 'open-model-agents') && (
                <ul className="mlist">
                    <li>
                        <button type="button" aria-haspopup="dialog" onClick={() => setToolsLibraryExpanded(true)}>
                            <span className="mlist__text">
                                <span className="mlist__name">Tools</span>
                                <span className="mlist__facts">
                                    {skills.length} tools the models can use{skills.some((t) => t.enabled === false) ? `, ${skills.filter((t) => t.enabled === false).length} turned off` : ''}
                                </span>
                            </span>
                            <ChevronRight size={18} strokeWidth={1.75} aria-hidden="true" />
                        </button>
                    </li>
                </ul>
            ) : <Grid container spacing={3} sx={{ mt: 0 }}>
                {apps.filter(app => app.integrated && app.name === 'open-model-agents').map(app => (
                    <Grid item xs={12} key={app.name}>
                        <Card>
                            <CardContent>
                                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', mb: 2, gap: 1.5 }}>
                                    <Box sx={{ minWidth: 0 }}>
                                        <Typography variant="h6">{app.displayName}</Typography>
                                        <Typography variant="body2" color="text.secondary">
                                            {app.description}
                                        </Typography>
                                    </Box>
                                    <Chip label="Integrated" size="small" color="success" sx={{ flexShrink: 0, mt: 0.25 }} />
                                </Box>

                                {/* Tools */}
                                    <Box>
                                        <Box
                                            onClick={() => setToolsLibraryExpanded(v => !v)}
                                            role="button"
                                            tabIndex={0}
                                            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setToolsLibraryExpanded(v => !v); } }}
                                            sx={{
                                                display: 'flex',
                                                justifyContent: 'space-between',
                                                mb: toolsLibraryExpanded ? 2 : 0,
                                                alignItems: 'center',
                                                gap: 2,
                                                flexWrap: 'wrap',
                                                cursor: 'pointer',
                                                p: 1.25,
                                                borderRadius: 1.5,
                                                border: '1px solid var(--border-primary)',
                                                bgcolor: 'var(--bg-tertiary)',
                                                transition: 'background-color 0.15s, border-color 0.15s',
                                                '&:hover': { bgcolor: 'var(--bg-hover)', borderColor: 'var(--border-hover)' },
                                            }}
                                        >
                                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, flex: 1, minWidth: 0 }}>
                                                <ExpandMoreIcon
                                                    sx={{
                                                        fontSize: 20,
                                                        color: 'var(--text-tertiary)',
                                                        transform: toolsLibraryExpanded ? 'rotate(0deg)' : 'rotate(-90deg)',
                                                        transition: 'transform 0.18s ease',
                                                    }}
                                                />
                                                <Box>
                                                    <Typography variant="subtitle1" sx={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                                                        Tools Library
                                                    </Typography>
                                                    <Typography variant="caption" sx={{ color: 'var(--text-secondary)' }}>
                                                        {skills.length} tool{skills.length === 1 ? '' : 's'}
                                                        {toolsLibraryExpanded ? ` · showing ${filteredTools.length}` : ''}
                                                    </Typography>
                                                </Box>
                                            </Box>
                                            <Button
                                                variant="contained"
                                                size="small"
                                                onClick={(e) => { e.stopPropagation(); newTool(); }}
                                            >
                                                Create Tool
                                            </Button>
                                        </Box>

                                        <Collapse in={toolsLibraryExpanded} timeout="auto" unmountOnExit>
                                        <Box sx={{ pt: 1 }}>
                                        {skills.length === 0 ? (
                                            <Alert severity="info">No tools created yet. Click "Create Tool" to get started.</Alert>
                                        ) : (
                                            <>
                                                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, mb: 2 }}>
                                                    <TextField
                                                        fullWidth
                                                        size="small"
                                                        placeholder="Search tools by name or description"
                                                        value={toolsSearchQuery}
                                                        onChange={(e) => setToolsSearchQuery(e.target.value)}
                                                        InputProps={{
                                                            startAdornment: (
                                                                <InputAdornment position="start">
                                                                    <SearchIcon fontSize="small" />
                                                                </InputAdornment>
                                                            ),
                                                            endAdornment: toolsSearchQuery ? (
                                                                <InputAdornment position="end">
                                                                    <IconButton size="small" aria-label="Clear search" onClick={() => setToolsSearchQuery('')}>
                                                                        <ClearIcon fontSize="small" />
                                                                    </IconButton>
                                                                </InputAdornment>
                                                            ) : null
                                                        }}
                                                    />
                                                    <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
                                                        <ToggleButtonGroup
                                                            value={toolsEnabledFilter}
                                                            exclusive
                                                            size="small"
                                                            onChange={(e, v) => { if (v !== null) setToolsEnabledFilter(v); }}
                                                        >
                                                            <ToggleButton value="all">All</ToggleButton>
                                                            <ToggleButton value="enabled">Enabled</ToggleButton>
                                                            <ToggleButton value="disabled">Disabled</ToggleButton>
                                                        </ToggleButtonGroup>
                                                        <ToggleButtonGroup
                                                            value={toolsOriginFilter}
                                                            exclusive
                                                            size="small"
                                                            onChange={(e, v) => { if (v !== null) setToolsOriginFilter(v); }}
                                                            sx={{ flexWrap: 'wrap', '& .MuiToggleButton-root': { textTransform: 'none' } }}
                                                        >
                                                            <ToggleButton value="all">All tags</ToggleButton>
                                                            <ToggleButton value="default">Default ({originCounts.default || 0})</ToggleButton>
                                                            <ToggleButton value="user">User created ({originCounts.user || 0})</ToggleButton>
                                                            <ToggleButton value="model">Model created ({originCounts.model || 0})</ToggleButton>
                                                        </ToggleButtonGroup>
                                                        {toolTypes.length > 0 && (
                                                            <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', alignItems: 'center', ml: { xs: 0, sm: 1 } }}>
                                                                <Chip
                                                                    label="all types"
                                                                    size="small"
                                                                    clickable
                                                                    color={toolsTypeFilter === 'all' ? 'primary' : 'default'}
                                                                    variant={toolsTypeFilter === 'all' ? 'filled' : 'outlined'}
                                                                    onClick={() => setToolsTypeFilter('all')}
                                                                />
                                                                {toolTypes.map(t => (
                                                                    <Chip
                                                                        key={t}
                                                                        label={t}
                                                                        size="small"
                                                                        clickable
                                                                        color={toolsTypeFilter === t ? 'primary' : 'default'}
                                                                        variant={toolsTypeFilter === t ? 'filled' : 'outlined'}
                                                                        onClick={() => setToolsTypeFilter(t)}
                                                                    />
                                                                ))}
                                                            </Box>
                                                        )}
                                                    </Box>
                                                </Box>

                                                {filteredTools.length === 0 ? (
                                                    <Alert severity="info">No tools match the current filters.</Alert>
                                                ) : (
                                                    <Box sx={{ maxHeight: 600, overflow: 'auto', pr: 0.5 }}>
                                                        <Grid container spacing={1.5}>
                                                            {filteredTools.map(skill => {
                                                                const isEnabled = skill.enabled !== false;
                                                                return (
                                                                <Grid item xs={12} md={6} key={skill.id}>
                                                                    <Card variant="outlined" sx={{ opacity: isEnabled ? 1 : 0.62 }}>
                                                                        <CardContent sx={{ p: 1.5, '&:last-child': { pb: 1.5 } }}>
                                                                            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', mb: 0.5, gap: 1 }}>
                                                                                <Box sx={{ display: 'flex', gap: 0.75, alignItems: 'center', flex: 1, minWidth: 0, flexWrap: 'wrap' }}>
                                                                                    <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>{skill.name}</Typography>
                                                                                    {(() => {
                                                                                        const origin = toolOrigin(skill);
                                                                                        const tag = {
                                                                                            default: { label: 'Default', title: 'Ships with the model server', sx: { color: 'var(--text-secondary)', borderColor: 'var(--border-primary)' } },
                                                                                            user: { label: 'User created', title: 'Created by a user', sx: { color: 'var(--accent-primary)', borderColor: 'var(--accent-primary)', bgcolor: 'var(--accent-muted)' } },
                                                                                            model: { label: 'Model created', title: 'Made by a model with create_tool', sx: { color: 'var(--info, #60a5fa)', borderColor: 'var(--info, #60a5fa)' } },
                                                                                        }[origin];
                                                                                        return tag ? <Chip label={tag.label} title={tag.title} size="small" variant="outlined" sx={{ height: 18, fontSize: '0.65rem', ...tag.sx }} /> : null;
                                                                                    })()}
                                                                                    {skill.type && <Chip label={skill.type} size="small" sx={{ height: 18, fontSize: '0.65rem' }} />}
                                                                                    {!isEnabled && <Chip label="disabled" size="small" color="warning" sx={{ height: 18, fontSize: '0.65rem' }} />}
                                                                                </Box>
                                                                                <Switch
                                                                                    checked={isEnabled}
                                                                                    onChange={(e) => toggleTool(skill, e.target.checked)}
                                                                                    size="small"
                                                                                />
                                                                            </Box>
                                                                            <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5, fontSize: '0.8rem', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                                                                                {skill.description || 'No description'}
                                                                            </Typography>
                                                                            <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.65rem' }}>
                                                                                {skill.createdAt ? `Created ${new Date(skill.createdAt).toLocaleDateString()}` : 'Built-in'}
                                                                            </Typography>
                                                                        </CardContent>
                                                                        <CardActions sx={{ pt: 0, px: 1 }}>
                                                                            <Button
                                                                                size="small"
                                                                                onClick={() => editTool(skill)}
                                                                                sx={{
                                                                                    color: 'var(--accent-primary)',
                                                                                    '&:hover': { bgcolor: 'var(--accent-muted)' },
                                                                                }}
                                                                            >
                                                                                Edit
                                                                            </Button>
                                                                            <Button
                                                                                size="small"
                                                                                onClick={() => handleDeleteSkill(skill.id)}
                                                                                sx={{
                                                                                    color: 'var(--error, #f87171)',
                                                                                    '&:hover': { bgcolor: 'rgba(248,113,113,0.10)' },
                                                                                }}
                                                                            >
                                                                                Delete
                                                                            </Button>
                                                                        </CardActions>
                                                                    </Card>
                                                                </Grid>
                                                                );
                                                            })}
                                                        </Grid>
                                                    </Box>
                                                )}
                                            </>
                                        )}
                                        </Box>
                                        </Collapse>
                                    </Box>
                            </CardContent>
                        </Card>
                    </Grid>
                ))}
            </Grid>}
        </AppsPanel>
            {isMobile && (
                <ToolLibrary
                    open={toolsLibraryExpanded}
                    onClose={() => setToolsLibraryExpanded(false)}
                    total={skills.length}
                    tools={filteredTools}
                    query={toolsSearchQuery}
                    setQuery={setToolsSearchQuery}
                    filters={[
                        { label: 'Status', value: toolsEnabledFilter, onChange: setToolsEnabledFilter, options: [['all', 'Any state'], ['enabled', 'On'], ['disabled', 'Off']] },
                        {
                            label: 'Made by', value: toolsOriginFilter, onChange: setToolsOriginFilter,
                            options: [['all', 'Any origin'], ['default', `Built in (${originCounts.default || 0})`], ['user', `Made by a user (${originCounts.user || 0})`], ['model', `Made by a model (${originCounts.model || 0})`]],
                        },
                        toolTypes.length > 1 && { label: 'Type', value: toolsTypeFilter, onChange: setToolsTypeFilter, options: [['all', 'Any type'], ...toolTypes.map((t) => [t, t])] },
                    ].filter(Boolean)}
                    originOf={toolOrigin}
                    onCreate={newTool}
                    onToggle={toggleTool}
                    onEdit={editTool}
                    onDelete={handleDeleteSkill}
                />
            )}
            {/* Tool Dialog */}
            <Dialog open={skillDialogOpen} onClose={closeToolDialog} maxWidth="md" fullWidth fullScreen={isMobile}>
                <DialogHead onClose={closeToolDialog}>{editingSkill ? 'Edit Tool' : 'Create Tool'}</DialogHead>
                <DialogContent>
                    <TextField
                        fullWidth
                        label="Name"
                        value={skillFormData.name}
                        onChange={(e) => setSkillFormData({ ...skillFormData, name: e.target.value })}
                        sx={{ mt: { xs: 0, md: 2 }, mb: 2 }}
                    />
                    <TextField
                        fullWidth
                        label="Description"
                        multiline
                        rows={2}
                        value={skillFormData.description}
                        onChange={(e) => setSkillFormData({ ...skillFormData, description: e.target.value })}
                        sx={{ mb: 2 }}
                    />
                    <FormControl fullWidth sx={{ mb: 2 }}>
                        <InputLabel>Type</InputLabel>
                        <Select
                            value={skillFormData.type}
                            onChange={(e) => setSkillFormData({ ...skillFormData, type: e.target.value })}
                            label="Type"
                        >
                            <MenuItem value="tool">Tool</MenuItem>
                            <MenuItem value="function">Function</MenuItem>
                            <MenuItem value="command">Command</MenuItem>
                        </Select>
                    </FormControl>
                    <TextField
                        fullWidth
                        label="Code"
                        multiline
                        rows={8}
                        value={skillFormData.code}
                        onChange={(e) => setSkillFormData({ ...skillFormData, code: e.target.value })}
                        sx={{ mb: 2, fontFamily: 'monospace' }}
                        helperText="Enter the code or script for this tool"
                    />
                    <TextField
                        fullWidth
                        label="Prompt"
                        multiline
                        rows={4}
                        value={skillFormData.systemPrompt || ''}
                        onChange={(e) => setSkillFormData({ ...skillFormData, systemPrompt: e.target.value })}
                        sx={{ mb: 2 }}
                        helperText="Optional. Instructions the model sees when this tool is called — use it to enforce defaults, output format, or behavior rules. First sentence also appears in the tool description shown to the model during selection."
                    />
                </DialogContent>
                <DialogActions>
                    {!isMobile && <Button onClick={closeToolDialog}>Cancel</Button>}
                    <Button onClick={editingSkill ? handleUpdateSkill : handleCreateSkill} variant="contained">
                        {editingSkill ? 'Update' : 'Create'}
                    </Button>
                </DialogActions>
            </Dialog>
        </>
    );
}

export default React.memo(AppsTab);
