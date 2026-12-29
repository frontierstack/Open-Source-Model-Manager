import { create } from 'zustand';
import { devtools, persist } from 'zustand/middleware';
import { layoutId } from '../utils/chatLayouts';
import { styleSettings } from '../utils/answerStyles';
import { useArgus } from '../utils/argus';

// Storage key constants
const STORAGE_KEYS = {
    THEME: 'chat-theme',
    SYSTEM_PROMPTS: 'chat-system-prompts',
    SETTINGS: 'chat-settings',
    ACTIVE_CONVERSATION: 'chat-active-conversation-id',
    FOLDERS: 'chat-folders',
    CONVERSATION_FOLDER_MAP: 'chat-conversation-folder-map'
};

// Load persisted data from localStorage
const loadFromStorage = (key, defaultValue) => {
    try {
        const stored = localStorage.getItem(key);
        return stored ? JSON.parse(stored) : defaultValue;
    } catch (e) {
        console.error(`Failed to load ${key} from localStorage:`, e);
        return defaultValue;
    }
};

// Save data to localStorage
const saveToStorage = (key, value) => {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
        console.error(`Failed to save ${key} to localStorage:`, e);
    }
};

// Migrate old settings - clear hardcoded maxTokens defaults
const migrateSettings = () => {
    try {
        const stored = localStorage.getItem(STORAGE_KEYS.SETTINGS);
        if (stored) {
            const settings = JSON.parse(stored);
            let dirty = false;

            // If maxTokens was set to old hardcoded default (1024), reset to null
            // so it uses the model's context window dynamically
            if (settings.maxTokens === 1024) {
                settings.maxTokens = null;
                dirty = true;
                console.log('[Settings] Migrated maxTokens from 1024 to null (dynamic)');
            }

            // Layouts were renamed and rebuilt on 2026-12-24.
            if (settings.chatStyle && settings.chatStyle !== layoutId(settings.chatStyle)) {
                settings.chatStyle = layoutId(settings.chatStyle);
                dirty = true;
            }

            // Temperature 0.7 with top P 1.0 is what everybody was given
            // before 2026-12-24, not something they picked. Once: exactly these
            // two become the Everyday style, anything else stays as it is.
            if (!settings.answerStylesAdded) {
                if ((settings.temperature ?? 0.7) === 0.7 && (settings.topP ?? 1) === 1) {
                    Object.assign(settings, styleSettings('everyday'));
                }
                settings.answerStylesAdded = true;
                dirty = true;
            }

            // One-time clear of the role defaults that were shipped as
            // concrete values. They were never a user CHOICE, but the chat
            // sends every set field in the request body and the body beats the
            // Models page — so a stored 'auto' / 'off' silently overrode the
            // server-wide setting on every turn. '' means "use the server
            // default"; the Settings panel offers it explicitly.
            if (!settings.roleDefaultsCleared) {
                if (settings.roleMode === 'auto') settings.roleMode = '';
                if (settings.roleReview === 'off') settings.roleReview = '';
                settings.roleDefaultsCleared = true;
                dirty = true;
                console.log('[Settings] Cleared the shipped role defaults so the server-wide setting applies');
            }

            // Two-model roles, two older generations — and they migrate
            // DIFFERENTLY, because the meaning of `rolePrimaryModel` flipped.
            //
            // Gen 2 (`roleHelperModel`): the primary wrote every answer and
            // the helper only assisted. Today the primary is the everyday model
            // and the secondary is the one that takes over on substantial work
            // — so the two SWAP.
            //
            // Gen 1 (`roleCheckerModel`): the primary was already the everyday
            // model doing the work and the checker was the one that looked the
            // answer over, which is the direction we are back to — so the
            // primary stays put and the checker simply becomes the secondary.
            if (settings.roleHelperModel !== undefined) {
                if (!settings.roleSecondaryModel) {
                    settings.roleSecondaryModel = settings.rolePrimaryModel || '';
                    settings.rolePrimaryModel = settings.roleHelperModel || '';
                }
                delete settings.roleHelperModel;
                dirty = true;
                console.log('[Settings] Migrated roleHelperModel -> swapped primary/secondary');
            } else if (settings.roleCheckerModel !== undefined) {
                if (!settings.roleSecondaryModel) settings.roleSecondaryModel = settings.roleCheckerModel || '';
                delete settings.roleCheckerModel;
                dirty = true;
                console.log('[Settings] Migrated roleCheckerModel -> roleSecondaryModel');
            }
            if (settings.roleHandoff !== undefined) {
                if (settings.roleMode === undefined && typeof settings.roleHandoff === 'string') {
                    settings.roleMode = settings.roleHandoff;
                }
                delete settings.roleHandoff;
                dirty = true;
                console.log('[Settings] Migrated roleHandoff -> roleMode');
            }
            if (settings.roleCheckFinal !== undefined) {
                if (settings.roleReview === undefined) {
                    settings.roleReview = settings.roleCheckFinal === true
                        ? 'note'
                        : (typeof settings.roleCheckFinal === 'string' ? settings.roleCheckFinal : 'off');
                }
                delete settings.roleCheckFinal;
                dirty = true;
                console.log('[Settings] Migrated roleCheckFinal -> roleReview');
            }
            if (settings.roleConsult !== undefined) {
                if (settings.roleLegwork === undefined && typeof settings.roleConsult === 'boolean') {
                    settings.roleLegwork = settings.roleConsult;
                }
                delete settings.roleConsult;
                dirty = true;
                console.log('[Settings] Migrated roleConsult -> roleLegwork');
            }

            if (dirty) {
                localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(settings));
            }
        }

        // Theme lives in its own localStorage key, not inside settings.
        // Retired themes must be remapped or the body gets a `theme-<gone>`
        // class with no variables behind it and the UI renders unthemed.
        const RETIRED_THEMES = {
            vesper: 'mocha',
            matrix: 'everforest',   // removed; Everforest is the green option now
            crimson: 'tokyonight',  // removed; Tokyo Night took its Vibrant slot
        };
        const storedTheme = localStorage.getItem(STORAGE_KEYS.THEME);
        if (storedTheme) {
            // localStorage stores JSON-encoded strings here
            const parsed = (() => { try { return JSON.parse(storedTheme); } catch { return storedTheme; } })();
            const replacement = RETIRED_THEMES[parsed];
            if (replacement) {
                localStorage.setItem(STORAGE_KEYS.THEME, JSON.stringify(replacement));
                console.log(`[Settings] Migrated theme ${parsed} -> ${replacement} (${parsed} removed)`);
            }
        }
    } catch (e) {
        console.error('Failed to migrate settings:', e);
    }
};

