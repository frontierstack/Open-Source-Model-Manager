/**
 * The chat layouts and text widths a user can pick (Settings, Look).
 *
 * How each one looks is CSS only: styles/messages.css, keyed on `data-layout`
 * and `data-width` of the element that scrolls. The settings preview draws the
 * real message component inside the same two attributes, so it cannot differ
 * from the chat. Phones have their own version of every layout; the text width
 * does nothing there, the text always uses the whole screen.
 */
export const LAYOUTS = [
    { id: 'classic', label: 'Classic', hint: 'Your questions in bubbles, answers as plain text' },
    { id: 'bubbles', label: 'Bubbles', hint: 'Like a messaging app, both sides in bubbles' },
    { id: 'split', label: 'Side by side', hint: 'The question stays on the left while you read its answer' },
    { id: 'timeline', label: 'Timeline', hint: 'One line with a point, name and time for every message' },
    { id: 'compact', label: 'Compact', hint: 'Tight rows over the whole window, the most text on screen' },
    { id: 'document', label: 'Document', hint: 'Reads like an article, your questions are its headings' },
];

export const TEXT_WIDTHS = [
    { id: 'auto', label: 'Auto', hint: 'What suits the layout' },
    { id: 'narrow', label: 'Narrow', hint: 'Short lines, like a book' },
    { id: 'medium', label: 'Medium', hint: 'Comfortable for most answers' },
    { id: 'wide', label: 'Wide', hint: 'Room for tables and code' },
    { id: 'full', label: 'Full', hint: 'Everything the window has' },
];

// Names saved before 2026-12-24. The six old layouts nearly all looked the same.
const RENAMED = { default: 'classic', terminal: 'classic', wide: 'classic', centered: 'classic', slack: 'compact', minimal: 'document' };

export const layoutId = (saved) => {
    const id = RENAMED[saved] || saved;
    return LAYOUTS.some((l) => l.id === id) ? id : 'classic';
};
export const textWidthId = (saved) => (TEXT_WIDTHS.some((w) => w.id === saved) ? saved : 'auto');
