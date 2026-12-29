import React, { useEffect, useState } from 'react';
import { Cpu as MemoryIcon, Square as StopIcon } from 'lucide-react';
import Tooltip from '@mui/material/Tooltip';
import { useLiveFeed } from '../stores/liveFeed';
import ModelsSection from './ModelsSection';
import MobileMore from './shared/MobileMore';
import pollVisible from './shared/pollVisible';

// Running instances on the My Models page. Each card shows the model, its
// engine and port, then every setting it was loaded with as a label/value
// grid, so what a model runs with is readable at a glance for every engine
// (llama.cpp, SGLang, Strata, vLLM).

const ENGINE_LABEL = { llamacpp: 'llama.cpp', sglang: 'SGLang', vllm: 'vLLM', strata: 'Strata' };

function fmtCtx(n) {
    const v = Number(n) || 0;
    if (!v) return '—';
    if (v >= 1048576) return `${+(v / 1048576).toFixed(1)}M`;
    if (v >= 1024) return `${Math.round(v / 1024)}K`;
    return String(v);
}
const onOff = (v) => (v ? 'On' : 'Off');
const gpus = (cfg) => (Array.isArray(cfg?.gpuDevices) && cfg.gpuDevices.length ? `GPU ${cfg.gpuDevices.join(', ')}` : 'All GPUs');

