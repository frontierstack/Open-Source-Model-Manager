import React, { useLayoutEffect, useRef, useState } from 'react';
import ChatMessage from './ChatMessage';
import { usePhone } from '../../utils/overlay';

// A short conversation with something of everything a layout has to place, and
// one sentence long enough to break differently in every text width.
const AT = new Date(2026, 0, 5, 9, 41).toISOString();
const EXAMPLE = [
    { id: 'look-1', role: 'user', content: 'How do I add up a column in Excel?' },
    {
        id: 'look-2',
        role: 'assistant',
        reasoning: 'They want the total of one column. SUM does that. Show the formula, then say what its parts mean.',
        content: '**Use SUM.** Click an empty cell below the numbers, type `=SUM(B2:B20)` and press Enter. The total follows by itself whenever one of the numbers changes.\n\n- `B2` is the first number\n- `B20` is the last one',
    },
    { id: 'look-3', role: 'user', content: 'And the average?' },
    { id: 'look-4', role: 'assistant', content: 'The same way, with `=AVERAGE(B2:B20)`.' },
];

// Never re-rendered: a layout, a width or a theme only changes attributes and
// classes around the messages.
const Messages = React.memo(function Messages() {
    return EXAMPLE.map((m) => <ChatMessage key={m.id} {...m} timestamp={AT} isStreaming={false} isLoading={false} />);
});

/** How wide the chat behind the dialog is right now, in CSS pixels. */
function chatAreaWidth() {
    const real = [...document.querySelectorAll('.messages-scroll, .chat-empty-stage')].find((el) => !el.closest('.look-stage') && el.clientWidth > 0);
    return real ? real.clientWidth : Math.min(1100, document.documentElement.clientWidth);
}

/**
 * The chat as it will look: the real message component inside the same two
 * attributes as the real thread (ChatMessages.jsx), as wide as the real chat
 * area and scaled down. It has nothing of its own to keep in step. A narrow
 * chat, above all a phone, is drawn as a small screen in the middle, so that
 * more than one message fits. A very wide one loses its empty sides, so that
 * the text does not shrink to nothing.
 */
export default function LayoutPreview({ layout, width, borders, description }) {
    const phone = usePhone();
    const stageRef = useRef(null);
    const columnRef = useRef(null);
    const [view, setView] = useState(() => ({ chat: chatAreaWidth(), scale: 1, framed: false }));

    useLayoutEffect(() => {
        const stage = stageRef.current;
        const column = columnRef.current;
        const measure = () => {
            const chat = chatAreaWidth();
            const room = stage.clientWidth;
            const seen = Math.max(column.offsetWidth, Math.min(chat, room / 0.55));
            const scale = Math.min(room / seen, phone ? 0.66 : 0.8);
            const framed = chat * scale < room - 1;
            setView((v) => (v.chat === chat && v.scale === scale && v.framed === framed ? v : { chat, scale, framed }));
        };
        measure();
        const ro = window.ResizeObserver ? new ResizeObserver(measure) : null;
        if (ro) [stage, column].forEach((el) => ro.observe(el));
        window.addEventListener('resize', measure);
        return () => { if (ro) ro.disconnect(); window.removeEventListener('resize', measure); };
    }, [phone, layout, width]);

    return (
        <div className="look-frame">
            <p className="sr-only">{description}</p>
            {/* `inert` as an empty string: React 18 does not know the attribute. */}
            <div className="look-stage" ref={stageRef} inert="" aria-hidden="true">
                <div className={`look-thread ${view.framed ? 'is-framed' : ''}`} style={{ width: view.chat, '--scale': view.scale }}>
                    <div className="messages-scroll" data-layout={layout} data-width={width} style={{ '--message-border-opacity': borders / 100 }}>
                        <div className="messages-column" ref={columnRef}><Messages /></div>
                    </div>
                </div>
            </div>
        </div>
    );
}
