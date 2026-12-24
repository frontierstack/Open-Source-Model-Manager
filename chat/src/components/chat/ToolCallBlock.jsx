import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { modelDisplayName } from '../../utils/modelDisplayName';
import { useOverlay, usePhone } from '../../utils/overlay';
import { toolTitle } from '../../utils/toolNames';
import { hasFailed, wasStopped } from '../../utils/toolState';
import { Globe, AlertCircle, ChevronDown, ChevronLeft, ChevronRight, Check, Loader2, Shield, Download, StopCircle, X } from 'lucide-react';
import SearchSources from './SearchSources';
import SideScroll from './SideScroll';
import { callSubject } from './ToolMilestones';
import { ToolTile } from './ToolIconStack';
import ChartBlock from './LazyChart';
import ImageBlock from './ImageBlock';
import VideoBlock from './VideoBlock';
import ArtifactList from './ArtifactList';

/**
 * ToolCallBlock — one row per tool call: icon, name, what it was for, time,
 * state. Click to expand for args, preview, error details, and any structured
 * sources. On phones the name is a plain one and the badges (sandbox, network
 * route, model) move into the details, so the purpose has room in the row.
 */
export default function ToolCallBlock({ tool, browserInline = false }) {
    const [open, setOpen] = useState(false);
    const phone = usePhone();

    // Live elapsed clock for an in-flight call. A bare spinner gives no signal
    // about whether a slow tool (make_downloadable on a large artifact, a fetch
    // walking the retrieval cascade) is progressing or wedged — a ticking
    // counter does, and it hands straight off to the final durationMs on
    // completion. Read off `tool` directly: these hooks must sit above the
    // `if (!tool)` bail-out, before the destructure below.
    const running = tool?.status === 'partial' || tool?.status === 'running';
    const startedAt = tool?.startedAt;
    const [elapsedMs, setElapsedMs] = useState(0);
    useEffect(() => {
        if (!running) return undefined;
        // Fall back to mount time for a chip restored without a startedAt.
        const base = typeof startedAt === 'number' ? startedAt : Date.now();
        const tick = () => setElapsedMs(Date.now() - base);
        tick();
        const id = setInterval(tick, 200);
        return () => clearInterval(id);
    }, [running, startedAt]);
    // A running delegate chip opens itself: the worker agents' tool calls
    // are the whole point of watching it, like a chart auto-expanding.
    const isDelegateChip = tool?.type === 'native_tool_call' && tool?.label === 'delegate';
    useEffect(() => {
        if (isDelegateChip && running) setOpen(true);
    }, [isDelegateChip, running]);

    if (!tool) return null;

    const {
        type = 'skill',
        label = 'Tool',
        query,
        args,
        durationMs,
        resultCount,
        status = 'success',
        error,
        preview,
        sources,
        results,
        chartSpec,
        chartSummary,
        imageSpec,
        videoSpec,
        artifacts,
        sandboxed,
        sandboxNetwork,
        sandboxSource,
        agents,
        agentResults,
        // Two-model attribution: which model made THIS call, and (ask_assistant
        // only) the background jobs it dispatched to the other one. Both are
        // sent by the server only when two models are paired on the turn, so a
        // single-model chat renders exactly as before.
        model,
        assistantJobs,
        browserAgent,
        webRoute,
    } = tool;
    // browserInline: the Working notes draw the browser panel themselves, right
    // under this chip, so the chip body must not draw a second copy.
    const hasBrowser = !browserInline && !!(browserAgent && typeof browserAgent === 'object');
    // Per-agent view for a delegate chip: live progress frames while running,
    // else the compact results lifted off the tool result, else (a chip saved
    // server-side in the background) the raw delegate result if it is there.
    const agentRows = isDelegateChip ? mergeAgentRows(agents, agentResults, tool.result) : null;
    const hasAgents = Array.isArray(agentRows) && agentRows.length > 0;
    // ask_assistant: the background jobs handed to the other model. Same row
    // shape as a worker agent, so AgentsPanel renders them unchanged.
    const jobRows = Array.isArray(assistantJobs) && assistantJobs.length
        ? assistantJobs.map(j => ({
            name: j && j.name,
            model: j && j.model,
            phase: (j && j.status === 'done') ? 'done' : (j && j.status === 'failed') ? 'failed' : ((j && j.status) || 'running'),
            calls: j && typeof j.calls === 'number' ? j.calls : undefined,
            seconds: j && typeof j.seconds === 'number' ? Math.round(j.seconds * 10) / 10 : undefined,
            current: j && j.current,
            error: j && j.error,
            tools: Array.isArray(j && j.tools) ? j.tools : [],
        }))
        : null;
    const hasJobs = Array.isArray(jobRows) && jobRows.length > 0;

    const isRunning = status === 'partial' || status === 'running';
    const isFailed = hasFailed(tool);
    const isStopped = wasStopped(tool);
    // load_skill is the only chip that's actually loading a SKILL — an
    // instructional procedure body, not an executable operation. Mark it
    // with a different icon so users can tell at a glance when the model
    // is reading guidance vs. running a tool.
    const isSkillLoad = type === 'native_tool_call' && label === 'load_skill';
    const toolId =
        type === 'web_search' ? 'web.search'
            : type === 'url_fetch' ? 'web.fetch'
            : type === 'native_tool_call' ? label
            : label.toLowerCase().replace(/\s+/g, '.');
    const toolName = phone ? toolTitle(toolId)
        : (type === 'native_tool_call' && label === 'escalate') ? 'hand-off to stronger model' : toolId;

    const captionParts = [];
    if (tool.purpose) captionParts.push(String(tool.purpose));
    else if (phone && hasAgents) captionParts.push(`${agentRows.length} agent${agentRows.length === 1 ? '' : 's'}`);
    else if (phone && !hasJobs) {
        const subject = callSubject(tool);
        if (subject && !/^["[{]*[[{]/.test(subject)) captionParts.push(subject);
    }
    const sourceList = Array.isArray(sources) ? sources : Array.isArray(results) ? results : null;
    const sourceCount = sourceList ? sourceList.length : null;
    // For load_skill, surface which skill the model loaded so the user can
    // see the instructional procedure that was applied without expanding.
    const loadedSkillName = isSkillLoad
        ? (args && typeof args === 'object' ? args.name : null)
        : null;
    if (loadedSkillName) {
        captionParts.push(String(loadedSkillName));
    } else if (typeof resultCount === 'number') {
        const noun = type === 'web_search' ? 'result' : type === 'url_fetch' ? 'page' : 'result';
        captionParts.push(`${resultCount} ${noun}${resultCount === 1 ? '' : 's'}`);
    } else if (sourceCount && (type === 'native_tool_call' || type === 'web_search' || type === 'url_fetch')) {
        captionParts.push(`${sourceCount} source${sourceCount === 1 ? '' : 's'}`);
    }
    let time = '';
    if (isRunning) {
        const runningSeconds = elapsedMs / 1000;
        time = runningSeconds >= 1 ? `${runningSeconds.toFixed(1)}s` : '';
        if (!phone) time = `running…${time ? ` ${time}` : ''}`;
        else if (runningSeconds >= 60) time = fmtBaSecs(runningSeconds);
    } else if (typeof durationMs === 'number' && durationMs >= 0) {
        time = phone && durationMs >= 60000 ? fmtBaSecs(durationMs / 1000) : fmtSecs(durationMs);
    }
    if (isStopped) time = 'stopped';
    // A phone's row keeps the time apart, so a long purpose cannot push it out.
    if (time && !phone) captionParts.push(time);
    if (hasJobs) captionParts.unshift(`${jobRows.length} background job${jobRows.length === 1 ? '' : 's'}`);
    const caption = captionParts.join(' · ');
    const hasSources = Array.isArray(sourceList) && sourceList.length > 0;
    const hasArtifacts = Array.isArray(artifacts) && artifacts.length > 0;
    // Show args panel when we have parsed args or the legacy single-string `query`.
    const argEntries = args && typeof args === 'object' ? Object.entries(args) : null;
    const hasArgs = (argEntries && argEntries.length > 0) || (!argEntries && query);
    const badges = (sandboxed === true || sandboxed === false || (webRoute && webRoute.route)) ? (
        <>
            {sandboxed === true && (
                <span
                    title={
                        'Ran inside the gVisor sandbox' +
                        (sandboxNetwork ? ` · network=${sandboxNetwork}` : '')
                    }
                    className="tool-chip-badge"
                    style={badgeStyle('var(--ok, #22c55e)', 12, 30)}
                >
                    <Shield strokeWidth={2.5} />
                    {phone ? 'Ran in the sandbox' : 'sandboxed'}
                </span>
            )}
            {sandboxed === false && (
                <span
                    title="Ran in-process in the webapp container (not sandboxed)"
                    className="tool-chip-badge"
                    style={badgeStyle('var(--warning, #f59e0b)', 10, 28)}
                >
                    {phone ? 'Ran on the server' : 'in-process'}
                </span>
            )}
            {webRoute && webRoute.route && <WebRouteBadge route={webRoute} />}
        </>
    ) : null;
    // What a phone's row has no room for opens with the details.
    const hasFacts = phone && !!(tool.purpose || badges || model);
    const hasDetail = isFailed || isStopped || (preview && !isRunning) || hasSources || hasArgs || !!chartSpec || !!imageSpec || !!videoSpec || hasArtifacts || hasAgents || hasJobs || hasBrowser || hasFacts;

    const chipClass = `tool-chip${isFailed ? ' is-failed' : ''}${isRunning ? ' is-running' : ''}`;

    return (
        <div className={chipClass}>
            <button
                type="button"
                className={`tool-chip-header${hasDetail ? ' has-detail' : ''}`}
                onClick={() => hasDetail && setOpen(o => !o)}
                aria-expanded={hasDetail ? open : undefined}
                tabIndex={hasDetail ? 0 : -1}
            >
                <span className={`tool-chip-status is-${isRunning ? 'live' : isStopped ? 'stopped' : status === 'success' ? 'ok' : 'bad'}`}>
                    {isRunning
                        ? <Loader2 className="animate-spin" strokeWidth={2.5} />
                        : isStopped
                        ? <StopCircle strokeWidth={2.25} />
                        : status === 'success'
                        ? <Check strokeWidth={3} />
                        : <AlertCircle strokeWidth={2.25} />}
                </span>
                <ToolTile name={type === 'native_tool_call' ? label : (type === 'web_search' || type === 'url_fetch' ? 'web' : label)} size={20} className="tool-chip-tile" />
                <code className="tool-chip-name">{toolName}</code>
                {!phone && model && <ModelTag model={model} title={`Called by ${model}`} />}
                {!phone && badges}
                {caption && <span className="tool-chip-caption">{caption}</span>}
                {phone && time && <span className="tool-chip-time">{time}</span>}
                {hasDetail && (
                    <span className={`tool-chip-chevron${open ? ' is-open' : ''}`}>
                        <ChevronDown strokeWidth={2} />
                    </span>
                )}
            </button>
            {open && hasDetail && (
                <div className="tool-chip-body">
                    {hasFacts && (
                        <div className="tool-chip-facts">
                            {tool.purpose && <span className="tool-chip-why">{tool.purpose}</span>}
                            {model && <ModelTag model={model} />}
                            {badges}
                        </div>
                    )}
                    {hasBrowser && <BrowserAgentPanel state={browserAgent} running={isRunning} />}
                    {hasAgents && <AgentsPanel rows={agentRows} running={isRunning} />}
                    {hasJobs && <AgentsPanel rows={jobRows} running={isRunning} />}
                    {chartSpec && (
                        <ChartBlock spec={chartSpec} summary={chartSummary || ''} />
                    )}
                    {imageSpec && (
                        <ImageBlock spec={imageSpec} />
                    )}
                    {videoSpec && (
                        <VideoBlock spec={videoSpec} />
                    )}
                    {hasArtifacts && !hasBrowser && (
                        <ArtifactList artifacts={artifacts} previews={false} />
                    )}
                    {hasArgs && !hasBrowser && (
                        argEntries && argEntries.length > 0 ? (
                            <ArgsTable entries={argEntries} phone={phone} />
                        ) : (
                            <div className="tool-chip-args">
                                <span className="tool-chip-argk">args</span>
                                <span className="tool-chip-argv">{query}</span>
                            </div>
                        )
                    )}
                    {isFailed && error && <ErrorBlock error={error} toolName={toolName} />}
                    {isStopped && <div className="tool-chip-stopped">Stopped because you sent a new message.</div>}
                    {hasSources && <SearchSources sources={sourceList} />}
                    {preview && !isFailed && !isStopped && !hasSources && !chartSpec && !imageSpec && !videoSpec && !hasBrowser && (
                        <pre className="tool-chip-pre">{preview}</pre>
                    )}
                </div>
            )}
        </div>
    );
}

// Pill style helper. `pct` = bg opacity, `borderPct` = border opacity (in %).
// How a web call reached the internet: through Tor, from this server's own IP,
// or Tor first and this server's IP after the site refused Tor.
function WebRouteBadge({ route }) {
    const hosts = Array.isArray(route.hosts) ? route.hosts : [];
    const finals = new Set(hosts.map(h => h.final).filter(Boolean));
    if (!finals.size && route.route) finals.add(route.route);
    const short = (r) => (r === 'tor' ? 'Tor' : r === 'proton' ? 'Proton VPN' : r === 'refused' ? 'refused' : 'server IP');
    const name = (r) => (r === 'refused' ? 'refused (no-fallback list)' : short(r));
    const refused = finals.has('refused');
    const live = ['tor', 'proton', 'direct'].filter(r => finals.has(r));
    // A site that was moved along (Tor refused it, so Proton VPN / the server IP read it).
    const moved = hosts.find(h => h.fellBack && Array.isArray(h.routes) && h.routes.length > 1);
    const path = moved ? moved.routes.filter(r => r !== 'refused').map(short).join(' → ') : '';
    const label = refused && !live.length ? 'Private route only · refused'
        : refused ? 'Private route only · partly refused'
        : live.length === 1 ? (path || short(live[0]))
        : live.map(short).join(' + ');
    const color = refused ? 'var(--danger, #ef4444)'
        : live.length === 1 && live[0] === 'tor' ? 'var(--accent-primary, #8b5cf6)'
        : live.length === 1 && live[0] === 'proton' ? 'var(--success, #22c55e)'
        : live.length === 1 && live[0] === 'direct' && !path ? 'var(--warning, #f59e0b)'
        : 'var(--info, #0ea5e9)';
    const lines = hosts.map(h => {
        const how = h.routes && h.routes.length > 1 ? h.routes.map(name).join(' → ') : name(h.final);
        return `${h.host}: ${how}${h.reason ? ` (${h.reason})` : ''}`;
    });
    const title = [
        refused ? 'A site on the no-fallback list could not be reached through Tor or Proton VPN, so it was not contacted from this server\'s own IP'
            : live.length === 1 && path ? `The site refused ${path.split(' → ')[0]}, so the next route was used: ${path}`
            : live.length === 1 && live[0] === 'tor' ? 'Sent through Tor'
            : live.length === 1 && live[0] === 'proton' ? 'Sent through Proton VPN'
            : live.length === 1 ? 'Sent from this server\'s own IP'
            : `Different sites used different routes: ${live.map(short).join(', ')}`,
        ...lines,
        route.mode ? `Routing mode: ${route.mode}` : '',
    ].filter(Boolean).join('\n');
    return (
        <span title={title} className="tool-chip-badge" style={badgeStyle(color, 12, 30)}>
            <Globe strokeWidth={2.5} />
            {label}
        </span>
    );
}

function badgeStyle(color, pct, borderPct) {
    return {
        color,
        background: `color-mix(in oklab, ${color} ${pct}%, transparent)`,
        border: `1px solid color-mix(in oklab, ${color} ${borderPct}%, transparent)`,
    };
}

// Compact key: value table for tool arguments. Long values get wrapped &
// monospaced; the key column auto-sizes to the longest key. On phones a long
// value goes below its key and gets the whole width (`is-long`), and scripts
// keep their fixed-width letters (`font-mono`).
const isLongArg = (text) => text.length > 44 || text.includes('\n');
function ArgsTable({ entries, phone }) {
    return (
        <div className="tool-chip-args">
            {entries.map(([k, v]) => {
                // delegate's `tasks`: one line per worker brief, not one JSON blob.
                if (k === 'tasks' && Array.isArray(v) && v.length && v.every(t => t && typeof t === 'object')) {
                    return (
                        <React.Fragment key={k}>
                            <span className="tool-chip-argk is-long">{k}</span>
                            <span className="tool-chip-argv is-long">
                                {v.map((t, i) => {
                                    const brief = String(t.task || t.instructions || t.prompt || t.description || '');
                                    return (
                                        <span key={i} className="block">
                                            <strong>{String(t.name || t.label || `worker ${i + 1}`)}</strong>
                                            {brief ? ` — ${brief.length > 90 ? brief.slice(0, 90) + '…' : brief}` : ''}
                                        </span>
                                    );
                                })}
                            </span>
                        </React.Fragment>
                    );
                }
                let display;
                if (v == null) display = String(v);
                else if (typeof v === 'string') display = v;
                else if (typeof v === 'object') {
                    try { display = JSON.stringify(v); } catch { display = String(v); }
                    if (display.length > 160) display = display.slice(0, 160) + '…';
                } else display = String(v);
                if (display.length > 600) display = display.slice(0, 600) + '…';
                const long = isLongArg(display) ? ' is-long' : '';
                const script = phone && display.includes('\n') ? ' font-mono' : '';
                return (
                    <React.Fragment key={k}>
                        <span className={`tool-chip-argk${long}`}>{k}</span>
                        <span className={`tool-chip-argv${long}${script}`}>{display}</span>
                    </React.Fragment>
                );
            })}
        </div>
    );
}

// Merge the live progress rows (delegate_progress frames) with the final
// per-agent results into one row per agent. Live rows win for the tool list
// while the call is running; results supply the outcome/review at the end.
function mergeAgentRows(agents, agentResults, rawResult) {
    const live = Array.isArray(agents) ? agents : [];
    let finals = Array.isArray(agentResults) ? agentResults : [];
    if (!finals.length && rawResult && typeof rawResult === 'object' && Array.isArray(rawResult.results)) {
        finals = rawResult.results.map(x => ({
            name: x && x.name, status: x && x.status, calls: x && x.toolCalls, seconds: x && x.seconds, model: x && x.model,
            tools: Array.isArray(x && x.tools) ? x.tools : [],
            answerChars: x && typeof x.answer === 'string' ? x.answer.length : undefined,
            review: x && x.review ? { verdict: x.review.verdict, edited: !!x.review.edited, issues: Array.isArray(x.review.issues) ? x.review.issues.length : 0 } : undefined,
        }));
    }
    const byName = new Map();
    const order = [];
    const add = (name) => { const key = String(name || ''); if (!byName.has(key)) { byName.set(key, { name: key }); order.push(key); } return byName.get(key); };
    for (const a of live) {
        if (!a || typeof a !== 'object') continue;
        const row = add(a.name);
        row.phase = a.phase; row.calls = a.calls; row.current = a.current; row.chars = a.chars; row.preview = a.preview;
        if (a.model) row.model = a.model;
        row.tools = Array.isArray(a.tools) ? a.tools : row.tools;
    }
    for (const f of finals) {
        if (!f || typeof f !== 'object') continue;
        const row = add(f.name);
        row.status = f.status; row.seconds = f.seconds; row.review = f.review;
        if (f.model) row.model = f.model;
        if (typeof f.calls === 'number') row.calls = f.calls;
        if (typeof f.answerChars === 'number') row.chars = f.answerChars;
        // Final tool list is strings ("web — purpose"); keep the structured
        // live list when we have it, else parse the strings.
        if (!Array.isArray(row.tools) || !row.tools.length) {
            row.tools = (f.tools || []).map(s => {
                const str = String(s);
                const failed = /\(failed\)/.test(str);
                const cleaned = str.replace(/\s*\(failed\)/, '');
                const idx = cleaned.indexOf(' — ');
                return idx >= 0
                    ? { name: cleaned.slice(0, idx), purpose: cleaned.slice(idx + 3), status: failed ? 'failed' : 'ok' }
                    : { name: cleaned, purpose: '', status: failed ? 'failed' : 'ok' };
            });
        }
        if (!row.phase) row.phase = f.status === 'ok' ? 'done' : (f.status || 'done');
    }
    return order.map(k => byName.get(k));
}

const PHASE_LABEL = { starting: 'starting', running: 'running', checking: 'checking', done: 'done', failed: 'failed', timeout: 'timed out', cancelled: 'cancelled', empty: 'no answer', ok: 'done' };
function phaseColor(phase) {
    if (phase === 'done' || phase === 'ok') return 'var(--ok)';
    if (phase === 'failed' || phase === 'timeout' || phase === 'cancelled' || phase === 'empty') return 'var(--danger)';
    return 'var(--accent)';
}
function fmtSecs(ms) {
    if (typeof ms !== 'number' || !isFinite(ms)) return '';
    const s = ms / 1000;
    return s >= 1 ? `${s.toFixed(1)}s` : `${Math.round(ms)}ms`;
}

// One block per worker agent: header (name · phase · calls · time), the
// agent's tool calls in order with status dots, a muted draft preview, and
// the checker verdict when there is one.
// The model an agent / a background job / a tool call ran on. Quiet mono tag
// — a fact about what is loaded, never a claim about the model itself.
function ModelTag({ model, title }) {
    if (!model) return null;
    return <span className="model-tag" title={title || `Runs on ${model}`}>{modelDisplayName(model) || model}</span>;
}

function AgentsPanel({ rows, running }) {
    return (
        <div className="agent-rows">
            {rows.map((row, i) => {
                const phase = row.phase || (running ? 'running' : 'done');
                const live = phase === 'starting' || phase === 'running' || phase === 'checking' || phase === 'queued';
                const color = phaseColor(phase);
                const tools = Array.isArray(row.tools) ? row.tools : [];
                const rev = row.review;
                const revText = rev
                    ? (rev.edited ? '✎ edited by checker' : rev.verdict === 'issues' ? `⚠ ${rev.issues} issue${rev.issues === 1 ? '' : 's'}` : rev.verdict === 'pass' ? '✓ checked' : null)
                    : null;
                return (
                    <div key={`${row.name}-${i}`} className="agent-row" style={{ '--c': color }}>
                        <div className="agent-row-head">
                            <strong className="agent-row-name">{row.name || 'worker'}</strong>
                            <span className="agent-row-phase">
                                {live && <Loader2 className="animate-spin" strokeWidth={2.5} />}
                                {PHASE_LABEL[phase] || phase}
                            </span>
                            {row.model && <ModelTag model={row.model} title={`Ran on ${row.model}`} />}
                            {typeof row.calls === 'number' && (
                                <span className="agent-row-fact">{row.calls} call{row.calls === 1 ? '' : 's'}</span>
                            )}
                            {typeof row.seconds === 'number' && !live && (
                                <span className="agent-row-fact">done in {row.seconds}s</span>
                            )}
                            {typeof row.chars === 'number' && row.chars > 0 && (
                                <span className="agent-row-fact phone:hidden">{row.chars} chars</span>
                            )}
                            {revText && (
                                <span style={{ color: rev.edited ? 'var(--accent)' : rev.verdict === 'issues' ? 'var(--danger)' : 'var(--ok)' }}>{revText}</span>
                            )}
                        </div>
                        {tools.length > 0 && (
                            <div className="agent-row-tools">
                                {tools.map((t, j) => {
                                    const st = t.status === 'running' ? 'running' : t.status === 'failed' ? 'failed' : 'ok';
                                    return (
                                        <div key={j} className={`agent-tool is-${st}`}>
                                            <span className={`agent-tool-dot${st === 'running' ? ' animate-pulse' : ''}`} />
                                            <code>{String(t.name || 'tool').replace(/_/g, ' ')}</code>
                                            {t.purpose && <span className="agent-tool-why">{t.purpose}</span>}
                                            {typeof t.ms === 'number' && <span className="agent-row-fact">{fmtSecs(t.ms)}</span>}
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                        {live && !tools.length && row.current && <div className="agent-row-note">{row.current}</div>}
                        {row.error && <div className="agent-row-note is-error">{String(row.error).slice(0, 300)}</div>}
                        {row.preview && <div className="agent-row-note is-draft">…{row.preview}</div>}
                    </div>
                );
            })}
        </div>
    );
}

// Failed-call block. Visually distinct from preview text — red-tinted
// background, monospace, generous wrap. Most tool errors come back as a
// JSON-encoded `{"error": "..."}` string; pretty-print when we can.
function ErrorBlock({ error, toolName }) {
    let display = String(error || '').trim();
    let kind = 'error';
    try {
        const parsed = JSON.parse(display);
        if (parsed && typeof parsed === 'object') {
            if (typeof parsed.error === 'string') {
                display = parsed.error;
                if (typeof parsed.message === 'string' && parsed.message !== parsed.error) {
                    display += `\n${parsed.message}`;
                }
                kind = parsed.error === 'loop_detected' ? 'loop' : 'error';
            } else if (typeof parsed.message === 'string') {
                display = parsed.message;
            }
        }
    } catch (_) { /* not JSON, keep raw */ }
    const isLoop = kind === 'loop';
    return (
        <div className="tool-chip-error">
            <AlertCircle strokeWidth={2} />
            <div className="tool-chip-error-text">
                <div className="tool-chip-error-title">
                    {isLoop ? 'loop detected' : `${toolName} failed`}
                </div>
                <pre>{display}</pre>
            </div>
        </div>
    );
}

// browser_agent: what the AI browser is doing. The viewer follows the newest
// step while it runs (or shows the step you picked), marks where the agent
// clicked, and lists every step below it without an inner scroll box.
function hostOf(url) {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch (_) { return ''; }
}

function fmtBaSecs(s) {
    if (!Number.isFinite(s) || s < 0) return '';
    s = Math.round(s);
    return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

const OBSTACLE_LABEL = {
    turnstile: 'Cloudflare check', interstitial: '“Just a moment” page', recaptcha: 'reCAPTCHA',
    'recaptcha-images': 'Picture CAPTCHA', hcaptcha: 'hCaptcha', 'hcaptcha-images': 'Picture CAPTCHA',
    'press-hold': 'Press-and-hold check', datadome: 'DataDome CAPTCHA', arkose: 'Puzzle CAPTCHA', geetest: 'Puzzle CAPTCHA',
    blocked: 'Blocked by the site', pending: 'Page still checking', error: 'Page failed to load',
};

// Swap screenshots only once the next one has loaded: no blank flash between steps.
function useLoadedSrc(src) {
    const [shown, setShown] = useState(src || null);
    useEffect(() => {
        if (!src || src === shown) return undefined;
        let live = true;
        const im = new window.Image();
        im.onload = () => { if (live) setShown(src); };
        im.onerror = () => { if (live) setShown(src); };
        im.src = src;
        return () => { live = false; };
    }, [src]); // eslint-disable-line react-hooks/exhaustive-deps
    return shown;
}

// The screenshot is taken AFTER the step, so a click that loaded another page
// would be drawn on the wrong layout: markers only when the page stayed put.
function BrowserShot({ step, prevUrl, src, onOpen, children }) {
    const vp = step && Array.isArray(step.viewport) && step.viewport[0] > 0 && step.viewport[1] > 0 ? step.viewport : null;
    const ratio = vp ? `${vp[0]} / ${vp[1]}` : '16 / 10';
    const samePage = !prevUrl || !step || !step.url || prevUrl === step.url;
    const clicks = vp && samePage && Array.isArray(step.clicks) ? step.clicks : [];
    return (
        <div className="bagent-view" style={{ aspectRatio: ratio }}>
            {src ? (
                <button type="button" className="bagent-shot" onClick={onOpen} title="Open full size">
                    <img src={src} draggable={false} alt={(step && (step.title || step.action)) || 'Browser screenshot'} />
                    {clicks.map((c, i) => (
                        <span key={`${src}-${i}`} className={`bagent-click${i === clicks.length - 1 ? ' is-last' : ''}`}
                            style={{ left: `${Math.min(100, Math.max(0, (c[0] / vp[0]) * 100))}%`, top: `${Math.min(100, Math.max(0, (c[1] / vp[1]) * 100))}%` }} />
                    ))}
                </button>
            ) : null}
            {children}
        </div>
    );
}

function BrowserLightbox({ steps, allSteps, index, onIndex, onClose }) {
    const step = steps[index];
    const k = step ? allSteps.indexOf(step) : -1;
    const prevUrl = k > 0 ? allSteps[k - 1].url : null;
    const ref = React.useRef(null);
    const phone = usePhone();
    useOverlay(!!step, onClose, ref);   // Escape, the back button, focus
    useEffect(() => {
        const onKey = (e) => {
            if (e.key === 'ArrowLeft' && index > 0) onIndex(index - 1);
            else if (e.key === 'ArrowRight' && index < steps.length - 1) onIndex(index + 1);
        };
        window.addEventListener('keydown', onKey);
        const prev = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
    }, [index, steps.length, onIndex]);
    if (!step) return null;
    return createPortal(
        <div className="bagent-lightbox" onClick={onClose}>
            <div className="bagent-lightbox-inner" ref={ref} role="dialog" aria-modal="true" aria-label="Browser screenshot" onClick={e => e.stopPropagation()}>
                <div className="bagent-lightbox-bar">
                    <span className="bagent-lightbox-title">Step {step.n}{step.action ? ` · ${step.action}` : ''}</span>
                    <a href={step.shot} target="_blank" rel="noopener noreferrer">Open image</a>
                    <button type="button" onClick={onClose} aria-label="Close">{phone ? <X strokeWidth={2} /> : '×'}</button>
                </div>
                <BrowserShot step={step} src={step.shot} prevUrl={prevUrl} onOpen={() => {}} />
                <div className="bagent-lightbox-nav">
                    <button type="button" disabled={index <= 0} onClick={() => onIndex(index - 1)}>‹ Previous</button>
                    <span className="bagent-lightbox-url">{step.url || ''}</span>
                    <button type="button" disabled={index >= steps.length - 1} onClick={() => onIndex(index + 1)}>Next ›</button>
                </div>
            </div>
        </div>,
        document.body
    );
}

function fmtBaBytes(n) {
    n = Number(n) || 0;
    if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
    if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MB`;
    if (n >= 1024) return `${Math.round(n / 1024)} KB`;
    return `${n} B`;
}

// Collapse choice per run, so it survives the remount at commit and reconnects.
const baCollapsed = new Map();

export function BrowserAgentPanel({ state, running }) {
    const phone = usePhone();
    const steps = Array.isArray(state.steps) ? state.steps : [];
    const runKey = state.runId || state.startedAt || null;
    // Open while it runs and just after; a finished run reopened later starts folded.
    const [open, setOpenState] = useState(() => {
        if (runKey != null && baCollapsed.has(runKey)) return !baCollapsed.get(runKey);
        if (running) return true;
        const endedAt = state.startedAt ? state.startedAt + (Number(state.seconds) || 0) * 1000 : 0;
        return !!endedAt && Date.now() - endedAt < 3 * 60 * 1000;
    });
    const setOpen = (v) => { setOpenState(v); if (runKey != null) baCollapsed.set(runKey, !v); };
    const [picked, setPicked] = useState(null);      // step n the user chose; null = follow the newest
    const [listOpen, setListOpen] = useState(false);
    const [reportOpen, setReportOpen] = useState(false);
    const [lightbox, setLightbox] = useState(null);  // index into shotSteps
    const [, setTick] = useState(0);
    const stripRef = React.useRef(null);
    useEffect(() => {
        if (!running) return undefined;
        const t = setInterval(() => setTick(x => x + 1), 1000);
        return () => clearInterval(t);
    }, [running]);
    const latest = steps.length ? steps[steps.length - 1] : null;
    const idx = picked != null ? Math.max(0, steps.findIndex(s => s.n === picked)) : steps.length - 1;
    const shown = steps[idx] || null;
    const following = picked == null;
    // Nearest screenshot at or before the shown step (a dialog step has none).
    const shotStep = shown && shown.shot ? shown : [...steps.slice(0, idx + 1)].reverse().find(s => s.shot) || null;
    const src = useLoadedSrc(shotStep ? shotStep.shot : null);
    const shotSteps = steps.filter(s => s.shot);
    useEffect(() => {
        // Keep the newest step chip in view inside the strip (never scrolls the page).
        const el = stripRef.current;
        if (el && following) el.scrollLeft = el.scrollWidth;
    }, [steps.length, following]);

    const status = running ? 'running' : (state.status || 'done');
    const elapsed = running && state.startedAt ? (Date.now() - state.startedAt) / 1000 : state.seconds;
    const maxSteps = state.maxSteps || 0;
    const statusText = running
        ? (steps.length ? `Step ${latest.n}${maxSteps ? ` of ${maxSteps}` : ''}` : 'Starting the browser…')
        : status === 'done' ? `Done · ${steps.length} step${steps.length === 1 ? '' : 's'}`
        : status === 'stopped' ? 'Stopped'
        : `Didn't finish · ${steps.length} step${steps.length === 1 ? '' : 's'}`;
    const go = (i) => {
        if (i < 0 || i >= steps.length) return;
        setPicked(running && i === steps.length - 1 ? null : steps[i].n);
    };
    const obstacle = shown && (shown.captcha || shown.obstacle);
    const ob = shown && shown.captcha ? shown.captcha : (shown && shown.obstacle ? { kind: shown.obstacle } : null);
    const rawResult = !running && typeof state.result === 'string' ? state.result.trim() : '';
    // Agents often finish with JSON: show it as readable lines, not one blob.
    const result = React.useMemo(() => {
        if (!/^[\[{]/.test(rawResult)) return rawResult;
        try {
            const v = JSON.parse(rawResult);
            const line = (o) => (o && typeof o === 'object' && !Array.isArray(o)
                ? Object.entries(o).map(([k, x]) => `${k}: ${Array.isArray(x) ? x.join(', ') : (x && typeof x === 'object' ? JSON.stringify(x) : x)}`).join('\n')
                : String(o));
            return Array.isArray(v) ? v.map((o, i) => `${i + 1}. ${line(o).replace(/\n/g, '\n   ')}`).join('\n\n') : line(v);
        } catch (_) { return rawResult; }
    }, [rawResult]);
    const longResult = result.length > 420;

    return (
        <div className={`bagent is-${status}${open ? '' : ' is-collapsed'}`}>
            <button type="button" className="bagent-head" aria-expanded={open}
                title={open ? 'Collapse' : 'Expand'}
                onClick={() => setOpen(!open)}>
                <span className="bagent-icon" aria-hidden="true"><Globe strokeWidth={2} /></span>
                <span className="bagent-head-main">
                    <span className="bagent-title">Browser agent{state.model ? <span className="bagent-model" title={state.model}>{modelDisplayName(state.model)}</span> : null}</span>
                    {state.task && <span className="bagent-task" title={state.task}>{state.task}</span>}
                </span>
                <span className={`bagent-pill is-${status}`}>
                    {running && <Loader2 className="animate-spin" strokeWidth={2.5} />}
                    {!running && status === 'done' && <Check strokeWidth={2.5} />}
                    {!running && status !== 'done' && <AlertCircle strokeWidth={2.5} />}
                    <span>{statusText}</span>
                    {fmtBaSecs(elapsed) && <span className="bagent-time">{fmtBaSecs(elapsed)}</span>}
                </span>
                <ChevronDown strokeWidth={2} className={`bagent-fold${open ? ' is-open' : ''}`} aria-hidden="true" />
            </button>
            {running && maxSteps > 0 && (
                <div className="bagent-progress" aria-hidden="true"><i style={{ width: `${Math.min(100, (steps.length / maxSteps) * 100)}%` }} /></div>
            )}
            {!open && shown && (
                <div className="bagent-folded-line">
                    <span className="bagent-n">{shown.n}</span>
                    <span className="bagent-detail-action">{shown.action}</span>
                    {shown.url && <span className="bagent-host">{hostOf(shown.url)}</span>}
                </div>
            )}
            {open && (<>

            <div className="bagent-frame">
                <div className="bagent-bar">
                    <span className="bagent-dots" aria-hidden="true"><i /><i /><i /></span>
                    <span className="bagent-url" title={shown && shown.url ? shown.url : ''}>
                        {shown && shown.url ? shown.url.replace(/^https?:\/\//, '') : 'about:blank'}
                    </span>
                </div>
                <BrowserShot step={shotStep} src={src}
                    prevUrl={(() => { const k = steps.indexOf(shotStep); return k > 0 ? steps[k - 1].url : null; })()}
                    onOpen={() => { const i = shotSteps.indexOf(shotStep); if (i >= 0) setLightbox(i); }}>
                    {!src && <div className="bagent-empty">{running ? <><Loader2 className="animate-spin" strokeWidth={2} /> Opening the browser…</> : 'No screenshot for this step'}</div>}
                    {obstacle && ob && (
                        <span className={`bagent-badge${ob.kind === 'blocked' ? ' is-block' : ob.solved ? ' is-ok' : ob.found === false ? '' : ' is-warn'}`} title={ob.detail || ''}>
                            <Shield strokeWidth={2.5} />
                            {OBSTACLE_LABEL[ob.kind] || 'Human check'}{shown.captcha ? (ob.solved ? ' · passed' : ' · needs a person') : ''}
                        </span>
                    )}
                    {steps.length > 1 && (
                        <>
                            <button type="button" className="bagent-nav is-prev" disabled={idx <= 0} onClick={() => go(idx - 1)} aria-label="Previous step">{phone ? <ChevronLeft strokeWidth={2} /> : '‹'}</button>
                            <button type="button" className="bagent-nav is-next" disabled={idx >= steps.length - 1} onClick={() => go(idx + 1)} aria-label="Next step">{phone ? <ChevronRight strokeWidth={2} /> : '›'}</button>
                        </>
                    )}
                    {!following && running && (
                        <button type="button" className="bagent-live" onClick={() => setPicked(null)}><span className="bagent-live-dot" />Back to live</button>
                    )}
                    {following && running && steps.length > 0 && <span className="bagent-live is-on"><span className="bagent-live-dot" />Live</span>}
                </BrowserShot>
            </div>

            {shown && (
                <div className={`bagent-detail${shown.error ? ' is-error' : ''}`}>
                    <div className="bagent-detail-line">
                        <span className="bagent-n">{shown.n}</span>
                        <span className="bagent-detail-action">{shown.action}</span>
                        {Number.isFinite(shown.at) && <span className="bagent-at">{fmtBaSecs(shown.at / 1000)}</span>}
                    </div>
                    {/* Both lines always render (empty or not) so the panel keeps its height from step to step. */}
                    <div className={`bagent-note${shown.note ? '' : ' is-empty'}`}>{shown.note || '\u00a0'}</div>
                    <div className={`bagent-page${shown.title ? '' : ' is-empty'}`}>{shown.title || '\u00a0'}</div>
                    {shown.captcha && shown.captcha.detail && <div className="bagent-note">Human check: {shown.captcha.detail}</div>}
                    {shown.error && <div className="bagent-errline">{shown.error}</div>}
                    {(shown.code || shown.output) && (
                        <details className="bagent-code">
                            <summary>What it ran</summary>
                            {shown.code && <pre>{shown.code}</pre>}
                            {shown.output && <pre className="is-out">{shown.output}</pre>}
                        </details>
                    )}
                </div>
            )}

            {Array.isArray(state.downloads) && state.downloads.length > 0 && (
                <div className="bagent-files">
                    <Download strokeWidth={2} aria-hidden="true" />
                    <span className="bagent-files-label">Downloaded</span>
                    {state.downloads.map((f, i) => (
                        <span key={`${f.name}-${i}`} className={`bagent-file${f.skipped || f.saved === false ? ' is-skipped' : ''}`} title={f.skipped || f.name}>
                            {f.name}{f.size ? <span className="bagent-file-size">{fmtBaBytes(f.size)}</span> : null}
                            {(f.skipped || f.saved === false) && <span className="bagent-file-size desk:hidden">{typeof f.skipped === 'string' ? f.skipped : 'not saved'}</span>}
                        </span>
                    ))}
                </div>
            )}

            {steps.length > 0 && (
                <div className="bagent-strip-row">
                    <SideScroll className="bagent-strip" ref={stripRef}>
                        <div className="bagent-chips">
                            {steps.map((st, i) => (
                                <button key={st.n} type="button" title={`${st.n}. ${st.action}${st.error ? ` — ${st.error}` : ''}`}
                                    aria-label={`Step ${st.n}`}
                                    className={`bagent-chip${i === idx ? ' is-active' : ''}${st.error ? ' is-error' : ''}${st.captcha || st.obstacle ? ' is-check' : ''}`}
                                    onClick={() => go(i)}>{st.n}</button>
                            ))}
                        </div>
                    </SideScroll>
                    <button type="button" className="bagent-toggle" onClick={() => setListOpen(o => !o)} aria-expanded={listOpen}>
                        {listOpen ? 'Hide steps' : 'All steps'}<ChevronDown strokeWidth={2} className={listOpen ? 'is-open' : ''} />
                    </button>
                </div>
            )}
            {listOpen && (
                <ol className="bagent-steps">
                    {steps.map((st, i) => (
                        <li key={st.n}>
                            <button type="button" className={`bagent-step${i === idx ? ' is-active' : ''}${st.error ? ' is-error' : ''}`} onClick={() => go(i)}>
                                <span className="bagent-n">{st.n}</span>
                                <span className="bagent-step-text">
                                    <span className="bagent-action">{st.action}</span>
                                    {st.note && <span className="bagent-step-note">{st.note}</span>}
                                    {st.error && <span className="bagent-err">{st.error}</span>}
                                </span>
                                {hostOf(st.url) && <span className="bagent-host">{hostOf(st.url)}</span>}
                                {Number.isFinite(st.at) && <span className="bagent-at">{fmtBaSecs(st.at / 1000)}</span>}
                            </button>
                        </li>
                    ))}
                </ol>
            )}

            {(result || (!running && state.error)) && (
                <div className={`bagent-report${state.error && !result ? ' is-error' : ''}`}>
                    <div className="bagent-report-label">{result ? "Agent's report" : 'What went wrong'}</div>
                    <div className={`bagent-report-text${longResult && !reportOpen ? ' is-clamped' : ''}`}>{result || state.error}</div>
                    {longResult && (
                        <button type="button" className="bagent-more" onClick={() => setReportOpen(o => !o)}>{reportOpen ? 'Show less' : 'Show more'}</button>
                    )}
                </div>
            )}
            </>)}

            {lightbox != null && (
                <BrowserLightbox steps={shotSteps} allSteps={steps} index={lightbox} onIndex={setLightbox} onClose={() => setLightbox(null)} />
            )}
        </div>
    );
}
