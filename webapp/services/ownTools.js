/**
 * Tools the model makes for itself: create_tool and update_tool.
 *
 * When no existing tool does a job that will come up again, the model writes
 * one (Python, `def execute(params)`), and it becomes a skill of the account:
 * test-run in the sandbox first, saved only when that run works. The test run
 * uses the real inputs of the task at hand and its full output comes back, so
 * making the tool also does the job.
 *
 * update_tool improves a tool the model made: it shows the source, takes exact
 * find/replace edits (or new code), re-runs the tests that are stored with the
 * tool, and saves only when they all pass. The last versions are kept, so an
 * update can be undone.
 *
 * Limits that must stay: the code always runs in the sandbox (never in this
 * process), built-in tools and other accounts' tools cannot be touched, no
 * credentials in the code, background agents cannot make tools.
 */

const crypto = require('crypto');

const NAME_RE = /^[a-z][a-z0-9_]{2,47}$/;
const PARAM_TYPES = new Set(['string', 'number', 'integer', 'boolean', 'array', 'object']);
const MAX_CODE = 60000;
const MAX_VERSIONS = 5;
const MAX_TESTS = 3;
const TEST_TIMEOUT_MS = 120000;
const RESULT_CHARS = 8000;
// Measured on the tool index: the same job in other words scores 0.59-0.72, a
// new job at most 0.52 (its nearest neighbour is some generic parser).
const DUP_MIN = 0.57;
const SECRET_RE = /\b(sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|xox[abp]-[A-Za-z0-9-]{20,}|AKIA[0-9A-Z]{16}|\d{8,10}:[A-Za-z0-9_-]{35})\b/;
const SECRET_KEY_RE = /pass(word|wd)?|secret|token|api_?key|credential|cookie|authorization/i;

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

function toolName(raw) { return String(raw || '').trim().toLowerCase().replace(/[\s-]+/g, '_'); }

/** {name: "string?"} or {name: {type, required, description}} -> {parameters, hints} */
function normalizeParams(raw) {
    const parameters = {}, hints = {};
    let src = raw;
    if (typeof src === 'string') { try { src = JSON.parse(src); } catch (_) { src = null; } }
    // A whole JSON schema: {type:'object', properties:{…}, required:[…]}
    let requiredList = null;
    if (src && typeof src === 'object' && src.properties && typeof src.properties === 'object') { requiredList = Array.isArray(src.required) ? src.required : []; src = src.properties; }
    if (!src || typeof src !== 'object' || Array.isArray(src)) return { parameters, hints };
    for (const [k, v] of Object.entries(src)) {
        if (!/^[A-Za-z_][A-Za-z0-9_]{0,40}$/.test(k)) continue;
        let type = 'string', optional = false, hint = '';
        if (typeof v === 'string') {
            // "string?", "number - how many rows", "string? (CSS selector)"
            const m = /^\s*([a-z]+)\s*(\?)?\s*[-:,(–—]*\s*(.*?)\)?\s*$/i.exec(v) || [];
            type = (m[1] || 'string').toLowerCase(); optional = !!m[2]; hint = m[3] || '';
            if (/^optional\b/i.test(hint)) { optional = true; hint = hint.replace(/^optional\b[\s,;:.-]*/i, ''); }
            if (!PARAM_TYPES.has(type)) { hint = v; type = 'string'; }
        } else if (v && typeof v === 'object') {
            type = String(v.type || 'string').toLowerCase();
            optional = v.required === false || v.optional === true || 'default' in v;
            hint = typeof v.description === 'string' ? v.description : '';
        }
        if (requiredList) optional = !requiredList.includes(k);
        if (type === 'integer') type = 'number';
        if (!PARAM_TYPES.has(type)) type = 'string';
        parameters[k] = optional ? `${type}?` : type;
        hint = hint.replace(/\s+/g, ' ').trim();
        if (hint) hints[k] = hint.slice(0, 140);
        if (Object.keys(parameters).length >= 12) break;
    }
    return { parameters, hints };
}

const typeOfValue = v => (typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'boolean' : Array.isArray(v) ? 'array' : v && typeof v === 'object' ? 'object' : 'string');

