import React, { useState, useRef, useCallback, useEffect, useLayoutEffect, useMemo } from 'react';
import {
    AlertTriangle,
    ArrowUp,
    Check,
    ChevronDown,
    Clock,
    CornerDownRight,
    File as FileIcon,
    FileArchive,
    FileCode,
    FileSpreadsheet,
    FileText,
    Gauge,
    Image as ImageIcon,
    Loader2,
    Paperclip,
    Upload,
    UserRound,
    X,
} from 'lucide-react';
import Sheet from '../Sheet';
import { isAttachmentPreviewable } from '../../utils/attachments';
import { usePhone, useOverlay, matches, TOUCH_QUERY } from '../../utils/overlay';
import { pageZoom } from '../../utils/viewport';
import { lazyPart } from '../../utils/lazyPart';
import { useToast } from '../Toast';
import { ArgusMark } from '../argus/bits';
import { sendTextToArgus } from '../../utils/argusSend';
import { useChatStore } from '../../stores/useChatStore';
import { modelCopyLabel } from '../../utils/modelDisplayName';
const FilePreviewModal = lazyPart(() => import(/* webpackChunkName: "file-preview" */ './FilePreviewModal'));

const EFFORT_LEVELS = [
    { id: 'default', label: 'Default', desc: "The model's own setting" },
    { id: 'off',     label: 'Off',     desc: 'Answers right away, without thinking' },
    { id: 'low',     label: 'Low',     desc: 'Thinks briefly, quickest' },
    { id: 'medium',  label: 'Medium',  desc: 'Between speed and care' },
    { id: 'high',    label: 'High',    desc: 'Thinks longer, for hard questions' },
    { id: 'xhigh',   label: 'X-High',  desc: 'Thinks the longest, slowest' },
];
const effortLabel = (id) => (EFFORT_LEVELS.find(l => l.id === id) || { label: id }).label;
const EFFORT_SUPPORT_NOTE = {
    native: 'This model has effort levels of its own.',
    template: 'This model has effort levels of its own.',
    toggle: 'This model can only switch thinking on or off. The level limits how long it thinks.',
    hint: 'This model has no effort setting, so it is asked for it in words.',
};
const BACKENDS = { llamacpp: 'llama.cpp', sglang: 'SGLang', strata: 'Strata', vllm: 'vLLM', image: 'Makes pictures' };

const FILE_ICONS = [
    [/\.(png|jpe?g|gif|webp|svg|bmp|ico|tiff?|heic)$/i, ImageIcon],
    [/\.(zip|tar|gz|tgz|7z|rar|bz2|xz|zst)$/i, FileArchive],
    [/\.(csv|tsv|xlsx?|ods)$/i, FileSpreadsheet],
    [/\.([jt]sx?|mjs|py|java|go|rs|c|cpp|h|hpp|cs|rb|php|swift|kt|scala|sh|bash|zsh|ps1|sql|json|ya?ml|xml|toml|ini|env|html?|css)$/i, FileCode],
    [/\.(pdf|docx?|txt|md|rtf|log|eml|msg)$/i, FileText],
];
const fileIcon = (name) => (FILE_ICONS.find(([re]) => re.test(name)) || [null, FileIcon])[1];

const fileSize = (n) => {
    if (typeof n !== 'number') return '';
    return n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
};
const scrollToEnd = (el) => { if (el) el.scrollTo({ left: el.scrollWidth, top: el.scrollHeight }); };
const inThousands = (n) => (n < 1000 ? String(n) : `${(n / 1000).toFixed(n < 9950 ? 1 : 0)}k`);

// The list above the chips. Escape closes it, Tab stays inside, the focus goes
// back to the chip: all from useOverlay. Arrow keys move between the rows.
function Popover({ side, title, onClose, children }) {
    const ref = useRef(null);
    useOverlay(true, onClose, ref);
    useLayoutEffect(() => {
        const bar = document.querySelector('.app-toolbar');
        const top = bar ? bar.getBoundingClientRect().bottom : 0;
        const room = (ref.current.offsetParent.getBoundingClientRect().top - top) / pageZoom() - 16;
        ref.current.style.setProperty('--room', `${Math.round(room)}px`);
    }, []);
    const rows = () => [...ref.current.querySelectorAll('.composer-opt')];
    useEffect(() => {
        const at = rows().find(r => r.getAttribute('aria-checked') === 'true') || rows()[0];
        if (!at) return;
        at.focus({ preventScroll: true });
        at.scrollIntoView({ block: 'nearest' });
    }, []);
    const onKeyDown = (e) => {
        const list = rows();
        const i = list.indexOf(document.activeElement);
        const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: list.length - 1 }[e.key];
        if (to === undefined || !list.length) return;
        e.preventDefault();
        list[(to + list.length) % list.length].focus();
    };
    // The highlight follows the mouse, but only one that really moves: a list
    // that opens or scrolls under a resting mouse sends the same events.
    const mouse = useRef(null);
    const onPointerMove = (e) => {
        const at = `${e.clientX},${e.clientY}`;
        const moved = mouse.current !== null && mouse.current !== at;
        mouse.current = at;
        if (moved && e.pointerType === 'mouse') e.target.closest('.composer-opt')?.focus({ preventScroll: true });
    };
    return (
        <div ref={ref} className={`composer-popover is-${side}`} onKeyDown={onKeyDown} onPointerMove={onPointerMove}>
            <div className="composer-popover-title" aria-hidden="true">{title}</div>
            {children}
        </div>
    );
}