// [label, value, tooltip, highlight]
function specsFor(instance) {
    const cfg = instance.config || {};
    const backend = instance.backend || 'llamacpp';
    const common = [
        ['Context shift', onOff(cfg.contextShift), 'When a conversation outgrows the context, the oldest messages are dropped (and an oversized earlier upload is indexed) instead of the request failing.', !!cfg.contextShift],
        ['Compress memory', onOff(cfg.compressMemory), 'AIMem compresses older messages once a conversation fills most of the context.', !!cfg.compressMemory],
    ];
    if (backend === 'strata') {
        return [
            ['Context', fmtCtx(cfg.contextSize), `${Number(cfg.contextSize || 0).toLocaleString()} tokens`],
            ['Quant', cfg.strataSize || '—', 'Model file Strata runs'],
            ['KV cache', cfg.kv || 'q4_0', 'Format of the conversation memory'],
            ['Requests', cfg.parallelSlots ?? 1, 'Requests served at the same time'],
            ['GPUs', gpus(cfg), 'Cards this model uses'],
            ['Tuning', cfg.tune && cfg.tune !== 'skip' ? cfg.tune : 'Saved preset', 'Strata measures settings for this machine once and reuses them'],
            ...(cfg.tuningSummary ? [['Speed settings', 'Measured here', `Measured on this machine for this model on these cards: ${cfg.tuningSummary}.`, true]] : []),
            ...common,
        ];
    }
    if (backend === 'sglang') {
        return [
            ['Context', fmtCtx(cfg.maxModelLen || cfg.contextSize), `${Number(cfg.maxModelLen || cfg.contextSize || 0).toLocaleString()} tokens`],
            ['KV cache', cfg.kvCacheDtype || 'auto', 'KV cache data type'],
            ['Requests', cfg.maxRunningRequests ?? 256, 'Max concurrent batched requests'],
            ['Tensor parallel', cfg.tensorParallelSize ?? 1, 'GPUs the model is sharded across'],
            ['GPU memory', `${Math.round((cfg.memFractionStatic ?? 0.88) * 100)}%`, '--mem-fraction-static'],
            ['GPUs', gpus(cfg), 'Cards this model uses'],
            ['Tool parser', cfg.toolCallParser || 'auto', 'sglang tool-call parser'],
            ['Reasoning parser', cfg.reasoningParser || '—', 'Reasoning/thinking parser'],
            ...common,
        ];
    }
    if (backend === 'vllm') {
        return [
            ['Context', fmtCtx(cfg.maxModelLen || cfg.contextSize), `${Number(cfg.maxModelLen || cfg.contextSize || 0).toLocaleString()} tokens`],
            ['Requests', cfg.parallelSlots ?? 4, 'Concurrent requests'],
            ['GPUs', gpus(cfg), 'Cards this model uses'],
            ['Tool parser', cfg.toolCallParser || 'auto', 'Tool-call parser'],
            ...common,
        ];
    }
    const spec = cfg.specType === 'draft-mtp'
        ? `MTP · n${cfg.specDraftNMax ?? 3}${cfg.specNgram ? ' + n-gram' : ''}`
        : cfg.specType === 'draft-simple'
            ? `Draft model · n${cfg.specDraftNMax ?? 3}`
            : (cfg.specNgram ? 'N-gram' : 'Off');
    const layers = cfg.nGpuLayers === -1 || cfg.nGpuLayers == null ? 'All' : Number(cfg.nGpuLayers) === 0 ? 'CPU only' : cfg.nGpuLayers;
    return [
        ['Context', fmtCtx(cfg.contextSize), `${Number(cfg.contextSize || 0).toLocaleString()} tokens${Number(cfg.parallelSlots) > 1 ? `, shared by ${cfg.parallelSlots} slots` : ''}`],
        ['KV cache', cfg.cacheTypeK || 'f16', 'KV cache quantization'],
        ['Slots', cfg.parallelSlots ?? 1, 'Parallel requests'],
        ['GPUs', gpus(cfg), 'Cards this model uses'],
        ['GPU layers', layers, 'Layers offloaded to the GPUs'],
        ['Split', cfg.splitMode === 'tensor' ? 'Tensor' : cfg.splitMode === 'row' ? 'Row' : 'Layer', 'How the model is spread over several cards'],
        ['Speculative', spec, 'Speculative decoding', spec !== 'Off'],
        ['Prompt cache', cfg.cacheRam != null && cfg.cacheRam !== '' ? (Number(cfg.cacheRam) > 0 ? `${Math.round(Number(cfg.cacheRam) / 1024)} GB RAM` : 'Off') : 'Auto', 'Host-RAM prompt cache (--cache-ram)'],
        ['Reasoning', cfg.disableThinking ? 'Off' : 'On', 'Whether the model thinks before answering'],
        ...(cfg.flashAttention ? [['Flash attention', 'On', 'Flash attention', true]] : []),
        ...(cfg.backendSampling ? [['GPU sampling', 'On', 'Sampling runs on the GPU', true]] : []),
        ...(cfg.ngramPlacement ? [['N-gram table', `${{ gpu: 'VRAM', ram: 'RAM', disk: 'SSD' }[cfg.ngramPlacement] || cfg.ngramPlacement}${cfg.ngramTableType ? ` · ${cfg.ngramTableType}` : ''}${cfg.ngramOffload === 'auto' ? ' (auto)' : ''}`, `Where the model's n-gram lookup table lives${cfg.ngramTable ? ` — table file ${cfg.ngramTable}` : ''}`, true]] : []),
        ...common,
    ];
}

// ---- live statistics ------------------------------------------------------
const fmtTps = (v) => (v > 0 ? (v >= 100 ? Math.round(v) : v.toFixed(1)) : '—');
function fmtNum(n) {
    const v = Number(n) || 0;
    if (v >= 1e9) return `${(v / 1e9).toFixed(1)}B`;
    if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
    if (v >= 1e4) return `${Math.round(v / 1e3)}K`;
    if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
    return String(Math.round(v));
}
function fmtSpan(ms) {
    if (!(ms > 0)) return '—';
    const s = Math.round(ms / 1000);
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m`;
    const h = Math.floor(m / 60);
    return h < 48 ? `${h}h ${m % 60}m` : `${Math.floor(h / 24)}d ${h % 24}h`;
}
const pct = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`);

// "842 requests · 690K tokens out": breaks only between the parts, never inside one.
function Parts({ items }) {
    return items.filter(Boolean).map((t, i) => <React.Fragment key={i}>{i > 0 && '\u00a0· '}<span className="mm-live__part">{t}</span></React.Fragment>);
}

