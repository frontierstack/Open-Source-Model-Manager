import React from 'react';
import { Check, Minus, X, Loader2 } from 'lucide-react';
import { hasFailed, wasStopped } from '../../utils/toolState';

// Short verb phrase per tool. Two forms — running (present continuous)
// and done (past tense) — so the milestone line mutates in place as the
// call resolves: "Reading file · utils.js" → "Read · utils.js".
const VERBS = {
    web:               ['Browsing the web',        'Browsed the web'],
    web_search:        ['Searching the web',       'Searched'],
    fetch_url:         ['Fetching',                'Fetched'],
    crawl_pages:       ['Crawling',                'Crawled'],
    playwright_fetch:  ['Loading page',            'Loaded'],
    playwright_interact:['Interacting',            'Interacted'],
    scrapling_fetch:   ['Loading page',            'Loaded'],
    download_html:     ['Downloading page',        'Downloaded'],
    download_file:     ['Downloading',             'Downloaded'],
    http_request:      ['Requesting',              'Requested'],
    dns_lookup:        ['Resolving DNS',           'Resolved'],
    virustotal_lookup: ['Checking VirusTotal',     'Checked'],
    base64_decode:     ['Decoding',                'Decoded'],
    load_skill:        ['Loading skill',           'Loaded'],
    render_chart:      ['Rendering chart',         'Rendered'],
    take_screenshot:   ['Taking a screenshot',     'Screenshot'],
    place_photo:       ['Finding a photo of the place', 'Photo of the place'],
    generate_image:    ['Generating an image',     'Generated an image'],
    create_tool:       ['Making a tool',           'Made a tool'],
    update_tool:       ['Improving a tool',        'Improved a tool'],
    fetch_timeseries:  ['Fetching data',           'Fetched'],
    read_file:         ['Reading',                 'Read'],
    head_file:         ['Reading head of',         'Read head of'],
    tail_file:         ['Reading tail of',         'Read tail of'],
    write_file:        ['Writing',                 'Wrote'],
    create_file:       ['Writing',                 'Wrote'],
    append_to_file:    ['Editing',                 'Edited'],
    replace_lines:     ['Editing',                 'Edited'],
    edit_file:         ['Editing',                 'Edited'],
    update_file:       ['Editing',                 'Edited'],
    move_file:         ['Moving',                  'Moved'],
    copy_file:         ['Copying',                 'Copied'],
    delete_file:       ['Deleting',                'Deleted'],
    delete_directory:  ['Deleting directory',      'Deleted directory'],
    list_directory:    ['Listing',                 'Listed'],
    grep_code:         ['Searching code',          'Searched code for'],
    outline_file:      ['Outlining',               'Outlined'],
    create_pdf:        ['Creating PDF',            'Created PDF'],
    create_docx:       ['Creating document',       'Created document'],
    create_report:     ['Building the report',     'Built the report'],
    update_report:     ['Updating the report',     'Updated the report'],
    message_teammate:  ['Writing to a teammate',   'Wrote to a teammate'],
    share_finding:     ['Sharing a finding',       'Shared a finding'],
    team_board:        ['Updating team goals',     'Updated team goals'],
    create_xlsx:       ['Creating spreadsheet',    'Created spreadsheet'],
    read_xlsx:         ['Reading spreadsheet',     'Read spreadsheet'],
    query_sqlite:      ['Querying database',       'Queried database'],
    workspace_db:      ['Querying database',       'Queried database'],
    transform_image:   ['Editing image',           'Edited image'],
    transcribe_audio:  ['Transcribing audio',      'Transcribed audio'],
    extract_archive:   ['Extracting archive',      'Extracted'],
    binary_info:       ['Inspecting the binary',   'Inspected the binary'],
    decompile:         ['Decompiling',             'Decompiled'],
    disassemble:       ['Disassembling',           'Disassembled'],
    unpack_binary:     ['Unpacking the executable', 'Unpacked the executable'],
    unpack_upx:        ['Unpacking the executable', 'Unpacked the executable'],
    gdb_batch:         ['Running the debugger',    'Ran the debugger'],
    tar_extract:       ['Extracting tar',          'Extracted'],
    unzip_file:        ['Extracting zip',          'Extracted'],
    send_file:         ['Sending file',            'Sent file'],
    compile_code:      ['Compiling',               'Compiled'],
    build_web_app:     ['Building the page',       'Built the page'],
    run_app:           ['Starting the live app',   'Started the live app'],
    code_libraries:    ['Looking up libraries',    'Looked up libraries'],
    run_python:        ['Running Python',          'Ran Python'],
    run_node:          ['Running Node',            'Ran Node'],
    run_bash:          ['Running bash',            'Ran bash'],
    run_npm:           ['Running npm',             'Ran npm'],
    make_downloadable: ['Preparing download',      'Prepared download'],
    delegate:          ['Running worker agents',   'Ran worker agents'],
    browser_agent:     ['Browsing with the browser agent', 'Browsed with the browser agent'],
    first_pass:        ['Planning lookups',        'Planned lookups'],
    ask_assistant:     ['Handing work to the other model', 'Handed work to the other model'],
    await_assistant:   ['Waiting on the other model', 'Waited on the other model'],
    escalate:          ['Handing the task to the stronger model', 'Handed the task to the stronger model'],
    send_to_argus:     ['Sending to Argus',        'Sent to Argus'],
};

function humanize(name) {
    if (!name) return null;
    const pretty = name.replace(/_/g, ' ');
    return pretty.charAt(0).toUpperCase() + pretty.slice(1);
}

function verbFor(name, done) {
    const v = VERBS[name];
    if (v) return v[done ? 1 : 0];
    const base = humanize(name) || '';
    return done ? `Ran ${base}` : `Running ${base}`;
}

