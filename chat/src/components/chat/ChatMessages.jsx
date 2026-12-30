import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown } from 'lucide-react';
import ChatMessage from './ChatMessage';
import { useChatStore } from '../../stores/useChatStore';
import { usePhone } from '../../utils/overlay';
import { layoutId, textWidthId } from '../../utils/chatLayouts';

/**
 * StreamingMessage — reads streaming content directly from the Zustand store
 * via selectors so that only THIS component re-renders on each token, not the
 * entire ChatContainer → ChatMessages prop chain.
 */
function StreamingMessage({ onOpenArtifacts }) {
    const streamingContent = useChatStore(state => state.streamingContent);
    const streamingReasoning = useChatStore(state => state.streamingReasoning);
    const streamingToolCalls = useChatStore(state => state.streamingToolCalls);
    const streamingStatus = useChatStore(state => state.streamingStatus);
    // Two-model pairing: who is working right now (primary, secondary, or both)
    // and what each is doing. Live for this turn only; nothing persists.
    const streamingHandoff = useChatStore(state => state.streamingHandoff);

    // Map the in-flight tool records to the ToolCallBlock shape so chips can
    // render live alongside streaming content.
    const liveToolCalls = (streamingToolCalls || []).map(tc => {
        // A chip handed over by the server on reconnect is already in the
        // persisted shape — render it as-is.
        if (tc.chip && typeof tc.chip === 'object') {
            // A job list patched onto the record after the reconnect (by chipId)
            // sits on the wrapper, not inside the chip — carry it through.
            return {
                ...tc.chip,
                ...(Array.isArray(tc.assistantJobs) && tc.assistantJobs.length ? { assistantJobs: tc.assistantJobs } : {}),
                ...(Array.isArray(tc.teamBoard) && tc.teamBoard.length ? { teamBoard: tc.teamBoard } : {}),
                ...(Array.isArray(tc.teamGoals) && tc.teamGoals.length ? { teamGoals: tc.teamGoals } : {}),
            };
        }
        let argPreview = '';
        // Parsed args mid-flight too, so the chip's args table renders the
        // structured view (delegate's per-task lines) instead of raw JSON.
        let parsedArgs = null;
        if (tc.arguments) {
            try {
                const args = JSON.parse(tc.arguments);
                parsedArgs = args;
                argPreview = Object.entries(args)
                    .map(([k, v]) => {
                        let s;
                        if (v == null) s = String(v);
                        else if (typeof v === 'string') s = v;
                        else { try { s = JSON.stringify(v); } catch (_) { s = String(v); } }
                        return `${k}: ${s.length > 60 ? s.slice(0, 60) + '…' : s}`;
                    })
                    .join(', ');
            } catch (_) { argPreview = (String(tc.arguments).length > 80 ? String(tc.arguments).slice(0, 80) + '…' : String(tc.arguments)); }
        }
        // Surface link references for web_search / fetch_url live too.
        let sources = null;
        const r = tc.result;
        if (r && typeof r === 'object') {
            const snip = (c) => (typeof c === 'string' ? c.slice(0, 220) : '');
            if (tc.name === 'web') {
                if (Array.isArray(r.results)) {
                    sources = r.results
                        .filter(x => x && typeof x.url === 'string' && /^https?:\/\//.test(x.url))
                        .map(x => ({ url: x.url, title: x.title || '', snippet: x.snippet || snip(x.content) }));
                } else if (Array.isArray(r.pages)) {
                    sources = r.pages
                        .filter(p => p && typeof p.url === 'string' && /^https?:\/\//.test(p.url))
                        .map(p => ({ url: p.url, title: p.title || '', snippet: snip(p.content) }));
                } else if (typeof r.url === 'string' && /^https?:\/\//.test(r.url)) {
                    sources = [{ url: r.url, title: r.title || '', snippet: snip(r.content) }];
                }
            } else if (tc.name === 'web_search' && Array.isArray(r.results)) {
                sources = r.results
                    .filter(x => x && typeof x.url === 'string' && /^https?:\/\//.test(x.url))
                    .map(x => ({ url: x.url, title: x.title || '', snippet: x.snippet || '' }));
            } else if (tc.name === 'fetch_url' && typeof r.url === 'string' && /^https?:\/\//.test(r.url)) {
                sources = [{ url: r.url, title: r.title || '',
                             snippet: typeof r.content === 'string' ? r.content.slice(0, 220) : '' }];
            }
        }
        // Lift rich render specs onto the LIVE chip the same way the committed
        // path (buildNativeChipEntries) does — without these, find_image's
        // imageSpec (and find_video's videoSpec / render_chart's chartSpec /
        // sandbox artifacts) only appeared after the stream finished and the
        // message was committed.
        const tcChartSpec = (r && typeof r === 'object' && r.chartSpec) ? r.chartSpec : null;
        const tcChartSummary = (r && typeof r === 'object' && typeof r.summary === 'string') ? r.summary : '';
        const tcImageSpec = (r && typeof r === 'object' && r.imageSpec && Array.isArray(r.imageSpec.images)) ? r.imageSpec : null;
        const tcVideoSpec = (r && typeof r === 'object' && r.videoSpec && Array.isArray(r.videoSpec.videos)) ? r.videoSpec : null;
        const tcArtifacts = (
            r && typeof r === 'object' && Array.isArray(r._artifacts)
                ? r._artifacts
                    .filter(a => a && typeof a === 'object' && typeof a.url === 'string' && typeof a.name === 'string')
                    .map(a => ({ name: a.name, size: a.size, url: a.url, runId: a.runId }))
                : null
        );
        return {
            type: 'native_tool_call',
            label: tc.name,
            purpose: tc.purpose || undefined,
            query: argPreview,
            args: parsedArgs || undefined,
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
            // Which model made this call — paired turns only, so a
            // single-model chat shows no attribution on the chip.
            model: tc.model || undefined,
            // Narration/answer split key (see splitNarration).
            contentOffset: Number.isFinite(tc.contentOffset) ? tc.contentOffset : undefined,
            // ask_assistant: the jobs THIS chip dispatched (patched per chipId).
            assistantJobs: Array.isArray(tc.assistantJobs) && tc.assistantJobs.length ? tc.assistantJobs : undefined,
            // The team board (who found what), on the turn's dispatch chip.
            teamBoard: Array.isArray(tc.teamBoard) && tc.teamBoard.length ? tc.teamBoard : undefined,
            teamGoals: Array.isArray(tc.teamGoals) && tc.teamGoals.length ? tc.teamGoals : undefined,
            // delegate: live worker-agent progress (delegate_progress frames)
            // and, once the result is in, each agent's compact outcome.
            agents: Array.isArray(tc.agents) && tc.agents.length ? tc.agents : undefined,
            liveApp: tc.liveApp || (r && typeof r === 'object' && r.liveApp) || undefined,
            argusSpec: tc.argusSpec || (r && typeof r === 'object' && r.argusSpec) || undefined,
            browserAgent: tc.browserAgent || (r && typeof r === 'object' && r.browserAgent) || undefined,
            agentResults: (tc.name === 'delegate' && r && typeof r === 'object' && Array.isArray(r.results))
                ? r.results.slice(0, 8).map(x => ({
                    name: x && x.name, status: x && x.status, model: x && x.model, calls: x && x.toolCalls, seconds: x && x.seconds,
                    tools: Array.isArray(x && x.tools) ? x.tools.slice(0, 12) : [],
                    answerChars: x && typeof x.answer === 'string' ? x.answer.length : undefined,
                    review: x && x.review ? { verdict: x.review.verdict, edited: !!x.review.edited, issues: Array.isArray(x.review.issues) ? x.review.issues.length : 0 } : undefined,
                }))
                : undefined,
        };
    });

    // The background jobs the lead handed back ride on the ask_assistant chip
    // that dispatched them — live, and then on the saved message. The frames
    // are cumulative for the turn, so the newest such chip carries the list.
    const liveJobs = (streamingHandoff && Array.isArray(streamingHandoff.jobs)) ? streamingHandoff.jobs : [];
    const anyChipHasJobs = liveToolCalls.some(c => c && c.label === 'ask_assistant' && c.assistantJobs);
    if (liveJobs.length && !anyChipHasJobs) {
        for (let i = liveToolCalls.length - 1; i >= 0; i--) {
            if (liveToolCalls[i] && liveToolCalls[i].label === 'ask_assistant') {
                liveToolCalls[i] = { ...liveToolCalls[i], assistantJobs: liveJobs };
                break;
            }
        }
    }

    return (
        <ChatMessage
            key="streaming-message"
            role="assistant"
            content={streamingContent}
            reasoning={streamingReasoning}
            isStreaming={true}
            streamingContent={streamingContent}
            streamingReasoning={streamingReasoning}
            toolCalls={liveToolCalls.length ? liveToolCalls : undefined}
            onOpenArtifacts={onOpenArtifacts}
            streamingStatus={streamingStatus}
            handoff={streamingHandoff}
            modelName={assistantLabel({
                answeredBy: streamingHandoff && (streamingHandoff.lead || streamingHandoff.primary),
            })}
            modelTitle={(streamingHandoff && streamingHandoff.phase === 'solo' && streamingHandoff.reason)
                ? `Answered without handing over — ${streamingHandoff.reason}`
                : undefined}
            assistedBy={(streamingHandoff && streamingHandoff.phase === 'lead')
                ? (streamingHandoff.assistant || streamingHandoff.helper || undefined)
                : undefined}
        />
    );
}

// The bubble's name in the meta row. With two models paired it names the one
// that WROTE this answer, so the transcript is never anonymous about which
// model did the work; with a single model it returns undefined and the bubble
// reads "Assistant" exactly as before.
function assistantLabel(message) {
    if (!message) return undefined;
    const parts = [];
    if (message.parallel) parts.push('parallel');
    if (message.answeredBy) parts.push(message.answeredBy);
    return parts.length ? `Assistant · ${parts.join(' · ')}` : undefined;
}

/**
 * ChatMessages - Scrollable message list with auto-scroll (Tailwind)
 *
 * Wrapped in React.memo — only re-renders when messages, isStreaming, or
 * layout props change. Streaming content updates bypass this component
 * entirely (StreamingMessage reads from the store directly).
 */
// A parallel (sidecar) reply in flight: the user's message plus a live
// assistant bubble fed by the poll — its own response window, so a second
// question on a free slot streams next to the first instead of hiding in a
// composer pill. Committed into `messages` in order once the first reply lands.
function ParallelTurn({ turn }) {
    const running = Array.isArray(turn.runningToolCalls) ? turn.runningToolCalls : [];
    // Smooth reveal: the poll delivers text in ~600 ms lumps; reveal the
    // backlog a slice per animation frame (same feel as the foreground
    // bubble's pump) so the second window reads as streaming, not jumping.
    const targetText = (turn.status === 'done' && turn.result) ? (turn.result.content || '') : (turn.partial || '');
    const [shown, setShown] = useState(turn.status === 'done' ? targetText : '');
    const shownRef = useRef(shown);
    const targetRef = useRef(targetText);
    targetRef.current = targetText;
    useEffect(() => {
        if (turn.status === 'done') { shownRef.current = targetText; setShown(targetText); return undefined; }
        let raf = 0;
        let cancelled = false;
        const step = () => {
            if (cancelled) return;
            const target = targetRef.current;
            const cur = shownRef.current;
            if (!target.startsWith(cur)) { shownRef.current = target; setShown(target); }
            else if (cur.length < target.length) {
                const backlog = target.length - cur.length;
                // ~12% of the backlog per frame, at least 2 chars, at most 40 —
                // finishes a 600 ms lump in ~40 frames without racing ahead.
                const take = Math.max(2, Math.min(40, Math.ceil(backlog * 0.12)));
                const next = target.slice(0, cur.length + take);
                shownRef.current = next; setShown(next);
            }
            raf = requestAnimationFrame(step);
        };
        raf = requestAnimationFrame(step);
        return () => { cancelled = true; cancelAnimationFrame(raf); };
    }, [turn.status, turn.status === 'done' ? targetText : '']);
    const done = Array.isArray(turn.toolChips) ? turn.toolChips : [];
    const liveToolCalls = [
        ...done.map(c => ({ ...c })),
        ...running.map(rc => ({
            type: 'native_tool_call',
            label: rc.name || 'tool',
            purpose: rc.purpose || undefined,
            query: typeof rc.arguments === 'string' ? rc.arguments.slice(0, 80) : '',
            startedAt: rc.startedAt,
            status: 'partial',
        })),
    ];
    const content = turn.status === 'done' ? targetText : shown;
    const isLive = turn.status !== 'done';
    const statusText = turn.status === 'done'
        ? 'Finished — will be placed after the current reply'
        : (turn.progress ? `In parallel — ${turn.progress}` : 'In parallel — starting');
    return (
        <div className="parallel-turn">
            <ChatMessage
                key={`${turn.id}-user`}
                id={`${turn.id}-user`}
                role="user"
                content={turn.content}
                attachments={turn.userMessage && turn.userMessage.attachments}
                timestamp={turn.userMessage && turn.userMessage.timestamp}
                isStreaming={false}
            />
            <ChatMessage
                key={`${turn.id}-assistant`}
                role="assistant"
                modelName="Assistant · parallel"
                content={content}
                isStreaming={isLive}
                streamingContent={content}
                toolCalls={liveToolCalls.length ? liveToolCalls : undefined}
                streamingStatus={{ text: statusText }}
                responseTime={turn.status === 'done' && turn.result ? turn.result.responseTime : undefined}
            />
            {!isLive && (
                <div className="parallel-turn-note">{statusText}</div>
            )}
        </div>
    );
}

const ChatMessages = React.memo(function ChatMessages({
    messages,
    isStreaming,
    parallelTurns = [],
    onContinue,
    isLoading,
    chatStyle,
    chatWidth,
    messageBorderStrength = 10,
    header,
    onOpenArtifacts,
    conversationId,
}) {
    const messagesEndRef = useRef(null);
    const containerRef = useRef(null);
    const columnRef = useRef(null);
    const [userHasScrolled, setUserHasScrolled] = useState(false);
    const phone = usePhone();
    const [awayFromEnd, setAwayFromEnd] = useState(false);
    const landUntilRef = useRef(0);   // a chat just opened: hold its end in view until then
    const followRef = useRef(false);  // "Latest" was tapped while a reply streams
    const prevMessagesLengthRef = useRef(messages.length);
    const prevStreamingRef = useRef(isStreaming);
    // Replies that were streamed here are on screen already; their saved copies
    // must not fade in once more, not now and not when a later reply ends.
    const streamedRef = useRef(new Set());
    if (prevStreamingRef.current && !isStreaming && messages.length) streamedRef.current.add(messages[messages.length - 1].id);

    // Track if user manually scrolled up
    const handleScroll = () => {
        if (!containerRef.current) return;
        const { scrollTop, scrollHeight, clientHeight } = containerRef.current;
        const isNearBottom = scrollHeight - scrollTop - clientHeight < 100;
        setUserHasScrolled(!isNearBottom);
        if (phone) setAwayFromEnd(scrollHeight - scrollTop - clientHeight > 320);
    };
    const toEnd = () => { const el = containerRef.current; if (el) el.scrollTop = el.scrollHeight; };
    const letGo = () => { landUntilRef.current = 0; followRef.current = false; };

    // Opening a chat lands on its latest message. Nothing did this before: two
    // chats of equal length kept the old scroll offset, and a scrolled-up one
    // passed its "user has scrolled" state on to the next.
    const shownChatRef = useRef(null);
    useLayoutEffect(() => {
        if (shownChatRef.current !== conversationId) {
            shownChatRef.current = conversationId;
            followRef.current = false;
            landUntilRef.current = Date.now() + 2500;
            setUserHasScrolled(false);
            setAwayFromEnd(false);
        }
        if (Date.now() < landUntilRef.current && !isStreaming) toEnd();
    }, [conversationId, messages]);

    // Late layout (pictures, charts, off-screen messages getting their real
    // height) must not push the end away again.
    useEffect(() => {
        const col = columnRef.current;
        if (!col || typeof ResizeObserver === 'undefined') return undefined;
        const ro = new ResizeObserver(() => {
            if ((Date.now() < landUntilRef.current && !isStreaming) || followRef.current) toEnd();
            else if (phone && containerRef.current) {
                const { scrollTop, scrollHeight, clientHeight } = containerRef.current;
                setAwayFromEnd(scrollHeight - scrollTop - clientHeight > 320);
            }
        });
        ro.observe(col);
        return () => ro.disconnect();
    }, [phone, isStreaming, conversationId, messages.length > 0]);

    // The chat box growing, or the keyboard opening, takes height from the
    // thread: whoever was at its end stays there.
    const hasThread = messages.length > 0 || isStreaming;
    useEffect(() => {
        const el = containerRef.current;
        if (!el || typeof ResizeObserver === 'undefined') return undefined;
        let height = el.clientHeight;
        const ro = new ResizeObserver(() => {
            const lost = height - el.clientHeight;
            if (lost > 0 && el.scrollHeight - el.scrollTop - height < 100) el.scrollTop += lost;
            height = el.clientHeight;
        });
        ro.observe(el);
        return () => ro.disconnect();
    }, [hasThread]);

    // Auto-scroll only when:
    // 1. New message is added (messages.length increases)
    // 2. Streaming just started
    // 3. User hasn't manually scrolled up
    useEffect(() => {
        const messagesLengthChanged = messages.length !== prevMessagesLengthRef.current;
        const streamingJustStarted = isStreaming && !prevStreamingRef.current;

        if ((messagesLengthChanged || streamingJustStarted) && !userHasScrolled && (isStreaming || Date.now() >= landUntilRef.current)) {
            if (messagesEndRef.current) {
                messagesEndRef.current.scrollIntoView({ behavior: 'smooth' });
            }
        }

        prevMessagesLengthRef.current = messages.length;
        prevStreamingRef.current = isStreaming;
    }, [messages.length, isStreaming, userHasScrolled, parallelTurns.length]);

    // Reset scroll tracking when streaming ends
    useEffect(() => {
        if (!isStreaming) {
            setUserHasScrolled(false);
            followRef.current = false;
        }
    }, [isStreaming]);

    // Empty state handled by ChatContainer for centered layout
    if (messages.length === 0 && !isStreaming) {
        return null;
    }

    const list = (
        <div
            ref={containerRef}
            onScroll={handleScroll}
            onWheel={letGo}
            onTouchMove={letGo}
            onPointerDown={letGo}
            className="messages-scroll flex-1 overflow-y-auto"
            data-layout={layoutId(chatStyle)}
            data-width={textWidthId(chatWidth)}
            style={{ '--message-border-opacity': (messageBorderStrength ?? 10) / 100 }}
        >
            <div ref={columnRef} className={`messages-column${messages.length > 30 ? ' is-long' : ''}`}>
            {header}
            {messages.map((message, index) => (
                <ChatMessage
                    key={message.id || `msg-${index}-${message.timestamp || index}`}
                    id={message.id}
                    role={message.role}
                    content={message.content}
                    reasoning={message.reasoning}
                    timestamp={message.timestamp}
                    attachments={message.attachments}
                    isStreaming={false}
                    responseTime={message.responseTime}
                    tokenCount={message.tokenCount}
                    needsContinuation={message.needsContinuation}
                    isPartial={message.isPartial}
                    toolCalls={message.toolCalls}
                    modelName={assistantLabel(message)}
                    assistedBy={message.assistedBy}
                    review={message.review}
                    searchResults={message.searchResults}
                    onContinue={onContinue}
                    // Only a cut-off reply shows a button that depends on it; passed
                    // to all, every send re-rendered every message.
                    isLoading={(message.needsContinuation || message.isPartial) ? isLoading : false}
                    onOpenArtifacts={onOpenArtifacts}
                    steered={!!message.steered}
                    canHandOff
                    // The newest answer keeps its row of actions on screen.
                    isLast={index === messages.length - 1 && !isStreaming}
                    noFade={!!message.steered || streamedRef.current.has(message.id)}
                />
            ))}

            {/* Streaming message — reads content from store directly */}
            {isStreaming && <StreamingMessage onOpenArtifacts={onOpenArtifacts} />}

            {/* Parallel replies in flight — each gets its own live window */}
            {parallelTurns.map(turn => <ParallelTurn key={turn.id} turn={turn} />)}
            </div>
            <div ref={messagesEndRef} />
        </div>
    );
    if (!phone) return list;
    return (
        <div className="messages-stage">
            {list}
            {awayFromEnd && (
                <button
                    type="button"
                    className="jump-latest tap"
                    onClick={() => { followRef.current = !!isStreaming; toEnd(); }}
                    aria-label="Jump to the latest message"
                >
                    <ArrowDown strokeWidth={2} /><span>Latest</span>
                </button>
            )}
        </div>
    );
});

export default ChatMessages;