// A long list in the bottom sheet opens at the chosen row.
const showChosen = (list) => {
    const row = list?.querySelector('[aria-checked="true"]');
    const body = list?.closest('.sheet-body');
    if (!row || !body) return;
    const below = (row.getBoundingClientRect().bottom - body.getBoundingClientRect().bottom) / pageZoom();
    if (below > 0) body.scrollTop = below + 60;
};

// A chip and the list it opens: a popover, on phones the bottom sheet.
function Picker({ kind, side, icon, label, badge, isSet, title, ariaLabel, hint, disabled, open, onToggle, onClose, note, children }) {
    const phone = usePhone();
    const ref = useRef(null);
    useEffect(() => {
        if (!open || phone) return undefined; // the sheet has its own scrim
        const away = (e) => { if (!ref.current.contains(e.target)) onClose(); };
        document.addEventListener('pointerdown', away);
        return () => document.removeEventListener('pointerdown', away);
    }, [open, phone, onClose]);
    const list = (
        <>
            <div className="composer-opts" role="menu" aria-label={title} ref={showChosen}>{children}</div>
            {note}
        </>
    );
    return (
        <div className={`composer-chip-anchor is-${kind}`} ref={ref}>
            <button
                type="button"
                className={`composer-chip composer-chip-${kind} tap${isSet ? ' is-set' : ''}`}
                onClick={onToggle}
                disabled={disabled}
                aria-label={ariaLabel}
                aria-haspopup={phone ? 'dialog' : 'menu'}
                aria-expanded={open}
                title={hint}
            >
                {icon}
                <span className="composer-chip-label">{label}</span>
                {badge}
                <ChevronDown className="composer-chip-caret" strokeWidth={2} aria-hidden="true" />
            </button>
            {phone
                ? <Sheet open={open} onClose={onClose} title={title}>{list}</Sheet>
                : open && <Popover side={side} title={title} onClose={onClose}>{list}</Popover>}
        </div>
    );
}

// One row of a picker: the name, quiet lines below it, a tick on the chosen one.
function Option({ checked, onPick, label, tag, tagTitle, lines = [] }) {
    return (
        <button type="button" role="menuitemradio" aria-checked={checked} className="composer-opt" onClick={onPick}>
            <span className="composer-opt-text">
                <span className="composer-opt-label">
                    <span>{label}</span>
                    {tag && <span className="composer-opt-tag" title={tagTitle}>{tag}</span>}
                </span>
                {lines.filter(Boolean).map((line, i) => <span key={i} className="composer-opt-desc">{line}</span>)}
            </span>
            {checked && <Check className="composer-opt-tick" strokeWidth={2.25} aria-hidden="true" />}
        </button>
    );
}

// How much of the model's context this chat fills: a ring in the row, the full
// numbers on hover, focus or tap.
const ContextMeter = React.memo(function ContextMeter({ used, max, count }) {
    const [open, setOpen] = useState(false);
    const ref = useRef(null);
    useEffect(() => {
        if (!open) return undefined;
        const away = (e) => { if (!ref.current.contains(e.target)) setOpen(false); };
        document.addEventListener('pointerdown', away);
        return () => document.removeEventListener('pointerdown', away);
    }, [open]);
    const percent = Math.min(100, (used / max) * 100);
    const shown = Math.round(percent);
    const state = percent > 90 ? ' is-high is-full' : percent > 70 ? ' is-high' : '';
    const numbers = `About ${inThousands(used)} of ${inThousands(max)} tokens`;
    const chat = `${count} message${count === 1 ? '' : 's'}`;
    return (
        <div className="composer-chip-anchor is-context" ref={ref}>
            <button
                type="button"
                className={`composer-ctx tap${state}`}
                aria-label={`Context ${shown}% full. ${numbers}, ${chat}`}
                aria-expanded={open}
                onClick={() => setOpen(o => !o)}
                onBlur={() => setOpen(false)}
            >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                    <circle className="is-track" cx="8" cy="8" r="6.25" />
                    <circle className="is-value" cx="8" cy="8" r="6.25" pathLength="100" strokeDasharray={`${percent} 100`} />
                </svg>
                <span>{shown}%</span>
            </button>
            <div className="composer-tip" aria-hidden="true">
                <strong>Context {shown}% full</strong>
                <span>{numbers}</span>
                <span>{chat}</span>
                {state && <span>When it is full, the oldest messages are left out.</span>}
            </div>
        </div>
    );
});