/** Arguments the code reads that the definition does not name (optional). */
function paramsFromCode(code) {
    const out = new Set();
    for (const m of String(code).matchAll(/\bparams\s*(?:\.get\(\s*|\[\s*)(['"])([A-Za-z_]\w{0,40})\1/g)) out.add(m[2]);
    return [...out];
}
/** Its type, from the default or the conversion around it: params.get("top", 5), int(params.get("top")). */
function typeFromCode(code, name) {
    const at = `params\\s*(?:\\.get\\(\\s*|\\[\\s*)['"]${name}['"]`;
    const def = (new RegExp(`${at}\\s*,\\s*([^,)\\n]+)`).exec(code) || [])[1] || '';
    if (/^(True|False)\b/.test(def) || new RegExp(`\\bbool\\(\\s*${at}`).test(code)) return 'boolean?';
    if (/^-?\d/.test(def) || new RegExp(`\\b(?:int|float)\\(\\s*${at}`).test(code)) return 'number?';
    if (/^\[/.test(def)) return 'array?';
    if (/^\{/.test(def)) return 'object?';
    return 'string?';
}

function failureOf(r) {
    if (!r || typeof r !== 'object') return 'returned no result object';
    if (r.timedOut) return 'timed out';
    if (r.success === false) return String(r.error || 'returned success:false');
    if (r.error) return typeof r.error === 'string' ? r.error : JSON.stringify(r.error);
    if (typeof r.returncode === 'number' && r.returncode !== 0) return `exited with code ${r.returncode}`;
    return null;
}

/** Fields of a result that came back empty, for the model to check. */
function emptyFields(r) {
    if (!r || typeof r !== 'object') return [];
    return Object.entries(r).filter(([k, v]) => k !== 'success' && (v == null || v === '' || v === 0 || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length))).map(([k]) => k);
}
/** A run that "worked" and says nothing: every value but `success` is empty. */
function isEmptyResult(r) {
    const empty = v => v == null || v === '' || v === 0 || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && Object.values(v).every(empty));
    const rest = Object.entries(r || {}).filter(([k]) => !['success', 'network', '_artifacts'].includes(k));
    return !(r && r._artifacts && r._artifacts.length) && rest.every(([, v]) => empty(v));
}

function codeProblem(code) {
    if (!code.trim()) return 'code is required: Python that defines `def execute(params):` and returns a dict.';
    if (!/^def\s+execute\s*\(\s*params\b/m.test(code)) return 'the code must define `def execute(params):` at the top level (not indented) and return a dict such as {"success": True, "result": …}. Read the arguments with params.get("name"). Port a node or shell script to Python first; subprocess can still call other programs.';
    if (code.length > MAX_CODE) return `the code is ${code.length} characters; keep a tool under ${MAX_CODE}.`;
    if (SECRET_RE.test(code)) return 'the code contains what looks like a credential (API key or token). Take it as a parameter instead.';
    return null;
}

/** Arithmetic on the numbers it is given: no file, no network, no format. */
function isOneOffSum(code) {
    if (code.length > 1600) return false;
    const imports = [...code.matchAll(/^\s*(?:import|from)\s+([\w.]+)/gm)].map(m => m[1].split('.')[0]);
    const PLAIN = new Set(['json', 'math', 'statistics', 'datetime', 'decimal', 'fractions', 'collections', 'itertools', 'typing', 'random', 're']);
    if (imports.some(i => !PLAIN.has(i))) return false;
    if (/\bopen\s*\(|\/workspace|subprocess|https?:/.test(code)) return false;
    return !/\bre\.(findall|finditer|match|search|split|sub|compile)|\.splitlines|\.split\(/.test(code);
}

/** Exact find/replace edits. Each `find` must hit exactly once unless all:true. */
function applyEdits(code, edits) {
    let out = code;
    const problems = [];
    (Array.isArray(edits) ? edits : [edits]).forEach((e, i) => {
        const find = String((e && (e.find ?? e.search ?? e.old)) ?? ''), to = String((e && (e.replace ?? e.new)) ?? '');
        if (!find) { problems.push({ edit: i + 1, problem: '`find` is empty: give the exact current lines' }); return; }
        let hits = out.split(find).length - 1;
        if (hits === 1 || (hits > 1 && e.all === true)) { out = out.split(find).join(to); return; }
        if (hits > 1) { problems.push({ edit: i + 1, problem: `\`find\` occurs ${hits} times: add a neighbouring line, or set all:true` }); return; }
        // Same lines, other indentation or trailing spaces.
        const want = find.split('\n').map(l => l.trim()), lines = out.split('\n');
        while (want.length && !want[0]) want.shift();
        while (want.length && !want[want.length - 1]) want.pop();
        const at = [];
        for (let k = 0; want.length && k + want.length <= lines.length; k++) if (want.every((w, j) => lines[k + j].trim() === w)) at.push(k);
        if (at.length === 1) {
            const indentOf = l => (l.match(/^\s*/) || [''])[0];
            const from = indentOf(find.split('\n').find(l => l.trim()) || ''), real = indentOf(lines[at[0]]);
            const body = to.replace(/^\n+|\s+$/g, '').split('\n').map(l => (l.trim() ? real + (l.startsWith(from) ? l.slice(from.length) : l.trimStart()) : ''));
            lines.splice(at[0], want.length, ...(to.trim() ? body : []));
            out = lines.join('\n');
            return;
        }
        const words = new Set(find.toLowerCase().match(/\w{3,}/g) || []);
        const near = lines.map((l, k) => ({ k, l, s: (l.toLowerCase().match(/\w{3,}/g) || []).filter(w => words.has(w)).length })).filter(x => x.s).sort((a, b) => b.s - a.s).slice(0, 4).sort((a, b) => a.k - b.k);
        problems.push({ edit: i + 1, problem: '`find` is not in the code: copy the lines exactly as they are now', closestLines: near.map(x => `${x.k + 1}: ${x.l}`) });
    });
    return { code: out, problems };
}

const hasSecretArg = (o, depth = 0) => !!o && typeof o === 'object' && depth < 4 && Object.entries(o).some(([k, v]) => (SECRET_KEY_RE.test(k) && v) || (typeof v === 'string' && SECRET_RE.test(v)) || hasSecretArg(v, depth + 1));
function redactArgs(o) {
    const s = JSON.stringify(o || {}, (k, v) => (SECRET_KEY_RE.test(k) && v ? '…' : typeof v === 'string' && v.length > 300 ? `${v.slice(0, 300)}…` : v));
    return s.length > 1500 ? `${s.slice(0, 1500)}…` : s;
}
const sameArgs = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function clip(v, cap) {
    const s = typeof v === 'string' ? v : JSON.stringify(v);
    return s.length <= cap ? v : `${s.slice(0, cap)}… [cut: ${s.length} characters in all]`;
}
/** The user says this kind of input or job comes back ("I get one every month").
 *  Not a request to run something on a schedule: that is an automation. */
const AGAIN_RE = /\b(every|each) (single )?(day|week|month|morning|evening|quarter|year|time|sprint|shift)\b|\b(daily|weekly|monthly|quarterly|yearly|regularly|frequently|often|routinely)\b|\ball the time\b|\bfrom now on\b|\b(more|lots|plenty|a lot|many) of (these|those|them)\b|\b(files?|exports?|reports?|logs?|dumps?|statements?) like (this|these)\b|\bnext (ones?|batch|time)\b|\bagain and again\b/i;
const THING_RE = /\b(files?|formats?|exports?|statements?|reports?|logs?|dumps?|spreadsheets?|sheets?|tables?|invoices?|calendars?|backups?|captures?|api|feeds?|pages?|sites?|data|documents?|pdfs?|images?|photos?|scans?)\b|[\w-]\.[a-z][a-z0-9]{1,5}\b/i;
const SCHEDULED_RE = /\b(every|each|daily|weekly|monthly)\b[^.\n]{0,60}\b(send|notify|remind|check|post|alert|e?mail|message|tell|give|fetch|collect|summari[sz]e|monitor|watch|run)\b|\b(send|notify|remind|check|post|alert|e?mail|message|tell|give|fetch|collect|summari[sz]e|monitor|watch|run)\b[^.\n]{0,60}\b(every|each|daily|weekly|monthly)\b/i;
function comesBack(text) {
    const t = String(text || '').slice(0, 4000);
    return AGAIN_RE.test(t) && THING_RE.test(t) && !SCHEDULED_RE.test(t);
}
const isOwn = (s, userId) => !!(s && s.userId && s.userId === userId && s.createdBy === 'model');

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------
/**
 * deps: { loadSkills, saveSkills, safeToolName, checkPermission, runSkill,
 *         toolIndex, logUserActivity, readWorkspaceFile }
 */
function register(tools, deps) {
    const { loadSkills, saveSkills, safeToolName, checkPermission, runSkill, toolIndex, logUserActivity, readWorkspaceFile } = deps;
    const allowed = ctx => !!(ctx && ctx.userId && checkPermission(ctx.apiKeyData, 'agents'));

    // One change at a time: a read-modify-write of the store never overlaps another.
    let queue = Promise.resolve();
    const inStore = (fn) => {
        const run = queue.then(async () => { const all = await loadSkills(); const r = fn(all); if (r !== false) await saveSkills(all); return r; });
        queue = run.catch(() => {});
        return run;
    };

    const testSkill = (name, code, parameters, userId) => ({
        id: `test-${name}`, name, code, parameters, userId, type: 'tool',
        sandbox: true, network: 'allowlist', allowlist: ['*'], workspace: true, timeoutMs: TEST_TIMEOUT_MS, memory: '1g',
    });
    async function runTest(name, code, parameters, args, ctx) {
        const t0 = Date.now();
        let result;
        try { result = await runSkill(testSkill(name, code, parameters, ctx.userId), args, ctx); }
        catch (e) { result = { success: false, error: e.message || String(e) }; }
        const failure = failureOf(result);
        return { result, failure, seconds: Math.round((Date.now() - t0) / 100) / 10 };
    }

    async function codeArg(args, ctx) {
        if (typeof args.code === 'string' && args.code.trim()) return args.code.replace(/^\s*```(?:python|py)?\s*\n([\s\S]*?)\n```\s*$/, '$1');
        if (args.codeFile && readWorkspaceFile) return await readWorkspaceFile(ctx, String(args.codeFile));
        return '';
    }
    const offer = (ctx, ...names) => { if (ctx && ctx._forcedToolNames instanceof Set) names.forEach(n => ctx._forcedToolNames.add(n)); };

    // ---- create_tool ------------------------------------------------------
    async function create(args, ctx) {
        args = args || {};
        if (!ctx || !ctx.userId) return { success: false, error: 'create_tool needs a signed-in account.' };
        if (!allowed(ctx)) return { success: false, error: 'You do not have permission to add tools (agents permission required).' };
        const name = toolName(args.name);
        if (!NAME_RE.test(name)) return { success: false, error: `invalid name "${args.name || ''}": 3-48 lowercase letters, digits and underscores, starting with a letter, naming what the tool does (e.g. "read_ics_calendar").` };
        if (tools.toolRegistry.has(name)) return { success: false, error: `"${name}" is a built-in tool. Use it, or pick another name.` };
        const all = await loadSkills();
        const taken = all.find(s => safeToolName(s.name) === name || s.name === name);
        if (taken) {
            if (isOwn(taken, ctx.userId)) {
                // The whole tool sent again in the chat that made it is a
                // correction (or save_tool's old replace:true): update it.
                const here = (ctx._ownTouched && ctx._ownTouched.has(name)) || (ctx.conversationId && taken.createdFrom && taken.createdFrom.conversationId === ctx.conversationId);
                if (args.replace === true || here) return update({ ...args, name }, ctx);
                offer(ctx, name, 'update_tool');
                return { success: false, error: `you already made a tool named "${name}": ${taken.description} Use it, or improve it with update_tool.`, parameters: taken.parameters };
            }
            offer(ctx, taken.userId && taken.userId !== ctx.userId ? null : name);
            return { success: false, error: taken.userId && taken.userId !== ctx.userId ? `the name "${name}" is taken. Pick another one.` : `a tool named "${name}" exists already: ${toolIndex.leadText(taken.description)} Use it, or pick another name.` };
        }
        const description = String(args.description || '').replace(/\s+/g, ' ').trim();
        if (description.length < 20) return { success: false, error: 'description is required: one sentence saying what the tool does and what it returns. It is how you will find the tool in a later chat.' };
        const code = await codeArg(args, ctx);
        const bad = codeProblem(code);
        if (bad) return { success: false, error: bad };
        const askedForTool = /\b(tool|skill|reusable|library)\b/i.test(String(ctx.latestUserText || ''));
        if (!askedForTool && isOneOffSum(code)) return { success: false, error: 'not_worth_keeping', message: 'This only calculates with the numbers it is given. Do it once with run_python (or calculate / spreadsheet_query) and answer; a tool is for reading a format, calling a service or a conversion that will come up again.' };
        const testArgs = typeof args.testArgs === 'string' ? (() => { try { return JSON.parse(args.testArgs); } catch (_) { return null; } })() : args.testArgs;
        if (!testArgs || typeof testArgs !== 'object' || Array.isArray(testArgs)) return { success: false, error: 'testArgs is required: the arguments for the test run. Use the real inputs of the task at hand; the result of the test run then answers the task.' };

        // Something that does this already? Said once; a second call goes ahead.
        if (!ctx._toolDupSaid) ctx._toolDupSaid = new Set();
        if (!ctx._toolDupSaid.has(name) && ctx.fullToolCatalog && toolIndex.search) {
            const hits = await toolIndex.search(ctx.fullToolCatalog, `${name.replace(/_/g, ' ')}: ${description}`, 3).catch(() => null);
            const best = hits && [...hits.entries()].filter(([n]) => !['create_tool', 'update_tool', 'run_python', 'run_node', 'find_tools'].includes(n)).sort((a, b) => b[1] - a[1])[0];
            const own = best && all.find(s => safeToolName(s.name) === best[0] && isOwn(s, ctx.userId));
            if (best && best[1] >= DUP_MIN) {
                ctx._toolDupSaid.add(name);
                offer(ctx, best[0], own ? 'update_tool' : null);
                const d = ctx.fullToolCatalog.find(t => t.function && t.function.name === best[0]);
                return { success: false, error: 'similar_tool_exists', message: `${best[0]} looks like the same thing: ${toolIndex.leadText(d && d.function.description)} ${own ? 'It is your own tool: improve it with update_tool if it falls short.' : 'Use it.'} If you know it does not do this job, call create_tool again with the same arguments.` };
            }
        }

        const { parameters, hints } = normalizeParams(args.parameters);
        for (const [k, v] of Object.entries(testArgs)) if (!(k in parameters)) parameters[k] = `${typeOfValue(v)}?`;
        for (const k of paramsFromCode(code)) if (!(k in parameters) && Object.keys(parameters).length < 12) parameters[k] = typeFromCode(code, k);

        const t = await runTest(name, code, parameters, testArgs, ctx);
        if (t.failure) {
            return { success: false, error: `not saved, the test run failed: ${String(t.failure).slice(0, 1500)}`, testResult: clip(t.result, 2000), next: 'Fix the cause and call create_tool again with the whole code.' };
        }
        if (isEmptyResult(t.result)) return { success: false, error: 'not saved: the test run finished but found nothing (every value in the result is empty). Check the code against the real input: print or return the first lines of it, then fix the parsing.', testResult: clip(t.result, 1500) };

        const now = new Date().toISOString();
        const skill = {
            id: crypto.randomBytes(16).toString('hex'), name, description: description.slice(0, 300), type: 'tool', parameters,
            ...(Object.keys(hints).length ? { hints } : {}),
            code, systemPrompt: String(args.usage || '').trim().slice(0, 1500), userId: ctx.userId, enabled: true,
            sandbox: true, network: 'allowlist', allowlist: ['*'], workspace: true, timeoutMs: TEST_TIMEOUT_MS, memory: '1g',
            createdBy: 'model', createdFrom: ctx.conversationId ? { conversationId: ctx.conversationId } : undefined,
            testedAt: now, testArgs: hasSecretArg(testArgs) ? undefined : testArgs, tests: hasSecretArg(testArgs) ? [] : [testArgs],
            createdAt: now, updatedAt: now,
        };
        const clash = await inStore((list) => (list.some(s => s.name === name) ? false : (list.push(skill), true)));
        if (clash === false) return { success: false, error: `the name "${name}" was taken a moment ago. Pick another one.` };
        offer(ctx, name, 'update_tool');
        (ctx._ownTouched || (ctx._ownTouched = new Set())).add(name);
        console.log(`[own-tools] created "${name}" for ${ctx.userId} (test ${t.seconds}s, ${code.length} chars, params: ${Object.keys(parameters).join(', ') || 'none'})`);
        logUserActivity(ctx.userId, `Tools: the model made the tool "${name}"`);
        return {
            success: true, created: name, parameters, testSeconds: t.seconds,
            result: clip(t.result, RESULT_CHARS),
            ...(t.result && t.result._artifacts ? { _artifacts: t.result._artifacts } : {}),
            ...(emptyFields(t.result).length ? { emptyFields: emptyFields(t.result) } : {}),
            note: (emptyFields(t.result).length ? 'Look at emptyFields first: when the input does hold those values, the code misses them; correct it with update_tool (edits + the same testArgs). ' : '') +
                `"${name}" is saved and can be called now and in later chats. \`result\` is what it returned for testArgs: use it, do not run the tool again for the same input. Tell the user in one line that you made the tool.`,
        };
    }

    // ---- update_tool ------------------------------------------------------
    async function update(args, ctx) {
        args = args || {};
        if (!ctx || !ctx.userId) return { success: false, error: 'update_tool needs a signed-in account.' };
        if (!allowed(ctx)) return { success: false, error: 'You do not have permission to change tools (agents permission required).' };
        const all = await loadSkills();
        const mine = all.filter(s => isOwn(s, ctx.userId));
        const name = toolName(args.name);
        const skill = mine.find(s => s.name === name || safeToolName(s.name) === name);
        if (!skill) {
            const other = name && all.find(s => (s.name === name || safeToolName(s.name) === name) && (!s.userId || s.userId === ctx.userId));
            return {
                success: false,
                error: other ? `"${name}" is not a tool you made, so it cannot be changed. Make your own with create_tool if it does not do the job.` : name ? `you have no tool named "${name}".` : 'name is required.',
                yourTools: mine.map(s => ({ name: s.name, description: s.description })),
            };
        }
        const st = skill.stats || {};
        const wantsChange = args.edits || args.code || args.codeFile || args.description || args.parameters || args.usage !== undefined || args.undo === true;
        if (!wantsChange) {
            return {
                success: true, name: skill.name, description: skill.description, parameters: skill.parameters, ...(skill.hints ? { parameterHints: skill.hints } : {}),
                code: skill.code, usage: skill.systemPrompt || undefined, tests: skill.tests || (skill.testArgs ? [skill.testArgs] : []),
                used: st.uses || 0, failed: st.fails || 0, ...(st.lastError ? { lastFailure: { error: st.lastError, args: st.lastErrorArgs, at: st.lastErrorAt } } : {}),
                earlierVersions: (skill.versions || []).length,
                next: 'To change it call update_tool with edits [{find, replace}] (exact current lines) and testArgs for the new case.',
            };
        }

        let code = skill.code, parameters = { ...skill.parameters }, hints = { ...(skill.hints || {}) }, description = skill.description, usage = skill.systemPrompt || '';
        if (args.undo === true) {
            const prev = (skill.versions || [])[0];
            if (!prev) return { success: false, error: 'there is no earlier version of this tool.' };
            ({ code, parameters, description } = prev); hints = prev.hints || {}; usage = prev.systemPrompt || '';
        } else {
            const whole = await codeArg(args, ctx);
            if (whole) code = whole;
            if (args.edits) {
                const edits = typeof args.edits === 'string' ? (() => { try { return JSON.parse(args.edits); } catch (_) { return []; } })() : args.edits;
                const r = applyEdits(code, edits);
                if (r.problems.length) return { success: false, error: 'nothing was changed: some edits do not match the code.', problems: r.problems, ...(code.length <= 6000 ? { code } : {}) };
                code = r.code;
            }
            if (args.parameters) {
                const p = normalizeParams(args.parameters);
                // Named ones are added or changed; the others stay.
                parameters = { ...parameters, ...p.parameters }; hints = { ...hints, ...p.hints };
                for (const k of Object.keys(parameters)) if (!(k in p.parameters) && !paramsFromCode(code).includes(k)) { delete parameters[k]; delete hints[k]; }
            }
            if (args.description) description = String(args.description).replace(/\s+/g, ' ').trim().slice(0, 300);
            if (args.usage !== undefined) usage = String(args.usage || '').trim().slice(0, 1500);
        }
        const bad = codeProblem(code);
        if (bad) return { success: false, error: bad };
        for (const k of paramsFromCode(code)) if (!(k in parameters) && Object.keys(parameters).length < 12) parameters[k] = typeFromCode(code, k);
        const codeChanged = code !== skill.code;
        const given = typeof args.testArgs === 'string' ? (() => { try { return JSON.parse(args.testArgs); } catch (_) { return null; } })() : args.testArgs;
        const newTest = given && typeof given === 'object' && !Array.isArray(given) ? given : null;
        if (newTest) for (const [k, v] of Object.entries(newTest)) if (!(k in parameters)) parameters[k] = `${typeOfValue(v)}?`;

        // The new case first, then the cases it already handled: an improvement
        // must not break what worked. A stored case whose file is gone (another
        // chat's workspace) says nothing about the change and is skipped.
        const stored = (skill.tests || (skill.testArgs ? [skill.testArgs] : [])).filter(t => !newTest || !sameArgs(t, newTest));
        let main = null, checked = 0, skipped = 0;
        if (codeChanged || newTest) {
            if (newTest) {
                main = await runTest(skill.name, code, parameters, newTest, ctx);
                if (main.failure) return { success: false, error: `not saved, the test run failed: ${String(main.failure).slice(0, 1500)}`, testResult: clip(main.result, 2000), next: 'The saved tool is unchanged. Correct the change and call update_tool again.' };
                checked++;
            }
            const runs = await Promise.all(stored.map(async (t) => ({ t, after: await runTest(skill.name, code, parameters, t, ctx) })));
            for (const { t, after } of runs) {
                if (!after.failure) { checked++; if (!main) main = after; continue; }
                const before = await runTest(skill.name, skill.code, skill.parameters, t, ctx);
                if (before.failure) { skipped++; continue; }
                return { success: false, error: `not saved: the change breaks a case that worked before (${String(after.failure).slice(0, 800)}).`, brokenCase: redactArgs(t), resultBefore: clip(before.result, 1500), next: 'The saved tool is unchanged. Keep that case working and call update_tool again.' };
            }
            if (codeChanged && !checked) return { success: false, error: 'not saved: there is no test case that can run here. Pass testArgs with a real input for the changed tool.' };
        }

        const now = new Date().toISOString();
        const done = await inStore((list) => {
            const cur = list.find(s => s.id === skill.id);
            if (!cur) return false;
            const old = { code: cur.code, parameters: cur.parameters, hints: cur.hints, description: cur.description, systemPrompt: cur.systemPrompt || '', updatedAt: cur.updatedAt };
            cur.versions = (args.undo === true ? (cur.versions || []).slice(1) : [old, ...(cur.versions || [])]).slice(0, MAX_VERSIONS);
            Object.assign(cur, { code, parameters, description, systemPrompt: usage, updatedAt: now });
            if (Object.keys(hints).length) cur.hints = hints; else delete cur.hints;
            if (checked) cur.testedAt = now;
            if (newTest && !hasSecretArg(newTest)) { cur.tests = [newTest, ...stored].slice(0, MAX_TESTS); cur.testArgs = newTest; }
            if (codeChanged && cur.stats) cur.stats = { ...cur.stats, lastError: undefined, lastErrorArgs: undefined, lastErrorAt: undefined };
            return true;
        });
        if (done === false) return { success: false, error: 'the tool was deleted in the meantime.' };
        offer(ctx, skill.name);
        console.log(`[own-tools] updated "${skill.name}" for ${ctx.userId}${args.undo === true ? ' (previous version restored)' : ''} (${checked} case(s) checked, ${skipped} skipped, ${code.length} chars)`);
        logUserActivity(ctx.userId, `Tools: the model improved its tool "${skill.name}"`);
        return {
            success: true, updated: skill.name, casesChecked: checked, ...(skipped ? { casesSkipped: skipped } : {}), parameters,
            ...(main ? { result: clip(main.result, RESULT_CHARS), ...(main.result && main.result._artifacts ? { _artifacts: main.result._artifacts } : {}) } : {}),
            note: `Saved.${newTest ? ' `result` is what the tool returned for testArgs: use it, do not run the tool again for the same input.' : ''} The previous version is kept (undo:true brings it back).`,
        };
    }

    tools.registerTool({
        name: 'create_tool',
        build(ctx) {
            if (!allowed(ctx) || ctx.delegateDepth > 0) return null;
            return { type: 'function', function: {
                name: 'create_tool',
                description: 'Make a new tool when no existing one does the job and the need will come up again (a file format, a website, an API, a conversion). It is tested with the real inputs you pass, so making it also does the job. For a one-time calculation use run_python.\n\n' +
                    'The code is Python that defines `def execute(params):` and returns a dict with "success". It is saved only when the test run works, stays available in later chats, and can be improved with update_tool. ' +
                    'It runs in the same sandbox as run_python (internet through the proxy, files under /workspace, pip packages allowed); files for the user go to /workspace/artifacts/. Take credentials as parameters, never in the code.',
                parameters: {
                    type: 'object',
                    properties: {
                        name: { type: 'string', description: 'e.g. read_ics_calendar' },
                        description: { type: 'string', description: 'One sentence: what it does and returns. Later chats find it by this.' },
                        parameters: { type: 'object', description: 'Arguments: {"path": "string - .ics file", "from": "string? - first day"} (? = optional).' },
                        code: { type: 'string', description: 'Python: def execute(params): return {"success": True, …}. No names or values of this one task inside it.' },
                        testArgs: { type: 'object', description: 'Arguments for the test run: the real inputs of the task at hand.' },
                        usage: { type: 'string', description: 'Limits or formats worth remembering.' },
                        codeFile: { type: 'string', description: 'Instead of code: a .py file under /workspace.' },
                    },
                    required: ['name', 'description', 'testArgs'],
                },
            } };
        },
        execute: create,
    });

    tools.registerTool({
        name: 'update_tool',
        build(ctx) {
            if (!allowed(ctx) || ctx.delegateDepth > 0) return null;
            return { type: 'function', function: {
                name: 'update_tool',
                description: 'Fix or improve a tool you made: when it fails, gives a wrong or incomplete answer, or lacks an option you need. With only `name` it returns the source.\n\n' +
                    'Change it with `edits` [{find, replace}] (exact current lines) or whole new `code`, and pass `testArgs` for the case that went wrong. The earlier test cases are run again and the change is saved only if all of them still work. ' +
                    'undo:true restores the previous version. Built-in tools cannot be changed.',
                parameters: {
                    type: 'object',
                    properties: {
                        name: { type: 'string', description: 'The tool to change; alone it returns the source.' },
                        edits: { type: 'array', items: { type: 'object' }, description: '[{"find":"exact current lines","replace":"new lines"}]' },
                        testArgs: { type: 'object', description: 'Arguments of the case that must work now.' },
                        code: { type: 'string', description: 'The whole new source, for a large change.' },
                        parameters: { type: 'object', description: 'New or changed arguments, as in create_tool.' },
                        description: { type: 'string', description: 'New description.' },
                        usage: { type: 'string', description: 'New usage notes.' },
                        undo: { type: 'boolean', description: 'true restores the previous version.' },
                    },
                    required: ['name'],
                },
            } };
        },
        execute: update,
    });

    // The former name. Not offered any more; a conversation that still holds it works.
    tools.registerTool({ name: 'save_tool', build: () => null, execute: create });

    /** After a call of an own tool: count it, and on a failure point at update_tool. */
    let statsTimer = null;
    const pending = new Map();
    function noteUse(skill, args, result, ctx) {
        if (!ctx || !isOwn(skill, ctx.userId)) return result;
        const failure = failureOf(result);
        const p = pending.get(skill.id) || { uses: 0, fails: 0 };
        p.uses++;
        if (failure) { p.fails++; Object.assign(p, { lastError: String(failure).slice(0, 600), lastErrorArgs: redactArgs(args), lastErrorAt: new Date().toISOString() }); }
        pending.set(skill.id, p);
        if (!statsTimer) {
            statsTimer = setTimeout(() => {
                statsTimer = null;
                const batch = new Map(pending); pending.clear();
                inStore((list) => {
                    let hit = false;
                    for (const s of list) { const b = batch.get(s.id); if (!b) continue; hit = true; const o = s.stats || {}; s.stats = { ...o, ...b, uses: (o.uses || 0) + b.uses, fails: (o.fails || 0) + b.fails, lastUsedAt: new Date().toISOString() }; }
                    return hit;
                }).catch(e => console.warn('[own-tools] usage count not saved:', e.message));
            }, 5000);
            if (statsTimer.unref) statsTimer.unref();
        }
        if (!result || typeof result !== 'object' || (ctx.delegateDepth || 0) > 0) return result;
        offer(ctx, 'update_tool');
        if (failure || isEmptyResult(result)) result.ownTool = `You made ${skill.name}. If its code is the cause (not the input), fix it with update_tool: name alone shows the source; send edits and these arguments as testArgs.`;
        return result;
    }

    return { noteUse, ownToolNames: async (userId) => (await loadSkills()).filter(s => isOwn(s, userId) && s.enabled !== false).map(s => safeToolName(s.name)) };
}

module.exports = { register, comesBack, typeFromCode, emptyFields, normalizeParams, paramsFromCode, failureOf, isEmptyResult, codeProblem, isOneOffSum, applyEdits, redactArgs, hasSecretArg, isOwn, toolName };
