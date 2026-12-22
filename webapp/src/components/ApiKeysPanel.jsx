import React from 'react';
import Alert from '@mui/material/Alert';
import Autocomplete from '@mui/material/Autocomplete';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Chip from '@mui/material/Chip';
import Collapse from '@mui/material/Collapse';
import FormControl from '@mui/material/FormControl';
import FormControlLabel from '@mui/material/FormControlLabel';
import Grid from '@mui/material/Grid';
import IconButton from '@mui/material/IconButton';
import InputLabel from '@mui/material/InputLabel';
import MenuItem from '@mui/material/MenuItem';
import Select from '@mui/material/Select';
import Switch from '@mui/material/Switch';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { VpnKeyIcon, AddIcon, SaveIcon, ContentCopyIcon, VisibilityOffIcon, VisibilityIcon, EditIcon, StopIcon, PlayArrowIcon, RestartAltIcon, DeleteIcon } from './Icons';
import SectionHeader from './shared/SectionHeader';
import { stackedTableSx } from './shared/tableSx';
import { useKept } from './shared/useKept';

// API Keys tab (admin): list, create and edit keys.
function ApiKeysPanel({ showSnackbar, fetchApiKeys, isMobile, skills, copyToClipboard, apiKeys }) {
    const [newKeyName, setNewKeyName] = useKept('keys.newKeyName', '');
    const [newKeyPermissions, setNewKeyPermissions] = useKept('keys.newKeyPermissions', ['query', 'models']);
    // Denylist of skills the new key is forbidden from calling. Empty = allow all.
    const [newKeyDisabledSkills, setNewKeyDisabledSkills] = useKept('keys.newKeyDisabledSkills', []);
    const [newKeyRateLimitRequests, setNewKeyRateLimitRequests] = useKept('keys.newKeyRateLimitRequests', 60);
    const [newKeyRateLimitTokens, setNewKeyRateLimitTokens] = useKept('keys.newKeyRateLimitTokens', 100000);
    const [noRateLimit, setNoRateLimit] = useKept('keys.noRateLimit', false);
    const [noTokenLimit, setNoTokenLimit] = useKept('keys.noTokenLimit', false);
    const [bearerOnly, setBearerOnly] = useKept('keys.bearerOnly', false);
    const [showCreateKeyDialog, setShowCreateKeyDialog] = useKept('keys.showCreateKeyDialog', false);
    const [createdKeyData, setCreatedKeyData] = useKept('keys.createdKeyData', null);
    const [showSecrets, setShowSecrets] = useKept('keys.showSecrets', {});
    const [showCreatedSecret, setShowCreatedSecret] = useKept('keys.showCreatedSecret', false);
    const [editingKey, setEditingKey] = useKept('keys.editingKey', null);
    const [editKeyName, setEditKeyName] = useKept('keys.editKeyName', '');
    const [editKeyPermissions, setEditKeyPermissions] = useKept('keys.editKeyPermissions', []);
    const [editKeyDisabledSkills, setEditKeyDisabledSkills] = useKept('keys.editKeyDisabledSkills', []);
    const [editKeyRateLimitRequests, setEditKeyRateLimitRequests] = useKept('keys.editKeyRateLimitRequests', 60);
    const [editKeyRateLimitTokens, setEditKeyRateLimitTokens] = useKept('keys.editKeyRateLimitTokens', 100000);
    const [editNoRateLimit, setEditNoRateLimit] = useKept('keys.editNoRateLimit', false);
    const [editNoTokenLimit, setEditNoTokenLimit] = useKept('keys.editNoTokenLimit', false);

    // API Key handlers
    const handleCreateApiKey = () => {
        if (!newKeyName.trim()) {
            showSnackbar('Please provide a name for the API key', 'warning');
            return;
        }

        fetch('/api/api-keys', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                name: newKeyName,
                permissions: newKeyPermissions,
                // Denylist semantics — empty = all skills allowed.
                disabledSkills: newKeyDisabledSkills || [],
                rateLimitRequests: noRateLimit ? null : newKeyRateLimitRequests,
                rateLimitTokens: noTokenLimit ? null : newKeyRateLimitTokens,
                bearerOnly: bearerOnly
            }),
        })
        .then(res => res.json())
        .then(data => {
            setCreatedKeyData(data);
            setNewKeyName('');
            setNewKeyPermissions(['query', 'models']);
            setNewKeyDisabledSkills([]);
            setNewKeyRateLimitRequests(60);
            setNewKeyRateLimitTokens(100000);
            setNoRateLimit(false);
            setNoTokenLimit(false);
            setBearerOnly(false);
            fetchApiKeys();
            showSnackbar('API key created successfully', 'success');
        })
        .catch(error => showSnackbar(`Failed to create API key: ${error.message}`, 'error'));
    };

    const handleDeleteApiKey = (id, name) => {
        if (!confirm(`Are you sure you want to delete the API key "${name}"?`)) {
            return;
        }

        fetch(`/api/api-keys/${id}`, {
            method: 'DELETE',
        })
        .then(res => res.json())
        .then(() => {
            fetchApiKeys();
            showSnackbar('API key deleted', 'success');
        })
        .catch(error => showSnackbar(`Failed to delete API key: ${error.message}`, 'error'));
    };

    const handleToggleApiKeyActive = (id, currentActive) => {
        fetch(`/api/api-keys/${id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ active: !currentActive })
        })
        .then(res => res.json())
        .then(() => {
            fetchApiKeys();
            showSnackbar(`API key ${currentActive ? 'deactivated' : 'activated'}`, 'success');
        })
        .catch(error => showSnackbar(`Failed to update API key: ${error.message}`, 'error'));
    };

    const handleClearApiKeyUsage = (id, name) => {
        fetch(`/api/api-keys/${id}/clear-usage`, {
            method: 'POST',
        })
        .then(res => res.json())
        .then(() => {
            fetchApiKeys();
            showSnackbar(`Token usage cleared for "${name}"`, 'success');
        })
        .catch(error => showSnackbar(`Failed to clear usage: ${error.message}`, 'error'));
    };

    const handleStartEditApiKey = (key) => {
        setEditingKey(key);
        setEditKeyName(key.name);
        setEditKeyPermissions(key.permissions || []);
        setEditKeyDisabledSkills(Array.isArray(key.disabledSkills) ? key.disabledSkills : []);
        setEditKeyRateLimitRequests(key.rateLimitRequests || 60);
        setEditKeyRateLimitTokens(key.rateLimitTokens || 100000);
        setEditNoRateLimit(key.rateLimitRequests === null);
        setEditNoTokenLimit(key.rateLimitTokens === null);
    };

    const handleUpdateApiKey = () => {
        if (!editingKey || !editKeyName.trim()) {
            showSnackbar('Please provide a name for the API key', 'warning');
            return;
        }

        fetch(`/api/api-keys/${editingKey.id}`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                name: editKeyName,
                permissions: editKeyPermissions,
                // Denylist semantics — empty = all skills allowed.
                disabledSkills: editKeyDisabledSkills || [],
                // Clear any legacy whitelist when the user edits through the
                // new UI; otherwise an old allowedSkills:[non-empty] would keep
                // overriding the new disabledSkills picker.
                allowedSkills: null,
                rateLimitRequests: editNoRateLimit ? null : editKeyRateLimitRequests,
                rateLimitTokens: editNoTokenLimit ? null : editKeyRateLimitTokens
            }),
        })
        .then(res => res.json())
        .then(() => {
            setEditingKey(null);
            fetchApiKeys();
            showSnackbar('API key updated successfully', 'success');
        })
        .catch(error => showSnackbar(`Failed to update API key: ${error.message}`, 'error'));
    };

    return (
        <Grid container spacing={3}>
            <Grid item xs={12}>
                <Card>
                    <CardContent>
                        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: { xs: 'flex-start', sm: 'center' }, mb: { xs: 2, sm: 3 }, gap: 1.5 }}>
                            <SectionHeader
                                icon={<VpnKeyIcon />}
                                title="API Key Management"
                                subtitle="Create and manage API keys for programmatic access"
                            />
                            <Button
                                variant="contained"
                                size={isMobile ? 'small' : 'medium'}
                                startIcon={<AddIcon />}
                                onClick={() => setShowCreateKeyDialog(!showCreateKeyDialog)}
                                sx={{ flexShrink: 0, whiteSpace: 'nowrap' }}
                            >
                                {isMobile ? 'Create' : 'Create API Key'}
                            </Button>
                        </Box>

                        {/* Create Key Form */}
                        <Collapse in={showCreateKeyDialog}>
                            <Card variant="outlined" sx={{ mb: 3, p: 2, bgcolor: 'background.default' }}>
                                <Typography variant="subtitle2" sx={{ mb: 2, fontWeight: 600 }}>
                                    New API Key
                                </Typography>
                                <Grid container spacing={2}>
                                    <Grid item xs={12} md={6}>
                                        <TextField
                                            fullWidth
                                            size="small"
                                            label="Key Name"
                                            value={newKeyName}
                                            onChange={(e) => setNewKeyName(e.target.value)}
                                            placeholder="My API Key"
                                        />
                                    </Grid>
                                    <Grid item xs={12} md={6}>
                                        <FormControl fullWidth size="small">
                                            <InputLabel>Permissions</InputLabel>
                                            <Select
                                                multiple
                                                value={newKeyPermissions}
                                                onChange={(e) => setNewKeyPermissions(e.target.value)}
                                                label="Permissions"
                                            >
                                                <MenuItem value="query">Query Models</MenuItem>
                                                <MenuItem value="query_web">Query Web</MenuItem>
                                                <MenuItem value="agents">Manage Agents</MenuItem>
                                                <MenuItem value="skills">Manage Tools</MenuItem>
                                                <MenuItem value="automation">Automation</MenuItem>
                                                <MenuItem value="models">Manage Models</MenuItem>
                                                <MenuItem value="instances">Manage Instances</MenuItem>
                                                <MenuItem value="admin">Admin Access</MenuItem>
                                            </Select>
                                        </FormControl>
                                    </Grid>
                                    <Grid item xs={12}>
                                        <FormControlLabel
                                            control={
                                                <Switch
                                                    size="small"
                                                    checked={bearerOnly}
                                                    onChange={(e) => setBearerOnly(e.target.checked)}
                                                />
                                            }
                                            label="Bearer Token Only (no secret required)"
                                        />
                                        <Typography variant="caption" sx={{ display: 'block', mt: 0.5, color: 'text.secondary' }}>
                                            Bearer tokens can be used with "Authorization: Bearer &lt;token&gt;" header without requiring a secret.
                                        </Typography>
                                    </Grid>
                                    <Grid item xs={12}>
                                        <Autocomplete
                                            multiple
                                            size="small"
                                            options={skills.map(s => s.name).filter(Boolean)}
                                            value={newKeyDisabledSkills}
                                            onChange={(e, v) => setNewKeyDisabledSkills(v)}
                                            renderTags={(value, getTagProps) =>
                                                value.map((option, index) => (
                                                    <Chip variant="outlined" color="warning" label={option} size="small" {...getTagProps({ index })} key={option} />
                                                ))
                                            }
                                            renderInput={(params) => (
                                                <TextField
                                                    {...params}
                                                    size="small"
                                                    label="Disabled Skills"
                                                    placeholder="Block specific tools (optional)"
                                                    helperText="By default the key can call every enabled skill. Pick one or more here to BLOCK them for this key (e.g. disable file-write skills for a read-only omp key)."
                                                />
                                            )}
                                        />
                                    </Grid>
                                    <Grid item xs={12} md={6}>
                                        <Box>
                                            <FormControlLabel
                                                control={
                                                    <Switch
                                                        size="small"
                                                        checked={noRateLimit}
                                                        onChange={(e) => setNoRateLimit(e.target.checked)}
                                                    />
                                                }
                                                label="No Rate Limit"
                                            />
                                            {!noRateLimit && (
                                                <TextField
                                                    fullWidth
                                                    size="small"
                                                    type="number"
                                                    label="Rate Limit (req/min)"
                                                    value={newKeyRateLimitRequests}
                                                    onChange={(e) => setNewKeyRateLimitRequests(parseInt(e.target.value))}
                                                    sx={{ mt: 1 }}
                                                />
                                            )}
                                        </Box>
                                    </Grid>
                                    <Grid item xs={12} md={6}>
                                        <Box>
                                            <FormControlLabel
                                                control={
                                                    <Switch
                                                        size="small"
                                                        checked={noTokenLimit}
                                                        onChange={(e) => setNoTokenLimit(e.target.checked)}
                                                    />
                                                }
                                                label="No Token Limit"
                                            />
                                            {!noTokenLimit && (
                                                <TextField
                                                    fullWidth
                                                    size="small"
                                                    type="number"
                                                    label="Token Limit (tokens/day)"
                                                    value={newKeyRateLimitTokens}
                                                    onChange={(e) => setNewKeyRateLimitTokens(parseInt(e.target.value))}
                                                    sx={{ mt: 1 }}
                                                />
                                            )}
                                        </Box>
                                    </Grid>
                                    <Grid item xs={12}>
                                        <Box sx={{ display: 'flex', gap: 1 }}>
                                            <Button
                                                variant="contained"
                                                onClick={handleCreateApiKey}
                                                startIcon={<SaveIcon />}
                                            >
                                                Create Key
                                            </Button>
                                            <Button
                                                variant="outlined"
                                                onClick={() => setShowCreateKeyDialog(false)}
                                            >
                                                Cancel
                                            </Button>
                                        </Box>
                                    </Grid>
                                </Grid>
                            </Card>
                        </Collapse>

                        {/* Created Key Display */}
                        {createdKeyData && (
                            <Alert severity="success" sx={{ mb: 3 }} onClose={() => { setCreatedKeyData(null); setShowCreatedSecret(false); }}>
                                <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 1 }}>
                                    {createdKeyData.bearerOnly ? 'Bearer Token Created Successfully!' : 'API Key Created Successfully!'}
                                </Typography>
                                <Typography variant="body2" sx={{ mb: 1 }}>
                                    {createdKeyData.bearerOnly
                                        ? 'Save this Bearer token securely. Use it in the Authorization header: Bearer <token>'
                                        : 'Save these credentials securely. The secret will not be shown again.'}
                                </Typography>
                                <Box sx={{ fontFamily: 'monospace', fontSize: '0.75rem', bgcolor: 'rgba(0,0,0,0.2)', p: 1, borderRadius: 1, mb: 1 }}>
                                    <Box sx={{ mb: createdKeyData.bearerOnly ? 0 : 0.5 }}>
                                        <strong>{createdKeyData.bearerOnly ? 'Bearer Token:' : 'API Key:'}</strong> {createdKeyData.key}
                                        <IconButton size="small" onClick={() => copyToClipboard(createdKeyData.key)}>
                                            <ContentCopyIcon sx={{ fontSize: 14 }} />
                                        </IconButton>
                                    </Box>
                                    {!createdKeyData.bearerOnly && (
                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                                            <strong>Secret:</strong>
                                            {showCreatedSecret ? createdKeyData.secret : '•'.repeat(48)}
                                            <IconButton size="small" onClick={() => setShowCreatedSecret(!showCreatedSecret)}>
                                                {showCreatedSecret ? <VisibilityOffIcon sx={{ fontSize: 14 }} /> : <VisibilityIcon sx={{ fontSize: 14 }} />}
                                            </IconButton>
                                            {showCreatedSecret && (
                                                <IconButton size="small" onClick={() => copyToClipboard(createdKeyData.secret)}>
                                                    <ContentCopyIcon sx={{ fontSize: 14 }} />
                                                </IconButton>
                                            )}
                                        </Box>
                                    )}
                                </Box>
                            </Alert>
                        )}

                        {/* Edit Key Dialog */}
                        {editingKey && (
                            <Card variant="outlined" sx={{ mb: 3, p: 2, bgcolor: 'rgba(99, 102, 241, 0.05)', border: '1px solid var(--border-focus)' }}>
                                <Typography variant="subtitle2" sx={{ mb: 2, fontWeight: 600, color: 'primary.main' }}>
                                    Edit API Key: {editingKey.name}
                                </Typography>
                                <Grid container spacing={2}>
                                    <Grid item xs={12} md={6}>
                                        <TextField
                                            fullWidth
                                            size="small"
                                            label="Key Name"
                                            value={editKeyName}
                                            onChange={(e) => setEditKeyName(e.target.value)}
                                            placeholder="My API Key"
                                        />
                                    </Grid>
                                    <Grid item xs={12} md={6}>
                                        <FormControl fullWidth size="small">
                                            <InputLabel>Permissions</InputLabel>
                                            <Select
                                                multiple
                                                value={editKeyPermissions}
                                                onChange={(e) => setEditKeyPermissions(e.target.value)}
                                                label="Permissions"
                                            >
                                                <MenuItem value="query">Query Models</MenuItem>
                                                <MenuItem value="query_web">Query Web</MenuItem>
                                                <MenuItem value="agents">Manage Agents</MenuItem>
                                                <MenuItem value="skills">Manage Tools</MenuItem>
                                                <MenuItem value="automation">Automation</MenuItem>
                                                <MenuItem value="models">Manage Models</MenuItem>
                                                <MenuItem value="instances">Manage Instances</MenuItem>
                                                <MenuItem value="admin">Admin Access</MenuItem>
                                            </Select>
                                        </FormControl>
                                    </Grid>
                                    <Grid item xs={12}>
                                        <Autocomplete
                                            multiple
                                            size="small"
                                            options={skills.map(s => s.name).filter(Boolean)}
                                            value={editKeyDisabledSkills}
                                            onChange={(e, v) => setEditKeyDisabledSkills(v)}
                                            renderTags={(value, getTagProps) =>
                                                value.map((option, index) => (
                                                    <Chip variant="outlined" color="warning" label={option} size="small" {...getTagProps({ index })} key={option} />
                                                ))
                                            }
                                            renderInput={(params) => (
                                                <TextField
                                                    {...params}
                                                    size="small"
                                                    label="Disabled Skills"
                                                    placeholder="Block specific tools (optional)"
                                                    helperText="By default the key can call every enabled skill. Pick one or more here to BLOCK them for this key."
                                                />
                                            )}
                                        />
                                    </Grid>
                                    <Grid item xs={12} md={6}>
                                        <Box>
                                            <FormControlLabel
                                                control={
                                                    <Switch
                                                        size="small"
                                                        checked={editNoRateLimit}
                                                        onChange={(e) => setEditNoRateLimit(e.target.checked)}
                                                    />
                                                }
                                                label="No Rate Limit"
                                            />
                                            {!editNoRateLimit && (
                                                <TextField
                                                    fullWidth
                                                    size="small"
                                                    type="number"
                                                    label="Rate Limit (req/min)"
                                                    value={editKeyRateLimitRequests}
                                                    onChange={(e) => setEditKeyRateLimitRequests(parseInt(e.target.value))}
                                                    sx={{ mt: 1 }}
                                                />
                                            )}
                                        </Box>
                                    </Grid>
                                    <Grid item xs={12} md={6}>
                                        <Box>
                                            <FormControlLabel
                                                control={
                                                    <Switch
                                                        size="small"
                                                        checked={editNoTokenLimit}
                                                        onChange={(e) => setEditNoTokenLimit(e.target.checked)}
                                                    />
                                                }
                                                label="No Token Limit"
                                            />
                                            {!editNoTokenLimit && (
                                                <TextField
                                                    fullWidth
                                                    size="small"
                                                    type="number"
                                                    label="Token Limit (tokens/day)"
                                                    value={editKeyRateLimitTokens}
                                                    onChange={(e) => setEditKeyRateLimitTokens(parseInt(e.target.value))}
                                                    sx={{ mt: 1 }}
                                                />
                                            )}
                                        </Box>
                                    </Grid>
                                    <Grid item xs={12}>
                                        <Box sx={{ display: 'flex', gap: 1 }}>
                                            <Button
                                                variant="contained"
                                                onClick={handleUpdateApiKey}
                                                startIcon={<SaveIcon />}
                                            >
                                                Update Key
                                            </Button>
                                            <Button
                                                variant="outlined"
                                                onClick={() => setEditingKey(null)}
                                            >
                                                Cancel
                                            </Button>
                                        </Box>
                                    </Grid>
                                </Grid>
                            </Card>
                        )}

                        {/* API Keys List */}
                        {apiKeys.length === 0 ? (
                            <Box sx={{ textAlign: 'center', py: 4 }}>
                                <VpnKeyIcon sx={{ fontSize: 48, color: 'text.secondary', mb: 2 }} />
                                <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                                    No API keys created yet. Create one to get started.
                                </Typography>
                            </Box>
                        ) : (
                            <TableContainer sx={{ overflowX: { xs: 'visible', md: 'auto' } }}>
                                <Table size="small" className="ms-stacked" sx={stackedTableSx(['Name', 'Key', 'Secret', 'Permissions', 'Limits', 'Status', 'Tokens today', 'Created', 'Actions'])}>
                                    <TableHead>
                                        <TableRow>
                                            <TableCell>Name</TableCell>
                                            <TableCell>API Key</TableCell>
                                            <TableCell>API Secret</TableCell>
                                            <TableCell>Permissions</TableCell>
                                            <TableCell>Rate Limits</TableCell>
                                            <TableCell>Status</TableCell>
                                            <TableCell>Token Usage</TableCell>
                                            <TableCell>Created</TableCell>
                                            <TableCell>Actions</TableCell>
                                        </TableRow>
                                    </TableHead>
                                    <TableBody>
                                        {apiKeys.map((key) => (
                                            <TableRow key={key.id}>
                                                <TableCell>{key.name}</TableCell>
                                                <TableCell>
                                                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, fontFamily: 'monospace', fontSize: '0.7rem' }}>
                                                        {showSecrets[key.id] ? key.key : `${key.key?.substring(0, 12)}...`}
                                                        <Tooltip title={showSecrets[key.id] ? "Hide" : "Show"}>
                                                            <IconButton size="small" onClick={() => setShowSecrets(prev => ({ ...prev, [key.id]: !prev[key.id] }))}>
                                                                {showSecrets[key.id] ? <VisibilityOffIcon sx={{ fontSize: 12 }} /> : <VisibilityIcon sx={{ fontSize: 12 }} />}
                                                            </IconButton>
                                                        </Tooltip>
                                                        <Tooltip title="Copy">
                                                            <IconButton size="small" onClick={() => copyToClipboard(key.key)}>
                                                                <ContentCopyIcon sx={{ fontSize: 12 }} />
                                                            </IconButton>
                                                        </Tooltip>
                                                    </Box>
                                                </TableCell>
                                                <TableCell>
                                                    {key.bearerOnly ? (
                                                        <Chip label="Bearer Only" size="small" color="info" sx={{ fontSize: '0.65rem', height: 20 }} />
                                                    ) : (
                                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, fontFamily: 'monospace', fontSize: '0.7rem' }}>
                                                            {showSecrets[`${key.id}-secret`] ? (key.secret || '(Not stored)') : '•'.repeat(16)}
                                                            <Tooltip title={showSecrets[`${key.id}-secret`] ? "Hide" : "Show"}>
                                                                <IconButton size="small" onClick={() => setShowSecrets(prev => ({ ...prev, [`${key.id}-secret`]: !prev[`${key.id}-secret`] }))}>
                                                                    {showSecrets[`${key.id}-secret`] ? <VisibilityOffIcon sx={{ fontSize: 12 }} /> : <VisibilityIcon sx={{ fontSize: 12 }} />}
                                                                </IconButton>
                                                            </Tooltip>
                                                            {key.secret && (
                                                                <Tooltip title="Copy">
                                                                    <IconButton size="small" onClick={() => copyToClipboard(key.secret)}>
                                                                        <ContentCopyIcon sx={{ fontSize: 12 }} />
                                                                    </IconButton>
                                                                </Tooltip>
                                                            )}
                                                        </Box>
                                                    )}
                                                </TableCell>
                                                <TableCell>
                                                    <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                                                        {key.permissions?.map(p => (
                                                            <Chip key={p} label={p} size="small" variant="outlined" sx={{ fontSize: '0.65rem', height: 20 }} />
                                                        ))}
                                                    </Box>
                                                </TableCell>
                                                <TableCell sx={{ fontSize: '0.75rem' }}>
                                                    {key.rateLimitRequests ? `${key.rateLimitRequests}/min` : 'No Limit'}
                                                    <br />
                                                    {key.rateLimitTokens ? `${(key.rateLimitTokens / 1000).toFixed(0)}k/day` : 'No Limit'}
                                                </TableCell>
                                                <TableCell>
                                                    <Chip
                                                        label={key.active ? (key.stats?.isActive ? 'Active' : 'Idle') : 'Revoked'}
                                                        size="small"
                                                        color={key.active ? (key.stats?.isActive ? 'success' : 'default') : 'error'}
                                                        sx={{ fontSize: '0.7rem', height: 20 }}
                                                    />
                                                </TableCell>
                                                <TableCell sx={{ fontSize: '0.75rem' }}>
                                                    {key.rateLimitTokens ? (
                                                        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                                                            <Box>
                                                                {key.stats?.dailyTokens?.toLocaleString() || 0} / {(key.rateLimitTokens / 1000).toFixed(0)}k
                                                            </Box>
                                                            <Box sx={{ width: '100%', bgcolor: 'var(--bg-hover)', borderRadius: 1, height: 4, overflow: 'hidden' }}>
                                                                <Box sx={{
                                                                    width: `${Math.min(100, key.stats?.tokenUsagePercentage || 0)}%`,
                                                                    height: '100%',
                                                                    bgcolor: (key.stats?.tokenUsagePercentage || 0) > 90 ? 'error.main' :
                                                                             (key.stats?.tokenUsagePercentage || 0) > 70 ? 'warning.main' : 'success.main',
                                                                    transition: 'width 0.3s ease'
                                                                }} />
                                                            </Box>
                                                            <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                                                                {key.stats?.tokenUsagePercentage || 0}%
                                                            </Typography>
                                                        </Box>
                                                    ) : (
                                                        <Box sx={{ color: 'text.secondary' }}>
                                                            {key.stats?.dailyTokens?.toLocaleString() || 0}
                                                            <br />
                                                            <Typography variant="caption">No Limit</Typography>
                                                        </Box>
                                                    )}
                                                </TableCell>
                                                <TableCell sx={{ fontSize: '0.75rem' }}>
                                                    {new Date(key.createdAt).toLocaleDateString()}
                                                </TableCell>
                                                <TableCell>
                                                    <Box sx={{ display: 'flex', gap: 0.5 }}>
                                                        <Tooltip title="Edit">
                                                            <IconButton
                                                                size="small"
                                                                onClick={() => handleStartEditApiKey(key)}
                                                                color="primary"
                                                            >
                                                                <EditIcon sx={{ fontSize: 16 }} />
                                                            </IconButton>
                                                        </Tooltip>
                                                        <Tooltip title={key.active ? "Revoke" : "Activate"}>
                                                            <IconButton
                                                                size="small"
                                                                onClick={() => handleToggleApiKeyActive(key.id, key.active)}
                                                            >
                                                                {key.active ? <StopIcon sx={{ fontSize: 16 }} /> : <PlayArrowIcon sx={{ fontSize: 16 }} />}
                                                            </IconButton>
                                                        </Tooltip>
                                                        <Tooltip title="Clear Token Usage">
                                                            <IconButton
                                                                size="small"
                                                                onClick={() => handleClearApiKeyUsage(key.id, key.name)}
                                                                color="warning"
                                                            >
                                                                <RestartAltIcon sx={{ fontSize: 16 }} />
                                                            </IconButton>
                                                        </Tooltip>
                                                        <Tooltip title="Delete">
                                                            <IconButton
                                                                size="small"
                                                                onClick={() => handleDeleteApiKey(key.id, key.name)}
                                                                color="error"
                                                            >
                                                                <DeleteIcon sx={{ fontSize: 16 }} />
                                                            </IconButton>
                                                        </Tooltip>
                                                    </Box>
                                                </TableCell>
                                            </TableRow>
                                        ))}
                                    </TableBody>
                                </Table>
                            </TableContainer>
                        )}
                    </CardContent>
                </Card>
            </Grid>
        </Grid>
    );
}

export default React.memo(ApiKeysPanel);
