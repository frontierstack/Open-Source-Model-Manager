import React, { useEffect, useState } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import FormControl from '@mui/material/FormControl';
import FormControlLabel from '@mui/material/FormControlLabel';
import InputLabel from '@mui/material/InputLabel';
import MenuItem from '@mui/material/MenuItem';
import Select from '@mui/material/Select';
import Switch from '@mui/material/Switch';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { defaultEngineForm, EngineHint, EnginePicker, EngineLoadForm } from './EnginesCard';
import DialogHead from './shared/DialogHead';
import GpuSelector from './shared/GpuSelector';
import MobileMore from './shared/MobileMore';
import useBackClose from './shared/useBackClose';
import {
    useGpuInventory, useHfLoadConfig, useHfLoadDialog, useLibraryLoadDialog, useLlamacppConfig,
} from './shared/loadState';

// The two model load dialogs: a Hugging Face repo, and a model in the library.
export default function LoadDialogs({ showSnackbar, fetchInstances, fetchModels, models, isMobile }) {
    const [hfLoadDialog, setHfLoadDialog] = useHfLoadDialog();
    const [gpuInventory, setGpuInventory] = useGpuInventory();
    const [hfLoadConfig, setHfLoadConfig] = useHfLoadConfig();
    const [hfLoading, setHfLoading] = useState(false);
    const [llamacppLoadDialog, setLlamacppLoadDialog] = useLibraryLoadDialog();
    const [llamacppLoading, setLlamacppLoading] = useState(false);
    const [llamacppConfig, setLlamacppConfig] = useLlamacppConfig();
    const closeHf = () => !hfLoading && setHfLoadDialog({ open: false, repoId: '', format: '' });
    const closeLibrary = () => !llamacppLoading && setLlamacppLoadDialog({ open: false, modelName: '' });
    useBackClose(hfLoadDialog.open, closeHf);
    useBackClose(llamacppLoadDialog.open, closeLibrary);
    // N-gram table facts + the server's auto placement for the model in the
    // load dialog (null = not fetched / model has none).
    const [ngramInfo, setNgramInfo] = useState(null);
    const [loadingOptimalSettings, setLoadingOptimalSettings] = useState(false);
    const [optimalSettingsNotes, setOptimalSettingsNotes] = useState([]);

    useEffect(() => {
        if (!llamacppLoadDialog.open || !llamacppLoadDialog.modelName) { setNgramInfo(null); return undefined; }
        let cancelled = false;
        const t = setTimeout(() => {
            const q = new URLSearchParams({
                contextSize: String(llamacppConfig.contextSize || 4096),
                cacheTypeK: llamacppConfig.cacheTypeK || 'f16',
                cacheTypeV: llamacppConfig.cacheTypeV || 'f16',
                nGpuLayers: String(llamacppConfig.nGpuLayers ?? -1),
                mode: llamacppConfig.ngramOffload || 'auto',
            });
            if (Array.isArray(llamacppConfig.gpuDevices) && llamacppConfig.gpuDevices.length) q.set('gpuDevices', llamacppConfig.gpuDevices.join(','));
            if (llamacppConfig.ngramTable) q.set('table', llamacppConfig.ngramTable);
            fetch(`/api/models/${encodeURIComponent(llamacppLoadDialog.modelName)}/ngram-table?${q}`)
                .then(r => r.ok ? r.json() : null)
                .then(d => { if (!cancelled) setNgramInfo(d && d.supported ? d : null); })
                .catch(() => { if (!cancelled) setNgramInfo(null); });
        }, 250);
        return () => { cancelled = true; clearTimeout(t); };
    }, [llamacppLoadDialog.open, llamacppLoadDialog.modelName, llamacppConfig.contextSize, llamacppConfig.cacheTypeK, llamacppConfig.cacheTypeV, llamacppConfig.nGpuLayers, llamacppConfig.gpuDevices, llamacppConfig.ngramOffload, llamacppConfig.ngramTable]);

    const handleLoadHf = () => {
        const { repoId, format } = hfLoadDialog;
        if (!repoId) return;
        setHfLoading(true);
        fetch('/api/models/load-hf', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                repoId,
                format,
                engine: hfLoadConfig.engine || 'auto',
                maxModelLen: Number(hfLoadConfig.maxModelLen) || 4096,
                memFractionStatic: Number(hfLoadConfig.memFractionStatic) || 0.88,
                tensorParallelSize: Number(hfLoadConfig.tensorParallelSize) || 1,
                cpuOffloadGb: Number(hfLoadConfig.cpuOffloadGb) || 0,
                kvCacheDtype: hfLoadConfig.kvCacheDtype || 'auto',
                trustRemoteCode: !!hfLoadConfig.trustRemoteCode,
                enforceEager: !!hfLoadConfig.enforceEager,
                contextShift: !!hfLoadConfig.contextShift,
                disableThinking: !!hfLoadConfig.disableThinking,
                compressMemory: !!hfLoadConfig.compressMemory,
                toolCallParser: hfLoadConfig.toolCallParser || undefined,
                gpuDevices: hfLoadConfig.gpuDevices || []
            })
        })
        .then(async res => {
            const body = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
            return body;
        })
        .then(data => {
            showSnackbar(`sglang starting "${repoId}" on port ${data.port} — first launch will download weights`, 'success');
            setHfLoadDialog({ open: false, repoId: '', format: '' });
            fetchInstances();
        })
        .catch(err => showSnackbar(`Load failed: ${err.message}`, 'error'))
        .finally(() => setHfLoading(false));
    };

    // Live per-GPU free VRAM + which instance already occupies each card.
    const refreshGpuInventory = () => {
        fetch('/api/system/resources')
            .then(r => r.json())
            .then(d => setGpuInventory(Array.isArray(d?.gpu?.gpus) ? d.gpu.gpus : []))
            .catch(() => {});
    };

    // The load dialog offers every engine that can run the model
    // (GET /api/models/:name/engines); llama.cpp keeps its full form, Strata
    // and SGLang get their own settings.
    const [loadEngines, setLoadEngines] = useState(null);
    const [loadEngine, setLoadEngine] = useState('llamacpp');
    // Settings per engine; each starts from that engine's defaults for the model.
    const [engineForms, setEngineForms] = useState({});
    const loadEngineOption = ((loadEngines && loadEngines.engines) || []).find(e => e.id === loadEngine);
    const engineForm = { ...defaultEngineForm(loadEngineOption), ...(engineForms[loadEngine] || {}) };
    const setEngineForm = (f) => setEngineForms(prev => ({ ...prev, [loadEngine]: f }));
    const pickLoadEngine = (id) => setLoadEngine(id);
    // A model was picked in the library: which engines can run it, and which one
    // to offer first.
    const libraryModel = llamacppLoadDialog.open ? llamacppLoadDialog.modelName : '';
    useEffect(() => {
        if (!libraryModel) return undefined;
        let cancelled = false;
        refreshGpuInventory();
        setLoadEngines(null);
        setEngineForms({});
        setLoadEngine('llamacpp');
        fetch(`/api/models/${encodeURIComponent(libraryModel)}/engines`, { credentials: 'include' })
            .then(r => (r.ok ? r.json() : null))
            .catch(() => null)
            .then((d) => {
                if (cancelled) return;
                setLoadEngines(d || { engines: [], recommended: 'llamacpp' });
                if (d) pickLoadEngine(d.recommended || 'llamacpp');
            });
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [libraryModel]);

    const handleLoadOtherEngine = () => {
        const modelName = llamacppLoadDialog.modelName;
        const opt = ((loadEngines && loadEngines.engines) || []).find(e => e.id === loadEngine);
        if (!modelName || !opt) return;
        setLlamacppLoading(true);
        const f = engineForm;
        const req = loadEngine === 'image'
            ? fetch('/api/image/load', {
                method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ model: modelName, defaultMode: f.defaultMode || undefined, ...(Array.isArray(f.gpus) && f.gpus.length ? { gpuDevices: f.gpus } : {}) }),
            })
            : loadEngine === 'strata'
            ? fetch('/api/engines/strata/load', {
                method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ size: opt.strataSize, context: f.context, kv: f.kv, parallel: f.parallel, contextShift: f.contextShift, compressMemory: f.compressMemory, ...(f.gpu && f.gpu !== 'auto' ? { gpuDevices: [Number(f.gpu)] } : {}) }),
            })
            : fetch(`/api/models/${encodeURIComponent(modelName)}/load`, {
                method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ backend: 'sglang', maxModelLen: f.maxModelLen, kvCacheDtype: f.kvCacheDtype, maxRunningRequests: f.maxRunningRequests, memFractionStatic: f.memFractionStatic, contextShift: f.contextShift, compressMemory: f.compressMemory, gpuDevices: llamacppConfig.gpuDevices || [] }),
            });
        req.then(r => r.json().catch(() => ({})).then(d => { if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`); return d; }))
            .then((d) => {
                showSnackbar(d.downloading
                    ? `Downloading the text encoder and VAE for ${d.name || modelName} first — it loads by itself when they are in (progress in Logs)`
                    : `${opt.label} is starting ${d.name || modelName} — progress appears in Logs`, 'success');
                fetchModels();
                fetchInstances();
                setLlamacppLoadDialog({ open: false, modelName: '' });
            })
            .catch(e => showSnackbar(e.message, 'error'))
            .finally(() => setLlamacppLoading(false));
    };

    const handleLoadLlamacppFromDialog = () => {
        const modelName = llamacppLoadDialog.modelName;
        if (!modelName) return;
        setLlamacppLoading(true);
        const config = { backend: 'llamacpp', ...llamacppConfig };

        fetch(`/api/models/${encodeURIComponent(modelName)}/load`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(config),
        })
        .then(response => {
            if (!response.ok) {
                return response.json().then(err => { throw new Error(err.error || 'Failed to load model'); });
            }
            return response.json();
        })
        .then(data => {
            showSnackbar(`Instance running on port ${data.port} (${data.backend})`, 'success');
            fetchModels();
            fetchInstances();
            setLlamacppLoadDialog({ open: false, modelName: '' });
        })
        .catch(error => showSnackbar(error.message, 'error'))
        .finally(() => setLlamacppLoading(false));
    };

    // Fetch optimal settings based on hardware and model size
    const fetchOptimalSettings = async (model) => {
        if (!model || !model.fileSize) {
            showSnackbar('Model file size information not available', 'warning');
            return;
        }

        setLoadingOptimalSettings(true);
        setOptimalSettingsNotes([]);

        try {
            const response = await fetch('/api/system/optimal-settings', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    modelFileSize: model.fileSize,
                    modelName: model.name,
                    backend: 'llamacpp',
                    gpuDevices: llamacppConfig.gpuDevices || []
                }),
            });

            if (!response.ok) {
                const err = await response.json();
                throw new Error(err.error || 'Failed to get optimal settings');
            }

            const data = await response.json();

            setLlamacppConfig(prev => ({
                ...prev,
                nGpuLayers: data.settings.nGpuLayers,
                contextSize: data.settings.contextSize,
                flashAttention: data.settings.flashAttention,
                cacheTypeK: data.settings.cacheTypeK,
                cacheTypeV: data.settings.cacheTypeV,
                threads: data.settings.threads,
                parallelSlots: data.settings.parallelSlots,
                batchSize: data.settings.batchSize,
                ubatchSize: data.settings.ubatchSize,
                repeatPenalty: data.settings.repeatPenalty,
                repeatLastN: data.settings.repeatLastN,
                presencePenalty: data.settings.presencePenalty,
                frequencyPenalty: data.settings.frequencyPenalty,
                swaFull: data.settings.swaFull === true,
                splitMode: data.settings.splitMode || '',
                backendSampling: data.settings.backendSampling === true,
                specNgram: data.settings.specNgram === true,
                ...(data.settings.ngramOffload ? { ngramOffload: data.settings.ngramOffload } : {}),
                ...(data.settings.specType ? { specType: data.settings.specType } : {}),
                ...(data.settings.specDraftNMax ? { specDraftNMax: data.settings.specDraftNMax } : {})
            }));

            setOptimalSettingsNotes(data.notes || []);

            const hardwareInfo = data.hardware.gpuFreeGB
                ? `${data.hardware.gpuCount} GPU(s) · ${data.hardware.gpuFreeGB}/${data.hardware.gpuMemoryGB}GB free, ${data.hardware.cpuCores} CPU cores`
                : `${data.hardware.gpuCount} GPU(s) with ${data.hardware.gpuMemoryGB}GB VRAM, ${data.hardware.cpuCores} CPU cores`;
            showSnackbar(`Optimal settings applied for ${model.name} (${hardwareInfo})`, 'success');
        } catch (error) {
            showSnackbar(error.message, 'error');
        } finally {
            setLoadingOptimalSettings(false);
        }
    };

    return (
        <>
            {/* Load HuggingFace repo via sglang (non-GGUF formats) */}
            <Dialog
                open={hfLoadDialog.open}
                onClose={closeHf}
                maxWidth="sm"
                fullWidth
                fullScreen={isMobile}
            >
                <DialogHead
                    onClose={closeHf}
                    disabled={hfLoading}
                    note={`${hfLoadDialog.format ? `${hfLoadDialog.format.toUpperCase()} · ` : ''}The engine downloads weights from HuggingFace on first start`}
                    sx={{ pb: 1 }}
                >
                    Load from Hugging Face
                </DialogHead>
                <DialogContent>
                    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: { xs: 0, md: 1 } }}>
                        {isMobile ? (
                            <div className="mabout">
                                <h3>{hfLoadDialog.repoId}</h3>
                                <p>
                                    {hfLoadDialog.format === 'cached'
                                        ? 'Already downloaded: the files in the cache are used.'
                                        : `${hfLoadDialog.format ? `${hfLoadDialog.format.toUpperCase()}. ` : ''}The engine downloads the weights from Hugging Face on first start.`}
                                </p>
                            </div>
                        ) : (
                            <TextField
                                label="HuggingFace repo"
                                value={hfLoadDialog.repoId}
                                disabled
                                size="small"
                                InputProps={{ sx: { fontFamily: 'monospace' } }}
                            />
                        )}
                        <EngineHint hfRepoId={hfLoadDialog.open ? hfLoadDialog.repoId : ''} format={hfLoadDialog.format} />
                        <FormControl size="small" fullWidth>
                            <InputLabel>Engine</InputLabel>
                            <Select
                                label="Engine"
                                value={hfLoadConfig.engine || 'auto'}
                                onChange={e => setHfLoadConfig(c => ({ ...c, engine: e.target.value }))}
                            >
                                <MenuItem value="auto">Automatic</MenuItem>
                                <MenuItem value="sglang">SGLang</MenuItem>
                                <MenuItem value="vllm">vLLM</MenuItem>
                            </Select>
                        </FormControl>
                        <GpuSelector
                            gpus={gpuInventory}
                            value={hfLoadConfig.gpuDevices}
                            onChange={next => setHfLoadConfig(c => ({
                                ...c,
                                gpuDevices: next,
                                // sglang shards across every VISIBLE card, so the
                                // tensor-parallel size follows the pin.
                                tensorParallelSize: next.length ? next.length : (gpuInventory.length || c.tensorParallelSize)
                            }))}
                            disabled={hfLoading}
                        />

                        <TextField
                            label="Max model length (context window)"
                            type="number"
                            value={hfLoadConfig.maxModelLen}
                            onChange={e => setHfLoadConfig(c => ({ ...c, maxModelLen: e.target.value }))}
                            inputProps={{ min: 256, max: 1048576, step: 1024 }}
                            size="small"
                            helperText="Larger = more VRAM. The chat tool catalog is ~7K tokens, so set ≥16K for chat use."
                        />
                        <TextField
                            label="GPU memory utilization"
                            type="number"
                            value={hfLoadConfig.memFractionStatic}
                            onChange={e => setHfLoadConfig(c => ({ ...c, memFractionStatic: e.target.value }))}
                            inputProps={{ min: 0.1, max: 1.0, step: 0.05 }}
                            size="small"
                            helperText="Fraction of GPU memory sglang may use (0.1–1.0)."
                        />
                        <TextField
                            label="Tensor parallel size"
                            type="number"
                            value={hfLoadConfig.tensorParallelSize}
                            onChange={e => setHfLoadConfig(c => ({ ...c, tensorParallelSize: e.target.value }))}
                            inputProps={{ min: 1, max: 8, step: 1 }}
                            size="small"
                            helperText="Number of GPUs to split the model across. Auto-prefilled to all detected GPUs."
                        />
                        <TextField
                            label="CPU offload (GB)"
                            type="number"
                            value={hfLoadConfig.cpuOffloadGb}
                            onChange={e => setHfLoadConfig(c => ({ ...c, cpuOffloadGb: e.target.value }))}
                            inputProps={{ min: 0, max: 256, step: 1 }}
                            size="small"
                            helperText="Move N GB of weights to CPU RAM to fit a larger model. 0 = GPU only."
                        />
                        <FormControl size="small">
                            <InputLabel>KV cache dtype</InputLabel>
                            <Select
                                label="KV cache dtype"
                                value={hfLoadConfig.kvCacheDtype}
                                onChange={e => setHfLoadConfig(c => ({ ...c, kvCacheDtype: e.target.value }))}
                            >
                                <MenuItem value="auto">auto</MenuItem>
                                <MenuItem value="fp8">fp8</MenuItem>
                            </Select>
                        </FormControl>
                        <FormControl size="small">
                            <InputLabel>Tool-call parser</InputLabel>
                            <Select
                                label="Tool-call parser"
                                displayEmpty={isMobile}
                                value={hfLoadConfig.toolCallParser}
                                onChange={e => setHfLoadConfig(c => ({ ...c, toolCallParser: e.target.value }))}
                            >
                                <MenuItem value="">auto-detect from repo name</MenuItem>
                                <MenuItem value="hermes">hermes (Qwen, OpenChat, default)</MenuItem>
                                <MenuItem value="qwen3_coder">qwen3_coder</MenuItem>
                                <MenuItem value="llama3_json">llama3_json</MenuItem>
                                <MenuItem value="mistral">mistral</MenuItem>
                                <MenuItem value="deepseek_v3">deepseek_v3</MenuItem>
                                <MenuItem value="phi4_mini_json">phi4_mini_json</MenuItem>
                                <MenuItem value="glm45">glm45</MenuItem>
                                <MenuItem value="granite">granite</MenuItem>
                            </Select>
                        </FormControl>
                        <FormControlLabel
                            control={<Switch checked={hfLoadConfig.contextShift} onChange={e => setHfLoadConfig(c => ({ ...c, contextShift: e.target.checked }))} />}
                            label="Context shift (auto-truncate to fit context window)"
                        />
                        <FormControlLabel
                            control={<Switch checked={hfLoadConfig.disableThinking} onChange={e => setHfLoadConfig(c => ({ ...c, disableThinking: e.target.checked }))} />}
                            label="Disable thinking (suppress <think> blocks for reasoning models)"
                        />
                        <FormControlLabel
                            control={<Switch checked={hfLoadConfig.compressMemory} onChange={e => setHfLoadConfig(c => ({ ...c, compressMemory: e.target.checked }))} />}
                            label="AIMem (compress older conversation messages)"
                        />
                        <FormControlLabel
                            control={<Switch checked={hfLoadConfig.trustRemoteCode} onChange={e => setHfLoadConfig(c => ({ ...c, trustRemoteCode: e.target.checked }))} />}
                            label="Trust remote code (required for some custom architectures)"
                        />
                        <FormControlLabel
                            control={<Switch checked={hfLoadConfig.enforceEager} onChange={e => setHfLoadConfig(c => ({ ...c, enforceEager: e.target.checked }))} />}
                            label="Enforce eager (disable CUDA graphs)"
                        />
                        <Typography variant="caption" sx={{ color: 'text.secondary', mt: -1.5, ml: { xs: 0, md: 5 } }}>
                            Off (default) uses CUDA graphs for ~10-30% more throughput. Flip ON only if you hit cudaErrorUnsupportedPtxVersion (older driver / arch).
                        </Typography>
                    </Box>
                </DialogContent>
                <DialogActions>
                    {!isMobile && (
                        <Button onClick={() => setHfLoadDialog({ open: false, repoId: '', format: '' })} disabled={hfLoading}>
                            Cancel
                        </Button>
                    )}
                    <Button onClick={handleLoadHf} variant="contained" disabled={hfLoading}>
                        {hfLoading ? <CircularProgress size={18} /> : { sglang: 'Load with SGLang', vllm: 'Load with vLLM' }[hfLoadConfig.engine] || 'Load'}
                    </Button>
                </DialogActions>
            </Dialog>

            {/* llama.cpp Load Dialog — opened by clicking Load on a downloaded
                GGUF model. Mirrors the HF sglang dialog so the user gets the same
                "configure and launch" pattern for both backends. */}
            <Dialog
                open={llamacppLoadDialog.open}
                onClose={closeLibrary}
                maxWidth="sm"
                fullWidth
                fullScreen={isMobile}
            >
                <DialogHead onClose={closeLibrary} disabled={llamacppLoading} note="Pick the engine, then its settings" sx={{ pb: 1 }}>
                    Load model
                </DialogHead>
                <DialogContent>
                    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: { xs: 0, md: 1 } }}>
                        {isMobile ? <div className="mabout"><h3>{llamacppLoadDialog.modelName}</h3></div> : (
                            <TextField
                                label="Model"
                                value={llamacppLoadDialog.modelName}
                                disabled
                                size="small"
                                InputProps={{ sx: { fontFamily: 'monospace' } }}
                            />
                        )}
                        <EnginePicker
                            engines={loadEngines && loadEngines.engines}
                            recommended={loadEngines && loadEngines.recommended}
                            value={loadEngine}
                            onChange={(id) => pickLoadEngine(id)}
                            disabled={llamacppLoading}
                        />
                        {loadEngine !== 'llamacpp' && (
                            <EngineLoadForm
                                engine={loadEngine}
                                option={((loadEngines && loadEngines.engines) || []).find(e => e.id === loadEngine)}
                                gpus={(loadEngines && loadEngines.gpus) || []}
                                form={engineForm}
                                setForm={setEngineForm}
                            />
                        )}
                        {loadEngine === 'llamacpp' && (<>

                        {/* Optimal Settings — moved from the old Launch Settings
                            panel into the dialog so the user can apply them per
                            launch, not as a global default. */}
                        {(() => {
                            const matchedModel = models.find(m => m.name === llamacppLoadDialog.modelName);
                            return matchedModel?.fileSize ? (
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, p: { md: 1 }, bgcolor: { md: 'action.hover' }, borderRadius: 1 }}>
                                    <Typography variant="caption" sx={{ flex: 1, color: 'text.secondary' }}>
                                        {(matchedModel.fileSize / 1024 / 1024 / 1024).toFixed(1)} GB on disk
                                    </Typography>
                                    <Button
                                        size="small"
                                        variant="outlined"
                                        startIcon={loadingOptimalSettings ? <CircularProgress size={14} color="inherit" /> : null}
                                        onClick={() => fetchOptimalSettings(matchedModel)}
                                        disabled={loadingOptimalSettings}
                                    >
                                        Apply Optimal
                                    </Button>
                                </Box>
                            ) : null;
                        })()}
                        {optimalSettingsNotes.length > 0 && (
                            <Box>
                                {optimalSettingsNotes.map((note, idx) => (
                                    <Alert key={idx} severity="info" sx={{ py: 0, mb: 0.5, '& .MuiAlert-message': { fontSize: '0.75rem' } }}>
                                        {note}
                                    </Alert>
                                ))}
                            </Box>
                        )}

                        <GpuSelector
                            gpus={gpuInventory}
                            value={llamacppConfig.gpuDevices}
                            onChange={next => setLlamacppConfig(c => ({ ...c, gpuDevices: next }))}
                            disabled={llamacppLoading}
                        />

                        {(gpuInventory || []).length > 1 && (
                            <Tooltip title="How the model is spread across several GPUs. Layer: the cards take turns (more VRAM, not more speed). Tensor: both cards read half of every weight at once — measured +65-85% generation speed on 2 cards, with cold prefill of long prompts about half as fast. Tensor needs exactly 2 cards (pick them above)." placement="top-start">
                                <FormControl size="small">
                                    <InputLabel>Multi-GPU split</InputLabel>
                                    <Select
                                        value={llamacppConfig.splitMode || ''}
                                        displayEmpty={isMobile}
                                        label="Multi-GPU split"
                                        onChange={e => {
                                            const next = { ...llamacppConfig, splitMode: e.target.value };
                                            // Measured: MTP draft n-max 2 is fastest under a tensor
                                            // split, 3 under a layer split. Follow the mode unless
                                            // the user picked another value.
                                            if (e.target.value === 'tensor' && Number(next.specDraftNMax) === 3) next.specDraftNMax = 2;
                                            else if (e.target.value !== 'tensor' && llamacppConfig.splitMode === 'tensor' && Number(next.specDraftNMax) === 2) next.specDraftNMax = 3;
                                            if (e.target.value === 'tensor') next.backendSampling = false;
                                            setLlamacppConfig(next);
                                        }}
                                    >
                                        <MenuItem value="">Layer (default — cards take turns)</MenuItem>
                                        <MenuItem value="tensor">Tensor (parallel — 2 GPUs, fastest generation)</MenuItem>
                                        <MenuItem value="row">Row (legacy parallel split)</MenuItem>
                                    </Select>
                                </FormControl>
                            </Tooltip>
                        )}

                        {ngramInfo && (() => {
                            const gb = (n) => `${(Number(n || 0) / 1e9).toFixed(1)} GB`;
                            const where = { gpu: 'VRAM', ram: 'system RAM', disk: 'the SSD (read on demand)' };
                            const plan = ngramInfo.plan || {};
                            const ownLabel = `Model's own table${ngramInfo.tableSource === 'bundled' && ngramInfo.tableType ? ` (${ngramInfo.tableType}, ${gb(ngramInfo.tableBytes)})` : ''}`;
                            return (
                                <Box sx={{ p: 1.5, border: '1px solid', borderColor: 'divider', borderRadius: 1, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                                    <Box>
                                        <Typography variant="subtitle2">N-gram table</Typography>
                                        <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block' }}>
                                            This model has a {gb(ngramInfo.tableBytes)} n-gram lookup table{ngramInfo.ngramSize ? ` (${ngramInfo.ngramSize}-grams)` : ''}. Each token reads only a few rows of it, so it can stay out of VRAM.
                                        </Typography>
                                    </Box>
                                    <Tooltip title="Auto: VRAM only when the model, the table and the context all fit with room to spare; otherwise system RAM when it is free; otherwise the table stays on the SSD and rows are read as needed (the OS caches the ones in use)." placement="top-start">
                                        <FormControl size="small">
                                            <InputLabel>N-gram table location</InputLabel>
                                            <Select
                                                value={llamacppConfig.ngramOffload || 'auto'}
                                                label="N-gram table location"
                                                onChange={e => setLlamacppConfig(c => ({ ...c, ngramOffload: e.target.value }))}
                                                disabled={llamacppLoading}
                                            >
                                                <MenuItem value="auto">Auto{(llamacppConfig.ngramOffload || 'auto') === 'auto' && plan.placement ? ` — ${where[plan.placement]}` : ''}</MenuItem>
                                                <MenuItem value="gpu">VRAM{plan.fitsVram === false ? ' (does not fit well)' : ''}</MenuItem>
                                                <MenuItem value="ram">System RAM{plan.fitsRam === false ? ' (not enough free)' : ''}</MenuItem>
                                                <MenuItem value="disk">SSD, read on demand</MenuItem>
                                            </Select>
                                        </FormControl>
                                    </Tooltip>
                                    {(ngramInfo.tables || []).length > 0 && (
                                        <Tooltip title="Swap the table for one at another precision (llama.cpp --ple). A higher precision is closer to the original model; it costs RAM or SSD space, not VRAM, unless the table is placed in VRAM." placement="top-start">
                                            <FormControl size="small">
                                                <InputLabel>Table precision</InputLabel>
                                                <Select
                                                    value={llamacppConfig.ngramTable || ''}
                                                    displayEmpty={isMobile}
                                                    label="Table precision"
                                                    onChange={e => setLlamacppConfig(c => ({ ...c, ngramTable: e.target.value }))}
                                                    disabled={llamacppLoading}
                                                >
                                                    <MenuItem value="">{ownLabel}</MenuItem>
                                                    {ngramInfo.tables.map(t => (
                                                        <MenuItem key={t.name} value={t.name}>{t.type || 'table'} · {gb(t.bytes)} · {t.name}</MenuItem>
                                                    ))}
                                                </Select>
                                            </FormControl>
                                        </Tooltip>
                                    )}
                                    {plan.reason && (
                                        <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                                            {(llamacppConfig.ngramOffload || 'auto') === 'auto' ? `Auto picks ${where[plan.placement] || '—'}: ${plan.reason}.` : plan.reason}
                                            {ngramInfo.host?.availableBytes ? ` RAM free now: ${gb(ngramInfo.host.availableBytes)}.` : ''}
                                        </Typography>
                                    )}
                                    {(ngramInfo.missingParts || []).length > 0 && (
                                        <Alert severity="warning" sx={{ py: 0 }}>The model's table file is missing — finish the download or choose a table above.</Alert>
                                    )}
                                </Box>
                            );
                        })()}

                        <FormControl size="small">
                            <InputLabel>GPU Layers</InputLabel>
                            <Select
                                label="GPU Layers"
                                value={llamacppConfig.nGpuLayers}
                                onChange={e => setLlamacppConfig({ ...llamacppConfig, nGpuLayers: e.target.value })}
                            >
                                <MenuItem value={-1}>All (-1)</MenuItem>
                                <MenuItem value={0}>None (CPU)</MenuItem>
                                <MenuItem value={10}>10</MenuItem>
                                <MenuItem value={20}>20</MenuItem>
                                <MenuItem value={30}>30</MenuItem>
                                <MenuItem value={40}>40</MenuItem>
                                <MenuItem value={50}>50</MenuItem>
                                <MenuItem value={80}>80</MenuItem>
                                <MenuItem value={100}>100</MenuItem>
                            </Select>
                        </FormControl>
                        <FormControl size="small">
                            <InputLabel>Context Size</InputLabel>
                            <Select
                                label="Context Size"
                                value={llamacppConfig.contextSize}
                                onChange={e => setLlamacppConfig({ ...llamacppConfig, contextSize: e.target.value })}
                            >
                                <MenuItem value={2048}>2048</MenuItem>
                                <MenuItem value={4096}>4096</MenuItem>
                                <MenuItem value={8192}>8192</MenuItem>
                                <MenuItem value={16384}>16K</MenuItem>
                                <MenuItem value={32768}>32K</MenuItem>
                                <MenuItem value={65536}>64K</MenuItem>
                                <MenuItem value={131072}>128K</MenuItem>
                                <MenuItem value={262144}>256K</MenuItem>
                                <MenuItem value={524288}>512K</MenuItem>
                                <MenuItem value={1048576}>1M</MenuItem>
                            </Select>
                        </FormControl>

                        <MobileMore isMobile={isMobile} label="More settings">
                        <FormControl size="small">
                            <InputLabel>KV cache K</InputLabel>
                            <Select
                                label="KV cache K"
                                value={llamacppConfig.cacheTypeK}
                                onChange={e => setLlamacppConfig({ ...llamacppConfig, cacheTypeK: e.target.value })}
                            >
                                <MenuItem value="f16">f16 (default)</MenuItem>
                                <MenuItem value="q8_0">q8_0 (saves memory)</MenuItem>
                                <MenuItem value="q4_0">q4_0 (max savings)</MenuItem>
                            </Select>
                        </FormControl>
                        <FormControl size="small">
                            <InputLabel>KV cache V</InputLabel>
                            <Select
                                label="KV cache V"
                                value={llamacppConfig.cacheTypeV}
                                onChange={e => setLlamacppConfig({ ...llamacppConfig, cacheTypeV: e.target.value })}
                            >
                                <MenuItem value="f16">f16 (default)</MenuItem>
                                <MenuItem value="q8_0">q8_0 (saves memory)</MenuItem>
                                <MenuItem value="q4_0">q4_0 (max savings)</MenuItem>
                            </Select>
                        </FormControl>
                        {((llamacppConfig.cacheTypeK !== 'f16' || llamacppConfig.cacheTypeV !== 'f16') && !llamacppConfig.flashAttention) && (
                            <Alert severity="warning" sx={{ fontSize: '0.78rem', py: 0.5, '& .MuiAlert-message': { py: 0.5 } }}>
                                Quantized KV cache requires Flash Attention. llama.cpp will reject this combo at load. Enable the Flash Attention toggle below or revert KV cache to f16.
                            </Alert>
                        )}

                        <TextField
                            label="Threads"
                            type="number"
                            value={llamacppConfig.threads}
                            onChange={e => setLlamacppConfig({ ...llamacppConfig, threads: parseInt(e.target.value) || 0 })}
                            inputProps={{ min: 0, step: 1 }}
                            size="small"
                            helperText="0 = auto"
                        />
                        <FormControl size="small">
                            <InputLabel>Parallel Slots</InputLabel>
                            <Select
                                label="Parallel Slots"
                                value={llamacppConfig.parallelSlots}
                                onChange={e => setLlamacppConfig({ ...llamacppConfig, parallelSlots: e.target.value })}
                            >
                                <MenuItem value={1}>1</MenuItem>
                                <MenuItem value={2}>2</MenuItem>
                                <MenuItem value={4}>4</MenuItem>
                                <MenuItem value={8}>8</MenuItem>
                            </Select>
                        </FormControl>
                        <FormControl size="small">
                            <InputLabel>Batch Size</InputLabel>
                            <Select
                                label="Batch Size"
                                value={llamacppConfig.batchSize}
                                onChange={e => setLlamacppConfig({ ...llamacppConfig, batchSize: e.target.value })}
                            >
                                <MenuItem value={256}>256</MenuItem>
                                <MenuItem value={512}>512</MenuItem>
                                <MenuItem value={1024}>1024</MenuItem>
                                <MenuItem value={2048}>2048</MenuItem>
                                <MenuItem value={4096}>4096</MenuItem>
                                <MenuItem value={8192}>8192</MenuItem>
                                <MenuItem value={16384}>16384</MenuItem>
                            </Select>
                        </FormControl>
                        <FormControl size="small">
                            <InputLabel>Micro-batch</InputLabel>
                            <Select
                                label="Micro-batch"
                                value={llamacppConfig.ubatchSize}
                                onChange={e => setLlamacppConfig({ ...llamacppConfig, ubatchSize: e.target.value })}
                            >
                                <MenuItem value={128}>128</MenuItem>
                                <MenuItem value={256}>256</MenuItem>
                                <MenuItem value={512}>512</MenuItem>
                                <MenuItem value={1024}>1024</MenuItem>
                                <MenuItem value={2048}>2048</MenuItem>
                                <MenuItem value={4096}>4096</MenuItem>
                            </Select>
                        </FormControl>
                        <TextField
                            label="Host prompt cache (MiB)"
                            type="number"
                            value={llamacppConfig.cacheRam}
                            onChange={e => setLlamacppConfig({ ...llamacppConfig, cacheRam: e.target.value === '' ? '' : Math.max(0, parseInt(e.target.value, 10) || 0) })}
                            inputProps={{ min: 0, step: 1024 }}
                            size="small"
                            placeholder="auto"
                            helperText="System RAM llama.cpp may use to keep saved conversation states so switching chats skips the re-prefill. Blank = auto (about two full-context states, capped by this model's share of host RAM). 0 = off — lowest RAM use, every conversation switch re-reads its whole prompt."
                        />

                        <FormControlLabel
                            control={<Switch checked={llamacppConfig.flashAttention} onChange={e => setLlamacppConfig({ ...llamacppConfig, flashAttention: e.target.checked })} />}
                            label="Flash Attention"
                        />
                        <Tooltip title="Sample the next token on the GPU so only that token crosses PCIe instead of the whole vocabulary of logits (~1 MB per token on Qwen3.x). Measured +7% generation on a model alone on one card. Ignored under a tensor split." placement="top-start">
                            <FormControlLabel
                                control={<Switch checked={llamacppConfig.backendSampling === true && llamacppConfig.splitMode !== 'tensor'} disabled={llamacppConfig.splitMode === 'tensor'} onChange={e => setLlamacppConfig({ ...llamacppConfig, backendSampling: e.target.checked })} />}
                                label="GPU sampling"
                            />
                        </Tooltip>
                        <FormControlLabel
                            control={<Switch checked={llamacppConfig.contextShift} onChange={e => setLlamacppConfig({ ...llamacppConfig, contextShift: e.target.checked })} />}
                            label="Context shift (auto-truncate to fit context window)"
                        />
                        <FormControlLabel
                            control={<Switch checked={llamacppConfig.swaFull} onChange={e => setLlamacppConfig({ ...llamacppConfig, swaFull: e.target.checked })} />}
                            label="SWA full cache (sliding-window attention)"
                        />
                        <FormControlLabel
                            control={<Switch checked={!llamacppConfig.disableThinking} onChange={e => setLlamacppConfig({ ...llamacppConfig, disableThinking: !e.target.checked })} />}
                            label="Reasoning enabled (allow <think> blocks)"
                        />
                        <FormControlLabel
                            control={<Switch checked={llamacppConfig.compressMemory} onChange={e => setLlamacppConfig({ ...llamacppConfig, compressMemory: e.target.checked })} />}
                            label="AIMem (compress older conversation messages)"
                        />

                        {/* MTP (multi-token prediction / speculative decoding) —
                            llama.cpp PR #22673 (May 2026). Bottom of the dialog
                            because the default ('none') is silent serial
                            decode; only flip it on for an `-MTP-` variant
                            GGUF, or wire a draft model. Options carry a
                            primary label + a secondary description;
                            renderValue collapses the selected option back to
                            the short title so the field stays compact. */}
                        <Box sx={{ mt: 1, pt: 2, borderTop: '1px solid', borderColor: 'divider' }}>
                            <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block', mb: 1, fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                                MTP (advanced)
                            </Typography>
                            <Tooltip title="" placement="top-start">
                                <FormControl size="small" fullWidth>
                                    <InputLabel>MTP mode</InputLabel>
                                    <Select
                                        value={llamacppConfig.specType}
                                        label="MTP mode"
                                        onChange={e => setLlamacppConfig({ ...llamacppConfig, specType: e.target.value })}
                                        renderValue={(value) => ({
                                            'none': 'Off — serial decode (no MTP)',
                                            'draft-mtp': 'MTP heads (built into this model)',
                                            'draft-simple': 'Draft model (separate smaller GGUF)',
                                        }[value])}
                                    >
                                        <MenuItem value="none">
                                            <Box>
                                                <Typography variant="body2" sx={{ fontWeight: 600 }}>Off — serial decode (no MTP)</Typography>
                                                <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block' }}>
                                                    Default. One token per forward pass. Best when the model has no MTP heads and you don't want to manage a draft GGUF.
                                                </Typography>
                                            </Box>
                                        </MenuItem>
                                        <MenuItem value="draft-mtp">
                                            <Box>
                                                <Typography variant="body2" sx={{ fontWeight: 600 }}>MTP heads (built into this model)</Typography>
                                                <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block' }}>
                                                    Use the multi-token-prediction heads already baked into the GGUF. No second model needed. ~1.5–2× single-stream tok/s. Only works on <code>-MTP-</code> variant checkpoints: DeepSeek-V3 / R1, Qwen3-Next-MTP, Qwen3.5/3.6-MTP. Refuses to start on a plain non-MTP GGUF.
                                                </Typography>
                                            </Box>
                                        </MenuItem>
                                        <MenuItem value="draft-simple">
                                            <Box>
                                                <Typography variant="body2" sx={{ fontWeight: 600 }}>Draft model (separate smaller GGUF)</Typography>
                                                <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block' }}>
                                                    Classic speculative decoding: a small fast model proposes tokens, the main model verifies. Best when the draft shares the main model's tokenizer (e.g. Qwen2.5-0.5B-Instruct as draft for Qwen3-8B-Instruct). Specify the draft path below.
                                                </Typography>
                                            </Box>
                                        </MenuItem>
                                    </Select>
                                </FormControl>
                            </Tooltip>
                            {llamacppConfig.specType !== 'none' && (
                                <Tooltip title="" placement="top-start">
                                    <TextField
                                        size="small"
                                        type="number"
                                        label="Draft tokens per step"
                                        value={llamacppConfig.specDraftNMax}
                                        onChange={e => setLlamacppConfig({ ...llamacppConfig, specDraftNMax: Math.max(1, Math.min(16, Number(e.target.value) || 1)) })}
                                        inputProps={{ min: 1, max: 16 }}
                                        sx={{ mt: 1.5 }}
                                        fullWidth
                                    />
                                </Tooltip>
                            )}
                            {llamacppConfig.specType === 'draft-simple' && (
                                <Tooltip title="" placement="top-start">
                                    <TextField
                                        size="small"
                                        label="Draft model path"
                                        placeholder="/models/Qwen2.5-0.5B-Instruct-GGUF/qwen2.5-0.5b-instruct-q4_k_m.gguf"
                                        value={llamacppConfig.specDraftModel}
                                        onChange={e => setLlamacppConfig({ ...llamacppConfig, specDraftModel: e.target.value })}
                                        sx={{ mt: 1.5 }}
                                        fullWidth
                                    />
                                </Tooltip>
                            )}
                            <Tooltip title="N-gram drafting (--spec-type ngram-mod), stacked on the mode above: when the output starts repeating text already in the context — a rewritten file, a quoted tool result — whole runs are drafted at once and verified in one pass. Measured: a 1,024-token file rewrite 57 → 192 tok/s on a 27B, 80 → 459 on a 4B. Costs nothing when nothing repeats." placement="top-start">
                                <FormControlLabel
                                    sx={{ mt: 1 }}
                                    control={<Switch checked={llamacppConfig.specNgram === true} onChange={e => setLlamacppConfig({ ...llamacppConfig, specNgram: e.target.checked })} />}
                                    label="N-gram drafting (repeated text)"
                                />
                            </Tooltip>
                        </Box>
                        </MobileMore>
                        </>)}
                    </Box>
                </DialogContent>
                <DialogActions>
                    {!isMobile && (
                        <Button onClick={() => setLlamacppLoadDialog({ open: false, modelName: '' })} disabled={llamacppLoading}>
                            Cancel
                        </Button>
                    )}
                    <Button
                        onClick={loadEngine === 'llamacpp' ? handleLoadLlamacppFromDialog : handleLoadOtherEngine}
                        variant="contained"
                        disabled={llamacppLoading || !loadEngines || !(loadEngines.engines || []).concat([{ id: 'llamacpp', viable: !(loadEngines.engines || []).length }]).find(e => e.id === loadEngine && e.viable)}
                    >
                        {llamacppLoading ? <CircularProgress size={18} /> : `Load with ${(((loadEngines && loadEngines.engines) || []).find(e => e.id === loadEngine) || { label: 'llama.cpp' }).label}`}
                    </Button>
                </DialogActions>
            </Dialog>
        </>
    );
}
