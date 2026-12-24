import React, { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import {
    Send,
    Paperclip,
    Square,
    X,
    FileText,
    Image,
    FileCode,
    FileIcon,
    Upload,
    File,
    ScrollText,
    ChevronDown,
    Check,
    Globe,
    Link2,
    
    Circle,
    Eye,
    Clock,
    Gauge,
    UserRound,
} from 'lucide-react';

const EFFORT_LEVELS = [
    { id: 'default', label: 'Default', desc: "Use the model's own setting" },
    { id: 'off',     label: 'Off',     desc: 'Answer directly, no thinking trace' },
    { id: 'low',     label: 'Low',     desc: 'Brief thinking, fastest' },
    { id: 'medium',  label: 'Medium',  desc: 'Balanced' },
    { id: 'high',    label: 'High',    desc: 'Deep, thorough reasoning' },
    { id: 'xhigh',   label: 'X-High',  desc: 'Maximum reasoning — slowest' },
];
const EFFORT_SUPPORT_NOTE = {
    native: 'Native effort control',
    template: 'Native effort control',
    toggle: 'Thinking on/off + budget hint',
    hint: 'Guided by prompt only',
};
import Sheet from '../Sheet';
import { isAttachmentPreviewable } from '../../utils/attachments';
import { usePhone, matches, TOUCH_QUERY } from '../../utils/overlay';
import { lazyPart } from '../../utils/lazyPart';
const FilePreviewModal = lazyPart(() => import(/* webpackChunkName: "file-preview" */ './FilePreviewModal'));

// Chip menu: a popover above its chip, or a bottom sheet on a phone.
function ComposerMenu({ phone, open, onClose, title, style, headStyle, children }) {
    if (phone) return <Sheet open={open} onClose={onClose} title={title}>{children}</Sheet>;
    if (!open) return null;
    return (
        <div style={style} className="composer-popover animate-slide-up">
            <div style={headStyle}>{title}</div>
            {children}
        </div>
    );
}



function getFileCategory(filename) {
    const ext = '.' + filename.split('.').pop().toLowerCase();
    const codeExts = ['.js', '.ts', '.jsx', '.tsx', '.py', '.java', '.go', '.rs', '.c', '.cpp', '.h', '.hpp', '.cs', '.rb', '.php', '.swift', '.kt', '.scala', '.sh', '.bash', '.zsh', '.ps1', '.sql'];
    const imageExts = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.ico'];
    const docExts = ['.pdf', '.doc', '.docx', '.txt', '.md', '.rtf'];
    const dataExts = ['.json', '.yaml', '.yml', '.xml', '.csv', '.toml', '.ini', '.env'];

    if (codeExts.includes(ext)) return 'code';
    if (imageExts.includes(ext)) return 'image';
    if (docExts.includes(ext)) return 'document';
    if (dataExts.includes(ext)) return 'data';
    return 'file';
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
    queuedMessages = [],
    onQueueMessage,
    onRemoveQueued,
}) {
    const [message, setMessage] = useState('');
    const [isDragOver, setIsDragOver] = useState(false);
    const [isWindowDrag, setIsWindowDrag] = useState(false);
    const [uploadingFiles, setUploadingFiles] = useState([]);
    const [promptDropdownOpen, setPromptDropdownOpen] = useState(false);
    const [modelDropdownOpen, setModelDropdownOpen] = useState(false);
    const [effortDropdownOpen, setEffortDropdownOpen] = useState(false);
    const phone = usePhone();
    const [previewAttachment, setPreviewAttachment] = useState(null);
    const fileInputRef = useRef(null);
    const textareaRef = useRef(null);
    const dragCounterRef = useRef(0);
    const promptDropdownRef = useRef(null);
    const modelDropdownRef = useRef(null);
    const effortDropdownRef = useRef(null);
    // Compact viewport → the effort chip drops its text label (icon only) so it
    // never squeezes the persona/model chips or the send button.
    const [compactChips, setCompactChips] = useState(() => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(max-width: 640px)').matches : false));
    useEffect(() => {
        if (typeof window === 'undefined' || !window.matchMedia) return;
        const mq = window.matchMedia('(max-width: 640px)');
        const onChange = (e) => setCompactChips(e.matches);
        if (mq.addEventListener) mq.addEventListener('change', onChange); else mq.addListener(onChange);
        return () => { if (mq.removeEventListener) mq.removeEventListener('change', onChange); else mq.removeListener(onChange); };
    }, []);

    const contextStats = useMemo(() => {
        let totalChars = 0;
        messages.forEach(msg => {
            totalChars += (msg.content || '').length;
            if (msg.reasoning) totalChars += msg.reasoning.length;
        });
        totalChars += message.length;
        attachments.forEach(att => {
            totalChars += (att.content || '').length;
        });
        const selectedPrompt = systemPrompts.find(p => p.id === selectedSystemPromptId);
        if (selectedPrompt?.content) {
            totalChars += selectedPrompt.content.length;
        }
        const estimatedTokens = Math.ceil(totalChars / 4);
        const isUnlimited = !maxContextTokens || maxContextTokens === 0;
        const usagePercent = isUnlimited ? 0 : Math.min(100, (estimatedTokens / maxContextTokens) * 100);
        return {
            estimatedTokens,
            maxTokens: maxContextTokens,
            usagePercent,
            messageCount: messages.length,
            isUnlimited,
        };
    }, [messages, message, attachments, systemPrompts, selectedSystemPromptId, maxContextTokens]);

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
            dragCounterRef.current = 0;
            setIsWindowDrag(false);
            setIsDragOver(false);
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

    useEffect(() => {
        if (textareaRef.current) {
            textareaRef.current.style.height = 'auto';
            // A third of the screen at most when the keyboard leaves little room.
            const cap = phone ? Math.max(92, Math.min(220, Math.round(window.innerHeight * 0.34))) : 220;
            textareaRef.current.style.height = Math.min(textareaRef.current.scrollHeight, cap) + 'px';
        }
    }, [message, phone]);

    useEffect(() => {
        const handleClickOutside = (e) => {
            if (promptDropdownRef.current && !promptDropdownRef.current.contains(e.target)) {
                setPromptDropdownOpen(false);
            }
            if (modelDropdownRef.current && !modelDropdownRef.current.contains(e.target)) {
                setModelDropdownOpen(false);
            }
            if (effortDropdownRef.current && !effortDropdownRef.current.contains(e.target)) {
                setEffortDropdownOpen(false);
            }
        };
        const handleEscape = (e) => {
            if (e.key !== 'Escape') return;
            setPromptDropdownOpen(false); setModelDropdownOpen(false); setEffortDropdownOpen(false);
        };
        // The phone sheet lives outside these anchors and closes itself.
        if (!phone && (promptDropdownOpen || modelDropdownOpen || effortDropdownOpen)) {
            document.addEventListener('mousedown', handleClickOutside);
            document.addEventListener('keydown', handleEscape);
            return () => {
                document.removeEventListener('mousedown', handleClickOutside);
                document.removeEventListener('keydown', handleEscape);
            };
        }
    }, [phone, promptDropdownOpen, modelDropdownOpen, effortDropdownOpen]);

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
    const selectedModelData = Array.isArray(models) ? models.find(m => m.name === selectedModel) : null;
    const effortLevel = EFFORT_LEVELS.find(l => l.id === reasoningEffort) || EFFORT_LEVELS[0];
    const effortIsSet = effortLevel.id !== 'default';
    const effortSupportNote = EFFORT_SUPPORT_NOTE[selectedModelData?.effortSupport] || null;
    const effortLoadedOff = !!selectedModelData?.thinkingLoadedOff;
    // Levels the model's own chat template offers (Qwen4: xhigh/high/low/off).
    // A level it lacks is sent as the nearest one it has.
    const effortModelLevels = Array.isArray(selectedModelData?.effortLevels) ? selectedModelData.effortLevels : null;
    const getModelStatusColor = (status) => {
        if (status === 'running') return 'var(--ok)';
        if (status === 'loading' || status === 'starting') return 'var(--warning, #f59e0b)';
        if (status === 'unhealthy' || status === 'error') return 'var(--danger)';
        return 'var(--ink-4)';
    };

    const selectedPrompt = systemPrompts.find(p => p.id === selectedSystemPromptId);

    const handleSend = useCallback(() => {
        if (!(message.trim() || attachments.length > 0) || disabled) return;
        if (isStreaming) {
            // Model is mid-response: queue instead of dropping the send. The
            // container dispatches the queue when the current stream finishes.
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
        if (textareaRef.current) {
            textareaRef.current.style.height = 'auto';
            // Put the on-screen keyboard away so the reply is visible.
            if (matches(TOUCH_QUERY)) textareaRef.current.blur();
        }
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

    const handleFileSelect = useCallback(async (files) => {
        const maxUploadBytes = uploadMaxMb * 1024 * 1024;
        const fileArray = Array.from(files);
        const oversizeFiles = fileArray.filter(f => f.size > maxUploadBytes);
        if (oversizeFiles.length > 0 && onUploadError) {
            onUploadError(`Too large to upload (max ${uploadMaxMb}MB): ${oversizeFiles.map(f => f.name).join(', ')}`);
        }
        const validFiles = fileArray.filter(f => f.size <= maxUploadBytes);
        if (validFiles.length === 0) return;

        const uploadingIds = validFiles.map(file => ({
            id: crypto.randomUUID(),
            filename: file.name,
            size: file.size,
        }));
        setUploadingFiles(prev => [...prev, ...uploadingIds]);

        // Stream the raw bytes (the browser reads the File lazily) instead of
        // base64-in-JSON: a base64 string of a large file blows past the JS
        // maximum string length long before the 1 GB limit, so FileReader +
        // JSON.stringify could never upload big files. Metadata rides in headers.
        const uploadFile = async (file) => {
            const doFetch = () => fetch('/api/chat/upload', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/octet-stream',
                    'X-Upload-Filename': encodeURIComponent(file.name),
                    'X-Upload-Mime': file.type || 'application/octet-stream',
                },
                credentials: 'include',
                body: file,
            });
            let response = await doFetch();
            if (response.status === 401 || response.status >= 500) {
                await new Promise(r => setTimeout(r, 500));
                response = await doFetch();
            }
            return response;
        };

        let failedFiles = [];
        for (let i = 0; i < validFiles.length; i++) {
            const file = validFiles[i];
            const uploadId = uploadingIds[i].id;
            try {
                const response = await uploadFile(file);
                if (response.ok) {
                    const data = await response.json();
                    onAddAttachment({
                        id: crypto.randomUUID(),
                        filename: file.name,
                        size: data.size != null ? data.size : file.size,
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
                } else {
                    const errBody = await response.json().catch(() => ({}));
                    const reason = errBody.error || `HTTP ${response.status}`;
                    console.error(`Upload failed for ${file.name}: ${reason}`);
                    failedFiles.push(`${file.name} (${reason})`);
                }
            } catch (error) {
                console.error(`File upload error for ${file.name}:`, error);
                failedFiles.push(file.name);
            } finally {
                setUploadingFiles(prev => prev.filter(f => f.id !== uploadId));
            }
        }

        if (failedFiles.length > 0 && onUploadError) {
            const msg = failedFiles.length === 1
                ? `Failed to upload: ${failedFiles[0]}`
                : `Failed to upload ${failedFiles.length} files: ${failedFiles.join(', ')}`;
            onUploadError(msg);
        }
    }, [onAddAttachment, onUploadError, uploadMaxMb]);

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
        const uploadId = crypto.randomUUID();
        setUploadingFiles(prev => [...prev, { id: uploadId, filename, size: pastedText.length }]);
        try {
            const doFetch = () => fetch('/api/chat/upload', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ filename, content: base64, mimeType: 'text/plain' }),
            });
            let response = await doFetch();
            if (response.status === 401 || response.status >= 500) {
                await new Promise(r => setTimeout(r, 500));
                response = await doFetch();
            }
            if (response.ok) {
                const data = await response.json();
                onAddAttachment({
                    id: crypto.randomUUID(),
                    filename,
                    size: data.size != null ? data.size : pastedText.length,
                    type: data.type,
                    content: data.content,
                    attachmentId: data.attachmentId,
                    charCount: data.charCount,
                    estimatedTokens: data.estimatedTokens,
                    requiresChunking: data.requiresChunking,
                    totalChunks: data.totalChunks,
                });
            } else if (onUploadError) {
                const errBody = await response.json().catch(() => ({}));
                onUploadError(`Failed to upload pasted text: ${errBody.error || `HTTP ${response.status}`}`);
            }
        } catch (error) {
            console.error('Paste-as-file upload error:', error);
            if (onUploadError) onUploadError('Failed to upload pasted text');
        } finally {
            setUploadingFiles(prev => prev.filter(f => f.id !== uploadId));
        }
    }, [onAddAttachment, onUploadError, handleFileSelect]);

    const handleDrop = useCallback((e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragOver(false);
        setIsWindowDrag(false);
        dragCounterRef.current = 0;
        if (e.dataTransfer?.files?.length > 0) {
            handleFileSelect(e.dataTransfer.files);
        }
    }, [handleFileSelect]);

    const handleDragOver = (e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragOver(true);
    };

    const handleDragLeave = (e) => {
        e.preventDefault();
        e.stopPropagation();
        // dragleave fires on every CHILD boundary the cursor crosses inside
        // the composer; only a leave to something outside it ends the hover.
        const to = e.relatedTarget;
        if (to && e.currentTarget && e.currentTarget.contains(to)) return;
        setIsDragOver(false);
    };

    const getFileIcon = (filename, type) => {
        const category = type || getFileCategory(filename);
        const iconClass = "w-[13px] h-[13px]";
        switch (category) {
            case 'image': return <Image className={iconClass} />;
            case 'code':
            case 'data': return <FileCode className={iconClass} />;
            case 'document':
            case 'pdf': return <FileText className={iconClass} />;
            default: return <File className={iconClass} />;
        }
    };

    const hasContent = message.trim() || attachments.length > 0;
    const canSend = hasContent && !isStreaming && !disabled;
    const canQueue = hasContent && isStreaming && !disabled && !!onQueueMessage;

    // Style objects — use CSS variables so they respect the active theme.
    // Sizes follow the shell-wide control system (index.css "Console
    // control system"): icon buttons 32px, chips 28px, send/stop 32px.
    const iconChip = {
        width: 'var(--ctl-h-md, 32px)', height: 'var(--ctl-h-md, 32px)',
        borderRadius: 'var(--ctl-r-md, 8px)',
        display: 'grid', placeItems: 'center',
        color: 'var(--ink-3)',
        transition: 'background-color var(--ctl-ease, .16s), color var(--ctl-ease, .16s), opacity var(--ctl-ease, .16s)',
        cursor: 'pointer',
        border: 0,
        background: 'transparent',
        flexShrink: 0,
    };
    const iconChipActive = (activeColor) => ({
        ...iconChip,
        color: activeColor,
        background: 'var(--accent-soft)',
    });
    const chip = {
        display: 'inline-flex', alignItems: 'center', gap: 6,
        height: 'var(--ctl-h-sm, 28px)',
        padding: '0 10px', borderRadius: 'var(--ctl-r-md, 8px)',
        color: 'var(--ink-2)', fontSize: 12.5, fontWeight: 500,
        lineHeight: 1,
        transition: 'background-color var(--ctl-ease, .16s), color var(--ctl-ease, .16s), opacity var(--ctl-ease, .16s)',
        cursor: 'pointer',
        border: 0,
        background: 'transparent',
        whiteSpace: 'nowrap',
    };
    const chipActive = {
        ...chip,
        color: 'var(--accent)',
        background: 'var(--accent-soft)',
    };
    const sendBtn = {
        width: 'var(--ctl-h-md, 32px)', height: 'var(--ctl-h-md, 32px)',
        borderRadius: 'var(--ctl-r-lg, 10px)',
        background: 'var(--accent)',
        color: 'var(--accent-ink)',
        display: 'grid', placeItems: 'center',
        transition: 'transform var(--ctl-ease, .16s), opacity var(--ctl-ease, .16s), background-color var(--ctl-ease, .16s)',
        boxShadow: '0 1px 2px color-mix(in oklab, var(--accent) 35%, transparent), inset 0 1px 0 color-mix(in oklab, white 14%, transparent)',
        border: 0,
        flexShrink: 0,
    };
    const stopBtn = {
        width: 'var(--ctl-h-md, 32px)', height: 'var(--ctl-h-md, 32px)',
        borderRadius: 'var(--ctl-r-lg, 10px)',
        background: 'color-mix(in oklab, var(--danger) 16%, transparent)',
        color: 'var(--danger)',
        display: 'grid', placeItems: 'center',
        border: '1px solid color-mix(in oklab, var(--danger) 40%, transparent)',
        transition: 'transform var(--ctl-ease, .16s), background-color var(--ctl-ease, .16s)',
        cursor: 'pointer',
        flexShrink: 0,
    };
    const kbdStyle = {
        border: '1px solid var(--rule)', borderRadius: 3,
        padding: '0 4px',
        fontFamily: 'var(--font-mono)',
        fontSize: 9.5,
        color: 'var(--ink-3)',
    };
    const popover = {
        position: 'absolute',
        bottom: 'calc(100% + 8px)',
        left: 0,
        minWidth: 280,
        maxWidth: 360,
        background: 'var(--surface)',
        border: '1px solid var(--rule)',
        borderRadius: 12,
        boxShadow: 'var(--ctl-shadow-pop, 0 10px 30px -10px rgba(0,0,0,.35), 0 2px 8px rgba(0,0,0,.15))',
        padding: 6,
        zIndex: 20,
    };
    const popHeader = {
        fontSize: 10.5, letterSpacing: '.08em', textTransform: 'uppercase',
        color: 'var(--ink-4)', fontWeight: 600,
        padding: '6px 10px 4px',
    };
    const popItem = {
        display: 'block', width: '100%', textAlign: 'left',
        padding: '8px 10px', borderRadius: 8,
        transition: 'background-color var(--ctl-ease, .16s)',
        cursor: 'pointer',
        border: 0,
        background: 'transparent',
        color: 'var(--ink)',
    };
    const popItemActive = {
        ...popItem,
        background: 'var(--accent-soft)',
    };

    return (
        <>
            {/* Full-screen drop zone overlay — unchanged behavior, themed via variables */}
            {isWindowDrag && (
                <div
                    className="fixed inset-0 z-50 backdrop-blur-sm flex items-center justify-center transition-all duration-300 animate-fade-in"
                    style={{ background: 'color-mix(in oklab, var(--bg) 85%, transparent)' }}
                    onDrop={handleDrop}
                    onDragOver={handleDragOver}
                    onDragLeave={handleDragLeave}
                    role="region"
                    aria-label="File drop zone"
                >
                    <div
                        className="flex flex-col items-center justify-center p-12 rounded-3xl border-2 border-dashed transition-all duration-300 transform"
                        style={{
                            borderColor: isDragOver ? 'var(--accent)' : 'var(--rule-2)',
                            background: isDragOver ? 'var(--accent-soft)' : 'var(--bg-2)',
                            transform: isDragOver ? 'scale(1.05)' : 'scale(1)',
                        }}
                    >
                        <div
                            className="w-20 h-20 rounded-2xl flex items-center justify-center mb-6 transition-transform duration-300"
                            style={{
                                background: 'var(--accent-soft)',
                                color: 'var(--accent)',
                                transform: isDragOver ? 'scale(1.1)' : 'scale(1)',
                            }}
                        >
                            <Upload className="w-10 h-10" />
                        </div>
                        <h3 className="text-xl font-semibold mb-2" style={{ color: 'var(--ink)' }}>
                            Drop files to upload
                        </h3>
                        <p className="text-sm text-center max-w-xs" style={{ color: 'var(--ink-3)' }}>
                            Images, PDFs, code, data, and text documents all work.
                        </p>
                    </div>
                </div>
            )}

            {/* Composer wrapper — centered at 720px with generous padding
                (matches the design's `padding: 10px 28px 16px` and keeps
                the input compact per the chat-input-compact memory). */}
            <div className="mx-auto w-full composer-wrapper" style={{ maxWidth: 720 }}>
                {/* Queued messages — typed while the model was still responding;
                    dispatched automatically when the current stream finishes. */}
                {queuedMessages.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 8 }} role="list" aria-label="Queued messages">
                        {queuedMessages.map((q) => (
                            <div
                                key={q.id}
                                role="listitem"
                                className="animate-fade-in"
                                style={{
                                    display: 'flex', alignItems: 'center', gap: 8,
                                    padding: '6px 10px', borderRadius: 10,
                                    background: 'var(--bg-2)',
                                    border: '1px dashed var(--rule-2)',
                                    fontSize: 12.5, color: 'var(--ink-2)',
                                }}
                            >
                                <Clock className={`w-3.5 h-3.5${q.status === 'working' || q.status === 'starting' ? ' animate-pulse' : ''}`} style={{ flexShrink: 0, color: q.status === 'working' || q.status === 'done' ? 'var(--accent)' : 'var(--ink-4)' }} />
                                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    {q.content || '(attachments only)'}
                                    {q.status === 'working' && q.progress ? (
                                        <span style={{ color: 'var(--ink-4)' }}>{` · ${q.progress}`}</span>
                                    ) : null}
                                    {q.attachments?.length ? (
                                        <span style={{ color: 'var(--ink-4)' }}>
                                            {` · ${q.attachments.length} file${q.attachments.length !== 1 ? 's' : ''}`}
                                        </span>
                                    ) : null}
                                </span>
                                <span style={{ flexShrink: 0, fontSize: 10.5, fontWeight: 500, color: q.status === 'working' || q.status === 'done' ? 'var(--accent)' : 'var(--ink-4)' }}>
                                    {q.status === 'working' ? 'working in parallel'
                                        : q.status === 'starting' ? 'starting'
                                        : q.status === 'done' ? 'ready · waiting for the current reply'
                                        : q.status === 'failed' ? 'failed'
                                        : (q.note ? `queued · ${q.note}` : 'queued')}
                                </span>
                                {onRemoveQueued && (
                                    <button
                                        onClick={() => onRemoveQueued(q.id)}
                                        className="composer-x"
                                        aria-label="Remove queued message"
                                        title="Remove — won't be sent"
                                        style={{
                                            flexShrink: 0, display: 'grid', placeItems: 'center',
                                            width: 18, height: 18, borderRadius: 5,
                                            border: 0, background: 'transparent',
                                            color: 'var(--ink-4)', cursor: 'pointer',
                                        }}
                                        onMouseEnter={(e) => { e.currentTarget.style.color = 'var(--danger)'; e.currentTarget.style.background = 'var(--bg-3, var(--bg-2))'; }}
                                        onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--ink-4)'; e.currentTarget.style.background = 'transparent'; }}
                                    >
                                        <X className="w-3 h-3" />
                                    </button>
                                )}
                            </div>
                        ))}
                    </div>
                )}
                {/* Attachment chips above the box */}
                {(attachments.length > 0 || uploadingFiles.length > 0) && (
                    <div style={{ marginBottom: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                            <span style={{ fontSize: 10.5, color: 'var(--ink-4)', fontWeight: 500 }}>
                                {attachments.length} file{attachments.length !== 1 ? 's' : ''}
                                {attachments.length > 0 && (
                                    <span style={{ marginLeft: 4, color: 'var(--ink-4)' }}>
                                        ({(attachments.reduce((sum, a) => sum + (a.charCount || 0), 0) / 1000).toFixed(1)}k chars)
                                    </span>
                                )}
                            </span>
                            {attachments.length > 1 && onClearAllAttachments && (
                                <button
                                    onClick={onClearAllAttachments}
                                    style={{ fontSize: 10.5, color: 'var(--danger)', opacity: 0.8, background: 'transparent', border: 0, cursor: 'pointer' }}
                                    onMouseEnter={(e) => e.currentTarget.style.opacity = 1}
                                    onMouseLeave={(e) => e.currentTarget.style.opacity = 0.8}
                                >
                                    Clear all
                                </button>
                            )}
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }} role="list">
                            {uploadingFiles.map((file) => (
                                <div
                                    key={file.id}
                                    className="animate-pulse"
                                    style={{
                                        display: 'inline-flex', alignItems: 'center', gap: 6,
                                        padding: '4px 8px', borderRadius: 6,
                                        background: 'var(--bg-2)', border: '1px solid var(--rule)',
                                        fontSize: 11, color: 'var(--ink-3)',
                                    }}
                                    role="listitem"
                                >
                                    <FileIcon className="w-3 h-3 animate-spin" />
                                    <span style={{ maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                        {file.filename}
                                    </span>
                                </div>
                            ))}
                            {attachments.map((att, index) => {
                                const previewable = isAttachmentPreviewable(att);
                                const baseStyle = {
                                    display: 'inline-flex', alignItems: 'center', gap: 6,
                                    padding: '4px 8px', borderRadius: 6,
                                    background: att.requiresChunking ? 'var(--accent-soft)' : 'var(--bg-2)',
                                    border: `1px solid ${att.requiresChunking ? 'var(--accent)' : 'var(--rule)'}`,
                                    fontSize: 11, color: 'var(--ink-2)',
                                };
                                const byteHint = typeof att.size === 'number'
                                    ? ` · ${att.size < 1024 * 1024
                                        ? `${(att.size / 1024).toFixed(1)} KB`
                                        : `${(att.size / 1024 / 1024).toFixed(2)} MB`}`
                                    : '';
                                const sizeHint = att.charCount
                                    ? `${byteHint} · ${att.charCount.toLocaleString()} chars (~${att.estimatedTokens?.toLocaleString() || Math.ceil(att.charCount/4).toLocaleString()} tokens)`
                                    : byteHint;
                                const title = previewable
                                    ? (att.requiresChunking
                                        ? `Click to preview · Large file: ~${att.estimatedTokens?.toLocaleString()} tokens (${att.totalChunks} chunks).`
                                        : `Click to preview${sizeHint}`)
                                    : (att.type === 'archive'
                                        ? `Archive — extracted by the model on demand${sizeHint}`
                                        : `No inline preview${sizeHint}`);
                                const removeButton = (
                                    <span
                                        onClick={(e) => { e.stopPropagation(); onRemoveAttachment(index); }}
                                        onMouseDown={(e) => e.stopPropagation()}
                                        role="button"
                                        className="composer-x"
                                        tabIndex={0}
                                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); onRemoveAttachment(index); } }}
                                        style={{ padding: 6, marginLeft: 2, borderRadius: 4, opacity: 0.6, background: 'transparent', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minWidth: 24, minHeight: 24, cursor: 'pointer' }}
                                        onMouseEnter={(e) => e.currentTarget.style.opacity = 1}
                                        onMouseLeave={(e) => e.currentTarget.style.opacity = 0.6}
                                        aria-label={`Remove ${att.filename}`}
                                    >
                                        <X className="w-3.5 h-3.5" />
                                    </span>
                                );
                                if (!previewable) {
                                    return (
                                        <div key={att.id || index} style={baseStyle} role="listitem" title={title}>
                                            {getFileIcon(att.filename, att.type)}
                                            <span style={{ maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                {att.filename}
                                            </span>
                                            {removeButton}
                                        </div>
                                    );
                                }
                                return (
                                    <button
                                        key={att.id || index}
                                        type="button"
                                        onClick={() => setPreviewAttachment(att)}
                                        style={{ ...baseStyle, cursor: 'pointer', transition: 'border-color .1s, background .1s' }}
                                        role="listitem"
                                        onMouseEnter={(e) => { e.currentTarget.style.borderColor = 'var(--accent)'; }}
                                        onMouseLeave={(e) => { e.currentTarget.style.borderColor = att.requiresChunking ? 'var(--accent)' : 'var(--rule)'; }}
                                        title={title}
                                    >
                                        {getFileIcon(att.filename, att.type)}
                                        <span style={{ maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                            {att.filename}
                                        </span>
                                        <Eye style={{ width: 12, height: 12, opacity: 0.55, flexShrink: 0 }} strokeWidth={1.75} />
                                        {removeButton}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                )}

                {/* Main composer box */}
                <div
                    className="composer-box"
                    style={{
                        position: 'relative',
                        border: `1px solid ${isDragOver ? 'var(--accent)' : 'var(--rule-2)'}`,
                        borderRadius: 14,
                        background: 'var(--surface)',
                        padding: '4px 4px 4px',
                        boxShadow: '0 1px 0 rgba(0,0,0,.02), 0 10px 30px -20px rgba(0,0,0,.25)',
                        transition: 'border-color .12s',
                        minWidth: 0,
                    }}
                    onDrop={handleDrop}
                    onDragOver={handleDragOver}
                    onDragLeave={handleDragLeave}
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

                    {/* Textarea */}
                    <textarea
                        ref={textareaRef}
                        value={message}
                        onChange={(e) => setMessage(e.target.value)}
                        onKeyDown={handleKeyDown}
                        onPaste={handlePaste}
                        placeholder={isDragOver ? 'Drop files…'
                            : (isStreaming && onQueueMessage)
                                ? (phone ? 'Type a follow-up…' : 'Type a follow-up — Enter starts it now if a slot is free, otherwise queues it…')
                                : (phone ? 'Ask anything…' : 'Ask anything, attach a file, or paste a paper…')}
                        disabled={disabled}
                        rows={1}
                        className="chat-composer-textarea"
                        style={{
                            width: '100%',
                            minHeight: 44,
                            maxHeight: 220,
                            border: 0,
                            outline: 0,
                            resize: 'none',
                            padding: '12px 14px 6px',
                            background: 'transparent',
                            lineHeight: 1.55,
                            color: 'var(--ink)',
                            fontFamily: 'inherit',
                        }}
                        aria-label="Message input"
                    />

                    {/* Bottom control row */}
                    <div className="composer-bottom-row" style={{ display: 'flex', alignItems: 'center', padding: '6px 6px 6px 8px', gap: 6, minWidth: 0 }}>
                        {/* Left controls */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flex: 1, minWidth: 0 }}>
                            <button
                                onClick={() => fileInputRef.current?.click()}
                                disabled={disabled || isStreaming}
                                style={{ ...iconChip, opacity: (disabled || isStreaming) ? 0.3 : 1 }}
                                aria-label="Attach files"
                                title="Attach files"
                                onMouseEnter={(e) => { if (!disabled && !isStreaming) e.currentTarget.style.background = 'var(--bg-2)'; }}
                                onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                            >
                                <Paperclip className="w-[15px] h-[15px]" strokeWidth={1.75} />
                            </button>

                            {/* Persona (system prompt) chip */}
                            {systemPrompts.length > 0 && (
                                <div className="composer-chip-anchor" style={{ position: 'relative', minWidth: 0 }} ref={promptDropdownRef}>
                                    <button
                                        onClick={() => { setPromptDropdownOpen(o => !o); setModelDropdownOpen(false); setEffortDropdownOpen(false); }}
                                        disabled={disabled || isStreaming}
                                        className="composer-chip-persona"
                                        style={{ ...(selectedPrompt ? chipActive : chip), opacity: (disabled || isStreaming) ? 0.3 : 1, maxWidth: 180, minWidth: 0 }}
                                        aria-label={selectedPrompt ? `Choose persona, currently ${selectedPrompt.name}` : 'Choose persona'}
                                        aria-haspopup="true"
                                        aria-expanded={promptDropdownOpen}
                                        title={selectedPrompt ? `Persona: ${selectedPrompt.name}` : 'Choose persona'}
                                    >
                                        {/* Icon stands in for the label on narrow phones (CSS shows it ≤430px) */}
                                        <UserRound className="composer-chip-persona-icon w-[13px] h-[13px] shrink-0" strokeWidth={1.75} aria-hidden="true" />
                                        <span className="composer-chip-label" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>
                                            {selectedPrompt ? selectedPrompt.name : 'Persona'}
                                        </span>
                                        <ChevronDown className={`composer-chip-caret w-[11px] h-[11px] transition-transform duration-150 ${promptDropdownOpen ? 'rotate-180' : ''}`} strokeWidth={1.75} />
                                    </button>
                                    <ComposerMenu phone={phone} open={promptDropdownOpen} onClose={() => setPromptDropdownOpen(false)} title="Persona" style={popover} headStyle={popHeader}>
                                            <div style={phone ? undefined : { maxHeight: 280, overflowY: 'auto' }}>
                                                <button
                                                    onClick={() => { onSystemPromptSelect?.(null); setPromptDropdownOpen(false); }}
                                                    style={!selectedSystemPromptId ? popItemActive : popItem}
                                                    onMouseEnter={(e) => { if (selectedSystemPromptId) e.currentTarget.style.background = 'var(--bg-2)'; }}
                                                    onMouseLeave={(e) => { if (selectedSystemPromptId) e.currentTarget.style.background = 'transparent'; }}
                                                >
                                                    <div style={{ fontSize: 12.5, fontWeight: 500 }}>Default</div>
                                                    <div style={{ fontSize: 11, color: 'var(--ink-3)' }}>No persona instructions.</div>
                                                </button>
                                                {systemPrompts.map((prompt) => (
                                                    <button
                                                        key={prompt.id}
                                                        onClick={() => { onSystemPromptSelect?.(prompt.id); setPromptDropdownOpen(false); }}
                                                        style={selectedSystemPromptId === prompt.id ? popItemActive : popItem}
                                                        onMouseEnter={(e) => { if (selectedSystemPromptId !== prompt.id) e.currentTarget.style.background = 'var(--bg-2)'; }}
                                                        onMouseLeave={(e) => { if (selectedSystemPromptId !== prompt.id) e.currentTarget.style.background = 'transparent'; }}
                                                    >
                                                        <div style={{ fontSize: 12.5, fontWeight: 500, display: 'flex', alignItems: 'center', gap: 6 }}>
                                                            <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{prompt.name}</span>
                                                            {prompt.template && prompt.template.code && (
                                                                <span className="composer-persona-tpl" title={prompt.template.summary || 'A template is attached to this persona'}>template</span>
                                                            )}
                                                        </div>
                                                        {prompt.content && (
                                                            <div style={{ fontSize: 11, color: 'var(--ink-3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                                {prompt.content.slice(0, 60)}{prompt.content.length > 60 ? '…' : ''}
                                                            </div>
                                                        )}
                                                    </button>
                                                ))}
                                            </div>
                                    </ComposerMenu>
                                </div>
                            )}
                        </div>

                        {/* Right controls */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flexShrink: 1 }}>
                            {/* Model chip */}
                            {onModelChange && (
                                <div className="composer-chip-anchor" style={{ position: 'relative', minWidth: 0 }} ref={modelDropdownRef}>
                                    <button
                                        onClick={() => { setModelDropdownOpen(o => !o); setPromptDropdownOpen(false); setEffortDropdownOpen(false); }}
                                        disabled={disabled || isStreaming}
                                        className="composer-chip-model"
                                        style={{ ...chip, opacity: (disabled || isStreaming) ? 0.3 : 1, maxWidth: 220, minWidth: 0 }}
                                        aria-label={pairSelected ? `Choose model — currently the pair ${modelPair.primary} plus ${modelPair.secondary}` : (selectedModel ? `Choose model, currently ${selectedModel}` : 'Choose model')}
                                        aria-haspopup="true"
                                        aria-expanded={modelDropdownOpen}
                                        title={pairSelected
                                            ? `Pair: ${modelPair.primary} + ${modelPair.secondary}`
                                            : (selectedModel ? `Model: ${selectedModel}` : 'Select model')}
                                    >
                                        <Circle
                                            className="shrink-0"
                                            style={{
                                                width: 6, height: 6,
                                                fill: getModelStatusColor(selectedModelData?.status),
                                                color: getModelStatusColor(selectedModelData?.status),
                                            }}
                                        />
                                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>
                                            {selectedModel || 'Select model'}
                                        </span>
                                        {/* The "+1" rides OUTSIDE the ellipsizing span and never
                                            shrinks, so the pair stays legible as a pair even when
                                            the name is truncated to a few characters on a phone. */}
                                        {pairSelected && (
                                            <span style={{ flexShrink: 0, color: 'var(--accent)', fontWeight: 600 }}>+1</span>
                                        )}
                                        <ChevronDown
                                            className={`composer-chip-caret w-[11px] h-[11px] transition-transform duration-150 ${modelDropdownOpen ? 'rotate-180' : ''}`}
                                            strokeWidth={1.75}
                                        />
                                    </button>
                                    <ComposerMenu phone={phone} open={modelDropdownOpen} onClose={() => setModelDropdownOpen(false)} title="Model" style={{ ...popover, left: 'auto', right: 0 }} headStyle={popHeader}>
                                            <div style={phone ? undefined : { maxHeight: 280, overflowY: 'auto' }}>
                                                {/* The configured pair, as ONE entry. Choosing it sets
                                                    the composer to the PRIMARY — the model every turn
                                                    starts on, before the server decides whether to
                                                    hand over to the secondary. */}
                                                {modelPair && (
                                                    <button
                                                        key="__pair__"
                                                        onClick={() => { onModelChange(modelPair.primary); setModelDropdownOpen(false); }}
                                                        style={pairSelected ? popItemActive : popItem}
                                                        onMouseEnter={(e) => { if (!pairSelected) e.currentTarget.style.background = 'var(--bg-2)'; }}
                                                        onMouseLeave={(e) => { if (!pairSelected) e.currentTarget.style.background = 'transparent'; }}
                                                    >
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                                                            <Circle
                                                                style={{
                                                                    width: 6, height: 6,
                                                                    fill: getModelStatusColor('running'),
                                                                    color: getModelStatusColor('running'),
                                                                    flexShrink: 0,
                                                                }}
                                                            />
                                                            <span style={{ fontSize: 12.5, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>
                                                                {modelPair.primary} + {modelPair.secondary}
                                                            </span>
                                                            <span style={{
                                                                fontSize: 9, padding: '1px 5px', borderRadius: 3,
                                                                background: 'var(--accent-soft)', color: 'var(--accent)',
                                                                fontWeight: 600, letterSpacing: '.03em', textTransform: 'uppercase',
                                                                flexShrink: 0,
                                                            }}>pair</span>
                                                        </div>
                                                        <div style={{ fontSize: 11, color: 'var(--ink-3)', marginTop: 2 }}>
                                                            primary + secondary — the primary answers, the secondary takes over on real work
                                                        </div>
                                                        {(speedOf(modelPair.primary) || speedOf(modelPair.secondary)) && (
                                                            <div style={{ fontSize: 10.5, color: 'var(--ink-4)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                                {`${modelPair.primary}${speedOf(modelPair.primary) ? ` ${speedOf(modelPair.primary)}` : ''} · ${modelPair.secondary}${speedOf(modelPair.secondary) ? ` ${speedOf(modelPair.secondary)}` : ''}`}
                                                            </div>
                                                        )}
                                                    </button>
                                                )}
                                                {modelPair && soloModels.length > 0 && (
                                                    <div style={{ ...popHeader, borderTop: '1px solid var(--rule)', marginTop: 4, paddingTop: 8 }}>
                                                        Or a single model
                                                    </div>
                                                )}
                                                {runningModels.length === 0 ? (
                                                    <div style={{ padding: '10px 12px', textAlign: 'center' }}>
                                                        <div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>No models running</div>
                                                        <div style={{ fontSize: 10.5, color: 'var(--ink-4)', marginTop: 2 }}>Load a model from the main app</div>
                                                    </div>
                                                ) : soloModels.map(m => (
                                                    <button
                                                        key={m.name}
                                                        onClick={() => { onModelChange(m.name); setModelDropdownOpen(false); }}
                                                        style={selectedModel === m.name ? popItemActive : popItem}
                                                        onMouseEnter={(e) => { if (selectedModel !== m.name) e.currentTarget.style.background = 'var(--bg-2)'; }}
                                                        onMouseLeave={(e) => { if (selectedModel !== m.name) e.currentTarget.style.background = 'transparent'; }}
                                                    >
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                                            <Circle
                                                                style={{
                                                                    width: 6, height: 6,
                                                                    fill: getModelStatusColor(m.status),
                                                                    color: getModelStatusColor(m.status),
                                                                    flexShrink: 0,
                                                                }}
                                                            />
                                                            <span style={{ fontSize: 12.5, fontWeight: 500 }}>{m.name}</span>
                                                            {m.backend && (
                                                                <span style={{
                                                                    fontSize: 9, padding: '1px 5px', borderRadius: 3,
                                                                    background: 'var(--accent-soft)', color: 'var(--accent)',
                                                                    fontWeight: 600, letterSpacing: '.03em', textTransform: 'uppercase',
                                                                }}>
                                                                    {m.backend === 'sglang' ? 'sglang' : m.backend === 'llamacpp' ? 'llama.cpp' : m.backend}
                                                                </span>
                                                            )}
                                                        </div>
                                                        {(m.contextSize || speedOf(m.name)) && (
                                                            <div style={{ fontSize: 11, color: 'var(--ink-3)', marginTop: 2 }}>
                                                                {[m.contextSize ? `${Math.round(m.contextSize / 1000)}k context` : '', speedOf(m.name)].filter(Boolean).join(' · ')}
                                                            </div>
                                                        )}
                                                    </button>
                                                ))}
                                                {modelPair && soloModels.length === 0 && (
                                                    <div style={{ padding: '8px 10px', fontSize: 10.5, color: 'var(--ink-4)' }}>
                                                        No other models loaded
                                                    </div>
                                                )}
                                            </div>
                                    </ComposerMenu>
                                </div>
                            )}

                            {/* Reasoning effort chip */}
                            {onReasoningEffortChange && (
                                <div className="composer-chip-anchor" style={{ position: 'relative', minWidth: 0 }} ref={effortDropdownRef}>
                                    <button
                                        onClick={() => { setEffortDropdownOpen(o => !o); setModelDropdownOpen(false); setPromptDropdownOpen(false); }}
                                        disabled={disabled || isStreaming}
                                        className="composer-chip-persona composer-chip-effort"
                                        style={{ ...(effortIsSet ? chipActive : chip), opacity: (disabled || isStreaming) ? 0.3 : 1, maxWidth: 120, minWidth: 0 }}
                                        aria-label={`Reasoning effort, currently ${effortLevel.label}`}
                                        aria-haspopup="true"
                                        aria-expanded={effortDropdownOpen}
                                        title={effortIsSet ? `Reasoning effort: ${effortLevel.label}` : 'Reasoning effort'}
                                    >
                                        <Gauge className="w-[13px] h-[13px] shrink-0" strokeWidth={1.75} />
                                        {!compactChips && (
                                            <span className="composer-chip-label" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>
                                                {effortIsSet ? effortLevel.label : 'Effort'}
                                            </span>
                                        )}
                                        <ChevronDown className={`composer-chip-caret w-[11px] h-[11px] transition-transform duration-150 ${effortDropdownOpen ? 'rotate-180' : ''}`} strokeWidth={1.75} />
                                    </button>
                                    <ComposerMenu phone={phone} open={effortDropdownOpen} onClose={() => setEffortDropdownOpen(false)} title="Reasoning effort" style={{ ...popover, left: 'auto', right: 0 }} headStyle={popHeader}>
                                            <div>
                                                {EFFORT_LEVELS.map((lvl) => (
                                                    <button
                                                        key={lvl.id}
                                                        onClick={() => { onReasoningEffortChange(lvl.id); setEffortDropdownOpen(false); }}
                                                        style={effortLevel.id === lvl.id ? popItemActive : popItem}
                                                        onMouseEnter={(e) => { if (effortLevel.id !== lvl.id) e.currentTarget.style.background = 'var(--bg-2)'; }}
                                                        onMouseLeave={(e) => { if (effortLevel.id !== lvl.id) e.currentTarget.style.background = 'transparent'; }}
                                                    >
                                                        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, minWidth: 0 }}>
                                                            <span style={{ fontSize: 12.5, fontWeight: 500, flexShrink: 0, minWidth: 52 }}>{lvl.label}</span>
                                                            <span style={{ fontSize: 11, color: 'var(--ink-3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{lvl.desc}</span>
                                                        </div>
                                                    </button>
                                                ))}
                                            </div>
                                            {(effortSupportNote || effortLoadedOff || effortModelLevels) && (
                                                <div style={{ borderTop: '1px solid var(--rule)', marginTop: 4, padding: '6px 10px 4px', fontSize: 10.5, color: 'var(--ink-3)', lineHeight: 1.4 }}>
                                                    {effortSupportNote && <div>{effortSupportNote}</div>}
                                                    {effortModelLevels && <div>This model offers: {effortModelLevels.map(l => (EFFORT_LEVELS.find(x => x.id === l) || { label: l }).label).join(', ')} — other levels use the nearest one</div>}
                                                    {effortLoadedOff && <div>Model was loaded with thinking off — Low/Medium/High/X-High turn it on per request</div>}
                                                </div>
                                            )}
                                    </ComposerMenu>
                                </div>
                            )}

                            {isStreaming ? (
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                    {canQueue && (
                                        <button
                                            onClick={handleSend}
                                            className="tap-feedback"
                                            style={{
                                                ...sendBtn,
                                                background: 'var(--accent-soft)',
                                                color: 'var(--accent)',
                                            }}
                                            onMouseEnter={(e) => e.currentTarget.style.transform = 'scale(1.05)'}
                                            onMouseLeave={(e) => e.currentTarget.style.transform = 'scale(1)'}
                                            aria-label="Queue message"
                                            title="Queue — sends when the current response finishes"
                                        >
                                            <Send className="w-[15px] h-[15px]" strokeWidth={2} />
                                        </button>
                                    )}
                                    <button
                                        onClick={onStop}
                                        style={stopBtn}
                                        className="tap-feedback"
                                        onMouseEnter={(e) => e.currentTarget.style.transform = 'scale(1.05)'}
                                        onMouseLeave={(e) => e.currentTarget.style.transform = 'scale(1)'}
                                        aria-label="Stop"
                                        title="Stop"
                                    >
                                        <Square className="w-3 h-3 fill-current" />
                                    </button>
                                </div>
                            ) : (
                                <button
                                    onClick={handleSend}
                                    disabled={!canSend}
                                    className="tap-feedback"
                                    style={{
                                        ...sendBtn,
                                        opacity: canSend ? 1 : 0.4,
                                        cursor: canSend ? 'pointer' : 'default',
                                    }}
                                    onMouseEnter={(e) => { if (canSend) e.currentTarget.style.transform = 'scale(1.05)'; }}
                                    onMouseLeave={(e) => { e.currentTarget.style.transform = 'scale(1)'; }}
                                    aria-label="Send"
                                    title="Send"
                                >
                                    <Send className="w-[15px] h-[15px]" strokeWidth={2} />
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Inline drag indicator */}
                    {isDragOver && (
                        <div
                            style={{
                                position: 'absolute', inset: 0,
                                display: 'flex', alignItems: 'center', justifyContent: 'center',
                                background: 'color-mix(in oklab, var(--surface) 90%, transparent)',
                                borderRadius: 14, backdropFilter: 'blur(4px)',
                                pointerEvents: 'none',
                            }}
                            className="animate-fade-in"
                            aria-hidden="true"
                        >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--accent)' }}>
                                <Upload className="w-5 h-5 animate-bounce" />
                                <span style={{ fontWeight: 500 }}>Drop to attach</span>
                            </div>
                        </div>
                    )}
                </div>

                {/* Context usage row */}
                <div className={`composer-ctx${contextStats.usagePercent > 70 ? ' is-high' : ''}`} style={{
                    display: 'flex', alignItems: 'center', gap: 12,
                    padding: '6px 8px 0',
                    fontSize: 10.5, color: 'var(--ink-4)',
                }}>
                    <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <span>{contextStats.messageCount} msgs</span>
                        <span>·</span>
                        <div style={{ width: 56, height: 4, borderRadius: 2, background: 'var(--rule)', overflow: 'hidden' }}>
                            <div
                                style={{
                                    height: '100%',
                                    width: `${contextStats.usagePercent}%`,
                                    background: contextStats.usagePercent > 90
                                        ? 'var(--danger)'
                                        : contextStats.usagePercent > 70
                                            ? 'var(--warning, #f59e0b)'
                                            : 'var(--ok)',
                                    transition: 'width .3s',
                                }}
                            />
                        </div>
                        <span style={{
                            fontFamily: 'var(--font-mono)',
                            color: contextStats.isUnlimited ? 'var(--ink-4)'
                                : contextStats.usagePercent > 90 ? 'var(--danger)'
                                : contextStats.usagePercent > 70 ? 'var(--warning, #f59e0b)'
                                : 'var(--ink-4)',
                        }}>
                            ~{(contextStats.estimatedTokens / 1000).toFixed(1)}k / {contextStats.isUnlimited ? '∞' : `${(contextStats.maxTokens / 1000).toFixed(0)}k`}
                        </span>
                    </span>
                </div>
            </div>

            <style>{`
                @keyframes fade-in { from { opacity: 0; } to { opacity: 1; } }
                @keyframes slide-up {
                    from { opacity: 0; transform: translateY(8px); }
                    to { opacity: 1; transform: translateY(0); }
                }
                .animate-fade-in { animation: fade-in 0.2s ease-out; }
                .animate-slide-up { animation: slide-up 0.2s ease-out; }
            `}</style>

            {previewAttachment && (
                <FilePreviewModal
                    attachment={previewAttachment}
                    onClose={() => setPreviewAttachment(null)}
                />
            )}
        </>
    );
}