function Spark({ values }) {
    const v = values.filter(x => x > 0);
    if (v.length < 2) return null;
    const w = 100, h = 26, max = Math.max(...v), min = Math.min(...v) * 0.8;
    const pts = v.map((x, i) => `${(i / (v.length - 1)) * w},${h - 2 - ((x - min) / (max - min || 1)) * (h - 4)}`).join(' ');
    return (
        <svg className="mm-live__spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
            <polyline points={`0,${h} ${pts} ${w},${h}`} className="mm-live__spark-fill" />
            <polyline points={pts} className="mm-live__spark-line" />
        </svg>
    );
}

// `more` (phones): the load settings, folded together with the detail rows so a
// running model fits one screen.
function LiveStats({ stats, gpus, instance, more }) {
    if (!stats) return <><div className="mm-live mm-live--empty">Collecting live statistics…</div>{more}</>;
    const generating = stats.live?.liveTps > 0 || (stats.busy > 0);
    const decodeNow = stats.live?.liveTps;
    const last = stats.last;
    const ctx = stats.contextSize;
    const lastCtx = last?.promptTokens != null ? last.promptTokens + (last.genTokens || 0) : null;
    const ctxFrac = ctx && lastCtx ? Math.min(1, lastCtx / ctx) : null;
    const lastAgo = last?.at ? Date.now() - last.at : null;
    const cfg = instance.config || {};
    const mine = Array.isArray(gpus) ? gpus.filter(g => !Array.isArray(cfg.gpuDevices) || !cfg.gpuDevices.length || cfg.gpuDevices.includes(g.index)) : [];
    return (
        <div className="mm-live">
            <div className="mm-live__tiles">
                <div className={`mm-live__tile mm-live__tile--main ${decodeNow ? 'is-live' : ''}`}>
                    <span className="mm-live__k">{decodeNow ? 'Generating now' : 'Decode speed'}</span>
                    <span className="mm-live__v">{fmtTps(decodeNow || last?.decodeTps)}<small> tok/s</small></span>
                    <span className="mm-live__sub"><Parts items={stats.avgDecodeTps ? [`avg ${fmtTps(stats.avgDecodeTps)}`, `peak ${fmtTps(stats.peakDecodeTps)}`] : ['no requests yet']} /></span>
                    <Spark values={(stats.history || []).map(h => h.decodeTps)} />
                </div>
                <div className="mm-live__tile">
                    <span className="mm-live__k">Prompt speed</span>
                    <span className="mm-live__v">{fmtTps(last?.promptTps)}<small> tok/s</small></span>
                    <span className="mm-live__sub">{stats.avgPromptTps ? `avg ${fmtTps(stats.avgPromptTps)}` : '—'}</span>
                </div>
                <div className="mm-live__tile">
                    <span className="mm-live__k">Requests now</span>
                    <span className="mm-live__v">{stats.busy ?? 0}<small> / {stats.slots ?? '—'}</small></span>
                    <span className="mm-live__sub">
                        <span className={`mm-live__dot ${generating ? 'is-on' : ''}`} /><Parts items={[generating ? 'working' : 'idle', lastAgo != null && `last ${fmtSpan(lastAgo)} ago`]} />
                    </span>
                </div>
                <div className="mm-live__tile">
                    <span className="mm-live__k">Uptime</span>
                    <span className="mm-live__v">{fmtSpan(stats.uptimeMs)}</span>
                    <span className="mm-live__sub"><Parts items={stats.totals ? [`${fmtNum(stats.totals.requests)} requests`, `${fmtNum(stats.totals.genTokens)} tokens out`] : ['—']} /></span>
                </div>
            </div>
            <MobileMore isMobile={!!more} label="Details and load settings">
            <dl className="mm-live__rows">
                {last && (
                    <div><dt>Last request</dt><dd><span><Parts items={[`${fmtNum(last.promptTokens)} in${last.reusedTokens ? ` (${fmtNum(last.reusedTokens)} cached)` : ''}`, `${fmtNum(last.genTokens)} out`, last.genMs && fmtSpan((last.promptMs || 0) + last.genMs)]} /></span></dd></div>
                )}
                {ctxFrac != null && (
                    <div><dt>Context used</dt><dd><span className="mm-live__bar"><span style={{ width: `${ctxFrac * 100}%` }} /></span>{fmtNum(lastCtx)} / {fmtNum(ctx)}</dd></div>
                )}
                {stats.cacheHitRate != null && <div><dt>Prompt cache reuse</dt><dd>{pct(stats.cacheHitRate)} <em>last 10 requests</em></dd></div>}
                {stats.draftAcceptance != null && <div><dt>Draft acceptance</dt><dd>{pct(stats.draftAcceptance)} <em>speculative tokens kept</em></dd></div>}
                {stats.totals?.promptTokens > 0 && <div><dt>Tokens read</dt><dd>{fmtNum(stats.totals.promptTokens)}<em> since {new Date(stats.since).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</em></dd></div>}
            </dl>
            {mine.length > 0 && (
                <div className="mm-live__gpus">
                    {mine.map(g => (
                        <div key={g.index} className="mm-live__gpu" title={g.name}>
                            <span className="mm-live__gname">GPU {g.index}</span>
                            <span className="mm-live__gbar" title={`Utilization ${g.utilizationPct}%`}><span style={{ width: `${g.utilizationPct}%` }} /></span>
                            <span className="mm-live__gval">{g.utilizationPct}%</span>
                            <span className="mm-live__gmeta">{(g.vramUsedMb / 1024).toFixed(1)}/{(g.vramTotalMb / 1024).toFixed(0)} GB · {g.temperatureC}°C · {Math.round(g.powerW)} W</span>
                        </div>
                    ))}
                </div>
            )}
            {more}
            </MobileMore>
        </div>
    );
}

function InstanceCard({ instance, onStop, stats, gpus, isMobile }) {
    const engine = ENGINE_LABEL[instance.backend] || 'llama.cpp';
    const status = instance.status || 'running';
    const ready = status === 'running';
    const specs = (
        <dl className="mm-specs grid border-t px-4 py-3 phone:px-3.5" style={{ borderColor: 'var(--border-primary)' }}>
            {specsFor(instance).map(([label, value, tip, on]) => (
                <Tooltip key={label} title={tip || ''} placement="top" disableInteractive>
                    <div className="min-w-0">
                        <dt className="truncate text-[0.68rem]" style={{ color: 'var(--text-tertiary)' }}>{label}</dt>
                        <dd className="m-0 truncate text-[0.8rem] font-medium tabular-nums" style={{ color: on ? 'var(--t-accent, var(--accent-primary))' : 'var(--text-primary)' }}>{value}</dd>
                    </div>
                </Tooltip>
            ))}
        </dl>
    );
    return (
        <div className="mm-instance flex flex-col rounded-xl border">
            <div className="flex items-center gap-3 px-4 pt-3.5 pb-3 phone:items-start phone:px-3.5">
                <span
                    className="h-2 w-2 flex-shrink-0 rounded-full phone:mt-1.5"
                    style={{ backgroundColor: ready ? '#22c55e' : '#f59e0b', boxShadow: ready ? '0 0 0 3px rgba(34,197,94,0.15)' : '0 0 0 3px rgba(245,158,11,0.15)' }}
                    title={ready ? 'Running' : status}
                />
                <div className="min-w-0 flex-1">
                    <div className="mm-instance__name truncate text-sm font-semibold" style={{ color: 'var(--text-primary)' }} title={instance.name}>{instance.name}</div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-xs" style={{ color: 'var(--text-tertiary)' }}>
                        <span className="font-medium" style={{ color: 'var(--text-secondary)' }}>{engine}</span>
                        <span>·</span>
                        <span>port {instance.port}</span>
                        {!ready && (<><span>·</span><span style={{ color: 'var(--t-warn, #f59e0b)' }}>{status}</span></>)}
                    </div>
                </div>
                <Tooltip title="Stop this model and free its GPUs">
                    <button
                        type="button"
                        onClick={() => onStop(instance.name, instance.backend)}
                        aria-label={`Stop ${instance.name}`}
                        className="mm-stop inline-flex h-8 flex-shrink-0 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium"
                    >
                        <StopIcon size={12} strokeWidth={2.5} />
                        Stop
                    </button>
                </Tooltip>
            </div>
            {ready && <LiveStats stats={stats} gpus={gpus} instance={instance} more={isMobile ? specs : null} />}
            {!(ready && isMobile) && specs}
        </div>
    );
}

// ---- Image-generation models ----------------------------------------------
const IMAGE_STATUS = { downloading: 'downloading components', loading: 'loading', starting: 'starting', failed: 'failed' };

function fmtAgoShort(ts) {
    if (!ts) return '—';
    const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
    if (s < 60) return `${s}s ago`;
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    return `${Math.round(s / 3600)} h ago`;
}

function ImageInstanceCard({ instance, onStop }) {
    const ready = instance.status === 'running';
    const failed = instance.status === 'failed';
    const dl = instance.download;
    const dlPct = dl && dl.totalBytes ? Math.round(100 * dl.doneBytes / dl.totalBytes) : null;
    const cfg = instance.config || {};
    const modes = Object.values(instance.modes || {});
    const vram = (instance.devices || []).reduce((a, d) => a + (d.usedGiB || 0), 0);
    const specs = [
        ['GPUs', Array.isArray(cfg.gpuDevices) && cfg.gpuDevices.length ? `GPU ${cfg.gpuDevices.join(', ')}` : 'All GPUs', 'The roomiest card runs the image model; its text encoder is spread over the others.'],
        ['Model file', instance.file || '—', instance.file],
        ['Default speed', (instance.modes && instance.modes[instance.defaultMode] && instance.modes[instance.defaultMode].label) || '—', modes.length ? `Available: ${modes.map(m => m.label).join(', ')}` : ''],
        ['Image editing', instance.supportsEdit ? 'Yes' : '—', 'Can change a supplied picture as well as make new ones.', !!instance.supportsEdit],
        ['GPU memory', vram ? `${vram.toFixed(1)} GB` : '—', (instance.devices || []).map(d => `GPU slot ${d.index}: ${d.usedGiB} GB`).join(' · ')],
        ['Largest picture', instance.maxPixels ? `${(instance.maxPixels / 1e6).toFixed(1)} MP` : '—', 'Set by the free memory on the card that finishes (decodes) the picture. Loading with every GPU selected gives that step a card to itself. Larger requests are scaled down to this.'],
        ['Images made', String(instance.generated || 0), instance.lastSeconds ? `Last one took ${instance.lastSeconds}s` : ''],
        ['Last image', fmtAgoShort(instance.lastImageAt), ''],
    ];
    return (
        <div className="mm-instance flex flex-col rounded-xl border">
            <div className="flex items-center gap-3 px-4 pt-3.5 pb-3 phone:items-start phone:px-3.5">
                <span
                    className="h-2 w-2 flex-shrink-0 rounded-full phone:mt-1.5"
                    style={{ backgroundColor: ready ? '#22c55e' : failed ? '#ef4444' : '#f59e0b', boxShadow: `0 0 0 3px ${ready ? 'rgba(34,197,94,0.15)' : failed ? 'rgba(239,68,68,0.15)' : 'rgba(245,158,11,0.15)'}` }}
                    title={ready ? 'Running' : instance.status}
                />
                <div className="min-w-0 flex-1">
                    <div className="mm-instance__name truncate text-sm font-semibold" style={{ color: 'var(--text-primary)' }} title={instance.name}>{instance.name}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs" style={{ color: 'var(--text-tertiary)' }}>
                        <span className="font-medium" style={{ color: 'var(--text-secondary)' }}>Image engine</span>
                        <span>·</span>
                        <span>{instance.familyLabel}</span>
                        {ready && instance.busy && (<><span>·</span><span style={{ color: 'var(--t-accent, var(--accent-primary))' }}>generating</span></>)}
                        {!ready && (<><span>·</span><span style={{ color: failed ? 'var(--t-bad, #ef4444)' : 'var(--t-warn, #f59e0b)' }}>{IMAGE_STATUS[instance.status] || instance.status}{!failed && instance.status !== 'downloading' && instance.stage ? `: ${instance.stage}` : ''}{dlPct != null ? ` ${dlPct}%` : ''}</span></>)}
                    </div>
                </div>
                <Tooltip title={failed ? 'Clear this entry' : 'Stop this model and free its GPUs'}>
                    <button
                        type="button"
                        onClick={() => onStop(instance.name, 'image')}
                        aria-label={`Stop ${instance.name}`}
                        className="mm-stop inline-flex h-8 flex-shrink-0 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium"
                    >
                        <StopIcon size={12} strokeWidth={2.5} />
                        {failed ? 'Dismiss' : 'Stop'}
                    </button>
                </Tooltip>
            </div>
            {dl && dl.totalBytes > 0 && (
                <div className="px-4 pb-3">
                    <div className="mm-imgtry__bar"><span style={{ width: `${Math.max(2, dlPct || 0)}%` }} /></div>
                    <div className="mt-1 text-[0.7rem]" style={{ color: 'var(--text-tertiary)' }}>Text encoder and VAE: {(dl.doneBytes / 1e9).toFixed(1)} of {(dl.totalBytes / 1e9).toFixed(1)} GB. The model loads by itself when they are in.</div>
                </div>
            )}
            {failed && instance.error && (
                <div className="px-4 pb-3 text-xs" style={{ color: 'var(--t-bad, #ef4444)', overflowWrap: 'anywhere' }}>{instance.error}</div>
            )}
            {(cfg.notes || []).map(n => <div key={n} className="px-4 pb-3 text-[0.72rem]" style={{ color: 'var(--t-warn, #f59e0b)' }}>{n}</div>)}
            {ready && (
                <div className="border-t px-4 py-2.5 text-[0.72rem]" style={{ borderColor: 'var(--border-primary)', color: 'var(--text-tertiary)' }}>
                    Use it in the web chat: pick this model there and describe the image, or keep a chat model selected and ask it for a picture.
                </div>
            )}
            <dl className="mm-specs grid border-t px-4 py-3 phone:px-3.5" style={{ borderColor: 'var(--border-primary)' }}>
                {specs.map(([label, value, tip, on]) => (
                    <Tooltip key={label} title={tip || ''} placement="top" disableInteractive>
                        <div className="min-w-0">
                            <dt className="truncate text-[0.68rem]" style={{ color: 'var(--text-tertiary)' }}>{label}</dt>
                            <dd className="m-0 truncate text-[0.8rem] font-medium tabular-nums" style={{ color: on ? 'var(--t-accent, var(--accent-primary))' : 'var(--text-primary)' }}>{value}</dd>
                        </div>
                    </Tooltip>
                ))}
            </dl>
        </div>
    );
}

export default function RunningInstancesPanel({ instances = [], imageInstances = [], onStop, isMobile = false }) {
    const gpus = useLiveFeed((s) => s.systemStats?.gpus);
    // Live statistics, every 2 s while the section is open and the page visible.
    const [live, setLive] = useState(null);
    const [sectionOpen, setSectionOpen] = useState(false); // told by ModelsSection
    useEffect(() => {
        if (!instances.length || !sectionOpen) return undefined;
        let stop = false;
        const load = () => {
            fetch('/api/instances/live-stats', { credentials: 'include' })
                .then(r => (r.ok ? r.json() : null)).then((j) => { if (!stop && j) setLive(j.models || {}); }).catch(() => {});
        };
        load();
        const stopPolling = pollVisible(load, 2000);
        return () => { stop = true; stopPolling(); };
    }, [instances.length, sectionOpen]);
    if (!instances.length && !imageInstances.length) return null;
    return (
        <ModelsSection
            id="running"
            onOpenChange={setSectionOpen}
            icon={MemoryIcon}
            title="Running"
            count={instances.length + imageInstances.length}
            summary="Models loaded right now: live speed and load, and the settings they run with"
        >
            <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
                {instances.map((instance) => (
                    <InstanceCard key={instance.name} instance={instance} onStop={onStop} stats={live?.[instance.name]} gpus={gpus} isMobile={isMobile} />
                ))}
                {imageInstances.map((instance) => (
                    <ImageInstanceCard key={`image:${instance.name}`} instance={instance} onStop={onStop} />
                ))}
            </div>
        </ModelsSection>
    );
}