// Run migration on load
migrateSettings();

/**
 * Chat Store
 * Manages conversations, messages, chat settings, theme, and user info
 */
// /api/system-prompts?full=1 → the list the UI works with. A prompt is its
// instructions plus, when one is attached, a template the output must follow:
// { id, name, content, template: { name, code, strict, kind, mode, summary } | null }.
export function promptsFromApi(data) {
    if (Array.isArray(data)) return data;
    if (!data || typeof data !== 'object') return [];
    return Object.entries(data).map(([name, v]) => {
        const obj = v && typeof v === 'object';
        const tpl = obj && v.template && typeof v.template.code === 'string' && v.template.code.trim() ? v.template : null;
        return { id: name, name, content: obj ? (v.content || '') : (v || ''), template: tpl };
    });
}

export const useChatStore = create(
    devtools((set, get) => ({
        // ==================== State ====================

        // Conversations
        conversations: [],
        // Restored from localStorage so that a browser refresh reopens the
        // last-viewed conversation (and its memories) without requiring
        // the user to re-click a sidebar item. Falls back to null if no
        // prior selection exists.
        activeConversationId: loadFromStorage(STORAGE_KEYS.ACTIVE_CONVERSATION, null),
        // Top-level view switch: 'chat' (default) or 'argus' (the agent's own
        // full-screen view). Not persisted — always start in chat.
        view: 'chat',
        messages: [],

        // Streaming
        isStreaming: false,
        streamingContent: '',
        streamingToolDrafts: {},
        streamingReasoning: '',
        // Native tool calls observed during the current stream. Each entry:
        //   { tool_call_id, name, arguments, status: 'running'|'success'|'failed',
        //     preview?, durationMs?, startedAt }
        // Displayed live in the streaming bubble and merged into the final
        // assistant message on commit.
        streamingToolCalls: [],

        // Two-model hand-off for the CURRENT turn only (never persisted):
        //   { phase: 'first_pass' | 'lead', assistant, lead, reason,
        //     firstPassSeconds, briefChars,
        //     jobs: [{ id, name, status: 'running'|'done'|'failed', calls,
        //             current, startedAt, seconds }] }
        // `jobs` are the background jobs the lead handed BACK to the primary
        // (ask_assistant); they are recorded on the committed message as
        // `assistantJobs` so the transcript still shows the parallel work.
        // Drives the live "who is working right now" rows in the streaming
        // bubble. Cleared wherever streamingStatus is.
        streamingHandoff: null,

        // When the server swapped the draft in place (a held revision or a
        // checker edit) — the bubble flashes so the change reads as a polish,
        // not a glitch. Timestamp; stale once the next stream starts.
        streamingRevisedAt: 0,

        // The assistant message whose Working notes should mount OPEN: the
        // one just committed from a stream. The committed bubble is a fresh
        // mount (its key is the message id, the live bubble's is not), so
        // without this the notes folded the instant the turn ended and the
        // answer jumped up as the user started reading. Consumed on mount.
        notesOpenMessageId: null,
        // Working notes start folded; this records that the user opened them
        // on the LIVE bubble, so the committed bubble mounts open too.
        streamingNotesOpen: false,

        // Optional server-driven status for the streaming bubble (chunking,
        // synthesizing, etc.). Cleared when streaming ends or when token
        // content arrives. Shape: { kind, text } or null.
        streamingStatus: null,

        // Collapse state: object mapping messageId -> true. Lives in the store
        // (not local component state) so it survives React remounts/re-renders.
        // The streaming message uses the key '__streaming__'.
        collapsedMessageIds: {},

        // Attachments
        attachments: [],

        // Theme (persisted to localStorage)
        theme: loadFromStorage(STORAGE_KEYS.THEME, 'dark'),

        // System Prompts — server is source of truth. Previously persisted
        // to localStorage, which caused deleted prompts to linger on the UI
        // after a reload (store hydrated stale data before the network GET
        // populated the fresh list). Always start empty; the app's
        // loadSystemPrompts() on boot populates via /api/system-prompts.
        systemPrompts: [],

        // Folders — client-side only, { id, name, order, createdAt }[]
        folders: loadFromStorage(STORAGE_KEYS.FOLDERS, []),
        // Map of { [conversationId]: folderId } — conversations not in map are unassigned
        conversationFolderMap: loadFromStorage(STORAGE_KEYS.CONVERSATION_FOLDER_MAP, {}),

        // User Info
        user: null,

        // Settings
        // maxTokens: null means "use model's context window" (dynamic)
        // The order here matters: built-in defaults first, persisted values
        // last so a user toggle survives reloads. Previously
        // `codePreviewEnabled: false` sat AFTER the spread which silently
        // reset the user's choice on every page load.
        settings: {
            model: null,
            // How freely words are picked: temperature, topP and the name of
            // the last ready-made style (utils/answerStyles.js).
            ...styleSettings('everyday'),
            // Reasoning effort for thinking models: 'default' | 'off' | 'low' | 'medium' | 'high' | 'xhigh'
            reasoningEffort: 'default',
            maxTokens: null,  // null = use model's context window dynamically
            selectedSystemPromptId: null,
            fontSize: 'medium',
            fontFamily: 'system',
            // Live code previewer — default OFF so arbitrary code blocks
            // from the model never execute without the user opting in.
            // The persisted value in localStorage takes precedence (spread
            // below) so a user who turned it on stays opted in across
            // reloads.
            codePreviewEnabled: false,
            // Core memory — ON by default. When true, the server stops
            // injecting, extracting, and recording memories for this user.
            // Synced to the server (see serverPreferencesSync) so the backend
            // can honor it; managed in the webapp Memory tab.
            memoryDisabled: false,
            // Two-model pairing. The PRIMARY is the everyday model and answers
            // most turns on its own, so a quick question starts and finishes
            // there. The SECONDARY is held in reserve: it stays out until the
            // ask is substantial, then takes the lead and writes the answer
            // itself while the primary runs background legwork for it. Neither
            // role implies anything about model size or speed. '' on a model/mode/review
            // field = "use the server default" (set on the Models page). Synced
            // to the server so API callers get the same roles; also sent on
            // every request so the server never depends on the prefs sync
            // having landed.
            rolePrimaryModel: '',
            roleSecondaryModel: '',
            // When the SECONDARY takes over:
            // 'off' | 'auto' (only on substantial work) | 'always' | '' (server default)
            // '' means USE THE SERVER DEFAULT. These must not default to a
            // concrete value: modelRolesFromSettings sends every truthy field
            // in the request body, and the body WINS over the Models page — so
            // a default of 'auto' silently overrode an admin's "Every turn" on
            // every single request (user-reported: the secondary never ran).
            roleMode: '',
            // The primary prepares a short brief before the secondary starts.
            roleFirstPass: true,
            // The secondary hands jobs BACK to the primary, run concurrently.
            roleLegwork: true,
            // On turns the PRIMARY answered alone, what the secondary does:
            // 'off' | 'note' (append the verdict) | 'edit' (hands back a
            // corrected version) | '' (server default)
            roleReview: '',        // '' = use the server default (see roleMode)
            // The secondary reviews parallel worker-agent reports.
            roleCheckWorkers: false,
            // Marks of the one-time steps in migrateSettings. They are only for
            // settings saved before them: without the marks here, what a new
            // user picks would be "migrated" away on the next visit.
            answerStylesAdded: true,
            roleDefaultsCleared: true,
            ...loadFromStorage(STORAGE_KEYS.SETTINGS, {}),
        },

        // ==================== Theme Actions ====================

        setTheme: (theme) => {
            saveToStorage(STORAGE_KEYS.THEME, theme);
            set({ theme });
        },

        // ==================== User Actions ====================

        setUser: (user) => set({ user }),

        clearUser: () => set({ user: null }),

        // ==================== System Prompt Actions ====================

        setSystemPrompts: (systemPrompts) => set({ systemPrompts }),

        addSystemPrompt: (prompt) => set(state => ({
            systemPrompts: [...state.systemPrompts, prompt],
        })),

        updateSystemPrompt: (id, updates) => set(state => ({
            systemPrompts: state.systemPrompts.map(p =>
                p.id === id ? { ...p, ...updates } : p
            ),
        })),

        deleteSystemPrompt: (id) => set(state => {
            const newPrompts = state.systemPrompts.filter(p => p.id !== id);
            // Clear selection if deleted prompt was selected
            const newSettings = state.settings.selectedSystemPromptId === id
                ? { ...state.settings, selectedSystemPromptId: null }
                : state.settings;
            if (state.settings.selectedSystemPromptId === id) {
                saveToStorage(STORAGE_KEYS.SETTINGS, newSettings);
            }
            return {
                systemPrompts: newPrompts,
                settings: newSettings
            };
        }),

        selectSystemPrompt: (id) => set(state => {
            const newSettings = { ...state.settings, selectedSystemPromptId: id };
            saveToStorage(STORAGE_KEYS.SETTINGS, newSettings);
            return { settings: newSettings };
        }),

        getSelectedSystemPrompt: () => {
            const state = get();
            if (!state.settings.selectedSystemPromptId) return null;
            return state.systemPrompts.find(p => p.id === state.settings.selectedSystemPromptId);
        },

        // ==================== Conversation Actions ====================

        setConversations: (conversations) => set({ conversations }),

        setActiveConversation: (conversationId) => {
            saveToStorage(STORAGE_KEYS.ACTIVE_CONVERSATION, conversationId);
            set(state => ({
                activeConversationId: conversationId,
                // Only keep messages if staying on same conversation; otherwise clear streaming
                // but DON'T clear messages[] - let loadConversationMessages() replace them
                // This prevents flash of empty state and race conditions during long streaming
                streamingContent: '',
                streamingToolDrafts: {},
                streamingReasoning: '',
                streamingStatus: null,
                streamingHandoff: null,
                isStreaming: false
            }));
        },

        // Switch the top-level view ('chat' | 'argus').
        setView: (view) => set({ view: view === 'argus' ? 'argus' : 'chat' }),
        // Open Argus, on one of its screens or on a job.
        openArgus: ({ screen, jobId } = {}) => {
            useArgus.getState().go(jobId ? 'job' : (screen || 'overview'), jobId || null);
            set({ view: 'argus' });
        },

        // Create a new conversation and set it as active
        createNewConversation: (conversation) => {
            saveToStorage(STORAGE_KEYS.ACTIVE_CONVERSATION, conversation.id);
            set(state => ({
                conversations: [conversation, ...state.conversations],
                activeConversationId: conversation.id,
                messages: [],
                streamingContent: '',
                streamingToolDrafts: {},
                streamingReasoning: '',
                streamingStatus: null,
                streamingHandoff: null,
                isStreaming: false,
                attachments: []
            }));
        },

        addConversation: (conversation) => set(state => ({
            conversations: [conversation, ...state.conversations]
        })),

        updateConversation: (id, updates) => set(state => ({
            conversations: state.conversations.map(c =>
                c.id === id ? { ...c, ...updates } : c
            )
        })),

        deleteConversation: (id) => {
            const current = get().activeConversationId;
            if (current === id) saveToStorage(STORAGE_KEYS.ACTIVE_CONVERSATION, null);
            set(state => {
                // Remove from folder map
                const newMap = { ...state.conversationFolderMap };
                if (newMap[id]) {
                    delete newMap[id];
                    saveToStorage(STORAGE_KEYS.CONVERSATION_FOLDER_MAP, newMap);
                }
                return {
                    conversations: state.conversations.filter(c => c.id !== id),
                    activeConversationId: state.activeConversationId === id ? null : state.activeConversationId,
                    messages: state.activeConversationId === id ? [] : state.messages,
                    conversationFolderMap: newMap,
                };
            });
        },

        // ==================== Folder Actions ====================

        createFolder: (name) => {
            const trimmed = (name || '').trim();
            if (!trimmed) return null;
            const folder = {
                id: `folder-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                name: trimmed,
                order: get().folders.length,
                createdAt: new Date().toISOString(),
            };
            set(state => {
                const newFolders = [...state.folders, folder];
                saveToStorage(STORAGE_KEYS.FOLDERS, newFolders);
                return { folders: newFolders };
            });
            return folder;
        },

        renameFolder: (id, name) => {
            const trimmed = (name || '').trim();
            if (!trimmed) return;
            set(state => {
                const newFolders = state.folders.map(f =>
                    f.id === id ? { ...f, name: trimmed } : f
                );
                saveToStorage(STORAGE_KEYS.FOLDERS, newFolders);
                return { folders: newFolders };
            });
        },

        deleteFolder: (id) => {
            set(state => {
                const newFolders = state.folders.filter(f => f.id !== id);
                // Strip any assignments to this folder (conversations become unassigned)
                const newMap = { ...state.conversationFolderMap };
                let mapDirty = false;
                for (const [convId, folderId] of Object.entries(newMap)) {
                    if (folderId === id) {
                        delete newMap[convId];
                        mapDirty = true;
                    }
                }
                saveToStorage(STORAGE_KEYS.FOLDERS, newFolders);
                if (mapDirty) saveToStorage(STORAGE_KEYS.CONVERSATION_FOLDER_MAP, newMap);
                return { folders: newFolders, conversationFolderMap: newMap };
            });
        },

        setConversationFolder: (conversationId, folderId) => {
            set(state => {
                const newMap = { ...state.conversationFolderMap };
                if (folderId == null) {
                    delete newMap[conversationId];
                } else {
                    newMap[conversationId] = folderId;
                }
                saveToStorage(STORAGE_KEYS.CONVERSATION_FOLDER_MAP, newMap);
                return { conversationFolderMap: newMap };
            });
        },

        reorderFolders: (ids) => {
            set(state => {
                const byId = new Map(state.folders.map(f => [f.id, f]));
                const next = [];
                ids.forEach((id, idx) => {
                    const f = byId.get(id);
                    if (f) {
                        next.push({ ...f, order: idx });
                        byId.delete(id);
                    }
                });
                // Append any folders not in the supplied ids list (safety)
                byId.forEach(f => next.push({ ...f, order: next.length }));
                saveToStorage(STORAGE_KEYS.FOLDERS, next);
                return { folders: next };
            });
        },

        // Bulk replace — used by serverPreferencesSync to apply the
        // per-account folder state pulled from /api/me/preferences so
        // folders persist across browsers/devices, not just localStorage.
        setFolders: (folders) => set(() => {
            const next = Array.isArray(folders) ? folders : [];
            saveToStorage(STORAGE_KEYS.FOLDERS, next);
            return { folders: next };
        }),

        setConversationFolderMap: (map) => set(() => {
            const next = (map && typeof map === 'object' && !Array.isArray(map)) ? map : {};
            saveToStorage(STORAGE_KEYS.CONVERSATION_FOLDER_MAP, next);
            return { conversationFolderMap: next };
        }),

        // Start a fresh chat (clears active conversation without deleting it)
        startNewChat: () => {
            saveToStorage(STORAGE_KEYS.ACTIVE_CONVERSATION, null);
            set({
                activeConversationId: null,
                messages: [],
                streamingContent: '',
                streamingToolDrafts: {},
                streamingReasoning: '',
                streamingStatus: null,
                streamingHandoff: null,
                isStreaming: false,
                attachments: []
            });
        },

        // ==================== Message Actions ====================

        setMessages: (messages) => set({ messages }),

        addMessage: (message) => set(state => ({
            messages: [...state.messages, message]
        })),

        updateLastMessage: (content) => set(state => {
            const messages = [...state.messages];
            if (messages.length > 0) {
                messages[messages.length - 1] = {
                    ...messages[messages.length - 1],
                    content
                };
            }
            return { messages };
        }),

        updateMessage: (index, updates) => set(state => {
            const messages = [...state.messages];
            if (index >= 0 && index < messages.length) {
                messages[index] = { ...messages[index], ...updates };
            }
            return { messages };
        }),

        removeMessage: (index) => set(state => ({
            messages: state.messages.filter((_, i) => i !== index)
        })),

        // ==================== Streaming Actions ====================

        setStreaming: (isStreaming) => set({ isStreaming }),

        setStreamingContent: (streamingContent) => set({ streamingContent }),

        // Code being written INSIDE a streaming tool call (create_file etc.) —
        // read out of the partial arguments so the Artifacts panel shows it live.
        // Live code drafts for tool calls in flight THIS turn, keyed by the
        // call's turn index. A single slot lost every file but the newest when
        // a turn wrote several (create_file A, then B) — each new call
        // overwrote the last, so finished files vanished from the panel until
        // the whole message committed. Merge by key so all stay visible.
        upsertStreamingToolDraft: (draft) => set((state) => {
            if (!draft || draft.tcIndex == null) return {};
            return { streamingToolDrafts: { ...state.streamingToolDrafts, [draft.tcIndex]: draft } };
        }),
        clearStreamingToolDrafts: () => set({ streamingToolDrafts: {} }),

        setStreamingReasoning: (streamingReasoning) => set({ streamingReasoning }),

        appendStreamingContent: (content) => set(state => ({
            streamingContent: state.streamingContent + content
        })),

        appendStreamingReasoning: (reasoning) => set(state => ({
            streamingReasoning: state.streamingReasoning + reasoning
        })),

        // Record a newly-started server-side tool call.
        startStreamingToolCall: (tc) => set(state => ({
            streamingToolCalls: [
                ...state.streamingToolCalls,
                {
                    tool_call_id: tc.tool_call_id,
                    name: tc.name,
                    arguments: tc.arguments || '',
                    // The model's one-line reason for the call (live commentary).
                    purpose: tc.purpose || undefined,
                    // WHICH model made this call. Only set when two models are
                    // paired on the turn (the lead writing, or the primary
                    // during its first pass) — a single-model chat leaves it
                    // undefined and the chip shows no attribution.
                    model: tc.model || undefined,
                    // Assistant content length when this call was dispatched —
                    // the narration before it ends there (see splitNarration).
                    contentOffset: Number.isFinite(tc.contentOffset) ? tc.contentOffset : undefined,
                    status: 'running',
                    startedAt: Date.now(),
                    // Sandbox policy, piped through from the server so the
                    // chip UI can label this call. undefined is fine — the
                    // chip renders no badge in that case (e.g. for very
                    // old conversations restored from disk).
                    sandboxed: tc.sandboxed,
                    sandboxSource: tc.source,
                    sandboxNetwork: tc.network,
                    sandboxWorkspace: tc.workspace,
                },
            ],
        })),

        // Patch an in-flight tool call (live progress from a long-running tool,
        // e.g. delegate's worker-agent status lines) without finishing it.
        patchStreamingToolCall: (toolCallId, patch) => set(state => ({
            streamingToolCalls: state.streamingToolCalls.map(existing =>
                existing.tool_call_id === toolCallId ? { ...existing, ...patch } : existing),
        })),

        // Update an in-flight tool call with its result.
        finishStreamingToolCall: (tc) => set(state => {
            const next = state.streamingToolCalls.map(existing => {
                if (existing.tool_call_id !== tc.tool_call_id) return existing;
                return {
                    ...existing,
                    status: tc.error ? 'failed' : 'success',
                    // A tool may restate its purpose in the past tense when it
                    // finishes (the two-model hand-off chips do).
                    ...(tc.purpose ? { purpose: tc.purpose } : {}),
                    preview: tc.preview,
                    // Full parsed tool result — lets the UI render search
                    // sources / URL snippets / anything structured without
                    // re-parsing the truncated preview.
                    result: tc.result,
                    // Pages a web call returned, sent on their own when the
                    // result itself was too big for the frame.
                    ...(tc.sources ? { sources: tc.sources } : {}),
                    ...(tc.webRoute ? { webRoute: tc.webRoute } : {}),
                    error: tc.error,
                    durationMs: Date.now() - existing.startedAt,
                };
            });
            return { streamingToolCalls: next };
        }),

        clearStreamingToolCalls: () => set({ streamingToolCalls: [] }),
        // Replace the whole list — used when reconnecting to a background
        // stream, whose completed chips + in-flight calls come from the server.
        setStreamingToolCalls: (list) => set({ streamingToolCalls: Array.isArray(list) ? list : [] }),

        setStreamingStatus: (streamingStatus) => set({ streamingStatus }),

        // Live two-model hand-off. `handoff` and `assistant_progress` frames
        // arrive independently and each must keep the other's fields, so the
        // patch merges rather than replaces. Pass null to clear.
        setStreamingHandoff: (streamingHandoff) => set({ streamingHandoff }),
        markStreamingRevised: () => set({ streamingRevisedAt: Date.now() }),
        patchStreamingHandoff: (patch) => set(state => (
            patch ? { streamingHandoff: { ...(state.streamingHandoff || {}), ...patch } } : {}
        )),

        // Atomically append the final assistant message(s) AND clear the
        // streaming state in one set() call. Doing these separately (append
        // first, clear in a later finally block) left a one-frame window
        // where both the messages-list bubble and the StreamingMessage
        // bubble rendered simultaneously — the user saw the response "under"
        // the final bubble for a moment before the streaming one unmounted.
        // Accepts a single message object or an array (for the partial +
        // error two-bubble case on in-stream errors).
        commitStreamingMessage: (messageOrArray) => set(state => {
            const toAdd = Array.isArray(messageOrArray)
                ? messageOrArray.filter(Boolean)
                : messageOrArray ? [messageOrArray] : [];
            const lastAssistant = [...toAdd].reverse().find(m => m && m.role === 'assistant' && m.id);
            return {
                messages: toAdd.length ? [...state.messages, ...toAdd] : state.messages,
                notesOpenMessageId: (lastAssistant && state.streamingNotesOpen) ? lastAssistant.id : state.notesOpenMessageId,
                streamingNotesOpen: false,
                streamingContent: '',
                streamingToolDrafts: {},
                streamingReasoning: '',
                streamingStatus: null,
                streamingHandoff: null,
                streamingRevisedAt: 0,
                streamingToolCalls: [],
                isStreaming: false,
                collapsedMessageIds: (() => {
                    const next = { ...state.collapsedMessageIds };
                    delete next['__streaming__'];
                    return next;
                })(),
            };
        }),

        // The running reply goes on below: what it wrote so far is a message of
        // its own now, followed by what the user sent meanwhile. Tool calls
        // that are still running (`keep`) move to the new part.
        splitStreamingMessage: (toAdd, keep = []) => set(state => {
            const part = toAdd.find(m => m.role === 'assistant');
            return {
                messages: [...state.messages, ...toAdd],
                notesOpenMessageId: (part && state.streamingNotesOpen) ? part.id : state.notesOpenMessageId,
                streamingNotesOpen: false,
                streamingContent: '',
                streamingReasoning: '',
                streamingToolDrafts: {},
                streamingStatus: null,
                streamingRevisedAt: 0,
                streamingToolCalls: state.streamingToolCalls
                    .filter(t => keep.includes(t.tool_call_id))
                    .map(t => ({ ...t, contentOffset: 0 })),
            };
        }),

        clearStreaming: () => set(state => ({
            streamingContent: '',
            streamingToolDrafts: {},
            streamingReasoning: '',
            streamingStatus: null,
            streamingHandoff: null,
            streamingRevisedAt: 0,
            streamingNotesOpen: false,
            streamingToolCalls: [],
            isStreaming: false,
            // Clear the streaming message collapse entry when streaming ends
            collapsedMessageIds: (() => {
                const next = { ...state.collapsedMessageIds };
                delete next['__streaming__'];
                return next;
            })(),
        })),

        // ==================== Collapse Actions ====================

        toggleMessageCollapsed: (messageId) => set(state => {
            const next = { ...state.collapsedMessageIds };
            if (next[messageId]) {
                delete next[messageId];
            } else {
                next[messageId] = true;
            }
            return { collapsedMessageIds: next };
        }),

        setMessageCollapsed: (messageId, collapsed) => set(state => {
            const next = { ...state.collapsedMessageIds };
            if (collapsed) {
                next[messageId] = true;
            } else {
                delete next[messageId];
            }
            return { collapsedMessageIds: next };
        }),

        // ==================== Attachment Actions ====================

        setAttachments: (attachments) => set({ attachments }),

        addAttachment: (attachment) => set(state => ({
            attachments: [...state.attachments, attachment]
        })),

        removeAttachment: (index) => set(state => ({
            attachments: state.attachments.filter((_, i) => i !== index)
        })),

        clearAttachments: () => set({ attachments: [] }),

        // ==================== Settings Actions ====================

        updateSettings: (newSettings) => set(state => {
            const settings = { ...state.settings, ...newSettings };
            saveToStorage(STORAGE_KEYS.SETTINGS, settings);
            return { settings };
        }),

        setModel: (model) => set(state => {
            const settings = { ...state.settings, model };
            saveToStorage(STORAGE_KEYS.SETTINGS, settings);
            return { settings };
        }),

        setTemperature: (temperature) => set(state => {
            const settings = { ...state.settings, temperature };
            saveToStorage(STORAGE_KEYS.SETTINGS, settings);
            return { settings };
        }),

        setMaxTokens: (maxTokens) => set(state => {
            const settings = { ...state.settings, maxTokens };
            saveToStorage(STORAGE_KEYS.SETTINGS, settings);
            return { settings };
        }),

        setSystemPromptId: (selectedSystemPromptId) => set(state => {
            const settings = { ...state.settings, selectedSystemPromptId };
            saveToStorage(STORAGE_KEYS.SETTINGS, settings);
            return { settings };
        }),

        // ==================== Utility Actions ====================

        resetChat: () => {
            saveToStorage(STORAGE_KEYS.ACTIVE_CONVERSATION, null);
            set({
                activeConversationId: null,
                messages: [],
                streamingContent: '',
                streamingToolDrafts: {},
                streamingReasoning: '',
                streamingStatus: null,
                streamingHandoff: null,
                isStreaming: false,
                attachments: []
            });
        },

        // Full reset including conversations
        resetAll: () => {
            saveToStorage(STORAGE_KEYS.ACTIVE_CONVERSATION, null);
            set({
                conversations: [],
                activeConversationId: null,
                messages: [],
                streamingContent: '',
                streamingToolDrafts: {},
                streamingReasoning: '',
                streamingStatus: null,
                streamingHandoff: null,
                isStreaming: false,
                attachments: []
            });
        },

        // Get current conversation
        getCurrentConversation: () => {
            const state = get();
            return state.conversations.find(c => c.id === state.activeConversationId);
        },

        // Check if there's an active conversation
        hasActiveConversation: () => {
            const state = get();
            return state.activeConversationId !== null;
        },

        // Get conversation by ID
        getConversationById: (id) => {
            const state = get();
            return state.conversations.find(c => c.id === id);
        }
    }), { name: 'chat-store' })
);
