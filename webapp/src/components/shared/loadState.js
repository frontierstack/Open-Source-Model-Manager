import { useKept, setKept } from './useKept';

// State of the two model load dialogs, shared by the tabs that open them and
// the dialogs themselves (which load on demand).
const HF_CLOSED = { open: false, repoId: '', format: '' };
const LIBRARY_CLOSED = { open: false, modelName: '' };

const HF_LOAD_DEFAULTS = {
    gpuDevices: [],
    // 16K default: the chat stream attaches the full skill catalog
    // (~7k tokens) plus a runtime-context system prompt, so an 8K
    // context leaves no room for the user message. 16K is the safe
    // minimum for chat use; bump higher for long conversations.
    maxModelLen: 16384,
    memFractionStatic: 0.88,
    tensorParallelSize: 1,
    cpuOffloadGb: 0,
    kvCacheDtype: 'auto',
    trustRemoteCode: true,
    // CUDA graphs are a noticeable throughput win on driver 580+ /
    // Blackwell-open. Flip on per-load if a driver/arch combo emits
    // cudaErrorUnsupportedPtxVersion at warmup.
    enforceEager: false,
    contextShift: true,
    disableThinking: false,
    compressMemory: false,
    toolCallParser: '' // empty = server auto-picks from repo name
};

const LLAMACPP_DEFAULTS = {
    // Which GPU indices this instance may use; [] = every card (default).
    gpuDevices: [],
    // Host-RAM prompt cache (--cache-ram, MiB). '' = auto (server sizes it
    // from ~2 full-context KV states, capped by the host share); 0 = off.
    cacheRam: '',
    nGpuLayers: -1,
    contextSize: 4096,
    contextShift: true,
    flashAttention: false,
    cacheTypeK: 'f16',
    cacheTypeV: 'f16',
    threads: 0,
    parallelSlots: 1,
    batchSize: 2048,
    ubatchSize: 512,
    // 1.0 = repetition penalty OFF (llama.cpp upstream default + Qwen's
    // published Qwen3.x setting; 1.1 degrades instruct/coding output).
    repeatPenalty: 1.0,
    repeatLastN: 64,
    presencePenalty: 0.0,
    frequencyPenalty: 0.0,
    disableThinking: false,
    compressMemory: false,
    swaFull: false,
    // Speculative decoding (llama.cpp PR #22673, May 2026).
    //   'none'         — single-stream serial decode (default)
    //   'draft-mtp'    — use this model's built-in MTP heads (DeepSeek-V3/R1,
    //                    Qwen3-Next-MTP, Qwen3.5/3.6-MTP). No second model.
    //   'draft-simple' — classic speculation with a separate smaller draft.
    specType: 'none',
    specDraftNMax: 3,
    specDraftModel: '',
    // N-gram drafting stacked on the spec type above: drafts only when the
    // output starts repeating text already in the context.
    specNgram: false,
    // Multi-GPU split: '' = llama.cpp default (layer), 'tensor' = both
    // cards decode in parallel (2 cards only).
    splitMode: '',
    // Sample on the GPU (only the chosen token crosses PCIe).
    backendSampling: false,
    // Models with a per-layer n-gram table (Qwen4 engram): where the table
    // lives ('auto' | 'gpu' | 'ram' | 'disk') and an optional replacement
    // table file at another precision ('' = the model's own).
    ngramOffload: 'auto',
    ngramTable: ''
};

export const useHfLoadDialog = () => useKept('load.hfDialog', HF_CLOSED);
export const useHfLoadConfig = () => useKept('load.hfConfig', HF_LOAD_DEFAULTS);
export const useLibraryLoadDialog = () => useKept('load.libraryDialog', LIBRARY_CLOSED);
export const useLlamacppConfig = () => useKept('load.llamacppConfig', LLAMACPP_DEFAULTS);
// Per-GPU inventory for the dialogs' GPU picker (refreshed when one opens so
// the free-VRAM figures are live).
export const useGpuInventory = () => useKept('load.gpuInventory', []);

export const setHfLoadConfig = (next) => setKept('load.hfConfig', HF_LOAD_DEFAULTS, next);
export const setGpuInventory = (next) => setKept('load.gpuInventory', [], next);
export const openHfLoadDialog = (repoId, format) => setKept('load.hfDialog', HF_CLOSED, { open: true, repoId, format });
export const openLibraryLoadDialog = (modelName) => setKept('load.libraryDialog', LIBRARY_CLOSED, { open: true, modelName });
