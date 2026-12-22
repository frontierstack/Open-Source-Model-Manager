// Options of the Discover filters, shared by the desktop rows and the phone sheet.

// Size ranges in billions of parameters.
export const SIZE_FILTERS = {
    all: { min: null, max: null, label: 'All Sizes' },
    small: { min: 0, max: 3.5, label: '≤3B' },
    medium: { min: 3.5, max: 14, label: '7B-13B' },
    large: { min: 14, max: 40, label: '14B-40B' },
    xlarge: { min: 40, max: null, label: '40B+' }
};

export const SORT_OPTIONS = [
    { value: 'downloads', label: 'Downloads' },
    { value: 'trending', label: 'Trending' },
    { value: 'likes', label: 'Likes' },
    { value: 'newest', label: 'Newest' },
    { value: 'params', label: 'Size \u2193' },
    { value: 'params_asc', label: 'Size \u2191' },
];

export const SIZE_OPTIONS = [
    { value: 'all', label: 'All' },
    { value: 'small', label: '\u22643B' },
    { value: 'medium', label: '7-13B' },
    { value: 'large', label: '14-40B' },
    { value: 'xlarge', label: '40B+' },
];

export const FORMAT_OPTIONS = [
    { value: 'gguf', label: 'GGUF', hint: 'llama.cpp + sglang (experimental)' },
    { value: 'safetensors', label: 'safetensors', hint: 'sglang full precision' },
    { value: 'awq', label: 'AWQ', hint: 'sglang 4-bit, NVIDIA-optimized' },
    { value: 'gptq', label: 'GPTQ', hint: 'sglang 4-bit, Marlin kernels' },
    { value: 'fp8', label: 'FP8', hint: 'sglang Hopper/Ada/Blackwell' },
    { value: 'nvfp4', label: 'NVFP4', hint: 'sglang Blackwell only' },
    { value: 'bnb', label: 'BnB', hint: 'sglang bitsandbytes' },
    { value: 'any', label: 'Any', hint: 'No format filter' },
];

export const ENGINE_OPTIONS = [
    { value: 'any', label: 'Any engine', hint: 'No engine filter' },
    { value: 'ready', label: 'Ready here', hint: 'Only models an engine installed and turned on in My Models can run' },
    { value: 'llamacpp', label: 'llama.cpp', hint: 'GGUF files' },
    { value: 'sglang', label: 'SGLang', hint: 'Hugging Face weights: safetensors, AWQ, GPTQ, FP8, NVFP4, BnB' },
    { value: 'vllm', label: 'vLLM', hint: 'Hugging Face weights: safetensors, AWQ, GPTQ, FP8, NVFP4, BnB, compressed-tensors' },
    { value: 'strata', label: 'Strata', hint: 'The model families Strata has packs for (Qwen3.8-Flash-Next, Qwen4-35B-A3B, Qwen3.6-35B-A3B, DeepSeek-V4.1-Flash)' },
];

// Formats each engine runs (the Format chips an engine filter leaves on).
const ENGINE_SEARCH_FORMATS = {
    llamacpp: ['gguf'],
    sglang: ['safetensors', 'awq', 'gptq', 'fp8', 'nvfp4', 'bnb', 'any'],
    vllm: ['safetensors', 'awq', 'gptq', 'fp8', 'nvfp4', 'bnb', 'any'],
    strata: ['gguf', 'any'],
};
const ENGINE_SEARCH_DEFAULT_FORMAT = { llamacpp: 'gguf', sglang: 'safetensors', vllm: 'safetensors', strata: 'any' };

export const engineRunsFormat = (engine, format) => !ENGINE_SEARCH_FORMATS[engine] || ENGINE_SEARCH_FORMATS[engine].includes(format);

// The format to search after an engine is picked. Strata's own .strata repos
// carry no GGUF tag, so it searches every format.
export const formatForEngine = (engine, format) => (
    engine === 'strata' || !engineRunsFormat(engine, format) ? ENGINE_SEARCH_DEFAULT_FORMAT[engine] : format
);

// " · not installed" / " · off" for an engine that cannot run anything yet.
export const engineNote = (engines, id) => {
    const info = engines?.find((e) => e.id === id);
    if (!info) return '';
    if (!info.installed) return ' · not installed';
    return info.enabled === false ? ' · off' : '';
};
