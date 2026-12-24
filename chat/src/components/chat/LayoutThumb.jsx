import React from 'react';

// A small drawing of every chat layout (96 x 64). `you` marks the question in
// the accent colour, `line` a line of the answer, `box` a bubble or a badge.
const line = (x, y, w) => ({ k: 'line', x, y, w, h: 4, r: 2 });
const you = (x, y, w, h, r = 4) => ({ k: 'you', x, y, w, h, r });
const box = (x, y, w, h, r = 4) => ({ k: 'box', x, y, w, h, r });
const rule = (x, y, w, h = 1) => ({ k: 'rule', x, y, w, h, r: 0 });

const SHAPES = {
    classic: [
        you(52, 8, 34, 11, 5.5),
        line(10, 27, 74), line(10, 35, 66), line(10, 43, 40),
        you(62, 53, 24, 11, 5.5),
    ],
    bubbles: [
        you(46, 6, 42, 11, 5.5),
        box(8, 21, 56, 24, 6), line(14, 27, 42), line(14, 35, 30),
        you(58, 49, 30, 11, 5.5),
    ],
    split: [
        you(8, 8, 26, 14, 3), line(42, 8, 46), line(42, 16, 42), line(42, 24, 28),
        rule(8, 35, 80),
        you(8, 42, 26, 10, 3), line(42, 42, 46), line(42, 50, 34),
    ],
    timeline: [
        rule(12, 8, 2, 56),
        { k: 'you', x: 9, y: 7, w: 8, h: 8, r: 4 }, you(24, 6, 36, 10, 3),
        { k: 'ring', x: 9.75, y: 23.75, w: 6.5, h: 6.5, r: 3.25 }, line(24, 25, 62), line(24, 33, 54), line(24, 41, 34),
        { k: 'you', x: 9, y: 51, w: 8, h: 8, r: 4 }, you(24, 50, 26, 10, 3),
    ],
    compact: [
        { k: 'you', x: 8, y: 6, w: 9, h: 9, r: 2.5 }, line(23, 8, 38),
        box(8, 20, 9, 9, 2.5), line(23, 21, 64), line(23, 28, 52),
        { k: 'you', x: 8, y: 37, w: 9, h: 9, r: 2.5 }, line(23, 39, 28),
        box(8, 51, 9, 9, 2.5), line(23, 52, 60), line(23, 59, 44),
    ],
    document: [
        you(20, 8, 40, 6, 2),
        line(20, 20, 56), line(20, 27, 52), line(20, 34, 34),
        rule(20, 44, 56),
        you(20, 50, 28, 6, 2), line(20, 61, 56),
    ],
};

export default function LayoutThumb({ id }) {
    return (
        <svg className="layout-thumb" viewBox="0 0 96 64" aria-hidden="true">
            {(SHAPES[id] || SHAPES.classic).map((s, i) => <rect key={i} className={`thumb-${s.k}`} x={s.x} y={s.y} width={s.w} height={s.h} rx={s.r} />)}
        </svg>
    );
}