// Typed while a reply is running. "steering": the reply reads it at its next
// step. "queued": it goes out when the reply is finished.
const WAITING = {
    sending: { Icon: Loader2, text: 'Sending…' },
    steering: { Icon: CornerDownRight, text: 'Will be read at the next step', short: 'Read at the next step' },
    queued: { Icon: Clock, text: 'After this reply' },
};
function WaitingMessage({ item, phone, onNow, onLater, onRemove }) {
    const [full, setFull] = useState(false);
    const status = WAITING[item.status] ? item.status : 'queued';
    const { Icon, text, short } = WAITING[status];
    const files = item.attachments?.length || 0;
    const state = [item.note || (phone && short) || text, files > 0 && `${files} file${files === 1 ? '' : 's'}`].filter(Boolean).join(' · ');
    return (
        <div role="listitem" className={`composer-waiting is-${status}${full ? ' is-full' : ''}`}>
            <Icon className={status === 'sending' ? 'animate-spin' : undefined} strokeWidth={2} aria-hidden="true" />
            <button type="button" className="composer-waiting-text" onClick={() => setFull(f => !f)} aria-expanded={full} title={full ? 'Show one line' : 'Show the whole message'}>
                <span className="composer-waiting-message">{item.content || 'Files only'}</span>
                <span className="composer-waiting-state">{state}</span>
            </button>
            {status !== 'sending' && onNow && (
                <button type="button" className="composer-waiting-act tap" onClick={() => onNow(item.id)} title="Interrupt the reply and read this now">Now</button>
            )}
            {status === 'steering' && onLater && (
                <button type="button" className="composer-waiting-act tap" onClick={() => onLater(item.id)} aria-label={phone ? 'Later, after this reply' : undefined} title="Wait until the reply is finished">{phone ? 'Later' : 'After this reply'}</button>
            )}
            {onRemove && (
                <button type="button" className="composer-x tap" onClick={() => onRemove(item.id)} aria-label="Remove queued message" title="Remove, it is not sent"><X strokeWidth={2} /></button>
            )}
        </div>
    );
}

// A picture shows itself; any other file an icon, its name and size. The name
// is cut before the ending, which says what the file is.
function AttachedFile({ att, onOpen, onRemove }) {
    const dot = att.filename.lastIndexOf('.');
    const ending = dot > 0 && att.filename.length - dot <= 6 ? att.filename.slice(dot) : '';
    const pasted = /^pasted-text-\d{4}-/.test(att.filename);
    const Icon = att.type === 'archive' ? FileArchive : fileIcon(att.filename);
    const isPicture = att.type === 'image' && !!att.dataUrl;
    const size = fileSize(att.size);
    const tokens = att.estimatedTokens || (att.charCount ? Math.ceil(att.charCount / 4) : 0);
    const facts = [att.filename, size, tokens && `about ${tokens.toLocaleString()} tokens`,
        att.requiresChunking && `read in ${att.totalChunks || 'several'} parts`,
        att.type === 'archive' && 'the model unpacks it when it needs it'].filter(Boolean).join(' · ');
    const body = isPicture ? <img src={att.dataUrl} alt="" /> : (
        <>
            <span className="composer-file-icon"><Icon strokeWidth={1.75} /></span>
            <span className="composer-file-text">
                <span className="composer-file-name">
                    <span>{pasted ? 'Pasted text' : att.filename.slice(0, att.filename.length - ending.length)}</span>
                    {!pasted && ending}
                </span>
                <span className="composer-file-meta">
                    {[ending.slice(1).toUpperCase(), size, att.requiresChunking && 'large'].filter(Boolean).join(' · ')}
                </span>
            </span>
        </>
    );
    return (
        <div className={`composer-file${isPicture ? ' is-picture' : ''}`} role="listitem">
            {isAttachmentPreviewable(att)
                ? <button type="button" className="composer-file-open" onClick={onOpen} title={facts} aria-label={`Preview ${att.filename}`}>{body}</button>
                : <span className="composer-file-open" title={facts}>{body}</span>}
            <button type="button" className="composer-x tap" onClick={onRemove} aria-label={`Remove ${att.filename}`} title="Remove"><X strokeWidth={2} /></button>
        </div>
    );
}

// On its way to the server, or refused by it: that stays until it is closed.
function UploadingFile({ file, onRemove }) {
    return (
        <div className={`composer-file ${file.error ? 'is-failed' : 'is-busy'}`} role="listitem" title={file.error || undefined}>
            <span className="composer-file-open">
                <span className="composer-file-icon">
                    {file.error ? <AlertTriangle strokeWidth={1.75} /> : <Loader2 className="animate-spin" strokeWidth={2} />}
                </span>
                <span className="composer-file-text">
                    <span className="composer-file-name"><span>{file.filename}</span></span>
                    <span className="composer-file-meta">{file.error ? `Not uploaded: ${file.error}` : `Uploading ${fileSize(file.size)}`}</span>
                </span>
            </span>
            {file.error && <button type="button" className="composer-x tap" onClick={onRemove} aria-label={`Remove ${file.filename}`} title="Remove"><X strokeWidth={2} /></button>}
        </div>
    );
}

