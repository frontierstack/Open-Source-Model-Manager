import React, { useEffect } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import IconButton from '@mui/material/IconButton';
import Paper from '@mui/material/Paper';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { RefreshCw } from 'lucide-react';
import { DeleteIcon } from './Icons';
import { formatBytes, timeAgo } from './shared/modelFiles';
import useBackClose from './shared/useBackClose';
import { useKept } from './shared/useKept';

// Sandbox Workspace tab: persistent workspaces of agents and web chats.
function SandboxPanel({ showSnackbar, isMobile }) {
    const [agentWorkspaces, setAgentWorkspaces] = useKept('sandbox.agentWorkspaces', []);
    const [agentWsLoading, setAgentWsLoading] = useKept('sandbox.agentWsLoading', false);
    const [agentWsIsAdmin, setAgentWsIsAdmin] = useKept('sandbox.agentWsIsAdmin', false);
    const [agentWsDeleteTarget, setAgentWsDeleteTarget] = useKept('sandbox.agentWsDeleteTarget', null);
    const [agentWsDeleting, setAgentWsDeleting] = useKept('sandbox.agentWsDeleting', false);
    const [agentWsClearOpen, setAgentWsClearOpen] = useKept('sandbox.agentWsClearOpen', false);
    const [agentWsClearing, setAgentWsClearing] = useKept('sandbox.agentWsClearing', false);

    const loadAgentWorkspaces = async () => {
        setAgentWsLoading(true);
        try {
            const res = await fetch('/api/agent-workspaces');
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = await res.json();
            setAgentWorkspaces(Array.isArray(data.workspaces) ? data.workspaces : []);
            setAgentWsIsAdmin(!!data.isAdmin);
        } catch (e) {
            setAgentWorkspaces([]);
            showSnackbar(`Could not load the workspaces: ${e.message}`, 'error');
        } finally {
            setAgentWsLoading(false);
        }
    };

    useEffect(() => {
        loadAgentWorkspaces();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const confirmClearAllAgentWorkspaces = async () => {
        setAgentWsClearing(true);
        try {
            const res = await fetch('/api/agent-workspaces', { method: 'DELETE' });
            const d = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(d.error || `HTTP ${res.status}`);
            const failed = Array.isArray(d.failed) ? d.failed.length : 0;
            showSnackbar(
                `Cleared ${d.deletedCount || 0} workspace${d.deletedCount === 1 ? '' : 's'} (${d.fileCount || 0} files, ${formatBytes(d.byteCount || 0)})` +
                (failed ? ` — ${failed} failed` : ''),
                failed ? 'warning' : 'success'
            );
            setAgentWsClearOpen(false);
            await loadAgentWorkspaces();
        } catch (e) {
            showSnackbar(`Clear all failed: ${e.message}`, 'error');
        } finally {
            setAgentWsClearing(false);
        }
    };

    const confirmDeleteAgentWorkspace = async () => {
        if (!agentWsDeleteTarget) return;
        setAgentWsDeleting(true);
        try {
            const res = await fetch(
                `/api/agent-workspaces/${encodeURIComponent(agentWsDeleteTarget.owner)}/${encodeURIComponent(agentWsDeleteTarget.bucket)}`,
                { method: 'DELETE' }
            );
            if (!res.ok) {
                const d = await res.json().catch(() => ({}));
                throw new Error(d.error || `HTTP ${res.status}`);
            }
            showSnackbar(`Deleted workspace "${agentWsDeleteTarget.label}"`, 'success');
            setAgentWsDeleteTarget(null);
            await loadAgentWorkspaces();
        } catch (e) {
            showSnackbar(`Delete failed: ${e.message}`, 'error');
        } finally {
            setAgentWsDeleting(false);
        }
    };

    useBackClose(isMobile && agentWsClearOpen, () => !agentWsClearing && setAgentWsClearOpen(false));
    useBackClose(isMobile && !!agentWsDeleteTarget, () => !agentWsDeleting && setAgentWsDeleteTarget(null));

    const renderWsTable = (rows) => (
        <TableContainer component={Paper} variant="outlined" sx={{ overflowX: 'auto', border: 0, background: 'transparent' }}>
            <Table size="small">
                <TableHead>
                    <TableRow>
                        <TableCell>Workspace</TableCell>
                        {agentWsIsAdmin && <TableCell>Owner</TableCell>}
                        <TableCell>Type</TableCell>
                        <TableCell align="right">Files</TableCell>
                        <TableCell align="right">Size</TableCell>
                        <TableCell>Last used</TableCell>
                        <TableCell align="right">Actions</TableCell>
                    </TableRow>
                </TableHead>
                <TableBody>
                    {rows.map(w => (
                        <TableRow key={`${w.owner}/${w.bucket}`} hover>
                            <TableCell>
                                <Typography variant="body2" sx={{ fontWeight: 500 }}>{w.label}</Typography>
                                <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>{w.bucket}</Typography>
                                {w.type === 'agent' && w.keyActive === false && (
                                    <Chip label="key removed" size="small" color="warning" sx={{ ml: 1, height: 18 }} />
                                )}
                            </TableCell>
                            {agentWsIsAdmin && (
                                <TableCell>
                                    <Typography variant="body2">{w.ownerName || (w.owner === 'global' ? '—' : w.owner)}</Typography>
                                </TableCell>
                            )}
                            <TableCell>
                                <Chip
                                    size="small"
                                    label={w.type}
                                    color={w.type === 'agent' ? 'primary' : w.type === 'global' ? 'info' : 'default'}
                                    variant={w.type === 'agent' ? 'filled' : 'outlined'}
                                />
                            </TableCell>
                            <TableCell align="right">{w.fileCount}</TableCell>
                            <TableCell align="right">{formatBytes(w.sizeBytes)}</TableCell>
                            <TableCell>
                                <Typography variant="caption" color="text.secondary">
                                    {w.mtimeMs ? new Date(w.mtimeMs).toLocaleString() : '—'}
                                </Typography>
                            </TableCell>
                            <TableCell align="right">
                                <Tooltip title="Delete workspace">
                                    <span>
                                        <IconButton size="small" color="error" onClick={() => setAgentWsDeleteTarget(w)}>
                                            <DeleteIcon fontSize="small" />
                                        </IconButton>
                                    </span>
                                </Tooltip>
                            </TableCell>
                        </TableRow>
                    ))}
                </TableBody>
            </Table>
        </TableContainer>
    );

    const renderWsList = (rows) => (
        <ul className="mlist">
            {rows.map(w => (
                <li key={`${w.owner}/${w.bucket}`} className="mlist__static">
                    <span className="mlist__text">
                        <span className="mlist__name">{w.label}</span>
                        <span className="mlist__facts">
                            <span>{w.fileCount} file{w.fileCount === 1 ? '' : 's'}, {formatBytes(w.sizeBytes)}</span>
                            {w.mtimeMs > 0 && <span>{timeAgo(w.mtimeMs)}</span>}
                            {agentWsIsAdmin && w.ownerName && <span>{w.ownerName}</span>}
                            {w.type === 'agent' && w.keyActive === false && <span data-tone="bad">key removed</span>}
                        </span>
                    </span>
                    <button type="button" className="mm-icon-btn" aria-label={`Delete workspace ${w.label}`} onClick={() => setAgentWsDeleteTarget(w)}>
                        <DeleteIcon sx={{ fontSize: 17 }} />
                    </button>
                </li>
            ))}
        </ul>
    );

    const agentRows = agentWorkspaces.filter(w => w.type === 'agent');
    const chatRows = agentWorkspaces.filter(w => w.type !== 'agent');
    const sectionEmpty = (msg) => (isMobile ? <p className="mnone">{msg}</p> : (
        <Card variant="outlined"><CardContent>
            <Typography variant="body2" color="text.secondary">{msg}</Typography>
        </CardContent></Card>
    ));

    const size = formatBytes(agentWorkspaces.reduce((n, w) => n + (w.sizeBytes || 0), 0));
    const phoneBody = isMobile && (
        <>
            <div className="mbar">
                <p>{agentWorkspaces.length} workspace{agentWorkspaces.length === 1 ? '' : 's'}{agentWorkspaces.length > 0 ? `, ${size}` : ''}</p>
                <button type="button" className="mm-icon-btn" aria-label="Refresh" onClick={loadAgentWorkspaces} disabled={agentWsLoading}><RefreshCw size={17} strokeWidth={1.75} /></button>
                <Button variant="outlined" size="small" color="error" onClick={() => setAgentWsClearOpen(true)} disabled={agentWsLoading || agentWsClearing || agentWorkspaces.length === 0}>Clear all</Button>
            </div>
            {agentWsLoading && agentWorkspaces.length === 0 ? <div className="flex justify-center py-8"><CircularProgress size={28} /></div> : (
                <>
                    <h2 className="mhead">API keys</h2>
                    {agentRows.length ? renderWsList(agentRows) : sectionEmpty('None yet. One is made the first time a key runs a tool that writes files.')}
                    <h2 className="mhead">Chats</h2>
                    {chatRows.length ? renderWsList(chatRows) : sectionEmpty('None yet.')}
                    <p className="mfoot">Files the tools have written, per API key and per chat. {agentWsIsAdmin ? 'As an admin you see those of every user.' : 'You see those of your own account.'}</p>
                </>
            )}
        </>
    );

    return (
    <Box sx={{ p: { xs: 0, md: 3 } }}>
        {phoneBody || (<>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', mb: 2, gap: 2, flexWrap: 'wrap' }}>
            <Box>
                <Typography variant="h5" sx={{ fontWeight: 600, mb: 0.5, fontSize: '1.2rem' }}>Sandbox Workspaces</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 760 }}>
                    Persistent sandbox workspaces produced by skill execution. Deleting one permanently wipes every file stored in it.
                    {agentWsIsAdmin
                        ? ' As an admin you see workspaces across all users and API keys.'
                        : ' You see workspaces tied to your own account.'}
                </Typography>
            </Box>
            <Box sx={{ display: 'flex', gap: 1 }}>
                <Button variant="outlined" size="small" onClick={loadAgentWorkspaces} disabled={agentWsLoading}>
                    {agentWsLoading ? 'Refreshing…' : 'Refresh'}
                </Button>
                <Button
                    variant="outlined"
                    size="small"
                    color="error"
                    onClick={() => setAgentWsClearOpen(true)}
                    disabled={agentWsLoading || agentWsClearing || agentWorkspaces.length === 0}
                >
                    Clear all
                </Button>
            </Box>
        </Box>

        {agentWsLoading && agentWorkspaces.length === 0 ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}><CircularProgress /></Box>
        ) : (
            <>
                {/* Section 1: Agents (one per API key) */}
                <Typography variant="subtitle1" sx={{ fontWeight: 600, mt: 1, mb: 1 }}>
                    Agents <Typography component="span" variant="body2" color="text.secondary">— one workspace per API key (omp / bearer / key+secret)</Typography>
                </Typography>
                {agentRows.length
                    ? renderWsTable(agentRows)
                    : sectionEmpty('No agent workspaces yet. One is created the first time an API key runs a file-writing skill (create_file, create_pdf, …).')}

                {/* Section 2: Webchat sessions + shared */}
                <Typography variant="subtitle1" sx={{ fontWeight: 600, mt: 3, mb: 1 }}>
                    Webchat Sessions <Typography component="span" variant="body2" color="text.secondary">— per-conversation + shared (global) workspaces</Typography>
                </Typography>
                {chatRows.length
                    ? renderWsTable(chatRows)
                    : sectionEmpty('No webchat or shared workspaces.')}
            </>
        )}
        </>)}

        <Dialog open={agentWsClearOpen} maxWidth="sm" fullWidth onClose={() => !agentWsClearing && setAgentWsClearOpen(false)}>
            <DialogTitle>Clear all workspaces?</DialogTitle>
            <DialogContent>
                <Typography variant="body2">
                    This permanently deletes <strong>all {agentWorkspaces.length} workspace{agentWorkspaces.length === 1 ? '' : 's'}</strong> listed here
                    {' '}({agentWorkspaces.reduce((n, w) => n + (w.fileCount || 0), 0)} files, {formatBytes(agentWorkspaces.reduce((n, w) => n + (w.sizeBytes || 0), 0))})
                    {agentWsIsAdmin ? ' across every user and API key' : ''} — every agent workspace and every webchat session workspace, with everything stored in them. Running agents will start from an empty workspace. This cannot be undone.
                </Typography>
            </DialogContent>
            <DialogActions>
                <Button onClick={() => setAgentWsClearOpen(false)} disabled={agentWsClearing}>Cancel</Button>
                <Button onClick={confirmClearAllAgentWorkspaces} color="error" variant="contained" disabled={agentWsClearing}>
                    {agentWsClearing ? 'Clearing…' : 'Clear all'}
                </Button>
            </DialogActions>
        </Dialog>

        <Dialog open={!!agentWsDeleteTarget} maxWidth="sm" fullWidth onClose={() => !agentWsDeleting && setAgentWsDeleteTarget(null)}>
            <DialogTitle>Delete workspace?</DialogTitle>
            <DialogContent>
                <Typography variant="body2">
                    This permanently deletes <strong>{agentWsDeleteTarget?.label}</strong>
                    {agentWsDeleteTarget?.ownerName ? ` (owner: ${agentWsDeleteTarget.ownerName})` : ''}
                    {agentWsDeleteTarget ? ` — ${agentWsDeleteTarget.fileCount} files, ${formatBytes(agentWsDeleteTarget.sizeBytes)}` : ''} and
                    everything stored in it. This cannot be undone.
                </Typography>
            </DialogContent>
            <DialogActions>
                <Button onClick={() => setAgentWsDeleteTarget(null)} disabled={agentWsDeleting}>Cancel</Button>
                <Button onClick={confirmDeleteAgentWorkspace} color="error" variant="contained" disabled={agentWsDeleting}>
                    {agentWsDeleting ? 'Deleting…' : 'Delete'}
                </Button>
            </DialogActions>
        </Dialog>
    </Box>
    );
}

export default React.memo(SandboxPanel);
