import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useChatStore, promptsFromApi } from '../../stores/useChatStore';
import ChatHeader from './ChatHeader';
import ChatSidebar from './ChatSidebar';
import ChatMessages from './ChatMessages';
import ChatInput from './ChatInput';
import ArtifactsPanel, { extractArtifacts, langFromName } from './ArtifactsPanel';
import LiveAppPanel from './LiveApp';
import { closeLiveApp, useOpenLiveApp } from '../../utils/liveApps';
import { extractCodeDraft, languageForTool } from '../../utils/toolCodeArtifacts';
import { fileArtifacts } from '../../utils/artifacts';
import { buildEntries, openable } from '../../utils/artifactEntries';
import ConvoHeader from './ConvoHeader';
import { warmPreview } from '../../utils/linkPreview';
import { withFiles, userMessage, filesForServer, modelReads, joinSteered } from '../../utils/outgoing';
import { steerReply, steerNow, takeSteerBack, steerNote } from '../../utils/steering';
import { endCall } from '../../utils/toolState';
import { usePhone } from '../../utils/overlay';
import { pageZoom } from '../../utils/viewport';
import { isUnnamed } from '../../utils/chatList';
import { lazyPart } from '../../utils/lazyPart';
const ChatSettings = lazyPart(() => import(/* webpackChunkName: "settings" */ './ChatSettings'));

// Track empty→messages transition for slide-down animation
function useSlideTransition(isEmpty) {
    const prevIsEmptyRef = useRef(isEmpty);
    const [slideDown, setSlideDown] = useState(false);

    useEffect(() => {
        if (prevIsEmptyRef.current && !isEmpty) {
            setSlideDown(true);
            const timer = setTimeout(() => setSlideDown(false), 900);
            return () => clearTimeout(timer);
        }
        prevIsEmptyRef.current = isEmpty;
    }, [isEmpty]);

    return slideDown;
}

// Reasoning tag names emitted by various thinking models
// (Qwen/DeepSeek use <think>; some llama.cpp templates and fine-tunes emit
// <thinking>, <reasoning>, or <reasoning_engine>)
// Names are dropped into a regex alternation (REASONING_TAG_ALT below).
// `antThinking` / `antml:thinking` cover Anthropic-style scratchpad tags
// some open-source fine-tunes emit; `:` is literal in regex alternation
// so the namespaced form works without further pattern changes.
const REASONING_TAG_NAMES = ['think', 'thinking', 'reasoning', 'reasoning_engine', 'antThinking', 'antml:thinking', 'scratchpad'];
const REASONING_TAG_ALT = REASONING_TAG_NAMES.join('|');
// Tag matchers tolerate attributes / trailing whitespace before '>' (e.g.
// `<thinking lang="en">`, `<reasoning >`). The old `<(name)>` patterns required
// '>' to immediately follow the name, so any such variant leaked the whole
// reasoning block verbatim into the bubble — the "I still see <thinking> tags"
// report. The close matcher does NOT capture/require the same name as the open
// tag, so a mismatched `<think>…</thinking>` pair is still stripped instead of
// swallowing the rest of the response.
const OPEN_TAG_SRC = `<(${REASONING_TAG_ALT})(?:\\s[^>]*)?>`;   // group 1 = tag name
const CLOSE_TAG_SRC = `<\\/(?:${REASONING_TAG_ALT})\\s*>`;       // name not captured

/**
 * Drop standalone "filler ellipsis" lines ("...", "…", ". . .") that some
 * tool-calling models emit each time they resume after a tool result. The
 * leading-ellipsis strip inside parseThinkTags only catches the one at the
 * very start of the buffer; in a multi-tool turn the dots BETWEEN narration
 * segments survive and render as stray lines of dots. A line is filler only
 * when it's nothing but dots/ellipsis (≥2 dots, or a … char) — and never
 * inside a fenced code block, where "..." is meaningful (Python Ellipsis
 * stub, diff/truncation marker).
 */
function stripFillerEllipsisLines(text) {
    if (text.indexOf('.') === -1 && text.indexOf('…') === -1) return text;
    let inFence = false;
    const kept = [];
    for (const line of text.split('\n')) {
        if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; kept.push(line); continue; }
        const t = line.trim();
        const isFiller = !inFence && t.length > 0 && /^[.．…\s]+$/.test(t)
            && (/…/.test(t) || (t.match(/[.．]/g) || []).length >= 2);
        if (isFiller) continue;
        kept.push(line);
    }
    return kept.join('\n').replace(/\n{3,}/g, '\n\n');
}

/**
 * Parse reasoning tags from content and separate thinking from response.
 * Handles both complete and partial (streaming) content.
 *
 * If the entire response is wrapped in reasoning tags with no content outside,
 * the thinking content is returned as the main content (not as reasoning).
 * That promotion only fires when `streaming` is false — mid-stream, the
 * window between `</think>` arriving and the first real content character
 * would otherwise flash the entire thinking buffer into the bubble body
 * and then snap it back into the collapsed dropdown.
 */
function parseThinkTags(content, streaming = false) {
    if (!content) return { content: '', reasoning: '' };

    // Dangling close tag with no matching open tag. DeepSeek-R1 and several
    // MTP reasoning checkpoints inject the opening <think> into the prompt
    // template, so the model's *output* begins mid-reasoning and only emits
    // the closing </think>. Speculative/MTP decoding can also surface the
    // close tag inside a content chunk when the backend's incremental
    // reasoning parser lands a partial-parse boundary inside an accepted
    // draft batch. In both cases the reasoning text and the bare </think>
    // would otherwise leak straight into the visible bubble. If a close tag
    // appears before any matching open tag, synthesize the missing opening
    // tag so the paired extraction below captures it as reasoning.
    const firstClose = content.match(new RegExp(CLOSE_TAG_SRC, 'i'));
    if (firstClose) {
        const firstOpen = content.match(new RegExp(OPEN_TAG_SRC, 'i'));
        if (!firstOpen || firstOpen.index > firstClose.index) {
            // Synthesize a generic opening tag; completeRegex pairs any open
            // with any close, so the specific name doesn't matter here.
            content = `<think>${content}`;
        }
    }

    let reasoning = '';
    let cleanContent = content;
    let hasCompletedThinkBlock = false;

    // Find all complete <tag>...</tag> blocks with matching open/close names
    const completeRegex = new RegExp(`${OPEN_TAG_SRC}([\\s\\S]*?)${CLOSE_TAG_SRC}`, 'gi');
    let match;
    while ((match = completeRegex.exec(content)) !== null) {
        reasoning += match[2];
        cleanContent = cleanContent.replace(match[0], '');
        hasCompletedThinkBlock = true;
    }

    // Handle unclosed opening tag (content is still streaming).
    // After removing completed pairs, any remaining opening tag must be unclosed.
    const openRegex = new RegExp(OPEN_TAG_SRC, 'gi');
    let lastOpen = null;
    let m;
    while ((m = openRegex.exec(cleanContent)) !== null) {
        lastOpen = { tag: m[1], index: m.index, fullLength: m[0].length };
    }

    let hasUnclosedThink = false;
    if (lastOpen) {
        // completeRegex already stripped every matched pair, so a remaining
        // open tag with no reasoning close after it is genuinely unclosed
        // (still streaming). Match any reasoning close, not just the same name.
        const afterOpen = cleanContent.slice(lastOpen.index + lastOpen.fullLength);
        if (!new RegExp(CLOSE_TAG_SRC, 'i').test(afterOpen)) {
            hasUnclosedThink = true;
            reasoning += afterOpen;
            cleanContent = cleanContent.substring(0, lastOpen.index);
        }
    }

    // Streaming flicker guard: if cleanContent ends with a half-arrived
    // open tag (`<thi`, `<think`, `<reasoning_eng`, …), the rest of
    // the tag hasn't streamed yet. The completeRegex / openRegex above both
    // need the closing `>` to fire, so without this the partial tag renders
    // as literal text for one or more frames and pops away once `>` lands.
    // That's the most visible flicker source during generation.
    //
    // Match conservatively — only `<` followed by tag-name characters at the
    // very end of the buffer. Bare `<` (or `<3`, `<5`, `< `) is left alone
    // so chat content like math comparisons doesn't get clipped.
    const partialTagAtEnd = cleanContent.match(/<[a-zA-Z][a-zA-Z0-9_:]*$/);
    if (partialTagAtEnd) {
        cleanContent = cleanContent.slice(0, partialTagAtEnd.index);
    }
    // Same guard for a fully-named reasoning open tag whose attributes /
    // closing '>' are still arriving (`<thinking `, `<reasoning lang="e`).
    // The plain guard above stops at the first space, so this catches the
    // attribute case before the half-tag flashes into the bubble.
    const partialAttrTagAtEnd = cleanContent.match(
        new RegExp(`<(?:${REASONING_TAG_ALT})\\s[^>]*$`, 'i')
    );
    if (partialAttrTagAtEnd) {
        cleanContent = cleanContent.slice(0, partialAttrTagAtEnd.index);
    }

    // Clean up extra whitespace
    cleanContent = cleanContent.replace(/^\s+/, '').replace(/\s+$/, '');
    reasoning = reasoning.replace(/^\s+/, '').replace(/\s+$/, '');

    // Strip a leading ellipsis artifact ("...", ". . .", or "…") that some
    // reasoning models emit at the very START of the answer (right after their
    // thinking block) — it's never meaningful and renders as stray dots at the
    // top of the bubble. While still streaming, if the buffer is nothing but
    // dots/whitespace so far, hold it empty so the loading indicator stays
    // rather than flashing the bare dots for a frame.
    if (streaming && /^[\s.．…]*$/.test(cleanContent)) {
        cleanContent = '';
    } else {
        cleanContent = cleanContent.replace(/^\s*(?:…\s*|(?:[.．]\s*){2,})/, '').replace(/^\s+/, '');
    }
    // Also drop filler ellipsis lines that appear BETWEEN tool-call narration
    // segments in a multi-tool turn (the leading strip above only handles the
    // very start of the buffer).
    cleanContent = stripFillerEllipsisLines(cleanContent);

    // If content is empty but we have reasoning from COMPLETED blocks,
    // the model likely wrapped its entire response in reasoning tags.
    // Only apply this on the final parse — mid-stream this same condition
    // hits the moment </think> closes (before the first real content
    // character arrives), which would briefly render the entire thinking
    // buffer as the main bubble body and then flicker it back into the
    // dropdown one frame later.
    if (!streaming && !cleanContent && reasoning && hasCompletedThinkBlock && !hasUnclosedThink) {
        return { content: reasoning, reasoning: '' };
    }

    return { content: cleanContent, reasoning };
}

/**
 * Pull link references out of a native tool's structured result so the
 * UI can render them as clickable source cards (SearchSources).
 *
 * Recognizes the shapes the built-in tools return:
 *   web_search: { results: [{ title, url, snippet }, ...] }
 *   fetch_url:  { url, title, content }   (single page)
 *
 * Returns null when the tool doesn't expose URL-shaped data. Unknown
 * tools return null — no surprises.
 */