export default function ChatInput({
    onSend,
    onStop,
    isStreaming,
    disabled,
    attachments = [],
    onAddAttachment,
    onRemoveAttachment,
    onClearAllAttachments,
    onUploadError,
    systemPrompts = [],
    selectedSystemPromptId,
    onSystemPromptSelect,
    messages = [],
    maxContextTokens = 4096,
    models = [],
    selectedModel,
    onModelChange,
    // The configured two-model pair ({primary, secondary, mode}) or null. The
    // PRIMARY is the everyday model the turn starts on; the SECONDARY takes
    // over when the ask is substantial. The server resolves the pair whenever
    // the request names either member, so the picker offers it as ONE entry
    // whose composer model is the primary.
    modelPair = null,
    // name -> measured tokens/sec, for the picker rows.
    modelSpeeds = {},
    reasoningEffort = 'default',
    onReasoningEffortChange,
    // Follow-ups typed while a reply is running: {id, content, attachments,
    // status: 'sending' | 'steering' | 'queued', note}.
    queuedMessages = [],
    onQueueMessage,
    onRemoveQueued,
    onSteerNow,
    onSteerLater,
}) {
    const phone = usePhone();
    const [message, setMessage] = useState('');
    const [isWindowDrag, setIsWindowDrag] = useState(false);
    const [uploads, setUploads] = useState([]);
    const [menu, setMenu] = useState(null); // 'persona' | 'model' | 'effort': one at a time
    const [previewAttachment, setPreviewAttachment] = useState(null);
    const fileInputRef = useRef(null);
    const textareaRef = useRef(null);
    const filesRef = useRef(null);
    const waitingRef = useRef(null);
    const closeMenu = useCallback(() => setMenu(null), []);
    const toggleMenu = (kind) => setMenu(open => (open === kind ? null : kind));

    const runningModels = Array.isArray(models) ? models.filter(m => m.status === 'running') : [];
    // A pair is "selected" when the composer is on its primary — the model the
    // request carries and the one every turn starts on.
    const pairSelected = !!(modelPair && selectedModel === modelPair.primary);
    // The pair's two members are NOT offered individually: picking either one
    // would still run the pair, so listing them would be a lie.
    const soloModels = modelPair
        ? runningModels.filter(m => m.name !== modelPair.primary && m.name !== modelPair.secondary)
        : runningModels;
    const speedOf = (name) => {
        const v = modelSpeeds && modelSpeeds[name];
        return v ? `${Math.round(v)} tok/s` : '';
    };
    const pairSpeed = modelPair && [modelPair.primary, modelPair.secondary].map(speedOf).filter(Boolean).join(' and ');
    const selectedModelData = Array.isArray(models) ? models.find(m => m.name === selectedModel) : null;
    const modelState = { running: 'is-on', loading: 'is-starting', starting: 'is-starting', unhealthy: 'is-bad', error: 'is-bad' }[selectedModelData?.status] || '';
    const noModel = runningModels.length === 0 && (disabled || models.length > 0);
    const effortIsSet = EFFORT_LEVELS.some(l => l.id === reasoningEffort) && reasoningEffort !== 'default';
    const effort = effortIsSet ? reasoningEffort : 'default';
    // Levels the model's own chat template offers (Qwen4: xhigh/high/low/off).
    // A level it lacks is sent as the nearest one it has.
    const effortModelLevels = Array.isArray(selectedModelData?.effortLevels) ? selectedModelData.effortLevels : null;
    const effortNotes = [
        effortModelLevels
            ? `This model knows ${effortModelLevels.map(effortLabel).join(', ')}. Any other level uses the nearest one.`
            : EFFORT_SUPPORT_NOTE[selectedModelData?.effortSupport],
        selectedModelData?.thinkingLoadedOff && 'Thinking is off for this model. Any level from Low up turns it on for your message.',
    ].filter(Boolean);
    const persona = systemPrompts.find(p => p.id === selectedSystemPromptId);

    const historyChars = useMemo(
        () => messages.reduce((sum, m) => sum + (m.content || '').length + (m.reasoning || '').length, 0),
        [messages]
    );
    const usedTokens = Math.ceil((historyChars + message.length + (persona?.content || '').length
        + attachments.reduce((sum, a) => sum + (a.content || '').length, 0)) / 4);
    // Only a running model's context size is known; a picture model has none.
    const showMeter = maxContextTokens > 0 && usedTokens >= maxContextTokens / 100
        && selectedModelData?.status === 'running' && selectedModelData.backend !== 'image';

    useEffect(() => {
        // Drag-state tracking. A dragenter/dragleave COUNTER drifts: the
        // overlay itself mounts under the cursor and fires an extra dragenter,
        // and Escape / dropping onto browser chrome or another window never
        // sends the balancing dragleave — so the "Drop file to upload" box
        // stayed up after the user decided not to upload (user-reported).
        // Instead: while a drag is in progress the browser fires dragover
        // continuously (every ~50-350 ms — Chrome's STATIONARY-cursor cadence
        // is ~350 ms), so a WATCHDOG that clears the state when no dragover
        // has arrived recently is the reliable signal. The idle window must
        // be several times that cadence: at 300 ms the overlay cleared and
        // re-appeared on every stationary tick (user-reported flicker).
        const DRAG_IDLE_MS = 1500;
        let idleTimer = null;
        const clearDrag = () => {
            if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
            setIsWindowDrag(false);
        };
        const armWatchdog = () => {
            if (idleTimer) clearTimeout(idleTimer);
            idleTimer = setTimeout(clearDrag, DRAG_IDLE_MS);
        };
        const isFileDrag = (e) => {
            const types = e.dataTransfer?.types;
            if (!types) return false;
            return Array.from(types).includes('Files');
        };
        const handleWindowDragEnter = (e) => {
            e.preventDefault();
            if (isFileDrag(e)) {
                setIsWindowDrag(true);
                armWatchdog();
            }
        };
        const handleWindowDragLeave = (e) => {
            e.preventDefault();
            // Leaving the document entirely (Chrome/Firefox report no
            // relatedTarget and a 0,0 position) — clear right away rather
            // than waiting for the watchdog.
            if (!e.relatedTarget && (e.clientX <= 0 || e.clientY <= 0 ||
                e.clientX >= window.innerWidth || e.clientY >= window.innerHeight)) {
                clearDrag();
            }
        };
        const handleWindowDragOver = (e) => {
            e.preventDefault();
            if (isFileDrag(e)) armWatchdog();
        };
        const handleWindowDrop = (e) => { e.preventDefault(); clearDrag(); };
        // dragend fires on the source for in-page drags; Escape ends the
        // drag without any dragleave in some browsers — a keydown covers it.
        const handleKeyDown = (e) => { if (e.key === 'Escape') clearDrag(); };
        const handleBlur = () => clearDrag();
        window.addEventListener('dragenter', handleWindowDragEnter);
        window.addEventListener('dragleave', handleWindowDragLeave);
        window.addEventListener('dragover', handleWindowDragOver);
        window.addEventListener('drop', handleWindowDrop);
        window.addEventListener('dragend', clearDrag);
        window.addEventListener('keydown', handleKeyDown);
        window.addEventListener('blur', handleBlur);
        return () => {
            if (idleTimer) clearTimeout(idleTimer);
            window.removeEventListener('dragenter', handleWindowDragEnter);
            window.removeEventListener('dragleave', handleWindowDragLeave);
            window.removeEventListener('dragover', handleWindowDragOver);
            window.removeEventListener('drop', handleWindowDrop);
            window.removeEventListener('dragend', clearDrag);
            window.removeEventListener('keydown', handleKeyDown);
            window.removeEventListener('blur', handleBlur);
        };
    }, []);

    // Bring the newest file, one that just failed, or the newest waiting
    // message into view.
    const failedUploads = uploads.filter(u => u.error).length;
    useEffect(() => { scrollToEnd(filesRef.current); }, [attachments.length, uploads.length, failedUploads]);
    useEffect(() => { scrollToEnd(waitingRef.current); }, [queuedMessages.length]);

    const handleSend = useCallback(() => {
        if (!(message.trim() || attachments.length > 0) || disabled) return;
        if (isStreaming) {
            // Model is mid-response: hand it over instead of dropping the send.
            // The container gives it to the running reply or queues it.
            if (!onQueueMessage) return;
            onQueueMessage(message.trim(), attachments);
        } else {
            const text = message.trim();
            // `false`: it could not be sent. Give the text back.
            Promise.resolve(onSend(text, attachments)).then((sent) => {
                if (sent === false) setMessage((now) => now || text);
            });
        }
        setMessage('');
        setUploads(list => list.filter(u => !u.error));
        const field = textareaRef.current;
        if (!field) return;
        // Put the on-screen keyboard away so the reply is visible; with a real
        // one the next message can be typed at once.
        if (matches(TOUCH_QUERY)) field.blur();
        else field.focus();
    }, [message, attachments, isStreaming, disabled, onSend, onQueueMessage]);

    const handleKeyDown = (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            // A phone keyboard has no Shift+Enter: Enter is a new line there
            // and the button sends (Ctrl/Cmd+Enter with a real keyboard).
            if (matches(TOUCH_QUERY) && !(e.ctrlKey || e.metaKey)) return;
            e.preventDefault();
            handleSend();
        }
    };

    // A row of a picker was chosen. After a mouse click the cursor goes back to
    // the text; with the keyboard the focus stays on the chip, and on a touch
    // screen no keyboard pops up.
    const pick = (e, apply) => {
        apply();
        closeMenu();
        if (e.detail && !matches(TOUCH_QUERY)) setTimeout(() => textareaRef.current?.focus(), 0);
    };

    // Server-configured upload limit (admin-adjustable in Settings → Chat).
    // Fetched once per mount; falls back to 1GB if the endpoint is unavailable.
    const [uploadMaxMb, setUploadMaxMb] = useState(1024);
    useEffect(() => {
        let cancelled = false;
        fetch('/api/system-settings/public', { credentials: 'include' })
            .then(r => (r.ok ? r.json() : null))
            .then(d => { if (!cancelled && d && Number(d.uploadMaxMb) > 0) setUploadMaxMb(Number(d.uploadMaxMb)); })
            .catch(() => {});
        return () => { cancelled = true; };
    }, []);

    // Uploads one after the other; all of them show up in the box at once. A
    // failed one stays there with its reason. Returns the failures.
    const upload = useCallback(async (files) => {
        const items = files.map(f => ({ id: crypto.randomUUID(), ...f }));
        setUploads(list => [...list, ...items.map(({ id, filename, size }) => ({ id, filename, size }))]);
        const failed = [];
        for (const { id, filename, size, request } of items) {
            const post = () => fetch('/api/chat/upload', { method: 'POST', credentials: 'include', ...request });
            try {
                let response = await post();
                if (response.status === 401 || response.status >= 500) {
                    await new Promise(r => setTimeout(r, 500));
                    response = await post();
                }
                if (!response.ok) {
                    const body = await response.json().catch(() => ({}));
                    throw new Error(body.error || `HTTP ${response.status}`);
                }
                const data = await response.json();
                onAddAttachment({
                    id: crypto.randomUUID(),
                    filename,
                    size: data.size != null ? data.size : size,
                    type: data.type,
                    content: data.content,
                    dataUrl: data.dataUrl,
                    attachmentId: data.attachmentId,
                    charCount: data.charCount,
                    pageCount: data.pageCount,
                    sheetCount: data.sheetCount,
                    estimatedTokens: data.estimatedTokens,
                    requiresChunking: data.requiresChunking,
                    totalChunks: data.totalChunks,
                });
                setUploads(list => list.filter(u => u.id !== id));
            } catch (error) {
                console.error(`Upload failed for ${filename}:`, error);
                const reason = error instanceof TypeError ? 'no connection' : error.message;
                failed.push(`${filename} (${reason})`);
                setUploads(list => list.map(u => (u.id === id ? { ...u, error: reason } : u)));
            }
        }
        return failed;
    }, [onAddAttachment]);

    const handleFileSelect = useCallback(async (files) => {
        const maxUploadBytes = uploadMaxMb * 1024 * 1024;
        const fileArray = Array.from(files);
        const oversizeFiles = fileArray.filter(f => f.size > maxUploadBytes);
        if (oversizeFiles.length > 0 && onUploadError) {
            onUploadError(`Too large to upload (max ${uploadMaxMb}MB): ${oversizeFiles.map(f => f.name).join(', ')}`);
        }
        const validFiles = fileArray.filter(f => f.size <= maxUploadBytes);
        if (validFiles.length === 0) return;

        // Stream the raw bytes (the browser reads the File lazily) instead of
        // base64-in-JSON: a base64 string of a large file blows past the JS
        // maximum string length long before the 1 GB limit, so FileReader +
        // JSON.stringify could never upload big files. Metadata rides in headers.
        const failed = await upload(validFiles.map(file => ({
            filename: file.name,
            size: file.size,
            request: {
                headers: {
                    'Content-Type': 'application/octet-stream',
                    'X-Upload-Filename': encodeURIComponent(file.name),
                    'X-Upload-Mime': file.type || 'application/octet-stream',
                },
                body: file,
            },
        })));
        if (failed.length > 0 && onUploadError) {
            onUploadError(failed.length === 1
                ? `Could not upload ${failed[0]}`
                : `Could not upload ${failed.length} files: ${failed.join(', ')}`);
        }
    }, [upload, onUploadError, uploadMaxMb]);

    const PASTE_AS_FILE_THRESHOLD = 500;
    const handlePaste = useCallback(async (e) => {
        if (e.clipboardData?.files?.length > 0) {
            const files = Array.from(e.clipboardData.files);
            const imageFiles = files.filter(f => f.type.startsWith('image/'));
            if (imageFiles.length > 0) {
                e.preventDefault();
                handleFileSelect(imageFiles);
                return;
            }
        }
        let pastedText = e.clipboardData?.getData('text/plain');
        if (!pastedText || pastedText.length < PASTE_AS_FILE_THRESHOLD) return;
        e.preventDefault();
        // Terminal pastes carry ANSI colour/cursor sequences (`ESC[32mINFO ESC[0m`).
        // They are pure rendering noise to a model, but they (a) tokenize at
        // ~1.6 chars/token — a 250 KB log came out at 140k tokens and blew a
        // 131k window — and (b) sit BETWEEN the words a regex expects to be
        // adjacent, so every grep/parse the model writes against the saved
        // file silently matches nothing. Strip CSI, OSC and lone ESC sequences
        // at the source; plain text is untouched.
        pastedText = pastedText
            .replace(/\x1b\[[0-?]*[ -\/]*[@-~]/g, '')          // CSI: colours, cursor moves
            .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '') // OSC: titles, hyperlinks
            .replace(/\x1b[@-Z\\-_]/g, '');                     // lone 2-byte escapes
        // Deliberately NOT an ISO-8601 shape. The old form was
        // `2026-08-12T19-03-14`, and models "corrected" the dash-separated
        // time back to the colons ISO-8601 uses — asking for
        // `pasted-text-2026-08-12T19:03:14.txt`, a file that never existed,
        // then truncating/mangling it on every retry (each variant a fresh
        // fingerprint, so the arg-repeat loop guard never fired). Dropping
        // the `T` leaves nothing to "restore" while keeping second-level
        // uniqueness, which the per-conversation uploads dir needs.
        const iso = new Date().toISOString();
        const timestamp = `${iso.slice(0, 10)}-${iso.slice(11, 19).replace(/:/g, '')}`;
        const filename = `pasted-text-${timestamp}.txt`;
        const base64 = btoa(unescape(encodeURIComponent(pastedText)));
        const failed = await upload([{
            filename,
            size: pastedText.length,
            request: {
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ filename, content: base64, mimeType: 'text/plain' }),
            },
        }]);
        if (failed.length > 0 && onUploadError) onUploadError(`Could not upload the pasted text: ${failed[0]}`);
    }, [upload, onUploadError, handleFileSelect]);

    const handleDrop = useCallback((e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsWindowDrag(false);
        if (e.dataTransfer?.files?.length > 0) {
            handleFileSelect(e.dataTransfer.files);
        }
    }, [handleFileSelect]);

    const hasContent = !!message.trim() || attachments.length > 0;
    const canSteer = hasContent && isStreaming && !disabled && !!onQueueMessage;

    // Hand-over to Argus, the agent that works in the background: what is
    // typed goes to it (with this chat as its context); with nothing typed,
    // the chat itself; in an empty new chat the button opens Argus.
    const toast = useToast();
    const openArgus = useChatStore(s => s.openArgus);
    const [argusState, setArgusState] = useState('');
    const argusHasChat = messages.length > 0;
    const argusTitle = message.trim()
        ? 'Send what you typed to Argus: it works on it in the background while you keep chatting'
        : argusHasChat ? 'Send this chat to Argus: it carries on with it in the background'
        : 'Open Argus, the agent that works in the background';
    const handToArgus = () => {
        if (argusState === 'sending') return;
        const text = message.trim();
        if (attachments.length > 0 || uploads.length > 0) {
            toast.show('Files go with a chat message. Send it here first, then hand the chat to Argus.', 'info');
            return;
        }
        if (!text && !argusHasChat) { openArgus(); return; }
        setArgusState('sending');
        sendTextToArgus(text, toast).then((r) => {
            if (!r) { setArgusState(''); return; }
            if (text) setMessage((now) => (now.trim() === text ? '' : now));
            setArgusState('sent');
            setTimeout(() => setArgusState(''), 2500);
        });
    };
    // The pickers and the paper clip rest while a reply is written.
    const locked = disabled || isStreaming;

    const placeholder = noModel ? (phone ? 'No model is running' : 'No model is running. Load one in the main app.')
        : isStreaming ? (phone ? 'Add or change something…' : 'Add something or change direction…')
        : phone ? 'Ask anything…' : 'Ask anything, attach a file, or paste a paper…';

    return (
        <>
            {isWindowDrag && (
                <div className="composer-drop" onDrop={handleDrop} role="region" aria-label="File drop zone">
                    <div className="composer-drop-card">
                        <Upload strokeWidth={1.75} aria-hidden="true" />
                        <strong>Drop files to attach them</strong>
                        <span>Pictures, PDFs, code, data and text files</span>
                    </div>
                </div>
            )}

            <div className="composer-wrapper">
                {queuedMessages.length > 0 && (
                    <div className="composer-queue" role="list" aria-label="Queued messages" ref={waitingRef}>
                        {queuedMessages.map((q) => (
                            <WaitingMessage key={q.id} item={q} phone={phone} onNow={onSteerNow} onLater={onSteerLater} onRemove={onRemoveQueued} />
                        ))}
                    </div>
                )}

                <div
                    className="composer-box"
                    onDrop={handleDrop}
                    onClick={(e) => {
                        // The empty parts of the box belong to the text field.
                        if (!e.target.closest('button, textarea, .composer-popover, .composer-files')) textareaRef.current?.focus();
                    }}
                >
                    <input
                        ref={fileInputRef}
                        type="file"
                        multiple
                        className="hidden"
                        onChange={(e) => {
                            handleFileSelect(e.target.files);
                            e.target.value = '';
                        }}
                        aria-hidden="true"
                    />

                    {(attachments.length > 0 || uploads.length > 0) && (
                        <div className="composer-files" role="list" aria-label="Attached files" ref={filesRef}>
                            {attachments.map((att, index) => (
                                <AttachedFile
                                    key={att.id || index}
                                    att={att}
                                    onOpen={() => setPreviewAttachment(att)}
                                    onRemove={() => onRemoveAttachment(index)}
                                />
                            ))}
                            {uploads.map((file) => (
                                <UploadingFile key={file.id} file={file} onRemove={() => setUploads(list => list.filter(u => u.id !== file.id))} />
                            ))}
                            {attachments.length > 1 && onClearAllAttachments && (
                                <button type="button" className="composer-files-clear tap" onClick={onClearAllAttachments}>Clear all</button>
                            )}
                        </div>
                    )}

                    {/* The copy of the text in data-text gives the field its
                        height (composer.css). */}
                    <div className="composer-text" data-text={message}>
                        <textarea
                            ref={textareaRef}
                            value={message}
                            onChange={(e) => setMessage(e.target.value)}
                            onKeyDown={handleKeyDown}
                            onPaste={handlePaste}
                            placeholder={placeholder}
                            disabled={disabled}
                            rows={1}
                            className="chat-composer-textarea"
                            aria-label="Message input"
                        />
                    </div>

                    <div className="composer-bottom-row">
                        <div className="composer-left">
                            <button type="button" className="composer-attach tap" onClick={() => fileInputRef.current?.click()} disabled={locked} aria-label="Attach files" title="Attach files">
                                <Paperclip strokeWidth={1.75} />
                            </button>
                            {systemPrompts.length > 0 && (
                                <Picker
                                    kind="persona"
                                    side="left"
                                    title="Persona"
                                    icon={<UserRound strokeWidth={1.75} aria-hidden="true" />}
                                    label={persona ? persona.name : 'Persona'}
                                    isSet={!!persona}
                                    ariaLabel={persona ? `Choose persona, currently ${persona.name}` : 'Choose persona'}
                                    hint={persona ? `Persona: ${persona.name}` : 'Choose persona'}
                                    disabled={locked}
                                    open={menu === 'persona'}
                                    onToggle={() => toggleMenu('persona')}
                                    onClose={closeMenu}
                                >
                                    <Option
                                        checked={!persona}
                                        onPick={(e) => pick(e, () => onSystemPromptSelect?.(null))}
                                        label="Default"
                                        lines={['No persona instructions']}
                                    />
                                    {systemPrompts.map((p) => (
                                        <Option
                                            key={p.id}
                                            checked={selectedSystemPromptId === p.id}
                                            onPick={(e) => pick(e, () => onSystemPromptSelect?.(p.id))}
                                            label={p.name}
                                            tag={p.template && p.template.code ? 'Template' : null}
                                            tagTitle={p.template?.summary || 'A template is attached to this persona'}
                                            lines={[(p.content || '').slice(0, 120)]}
                                        />
                                    ))}
                                </Picker>
                            )}
                            <div className="composer-chip-anchor is-argus">
                                <button
                                    type="button"
                                    className={`composer-chip composer-chip-argus tap${argusState ? ` is-${argusState}` : ''}`}
                                    onClick={handToArgus}
                                    disabled={argusState === 'sending'}
                                    aria-label={message.trim() ? 'Send to Argus' : argusHasChat ? 'Send this chat to Argus' : 'Open Argus'}
                                    title={argusTitle}
                                >
                                    {argusState === 'sent' ? <Check strokeWidth={2.25} aria-hidden="true" /> : <ArgusMark size={16} bare />}
                                    <span className="composer-chip-label">{argusState === 'sending' ? 'Sending…' : argusState === 'sent' ? 'Sent' : 'Argus'}</span>
                                </button>
                            </div>
                        </div>

                        <div className="composer-right">
                            {showMeter && <ContextMeter used={usedTokens} max={maxContextTokens} count={messages.length} />}
                            {onModelChange && (
                                <Picker
                                    kind="model"
                                    side="right"
                                    title="Model"
                                    icon={<span className={`composer-dot ${modelState}`} />}
                                    // The family and size; the whole name is in the hint and the list.
                                    label={selectedModel ? modelCopyLabel(selectedModel) : 'Choose a model'}
                                    // Outside the label, so it survives a shortened name.
                                    badge={pairSelected && <span className="composer-chip-badge">+1</span>}
                                    ariaLabel={pairSelected ? `Choose model — currently the pair ${modelPair.primary} plus ${modelPair.secondary}` : (selectedModel ? `Choose model, currently ${selectedModel}` : 'Choose model')}
                                    hint={pairSelected ? `Pair: ${modelPair.primary} + ${modelPair.secondary}` : (selectedModel ? `Model: ${selectedModel}` : 'Choose a model')}
                                    // Also usable without a model: this list says why.
                                    disabled={isStreaming}
                                    open={menu === 'model'}
                                    onToggle={() => toggleMenu('model')}
                                    onClose={closeMenu}
                                >
                                    {/* Choosing the pair sets the composer to the PRIMARY, the
                                        model every turn starts on before the server decides
                                        whether to hand over. */}
                                    {modelPair && (
                                        <Option
                                            checked={pairSelected}
                                            onPick={(e) => pick(e, () => onModelChange(modelPair.primary))}
                                            label={`${modelPair.primary} + ${modelPair.secondary}`}
                                            tag="Pair"
                                            lines={['The second one takes over harder work', pairSpeed]}
                                        />
                                    )}
                                    {modelPair && soloModels.length > 0 && <div className="composer-opt-group">Or a single model</div>}
                                    {soloModels.map(m => (
                                        <Option
                                            key={m.name}
                                            checked={selectedModel === m.name}
                                            onPick={(e) => pick(e, () => onModelChange(m.name))}
                                            label={m.name}
                                            lines={[[BACKENDS[m.backend] || m.backend, m.contextSize && `${Math.round(m.contextSize / 1000)}k context`, speedOf(m.name)].filter(Boolean).join(' · ')]}
                                        />
                                    ))}
                                    {runningModels.length === 0 && (
                                        <div className="composer-opt-empty">
                                            <strong>No model is running</strong>
                                            <span>Load one in the main app, then it shows up here.</span>
                                        </div>
                                    )}
                                </Picker>
                            )}
                            {onReasoningEffortChange && (
                                <Picker
                                    kind="effort"
                                    side="right"
                                    title="Reasoning effort"
                                    icon={<Gauge strokeWidth={1.75} aria-hidden="true" />}
                                    label={effortIsSet ? effortLabel(effort) : 'Effort'}
                                    isSet={effortIsSet}
                                    ariaLabel={`Reasoning effort, currently ${effortLabel(effort)}`}
                                    hint={effortIsSet ? `Reasoning effort: ${effortLabel(effort)}` : 'Reasoning effort'}
                                    disabled={locked}
                                    open={menu === 'effort'}
                                    onToggle={() => toggleMenu('effort')}
                                    onClose={closeMenu}
                                    note={effortNotes.length > 0 && <div className="composer-opt-note">{effortNotes.map(n => <p key={n}>{n}</p>)}</div>}
                                >
                                    {EFFORT_LEVELS.map((l) => (
                                        <Option
                                            key={l.id}
                                            checked={effort === l.id}
                                            onPick={(e) => pick(e, () => onReasoningEffortChange(l.id))}
                                            label={l.label}
                                            lines={[l.desc]}
                                        />
                                    ))}
                                </Picker>
                            )}
                            {isStreaming && (
                                <button type="button" className={`composer-stop tap tap-feedback${canSteer ? ' is-quiet' : ''}`} onClick={onStop} aria-label="Stop" title="Stop" />
                            )}
                            {(!isStreaming || canSteer) && (
                                <button
                                    type="button"
                                    className="composer-send tap tap-feedback"
                                    onClick={handleSend}
                                    disabled={!hasContent || disabled}
                                    aria-label={isStreaming ? 'Send to the running reply' : 'Send'}
                                    title={isStreaming ? 'Send now: the running reply takes it into account' : 'Send'}
                                >
                                    <ArrowUp strokeWidth={2.25} />
                                </button>
                            )}
                        </div>
                    </div>
                </div>
            </div>

            {previewAttachment && (
                <FilePreviewModal
                    attachment={previewAttachment}
                    onClose={() => setPreviewAttachment(null)}
                />
            )}
        </>
    );
}
