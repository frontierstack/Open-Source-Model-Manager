/** Names, dates and groups of the chat list: sidebar, drawer, toolbar, sheets. */

// What the server calls a chat until its first answer is done.
const UNNAMED = 'New Conversation';

export const isUnnamed = (chat) => !chat?.title || chat.title === UNNAMED;
export const chatTitle = (chat) => (isUnnamed(chat) ? 'New chat' : chat.title);

export function startedText(createdAt) {
    if (!createdAt) return null;
    const d = new Date(createdAt);
    return d.toDateString() === new Date().toDateString()
        ? `Started ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
        : `Started ${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}`;
}

export const inOrder = (folders) => [...(folders || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

export const AGES = ['Today', 'Yesterday', 'This week', 'This month', 'Older'];

function ageOf(dateString) {
    const date = new Date(dateString);
    const now = new Date();
    const daysAgo = (n) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - n);
    if (date >= daysAgo(0)) return 'Today';
    if (date >= daysAgo(1)) return 'Yesterday';
    if (date >= daysAgo(7)) return 'This week';
    if (date >= daysAgo(30)) return 'This month';
    return 'Older';
}

/**
 * The chats that match `query`, newest first, each in one place: favorites,
 * else its folder, else its age.
 */
export function groupChats(chats, query, folders, folderOf) {
    const all = Array.isArray(chats) ? chats : [];
    const q = query.trim().toLowerCase();
    const found = q
        ? all.filter(c => (c.title || '').toLowerCase().includes(q)
            || c.messages?.some(m => (m.content || '').toLowerCase().includes(q)))
        : all;
    const sorted = [...found].sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));

    const favorites = [];
    const byFolder = Object.fromEntries((folders || []).map(f => [f.id, []]));
    const byAge = {};
    for (const chat of sorted) {
        const folder = byFolder[folderOf?.[chat.id]];
        if (chat.favorite) favorites.push(chat);
        else if (folder) folder.push(chat);
        else (byAge[ageOf(chat.updatedAt || chat.createdAt)] ||= []).push(chat);
    }
    return { favorites, byFolder, byAge };
}
