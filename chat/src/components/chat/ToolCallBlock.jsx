import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { modelDisplayName } from '../../utils/modelDisplayName';
import { Globe, Link as LinkIcon, Wrench, BookOpen, AlertCircle, ChevronDown, Check, Loader2, Shield, BarChart3, Image as ImageIcon, Film, Download, FileText, ArrowLeftRight } from 'lucide-react';
import SearchSources from './SearchSources';
import { ToolTile } from './ToolIconStack';
import ChartBlock from './ChartBlock';
import ImageBlock from './ImageBlock';
import VideoBlock from './VideoBlock';
import ArtifactList from './ArtifactList';

/**
 * ToolCallBlock — compact chip showing an assistant tool invocation.
 *
 * Collapsed state is a content-sized chip (NOT full-width) that wraps
 * naturally inside the parent flex container. Click to expand for args,
 * preview, error details, and any structured sources.
 */
export default function ToolCallBlock({ tool, browserInline = false }) {
    const [open, setOpen] = useState(false);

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
    const isFailed = status === 'failed';
    // load_skill is the only chip that's actually loading a SKILL — an
    // instructional procedure body, not an executable operation. Mark it
    // with a different icon so users can tell at a glance when the model
    // is reading guidance vs. running a tool.
    const isSkillLoad = type === 'native_tool_call' && label === 'load_skill';
    // render_chart returns a structured chartSpec the UI renders inline
    // as a real Recharts SVG. ChatContainer.jsx lifts the spec out of
    // tool.result onto the chip so we don't have to keep the full
    // tool_result payload on the persisted message.
    const isChart = !!chartSpec || (type === 'native_tool_call' && label === 'render_chart');
    // find_image returns an imageSpec the UI renders inline as a thumbnail grid,
    // same lift-onto-the-chip pattern as render_chart's chartSpec.
    const isImage = !!imageSpec || (type === 'native_tool_call' && label === 'find_image');
    // find_video returns a videoSpec the UI renders inline as click-to-play
    // players, same lift-onto-the-chip pattern as imageSpec.
    const isVideo = !!videoSpec || (type === 'native_tool_call' && label === 'find_video');
    // The two-model hand-off chips — the brief the primary hands over and the
    // queue of jobs handed back. Their own icon so the exchange between the
    // two models is picked out of a long tool list at a glance.
    const isHandoff = type === 'native_tool_call' && (label === 'first_pass' || label === 'ask_assistant' || label === 'await_assistant' || label === 'escalate');
    const IconComponent =
        isHandoff ? ArrowLeftRight :
        (type === 'native_tool_call' && label === 'web') ? Globe :
        type === 'web_search' ? Globe :
        type === 'url_fetch' ? LinkIcon :
        isSkillLoad ? BookOpen :
        isChart ? BarChart3 :
        isImage ? ImageIcon :
        isVideo ? Film :
        Wrench;

    const toolName =
        type === 'web_search' ? 'web.search'
            : type === 'url_fetch' ? 'web.fetch'
            : (type === 'native_tool_call' && label === 'escalate') ? 'hand-off to stronger model'
            : type === 'native_tool_call' ? label
            : label.toLowerCase().replace(/\s+/g, '.');

    const captionParts = [];
    if (tool.purpose) captionParts.push(String(tool.purpose));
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
    if (isRunning) {
        const runningSeconds = elapsedMs / 1000;
        captionParts.push(runningSeconds >= 1 ? `running… ${runningSeconds.toFixed(1)}s` : 'running…');
    } else if (typeof durationMs === 'number' && durationMs >= 0) {
        const seconds = durationMs / 1000;
        captionParts.push(seconds >= 1 ? `${seconds.toFixed(1)}s` : `${Math.round(durationMs)}ms`);
    }
    if (hasJobs) captionParts.unshift(`${jobRows.length} background job${jobRows.length === 1 ? '' : 's'}`);
    const caption = captionParts.join(' · ');
    const hasSources = Array.isArray(sourceList) && sourceList.length > 0;
    const hasArtifacts = Array.isArray(artifacts) && artifacts.length > 0;
    // Show args panel when we have parsed args or the legacy single-string `query`.
    const argEntries = args && typeof args === 'object' ? Object.entries(args) : null;
    const hasArgs = (argEntries && argEntries.length > 0) || (!argEntries && query);
    const hasDetail = isFailed || (preview && !isRunning) || hasSources || hasArgs || !!chartSpec || !!imageSpec || !!videoSpec || hasArtifacts || hasAgents || hasJobs || hasBrowser;

    const statusColor =
        isRunning ? 'var(--accent)'
            : status === 'success' ? 'var(--ok)'
            : 'var(--danger)';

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
                <span className="tool-chip-status" style={{ background: statusColor }}>
                    {isRunning
                        ? <Loader2 className="animate-spin" strokeWidth={2.5} />
                        : status === 'success'
                        ? <Check strokeWidth={3} />
                        : <AlertCircle strokeWidth={2.25} />}
                </span>
                <ToolTile name={type === 'native_tool_call' ? label : (type === 'web_search' || type === 'url_fetch' ? 'web' : label)} size={20} className="tool-chip-tile" />
                <code className="tool-chip-name">{toolName}</code>
                {model && <ModelTag model={model} title={`Called by ${model}`} />}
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
                        sandboxed
                    </span>
                )}
                {sandboxed === false && (
                    <span
                        title="Ran in-process in the webapp container (not sandboxed)"
                        className="tool-chip-badge"
                        style={badgeStyle('var(--warning, #f59e0b)', 10, 28)}
                    >
                        in-process
                    </span>
                )}
                {webRoute && webRoute.route && <WebRouteBadge route={webRoute} />}
                {caption && <span className="tool-chip-caption">{caption}</span>}
                {hasDetail && (
                    <span className={`tool-chip-chevron${open ? ' is-open' : ''}`}>
                        <ChevronDown strokeWidth={2} />
                    </span>
                )}
            </button>
            {open && hasDetail && (
                <div className="tool-chip-body">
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
                            <ArgsTable entries={argEntries} />
                        ) : (
                            <div className="tool-chip-args">
                                <span className="tool-chip-argk">args</span>
                                <span className="tool-chip-argv">{query}</span>
                            </div>
                        )
                    )}
                    {isFailed && error && <ErrorBlock error={error} toolName={toolName} />}
                    {hasSources && <SearchSources sources={sourceList} />}
                    {preview && !isFailed && !hasSources && !chartSpec && !imageSpec && !videoSpec && !hasBrowser && (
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
// monospaced; the key column auto-sizes to the longest key.
function ArgsTable({ entries }) {
    return (
        <div className="tool-chip-args">
            {entries.map(([k, v]) => {
                // delegate's `tasks`: one line per worker brief, not one JSON blob.
                if (k === 'tasks' && Array.isArray(v) && v.length && v.every(t => t && typeof t === 'object')) {
                    return (
                        <React.Fragment key={k}>
                            <span className="tool-chip-argk">{k}</span>
                            <span className="tool-chip-argv">
                                {v.map((t, i) => {
                                    const brief = String(t.task || t.instructions || t.prompt || t.description || '');
                                    return (
                                        <span key={i} style={{ display: 'block' }}>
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
                return (
                    <React.Fragment key={k}>
                        <span className="tool-chip-argk">{k}</span>
                        <span className="tool-chip-argv">{display}</span>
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
    return (
        <span
            title={title || `Runs on ${model}`}
            style={{
                color: 'var(--ink-4)', fontSize: 10.5,
                fontFamily: 'var(--font-mono, monospace)',
                border: '1px solid var(--rule, rgba(128,128,128,.3))',
                borderRadius: 4, padding: '0 4px', flexShrink: 0,
                maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            }}
        >{modelDisplayName(model) || model}</span>
    );
}

function AgentsPanel({ rows, running }) {
    return (
        <div className="tool-chip-agents" style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 8 }}>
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
                    <div key={`${row.name}-${i}`} style={{ borderLeft: `2px solid ${color}`, paddingLeft: 8, minWidth: 0 }}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, fontSize: 12, lineHeight: 1.3 }}>
                            <strong style={{ color: 'var(--ink-2, inherit)' }}>{row.name || 'worker'}</strong>
                            <span style={{ ...badgeStyle(color, 12, 30), borderRadius: 999, padding: '0 6px', fontSize: 10.5, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                {live && <Loader2 className="animate-spin" style={{ width: 9, height: 9 }} strokeWidth={2.5} />}
                                {PHASE_LABEL[phase] || phase}
                            </span>
                            {row.model && <ModelTag model={row.model} title={`Ran on ${row.model}`} />}
                            {typeof row.calls === 'number' && (
                                <span style={{ color: 'var(--ink-4)', fontSize: 11 }}>{row.calls} call{row.calls === 1 ? '' : 's'}</span>
                            )}
                            {typeof row.seconds === 'number' && !live && (
                                <span style={{ color: 'var(--ink-4)', fontSize: 11 }}>done in {row.seconds}s</span>
                            )}
                            {typeof row.chars === 'number' && row.chars > 0 && (
                                <span style={{ color: 'var(--ink-4)', fontSize: 11 }}>{row.chars} chars</span>
                            )}
                            {revText && (
                                <span style={{ fontSize: 11, color: rev.edited ? 'var(--accent)' : rev.verdict === 'issues' ? 'var(--danger)' : 'var(--ok)' }}>{revText}</span>
                            )}
                        </div>
                        {tools.length > 0 && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: 4 }}>
                                {tools.map((t, j) => {
                                    const st = t.status === 'running' ? 'running' : t.status === 'failed' ? 'failed' : 'ok';
                                    const dot = st === 'running' ? 'var(--accent)' : st === 'failed' ? 'var(--danger)' : 'var(--ok)';
                                    return (
                                        <div key={j} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 6, fontSize: 11.5, lineHeight: 1.35, minWidth: 0 }}>
                                            <span className={st === 'running' ? 'animate-pulse' : ''} style={{ width: 7, height: 7, borderRadius: 999, background: dot, flexShrink: 0, alignSelf: 'center' }} />
                                            <code style={{ fontSize: 11, color: 'var(--ink-3, inherit)' }}>{String(t.name || 'tool').replace(/_/g, ' ')}</code>
                                            {t.purpose && <span style={{ color: 'var(--ink-3, inherit)', minWidth: 0, overflowWrap: 'anywhere' }}>{t.purpose}</span>}
                                            {typeof t.ms === 'number' && <span style={{ color: 'var(--ink-4)', fontSize: 10.5 }}>{fmtSecs(t.ms)}</span>}
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                        {live && !tools.length && row.current && (
                            <div style={{ fontSize: 11.5, color: 'var(--ink-4)', marginTop: 3 }}>{row.current}</div>
                        )}
                        {row.error && (
                            <div style={{ fontSize: 11.5, color: 'var(--danger)', marginTop: 3, overflowWrap: 'anywhere' }}>{String(row.error).slice(0, 300)}</div>
                        )}
                        {row.preview && (
                            <div style={{ fontSize: 11.5, color: 'var(--ink-4)', marginTop: 4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontStyle: 'italic' }}>
                                …{row.preview}
                            </div>
                        )}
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
            <div style={{ minWidth: 0, flex: 1 }}>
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
    useEffect(() => {
        const onKey = (e) => {
            if (e.key === 'Escape') onClose();
            else if (e.key === 'ArrowLeft' && index > 0) onIndex(index - 1);
            else if (e.key === 'ArrowRight' && index < steps.length - 1) onIndex(index + 1);
        };
        window.addEventListener('keydown', onKey);
        const prev = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
    }, [index, steps.length, onClose, onIndex]);
    if (!step) return null;
    return createPortal(
        <div className="bagent-lightbox" role="dialog" aria-modal="true" onClick={onClose}>
            <div className="bagent-lightbox-inner" onClick={e => e.stopPropagation()}>
                <div className="bagent-lightbox-bar">
                    <span className="bagent-lightbox-title">Step {step.n} · {step.action}</span>
                    <a href={step.shot} target="_blank" rel="noopener noreferrer">Open image</a>
                    <button type="button" onClick={onClose} aria-label="Close">×</button>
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
            <div className="bagent-head" role="button" tabIndex={0} aria-expanded={open}
                title={open ? 'Collapse' : 'Expand'}
                onClick={() => setOpen(!open)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(!open); } }}>
                <span className="bagent-icon" aria-hidden="true"><Globe strokeWidth={2} /></span>
                <div className="bagent-head-main">
                    <div className="bagent-title">Browser agent{state.model ? <span className="bagent-model" title={state.model}>{modelDisplayName(state.model)}</span> : null}</div>
                    {state.task && <div className="bagent-task" title={state.task}>{state.task}</div>}
                </div>
                <span className={`bagent-pill is-${status}`}>
                    {running && <Loader2 className="animate-spin" strokeWidth={2.5} />}
                    {!running && status === 'done' && <Check strokeWidth={2.5} />}
                    {!running && status !== 'done' && <AlertCircle strokeWidth={2.5} />}
                    <span>{statusText}</span>
                    {fmtBaSecs(elapsed) && <span className="bagent-time">{fmtBaSecs(elapsed)}</span>}
                </span>
                <ChevronDown strokeWidth={2} className={`bagent-fold${open ? ' is-open' : ''}`} aria-hidden="true" />
            </div>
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
                            <button type="button" className="bagent-nav is-prev" disabled={idx <= 0} onClick={() => go(idx - 1)} aria-label="Previous step">‹</button>
                            <button type="button" className="bagent-nav is-next" disabled={idx >= steps.length - 1} onClick={() => go(idx + 1)} aria-label="Next step">›</button>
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
                    <div className="bagent-note">{shown.note || '\u00a0'}</div>
                    <div className="bagent-page">{shown.title || '\u00a0'}</div>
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
                        </span>
                    ))}
                </div>
            )}

            {steps.length > 0 && (
                <div className="bagent-strip-row">
                    <div className="bagent-strip" ref={stripRef}>
                        {steps.map((st, i) => (
                            <button key={st.n} type="button" title={`${st.n}. ${st.action}${st.error ? ` — ${st.error}` : ''}`}
                                className={`bagent-chip${i === idx ? ' is-active' : ''}${st.error ? ' is-error' : ''}${st.captcha || st.obstacle ? ' is-check' : ''}`}
                                onClick={() => go(i)}>{st.n}</button>
                        ))}
                    </div>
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
