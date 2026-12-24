// Close the markdown constructs a stream has OPENED but not yet closed, so the
// tail of an in-progress answer renders formatted instead of showing raw
// symbols until the closing token arrives: an open ``` fence (the whole rest
// of the answer would otherwise render as prose), `**bold` / `` `code `` left
// open on the last line, a table whose header row has arrived but whose
// delimiter row has not (GFM shows raw pipes until then), a heading marker with
// no text yet, and a half-typed link. Only the TAIL is touched and nothing is
// ever removed from finished text; the finalized message is rendered from the
// real content, never from this.

function countUnescaped(line, token) {
    let n = 0;
    for (let i = 0; i <= line.length - token.length; i++) {
        if (line[i] === '\\') { i++; continue; }
        if (line.startsWith(token, i)) { n++; i += token.length - 1; }
    }
    return n;
}

function tableCells(line) {
    const t = line.trim();
    if (!t.startsWith('|')) return 0;
    return t.replace(/^\|/, '').replace(/\|$/, '').split('|').length;
}

export function completeStreamingMarkdown(text) {
    if (!text) return text;
    let out = String(text);

    // 1. Code fences: an odd number of fence lines means one is open.
    const fenceLines = out.match(/^[ \t]{0,3}(```|~~~)/gm) || [];
    if (fenceLines.length % 2 === 1) {
        return out + (out.endsWith('\n') ? '' : '\n') + fenceLines[fenceLines.length - 1].trim().slice(0, 3);
    }

    const lines = out.split('\n');
    let last = lines.length - 1;
    // Work on the last line that has text (a trailing newline is fine).
    while (last > 0 && lines[last].trim() === '') last--;
    let line = lines[last];

    // 2. A bare heading / list marker with nothing after it yet.
    if (/^\s{0,3}#{1,6}\s*$/.test(line)) {
        lines[last] = '';
        return lines.join('\n');
    }

    // 3. Table header without its delimiter row: synthesize one so the table
    //    renders now. Only when the line above is not itself a table row.
    //    A header or delimiter row still being written counts as whole, or the
    //    table would turn back into text with every new cell.
    const prev = last > 0 ? lines[last - 1] : '';
    const cells = tableCells(line);
    const delimiter = (n) => '|' + ' --- |'.repeat(n);
    if (cells >= 2 && /\|\s*$|^\s*\|\s/.test(line) && !tableCells(prev)) {
        if (!/\|\s*$/.test(line)) lines[last] = `${line} |`;
        lines.splice(last + 1, 0, delimiter(cells));
        return lines.join('\n');
    }
    const heads = tableCells(prev);
    if (heads >= 2 && /^\s*\|[\s:|-]*$/.test(line) && !tableCells(lines[last - 2] || '')) {
        if (cells !== heads || !/-\s*:?\s*\|\s*$/.test(line)) lines[last] = delimiter(heads);
        return lines.join('\n');
    }

    // 4. Inline constructs on the last line (skip inside inline code).
    if (countUnescaped(line, '`') % 2 === 1) {
        line += '`';
    } else {
        const noCode = line.replace(/`[^`]*`/g, '');
        // A half-typed link: "[text](http..." or "[text" → show the text plain.
        const openLink = noCode.match(/\[([^\]]*)\]\([^)]*$/);
        if (openLink) line = line.slice(0, line.lastIndexOf(openLink[0])) + openLink[1];
        else if (/\[[^\]]*$/.test(noCode)) line = line.replace(/\[([^\]]*)$/, '$1');
        const bold = countUnescaped(line.replace(/`[^`]*`/g, ''), '**');
        if (bold % 2 === 1) {
            // "**" followed by nothing yet renders as literal asterisks; drop it.
            line = /\*\*\s*$/.test(line) ? line.replace(/\*\*\s*$/, '') : line.replace(/\s+$/, '') + '**';
        }
    }
    lines[last] = line;
    return lines.join('\n');
}

/**
 * Cut a growing reply into top-level blocks, so finished ones keep their
 * rendered output and only the last is parsed again on each frame. A cut is
 * made only before an unindented heading or paragraph that follows a blank
 * line, outside code fences, $$ blocks and raw HTML: the places where Markdown
 * itself always starts a new block.
 */
const BLOCK_START_RE = /^(#{1,6} |\*\*|(?!\d+[.)]\s)[\p{L}\p{N}"'“‘(`_])/u;
export function splitTopLevelBlocks(md) {
    if (!md || md.length < 400 || /<(pre|script|style|details|table|div)\b|<!--/i.test(md)) return [md];
    const parts = [];
    let start = 0, pos = 0, blank = false, fence = '', inMath = false;
    while (pos < md.length) {
        let end = md.indexOf('\n', pos);
        if (end < 0) end = md.length;
        const line = md.slice(pos, end);
        const open = /^\s*(`{3,}|~{3,})/.exec(line);
        if (fence) {
            if (open && open[1][0] === fence[0] && open[1].length >= fence.length && !line.slice(open[0].length).trim()) fence = '';
        } else {
            if (blank && !inMath && pos > start && BLOCK_START_RE.test(line)) {
                parts.push(md.slice(start, pos));
                start = pos;
            }
            if (open) fence = open[1];
            else if ((line.match(/\$\$/g) || []).length % 2) inMath = !inMath;
        }
        blank = !line.trim();
        pos = end + 1;
    }
    parts.push(md.slice(start));
    return parts;
}