function extractSources(toolName, result) {
    if (!result || typeof result !== 'object') return null;
    // Consolidated `web` tool — branch on result.mode (search / read / batch / crawl).
    if (toolName === 'web') {
        const fromContent = (c) => (typeof c === 'string' ? c.slice(0, 220) : '');
        if (Array.isArray(result.results)) { // search OR batch-read
            return result.results
                .filter(r => r && typeof r.url === 'string' && /^https?:\/\//.test(r.url))
                .map(r => ({ url: r.url, title: r.title || '', snippet: r.snippet || fromContent(r.content) }));
        }
        if (Array.isArray(result.pages)) { // crawl
            return result.pages
                .filter(p => p && typeof p.url === 'string' && /^https?:\/\//.test(p.url))
                .map(p => ({ url: p.url, title: p.title || '', snippet: fromContent(p.content) }));
        }
        if (typeof result.url === 'string' && /^https?:\/\//.test(result.url)) { // single read/interact
            return [{ url: result.url, title: result.title || '', snippet: fromContent(result.content) }];
        }
        return null;
    }
    if (toolName === 'web_search' && Array.isArray(result.results)) {
        return result.results
            .filter(r => r && typeof r.url === 'string' && /^https?:\/\//.test(r.url))
            .map(r => ({ url: r.url, title: r.title || '', snippet: r.snippet || '' }));
    }
    if (toolName === 'fetch_url' && typeof result.url === 'string' && /^https?:\/\//.test(result.url)) {
        return [{
            url: result.url,
            title: result.title || '',
            snippet: typeof result.content === 'string' ? result.content.slice(0, 220) : '',
        }];
    }
    return null;
}

// Page screenshots for the source previews are rendered lazily by mshots
// (~4–10 s for a page it has not seen). Ask for them the moment a web call
// returns — the turn keeps working for a while after that, so by the time the
// answer lands and the sources show, the screenshots are ready. Pages the
// model READ come first; a search only warms its top results.
function warmSourcePreviews(toolName, result) {
    try {
        const list = extractSources(toolName, result);
        if (!list || !list.length) return;
        const isSearch = toolName === 'web_search' || (result && result.mode === 'search');
        const pick = isSearch
            ? list.filter(s => s.snippet && s.snippet.length > 200).concat(list).slice(0, 3)
            : list.slice(0, 4);
        for (const s of pick) warmPreview(s.url);
    } catch (_) { /* previews are best-effort */ }
}

// Who wrote a reply and who helped, for a turn with two models. Both stay
// undefined on a single-model chat.
const turnModels = (h) => ({
    answeredBy: h ? (h.lead || h.primary || undefined) : undefined,
    assistedBy: h && h.phase !== 'solo' ? (h.assistant || h.helper || undefined) : undefined,
});

// Convert streamingToolCalls entries (server-shaped) into the chip shape
// persisted on the assistant message. Shared by the normal commit path
// and the continuation merge so both surface the chips that were live
// during streaming.
function buildNativeChipEntries(streamingToolCalls) {
    const out = [];
    if (!Array.isArray(streamingToolCalls)) return out;
    for (const tc of streamingToolCalls) {
        // Reconnect entries carry the server-built chip verbatim.
        if (tc.chip && typeof tc.chip === 'object') { out.push({ ...tc.chip }); continue; }
        let argPreview = '';
        let parsedArgsForChip = null;
        if (tc.arguments) {
            try {
                parsedArgsForChip = JSON.parse(tc.arguments);
                const pairs = Object.entries(parsedArgsForChip)
                    .map(([k, v]) => { const s = argValueText(v); return `${k}: ${s.length > 60 ? s.slice(0, 60) + '…' : s}`; });
                argPreview = pairs.join(', ');
            } catch (_) {
                argPreview = (String(tc.arguments).length > 80 ? String(tc.arguments).slice(0, 80) + '…' : String(tc.arguments));
            }
        }
        const sources = extractSources(tc.name, tc.result) || (Array.isArray(tc.sources) && tc.sources.length ? tc.sources : null);
        const tcChartSpec = (tc.result && typeof tc.result === 'object' && tc.result.chartSpec) ? tc.result.chartSpec : null;
        const tcChartSummary = (tc.result && typeof tc.result === 'object' && typeof tc.result.summary === 'string') ? tc.result.summary : '';
        // find_image returns an imageSpec the UI renders inline as a thumbnail
        // grid — lifted onto the chip like chartSpec so the picture survives
        // on the persisted message without keeping the full tool_result.
        const tcImageSpec = (tc.result && typeof tc.result === 'object' && tc.result.imageSpec && Array.isArray(tc.result.imageSpec.images)) ? tc.result.imageSpec : null;
        // find_video returns a videoSpec rendered inline as click-to-play
        // players — lifted onto the chip like imageSpec/chartSpec.
        const tcVideoSpec = (tc.result && typeof tc.result === 'object' && tc.result.videoSpec && Array.isArray(tc.result.videoSpec.videos)) ? tc.result.videoSpec : null;
        const tcArtifacts = (
            tc.result && typeof tc.result === 'object' && Array.isArray(tc.result._artifacts)
                ? tc.result._artifacts
                    .filter(a => a && typeof a === 'object' && typeof a.url === 'string' && typeof a.name === 'string')
                    .map(a => ({ name: a.name, size: a.size, url: a.url, runId: a.runId }))
                : null
        );
        out.push({
            type: 'native_tool_call',
            label: tc.name || 'tool',
            purpose: tc.purpose || undefined,
            query: argPreview,
            args: parsedArgsForChip,
            durationMs: tc.durationMs,
            // Drives ToolCallBlock's live "running… 4.2s" clock.
            startedAt: tc.startedAt,
            status: tc.status === 'running' ? 'partial'
                : tc.status === 'success' ? 'success'
                : 'failed',
            error: tc.error,
            preview: tc.preview,
            sources: sources && sources.length ? sources : undefined,
            webRoute: tc.webRoute || (tc.result && typeof tc.result === 'object' && tc.result.network) || undefined,
            chartSpec: tcChartSpec || undefined,
            chartSummary: tcChartSummary || undefined,
            imageSpec: tcImageSpec || undefined,
            videoSpec: tcVideoSpec || undefined,
            artifacts: tcArtifacts && tcArtifacts.length ? tcArtifacts : undefined,
            sandboxed: tc.sandboxed,
            sandboxSource: tc.sandboxSource,
            sandboxNetwork: tc.sandboxNetwork,
            // Which model made the call — set only on a paired turn.
            model: tc.model || undefined,
            // Where in the assistant content this call was dispatched — the
            // narration/answer split (splitNarration) is keyed on it.
            contentOffset: Number.isFinite(tc.contentOffset) ? tc.contentOffset : undefined,
            // ask_assistant only: the background jobs this call dispatched,
            // each with the model that ran it, its tool calls and duration.
            assistantJobs: Array.isArray(tc.assistantJobs) && tc.assistantJobs.length ? tc.assistantJobs : undefined,
            teamBoard: Array.isArray(tc.teamBoard) && tc.teamBoard.length ? tc.teamBoard : undefined,
            teamGoals: Array.isArray(tc.teamGoals) && tc.teamGoals.length ? tc.teamGoals : undefined,
            // delegate: the worker agents' live progress (tool calls, draft
            // preview) and their compact final results, so the chip can show
            // what each agent did after the message commits.
            agents: Array.isArray(tc.agents) && tc.agents.length ? tc.agents : undefined,
            agentResults: agentResultsOf(tc.name, tc.result),
            // browser_agent: the live browser panel (steps + screenshots).
            liveApp: tc.liveApp || (tc.result && typeof tc.result === 'object' && tc.result.liveApp) || undefined,
            // send_to_argus: the job handed over, drawn as a live card in the reply.
            argusSpec: tc.argusSpec || (tc.result && typeof tc.result === 'object' && tc.result.argusSpec) || undefined,
            browserAgent: tc.browserAgent || (tc.result && typeof tc.result === 'object' && tc.result.browserAgent) || undefined,
        });
    }
    return out;
}

// Store patch for a `handoff` frame. Only the fields the frame actually
// carries: a phase change ('revising', 'lead', …) must not blank the
// assistant/lead/jobs recorded by earlier frames (the merge spreads
// undefined over them otherwise).
function handoffPatchFromFrame(parsed) {
    const patch = { phase: parsed.phase || 'lead' };
    const assistant = parsed.assistant || parsed.helper;
    const lead = parsed.lead || parsed.primary;
    if (assistant) patch.assistant = assistant;
    if (lead) patch.lead = lead;
    if (parsed.reason) patch.reason = parsed.reason;
    if (parsed.firstPassSeconds != null) patch.firstPassSeconds = parsed.firstPassSeconds;
    if (parsed.briefChars != null) patch.briefChars = parsed.briefChars;
    if (Array.isArray(parsed.jobs)) patch.jobs = parsed.jobs;
    return patch;
}

// One-line text for an argument value — objects/arrays as JSON, never
// "[object Object]".
function argValueText(v) {
    if (v == null) return String(v);
    if (typeof v === 'string') return v;
    if (typeof v === 'object') { try { return JSON.stringify(v); } catch (_) { return String(v); } }
    return String(v);
}

// Compact per-agent outcome lifted off a delegate result (kept small so the
// persisted message never carries the workers' full reports).
function agentResultsOf(name, result) {
    if (name !== 'delegate' || !result || typeof result !== 'object' || !Array.isArray(result.results)) return undefined;
    return result.results.slice(0, 8).map(r => ({
        name: r && r.name,
        status: r && r.status,
        model: r && r.model,
        calls: r && r.toolCalls,
        seconds: r && r.seconds,
        tools: Array.isArray(r && r.tools) ? r.tools.slice(0, 12) : [],
        answerChars: r && typeof r.answer === 'string' ? r.answer.length : undefined,
        review: r && r.review ? { verdict: r.review.verdict, edited: !!r.review.edited, issues: Array.isArray(r.review.issues) ? r.review.issues.length : 0 } : undefined,
    }));
}

// Turn a snake_case tool id into a friendly verb phrase for the status row.
// Two-model pairing as the server expects it (services/modelRoles.js).
// PRIMARY   = the everyday model. It answers most turns on its own.
// SECONDARY = held in reserve. It stays out until the ask is substantial,
//             then takes the lead and writes the answer itself while the
//             primary runs background legwork for it.
// Neither role implies anything about a model's size or speed — the user
// pairs whichever two models they like.
// An empty string means "not set here" — the server falls back to its own
// default (Models page), so those fields are omitted rather than sent blank.
function modelRolesFromSettings(settings) {
    // Only the profile travels: models are never pinned (the server routes
    // every request to the instance where it finishes soonest).
    if (!settings) return undefined;
    const mode = typeof settings.roleMode === 'string' ? settings.roleMode : '';
    return mode ? { mode } : undefined;
}

function humanizeToolName(name) {
    if (!name) return 'tool';
    return String(name).replace(/_/g, ' ');
}

// One-line argument summary for the live progress feed. Picks the first
// "interesting" string-typed arg by a known priority list, falls back to
// the first string field, and truncates so a giant base64 / file body
// doesn't blow up the row width.
function summarizeToolArgs(rawArgs) {
    if (rawArgs == null) return '';
    let args = rawArgs;
    if (typeof rawArgs === 'string') {
        const trimmed = rawArgs.trim();
        if (!trimmed) return '';
        try { args = JSON.parse(trimmed); }
        catch { return trimmed.length > 60 ? trimmed.slice(0, 60) + '…' : trimmed; }
    }
    if (!args || typeof args !== 'object') return '';
    const priority = ['query', 'q', 'url', 'urls', 'name', 'skill', 'domain', 'host',
        'path', 'file', 'filepath', 'filename', 'command', 'cmd', 'text', 'input',
        'pattern', 'regex', 'ip', 'hash'];
    const pickValue = (v) => {
        if (typeof v === 'string') return v;
        if (Array.isArray(v)) return v.filter(x => typeof x === 'string').join(', ');
        if (typeof v === 'number' || typeof v === 'boolean') return String(v);
        return '';
    };
    let key = null;
    let val = '';
    for (const p of priority) {
        if (p in args) {
            const candidate = pickValue(args[p]);
            if (candidate) { key = p; val = candidate; break; }
        }
    }
    if (!val) {
        for (const [k, v] of Object.entries(args)) {
            const candidate = pickValue(v);
            if (candidate) { key = k; val = candidate; break; }
        }
    }
    if (!val) return '';
    val = val.replace(/\s+/g, ' ').trim();
    if (val.length > 80) val = val.slice(0, 80) + '…';
    return key ? `${key}: ${val}` : val;
}

/**
 * Join a continuation onto the original content. When the original stopped
 * INSIDE a fenced code block (an odd number of ``` markers so far), continue
 * with NO blank-line separator so the code block stays intact — a '\n\n' here
 * would inject blank lines mid-code and, combined with a continuation that
 * re-opens its own fence, render the rest as plain text. Otherwise use a normal
 * paragraph break. (The server's continuation prompt is fence-aware too.)
 */
function joinContinuation(original, cont) {
    if (!original) return cont || '';
    const insideCode = ((original.match(/```/g) || []).length % 2) === 1;
    return insideCode ? original + (cont || '') : original + '\n\n' + (cont || '');
}

/**
 * LiveArtifacts — owns the Artifacts side panel AND the live-streaming artifact
 * extraction. It subscribes to `streamingContent` itself (per token) so ONLY
 * this small subtree re-renders as code streams — ChatContainer stays off the
 * per-frame path (the smooth-reveal pump is built to avoid re-rendering it).
 * While a fenced code block is still being written, its (unclosed) source is
 * extracted as a `streaming:true` artifact and the panel auto-opens once, so
 * the user watches the code build live with the Preview tab — without having to
 * open the panel manually. The streaming artifact's id matches the id the same
 * block gets once it commits to `messages`, so the panel transitions seamlessly.
 */
function LiveArtifacts({ messages, committed, open, setOpen, activeId, request, onSelect, listRef }) {
    const streamingContent = useChatStore(s => s.streamingContent);
    const isStreaming = useChatStore(s => s.isStreaming);
    // Code being written inside a streaming TOOL CALL (create_file etc.) —
    // the other way a deliverable gets written, and the more common one.
    const toolDrafts = useChatStore(s => s.streamingToolDrafts);
    const liveCalls = useChatStore(s => s.streamingToolCalls);
    const phone = usePhone();
    // `committed` = artifacts of the saved messages, computed by the parent only
    // when the messages change (not per token).
    // The in-progress streaming block is extracted on its OWN (cheap) per token,
    // with startIndex = messages.length so its id matches the committed id later.
    const artifacts = useMemo(() => {
        let list = committed;
        if (isStreaming && typeof streamingContent === 'string' && streamingContent.includes('```')) {
            const live = extractArtifacts(
                [{ role: 'assistant', content: streamingContent, timestamp: null }],
                messages.length
            );
            if (live.length) list = [...list, ...live];
        }
        if (isStreaming && toolDrafts) {
            const drafts = Object.values(toolDrafts)
                .filter(d => d && d.source)
                .sort((a, b) => (a.tcIndex || 0) - (b.tcIndex || 0));
            for (const d of drafts) {
                const base = (d.filePath || '').split('/').pop();
                list = [...list, {
                    // Same id extractArtifacts gives the committed tool-call source,
                    // so the panel transitions seamlessly once the call finishes.
                    id: `m${messages.length}_tc${d.tcIndex}_src`,
                    title: base || `${d.name} source`,
                    language: languageForTool(d.name, d.filePath, langFromName),
                    source: d.source,
                    messageIdx: messages.length,
                    createdAt: null,
                    kind: 'code',
                    streaming: !d.complete,
                }];
            }
        }
        if (isStreaming) {
            const files = fileArtifacts(liveCalls, messages.length);
            if (files.length) list = [...list.filter(a => !(a.messageIdx === messages.length && files.some(f => f.title === a.title))), ...files];
        }
        return list;
    }, [committed, isStreaming, streamingContent, toolDrafts, liveCalls, messages.length]);
    listRef.current = artifacts; // what a click in the chat can open
    // Auto-open the panel once when streaming code first appears, except on a
    // phone: there it would cover the reply that is being read. seenRef stays
    // true for the rest of the stream so a user who closes it isn't fought; it
    // resets after the streaming block is gone (committed), ready for next time.
    const seenRef = useRef(false);
    useEffect(() => {
        const hasStreamingCode = artifacts.some(a => a.streaming);
        if (hasStreamingCode) {
            if (!seenRef.current) { seenRef.current = true; if (!phone) setOpen(true); }
        } else {
            seenRef.current = false;
        }
    }, [artifacts, setOpen, phone]);
    return (
        <ArtifactsPanel
            open={open && artifacts.length > 0}
            artifacts={artifacts}
            activeId={activeId}
            request={request}
            onSelect={onSelect}
            onClose={() => setOpen(false)}
        />
    );
}

/**
 * ChatContainer - Main chat interface container with Tailwind styling
 */
export default function ChatContainer({
    models,
    systemPrompts: initialSystemPrompts,
    showSnackbar,
    user,
    onLogout,
}) {
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [isLoading, setIsLoading] = useState(false);
    const [runningInstances, setRunningInstances] = useState([]);
    const instancesKeyRef = useRef('[]');
    const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
    const [chatsState, setChatsState] = useState('loading'); // loading | ready | failed
    const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
    const [artifactsOpen, setArtifactsOpen] = useState(false);
    // One panel at a time beside the chat: files or a live app.
    const liveAppOpen = useOpenLiveApp();
    useEffect(() => { if (liveAppOpen) setArtifactsOpen(false); }, [liveAppOpen]);
    useEffect(() => { if (artifactsOpen) closeLiveApp(); }, [artifactsOpen]);
    const [activeArtifactId, setActiveArtifactId] = useState(null);
    const [artifactsRequest, setArtifactsRequest] = useState(null); // { tab, n }: see useArtifact
    const allArtifactsRef = useRef([]);
    const [queuedMessages, setQueuedMessages] = useState([]); // typed while a reply runs, see handleQueueMessage
    const queuedRef = useRef(queuedMessages);
    queuedRef.current = queuedMessages;
    const stopStoredRef = useRef(null); // after Stop: resolves to whether the server stored the reply
    const continuingRef = useRef(false); // "Continue" writes into an existing bubble and takes no messages
    const queueDispatchRef = useRef(false); // guards against double-dispatch while a queued send is in flight
    const abortControllerRef = useRef(null);
    const switchingConversationRef = useRef(false); // Track if abort was due to conversation switch
    const streamingConversationRef = useRef(null); // Track which conversation is being streamed to
    const throttleTimerRef = useRef(null); // rAF id for the smooth-reveal pump
    const pendingContentRef = useRef(''); // Full target content (parsed); pump reveals it gradually
    const pendingReasoningRef = useRef(''); // Full target reasoning; mirrored to the dropdown each frame
    const displayedContentLenRef = useRef(0); // chars of pendingContentRef currently revealed by the pump
    const lastReasoningLenRef = useRef(0); // last reasoning length pushed to the store (skip redundant sets)
    const streamActiveRef = useRef(false); // true while a stream is in flight (keeps the pump ticking)
    const backgroundPollRef = useRef(null); // Track background streaming poll interval for cleanup
    const handleContinueRef = useRef(null); // Stable reference for continue handler (avoids React.memo invalidation)

    // Chat store
    //
    // Only subscribe to the fields actually read by this component's
    // render. Streaming buffers (streamingContent / streamingReasoning /
    // streamingToolCalls) and the setter functions used inside event
    // handlers are read lazily via useChatStore.getState() at the call
    // sites or imported as standalone selectors below — subscribing to
    // them here would re-render ChatContainer on every rAF tick during
    // streaming, which cascades to ChatHeader / ChatInput / ChatSidebar
    // and breaks ChatMessages's React.memo via a fresh `header` element
    // each render. useShallow ensures the destructured object is treated
    // as unchanged when its fields haven't moved.
    const {
        conversations,
        activeConversationId,
        messages,
        isStreaming,
        attachments,
        settings,
        setConversations,
        setActiveConversation,
        addConversation,
        updateConversation,
        deleteConversation,
        setMessages,
        addMessage,
        setStreaming,
        setStreamingContent,
        setStreamingReasoning,
        appendStreamingContent,
        appendStreamingReasoning,
        startStreamingToolCall,
        patchStreamingToolCall,
        finishStreamingToolCall,
        setStreamingToolCalls,
        upsertStreamingToolDraft,
        clearStreamingToolDrafts,
        clearStreaming,
        splitStreamingMessage,
        commitStreamingMessage,
        setStreamingStatus,
        setStreamingHandoff,
        patchStreamingHandoff,
        markStreamingRevised,
        addAttachment,
        removeAttachment,
        clearAttachments,
        updateSettings,
        theme,
        setTheme,
        systemPrompts: storeSystemPrompts,
        setSystemPrompts,
    } = useChatStore(useShallow(state => ({
        conversations: state.conversations,
        activeConversationId: state.activeConversationId,
        messages: state.messages,
        isStreaming: state.isStreaming,
        attachments: state.attachments,
        settings: state.settings,
        setConversations: state.setConversations,
        setActiveConversation: state.setActiveConversation,
        addConversation: state.addConversation,
        updateConversation: state.updateConversation,
        deleteConversation: state.deleteConversation,
        setMessages: state.setMessages,
        addMessage: state.addMessage,
        setStreaming: state.setStreaming,
        setStreamingContent: state.setStreamingContent,
        setStreamingReasoning: state.setStreamingReasoning,
        appendStreamingContent: state.appendStreamingContent,
        appendStreamingReasoning: state.appendStreamingReasoning,
        startStreamingToolCall: state.startStreamingToolCall,
        patchStreamingToolCall: state.patchStreamingToolCall,
        finishStreamingToolCall: state.finishStreamingToolCall,
        setStreamingToolCalls: state.setStreamingToolCalls,
        upsertStreamingToolDraft: state.upsertStreamingToolDraft,
        clearStreamingToolDrafts: state.clearStreamingToolDrafts,
        clearStreaming: state.clearStreaming,
        splitStreamingMessage: state.splitStreamingMessage,
        commitStreamingMessage: state.commitStreamingMessage,
        setStreamingStatus: state.setStreamingStatus,
        setStreamingHandoff: state.setStreamingHandoff,
        patchStreamingHandoff: state.patchStreamingHandoff,
        markStreamingRevised: state.markStreamingRevised,
        addAttachment: state.addAttachment,
        removeAttachment: state.removeAttachment,
        clearAttachments: state.clearAttachments,
        updateSettings: state.updateSettings,
        theme: state.theme,
        setTheme: state.setTheme,
        systemPrompts: state.systemPrompts,
        setSystemPrompts: state.setSystemPrompts,
    })));

    // Smooth-reveal pump for streamed output.
    //
    // MTP / speculative decoding delivers tokens in bursts — typically 3-4
    // tokens land within the same millisecond, then an 80-120ms pause while
    // the next draft batch is verified. Even though we already re-render at
    // the frame rate, setting the full buffer each frame makes the text
    // lurch forward in visible chunks (the "jittery" generation the user
    // reported). This rAF loop decouples the on-screen text from arrival:
    // each frame it reveals a fraction (~20%, min 2 chars) of the not-yet-
    // shown backlog, so text flows out at a steady, readable cadence while
    // staying within ~0.1s of the latest token. The reasoning dropdown is
    // collapsed by default so it isn't char-smoothed — just mirrored each
    // frame (skipping redundant store writes). The loop ticks for the whole
    // stream (streamActiveRef) and, once the stream ends, keeps going only
    // until the remaining content backlog is drained; the stream-end flush
    // and commitStreamingMessage then show the full text immediately.
    const SMOOTH_REVEAL_FRACTION = 0.2;
    const SMOOTH_REVEAL_MIN = 2;
    // Hard ceiling on how far the on-screen text may trail the parsed buffer.
    // The smoothing only needs to absorb MTP's 3-6 token bursts (~30 chars);
    // a backlog much larger than that means the pump stalled rather than fell
    // a little behind — almost always a backgrounded tab (rAF throttled to ~0)
    // or the gap between a tool result and the model resuming. On the next live
    // frame we jump to within this window instead of easing in at 20%/frame, so
    // refocusing the tab catches up instantly rather than crawling for seconds,
    // and the steady-state lag stays near the documented ~0.1s of the latest
    // token. Normal streaming keeps backlog well under this, so the snap only
    // fires after a genuine stall — the burst-smoothing is otherwise unchanged.
    const SMOOTH_REVEAL_MAX_LAG = 220;
    // The next text starts at its first letter.
    const resetReveal = () => {
        pendingContentRef.current = '';
        pendingReasoningRef.current = '';
        displayedContentLenRef.current = 0;
        lastReasoningLenRef.current = 0;
    };
    const ensureSmoothPump = (conversationId) => {
        if (throttleTimerRef.current != null) return; // already ticking
        const step = () => {
            const activeId = useChatStore.getState().activeConversationId;
            if (activeId !== conversationId) { throttleTimerRef.current = null; return; }
            const target = pendingContentRef.current || '';
            let shown = displayedContentLenRef.current;
            if (shown > target.length) shown = target.length; // buffer was swapped/shrank
            const backlog = target.length - shown;
            if (backlog > 0) {
                let reveal = Math.max(SMOOTH_REVEAL_MIN, Math.ceil(backlog * SMOOTH_REVEAL_FRACTION));
                // Stall recovery: if we fell way behind, snap to within the
                // max-lag window this frame (the remaining tail still smooths).
                if (backlog > SMOOTH_REVEAL_MAX_LAG) reveal = backlog - SMOOTH_REVEAL_MAX_LAG;
                shown = Math.min(target.length, shown + reveal);
                displayedContentLenRef.current = shown;
                setStreamingContent(target.slice(0, shown));
            }
            const reasoning = pendingReasoningRef.current;
            if (reasoning && reasoning.length !== lastReasoningLenRef.current) {
                lastReasoningLenRef.current = reasoning.length;
                setStreamingReasoning(reasoning);
            }
            const moreContent = displayedContentLenRef.current < (pendingContentRef.current || '').length;
            if (streamActiveRef.current || moreContent) {
                throttleTimerRef.current = requestAnimationFrame(step);
            } else {
                throttleTimerRef.current = null;
            }
        };
        throttleTimerRef.current = requestAnimationFrame(step);
    };

    // System prompts come entirely from the server (user-managed in
    // Settings). The built-in "Research partner / Line editor / Code
    // reviewer" presets were removed per user request — they cluttered
    // both the Settings management list and the composer persona chip
    // with entries that couldn't be edited or deleted.
    const userSystemPrompts = storeSystemPrompts?.length > 0 ? storeSystemPrompts : initialSystemPrompts;
    const systemPrompts = Array.isArray(userSystemPrompts) ? userSystemPrompts : [];

    // Slide-down animation when transitioning from empty to messages
    const chatIsEmpty = messages.length === 0 && !isStreaming;
    const slideDown = useSlideTransition(chatIsEmpty);

    // Load conversations on mount
    useEffect(() => {
        loadConversations();
    }, []);

    // Fetch running instances from both backends
    useEffect(() => {
        const fetchRunningInstances = async () => {
            try {
                const [llamacppRes, sglangRes, enginesRes] = await Promise.allSettled([
                    fetch('/api/llamacpp/instances', { credentials: 'include' }),
                    fetch('/api/sglang/instances', { credentials: 'include' }),
                    fetch('/api/engines/instances', { credentials: 'include' }),
                ]);
                // Offline for a moment (a phone waking up): keep the last list.
                if (llamacppRes.status === 'rejected' && sglangRes.status === 'rejected') return;

                const instances = [];

                // Parse llama.cpp instances
                if (llamacppRes.status === 'fulfilled' && llamacppRes.value.ok) {
                    const llamacppData = await llamacppRes.value.json();
                    const llamacppInstances = Array.isArray(llamacppData) ? llamacppData : (llamacppData.instances || []);
                    llamacppInstances.forEach(inst => {
                        instances.push({
                            name: inst.name || inst.model,
                            status: inst.status || 'running',  // Use actual backend status
                            backend: 'llamacpp',
                            port: inst.port,
                            // Include context size from config for accurate context tracking
                            contextSize: inst.config?.contextSize || inst.contextSize,
                            // Reasoning-effort capability hints (newer servers only)
                            effortSupport: inst.effortSupport,
                            thinkingLoadedOff: inst.thinkingLoadedOff,
                            effortLevels: inst.effortLevels,
                        });
                    });
                }

                // Parse sglang instances
                if (sglangRes.status === 'fulfilled' && sglangRes.value.ok) {
                    const sglangData = await sglangRes.value.json();
                    const sglangInstances = Array.isArray(sglangData) ? sglangData : (sglangData.instances || []);
                    sglangInstances.forEach(inst => {
                        instances.push({
                            name: inst.name || inst.model,
                            status: inst.status || 'running',  // Use actual backend status
                            backend: 'sglang',
                            port: inst.port,
                            // Include context size from config for accurate context tracking
                            contextSize: inst.config?.contextSize || inst.contextSize,
                            effortSupport: inst.effortSupport,
                            thinkingLoadedOff: inst.thinkingLoadedOff,
                            effortLevels: inst.effortLevels,
                        });
                    });
                }

                // Strata and vLLM. Without them a Strata model read as "no longer
                // running" and the send was refused as soon as any other
                // engine had a model loaded. Copies ("X-2") are one model here.
                if (enginesRes.status === 'fulfilled' && enginesRes.value.ok) {
                    const managed = await enginesRes.value.json();
                    const list = Array.isArray(managed) ? managed : [];
                    const names = new Set(list.map(i => i.name));
                    list.filter(i => {
                        const base = String(i.name || '').replace(/-\d+$/, '');
                        return base === i.name || !names.has(base);
                    }).forEach(inst => {
                        instances.push({
                            name: inst.name,
                            status: inst.status || 'running',
                            backend: inst.backend,
                            port: inst.port,
                            contextSize: inst.config?.contextSize || inst.contextSize,
                            effortSupport: inst.effortSupport,
                            thinkingLoadedOff: inst.thinkingLoadedOff,
                            effortLevels: inst.effortLevels,
                        });
                    });
                }

                // Image-generation models (the message is the prompt).
                try {
                    const imgRes = await fetch('/api/image/status', { credentials: 'include' });
                    if (imgRes.ok) {
                        const img = await imgRes.json();
                        (Array.isArray(img.instances) ? img.instances : []).filter(i => i.status === 'running').forEach((i) => {
                            instances.push({ name: i.name, status: 'running', backend: 'image', kind: 'image', contextSize: 0 });
                        });
                    }
                } catch (_) { /* no image engine on this server */ }

                // Same list = same state object: a new one re-rendered the whole
                // chat every ten seconds.
                const key = JSON.stringify(instances);
                if (key !== instancesKeyRef.current) { instancesKeyRef.current = key; setRunningInstances(instances); }
            } catch (error) {
                console.error('Failed to fetch running instances:', error);
            }
        };

        fetchRunningInstances();
        // Poll for running instances every 10 seconds, only while the tab is
        // visible; coming back to it refreshes at once.
        const tick = () => { if (!document.hidden) fetchRunningInstances(); };
        const interval = setInterval(tick, 10000);
        document.addEventListener('visibilitychange', tick);
        return () => { clearInterval(interval); document.removeEventListener('visibilitychange', tick); };
    }, []);

    // Load conversation messages when active changes
    useEffect(() => {
        // Clean up background polling from previous conversation
        clearBackgroundPoll();
        // Only abort the stream if we're switching AWAY from the streaming
        // conversation. Don't abort if switching TO it (e.g. new conversation
        // just created — activeConversationId changes to match the stream).
        const streamConvId = streamingConversationRef.current;
        if (abortControllerRef.current && streamConvId && streamConvId !== activeConversationId) {
            switchingConversationRef.current = true;
            abortControllerRef.current.abort();
            // Clear streaming UI so it doesn't bleed into the new conversation.
            clearStreaming();
            setIsLoading(false);
        }
        if (activeConversationId) {
            loadConversationMessages(activeConversationId);
        } else {
            // No active conversation (new chat) - clear messages
            setMessages([]);
        }
    }, [activeConversationId]);

    const loadConversations = async () => {
        setChatsState('loading');
        try {
            const response = await fetch('/api/conversations', { credentials: 'include' });
            setChatsState(response.ok ? 'ready' : 'failed');
            if (response.ok) {
                const data = await response.json();
                setConversations(data);
                // If we have a restored activeConversationId (from localStorage
                // on page refresh) that no longer exists server-side, clear it
                // so the UI doesn't try to load a ghost conversation. This also
                // prevents the Memories tab from firing a GET that would 404.
                const currentActive = useChatStore.getState().activeConversationId;
                if (currentActive && Array.isArray(data) && !data.some(c => c.id === currentActive)) {
                    setActiveConversation(null);
                }
            }
        } catch (error) {
            console.error('Failed to load conversations:', error);
            setChatsState('failed');
        }
    };

    // The chat the messages in the store belong to, or are being fetched for.
    // Switching keeps the old messages on screen until the new ones arrive, so
    // the active id alone does not say whose messages they are.
    const historyRef = useRef({ id: null, ready: null });
    const loadConversationMessages = (conversationId) => {
        const ready = (async () => {
            try {
                const response = await fetch(`/api/conversations/${conversationId}`, { credentials: 'include' });
                if (!response.ok) return false;
                const data = await response.json();
                // Guard against race condition: only update messages if we're still
                // viewing the same conversation (user may have switched while loading)
                const currentActiveId = useChatStore.getState().activeConversationId;
                if (currentActiveId === conversationId) {
                    // A new chat is opened and its first message sent at the
                    // same moment: this copy can be from before that message
                    // was saved. It must not wipe what is being answered.
                    const stored = data.messages || [];
                    const sending = streamingConversationRef.current === conversationId;
                    if (!sending || stored.length >= useChatStore.getState().messages.length) setMessages(stored);
                    // Check if there's active streaming for this conversation
                    checkActiveStreaming(conversationId);
                }
                return true;
            } catch (error) {
                console.error('Failed to load messages:', error);
                return false;
            }
        })();
        historyRef.current = { id: conversationId, ready };
        return ready;
    };
    // True once this chat's own messages are in the store. A failed load gets
    // one more try.
    const historyReady = async (conversationId) => {
        const h = historyRef.current;
        const ok = (h.id === conversationId && await h.ready) || await loadConversationMessages(conversationId);
        return ok && useChatStore.getState().activeConversationId === conversationId;
    };

    // Clean up any active background polling timeout
    const pollLimitRef = useRef(null);
    const clearBackgroundPoll = () => {
        if (backgroundPollRef.current) {
            clearTimeout(backgroundPollRef.current);
            backgroundPollRef.current = null;
        }
        if (pollLimitRef.current) { clearTimeout(pollLimitRef.current); pollLimitRef.current = null; }
    };

    // Check for active background streaming on a conversation
    // Rebuild the live tool-call list from a background job's status payload:
    // completed chips (server-built, passed through verbatim) + calls still
    // running (server-shaped, so the running clock renders). Only writes to
    // the store when something actually changed — the poll runs at ~10 Hz.
    const applyJobToolCalls = (data) => {
        const next = [];
        (Array.isArray(data.toolCalls) ? data.toolCalls : []).forEach((chip, i) => {
            if (!chip || typeof chip !== 'object') return;
            next.push({
                // The persisted chip keeps the dispatch id on a paired turn, so
                // assistant_progress patches (matched by chipId) still land.
                tool_call_id: chip.toolCallId || `bg-chip-${i}`,
                name: chip.label || 'tool',
                arguments: '',
                status: chip.status === 'failed' ? 'failed' : 'success',
                startedAt: chip.startedAt,
                durationMs: chip.durationMs,
                chip,
            });
        });
        (Array.isArray(data.runningToolCalls) ? data.runningToolCalls : []).forEach((rc) => {
            if (!rc || typeof rc !== 'object') return;
            next.push({
                tool_call_id: rc.tool_call_id || `bg-run-${next.length}`,
                name: rc.name || 'tool',
                arguments: rc.arguments || '',
                purpose: rc.purpose || undefined,
                contentOffset: Number.isFinite(rc.contentOffset) ? rc.contentOffset : undefined,
                status: 'running',
                startedAt: rc.startedAt || Date.now(),
                sandboxed: rc.sandboxed,
                sandboxSource: rc.source,
                browserAgent: rc.browserAgent || undefined,
            });
        });
        const sig = (l) => l.map(t => `${t.tool_call_id}:${t.status}`).join('|');
        const cur = useChatStore.getState().streamingToolCalls || [];
        if (sig(next) !== sig(cur)) setStreamingToolCalls(next);
        // Two-model frames the live stream would have delivered: replay the
        // hand-off phases in order, then the latest job list, so the "Two
        // models working" rows and each ask_assistant chip's jobs come back
        // after a refresh instead of vanishing with the SSE connection.
        if (Array.isArray(data.handoffFrames) && data.handoffFrames.length) {
            for (const f of data.handoffFrames) { if (f && f.type === 'handoff') patchStreamingHandoff(handoffPatchFromFrame(f)); }
        }
        if (data.assistantProgress && typeof data.assistantProgress === 'object') applyAssistantProgress(data.assistantProgress);
    };

    // Feed a background job's polled text to the bubble. When no foreground
    // stream owns the reveal refs, it goes through the same smooth-reveal pump
    // the live stream uses (the raw 10 Hz poll otherwise lands as visible
    // 100 ms lumps — the "skippy" reconnect). `initial` shows what the server
    // already has at once and smooths only what arrives after that.
    const toolSigRef = useRef('');
    const applyJobContent = (conversationId, data, initial) => {
        const content = data.content || '';
        const reasoning = data.reasoning || '';
        if (abortControllerRef.current) {          // a foreground stream owns the refs
            setStreamingContent(content);
            setStreamingReasoning(reasoning);
            return;
        }
        if (initial) {
            pendingContentRef.current = content;
            displayedContentLenRef.current = content.length;
            setStreamingContent(content);
            pendingReasoningRef.current = reasoning;
            lastReasoningLenRef.current = reasoning.length;
            setStreamingReasoning(reasoning);
            streamActiveRef.current = true;
            ensureSmoothPump(conversationId);
            return;
        }
        const prevPending = pendingContentRef.current || '';
        if (content.length < prevPending.length || (prevPending && !content.startsWith(prevPending))) {
            // Buffer replaced (the server rewound / revised the draft — a held
            // revision can be LONGER than the draft, so a length test alone
            // missed it). Swap it in place — resetting the cursor re-typed
            // the whole reply — and flash like the live held rewind does.
            pendingContentRef.current = content;
            displayedContentLenRef.current = content.length;
            setStreamingContent(content);
            markStreamingRevised();
        }
        pendingContentRef.current = content;
        pendingReasoningRef.current = reasoning;
        ensureSmoothPump(conversationId);
    };
    const stopJobContent = () => {
        if (abortControllerRef.current) return;
        streamActiveRef.current = false;
        // Drop the polled buffers: the next send starts its pump before the
        // first token arrives, and a stale buffer here re-revealed the
        // PREVIOUS answer's text in the new bubble (seen after a mid-turn
        // refresh followed by a new message).
        resetReveal();
    };

    // Messages of this chat stored by the server while this page only follows
    // the reply. What it has read no longer waits.
    const reloadStored = async (conversationId) => {
        try {
            const r = await fetch(`/api/conversations/${conversationId}`, { credentials: 'include' });
            const list = r.ok ? (await r.json()).messages || [] : [];
            const state = useChatStore.getState();
            if (state.activeConversationId !== conversationId || list.length < state.messages.length) return false;
            setMessages(list);
            dropQueued(list.map(m => m.id));
            return true;
        } catch {
            return false;
        }
    };

    // What the server still holds for this chat after a reload of the page:
    // messages waiting to be read, or ones that came too late for the reply.
    const showWaiting = (conversationId, items, status) => {
        if (!Array.isArray(items) || !items.length) return;
        const known = new Set([...queuedRef.current.map(q => q.id), ...useChatStore.getState().messages.map(m => m.id)]);
        const fresh = items.filter(i => i && i.message && !known.has(i.id)).map(i => ({
            id: i.id, conversationId, content: i.message.content, attachments: i.message.attachments, message: { ...i.message, steer: undefined },
            status, handedOver: true, restored: true, note: status === 'steering' ? steerNote(i) : undefined,
        }));
        if (fresh.length) setQueuedMessages(prev => [...prev, ...fresh.filter(f => !prev.some(q => q.id === f.id))]);
    };

    // `assistant_progress` carries EVERY job of the turn; each job names the
    // ask_assistant chip that dispatched it (`chipId`). Patch each chip with
    // ITS jobs only — patching the whole list onto whichever chip was current
    // is what showed the first batch (or duplicates) and nothing else. Jobs
    // without a chipId (older server) fall back to the frame's toolCallId.
    // The live rows still get the full list.
    const applyAssistantProgress = (parsed) => {
        const jobs = Array.isArray(parsed.jobs) ? parsed.jobs : [];
        const byChip = new Map();
        for (const j of jobs) {
            if (!j) continue;
            const id = j.chipId || parsed.toolCallId || parsed.tool_call_id || null;
            if (!id) continue;
            if (!byChip.has(id)) byChip.set(id, []);
            byChip.get(id).push(j);
        }
        for (const [id, list] of byChip) patchStreamingToolCall(id, { assistantJobs: list });
        // The team board (who found what) rides on the turn's first dispatch
        // chip so it survives the commit, and on the live hand-off rows.
        const board = Array.isArray(parsed.board) ? parsed.board : null;
        const goals = Array.isArray(parsed.goals) ? parsed.goals : null;
        if (board || goals) {
            const boardChip = parsed.toolCallId || parsed.tool_call_id || (byChip.size ? [...byChip.keys()][0] : null);
            if (boardChip) patchStreamingToolCall(boardChip, { ...(board ? { teamBoard: board } : {}), ...(goals ? { teamGoals: goals } : {}) });
        }
        patchStreamingHandoff({
            jobs,
            ...(board ? { teamBoard: board } : {}),
            ...(goals ? { teamGoals: goals } : {}),
            ...(parsed.model ? { assistant: parsed.model } : {}),
            ...(parsed.from ? { lead: parsed.from } : {}),
        });
    };

    // lost: the live connection to a reply of this page broke off.
    const checkActiveStreaming = async (conversationId, { lost = false, tries = 0 } = {}) => {
        // GUARD: never start a background poll while the FOREGROUND stream for
        // this same conversation is still live. This fires on a fresh send —
        // setActiveConversation(newId) triggers the load effect, which calls
        // loadConversationMessages → checkActiveStreaming while the foreground
        // fetch is mid-flight. Without this guard the poll races the live
        // stream: when it later sees streaming:false it commits its OWN
        // toolCall-less assistant bubble and clearStreaming()s — which both
        // (a) duplicates the response and (b) wipes the foreground's
        // streamingToolCalls so the real committed message loses its tool
        // chips + artifact download cards. The foreground stream owns the
        // response end-to-end; the background poll is only for reconnect
        // (refresh / switch-away), where abortControllerRef is already null.
        if (streamingConversationRef.current === conversationId && abortControllerRef.current) {
            return;
        }
        try {
            const response = await fetch(`/api/conversations/${conversationId}/streaming`, { credentials: 'include' });
            if (response.ok) {
                const data = await response.json();
                if (data.streaming) {
                    // The fetch is async — the user may have switched to a
                    // different conversation between the request and response.
                    // Setting streaming state here would leak this conversation's
                    // in-progress response into the bubble the user is now
                    // viewing. Bail out if the active conversation no longer
                    // matches.
                    const currentActiveId = useChatStore.getState().activeConversationId;
                    if (currentActiveId !== conversationId) {
                        return;
                    }
                    // There's active streaming - show the content and start polling
                    setStreaming(true);
                    let part = data.part || 0;
                    if (part) await reloadStored(conversationId);
                    if (useChatStore.getState().activeConversationId !== conversationId) return;
                    showWaiting(conversationId, data.steering, 'steering');
                    applyJobContent(conversationId, data, true);
                    if (data.toolCalls) applyJobToolCalls(data);
                    toolSigRef.current = data.toolSig || '';
                    setIsLoading(false);
                    // Map the server's phase to a user-facing status. The
                    // server registers the job up front, so phase can be any
                    // of: preparing, waiting, generating, chunking, mapping,
                    // synthesizing. Without this the bubble sat empty during
                    // heavy prep work (tokenizing, chunking 24k+ tokens) with
                    // no "in progress" signal.
                    const modelLabel = data.model || 'model';
                    const phaseToStatus = (phase, hasContent) => {
                        switch (phase) {
                            case 'preparing':
                                return { kind: 'processing', text: 'Preparing request...' };
                            case 'chunking':
                                return { kind: 'chunking', text: 'Preparing content for parallel processing...' };
                            case 'mapping': {
                                const p = data.progress || {};
                                const done = (p.completedChunks || 0) + (p.failedChunks || 0);
                                const total = p.totalChunks || 0;
                                const label = total
                                    ? `Analyzing chunks (${done}/${total})`
                                    : 'Analyzing chunks in parallel';
                                return { kind: 'processing', text: label };
                            }
                            case 'synthesizing':
                                return { kind: 'synthesizing', text: 'Synthesizing chunks into final response...' };
                            case 'revising':
                                return { kind: 'generating', text: `${modelLabel} is revising the answer with background results` };
                            case 'checking':
                                return { kind: 'generating', text: `${modelLabel}'s answer is being checked` };
                            case 'generating':
                                return {
                                    kind: 'generating',
                                    text: hasContent ? 'Resuming response...' : 'Generating response',
                                };
                            case 'waiting':
                            default:
                                return {
                                    kind: 'generating',
                                    text: hasContent ? 'Resuming response...' : `Waiting for ${modelLabel} to respond`,
                                };
                        }
                    };
                    const { kind, text } = phaseToStatus(data.phase, !!data.content);
                    // Capture start time for response stats
                    const streamStartTime = data.startTime || Date.now();

                    // Clear any previous poll before starting a new one
                    clearBackgroundPoll();

                    // Poll with chained setTimeout (not setInterval) to prevent
                    // overlapping requests. 100ms gives ~10fps content updates —
                    // much smoother than the 2fps of 500ms polling.
                    let pollFailures = 0;
                    const schedulePoll = (delay = 100) => {
                        backgroundPollRef.current = setTimeout(async () => {
                            const currentActiveId = useChatStore.getState().activeConversationId;
                            if (currentActiveId !== conversationId) {
                                clearBackgroundPoll();
                                return;
                            }
                            try {
                                const pollResponse = await fetch(`/api/conversations/${conversationId}/streaming?toolSig=${encodeURIComponent(toolSigRef.current || '')}`, { credentials: 'include' });
                                if (pollResponse.ok) {
                                    const pollData = await pollResponse.json();
                                    pollFailures = 0;
                                    if (pollData.streaming) {
                                        // The reply was split: the part before is stored,
                                        // the bubble starts over with the new one.
                                        const next = (pollData.part || 0) !== part;
                                        if (next) { part = pollData.part || 0; await reloadStored(conversationId); }
                                        if (useChatStore.getState().activeConversationId !== conversationId) { clearBackgroundPoll(); return; }
                                        applyJobContent(conversationId, pollData, next);
                                        if (pollData.toolCalls) { applyJobToolCalls(pollData); toolSigRef.current = pollData.toolSig || ''; }
                                        // Keep the status indicator in sync as
                                        // the server transitions through phases
                                        // (preparing → chunking → mapping →
                                        // synthesizing → generating). Once
                                        // tokens appear, the content displaces
                                        // the indicator anyway, but this keeps
                                        // the pre-token phases meaningful.
                                        const poll = pollData;
                                        const hasContent = !!poll.content;
                                        let pkind = 'generating';
                                        let ptext = hasContent ? 'Resuming response...' : `Waiting for ${poll.model || 'model'} to respond`;
                                        if (poll.phase === 'preparing') {
                                            pkind = 'processing';
                                            ptext = 'Preparing request...';
                                        } else if (poll.phase === 'chunking') {
                                            pkind = 'chunking';
                                            ptext = 'Preparing content for parallel processing...';
                                        } else if (poll.phase === 'mapping') {
                                            const pr = poll.progress || {};
                                            const done = (pr.completedChunks || 0) + (pr.failedChunks || 0);
                                            const total = pr.totalChunks || 0;
                                            pkind = 'processing';
                                            ptext = total ? `Analyzing chunks (${done}/${total})` : 'Analyzing chunks in parallel';
                                        } else if (poll.phase === 'synthesizing') {
                                            pkind = 'synthesizing';
                                            ptext = 'Synthesizing chunks into final response...';
                                        } else if (poll.phase === 'revising') {
                                            ptext = `${poll.model || 'model'} is revising the answer with background results`;
                                        } else if (poll.phase === 'checking') {
                                            ptext = `${poll.model || 'model'}'s answer is being checked`;
                                        }
                                        // Schedule next poll AFTER this one completes
                                        schedulePoll();
                                    } else {
                                        // Streaming finished — fetch saved response from server.
                                        // Race: the server flips streaming→false *before*
                                        // saveConversationMessages completes, so a poll that
                                        // lands in that window gets the pre-save message list
                                        // (no new assistant turn). The old "any assistant
                                        // anywhere" check passed on stale conversations that
                                        // already had an assistant from a prior turn — the
                                        // freshly-streamed long response then got wiped when
                                        // setMessages(stale list) ran. Only trust the server
                                        // if its LAST message is a non-error assistant AND
                                        // the total count is ≥ the local count (i.e. it
                                        // actually contains our new turn).
                                        clearBackgroundPoll();
                                        // The pump may still be draining a few chars — show the full server text now.
                                        if (!abortControllerRef.current && pendingContentRef.current) setStreamingContent(pendingContentRef.current);
                                        stopJobContent();
                                        showWaiting(conversationId, pollData.undelivered, 'queued');
                                        let loaded = false;
                                        const localMessages = useChatStore.getState().messages || [];
                                        const storeContent = useChatStore.getState().streamingContent || '';
                                        const storeReasoning = useChatStore.getState().streamingReasoning || '';
                                        const hasLocalStreamContent = !!(storeContent && storeContent.trim());
                                        try {
                                            const msgResponse = await fetch(
                                                `/api/conversations/${conversationId}`,
                                                { credentials: 'include' }
                                            );
                                            if (msgResponse.ok) {
                                                const msgData = await msgResponse.json();
                                                const serverMsgs = msgData.messages || [];
                                                const last = serverMsgs[serverMsgs.length - 1];
                                                const serverHasNewAssistant =
                                                    last && last.role === 'assistant' && !last.isError &&
                                                    serverMsgs.length >= localMessages.length;
                                                if (serverHasNewAssistant) {
                                                    // The committed bubble mounts fresh — keep its
                                                    // Working notes open if the user opened them live.
                                                    if (last.id && useChatStore.getState().streamingNotesOpen) useChatStore.setState({ notesOpenMessageId: last.id, streamingNotesOpen: false });
                                                    setMessages(serverMsgs);
                                                    loaded = true;
                                                } else if (!hasLocalStreamContent && serverMsgs.length > 0) {
                                                    // No local streaming content to rescue *and*
                                                    // server has something — accept it even if the
                                                    // tail is a user turn. Avoids zeroing out a
                                                    // valid-but-older conversation.
                                                    setMessages(serverMsgs);
                                                    loaded = true;
                                                }
                                            }
                                        } catch (loadErr) {
                                            console.error('Failed to load completed messages:', loadErr);
                                        }
                                        if (!loaded && hasLocalStreamContent) {
                                            // The save hasn't landed yet (or failed). Rescue
                                            // from the streaming content we captured live —
                                            // this is the whole point of the fallback path.
                                            const parsed = parseThinkTags(storeContent);
                                            const responseTime = streamStartTime ? Date.now() - streamStartTime : undefined;
                                            const estimatedTokens = Math.ceil((parsed.content || storeContent).length / 3);
                                            commitStreamingMessage({
                                                id: crypto.randomUUID(),
                                                role: 'assistant',
                                                content: parsed.content || storeContent,
                                                reasoning: parsed.reasoning || storeReasoning || undefined,
                                                timestamp: new Date().toISOString(),
                                                responseTime,
                                                tokenCount: estimatedTokens,
                                                backgroundCompleted: true,
                                            });
                                            saveMessages(conversationId, useChatStore.getState().messages);
                                        } else {
                                            clearStreaming();
                                        }
                                        setIsLoading(false);
                                        showSnackbar('Background response completed', 'success');
                                    }
                                } else {
                                    schedulePoll(1000); // Retry on non-ok response
                                }
                            } catch (pollError) {
                                // One dropped request (Wi-Fi to mobile data, a
                                // screen lock) must not end a reply the server
                                // is still writing: retry for about a minute.
                                if (++pollFailures <= 15) { schedulePoll(Math.min(500 * pollFailures, 5000)); return; }
                                console.error('Failed to poll streaming status:', pollError);
                                clearBackgroundPoll();
                                stopJobContent();
                                const rescueContent = useChatStore.getState().streamingContent || '';
                                const parsed = rescueContent.trim() ? parseThinkTags(rescueContent) : null;
                                if (parsed && parsed.content.trim()) {
                                    commitStreamingMessage({
                                        id: crypto.randomUUID(),
                                        role: 'assistant',
                                        content: parsed.content,
                                        reasoning: parsed.reasoning || undefined,
                                        timestamp: new Date().toISOString(),
                                        isPartial: true,
                                    });
                                    saveMessages(conversationId, useChatStore.getState().messages);
                                } else {
                                    clearStreaming();
                                }
                                setIsLoading(false);
                            }
                        }, delay);
                    };
                    schedulePoll();
                    streamingConversationRef.current = conversationId;

                    // Safety timeout, well past the longest reply. Cleared with
                    // the poll, or it would later stop a different chat's.
                    pollLimitRef.current = setTimeout(clearBackgroundPoll, 2 * 60 * 60 * 1000);
                    return;
                }
                showWaiting(conversationId, data.undelivered, 'queued');
            }
            // The reply ended while the phone was locked or the network was
            // away: show what was stored, or the bubble would write forever.
            if (lost && response.ok && await reloadStored(conversationId)) {
                if (!abortControllerRef.current) { setIsLoading(false); clearStreaming(); }
                return;
            }
        } catch (error) {
            console.error('Failed to check streaming status:', error);
        }
        // The network is still away: ask again until the chat is left.
        if (lost && useChatStore.getState().activeConversationId === conversationId && !abortControllerRef.current) {
            clearBackgroundPoll();
            backgroundPollRef.current = setTimeout(() => checkActiveStreaming(conversationId, { lost, tries: tries + 1 }), Math.min(500 * (tries + 1), 5000));
        }
    };

    const saveMessages = async (conversationId, msgs) => {
        // Guard: never save empty messages array (prevents accidental data loss)
        if (!msgs || msgs.length === 0) {
            console.warn('saveMessages called with empty array, skipping to prevent data loss');
            return;
        }
        try {
            await fetch(`/api/conversations/${conversationId}/messages`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ messages: msgs }),
            });
            // Update messageCount in sidebar
            updateConversation(conversationId, { messageCount: msgs.length });
        } catch (error) {
            console.error('Failed to save messages:', error);
        }
    };

    // Load system prompts from API and update store
    const refreshSystemPrompts = async () => {
        try {
            const response = await fetch('/api/system-prompts?full=1', { credentials: 'include' });
            if (response.ok) {
                const promptsArray = promptsFromApi(await response.json());
                setSystemPrompts(promptsArray);
            }
        } catch (error) {
            console.error('Failed to refresh system prompts:', error);
        }
    };

    // Save system prompt via API: its instructions and the template attached
    // to it (null removes the template). A changed name moves the prompt.
    const handleSaveSystemPrompt = async (promptData) => {
        try {
            const response = await fetch(`/api/system-prompts/${encodeURIComponent(promptData.name)}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ systemPrompt: promptData.content, template: promptData.template || null }),
            });

            if (response.ok) {
                const old = promptData.previousName;
                if (old && old !== promptData.name) {
                    await fetch(`/api/system-prompts/${encodeURIComponent(old)}`, { method: 'DELETE', credentials: 'include' }).catch(() => {});
                    if (useChatStore.getState().settings?.selectedSystemPromptId === old) updateSettings({ selectedSystemPromptId: promptData.name });
                }
                await refreshSystemPrompts();
                showSnackbar('System prompt saved', 'success');
                return true;
            }
            const error = await response.json().catch(() => ({}));
            throw new Error(error.error || 'Failed to save system prompt');
        } catch (error) {
            console.error('Failed to save system prompt:', error);
            showSnackbar(error.message || 'Failed to save system prompt', 'error');
            return false;
        }
    };

    // Delete system prompt via API.
    //
    // On success, refreshes the prompt list from the server. On 404
    // ("not found"), the entry the user clicked doesn't exist on the
    // server — usually because the list the UI was showing had grown
    // stale since the last fetch. Refresh too in that case so the
    // ghost entry disappears instead of hanging around with a
    // misleading error.
    const handleDeleteSystemPrompt = async (promptId) => {
        try {
            const response = await fetch(`/api/system-prompts/${encodeURIComponent(promptId)}`, {
                method: 'DELETE',
                credentials: 'include',
            });

            if (response.ok) {
                await refreshSystemPrompts();
                showSnackbar('System prompt deleted', 'success');
                return;
            }

            const error = await response.json().catch(() => ({}));
            if (response.status === 404) {
                // Stale UI. Pull fresh list and tell the user what
                // happened in plain terms.
                await refreshSystemPrompts();
                showSnackbar(
                    'Prompt was already gone on the server — list refreshed.',
                    'warning',
                );
                return;
            }
            throw new Error(error.error || 'Failed to delete system prompt');
        } catch (error) {
            console.error('Failed to delete system prompt:', error);
            showSnackbar(error.message || 'Failed to delete system prompt', 'error');
        }
    };

    const creatingConversationRef = useRef(false);
    const handleNewConversation = async () => {
        // Guard: ignore rapid repeat clicks while a create is still in flight.
        if (creatingConversationRef.current) return;

        // If the current conversation is already empty (no user/assistant
        // messages yet), don't spawn a duplicate blank chat — just stay on it.
        const activeConv = conversations.find(c => c.id === activeConversationId);
        const activeIsEmpty = activeConv
            && (!activeConv.messages || activeConv.messages.length === 0)
            && (!messages || messages.length === 0);
        if (activeIsEmpty) return;

        // Abort any active stream to prevent responses leaking into new conversation
        // The server continues processing in background and saves the result
        if (abortControllerRef.current) {
            switchingConversationRef.current = true;
            abortControllerRef.current.abort();
            abortControllerRef.current = null;
        }
        clearStreaming();

        // Clear attachments and messages for the new conversation
        clearAttachments();
        setMessages([]);
        setActiveConversation(null);

        creatingConversationRef.current = true;
        try {
            const response = await fetch('/api/conversations', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ title: 'New Conversation' }),
            });

            if (response.ok) {
                const conversation = await response.json();
                addConversation(conversation);
                setActiveConversation(conversation.id);
            } else {
                const errorData = await response.json().catch(() => ({}));
                throw new Error(errorData.message || 'Failed to create conversation');
            }
        } catch (error) {
            console.error('Failed to create conversation:', error);
            showSnackbar(error.message || 'Failed to create conversation', 'error');
        } finally {
            creatingConversationRef.current = false;
        }
    };

    const handleSelectConversation = (conversationId) => {
        if (conversationId !== activeConversationId) {
            // Abort any active stream to prevent responses leaking into other conversation
            // The server continues processing in background and saves the result
            if (abortControllerRef.current) {
                switchingConversationRef.current = true;
                abortControllerRef.current.abort();
                abortControllerRef.current = null;
            }
            clearStreaming();
            clearAttachments();
            setActiveConversation(conversationId);
        }
    };

    const handleDeleteConversation = async (conversationId) => {
        try {
            const response = await fetch(`/api/conversations/${conversationId}`, {
                method: 'DELETE',
                credentials: 'include',
            });

            if (response.ok) {
                deleteConversation(conversationId);
                if (conversationId === activeConversationId) {
                    setMessages([]);
                    setActiveConversation(null);
                }
            } else {
                const errorData = await response.json().catch(() => ({}));
                throw new Error(errorData.message || 'Failed to delete conversation');
            }
        } catch (error) {
            console.error('Failed to delete conversation:', error);
            showSnackbar(error.message || 'Failed to delete conversation', 'error');
        }
    };

    const handleRenameConversation = async (conversationId, newTitle) => {
        try {
            const response = await fetch(`/api/conversations/${conversationId}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ title: newTitle }),
            });

            if (response.ok) {
                updateConversation(conversationId, { title: newTitle });
            }
        } catch (error) {
            console.error('Failed to rename conversation:', error);
        }
    };

    const handleToggleFavorite = async (conversationId) => {
        const conversation = conversations.find(c => c.id === conversationId);
        if (!conversation) return;

        const newFavorite = !conversation.favorite;

        try {
            const response = await fetch(`/api/conversations/${conversationId}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ favorite: newFavorite }),
            });

            if (response.ok) {
                updateConversation(conversationId, { favorite: newFavorite });
            }
        } catch (error) {
            console.error('Failed to toggle favorite:', error);
        }
    };

    /**
     * Parse error response and return user-friendly message
     */
    const parseErrorMessage = (error, response = null) => {
        // Handle abort errors
        if (error?.name === 'AbortError') {
            return { type: 'abort', message: 'Generation stopped' };
        }

        // A message the SERVER explicitly authored (read out of the JSON error
        // body below) is authoritative — it explains the ACTUAL failure far
        // better than a status-code guess. It must also survive the second
        // parseErrorMessage() pass in the outer catch, which would otherwise
        // rewrite anything mentioning "context"/"token"/"length" into the
        // generic "conversation is too long, start a new chat" advice (wrong
        // and unactionable when the system prompt is what overflowed).
        if (error?.serverMessage && error.message) {
            return { type: error.errorType || 'server', message: error.message };
        }

        // Handle network errors
        if (error?.message === 'Failed to fetch' || error?.name === 'TypeError') {
            return {
                type: 'connection',
                message: 'Connection error: Unable to reach the server. Please check your connection.',
            };
        }

        // Handle HTTP errors
        if (response && !response.ok) {
            const status = response.status;
            // Message the server sent in the JSON body, when there is one.
            const serverMsg = typeof error?.message === 'string' && error.message.trim()
                ? error.message.trim()
                : null;
            // Statuses where our canned guidance is more actionable than
            // whatever the body says ("Authentication required" etc.).
            const CANNED_WINS = new Set([401, 403, 404, 429, 502, 503, 504]);
            const prefer = (type, canned) => ({
                type,
                message: (!CANNED_WINS.has(status) && serverMsg) ? serverMsg : canned,
            });

            switch (status) {
                case 401:
                    return prefer('auth', 'Authentication error: Please log in again.');
                case 403:
                    return prefer('permission', 'Permission denied: You do not have access to this resource.');
                case 404:
                    return prefer('model', 'Model not found: The selected model may have been stopped.');
                case 429:
                    return prefer('rateLimit', 'Rate limit exceeded: Please wait before sending more requests.');
                case 500:
                    return prefer('server', 'Server error: An internal error occurred. Please try again.');
                case 502:
                case 503:
                case 504:
                    return prefer('model', 'Model unavailable: The model service is not responding. It may be loading or crashed.');
                default:
                    return prefer('unknown', `Request failed with status ${status}`);
            }
        }

        // Handle model-specific errors
        if (error?.message) {
            const msg = error.message.toLowerCase();

            if (msg.includes('model') && (msg.includes('not found') || msg.includes('not loaded'))) {
                return { type: 'model', message: 'Model error: The model is not available. Please start it from the management console.' };
            }

            if (msg.includes('context') || msg.includes('token') || msg.includes('length')) {
                return { type: 'context', message: 'Context length exceeded: The conversation is too long. Try starting a new chat.' };
            }

            if (msg.includes('memory') || msg.includes('oom') || msg.includes('cuda')) {
                return { type: 'memory', message: 'Memory error: The model ran out of memory. Try reducing context or using a smaller model.' };
            }

            if (msg.includes('timeout')) {
                return { type: 'timeout', message: 'Request timeout: The model took too long to respond. Please try again.' };
            }
        }

        // Default error
        return {
            type: 'unknown',
            message: error?.message || 'An unexpected error occurred. Please try again.',
        };
    };

    // opts.parallel: build the exact same payload but hand it to the server as a
    // PARALLEL (sidecar) turn on a free slot instead of streaming it here —
    // returns { jobId, userMessage } and touches no store/streaming state; the
    // queue effect commits the reply in order once it lands.
    // opts.message: the message was made earlier (it waited), send that one.
    const handleSendMessage = async (content, attachedFiles, opts = {}) => {
        const parallel = !!(opts && opts.parallel);
        const message = (opts && opts.message) || null;
        if (!settings.model) {
            showSnackbar('Please select a model first', 'warning');
            return;
        }

        // Check if selected model is still running
        const modelRunning = runningInstances.some(m => m.name === settings.model);
        if (!modelRunning && runningInstances.length > 0) {
            showSnackbar('Selected model is no longer running. Please select another model.', 'warning');
            return;
        }

        // Create conversation if none exists
        let conversationId = activeConversationId;
        let isNewConversation = false;
        if (!conversationId) {
            try {
                const response = await fetch('/api/conversations', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'include',
                    body: JSON.stringify({ title: content.slice(0, 50) + (content.length > 50 ? '...' : '') }),
                });

                if (!response.ok) {
                    const errorData = await response.json().catch(() => ({}));
                    throw new Error(errorData.message || 'Failed to create conversation');
                }

                const conversation = await response.json();
                addConversation(conversation);
                setActiveConversation(conversation.id);
                conversationId = conversation.id;
                isNewConversation = true;
            } catch (error) {
                const { message } = parseErrorMessage(error);
                showSnackbar(message, 'error');
                return;
            }
        }

        // A chat opened a moment ago may still be loading. Sending now would
        // answer without its history and save the new message over it.
        if (!isNewConversation && !(await historyReady(conversationId))) {
            showSnackbar('This chat could not be loaded, so your message was not sent. Please try again.', 'error');
            return false;
        }

        let fullContent = message ? (message.apiContent || content) : withFiles(content, attachedFiles);
        if (!message && fullContent === content && !(attachedFiles && attachedFiles.length)) {
            // No new attachments on this turn — but the user may still be
            // referring to a file uploaded earlier in the conversation
            // ("the csv", "the attachment", "list indicators from the file",
            // "from it"). In long conversations the old upload can get
            // evicted from context by memory compression or token-budget
            // truncation, which is why the model starts claiming it can't
            // see the file. Re-inject the most recent prior attachment
            // content directly into *this* turn when the wording looks like
            // a file reference.
            const refersToFile = /\b(csv|file|attachment|upload(ed)?|document|spreadsheet|pdf|doc|image|screenshot|the data|from (it|that|this))\b/i.test(content);
            if (refersToFile) {
                const priorMessages = useChatStore.getState().messages || [];
                // Walk back to find the most recent user message whose
                // apiContent carries one of our "=== FILE N:" blocks.
                for (let i = priorMessages.length - 1; i >= 0; i--) {
                    const pm = priorMessages[i];
                    if (pm.role !== 'user' || !pm.apiContent) continue;
                    if (!pm.apiContent.includes('=== FILE ')) continue;
                    const priorFileSection = pm.apiContent.split(/\n\n---\n\nUser message:/)[0];
                    fullContent =
                        `[The user is referring to a file uploaded earlier in this conversation. Re-including it so you have the content:]\n\n` +
                        priorFileSection + `\n\n---\n\nUser message: ${content}`;
                    break;
                }
            }
        }
        // Collect tool-call metadata across this turn so we can attach it to
        // the final assistant message. The chat UI renders each entry as a
        // collapsible ToolCallBlock above the message body, giving the user
        // transparency into what tools ran before the answer (web search, URL
        // fetch, etc). Neither tool is streamed over SSE — both run here on
        // the client before the chat request is sent — so this is the only
        // place where the metadata is actually known.
        const toolCalls = [];

        const sent = message || userMessage(content, attachedFiles, fullContent);

        // For new conversations, start with empty array to avoid stale closure issues
        // For existing conversations, use the current messages from the store
        const currentMessages = isNewConversation ? [] : useChatStore.getState().messages;
        let updatedMessages = [...currentMessages, sent];
        const firstMessage = updatedMessages.length === 1;

        if (!parallel) {
            // Update store with messages (including user message)
            setMessages(updatedMessages);
            clearAttachments();

            // Save user message immediately so it persists on refresh
            saveMessages(conversationId, updatedMessages);

            // Start streaming - track which conversation this stream belongs to
            streamingConversationRef.current = conversationId;
            abortControllerRef.current = new AbortController();
            setStreaming(true);
            setStreamingContent('');
            setStreamingReasoning('');
            // No hand-off until this turn's server frames say otherwise — and
            // no chips, drafts or status from a previous turn either: whatever
            // path the last turn ended on, the new bubble starts empty.
            setStreamingHandoff(null);
            setStreamingToolCalls([]);
            useChatStore.setState({ streamingToolDrafts: {}, streamingStatus: null, streamingRevisedAt: 0, streamingNotesOpen: false });
            // The pump reads these refs from its first frame — before the first
            // token — so they must not carry a previous turn's text.
            resetReveal();
            setIsLoading(true);
        }
        // Prepare messages for API (use fullContent for the last message to include attachments)
        // Also include search context from previous messages if they had web search results
        // Only include context from last N messages to prevent context overflow
        const MAX_CONTEXT_MESSAGES = 4; // Only include search/url context from last 4 user messages
        const modelVisibleMessages = updatedMessages.filter(modelReads);
        const userMessageIndices = modelVisibleMessages
            .map((m, i) => m.role === 'user' ? i : -1)
            .filter(i => i !== -1);
        const recentUserIndices = new Set(userMessageIndices.slice(-MAX_CONTEXT_MESSAGES));

        const apiMessages = joinSteered(modelVisibleMessages, modelVisibleMessages.map((m, idx) => {
            let msgContent = idx === modelVisibleMessages.length - 1 ? fullContent : (m.apiContent || m.content);
            const isRecentUserMessage = recentUserIndices.has(idx);

            // If this is a recent previous user message, include search/URL context
            // Skip if apiContent already has the full enriched content baked in
            // Legacy: earlier versions of the app did client-side web search and URL
            // fetch before the chat request and stashed the result text on the user
            // message as `searchContext` / `urlContext`. Native tool calling
            // replaced both (the model now calls web_search / fetch_url on demand
            // and the results stream back as tool events) — so we no longer
            // generate these fields on new turns. We still READ them here so old
            // conversations replay correctly.
            if (m.role === 'user' && idx !== modelVisibleMessages.length - 1 && isRecentUserMessage && !m.apiContent) {
                if (m.searchContext) {
                    msgContent = `[Previous search context: ${m.searchContext}]\n\n${msgContent}`;
                }
                if (m.urlContext) {
                    msgContent = `[Previous URL context: ${m.urlContext}]\n\n${msgContent}`;
                }
            }

            // For the current message with image attachments, use OpenAI vision format
            const isLastMessage = idx === modelVisibleMessages.length - 1;
            const imageAttachments = isLastMessage && attachedFiles
                ? attachedFiles.filter(att => att.type === 'image' && att.dataUrl)
                : [];

            if (imageAttachments.length > 0) {
                // OpenAI vision format: content is an array of text and image_url objects
                const contentArray = [
                    { type: 'text', text: msgContent }
                ];

                imageAttachments.forEach(img => {
                    contentArray.push({
                        type: 'image_url',
                        image_url: { url: img.dataUrl }
                    });
                });

                return {
                    role: m.role,
                    content: contentArray,
                };
            }

            return {
                role: m.role,
                content: msgContent,
            };
        }));

        // Add system prompt if selected
        // Read at SEND time from the store, not from this render's closure: a
        // persona switched (or edited) a moment ago, a queued message or a
        // parallel send must all go out with the persona selected NOW.
        const liveState = useChatStore.getState();
        const livePrompts = Array.isArray(liveState.systemPrompts) && liveState.systemPrompts.length ? liveState.systemPrompts : systemPrompts;
        const liveSelectedId = liveState.settings ? liveState.settings.selectedSystemPromptId : settings.selectedSystemPromptId;
        const selectedSystemPrompt = livePrompts.find(p => p.id === liveSelectedId);
        if (selectedSystemPrompt && (selectedSystemPrompt.content || selectedSystemPrompt.template)) {
            apiMessages.unshift({
                role: 'system',
                content: selectedSystemPrompt.content || '',
            });
        }




        // Track response time (of the current part, when the reply is split)
        let startTime = Date.now();
        let connectionLost = false; // Track if stream died due to network (hoisted for finally block access)
        let messageSaved = false; // Track if assistant message was saved (for finally rescue)

        try {
            const requestBody = {
                model: settings.model,
                messages: apiMessages,
                temperature: settings.temperature,
                top_p: settings.topP,
                // Reasoning effort: 'off'|'low'|'medium'|'high'; omitted for 'default'
                reasoningEffort: (settings.reasoningEffort && settings.reasoningEffort !== 'default') ? settings.reasoningEffort : undefined,
                // Two-model pairing (primary answers / secondary takes over) — sent
                // every turn so the server never depends on the prefs sync.
                modelRoles: modelRolesFromSettings(settings),
                // The persona by name: the server applies the template attached
                // to it (the template's code is never sent from here).
                persona: selectedSystemPrompt ? selectedSystemPrompt.name : undefined,
                max_tokens: settings.maxTokens || undefined,  // Only send if explicitly set; backend uses smart defaults
                stream: true,
                conversationId: conversationId, // Include for background streaming support
                // Per-turn attachment metadata so the server can materialize
                // each upload to /workspace/uploads/<filename> in the
                // conversation's sandbox bucket. The inline === FILE N ===
                // blocks built into apiMessages above stay in place for
                // immediate model access; the disk copy is the long-term
                // home that disk-read skills target after older context
                // rolls off. Server-side helper accepts attachmentId
                // (PDF/xlsx bytes via attachmentStore), dataUrl (images),
                // and content (text). Skip the field when there's nothing
                // to send — the server treats absence as no-op.
                ...(attachedFiles && attachedFiles.length > 0 ? { attachments: filesForServer(attachedFiles) } : {}),
            };

            if (parallel) {
                try {
                    const r = await fetch(`/api/conversations/${conversationId}/turns`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        credentials: 'include',
                        body: JSON.stringify({ ...requestBody, userMessage: sent }),
                    });
                    const data = await r.json().catch(() => ({}));
                    if (!r.ok || !data.jobId) return { error: data.error || `HTTP ${r.status}`, queued: !!data.queued, reason: data.reason || null };
                    return { jobId: data.jobId, userMessage: sent, conversationId };
                } catch (e) {
                    return { error: e && e.message ? e.message : String(e) };
                }
            }

            const response = await fetch('/api/chat/stream', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify(requestBody),
                signal: abortControllerRef.current.signal,
            });

            setIsLoading(false);
            if (!response.ok) {
                // Try to parse error body
                let errorBody = null;
                try {
                    errorBody = await response.json();
                } catch {
                    // Ignore parse errors
                }

                const { type, message } = parseErrorMessage(
                    errorBody ? new Error(errorBody.error || errorBody.message) : null,
                    response
                );

                // Flag it so the outer catch's re-parse passes it through
                // verbatim instead of re-classifying it by keyword.
                const httpError = new Error(message);
                httpError.serverMessage = true;
                httpError.errorType = type;
                throw httpError;
            }

            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let assistantContent = '';
            let assistantReasoning = '';
            // Streamed tool-call argument fragments, per backend index — feeds
            // the live code draft in the Artifacts panel (see tool_call_delta).
            const toolArgBuffers = new Map();
            let lastDraftPushAt = 0;
            let buffer = '';
            let tokenCount = 0;
            let inStreamError = null; // Track errors that occur mid-stream
            let lastFinishReason = null; // Track if response was cut off
            // Tracks whether a tool fired this turn so we can flip the
            // top-of-bubble status from "Reading … result" back to
            // "Generating response" the moment real content resumes.
            let sawToolEventThisTurn = false;
            // Server announces this once at stream start when the model was
            // loaded with disableThinking=true (Reasoning: Off). Suppresses
            // the Thinking dropdown end-to-end: ignore delta.reasoning, drop
            // any leaked <think>…</think> from content (re-assembled across
            // SSE chunks the per-delta server scrub can't catch).
            let reasoningDisabled = false;
            const REASONING_TAG_RE = /<\/?(?:think|thinking|reasoning|reasoning_engine|antThinking|antml:thinking|scratchpad)\b[^>]*>/gi;

            // Start the smooth-reveal pump for this turn. It ticks every
            // frame for the whole stream, de-jittering bursty MTP/spec output.
            displayedContentLenRef.current = 0;
            lastReasoningLenRef.current = 0;
            streamActiveRef.current = true;
            ensureSmoothPump(conversationId);

            // Wrap stream reading in try-catch to handle network errors
            try {
                while (true) {
                    let readResult;
                    try {
                        readResult = await reader.read();
                    } catch (readError) {
                        if (readError.name === 'AbortError') {
                            if (switchingConversationRef.current) {
                                // User switched conversations — server continues in
                                // background. Don't save anything client-side.
                                console.log('[Chat] Stream aborted due to conversation switch — server continues');
                                connectionLost = true;
                            } else {
                                // User manually stopped - save partial content
                                lastFinishReason = 'stop_by_user';
                            }
                        } else {
                            // Network error (page refresh, tab close, connection drop).
                            // The server continues generating in background and will save
                            // the complete response. Don't save partial content or error
                            // messages — just transition to background polling.
                            console.log('[Chat] Stream connection lost — server continues in background');
                            connectionLost = true;
                        }
                        break;
                    }

                    const { done, value } = readResult;
                    if (done) break;

                    let decodedChunk;
                    try {
                        decodedChunk = decoder.decode(value, { stream: true });
                    } catch (decodeError) {
                        console.error('Decode error:', decodeError);
                        inStreamError = 'Error decoding response data';
                        break;
                    }

                    buffer += decodedChunk;
                    const lines = buffer.split('\n');

                // Keep the last potentially incomplete line in the buffer
                buffer = lines.pop() || '';

                for (const line of lines) {
                    if (line.startsWith('data: ')) {
                        const data = line.slice(6).trim();
                        if (data === '[DONE]') continue;
                        if (!data) continue;

                        try {
                            const parsed = JSON.parse(data);

                            // Handle error in stream - store it but don't throw to preserve partial content
                            if (parsed.error) {
                                const errMsg = typeof parsed.error === 'object'
                                    ? parsed.error.message || JSON.stringify(parsed.error)
                                    : parsed.error;
                                inStreamError = errMsg;
                                // Don't throw - continue processing to preserve any partial content
                                // The error will be handled after the loop
                                continue;
                            }

                            // Reasoning suppression handshake (sent once at
                            // stream start when the model was loaded with
                            // Reasoning: Off).
                            if (parsed.type === 'reasoning_mode') {
                                reasoningDisabled = !!parsed.disabled;
                                continue;
                            }

                            // Native tool-calling events. Server emits these
                            // out-of-band (no `choices` field) so chip UI can
                            // reflect in-flight / finished tools live. At
                            // stream commit, these get folded into the
                            // assistant message's toolCalls array so they
                            // persist for reloads and history.
                            if (parsed.type === 'tool_executing') {
                                // The call's arguments are final now: freeze the
                                // live draft on the FINAL source (the 80 ms
                                // throttle may have skipped the last fragment)
                                // and mark it complete so the panel flips to
                                // Preview. It stays visible until the message
                                // commits — clearing it here blanked the panel
                                // for the whole tool run (observed ~10 s gap).
                                try {
                                    for (const [k, b] of toolArgBuffers) {
                                        if (b.id === parsed.tool_call_id || (!b.id && b.name === parsed.name)) { b.done = true; toolArgBuffers.delete(k); }
                                    }
                                    const drafts = useChatStore.getState().streamingToolDrafts;
                                    const key = Object.keys(drafts).find(k => {
                                        const d = drafts[k];
                                        return d.toolCallId === parsed.tool_call_id || (!d.toolCallId && d.name === parsed.name && !d.complete);
                                    });
                                    if (key != null) {
                                        const d = drafts[key];
                                        const argsText = typeof parsed.arguments === 'string' ? parsed.arguments : JSON.stringify(parsed.arguments || {});
                                        const fin = extractCodeDraft(parsed.name, argsText);
                                        // Freeze it complete and KEEP it — it stays in the panel
                                        // alongside later files until the message commits.
                                        upsertStreamingToolDraft({ ...d, complete: true, ...(fin && fin.source ? { filePath: fin.filePath || d.filePath, source: fin.source } : {}) });
                                    }
                                } catch (_) { /* ignore */ }
                                // The narration before this call is complete on the
                                // server; reveal it up to the call's offset now so the
                                // step never shows a half word next to its chip while
                                // the pump is still catching up.
                                if (Number.isFinite(parsed.contentOffset)) {
                                    const upTo = Math.min(parsed.contentOffset, (pendingContentRef.current || '').length);
                                    if (displayedContentLenRef.current < upTo) {
                                        displayedContentLenRef.current = upTo;
                                        setStreamingContent(pendingContentRef.current.slice(0, upTo));
                                    }
                                }
                                startStreamingToolCall({
                                    tool_call_id: parsed.tool_call_id,
                                    name: parsed.name,
                                    arguments: parsed.arguments,
                                    purpose: parsed.purpose,
                                    // WHICH model made this call. The server
                                    // sends it only on a paired turn, so a
                                    // single-model chat shows no attribution.
                                    model: parsed.model,
                                    contentOffset: parsed.contentOffset,
                                    sandboxed: parsed.sandboxed,
                                    source: parsed.source,
                                    network: parsed.network,
                                    workspace: parsed.workspace,
                                });
                                // Surface the active tool in the rolling feed
                                // and the top-of-bubble status so a long
                                // multi-tool turn doesn't read as a silent
                                // "Generating response" for minutes.
                                {
                                    const human = humanizeToolName(parsed.name);
                                    const argSummary = summarizeToolArgs(parsed.arguments);
                                    const text = argSummary
                                        ? `Calling ${human} — ${argSummary}`
                                        : `Calling ${human}`;
                                }
                                continue;
                            }
                            if (parsed.type === 'handoff') {
                                // Two-model pairing. 'first_pass' = the PRIMARY (the
                                // everyday model) is preparing a brief right now;
                                // 'lead' = the SECONDARY has taken over and is writing
                                // the answer. The frame carries both the new field
                                // names and the old ones: `assistant`/`helper` is the
                                // model doing the legwork (the primary) and
                                // `lead`/`primary` the one writing. Merged (not replaced) so the
                                // job list from assistant_progress survives a phase
                                // change.
                                patchStreamingHandoff(handoffPatchFromFrame(parsed));
                                continue;
                            }
                            if (parsed.type === 'assistant_progress') {
                                applyAssistantProgress(parsed);
                                continue;
                            }
                            if (parsed.type === 'steer') {
                                // The model has read what the user sent meanwhile.
                                // What it wrote before that is a message of its own
                                // now, and the reply goes on below theirs.
                                const keep = parsed.keep || [];
                                const live = useChatStore.getState();
                                const chips = buildNativeChipEntries(live.streamingToolCalls.filter(t => !keep.includes(t.tool_call_id)));
                                const written = parsed.reply ? parseThinkTags(parsed.reply.content) : null;
                                const waiting = new Map(queuedRef.current.map(q => [q.id, q.message]));
                                const added = [
                                    ...(written ? [{
                                        ...parsed.reply,
                                        role: 'assistant',
                                        content: written.content,
                                        reasoning: written.reasoning || assistantReasoning || undefined,
                                        toolCalls: chips.length ? chips : undefined,
                                        tokenCount: tokenCount || undefined,
                                        ...turnModels(live.streamingHandoff),
                                    }] : []),
                                    ...(parsed.messages || []).map(m => ({ ...(waiting.get(m.id) || m), steer: true })),
                                ];
                                updatedMessages = [...updatedMessages, ...added];
                                if (live.activeConversationId === conversationId) splitStreamingMessage(added, keep);
                                dropQueued(added.map(m => m.id));
                                assistantContent = '';
                                assistantReasoning = '';
                                tokenCount = 0;
                                startTime = Date.now();
                                toolArgBuffers.clear();
                                resetReveal();
                                continue;
                            }
                            if (parsed.type === 'helper_review' || parsed.type === 'checker_review') {
                                // The secondary's verdict on the answer. The
                                // addendum itself arrives as ordinary content
                                // deltas (note mode) or a content_rewind (edit
                                // mode); this frame only names the reviewer, so
                                // the live rows can say who is reviewing.
                                // `checker` is the legacy field name for `reviewer`.
                                patchStreamingHandoff({
                                    reviewing: parsed.status !== 'done',
                                    reviewer: parsed.reviewer || parsed.checker || undefined,
                                    // In EDIT mode nothing is appended to the answer, so this
                                    // frame is the ONLY record that the secondary polished it.
                                    ...(parsed.status === 'done' ? { review: {
                                        reviewer: parsed.reviewer || parsed.checker || undefined,
                                        verdict: parsed.verdict,
                                        edited: !!parsed.edited,
                                        mode: parsed.mode,
                                        summary: parsed.summary,
                                        issues: Array.isArray(parsed.issues) ? parsed.issues.length : 0,
                                        seconds: parsed.seconds,
                                    } } : null),
                                });
                                continue;
                            }
                            if (parsed.type === 'browser_agent_progress') {
                                // browser_agent: each step's screenshot + action.
                                if (parsed.tool_call_id) {
                                    patchStreamingToolCall(parsed.tool_call_id, {
                                        purpose: parsed.summary || undefined,
                                        browserAgent: parsed.state || undefined,
                                    });
                                }
                                continue;
                            }
                            if (parsed.type === 'delegate_progress') {
                                // Worker-agent status from the delegate tool:
                                // the running chip's purpose line becomes the
                                // live "N agents working · a: …" summary and
                                // the per-agent list rides along for the chip.
                                if (parsed.tool_call_id) {
                                    patchStreamingToolCall(parsed.tool_call_id, {
                                        purpose: parsed.summary || undefined,
                                        agents: Array.isArray(parsed.agents) ? parsed.agents : undefined,
                                    });
                                }
                                continue;
                            }
                            if (parsed.type === 'tool_result') {
                                // Prefer the structured `result` field (full
                                // parsed tool output, included by the server
                                // when small enough). Fall back to parsing the
                                // truncated preview for an error field.
                                let error = null;
                                const result = parsed.result ?? null;
                                // A result over 32 KB is not sent; the server
                                // then sends the pages it returned on their own.
                                const frameSources = Array.isArray(parsed.sources) && parsed.sources.length ? parsed.sources : null;
                                warmSourcePreviews(parsed.name, result || (frameSources ? { mode: 'read', results: frameSources } : null));
                                if (result && typeof result === 'object' && result.error) {
                                    error = String(result.error);
                                } else if (!result) {
                                    try {
                                        const obj = JSON.parse(parsed.preview || '{}');
                                        if (obj && obj.error) error = String(obj.error);
                                    } catch (_) { /* non-JSON preview */ }
                                }
                                finishStreamingToolCall({
                                    tool_call_id: parsed.tool_call_id,
                                    preview: parsed.preview,
                                    purpose: parsed.purpose,
                                    result,
                                    sources: frameSources,
                                    webRoute: parsed.webRoute || (result && typeof result === 'object' && result.network) || null,
                                    error,
                                });
                                // Close the active "Calling …" feed entry and
                                // push a follow-up so the user sees the model
                                // moving from tool execution back into
                                // reasoning. Top-of-bubble status flips to
                                // "thinking" until the next content delta or
                                // tool call arrives.
                                {
                                    const human = humanizeToolName(parsed.name);
                                    if (error) {
                                    } else {
                                    }
                                    sawToolEventThisTurn = true;
                                }
                                continue;
                            }
                            if (parsed.type === 'tool_call_delta') {
                                // Argument fragments. The chip UI only needs the
                                // finalized args (tool_executing), but a code-
                                // writing call (create_file / run_python …) IS
                                // the deliverable being written: buffer its
                                // arguments and publish the code string out of
                                // the partial JSON so the Artifacts panel shows
                                // the file building live — before this, these
                                // were dropped and only prose ``` fences
                                // streamed, so a page written via create_file
                                // appeared only after the tool had finished.
                                try {
                                    const executedSoFar = useChatStore.getState().streamingToolCalls.length;
                                    for (const tc of (parsed.tool_calls || [])) {
                                        const idx = typeof tc.index === 'number' ? tc.index : 0;
                                        let buf = toolArgBuffers.get(idx);
                                        if (!buf || buf.done || (tc.id && buf.id && tc.id !== buf.id)) {
                                            buf = { id: tc.id || null, name: '', args: '', tcIndex: executedSoFar + idx, done: false };
                                            toolArgBuffers.set(idx, buf);
                                        }
                                        if (tc.id && !buf.id) buf.id = tc.id;
                                        if (tc.function?.name) buf.name = tc.function.name;
                                        if (typeof tc.function?.arguments === 'string') buf.args += tc.function.arguments;
                                        const now = Date.now();
                                        if (buf.name && now - lastDraftPushAt > 80) {
                                            const draft = extractCodeDraft(buf.name, buf.args);
                                            if (draft && draft.source.length > 0) {
                                                lastDraftPushAt = now;
                                                upsertStreamingToolDraft({
                                                    toolCallId: buf.id,
                                                    tcIndex: buf.tcIndex,
                                                    name: buf.name,
                                                    filePath: draft.filePath,
                                                    source: draft.source,
                                                    complete: false,
                                                });
                                            }
                                        }
                                    }
                                } catch (_) { /* best effort — never break the stream */ }
                                continue;
                            }
                            if (parsed.type === 'reasoning_reclassified') {
                                // Server detected that this turn's whole
                                // answer got routed to reasoning_content
                                // by the model's chat template (Gemma-4
                                // misroutes when the model emits a
                                // `[{"thought":""}]` JSON preamble).
                                // Swap the local buffers so the final
                                // render puts the text in the main bubble
                                // instead of keeping it stuck in the
                                // Thinking dropdown.
                                assistantContent = parsed.content || '';
                                assistantReasoning = '';
                                pendingContentRef.current = assistantContent;
                                pendingReasoningRef.current = '';
                                // Whole-buffer swap, not an incremental token —
                                // jump the pump cursor to the end so the next
                                // frame doesn't regress to a shorter slice.
                                displayedContentLenRef.current = assistantContent.length;
                                lastReasoningLenRef.current = 0;
                                setStreamingContent(assistantContent);
                                setStreamingReasoning('');
                                continue;
                            }
                            if (parsed.type === 'content_rewind') {
                                // Server cut a repeating answer back to where the
                                // repetition began (content-loop guard) and is
                                // asking the model to continue from there. Mirror
                                // the shorter buffer so the looped text disappears
                                // from the bubble; the pump cursor is clamped, and
                                // the continuation streams in as ordinary tokens.
                                assistantContent = parsed.content || '';
                                const rewound = parseThinkTags(assistantContent, true);
                                pendingContentRef.current = reasoningDisabled
                                    ? (rewound.content || '').replace(REASONING_TAG_RE, '')
                                    : (rewound.content || '');
                                // The server moved the tool calls' positions in the
                                // text (repeats were removed): follow it.
                                if (parsed.chipOffsets && typeof parsed.chipOffsets === 'object') {
                                    for (const tc of (useChatStore.getState().streamingToolCalls || [])) {
                                        const id = tc && (tc.tool_call_id || tc.toolCallId);
                                        if (id && Number.isFinite(parsed.chipOffsets[id])) patchStreamingToolCall(id, { contentOffset: parsed.chipOffsets[id] });
                                    }
                                }
                                if (parsed.held || parsed.reason === 'checker_edit' || parsed.reason === 'tidy') {
                                    // A revision the server produced silently while the
                                    // old draft stayed on screen, or the checker's edited
                                    // answer: this frame IS the final text. Swap it in
                                    // place — no pump reveal, no re-type — and flash the
                                    // bubble so the change reads as a polish.
                                    displayedContentLenRef.current = pendingContentRef.current.length;
                                    setStreamingContent(pendingContentRef.current);
                                    if (parsed.reason !== 'tidy') markStreamingRevised();
                                    // The swapped-in text replaced the draft from
                                    // `answerStart` on; a chip stamped past that point
                                    // would split the new text at a stale position.
                                    if (Number.isFinite(parsed.answerStart)) {
                                        for (const tc of (useChatStore.getState().streamingToolCalls || [])) {
                                            if (tc && Number.isFinite(tc.contentOffset) && tc.contentOffset > parsed.answerStart) patchStreamingToolCall(tc.tool_call_id, { contentOffset: parsed.answerStart });
                                        }
                                    }
                                    continue;
                                }
                                if (displayedContentLenRef.current > pendingContentRef.current.length) {
                                    displayedContentLenRef.current = pendingContentRef.current.length;
                                }
                                setStreamingContent(pendingContentRef.current.slice(0, displayedContentLenRef.current));
                                continue;
                            }

                            const delta = parsed.choices?.[0]?.delta;

                            if (delta?.content) {
                                if (sawToolEventThisTurn) {
                                    sawToolEventThisTurn = false;
                                }
                                assistantContent += delta.content;
                                // Parse <think> tags from content and separate reasoning.
                                // streaming=true keeps the parser from briefly promoting
                                // a closed <think> block to the bubble body before the
                                // first real content character arrives.
                                const thinkParsed = parseThinkTags(assistantContent, true);
                                if (reasoningDisabled) {
                                    // Strip any leaked reasoning tags from the bubble
                                    // and drop the reasoning entirely — the user asked
                                    // for Reasoning: Off at load time.
                                    pendingContentRef.current = (thinkParsed.content || '').replace(REASONING_TAG_RE, '');
                                } else {
                                    pendingContentRef.current = thinkParsed.content;
                                    if (thinkParsed.reasoning) {
                                        assistantReasoning = thinkParsed.reasoning;
                                        pendingReasoningRef.current = assistantReasoning;
                                    }
                                }
                                // The smooth-reveal pump (started at stream begin)
                                // reveals pendingContentRef gradually each frame.
                                ensureSmoothPump(conversationId);
                                tokenCount++; // Approximate token count by chunks
                            }

                            // Handle explicit reasoning field from model API
                            // (e.g. llama.cpp's reasoning parser emits these via
                            // reasoning_content -> delta.reasoning). The pump
                            // mirrors pendingReasoningRef into the dropdown.
                            if (delta?.reasoning && !reasoningDisabled) {
                                assistantReasoning += delta.reasoning;
                                pendingReasoningRef.current = assistantReasoning;
                                ensureSmoothPump(conversationId);
                            }

                            // Get actual token count from usage if available
                            if (parsed.usage?.completion_tokens) {
                                tokenCount = parsed.usage.completion_tokens;
                            }

                            // Handle map-reduce chunking progress events
                            if (parsed.type === 'chunking_progress') {
                                const { phase, totalChunks, totalTokens, totalChars, completedChunks = 0, failedChunks = 0, elapsedMs = 0, retrying, condensation, chunkTokens } = parsed;
                                const elapsed = elapsedMs > 0 ? `${Math.round(elapsedMs / 1000)}s` : '';
                                const tokenStr = totalTokens ? `${totalTokens.toLocaleString()} tokens` : '';
                                const chunkWord = (n) => n === 1 ? 'chunk' : 'chunks';

                                if (phase === 'agentic_indexed') {
                                    // Agentic flow took over — server stashed the
                                    // oversized content into an indexed attachment
                                    // and the model will walk it via query_document
                                    // / read_document_chunk tool calls. Subsequent
                                    // status comes from native_tool_call events.
                                    const charsStr = totalChars ? `${totalChars.toLocaleString()} chars` : '';
                                    setStreamingStatus({ kind: 'indexed', text: `Indexed ${charsStr} into ${totalChunks} ${chunkWord(totalChunks)}` });
                                    continue;
                                }
                                if (phase === 'starting') {
                                    let msg = 'Preparing content for parallel processing';
                                    if (tokenStr) msg = `Preparing ${tokenStr} for parallel processing`;
                                    if (condensation) {
                                        msg += ` (condensed ${condensation.reductionPercent}%)`;
                                    }
                                    setStreamingStatus({ kind: 'preparing', text: msg });
                                } else if (phase === 'chunking') {
                                    let msg = `Splitting into ${totalChunks} ${chunkWord(totalChunks)}`;
                                    if (tokenStr) msg += ` — ${tokenStr}`;
                                    if (chunkTokens) msg += ` (~${chunkTokens.toLocaleString()} tokens/chunk)`;
                                    setStreamingStatus({ kind: 'chunking', text: msg });
                                } else if (phase === 'map') {
                                    const done = completedChunks + failedChunks;
                                    const pct = totalChunks > 0 ? Math.round((done / totalChunks) * 100) : 0;
                                    let msg;
                                    if (retrying) {
                                        msg = `Retrying chunk ${retrying.chunk}/${totalChunks} (attempt ${retrying.attempt}/${retrying.maxRetries}) — ${elapsed}`;
                                    } else if (done === 0) {
                                        msg = `Analyzing ${totalChunks} ${chunkWord(totalChunks)} in parallel`;
                                        if (tokenStr) msg += ` — ${tokenStr} total`;
                                    } else {
                                        msg = `Analyzed ${completedChunks}/${totalChunks} ${chunkWord(totalChunks)} (${pct}%)`;
                                        if (failedChunks) msg += ` — ${failedChunks} failed`;
                                        if (elapsed) msg += ` — ${elapsed}`;
                                    }
                                    setStreamingStatus({ kind: 'mapping', text: msg });
                                } else if (phase === 'reduce') {
                                    let msg = `Synthesizing ${completedChunks} ${chunkWord(completedChunks)} into final response`;
                                    if (elapsed) msg += ` — ${elapsed} elapsed`;
                                    setStreamingStatus({ kind: 'synthesizing', text: msg });
                                } else if (phase === 'complete') {
                                    setStreamingStatus(null);
                                }
                                continue; // Don't process this as a content event
                            }

                            // Handle memory injection notice (server pulled in
                            // relevant memories from earlier in this convo as
                            // context for this turn).
                            if (parsed.type === 'memory_injected') {
                                const tokens = parsed.tokens || 0;
                                const msg = parsed.label
                                    ? `Recalled the ${parsed.label} core memory (${parsed.runs || 0} past task${parsed.runs === 1 ? '' : 's'}, ${tokens} tokens)`
                                    : `Recalled core memory (${tokens} tokens)`;
                                showSnackbar(msg, 'info');
                                continue;
                            }

                            // Context shift notice: the server trimmed the oldest
                            // history (and/or truncated the latest message) to fit
                            // the model's context window. Surface it — silent
                            // history loss reads as "the model forgot".
                            if (parsed.type === 'context_shift') {
                                const removed = parsed.removedMessages || 0;
                                const msg = parsed.message || (removed > 0
                                    ? `Trimmed ${removed} oldest message${removed === 1 ? '' : 's'} to fit the model's context window`
                                    : "Trimmed the conversation to fit the model's context window");
                                showSnackbar(msg, 'warning');
                                continue;
                            }

                            // Handle map-reduce completion info
                            if (parsed.mapReduce?.enabled) {
                                const mr = parsed.mapReduce;
                                const statusMsg = mr.synthesized
                                    ? `Response synthesized from ${mr.chunkCount} chunks`
                                    : `Response compiled from ${mr.chunkCount} chunks (synthesis skipped)`;
                                if (mr.failedChunks > 0) {
                                    showSnackbar(
                                        `${statusMsg} | ${mr.failedChunks} chunk(s) had errors`,
                                        'warning'
                                    );
                                } else {
                                    showSnackbar(statusMsg, 'success');
                                }
                            }

                            // Handle auto-continuation events (server auto-continues when response hits length limit)
                            if (parsed.type === 'auto_continuation') {
                                continue;
                            }

                            // Handle continuation info (content was split due to context limits)
                            if (parsed.continuation?.hasMore) {
                                const cont = parsed.continuation;
                                const processedTokens = cont.processedTokens?.toLocaleString() || '0';
                                const totalTokens = (cont.processedTokens + cont.remainingTokens)?.toLocaleString() || '?';
                                const remainingTokens = cont.remainingTokens?.toLocaleString() || '0';
                                const percentComplete = cont.processedTokens && cont.remainingTokens
                                    ? Math.round((cont.processedTokens / (cont.processedTokens + cont.remainingTokens)) * 100)
                                    : Math.round((cont.currentChunk / cont.totalChunks) * 100);

                                // Update status indicator with detailed chunk info
                                // Show detailed snackbar with token info
                                showSnackbar(
                                    `Processing chunk ${cont.currentChunk} of ${cont.totalChunks} | ${processedTokens} tokens processed | ${remainingTokens} tokens remaining`,
                                    'info'
                                );
                            }

                            // Handle finish reason
                            const finishReason = parsed.choices?.[0]?.finish_reason;
                            if (finishReason) {
                                lastFinishReason = finishReason;
                                if (finishReason === 'length') {
                                    const maxReached = parsed.autoContinuation?.maxReached;
                                    showSnackbar(
                                        maxReached
                                            ? 'Response reached max auto-continuations. Click "Continue" to resume.'
                                            : 'Response was cut off due to length limit. Click "Continue" to resume.',
                                        'warning'
                                    );
                                }
                            }

                            // Log auto-continuation summary
                            if (parsed.autoContinuation) {
                                console.log(`[Chat] Response used ${parsed.autoContinuation.continuations} auto-continuation(s)`);
                            }
                        } catch (e) {
                            // Only log if it's not a JSON parse error for partial data
                            if (e.message && !e.message.includes('JSON')) {
                                console.error('Stream processing error:', e);
                            }
                        }
                    }
                }
            }
            } catch (streamError) {
                // Catch any unexpected errors during stream processing
                console.error('Unexpected stream error:', streamError);
                if (!inStreamError) {
                    inStreamError = streamError.message || 'An error occurred while processing the response';
                }
            }

            // Stream is done. Don't dump the full buffer in one frame: at the
            // pump's steady-state lag that's a 50-400 char jump right as the
            // response finishes — the "jitter when completing" the user saw.
            // Instead stop accepting new tokens and let the existing rAF pump
            // drain the remaining backlog at its normal cadence, then commit.
            // The pump keeps ticking while there's undrained content (its
            // `moreContent` branch), so the streaming bubble reaches 100%
            // before commitStreamingMessage swaps it out — no end-of-stream
            // lurch. Capped at 600ms so a huge tail can't stall the commit.
            streamActiveRef.current = false;
            const currentActiveIdFlush = useChatStore.getState().activeConversationId;
            if (currentActiveIdFlush === conversationId && pendingContentRef.current) {
                ensureSmoothPump(conversationId); // keep it ticking to drain
                const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
                await new Promise((resolve) => {
                    // If the tab is hidden, rAF is throttled to ~0 so the pump
                    // can't drain — don't block the commit waiting on it. This
                    // was the "frozen mid-word until I switch back to the tab"
                    // bug: the stream finished in the background but the commit
                    // sat behind this rAF loop until the tab regained focus.
                    // The code right after this await sets the full buffer and
                    // commits, so resolving early loses nothing visible.
                    if (typeof document !== 'undefined' && document.hidden) { resolve(); return; }
                    const t0 = now();
                    let settled = false;
                    const finish = () => { if (settled) return; settled = true; resolve(); };
                    // Wall-clock cap via setTimeout (not rAF) so a tab that gets
                    // backgrounded mid-drain still commits promptly instead of
                    // hanging until refocus.
                    const capId = setTimeout(finish, 650);
                    const check = () => {
                        const target = pendingContentRef.current || '';
                        const drained = displayedContentLenRef.current >= target.length;
                        const hidden = typeof document !== 'undefined' && document.hidden;
                        if (drained || hidden || now() - t0 > 600 || throttleTimerRef.current == null) {
                            clearTimeout(capId);
                            finish();
                        } else {
                            requestAnimationFrame(check);
                        }
                    };
                    requestAnimationFrame(check);
                });
            }
            // Show whatever's left (cap hit, or the un-smoothed reasoning),
            // then stop the pump. Re-read the active id — the drain awaited a
            // few frames, during which the user may have switched away.
            if (useChatStore.getState().activeConversationId === conversationId) {
                if (pendingContentRef.current) {
                    setStreamingContent(pendingContentRef.current);
                }
                if (pendingReasoningRef.current) {
                    setStreamingReasoning(pendingReasoningRef.current);
                }
            }
            if (throttleTimerRef.current) {
                cancelAnimationFrame(throttleTimerRef.current);
                throttleTimerRef.current = null;
            }
            resetReveal();

            // Process any remaining data in buffer
            if (buffer.trim() && buffer.startsWith('data: ')) {
                const data = buffer.slice(6).trim();
                if (data && data !== '[DONE]') {
                    try {
                        const parsed = JSON.parse(data);
                        const delta = parsed.choices?.[0]?.delta;
                        if (delta?.content) {
                            assistantContent += delta.content;
                        }
                        if (delta?.reasoning) {
                            assistantReasoning += delta.reasoning;
                        }
                    } catch {
                        // Ignore final parse errors
                    }
                }
            }

            // Add assistant message with response time and token count
            const responseTime = Date.now() - startTime;

            // Final parse of think tags to ensure clean separation
            const finalParsed = parseThinkTags(assistantContent);
            const finalContent = finalParsed.content;
            const finalReasoning = finalParsed.reasoning || assistantReasoning || undefined;

            // Check if user switched to a different conversation
            const currentActiveId = useChatStore.getState().activeConversationId;
            const userSwitchedConversation = currentActiveId !== conversationId;

            // Fold any native tool calls observed during streaming into the
            // same `toolCalls` array used by the existing client-side tools.
            // Mapping to ToolCallBlock's shape: type='native_tool_call',
            // status=success/failed, resultCount=n/a, label="<name>(args)".
            const nativeToolCallEntries = useChatStore.getState().streamingToolCalls || [];
            for (const chip of buildNativeChipEntries(nativeToolCallEntries)) {
                toolCalls.push(lastFinishReason === 'stop_by_user' ? endCall(chip) : chip);
            }

            // Two-model attribution for the SAVED message. The live frames are
            // the only record the foreground path has (the server stamps the
            // same fields on its own background save), so read them before the
            // streaming state is cleared.
            //   answeredBy — the model that wrote this answer
            //   assistedBy — the model that did the first pass + legwork
            // Both stay undefined on a single-model chat, and the message then
            // renders exactly as it does today.
            const turnHandoff = useChatStore.getState().streamingHandoff || null;
            const { answeredBy, assistedBy } = turnModels(turnHandoff);
            // The `assistant_progress` frames are cumulative for the turn, so
            // the record of the background work is folded onto the LAST
            // ask_assistant chip — the same place the server's save puts it.
            const turnReview = (turnHandoff && turnHandoff.review) ? turnHandoff.review : undefined;
            const turnJobs = (turnHandoff && Array.isArray(turnHandoff.jobs)) ? turnHandoff.jobs : [];
            // Per-chip lists (patched by chipId) are kept as they are; the
            // whole-turn list is folded onto the last ask_assistant chip only
            // when NO chip carries its own (older server without chipId).
            const anyChipHasJobs = toolCalls.some(c => c && c.label === 'ask_assistant' && Array.isArray(c.assistantJobs) && c.assistantJobs.length);
            if (turnJobs.length && !anyChipHasJobs) {
                for (let i = toolCalls.length - 1; i >= 0; i--) {
                    if (toolCalls[i] && toolCalls[i].label === 'ask_assistant') {
                        toolCalls[i] = { ...toolCalls[i], assistantJobs: turnJobs };
                        break;
                    }
                }
            }

            // Use the messages we had at the start (updatedMessages) since the user may have switched
            // This ensures we save to the correct conversation
            let finalMessages = [...updatedMessages];

            // Handle connection lost — server continues in background, don't persist anything.
            // Just transition to background polling so the UI picks up when the server finishes.
            if (connectionLost) {
                // Skip saving partial content or error messages — the server
                // will save the complete response when it finishes. The page
                // follows it again as soon as this stream is let go (finally).
            } else if (lastFinishReason === 'stop_by_user' && !finalContent.trim() && !finalReasoning && toolCalls.length === 0) {
                // Stopped before there was anything of the reply (or of its next part).
                if (!userSwitchedConversation) clearStreaming();
                keepStopped(conversationId, updatedMessages);
                messageSaved = true;
                showSnackbar('Generation stopped', 'info');
            } else if (inStreamError) {
                // Genuine server-sent error (not a network disconnect)
                // Save partial content if any, then show error
                const partialMessage = finalContent.trim()
                    ? {
                        id: crypto.randomUUID(),
                        role: 'assistant',
                        content: finalContent,
                        reasoning: finalReasoning,
                        timestamp: new Date().toISOString(),
                        toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
                        responseTime,
                        tokenCount: tokenCount > 0 ? tokenCount : undefined,
                        isPartial: true,
                        answeredBy,
                        assistedBy,
                    }
                    : null;
                const errorMessage = {
                    id: crypto.randomUUID(),
                    role: 'assistant',
                    content: `Error: ${inStreamError}`,
                    isError: true,
                    timestamp: new Date().toISOString(),
                };
                if (partialMessage) finalMessages = [...finalMessages, partialMessage];
                finalMessages = [...finalMessages, errorMessage];
                // Atomic commit — partial (if any) + error together, plus
                // clearing streaming, so no frame has the streaming bubble
                // visible alongside the new final bubbles.
                if (!userSwitchedConversation) {
                    commitStreamingMessage([partialMessage, errorMessage]);
                }
                saveMessages(conversationId, finalMessages);
                messageSaved = true;

                showSnackbar(inStreamError, 'error');
            } else {
                // Normal completion or user-stopped
                const stoppedByUser = lastFinishReason === 'stop_by_user';
                const needsContinuation = lastFinishReason === 'length';

                const assistantMessage = {
                    id: crypto.randomUUID(),
                    role: 'assistant',
                    content: finalContent,
                    reasoning: finalReasoning,
                    timestamp: new Date().toISOString(),
                    // Link references now travel inside individual toolCalls
                    // entries (native_tool_call.sources) rather than on a
                    // message-level searchResults field — see extractSources
                    // in ChatContainer and SearchSources in ToolCallBlock.
                    toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
                    responseTime,
                    tokenCount: tokenCount > 0 ? tokenCount : undefined,
                    needsContinuation, // Mark if response was cut off by length
                    isPartial: needsContinuation, // Only show continuation UI for length cutoffs
                    // Who wrote it / who assisted — paired turns only.
                    answeredBy,
                    assistedBy,
                    // What the secondary's review did. In EDIT mode the answer
                    // is polished silently, so this is the only durable trace.
                    review: turnReview,
                };

                finalMessages = [...finalMessages, assistantMessage];
                // Only update local store if still on same conversation.
                // (If user switched away, the stream was aborted and this
                // path won't execute — server handles the save.)
                // Commit the final message AND clear streaming state in a
                // single atomic store update so there's no frame where
                // both the message-list bubble and the StreamingMessage
                // bubble are rendered side-by-side. Without this the user
                // saw the finished response briefly "underneath" the final
                // bubble before the streaming one unmounted.
                if (!userSwitchedConversation) {
                    commitStreamingMessage(assistantMessage);
                }
                if (stoppedByUser) keepStopped(conversationId, finalMessages);
                else saveMessages(conversationId, finalMessages);
                messageSaved = true;

                // Auto-continue if response was cut off by length limit
                // The server already auto-continues up to 8 times, so this only fires
                // if the server hit its max or the continuation failed
                if (needsContinuation && !userSwitchedConversation && finalContent.length > 0) {
                    console.log('[Chat] Auto-continuing response from frontend...');
                    // Small delay to let state settle, then auto-continue
                    setTimeout(() => {
                        handleContinueResponse(assistantMessage.id, finalContent);
                    }, 500);
                }

                if (stoppedByUser) {
                    showSnackbar('Generation stopped', 'info');
                } else if (userSwitchedConversation) {
                    showSnackbar('Response completed in background', 'success');
                }
            }

            // Update conversation title if it's the first message (user message only)
            if (firstMessage) {
                handleRenameConversation(
                    conversationId,
                    content.slice(0, 50) + (content.length > 50 ? '...' : '')
                );
            }

        } catch (error) {
            const { type, message } = parseErrorMessage(error);

            if (type === 'abort') {
                // Only show "Generation stopped" for explicit user stop, not conversation switch
                if (switchingConversationRef.current) {
                    // Silently handle - user switched conversations, server continues in background
                    switchingConversationRef.current = false;
                } else {
                    showSnackbar(message, 'info');
                }
            } else {
                console.error('Chat error:', error);
                showSnackbar(message, 'error');

                // Add error message to chat for context - only if still on same conversation
                const currentActiveId = useChatStore.getState().activeConversationId;
                if (currentActiveId === conversationId) {
                    const errorMessage = {
                        id: crypto.randomUUID(),
                        role: 'assistant',
                        content: `Error: ${message}`,
                        isError: true,
                        timestamp: new Date().toISOString(),
                    };
                    addMessage(errorMessage);
                }
            }
        } finally {
          // A PARALLEL send returned before any streaming state was touched —
          // this cleanup belongs to the foreground stream that is still
          // running. Running it here committed that stream as "cut off"
          // (rescue path) and the server's own save then added a second copy.
          if (!parallel) {
            // Safety net: stop the smooth-reveal pump on every exit path.
            streamActiveRef.current = false;
            if (throttleTimerRef.current) {
                cancelAnimationFrame(throttleTimerRef.current);
                throttleTimerRef.current = null;
            }

            // Always stop background polling — if handleSendMessage completed
            // (saved or errored), any concurrent poll is redundant and would
            // create duplicate messages.
            clearBackgroundPoll();

            if (connectionLost) {
                // Let go of the dead stream first: while this page owns one,
                // checkActiveStreaming leaves the reply alone.
                abortControllerRef.current = null;
                switchingConversationRef.current = false;
                if (useChatStore.getState().activeConversationId === conversationId) checkActiveStreaming(conversationId, { lost: true });
            } else {
                // Only clear loading/streaming UI if we're still on the same conversation
                const currentActiveId = useChatStore.getState().activeConversationId;
                if (currentActiveId === conversationId) {
                    // If the normal save path didn't run (e.g. an exception was thrown
                    // between stream end and addMessage), rescue the response from the
                    // streaming content so it doesn't vanish.
                    if (!messageSaved) {
                        const streamContent = useChatStore.getState().streamingContent;
                        if (streamContent && streamContent.trim()) {
                            console.warn('[Chat] Message was not saved — rescuing from streaming content');
                            const parsed = parseThinkTags(streamContent);
                            if (parsed.content.trim()) {
                                const calls = buildNativeChipEntries(useChatStore.getState().streamingToolCalls || []).map(endCall);
                                const rescuedMessage = {
                                    id: crypto.randomUUID(),
                                    role: 'assistant',
                                    content: parsed.content,
                                    reasoning: parsed.reasoning || undefined,
                                    toolCalls: calls.length ? calls : undefined,
                                    timestamp: new Date().toISOString(),
                                    responseTime: Date.now() - startTime,
                                    isPartial: true,
                                };
                                // Atomic append + streaming-clear so the
                                // rescued bubble replaces the streaming
                                // bubble in a single frame.
                                commitStreamingMessage(rescuedMessage);
                                const currentMsgs = useChatStore.getState().messages;
                                try {
                                    await saveMessages(conversationId, currentMsgs);
                                } catch (e) {
                                    console.error('[Chat] Failed to save rescued message:', e);
                                }
                            } else {
                                clearStreaming();
                            }
                        } else {
                            clearStreaming();
                        }
                    } else {
                        clearStreaming();
                    }

                    setIsLoading(false);
                }
                streamingConversationRef.current = null;
                abortControllerRef.current = null;
                switchingConversationRef.current = false;
            }
          }
        }
    };

    // --- Messages typed while a reply runs ---------------------------------
    // Such a message joins the running reply (utils/steering.js): the model
    // notes an addition and does it after its current work, and a change of
    // direction stops it. A message about something else is answered next to the
    // reply when the model has a free slot (a "sidecar" turn on the server, its
    // answer is added in order), and a separate task waits for the reply's end.
    // In-memory only, except for what the server holds (see showWaiting).
    // status: sending | steering (will be read) | queued | starting | working |
    //         done | failed (the last four: answered next to the reply)
    const patchQueued = (id, patch) => setQueuedMessages(prev => prev.map(q => (q.id === id ? { ...q, ...patch } : q)));
    const dropQueued = (ids) => setQueuedMessages(prev => (prev.some(q => ids.includes(q.id)) ? prev.filter(q => !ids.includes(q.id)) : prev));
    const replyRuns = () => useChatStore.getState().isStreaming;
    const handToReply = async (item, now = false) => {
        const r = await steerReply(item.conversationId, item.message, item.attachments, { now, running: () => replyRuns() && !continuingRef.current });
        if (r.accepted) patchQueued(item.id, { status: 'steering', handedOver: true, note: steerNote(r) });
        return r;
    };
    const handleQueueMessage = async (content, attachedFiles) => {
        const convId = streamingConversationRef.current || activeConversationId;
        if (!convId) return;
        const message = userMessage(content, attachedFiles);
        const item = { id: message.id, conversationId: convId, content, attachments: attachedFiles, message, status: 'sending' };
        setQueuedMessages(prev => [...prev, item]);
        clearAttachments();
        const r = await handToReply(item);
        if (r.accepted) return;
        if (r.route !== 'parallel' || !replyRuns()) { patchQueued(item.id, { status: 'queued' }); return; }
        patchQueued(item.id, { status: 'starting' });
        try {
            const turn = await handleSendMessage(content, attachedFiles, { parallel: true, message });
            if (turn && turn.jobId) patchQueued(item.id, { status: 'working', jobId: turn.jobId, userMessage: turn.userMessage, startedAt: Date.now(), progress: 'thinking…' });
            else patchQueued(item.id, { status: 'queued' });
        } catch {
            patchQueued(item.id, { status: 'queued' });
        }
    };
    // "Now": the reply is interrupted for this message.
    const steerQueuedNow = async (id) => {
        const item = queuedRef.current.find(q => q.id === id);
        if (!item) return;
        if (item.status === 'steering') {
            const r = await steerNow(item.conversationId, id);
            if (r.accepted) patchQueued(id, { note: steerNote(r) });
            return;
        }
        patchQueued(id, { status: 'sending' });
        const r = await handToReply(item, true);
        if (!r.accepted) patchQueued(id, { status: 'queued', note: r.reason === 'not_steerable' ? 'This reply cannot be interrupted' : undefined });
    };
    // "Later": it is sent as a message of its own when the reply is finished.
    const steerQueuedLater = async (id) => {
        const item = queuedRef.current.find(q => q.id === id);
        if (item && await takeSteerBack(item.conversationId, id) !== 'taken') patchQueued(id, { status: 'queued', handedOver: false, note: undefined });
    };
    const removeQueuedMessage = (id) => {
        const q = queuedRef.current.find(x => x.id === id);
        if (q && q.jobId) {
            fetch(`/api/conversations/${q.conversationId}/turns/${q.jobId}`, { method: 'DELETE', credentials: 'include' }).catch(() => {});
        }
        if (q && (q.handedOver || q.status === 'sending')) takeSteerBack(q.conversationId, id);
        dropQueued([id]);
    };

    // Poll the server for parallel (sidecar) turns in flight — status, the
    // tool they are on, and the finished reply.
    const workingJobsKey = queuedMessages.filter(q => q.jobId && q.status === 'working').map(q => `${q.conversationId}:${q.jobId}`).join('|');
    useEffect(() => {
        if (!workingJobsKey) return undefined;
        let stopped = false;
        const convIds = [...new Set(workingJobsKey.split('|').map(k => k.split(':')[0]))];
        const tick = async () => {
            for (const convId of convIds) {
                try {
                    const r = await fetch(`/api/conversations/${convId}/turns?live=1`, { credentials: 'include' });
                    if (!r.ok || stopped) continue;
                    const data = await r.json();
                    const jobs = Array.isArray(data.jobs) ? data.jobs : [];
                    setQueuedMessages(prev => prev.map(q => {
                        if (q.conversationId !== convId || !q.jobId || q.status !== 'working') return q;
                        const j = jobs.find(x => x.jobId === q.jobId);
                        if (!j) return { ...q, status: 'failed', error: 'parallel reply was lost' };
                        if (j.status === 'running') {
                            const rt = Array.isArray(j.runningToolCalls) && j.runningToolCalls[0];
                            const progress = rt ? (rt.purpose || String(rt.name || '').replace(/_/g, ' ')) : (j.contentChars > 0 ? 'writing…' : 'thinking…');
                            return {
                                ...q, progress, toolCalls: j.toolCalls,
                                partial: typeof j.content === 'string' ? j.content : (q.partial || ''),
                                runningToolCalls: Array.isArray(j.runningToolCalls) ? j.runningToolCalls : [],
                                toolChips: Array.isArray(j.toolChips) ? j.toolChips : (q.toolChips || []),
                            };
                        }
                        if (j.status === 'done') {
                            return { ...q, status: 'done', progress: undefined, result: { content: j.content, reasoning: j.reasoning, toolChips: j.toolChips, responseTime: j.responseTime } };
                        }
                        return { ...q, status: 'failed', error: j.error || j.status };
                    }));
                } catch { /* transient — next tick */ }
            }
        };
        tick();
        const t = setInterval(tick, 600);
        return () => { stopped = true; clearInterval(t); };
    }, [workingJobsKey]);

    useEffect(() => {
        if (isStreaming || isLoading) return;
        if (queueDispatchRef.current) return;
        const next = queuedMessages.find(q => q.conversationId === activeConversationId);
        if (!next) return;
        // On its way to the server, or being answered on a free slot (the
        // poll flips that to done/failed).
        if (next.status === 'sending' || next.status === 'working' || next.status === 'starting') return;
        queueDispatchRef.current = true;
        (async () => {
            try {
                if (next.jobId && next.status === 'done' && next.result && next.userMessage) {
                    // Commit the parallel reply IN ORDER after the current
                    // reply: user message + assistant message, then save.
                    const msgs = useChatStore.getState().messages;
                    const assistantMessage = {
                        id: crypto.randomUUID(),
                        role: 'assistant',
                        content: next.result.content || '',
                        reasoning: next.result.reasoning || undefined,
                        timestamp: new Date().toISOString(),
                        responseTime: next.result.responseTime,
                        toolCalls: Array.isArray(next.result.toolChips) && next.result.toolChips.length ? next.result.toolChips : undefined,
                        parallel: true,
                    };
                    const finalMessages = [...msgs, next.userMessage, assistantMessage];
                    setMessages(finalMessages);
                    saveMessages(next.conversationId, finalMessages);
                    setQueuedMessages(prev => prev.filter(q => q.id !== next.id));
                    fetch(`/api/conversations/${next.conversationId}/turns/${next.jobId}`, { method: 'DELETE', credentials: 'include' }).catch(() => {});
                    return;
                }
                if (next.jobId && next.status === 'failed') {
                    showSnackbar(`Parallel reply failed (${next.error || 'unknown error'}) — sending it normally`, 'warning');
                    setQueuedMessages(prev => prev.filter(q => q.id !== next.id));
                    fetch(`/api/conversations/${next.conversationId}/turns/${next.jobId}`, { method: 'DELETE', credentials: 'include' }).catch(() => {});
                    await handleSendMessage(next.content, next.attachments, { message: next.message });
                    return;
                }
                // The global isStreaming flag can lag a background stream when
                // switching back to this conversation (checkActiveStreaming is
                // async) — the server job registry is authoritative. Still
                // running → leave the item queued; this effect re-fires when
                // the poll flips isStreaming true→false at completion.
                try {
                    const r = await fetch(`/api/conversations/${next.conversationId}/streaming`, { credentials: 'include' });
                    if (r.ok && (await r.json()).streaming) return;
                } catch { /* status check unreachable — let the send surface any real error */ }
                // The reply had this message and ended without reading it. Another
                // open page of the chat may have sent it already.
                if (next.handedOver) {
                    const back = await takeSteerBack(next.conversationId, next.id);
                    if (back === 'taken' || (back === 'unknown' && next.restored)) { dropQueued([next.id]); return; }
                }
                if (useChatStore.getState().messages.some(m => m.id === next.id)) { dropQueued([next.id]); return; }
                dropQueued([next.id]);
                await handleSendMessage(next.content, next.attachments, { message: next.message });
            } finally {
                queueDispatchRef.current = false;
            }
        })();
    }, [isStreaming, isLoading, queuedMessages, activeConversationId]);

    // Stop. The server ends the reply and stores it with its tool calls and
    // files, and the page takes that over. Its own copy counts only when the
    // server has none (keepStopped).
    const handleStopGeneration = async () => {
        const convId = streamingConversationRef.current || activeConversationId;
        const continuing = continuingRef.current; // "Continue" joins its text to the message before
        let answered;
        stopStoredRef.current = new Promise(ok => { answered = ok; });
        if (abortControllerRef.current) {
            abortControllerRef.current.abort();
        }
        // Stop any active background polling
        clearBackgroundPoll();
        // Immediate UI feedback — don't wait for the async cleanup
        setIsLoading(false);
        let stored = null, reached = false;
        const owned = !!abortControllerRef.current; // else the page only follows it, after a reload
        try {
            if (convId) {
                const r = await fetch(`/api/conversations/${convId}/streaming`, { method: 'DELETE', credentials: 'include' });
                const stop = r.ok ? await r.json() : {};
                reached = r.ok;
                // Not running any more: it was finished before this page heard of it.
                if (!continuing && (stop.saved || stop.cancelled === false)) {
                    const chat = await fetch(`/api/conversations/${convId}`, { credentials: 'include' });
                    const list = chat.ok ? (await chat.json()).messages || [] : [];
                    if (list.length && list[list.length - 1].role === 'assistant') stored = list;
                }
            }
        } catch (e) { /* the page's own copy is saved instead */ }
        const here = useChatStore.getState();
        // Not when the next message is already on its way.
        if (stored && here.activeConversationId === convId && !abortControllerRef.current) setMessages(stored);
        if (here.activeConversationId === convId && !abortControllerRef.current) {
            if (reached || owned) clearStreaming();
            else checkActiveStreaming(convId); // it still runs: follow it on
        }
        answered(!!stored);
    };
    // Saves the page's copy of a stopped reply when the server did not store it.
    const keepStopped = (conversationId, list) => {
        (stopStoredRef.current || Promise.resolve(false)).then(stored => { if (!stored) saveMessages(conversationId, list); });
    };

    /**
     * Continue a response that was cut off due to length limits
     * Sends a continuation request to the model asking it to continue from where it left off
     */
    const handleContinueResponse = async (messageId, messageContent) => {
        if (isLoading || !settings.model) return;

        const conversationId = activeConversationId;
        if (!conversationId) return;

        // Create a continuation prompt (sent to API only, not shown in UI)
        const continuationPrompt = "Continue from where you left off. Do not repeat what you already said, just continue directly.";

        // Get current messages
        const currentMsgs = useChatStore.getState().messages;

        // Build messages array with the continuation prompt
        const read = currentMsgs.filter(modelReads);
        const apiMessages = joinSteered(read, read.map(msg => ({
            role: msg.role,
            content: msg.content
        })));

        // Add continuation prompt to API request only (not visible in chat)
        apiMessages.push({
            role: 'user',
            content: continuationPrompt
        });

        // The selected persona applies to a continuation too (it used to be
        // sent with no system prompt at all).
        let continuationPersona;
        {
            const st = useChatStore.getState();
            const sel = (st.systemPrompts || []).find(p => p.id === (st.settings && st.settings.selectedSystemPromptId));
            if (sel && sel.content) apiMessages.unshift({ role: 'system', content: sel.content });
            if (sel) continuationPersona = sel.name;
        }

        continuingRef.current = true;
        // Find the original message and remember its position
        const originalMsg = currentMsgs.find(m => m.id === messageId);
        const originalContent = originalMsg?.content || messageContent || '';
        const originalReasoning = originalMsg?.reasoning || '';
        const originalMsgIndex = currentMsgs.findIndex(m => m.id === messageId);

        // Temporarily hide the original message so the streaming bubble replaces it
        // (avoids showing two bubbles: original + streaming continuation)
        const msgsWithoutOriginal = currentMsgs.filter(m => m.id !== messageId);
        setMessages(msgsWithoutOriginal);

        // Start streaming - seed with original content so continuation appears in same bubble
        streamingConversationRef.current = conversationId;
        setIsLoading(true);
        setStreaming(true);
        setStreamingContent(originalContent);
        setStreamingReasoning(originalReasoning);
        abortControllerRef.current = new AbortController();

        // Capture messages at start for proper saving even if user switches
        const messagesAtStart = [...currentMsgs];

        const startTime = Date.now();

        try {
            const requestBody = {
                model: settings.model,
                messages: apiMessages,
                temperature: settings.temperature,
                top_p: settings.topP,
                // Reasoning effort: 'off'|'low'|'medium'|'high'; omitted for 'default'
                reasoningEffort: (settings.reasoningEffort && settings.reasoningEffort !== 'default') ? settings.reasoningEffort : undefined,
                // Two-model pairing (primary answers / secondary takes over) — sent
                // every turn so the server never depends on the prefs sync.
                modelRoles: modelRolesFromSettings(settings),
                persona: continuationPersona,
                max_tokens: settings.maxTokens || undefined,  // Only send if explicitly set; backend uses smart defaults
                stream: true,
            };

            const response = await fetch('/api/chat/stream', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify(requestBody),
                signal: abortControllerRef.current.signal,
            });

            if (!response.ok) {
                const errorData = await response.json().catch(() => ({}));
                throw new Error(errorData.error || `HTTP ${response.status}`);
            }

            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let assistantContent = '';
            let assistantReasoning = '';
            let buffer = '';
            let tokenCount = 0;
            let lastFinishReason = null;
            let inStreamError = null;
            let reasoningDisabled = false;
            const REASONING_TAG_RE = /<\/?(?:think|thinking|reasoning|reasoning_engine|antThinking|antml:thinking|scratchpad)\b[^>]*>/gi;

            // Wrap stream reading in try-catch to handle network errors
            try {
                while (true) {
                    let readResult;
                    try {
                        readResult = await reader.read();
                    } catch (readError) {
                        if (readError.name === 'AbortError') {
                            // User manually stopped continuation - not an error
                            lastFinishReason = 'stop_by_user';
                        } else {
                            // Network error — server continues in background
                            console.log('[Chat] Continuation stream connection lost — server continues in background');
                            // Check for background streaming instead of saving error
                            checkActiveStreaming(conversationId);
                            return; // Exit early — background poll handles the rest
                        }
                        break;
                    }

                    const { done, value } = readResult;
                    if (done) break;

                    let decodedChunk;
                    try {
                        decodedChunk = decoder.decode(value, { stream: true });
                    } catch (decodeError) {
                        console.error('Continuation decode error:', decodeError);
                        inStreamError = 'Error decoding response data';
                        break;
                    }

                    buffer += decodedChunk;
                    const lines = buffer.split('\n');
                    buffer = lines.pop() || '';

                    for (const line of lines) {
                        if (line.startsWith('data: ')) {
                            const data = line.slice(6).trim();
                            if (data === '[DONE]') continue;
                            if (!data) continue;

                            try {
                                const parsed = JSON.parse(data);
                                if (parsed.error) {
                                    inStreamError = typeof parsed.error === 'object'
                                        ? parsed.error.message || JSON.stringify(parsed.error)
                                        : parsed.error;
                                    continue;
                                }
                                if (parsed.type === 'reasoning_mode') {
                                    reasoningDisabled = !!parsed.disabled;
                                    continue;
                                }
                                if (parsed.type === 'reasoning_reclassified') {
                                    // Continuation path mirror of the main-stream handler.
                                    // See the main loop for rationale — server detected
                                    // that the whole turn's output got misrouted to
                                    // reasoning_content by the model template.
                                    assistantContent = parsed.content || '';
                                    assistantReasoning = '';
                                    const currentActiveId = useChatStore.getState().activeConversationId;
                                    if (currentActiveId === conversationId) {
                                        setStreamingContent(joinContinuation(originalContent, assistantContent));
                                        setStreamingReasoning(originalReasoning || '');
                                    }
                                    continue;
                                }
                                if (parsed.type === 'handoff') {
                                    // Two-model pairing. 'first_pass' = the PRIMARY (the
                                    // everyday model) is preparing a brief right now;
                                    // 'lead' = the SECONDARY has taken over and is writing
                                    // the answer. The frame carries both the new field
                                    // names and the old ones: `assistant`/`helper` is the
                                    // model doing the legwork (the primary) and
                                    // `lead`/`primary` the one writing. Merged (not replaced) so the
                                    // job list from assistant_progress survives a phase
                                    // change.
                                    patchStreamingHandoff(handoffPatchFromFrame(parsed));
                                    continue;
                                }
                                if (parsed.type === 'assistant_progress') {
                                    applyAssistantProgress(parsed);
                                    continue;
                                }
                                if (parsed.type === 'helper_review' || parsed.type === 'checker_review') {
                                    // The secondary's verdict on the answer. The
                                    // addendum itself arrives as ordinary content
                                    // deltas (note mode) or a content_rewind (edit
                                    // mode); this frame only names the reviewer, so
                                    // the live rows can say who is reviewing.
                                    // `checker` is the legacy field name for `reviewer`.
                                    patchStreamingHandoff({
                                        reviewing: parsed.status !== 'done',
                                        reviewer: parsed.reviewer || parsed.checker || undefined,
                                        // In EDIT mode nothing is appended to the answer, so this
                                        // frame is the ONLY record that the secondary polished it.
                                        ...(parsed.status === 'done' ? { review: {
                                            reviewer: parsed.reviewer || parsed.checker || undefined,
                                            verdict: parsed.verdict,
                                            edited: !!parsed.edited,
                                            mode: parsed.mode,
                                            summary: parsed.summary,
                                            issues: Array.isArray(parsed.issues) ? parsed.issues.length : 0,
                                            seconds: parsed.seconds,
                                        } } : null),
                                    });
                                    continue;
                                }
                                if (parsed.type === 'browser_agent_progress') {
                                    if (parsed.tool_call_id) {
                                        patchStreamingToolCall(parsed.tool_call_id, {
                                            purpose: parsed.summary || undefined,
                                            browserAgent: parsed.state || undefined,
                                        });
                                    }
                                    continue;
                                }
                                if (parsed.type === 'delegate_progress') {
                                    if (parsed.tool_call_id) {
                                        patchStreamingToolCall(parsed.tool_call_id, {
                                            purpose: parsed.summary || undefined,
                                            agents: Array.isArray(parsed.agents) ? parsed.agents : undefined,
                                        });
                                    }
                                    continue;
                                }
                                if (parsed.type === 'content_rewind') {
                                    // Continuation-path mirror of the main-stream
                                    // handler: the server trimmed a repeating answer
                                    // back to where the repetition began.
                                    assistantContent = parsed.content || '';
                                    const currentActiveId = useChatStore.getState().activeConversationId;
                                    if (currentActiveId === conversationId) {
                                        // Already an instant swap here (no pump on this
                                        // path); a held revision / checker edit also
                                        // flashes the bubble.
                                        setStreamingContent(joinContinuation(originalContent, parseThinkTags(assistantContent, true).content || ''));
                                        if (parsed.held || parsed.reason === 'checker_edit') markStreamingRevised();
                                    }
                                    continue;
                                }

                                const delta = parsed.choices?.[0]?.delta;
                                if (delta?.content) {
                                    assistantContent += delta.content;
                                    const thinkParsed = parseThinkTags(assistantContent, true);
                                    // Show original content + continuation in the same streaming bubble
                                    const currentActiveId = useChatStore.getState().activeConversationId;
                                    const visibleContent = reasoningDisabled
                                        ? (thinkParsed.content || '').replace(REASONING_TAG_RE, '')
                                        : thinkParsed.content;
                                    if (currentActiveId === conversationId) {
                                        setStreamingContent(joinContinuation(originalContent, visibleContent));
                                        if (thinkParsed.reasoning && !reasoningDisabled) {
                                            assistantReasoning = thinkParsed.reasoning;
                                            const combinedReasoning = originalReasoning
                                                ? originalReasoning + '\n\n' + assistantReasoning
                                                : assistantReasoning;
                                            setStreamingReasoning(combinedReasoning);
                                        }
                                    } else if (thinkParsed.reasoning && !reasoningDisabled) {
                                        assistantReasoning = thinkParsed.reasoning;
                                    }
                                    tokenCount++;
                                }

                                if (delta?.reasoning && !reasoningDisabled) {
                                    assistantReasoning += delta.reasoning;
                                    const currentActiveId = useChatStore.getState().activeConversationId;
                                    if (currentActiveId === conversationId) {
                                        const combinedReasoning = originalReasoning
                                            ? originalReasoning + '\n\n' + assistantReasoning
                                            : assistantReasoning;
                                        setStreamingReasoning(combinedReasoning);
                                    }
                                }

                                const finishReason = parsed.choices?.[0]?.finish_reason;
                                if (finishReason) {
                                    lastFinishReason = finishReason;
                                    if (finishReason === 'length') {
                                        showSnackbar('Response was cut off again. Click "Continue" to resume.', 'warning');
                                    }
                                }
                            } catch (e) {
                                // Ignore parse errors
                            }
                        }
                    }
                }
            } catch (streamError) {
                console.error('Unexpected continuation stream error:', streamError);
                if (!inStreamError) {
                    inStreamError = streamError.message || 'An error occurred while processing the response';
                }
            }

            // If there was an error, throw it to be caught by the outer catch
            if (inStreamError && !assistantContent.trim()) {
                throw new Error(inStreamError);
            }

            const responseTime = Date.now() - startTime;
            const finalParsed = parseThinkTags(assistantContent);
            const finalContent = finalParsed.content;
            const finalReasoning = finalParsed.reasoning || assistantReasoning || undefined;
            const stoppedByUser = lastFinishReason === 'stop_by_user';
            const needsContinuation = lastFinishReason === 'length';

            // Check if user switched conversations
            const currentActiveId = useChatStore.getState().activeConversationId;
            const userSwitchedConversation = currentActiveId !== conversationId;

            // Fold any tool-call chips that fired during this continuation
            // turn into the merged message. Without this the chips render
            // live (from streamingToolCalls) but disappear on commit because
            // the spread of originalMsg only carries the pre-continuation
            // toolCalls.
            const continuationChips = buildNativeChipEntries(
                useChatStore.getState().streamingToolCalls || []
            ).map(c => (stoppedByUser ? endCall(c) : c));
            const mergedToolCalls = [
                ...(Array.isArray(originalMsg.toolCalls) ? originalMsg.toolCalls : []),
                ...continuationChips,
            ];

            // Merge continuation content into the original message and restore it
            const mergedMsg = {
                ...originalMsg,
                content: finalContent.trim()
                    ? joinContinuation(originalContent, finalContent)
                    : originalContent,
                reasoning: finalReasoning
                    ? (originalReasoning ? originalReasoning + '\n\n' + finalReasoning : finalReasoning)
                    : originalReasoning || undefined,
                toolCalls: mergedToolCalls.length > 0 ? mergedToolCalls : undefined,
                responseTime: (originalMsg.responseTime || 0) + responseTime,
                tokenCount: ((originalMsg.tokenCount || 0) + (tokenCount > 0 ? tokenCount : 0)) || undefined,
                needsContinuation,
                isPartial: needsContinuation,
            };

            // Restore the merged message at its original position
            const currentMsgs = useChatStore.getState().messages;
            const restoredMessages = [...currentMsgs];
            restoredMessages.splice(originalMsgIndex, 0, mergedMsg);

            if (!userSwitchedConversation) {
                setMessages(restoredMessages);
            }
            // After a Stop once the server is done: it stores the new text on its own.
            if (stoppedByUser) keepStopped(conversationId, restoredMessages);
            else saveMessages(conversationId, restoredMessages);

            if (stoppedByUser) {
                showSnackbar('Generation stopped', 'info');
            } else if (userSwitchedConversation) {
                showSnackbar('Response completed in background', 'success');
            }


        } catch (error) {
            if (error.name !== 'AbortError') {
                console.error('Continue error:', error);
                showSnackbar(error.message || 'Failed to continue response', 'error');
            }
        } finally {
            continuingRef.current = false;
            // Only clear loading/streaming UI if still on same conversation
            const currentActiveId = useChatStore.getState().activeConversationId;
            if (currentActiveId === conversationId) {
                // Ensure the original message is restored even if an error occurred.
                // The try block may have removed it from the list for the streaming UX.
                const currentMsgs = useChatStore.getState().messages;
                const msgStillPresent = currentMsgs.some(m => m.id === messageId);
                if (!msgStillPresent && originalMsg) {
                    // Restore original (unmodified) message at its position
                    const restored = [...currentMsgs];
                    restored.splice(originalMsgIndex, 0, originalMsg);
                    setMessages(restored);
                    saveMessages(conversationId, restored);
                    console.log(`[Chat] Restored original message after continuation error`);
                }

                setIsLoading(false);
                clearStreaming();
            }
            streamingConversationRef.current = null;
            abortControllerRef.current = null;
            switchingConversationRef.current = false;
        }
    };

    // Stable callback wrapper — keeps the same reference across re-renders
    // so React.memo on ChatMessages doesn't break. The ref always points to
    // the latest handleContinueResponse without creating a new closure.
    handleContinueRef.current = handleContinueResponse;
    const stableHandleContinue = React.useCallback(
        (...args) => handleContinueRef.current(...args),
        []
    );

    const handleModelChange = (modelName) => {
        updateSettings({ model: modelName });
    };

    // Combine models prop with running instances for comprehensive list
    const combinedModels = React.useMemo(() => {
        const modelMap = new Map();

        // Add models from props (may include stopped models)
        const modelsArray = Array.isArray(models) ? models : [];
        modelsArray.forEach(m => {
            modelMap.set(m.name, { ...m });
        });

        // Update/add running instances (these are definitely running)
        runningInstances.forEach(inst => {
            const existing = modelMap.get(inst.name);
            if (existing) {
                modelMap.set(inst.name, { ...existing, status: 'running', backend: inst.backend, ...inst });
            } else {
                modelMap.set(inst.name, inst);
            }
        });

        return Array.from(modelMap.values());
    }, [models, runningInstances]);

    // ── Two-model pair for the composer's model picker ────────────────────
    // The server-wide roles (Models page) plus this account's overrides. The
    // server resolves the pair whenever the request names either member
    // (services/leadHandoff.js planHandoff), so the picker must offer the pair
    // as ONE entry rather than two models that silently collapse into the same
    // run. The entry's request model is the PRIMARY — the one the turn
    // actually starts on.
    const [modelRoleInfo, setModelRoleInfo] = useState(null);
    useEffect(() => {
        let cancelled = false;
        fetch('/api/model-roles', { credentials: 'include' })
            .then(r => (r.ok ? r.json() : null))
            .then(d => { if (!cancelled && d) setModelRoleInfo(d); })
            .catch(() => {});
        return () => { cancelled = true; };
        // Re-read when the set of loaded models changes: a pair only counts
        // once both of its models are actually running.
    }, [runningInstances.length]);

    // Measured generation speed per model, for the picker rows — a fact about
    // what is loaded, shown beside each name so the user can pair on evidence.
    const modelSpeeds = React.useMemo(() => {
        const out = {};
        const running = (modelRoleInfo && Array.isArray(modelRoleInfo.running)) ? modelRoleInfo.running : [];
        running.forEach(r => { if (r && r.name && r.tokensPerSecond) out[r.name] = r.tokensPerSecond; });
        return out;
    }, [modelRoleInfo]);

    // The effective pair, or null when there isn't one. Requires a primary AND
    // a different secondary, both LOADED, with pairing not switched off.
    const modelPair = React.useMemo(() => {
        const sr = (modelRoleInfo && modelRoleInfo.roles) || {};
        const primary = settings.rolePrimaryModel || sr.primary || '';
        const secondary = settings.roleSecondaryModel || sr.secondary || '';
        const mode = (typeof settings.roleMode === 'string' && settings.roleMode) ? settings.roleMode : (sr.mode || 'auto');
        if (!primary || !secondary || primary === secondary || mode === 'off') return null;
        const running = new Set(combinedModels.filter(m => m.status === 'running').map(m => m.name));
        if (!running.has(primary) || !running.has(secondary)) return null;
        return { primary, secondary, mode };
    }, [modelRoleInfo, settings.rolePrimaryModel, settings.roleSecondaryModel, settings.roleMode, combinedModels]);

    // The pair is the default pick, and its request model is the PRIMARY —
    // the everyday model every turn starts on before the server decides
    // whether to hand over. Naming the SECONDARY in the composer is a no-op
    // (the server resolves the pair either way), and an unset or stale
    // selection is not a deliberate third-model choice — both mean "the pair".
    // A genuinely chosen third model is left alone.
    useEffect(() => {
        if (!modelPair) return;
        const cur = settings.model;
        const running = combinedModels.filter(m => m.status === 'running').map(m => m.name);
        if ((!cur || cur === modelPair.secondary || !running.includes(cur)) && cur !== modelPair.primary) {
            updateSettings({ model: modelPair.primary });
        }
    }, [modelPair, settings.model, combinedModels]);

    // Get the context size for the selected model
    const selectedModelContextSize = React.useMemo(() => {
        if (!settings.model) return 4096; // Default
        const model = combinedModels.find(m => m.name === settings.model);
        // Check various possible properties for context size
        return model?.contextSize || model?.context_size || model?.ctx_size || model?.maxContextLength || 4096;
    }, [settings.model, combinedModels]);

    // Auto-select first running model if none selected
    useEffect(() => {
        const runningModels = combinedModels.filter(m => m.status === 'running');
        if (!settings.model && runningModels.length > 0) {
            updateSettings({ model: runningModels[0].name });
        } else if (settings.model && runningModels.length > 0) {
            // Check if currently selected model is still running
            const stillRunning = runningModels.some(m => m.name === settings.model);
            if (!stillRunning) {
                // Auto-switch to first available model
                updateSettings({ model: runningModels[0].name });
                showSnackbar(`Model "${settings.model}" stopped. Switched to "${runningModels[0].name}"`, 'info');
            }
        }
    }, [combinedModels, settings.model]);

    // Detect artifacts (code blocks) from assistant messages.
    const artifacts = useMemo(() => extractArtifacts(messages), [messages]);
    const activeConversation = conversations.find(c => c.id === activeConversationId);
    const breadcrumb = activeConversation
        ? ['Chat', activeConversation.title || 'Untitled']
        : ['Chat'];

    // Stable props for ChatMessages: a new element, array or function here on
    // every render re-rendered every message of a long chat.
    const toggleFavoriteRef = useRef(null);
    toggleFavoriteRef.current = handleToggleFavorite;
    const phone = usePhone();
    const getChatStats = () => ({
        messages: messages.length,
        tokens: Math.ceil(
            messages.reduce((sum, m) => sum + (m.content?.length || 0) + (m.reasoning?.length || 0), 0) / 4
        ),
        maxTokens: selectedModelContextSize || 0,
    });
    // Phones show this in the sheet behind the title instead (ChatHeader).
    const convoHeader = useMemo(() => {
        if (!activeConversation || phone) return null;
        const stats = getChatStats();
        return (
            <ConvoHeader
                title={activeConversation.title}
                createdAt={activeConversation.createdAt}
                messageCount={stats.messages}
                estimatedTokens={stats.tokens}
                maxContextTokens={stats.maxTokens}
                favorite={activeConversation.favorite}
                onToggleFavorite={() => toggleFavoriteRef.current(activeConversation.id)}
            />
        );
    }, [activeConversation, messages, selectedModelContextSize, phone]);
    const parallelTurns = useMemo(
        () => queuedMessages.filter(q => q.conversationId === activeConversationId && (q.status === 'starting' || q.status === 'working' || q.status === 'done')),
        [queuedMessages, activeConversationId]
    );
    // One entry per document: its formats and versions are inside it.
    const artifactEntries = useMemo(() => buildEntries(artifacts), [artifacts]);
    const showArtifacts = (tab, id) => {
        if (id) setActiveArtifactId(id);
        setArtifactsRequest(r => ({ tab, n: (r ? r.n : 0) + 1 }));
        setArtifactsOpen(true);
    };
    // A click on a file ({ url }) or a preview ({ source }) in a reply. False
    // when the panel does not have it: the click then opens a new tab.
    const openArtifacts = useCallback(({ url, source }) => {
        const path = (u) => String(u || '').split('?')[0];
        const hit = [...allArtifactsRef.current].reverse().find(a => (url ? path(a.url) === path(url) : a.source === source));
        if (hit) showArtifacts('preview', hit.id);
        return !!hit;
    }, []);
    const toggleArtifacts = () => {
        if (artifactsOpen) setArtifactsOpen(false);
        else if (artifactEntries.length > 1) showArtifacts('list');
        else showArtifacts('preview', openable(artifactEntries[0]).id);
    };
    const [settingsUsed, setSettingsUsed] = useState(false);
    useEffect(() => { if (settingsOpen) setSettingsUsed(true); }, [settingsOpen]);

    // Phones: a swipe to the right anywhere in the chat opens the drawer,
    // unless the finger is on something that scrolls or slides sideways.
    const swipeRef = useRef(null);
    const chatSwipe = phone ? {
        onTouchStart: (e) => {
            swipeRef.current = null;
            // Touches on an open sheet arrive here too (it is drawn elsewhere on the page).
            if (e.touches.length !== 1 || !e.currentTarget.contains(e.target) || e.target.closest('input, textarea, iframe, video, [role="dialog"]')) return;
            for (let el = e.target; el && el !== e.currentTarget; el = el.parentElement) {
                if (el.scrollWidth > el.clientWidth + 2 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return;
            }
            swipeRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
        },
        onTouchEnd: (e) => {
            const g = swipeRef.current;
            swipeRef.current = null;
            if (!g || !e.changedTouches.length) return;
            const dx = (e.changedTouches[0].clientX - g.x) / pageZoom(), dy = Math.abs(e.changedTouches[0].clientY - g.y) / pageZoom();
            const selecting = window.getSelection && String(window.getSelection()).length > 0;
            if (dx > 70 && dy < dx * 0.5 && Date.now() - g.t < 600 && !selecting) setMobileSidebarOpen(true);
        },
    } : {};

    return (
        <div className="flex h-full overflow-hidden" style={{ background: 'var(--bg)' }}>
            {/* Sidebar */}
            <ChatSidebar
                conversations={conversations}
                loadState={chatsState}
                onReload={loadConversations}
                activeConversationId={activeConversationId}
                onSelectConversation={handleSelectConversation}
                onNewConversation={handleNewConversation}
                onDeleteConversation={handleDeleteConversation}
                onRenameConversation={handleRenameConversation}
                onToggleFavorite={handleToggleFavorite}
                isMobileOpen={mobileSidebarOpen}
                onMobileClose={() => setMobileSidebarOpen(false)}
                onOpenSettings={() => setSettingsOpen(true)}
                onLogout={onLogout}
                collapsed={sidebarCollapsed}
                onToggleCollapsed={() => setSidebarCollapsed(c => !c)}
            />

            {/* Main chat area */}
            <div className="flex-1 flex flex-col overflow-hidden" style={{ background: 'var(--bg)', minWidth: 0 }} {...chatSwipe}>
                {/* Header */}
                <ChatHeader
                    onSettingsClick={() => setSettingsOpen(true)}
                    user={user}
                    onLogout={onLogout}
                    sidebarCollapsed={sidebarCollapsed}
                    onOpenSidebar={() => setSidebarCollapsed(false)}
                    onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
                    breadcrumb={breadcrumb}
                    // undefined = the restored chat is not in the list yet
                    chat={activeConversation || (activeConversationId ? undefined : null)}
                    isEmpty={chatIsEmpty && isUnnamed(activeConversation)}
                    getChatStats={getChatStats}
                    onNewConversation={handleNewConversation}
                    onToggleFavorite={handleToggleFavorite}
                    onRenameConversation={handleRenameConversation}
                    onDeleteConversation={handleDeleteConversation}
                    artifactCount={artifactEntries.length}
                    artifactsOpen={artifactsOpen}
                    onToggleArtifacts={artifactEntries.length > 0 ? toggleArtifacts : null}
                />

                {/* One chat box for both: in the middle of an empty chat (on phones
                    at the bottom) and under the messages. It stays mounted, so the
                    text and the cursor survive the first message and a chat whose
                    history arrives late. */}
                <div className={`chat-stage${chatIsEmpty ? ' chat-empty-stage' : ''}`}>
                    {!chatIsEmpty && (
                        <div className={`flex-1 min-h-0 overflow-hidden flex flex-col${slideDown ? ' animate-messages-enter' : ''}`}>
                            <ChatMessages
                                messages={messages}
                                conversationId={activeConversationId}
                                parallelTurns={parallelTurns}
                                isStreaming={isStreaming}
                                onContinue={stableHandleContinue}
                                isLoading={isLoading}
                                chatStyle={settings.chatStyle}
                                chatWidth={settings.chatWidth}
                                messageBorderStrength={settings.messageBorderStrength}
                                onOpenArtifacts={openArtifacts}
                                header={convoHeader}
                            />
                        </div>
                    )}
                    <div className={chatIsEmpty ? 'chat-empty-composer' : `input-area${slideDown ? ' animate-input-slide-down' : ''}`}>
                        <ChatInput
                            onSend={handleSendMessage}
                            onStop={handleStopGeneration}
                            isStreaming={isStreaming}
                            disabled={!settings.model}
                            attachments={attachments}
                            onAddAttachment={addAttachment}
                            onRemoveAttachment={removeAttachment}
                            onClearAllAttachments={clearAttachments}
                            onUploadError={(msg) => showSnackbar(msg, 'error')}
                            systemPrompts={systemPrompts}
                            selectedSystemPromptId={settings.selectedSystemPromptId}
                            onSystemPromptSelect={(id) => updateSettings({ selectedSystemPromptId: id })}
                            messages={messages}
                            maxContextTokens={selectedModelContextSize}
                            models={combinedModels}
                            selectedModel={settings.model}
                            onModelChange={handleModelChange}
                            modelPair={modelPair}
                            modelSpeeds={modelSpeeds}
                            reasoningEffort={settings.reasoningEffort || 'default'}
                            onReasoningEffortChange={(v) => updateSettings({ reasoningEffort: v })}
                            queuedMessages={queuedMessages.filter(q => q.conversationId === activeConversationId && q.status !== 'starting' && q.status !== 'working' && q.status !== 'done')}
                            onQueueMessage={handleQueueMessage}
                            onRemoveQueued={removeQueuedMessage}
                            onSteerNow={isStreaming ? steerQueuedNow : undefined}
                            onSteerLater={steerQueuedLater}
                        />
                    </div>
                </div>
            </div>

            {/* Artifacts side panel — LiveArtifacts adds in-progress streaming
                code and auto-opens, isolating the per-token re-render. */}
            <LiveArtifacts
                messages={messages}
                committed={artifacts}
                open={artifactsOpen}
                setOpen={setArtifactsOpen}
                activeId={activeArtifactId}
                request={artifactsRequest}
                onSelect={setActiveArtifactId}
                listRef={allArtifactsRef}
            />

            <LiveAppPanel />

            {/* Settings drawer */}
            {(settingsOpen || settingsUsed) && <ChatSettings
                open={settingsOpen}
                onClose={() => setSettingsOpen(false)}
                settings={settings}
                onUpdateSettings={updateSettings}
                systemPrompts={systemPrompts}
                onSaveSystemPrompt={handleSaveSystemPrompt}
                onDeleteSystemPrompt={handleDeleteSystemPrompt}
                theme={theme}
                onThemeChange={setTheme}
            />}
        </div>
    );
}