// Pull the single most identifying value out of the args preview string
// the server produced (`"filePath: /workspace/x/utils.js, startLine: 0..."`).
// We don't have structured args here, so cheap regex extraction.
function extractSubject(tc) {
    const q = String(tc.query || '');
    if (!q) return '';
    // URL → hostname (+ short path tail)
    const url = q.match(/https?:\/\/[^\s,]+/);
    if (url) {
        try {
            const u = new URL(url[0]);
            const tail = u.pathname.replace(/\/$/, '');
            const last = tail.split('/').filter(Boolean).slice(-1)[0] || '';
            return last ? `${u.hostname} / ${last}` : u.hostname;
        } catch { /* fall through */ }
    }
    // path-shaped argument → basename
    const pathArg = q.match(/(?:filePath|tarPath|zipPath|sourcePath|path|file)\s*:\s*([^,\s]+)/i);
    if (pathArg) {
        const p = pathArg[1].replace(/['"]/g, '');
        const base = p.split('/').pop();
        return base || p;
    }
    // pattern / query / search text
    const txt = q.match(/(?:query|pattern|search|q|text)\s*:\s*([^,]+)/i);
    if (txt) {
        let v = txt[1].trim().replace(/^['"]|['"]$/g, '');
        if (v.length > 48) v = v.slice(0, 48) + '…';
        return `"${v}"`;
    }
    // archiveId / id → short hash
    const id = q.match(/(?:archiveId|id)\s*:\s*([a-f0-9]{6,})/i);
    if (id) return id[1].slice(0, 8);
    // First k:v pair as a generic fallback
    const first = q.match(/^([a-z_]+)\s*:\s*([^,]{1,60})/i);
    if (first) {
        let v = first[2].trim().replace(/^['"]|['"]$/g, '');
        if (v.length > 60) v = v.slice(0, 60) + '…';
        return v;
    }
    return '';
}

// Tiny extra factoid we can pull from a successful tool's preview text
// to make the done-line more informative (e.g. "Extracted 6 items").
function doneDetail(tc) {
    const pv = String(tc.preview || '').trim();
    if (!pv) return '';
    const m1 = pv.match(/Extracted\s+(\d+)\s+(?:items?|files?)/i);
    if (m1) return `${m1[1]} ${m1[1] === '1' ? 'item' : 'items'}`;
    const m2 = pv.match(/(\d+)\s+(?:hits?|matches?|results?)/i);
    if (m2) return `${m2[1]} ${m2[1] === '1' ? 'hit' : 'hits'}`;
    return '';
}

// Collapse consecutive same-name calls into a single line carrying the
// LAST subject + a count badge. A group with any running call shows the
// running spinner; any failed call flips the whole group to failed;
// otherwise it's a completed group. Keeps long sequences from spamming
// the bubble (e.g. 5× "Ran Git show commit · 55f6e21…" → one line ×5).
function groupMilestones(toolCalls) {
    const groups = [];
    for (const tc of toolCalls) {
        const name = tc.label || tc.name || tc.type || 'tool';
        const last = groups[groups.length - 1];
        if (last && last.name === name) {
            last.calls.push(tc);
        } else {
            groups.push({ name, calls: [tc] });
        }
    }
    return groups;
}

export default function ToolMilestones({ toolCalls }) {
    if (!Array.isArray(toolCalls) || toolCalls.length === 0) return null;
    const groups = groupMilestones(toolCalls);

    return (
        <div className="tool-milestones" aria-live="polite">
            {groups.map((g, i) => {
                const count = g.calls.length;
                const anyRunning = g.calls.some(c => !(c.status === 'success' || c.status === 'failed'));
                const anyFailed  = g.calls.some(hasFailed);
                const allStopped = g.calls.every(wasStopped);
                const state = anyRunning ? 'running' : anyFailed ? 'failed' : allStopped ? 'stopped' : 'done';
                const done = state === 'done';
                const last = g.calls[g.calls.length - 1];
                const name = g.name;
                const verb = verbFor(name, state !== 'running');
                const subject = extractSubject(last);
                // What the model said this call is FOR (the `purpose` argument).
                const purpose = last.purpose || '';
                const detail = allStopped ? 'stopped' : done && count === 1 ? doneDetail(last) : '';
                const totalMs = state !== 'running'
                    ? g.calls.reduce((a, c) => a + (c.durationMs || 0), 0)
                    : 0;
                const dur = totalMs > 0
                    ? `${totalMs < 1000 ? totalMs + 'ms' : (totalMs / 1000).toFixed(1) + 's'}`
                    : '';

                return (
                    <div key={i} className="tool-milestone-line" data-state={state}>
                        <span className="tool-milestone-mark">
                            {state === 'running' ? <Loader2 strokeWidth={2.25} className="animate-spin" />
                                : state === 'failed' ? <X strokeWidth={2.5} />
                                : state === 'stopped' ? <Minus strokeWidth={2.5} />
                                : <Check strokeWidth={2.5} />}
                        </span>
                        <span className="tool-milestone-verb">{verb}</span>
                        {count > 1 && <span className="tool-milestone-count">×{count}</span>}
                        {purpose && <span className="tool-milestone-what" title={purpose}>{purpose}</span>}
                        {subject && !purpose && <span className="tool-milestone-what is-mono" title={subject}>{subject}</span>}
                        {detail && <span className="tool-milestone-detail">{detail}</span>}
                        {dur && <span className="tool-milestone-time">{dur}</span>}
                    </div>
                );
            })}
        </div>
    );
}

// Shared with the Working-notes step summaries (ChatMessage.jsx).
export { verbFor as stepVerb, extractSubject as callSubject };
