'use strict';
// The create_report / update_report tools: content in, finished documents out.
// reportBuilder.js makes the HTML; this module owns the files (workspace,
// saved source, pictures), the other formats (PDF through the browser, Word
// through the create_docx skill, PowerPoint in-process) and the result the
// model reads. server.js passes in what it owns through createReportTools().

const fs = require('fs').promises;
const path = require('path');
const crypto = require('crypto');
const RB = require('./reportBuilder');
const { toPlainMarkdown } = require('./reportMarkdown');

const REPORT_DIR = 'reports';                 // under the workspace: sources, templates
const SECTION_WAIT_MS = Math.max(0, parseInt(process.env.REPORT_SECTION_WAIT_MS || '90000', 10) || 0);
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' };
const isObj = (o) => o && typeof o === 'object' && !Array.isArray(o);
const asObject = (v) => { if (isObj(v)) return v; if (typeof v !== 'string' || !v.trim()) return null; try { return JSON.parse(v); } catch (_) { try { const o = JSON.parse(require('jsonrepair').jsonrepair(v)); return isObj(o) ? o : null; } catch (_2) { return null; } } };
const asArray = (v) => { if (Array.isArray(v)) return v; if (isObj(v)) return Object.entries(v).map(([label, value]) => (isObj(value) ? { label, ...value } : { label, value })); if (typeof v === 'string' && /^\s*\[/.test(v)) { try { return JSON.parse(require('jsonrepair').jsonrepair(v)); } catch (_) { return []; } } return []; };
// A body typed with literal \n (double-escaped arguments).
const unescapeBody = (s) => { const t = String(s || ''); return !t.includes('\n') && (t.match(/\\n/g) || []).length >= 2 ? t.replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\"/g, '"') : t; };
// "Qdrant &amp; Weaviate" typed in a plain-text field.
const plainText = (s) => String(s == null ? '' : s).replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').trim();
const words = (s) => (String(s || '').replace(/```[\s\S]*?```/g, ' ').match(/[\p{L}\p{N}][\p{L}\p{N}'’.-]*/gu) || []).length;

function createReportTools({ ensureWorkspace, runSkill, playwright = null, log = console.log, onBuilt = null }) {
    async function workspaceOf(ctx) {
        const ws = await ensureWorkspace(ctx?.userId ?? null, ctx?.conversationId || null, ctx?.workspaceBucket || null);
        const root = ws.localInContainer;
        for (const d of ['artifacts', REPORT_DIR]) { await fs.mkdir(path.join(root, d), { recursive: true }); await fs.chmod(path.join(root, d), 0o777).catch(() => {}); }
        return root;
    }
    // A model-given path → a real file inside the workspace, or null.
    async function inWorkspace(root, p) {
        const rel = String(p || '').trim().replace(/^file:\/\//, '').replace(/^\/?workspace\//, '').replace(/^\/+/, '').split('?')[0];
        if (!rel) return null;
        const base = path.basename(rel);
        for (const c of [rel, `artifacts/${base}`, `uploads/${base}`, `${REPORT_DIR}/${base}`]) {
            const full = path.resolve(root, c);
            if (full !== root && !full.startsWith(root + path.sep)) continue;
            try { const real = await fs.realpath(full); if (!real.startsWith((await fs.realpath(root)) + path.sep)) continue; const st = await fs.stat(real); if (st.isFile()) return { full: real, rel: path.relative(root, full), size: st.size }; } catch (_) { /* next */ }
        }
        return null;
    }
    // Written beside the file and renamed in: a reader never sees half a file.
    async function write(file, data) {
        const tmp = `${file}.${process.pid}.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}.tmp`;
        try { await fs.writeFile(tmp, data); await fs.chmod(tmp, 0o666).catch(() => {}); await fs.rename(tmp, file); }
        catch (e) { await fs.unlink(tmp).catch(() => {}); await fs.writeFile(file, data); await fs.chmod(file, 0o666).catch(() => {}); }
    }
    // One call at a time per workspace. Calls of one model answer run side by
    // side, and two fill_template calls read the same saved progress, each
    // wrote its own part and the later write dropped the other's; a read in
    // the middle of a write found no report at all and started a new one
    // (seen live: a report at 14 of 19 parts fell back to 1).
    const fillQueues = new Map();
    function inTurn(key, fn) {
        const prev = fillQueues.get(key) || Promise.resolve();
        const run = prev.catch(() => {}).then(fn);
        const tail = run.catch(() => {});
        fillQueues.set(key, tail);
        tail.then(() => { if (fillQueues.get(key) === tail) fillQueues.delete(key); });
        return run;
    }

    // Workspace pictures named in the text become part of the page.
    async function loadImages(root, text) {
        const map = new Map();
        for (const m of String(text || '').matchAll(/!\[[^\]]*\]\(\s*<?([^\s)>]+)/g)) {
            const u = m[1];
            if (/^(?:https?:|data:)/i.test(u) || map.has(u)) continue;
            const hit = await inWorkspace(root, decodeURIComponent(u.replace(/%(?![0-9a-f]{2})/gi, '%25')).replace(/^\/api\/tool-artifacts\/[^/]+\//, ''));
            const type = hit && MIME[path.extname(hit.full).slice(1).toLowerCase()];
            if (!hit || !type || hit.size > MAX_IMAGE_BYTES) { map.set(u, null); continue; }
            map.set(u, { data: `data:${type};base64,${(await fs.readFile(hit.full)).toString('base64')}`, path: `/workspace/${hit.rel}` });
        }
        return map;
    }

    const jobsOf = (ctx) => (ctx && ctx._assistantJobs instanceof Map ? [...ctx._assistantJobs.values()] : []);
    const jobText = (j) => (j && j.result && j.result.answer ? String(j.result.answer) : '');
    function findJob(jobs, name) {
        const n = String(name || '').toLowerCase().trim();
        // By job name, else by the heading the agent gave its section
        // ("Item 2" wrote "## Weaviate").
        const heading = (j) => (jobText(j).match(/^\s*#{1,4}\s+([^\n]+)/m) || [])[1] || '';
        return jobs.find(j => j.id === n || String(j.name).toLowerCase() === n)
            || jobs.find(j => heading(j).toLowerCase().trim() === n)
            || jobs.map(j => ({ j, s: heading(j) ? RB.headScore(heading(j), name) : 0 })).filter(x => x.s >= 0.75).sort((a, b) => b.s - a.s).map(x => x.j)[0]
            || jobs.map(j => ({ j, s: RB.headScore(j.name, name) })).filter(x => x.s >= 0.6).sort((a, b) => b.s - a.s).map(x => x.j)[0] || null;
    }
    // {{section: X}} lines → what agent X wrote, waiting for an agent that is
    // still at it (the lead may assemble while the team finishes).
    async function bringInSections(text, ctx) {
        const refs = RB.sectionRefs(text);
        if (!refs.length) return { markdown: text, used: [], missing: [] };
        const jobs = jobsOf(ctx);
        const pending = [...new Set(refs.map(r => findJob(jobs, r)).filter(j => j && (j.status === 'running' || j.status === 'queued')))];
        if (pending.length && SECTION_WAIT_MS) {
            log(`[create_report] waiting for ${pending.map(j => `"${j.name}"`).join(', ')}`);
            await Promise.race([Promise.all(pending.map(j => j.promise)), new Promise(r => setTimeout(r, SECTION_WAIT_MS))]);
        }
        const out = RB.expandSections(text, (name) => { const j = findJob(jobs, name); if (!j) return null; j.delivered = j.delivered || j.status === 'done'; return { name: j.name, text: jobText(j) }; });
        return out;
    }

    async function build(state, ctx, { wantFormats } = {}) {
        const t0 = Date.now();
        const root = await workspaceOf(ctx);
        const base = state.base;
        const images = await loadImages(root, state.markdown);
        const warnings = [...images].filter(([, v]) => !v).map(([u]) => `image not found: ${u}`);
        const image = (u) => { const v = images.get(u); return v === undefined ? u : v ? v.data : u; };
        const args = { title: state.title, subtitle: state.subtitle, markdown: state.markdown, kpis: state.kpis, charts: state.charts, fields: state.fields, data: state.data, theme: state.theme, accent: state.accent, author: state.author, footer: state.footer, image };
        let template = null;
        if (state.template) { const hit = await inWorkspace(root, state.template); if (hit) template = await fs.readFile(hit.full, 'utf8'); else warnings.push(`template not found: ${state.template} — the built-in design was used`); }
        const r = template ? RB.fillTemplate(template, args) : RB.buildReport(args);
        if (r.error) return { success: false, error: r.error };
        state.title = state.title || r.title;
        warnings.push(...r.warnings);
        const formats = wantFormats;
        const htmlArtifact = formats.includes('html');
        const htmlFile = path.join(root, htmlArtifact ? 'artifacts' : REPORT_DIR, `${base}.html`);
        await write(htmlFile, r.html);
        const files = htmlArtifact ? [`${base}.html`] : [];
        const failed = [];
        let check = null;
        const needsJs = !!(r.info && r.info.needsJs);
        const art = (n) => path.join(root, 'artifacts', n);
        const tasks = [];
        // PDF, and a look at the page when its content is drawn by script.
        if (formats.includes('pdf') || needsJs) {
            tasks.push((async () => {
                if (!playwright || typeof playwright.renderDocument !== 'function') { if (formats.includes('pdf')) failed.push('pdf: no browser available'); return; }
                const d = await playwright.renderDocument({ filePath: htmlFile, pdf: formats.includes('pdf'), waitMs: needsJs ? 1500 : 250 });
                if (needsJs) check = { rendersText: d.textLength > 60, scriptErrors: d.pageErrors, text: d.text || '' };
                if (d.pdf) { await write(art(`${base}.pdf`), d.pdf); files.push(`${base}.pdf`); }
            })().catch((e) => { if (formats.includes('pdf')) failed.push(`pdf: ${e.message}`); }));
        }
        const body = state.markdown || '';
        const kpiBlock = asArray(state.kpis).length ? `\`\`\`kpis\n${JSON.stringify(asArray(state.kpis))}\n\`\`\`\n\n` : '';
        const chartBlock = (Array.isArray(state.charts) ? state.charts : []).map(c => `\n\n\`\`\`chart\n${typeof c === 'string' ? c : JSON.stringify(c)}\n\`\`\``).join('');
        const officeMd = `${kpiBlock}${body}${chartBlock}`;
        if ((formats.includes('docx') || formats.includes('pptx')) && !body.trim()) failed.push('Word/PowerPoint: this report is drawn from a data object, so only html and pdf are possible');
        else {
            if (formats.includes('docx')) tasks.push((async () => {
                // Charts go into Word as pictures.
                let shots = [];
                if (/```\s*(?:chart|graph|render_chart)/i.test(officeMd) && playwright && playwright.renderDocument) {
                    const tmp = path.join(root, REPORT_DIR, `.${base}-charts.html`);
                    await write(tmp, RB.buildReport({ title: state.title, markdown: officeMd }).html.replace('</style>', '.rc{margin:0;padding:6px 0;background:#fff}.rc-data{display:none}</style>'));
                    const d = await playwright.renderDocument({ filePath: tmp, clips: '.rc', waitMs: 150 }).catch(() => null);
                    await fs.unlink(tmp).catch(() => {});
                    for (const [i, b] of ((d && d.clips) || []).entries()) { if (!b) { shots.push(null); continue; } const n = `${REPORT_DIR}/${base}-chart-${i + 1}.png`; await write(path.join(root, n), b); shots.push(`/workspace/${n}`); }
                }
                let md = toPlainMarkdown(officeMd, { chartImage: (i) => shots[i] || null });
                for (const [u, v] of images) if (v) md = md.split(`(${u}`).join(`(${v.path}`);
                const mdFile = `${REPORT_DIR}/${base}.docx.md`;
                await write(path.join(root, mdFile), md);
                const res = await runSkill('create_docx', { filename: `${base}.docx`, title: state.title, subtitle: state.subtitle || '', contentFile: `/workspace/${mdFile}` }, ctx);
                await fs.unlink(path.join(root, mdFile)).catch(() => {});
                if (res && res.success) files.push(`${base}.docx`); else failed.push(`docx: ${(res && res.error) || 'failed'}`);
            })().catch((e) => failed.push(`docx: ${e.message}`)));
            if (formats.includes('pptx')) tasks.push((async () => {
                const buf = await require('./reportSlides').buildSlides({ title: state.title, subtitle: state.subtitle, markdown: `${body}${chartBlock}`, kpis: asArray(state.kpis), date: new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }) });
                await write(art(`${base}.pptx`), buf); files.push(`${base}.pptx`);
            })().catch((e) => failed.push(`pptx: ${e.message}`)));
        }
        await Promise.all(tasks);
        state.formats = formats; state.at = new Date().toISOString();
        await write(path.join(root, REPORT_DIR, `${base}.report.json`), JSON.stringify(state));
        if (body) await write(path.join(root, REPORT_DIR, `${base}.md`), body);
        const convQ = require('./chatScope').convQuery(ctx);
        const artifacts = [];
        for (const n of files) { const st = await fs.stat(art(n)).catch(() => null); const runId = crypto.randomBytes(8).toString('hex'); if (st) artifacts.push({ name: n, size: st.size, url: `/api/tool-artifacts/${runId}/${encodeURIComponent(n)}${convQ}`, runId }); }
        const broken = check && (!check.rendersText || check.scriptErrors.length);
        const empty = r.emptyFields || [];
        const next = [];
        if (broken) next.push(`NOT delivered: the filled template did not draw correctly (${check.scriptErrors.slice(0, 2).join('; ') || 'the page is blank'}) — a required value is missing or has the wrong type (compare with how the page's code reads it, in the instructions). Send only the corrected values with update_report (data).`);
        if (empty.length && state.data) next.push(`Still blank: ${empty.slice(0, 25).join(', ')}. Fill any that should have a value with update_report (data); leave those you truly have no figure for.`);
        else if (empty.length) next.push(`Header fields left out because no value was given: ${empty.slice(0, 15).join(', ')}.`);
        if (failed.length) next.push(`Not produced — ${failed.join('; ')}.`);
        log(`[create_report] ${base} → ${files.join(', ') || 'nothing'} in ${Date.now() - t0}ms (${template ? `template ${r.info.kind}` : 'built-in design'}, ${words(body)} words, ${(r.sections || []).length} sections)${warnings.length ? ` — ${warnings.join('; ')}` : ''}${broken ? ' — RENDER PROBLEM' : ''}`);
        const out = {
            success: files.length > 0 && !broken,
            ...(broken ? {} : { files: files.map(n => `/workspace/artifacts/${n}`) }), title: state.title,
            ...(r.sections && r.sections.length ? { sections: r.sections } : {}),
            ...(body ? { words: words(body) } : {}),
            ...(r.missingSections && r.missingSections.length ? { templateSectionsWithoutContent: r.missingSections } : {}),
            ...(r.unknownFields && r.unknownFields.length ? { keysNotInTemplate: r.unknownFields.slice(0, 20) } : {}),
            ...(warnings.length ? { warnings } : {}),
            ...(broken ? { error: 'the report did not render correctly' } : {}),
            ...(check && !broken && check.text ? { pageShows: check.text.replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').slice(0, 2600) } : {}),
            note: `${next.join(' ')}${next.length ? ' ' : ''}${files.length && !broken ? 'Rendered, checked and delivered: the user already has the download. Do NOT preview it, publish it with make_downloadable, or write the file again. To change or extend it, call update_report with just the section (or data) that changes. Now write a SHORT closing message: at most four lines with the main conclusion and anything the user should know — do not retell the report, its file path or how it was made.' : ''}`,
            _artifacts: broken ? [] : artifacts,
        };
        if (files.length && !broken && typeof onBuilt === 'function') { try { onBuilt({ state, ctx, root, result: out }); } catch (_) { /* optional */ } }
        return out;
    }

    async function listReports(root) {
        const dir = path.join(root, REPORT_DIR);
        const names = (await fs.readdir(dir).catch(() => [])).filter(n => n.endsWith('.report.json'));
        const list = [];
        for (const n of names) { try { const st = await fs.stat(path.join(dir, n)); list.push({ base: n.replace(/\.report\.json$/, ''), at: st.mtimeMs }); } catch (_) { /* gone */ } }
        return list.sort((a, b) => b.at - a.at);
    }
    const loadState = async (root, base) => JSON.parse(await fs.readFile(path.join(root, REPORT_DIR, `${base}.report.json`), 'utf8'));

    const create = {
        name: 'create_report',
        build(ctx) {
            if (ctx && (ctx.delegateDepth || 0) > 0) return null; // agents report; the lead delivers
            return {
                type: 'function',
                function: {
                    name: 'create_report',
                    description: 'Make a finished, designed report, document or slide deck (HTML, PDF, Word, PowerPoint) from markdown and give it to the user, in one call. Use it for every report, summary document, write-up or deck; never write HTML/CSS for one.\n\n' +
                        'It applies the design (or the user\'s own HTML template), renders, checks and delivers the files. Use it for every report, summary document, write-up, one-pager or slide deck.',
                    parameters: {
                        type: 'object',
                        properties: {
                            title: { type: 'string', description: 'Report title.' },
                            subtitle: { type: 'string', description: 'One line under the title.' },
                            markdown: { type: 'string', description: 'The whole text: ## per section, tables, lists, > [!WARNING] callouts, ```kpis and ```chart blocks.' },
                            format: { type: 'string', description: 'html (default), pdf, docx, pptx — comma-separate for several.' },
                            filename: { type: 'string', description: 'File name without extension.' },
                            data: { type: 'object', description: 'Only for a template filled from a data object: that object.' },
                            fields: { type: 'object', description: 'Only for a template with header placeholders: name → value.' },
                            template: { type: 'string', description: 'Path of an HTML template to fill, or "none" for the built-in design.' },
                            theme: { type: 'string', enum: ['light', 'dark'], description: 'Built-in design only.' },
                        },
                        required: ['title'],
                    },
                },
            };
        },
        async execute(args = {}, ctx) {
            const root = await workspaceOf(ctx);
            // The user's own template, to be followed exactly, is built with
            // fill_template: markdown through create_report would restyle it.
            const PT = ctx && ctx._promptTemplate;
            if (PT && PT.mode === 'parts' && !/^(none|no|default|built-?in|false)$/i.test(String(args.template || '').trim())
                && RB.parseFormats(args.format || args.formats, ['html']).some(f => f === 'html' || f === 'pdf')) {
                if (ctx._forcedToolNames instanceof Set) ctx._forcedToolNames.add('fill_template');
                return { success: false, error: `These instructions carry the user's own HTML template${PT.name ? ` ("${PT.name}")` : ''}, and the report has to follow it exactly. Build it with fill_template: call it with no arguments to receive the first parts of the template, then send each part back filled in. (create_report would give the report a different design.)` };
            }
            let markdown = unescapeBody(args.markdown || args.content || args.body || '');
            const file = args.markdownFile || args.contentFile;
            if (!markdown.trim() && file) { const hit = await inWorkspace(root, file); if (!hit) return { success: false, error: `file not found: ${file}` }; markdown = await fs.readFile(hit.full, 'utf8'); }
            if (Array.isArray(args.sections) && !markdown.trim()) markdown = args.sections.map(s => (typeof s === 'string' ? s : `## ${s.heading || s.title || ''}\n\n${s.markdown || s.content || s.body || ''}`)).join('\n\n');
            const data = asObject(args.data);
            // The template: named, else the one from the user's instructions.
            let template = null, info = null;
            const named = String(args.template || '').trim();
            if (named && !/^(none|no|default|built-?in|false)$/i.test(named)) {
                const hit = await inWorkspace(root, named);
                template = hit ? `/workspace/${hit.rel}` : (ctx && ctx._reportTemplate ? ctx._reportTemplate.path : null);
                if (!template) return { success: false, error: `template not found: ${named}. Omit template for the built-in design.` };
            } else if (!named && ctx && ctx._reportTemplate) template = ctx._reportTemplate.path;
            if (template) {
                const hit = await inWorkspace(root, template);
                if (!hit && ctx && ctx._reportTemplate && ctx._reportTemplate.path === template) await write(path.join(root, template.replace(/^\/workspace\//, '')), ctx._reportTemplate.html);
                const h2 = await inWorkspace(root, template);
                if (h2) { if (h2.size > 3e6) return { success: false, error: 'the template is larger than 3 MB' }; info = RB.analyzeTemplate(await fs.readFile(h2.full, 'utf8')); }
                if (info && info.kind === 'data' && !data && !named && !markdown.trim()) return { success: false, error: `The user's template is filled from its ${info.data.name} object: call create_report again with \`data\` (the filled object).`, dataObject: info.data.text.slice(0, 6000) };
                // Prose for a page that only draws a data object: say so once.
                if (info && info.kind === 'data' && !data && markdown.trim()) return { success: false, error: `The user's template has no place for markdown: it draws everything from its ${info.data.name} object. Call create_report with \`data\` = that object filled in, or template:"none" for the built-in design.`, dataObject: info.data.text.slice(0, 6000) };
            }
            if (!markdown.trim() && !data) return { success: false, error: 'nothing to write: give the body as `markdown` (## per section)' + (info && info.kind === 'data' ? ' or the template\'s `data` object' : '') };
            // A markdown or text template attached to the instructions: the
            // document follows it (two tries, then it is built as written).
            if (PT && PT.mode === 'text' && PT.strict !== false && markdown.trim()) {
                const chk = require('./promptTemplate').check(PT, markdown);
                if (chk.applies && !chk.ok && (chk.attempted || ctx._docAsked) && (ctx._tplDocRejects || 0) < 2) {
                    ctx._tplDocRejects = (ctx._tplDocRejects || 0) + 1;
                    return { success: false, error: `The document does not follow the template${PT.name ? ` "${PT.name}"` : ''} attached to the instructions, and it has to match it exactly.`, differences: chk.issues.slice(0, 10), note: 'Send create_report again with the markdown rewritten from the template: the same headings, labels and table columns, worded and ordered as in the template. Keep your content.' };
                }
            }
            if (/^\s*<!DOCTYPE|^\s*<html/i.test(markdown)) return { success: false, error: 'markdown holds a whole HTML page. Send only the content as markdown — create_report makes the HTML. (For a hand-made page use create_file.)' };
            const exp = await bringInSections(markdown, ctx);
            markdown = exp.markdown;
            // Sections the agents finished and the writer left out (by
            // forgetting, not by choice: it was told their text is ready).
            const unused = jobsOf(ctx).filter(j => j.status === 'done' && !j.duplicateOf && j.docSection && j.origin === 'brief' && !exp.used.includes(j.name));
            const extra = (!data && unused.length && !(info && info.kind === 'data')) ? RB.addMissingSections(markdown, unused.map(j => ({ name: j.name, text: jobText(j) }))) : { added: [] };
            if (extra.added.length) { markdown = extra.markdown; log(`[create_report] added ${extra.added.length} agent section(s) the writer left out: ${extra.added.join(' | ')}`); }
            const asked = String((ctx && ctx._docAsk) || '');
            // What the user asked for is always produced, whatever the model set.
            const userFormats = RB.wantsDocument(asked) ? RB.wantedFormats(asked) : [];
            const formats = [...new Set([...RB.parseFormats(args.format || args.formats, userFormats.length ? [] : ['html']), ...userFormats])];
            const base = RB.fileBase(args.filename, plainText(args.title));
            const state = { base, title: plainText(args.title), subtitle: plainText(args.subtitle), markdown, kpis: asArray(args.kpis), charts: Array.isArray(args.charts) ? args.charts : isObj(args.charts) ? [args.charts] : [], data, fields: asObject(args.fields) || {}, template, theme: args.theme || '', accent: args.accent || '', author: args.author || '', footer: args.footer || '' };
            const out = await build(state, ctx, { wantFormats: formats });
            if (ctx && ctx._forcedToolNames instanceof Set && (!out.success || /Still blank/.test(out.note || ''))) ctx._forcedToolNames.add('update_report');
            if (exp.used.length) out.sectionsFromAgents = exp.used;
            if (exp.missing.length) out.sectionsNotFound = exp.missing;
            if (extra.added.length) out.sectionsAddedFromAgents = { headings: extra.added, note: 'Finished by your agents and missing from your text, so they were added before the closing part. Remove one with update_report (section, action "remove") only if it does not belong.' };
            return out;
        },
    };

    const update = {
        name: 'update_report',
        build(ctx) {
            if (ctx && (ctx.delegateDepth || 0) > 0) return null;
            return {
                type: 'function',
                function: {
                    name: 'update_report',
                    description: 'Change a report made with create_report by sending only what changes (a section, or edits [{find, replace}]); all its files are rebuilt. Put every change in one call.\n\n' +
                        'Put every change you know of in ONE call (edits). Every file of the report is rebuilt and re-delivered.',
                    parameters: {
                        type: 'object',
                        properties: {
                            section: { type: 'string', description: 'Heading of the section to change or add.' },
                            markdown: { type: 'string', description: 'The new text of that section (or several ## sections).' },
                            action: { type: 'string', enum: ['replace', 'append', 'add', 'remove'], description: 'Default replace (adds the section if it is new).' },
                            edits: { type: 'array', items: { type: 'object' }, description: 'Several changes in ONE call: [{find, replace}] or [{section, markdown}].' },
                            find: { type: 'string', description: 'Exact text to swap instead of a whole section.' },
                            replace: { type: 'string', description: 'What replaces `find`.' },
                            data: { type: 'object', description: 'Template data values to change.' },
                            title: { type: 'string', description: 'New title.' },
                            format: { type: 'string', description: 'Extra formats to produce: pdf, docx, pptx, html.' },
                            filename: { type: 'string', description: 'Which report, when there are several.' },
                        },
                        required: [],
                    },
                },
            };
        },
        async execute(args = {}, ctx) {
            if (ctx && (ctx._reportUpdates || 0) >= 8) return { success: false, error: 'the report is complete and delivered — it was already edited 8 times in this reply. Write your closing message now.' };
            const root = await workspaceOf(ctx);
            const list = await listReports(root);
            if (!list.length) return { success: false, error: 'there is no report in this conversation yet — call create_report' };
            const want = args.filename ? RB.fileBase(args.filename) : '';
            const hit = (want && list.find(x => x.base === want)) || (want && list.map(x => ({ x, s: RB.headScore(x.base.replace(/-/g, ' '), want.replace(/-/g, ' ')) })).filter(q => q.s >= 0.6).sort((a, b) => b.s - a.s).map(q => q.x)[0]) || list[0];
            const state = await loadState(root, hit.base);
            let changed = [];
            if (args.title) { state.title = plainText(args.title); changed.push('title'); }
            if (args.subtitle) { state.subtitle = plainText(args.subtitle); changed.push('subtitle'); }
            const data = asObject(args.data);
            if (data) { state.data = RB.deepMerge(state.data || {}, data); changed.push('data'); }
            const fields = asObject(args.fields);
            if (fields) { state.fields = { ...state.fields, ...fields }; changed.push('fields'); }
            const md = unescapeBody(args.markdown || args.content || '');
            if (args.find || md.trim() || (args.section && args.action)) {
                const exp = await bringInSections(md, ctx);
                const r = RB.editMarkdown(state.markdown || '', { section: args.section || '', markdown: exp.markdown, action: args.action || '', find: args.find || '', replace: args.replace || '', after: args.after || '' });
                if (r.error) return { success: false, error: r.error, ...(r.closest && r.closest.length ? { closest: r.closest } : {}), report: hit.base, sections: r.sections };
                state.markdown = r.markdown; changed.push(r.changed);
            }
            const edits = (Array.isArray(args.edits) ? args.edits : asArray(args.edits)).filter(isObj).slice(0, 30);
            const notApplied = [];
            for (const e of edits) {
                const exp = await bringInSections(unescapeBody(e.markdown || e.content || ''), ctx);
                const r = RB.editMarkdown(state.markdown || '', { section: e.section || '', markdown: exp.markdown, action: e.action || '', find: e.find || '', replace: e.replace ?? e.with ?? '', after: e.after || '' });
                if (r.error) notApplied.push({ find: String(e.find || e.section || '').slice(0, 120), error: r.error, ...(r.closest && r.closest.length ? { closest: r.closest } : {}) });
                else { state.markdown = r.markdown; changed.push(r.changed); }
            }
            if (edits.length && notApplied.length === edits.length && !changed.length) return { success: false, error: 'none of the edits matched the report', notApplied, report: hit.base };
            const extra = args.format ? RB.parseFormats(args.format, []) : [];
            if (extra.length) changed.push(extra.join('+'));
            if (!changed.length) return { success: false, error: 'nothing to change: give section + markdown, find + replace, data, title or format', report: hit.base, sections: RB.splitSections(state.markdown || '').filter(s => s.heading).map(s => s.heading) };
            const out = await build(state, ctx, { wantFormats: [...new Set([...(state.formats || ['html']), ...extra])] });
            // Polishing has an end: measured, one finished report got 18
            // single-line edits, one per step.
            const n = ctx ? (ctx._reportUpdates = (ctx._reportUpdates || 0) + 1) : 0;
            if (n >= 3 && out.success) out.note = `Edit ${n} of this turn is in and the report is delivered. ${n >= 5 ? 'It is complete: write your closing message NOW, no further edits.' : 'If something is still WRONG or MISSING, send all remaining changes in one last call (edits); otherwise write your short closing message now.'}`;
            return { ...out, changed, ...(notApplied.length ? { notApplied } : {}) };
        },
    };

    // ── fill_template: the user's own HTML template, followed exactly ─────────
    // templateExact.js cuts the template into parts and judges a filled part;
    // this is the conversation with the model around it: hand out the parts'
    // markup, take them back, say precisely what deviates, and when the last
    // one is in, put the page together from the template's own bytes.
    const TX = require('./templateExact');
    const FILL_REJECTS = Math.max(0, parseInt(process.env.TEMPLATE_FILL_REJECTS || '2', 10));
    const FILL_NEXT_CHARS = Math.max(2000, parseInt(process.env.TEMPLATE_FILL_NEXT_CHARS || '9000', 10) || 9000);
    const FILL_TEAM_MIN_PARTS = Math.max(2, parseInt(process.env.TEMPLATE_FILL_TEAM_MIN_PARTS || '6', 10) || 6);
    const splitOf = (T) => (T.split || (T.split = TX.splitTemplate(T.html)));
    const hashOf = (T) => (T.hash || (T.hash = crypto.createHash('sha1').update(T.html).digest('hex').slice(0, 12)));
    const fillFile = (root, base) => path.join(root, REPORT_DIR, `${base}.fill.json`);
    async function listFills(root, hash) {
        const dir = path.join(root, REPORT_DIR);
        const out = [];
        for (const n of (await fs.readdir(dir).catch(() => [])).filter(x => x.endsWith('.fill.json'))) {
            try { const st = JSON.parse(await fs.readFile(path.join(dir, n), 'utf8')); if (!hash || st.hash === hash) out.push(st); } catch (_) { /* unreadable */ }
        }
        // Newest first; among reports still being filled, the one furthest along.
        const doneOf = (st) => Object.values(st.parts || {}).filter(v => v && v.ok).length + (st.omitted || []).length;
        return out.sort((a, b) => (a.delivered || b.delivered ? 0 : doneOf(b) - doneOf(a)) || String(b.at || '').localeCompare(String(a.at || '')));
    }
    // What the model sent, as [{ id, html }] — it varies the shape.
    function sentParts(args, ids) {
        const out = [];
        const push = (id, html) => { if (typeof html === 'string' && html.trim()) out.push({ id: String(id || '').trim(), html }); };
        let parts = args.parts ?? args.sections ?? args.filled;
        if (typeof parts === 'string') { const o = asObject(parts); if (o) parts = o; else { push(args.part || args.id || '', parts); parts = null; } }
        if (Array.isArray(parts)) for (const x of parts) { if (isObj(x)) push(x.id || x.part || x.name || x.section, x.html ?? x.content ?? x.code ?? x.body); else if (typeof x === 'string') push('', x); }
        else if (isObj(parts)) for (const [k, v] of Object.entries(parts)) push(k, isObj(v) ? (v.html ?? v.content ?? v.code) : v);
        if (!out.length && (args.html || args.content)) push(args.part || args.id || args.section || '', args.html || args.content);
        // Parts written beside `parts` instead of inside it ({"parts": {"s1": …},
        // "s2": "<section …"}): a key that is a part id and holds markup.
        if (ids) for (const [k, v] of Object.entries(args)) {
            if (typeof v === 'string' && ids.has(k) && /^\s*</.test(v) && !out.some(o => o.id === k)) push(k, v);
        }
        return out;
    }
    function resolvePart(split, id, html) {
        const parts = split.parts;
        const k = String(id || '').toLowerCase().replace(/^#/, '').trim();
        let hit = parts.find(p => p.id.toLowerCase() === k) || parts.find(p => p.label.toLowerCase() === k) || (k && parts.find(p => RB.headScore(p.label, k) >= 0.8));
        if (hit) return hit;
        // By the root element the markup itself starts with.
        const m = String(html || '').match(/<([a-z][\w-]*)\b[^>]*?\bid\s*=\s*["']([^"']+)["']/i);
        if (m) hit = parts.find(p => p.id === m[2]) || parts.find(p => new RegExp(`^\\s*<${m[1]}\\b[^>]*\\bid\\s*=\\s*["']${m[2].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']`, 'i').test(p.html));
        if (hit) return hit;
        const tag = (String(html || '').match(/^\s*(?:<!--[\s\S]*?-->\s*)*<([a-z][\w-]*)/i) || [])[1];
        const same = tag ? parts.filter(p => new RegExp(`^\\s*<${tag}\\b`, 'i').test(p.html)) : [];
        return same.length === 1 ? same[0] : null;
    }
    const asList = (v) => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[\s,]+/) : []).map(x => String(x || '').trim()).filter(Boolean);

    async function deliverFill(state, split, ctx, formats) {
        const t0 = Date.now();
        const root = await workspaceOf(ctx);
        const filled = Object.fromEntries(Object.entries(state.parts).filter(([, v]) => v && v.ok).map(([k, v]) => [k, v.html]));
        // The page title, when nothing else names it: the report's own <h1>.
        const h1 = Object.values(filled).map(h => (h.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i) || [])[1]).find(Boolean);
        const title = state.title || (h1 ? plainText(h1.replace(/<br\s*\/?>/gi, ' — ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')) : '') || split.title || 'Report';
        const page = TX.assemble(split, filled, { omitted: state.omitted, fields: state.fields, title });
        const art = (n) => path.join(root, 'artifacts', n);
        const htmlFile = art(`${state.base}.html`);
        await write(htmlFile, page.html);
        const files = [`${state.base}.html`], failed = [], warnings = [];
        let shown = null;
        if (playwright && typeof playwright.renderDocument === 'function') {
            try {
                const d = await playwright.renderDocument({ filePath: htmlFile, pdf: formats.includes('pdf'), waitMs: 1200 });
                shown = { text: d.text || '', length: d.textLength, errors: d.pageErrors || [] };
                if (d.pdf) { await write(art(`${state.base}.pdf`), d.pdf); files.push(`${state.base}.pdf`); }
            } catch (e) { if (formats.includes('pdf')) failed.push(`pdf: ${e.message}`); }
        } else if (formats.includes('pdf')) failed.push('pdf: no browser available');
        for (const f of formats) if (f === 'docx' || f === 'pptx') failed.push(`${f}: this report is the user's HTML template, which exists as HTML and PDF only`);
        if (!page.intact) warnings.push('the template\'s code could not be verified in the result');
        if (shown && shown.errors.length) warnings.push(`the page's script reported: ${shown.errors.slice(0, 2).join('; ')}`);
        state.delivered = true; state.title = title; state.formats = formats; state.at = new Date().toISOString();
        await write(fillFile(root, state.base), JSON.stringify(state));
        const convQ = require('./chatScope').convQuery(ctx);
        const artifacts = [];
        for (const n of files) { const st = await fs.stat(art(n)).catch(() => null); const runId = crypto.randomBytes(8).toString('hex'); if (st) artifacts.push({ name: n, size: st.size, url: `/api/tool-artifacts/${runId}/${encodeURIComponent(n)}${convQ}`, runId }); }
        const changed = Object.entries(state.parts).filter(([, v]) => v && v.ok && v.deviations && v.deviations.length);
        log(`[fill_template] ${state.base} → ${files.join(', ')} in ${Date.now() - t0}ms (${Object.keys(filled).length}/${split.parts.length} parts, ${state.omitted.length} left out, template code ${page.intact ? 'intact' : 'NOT VERIFIED'}${changed.length ? `, ${changed.length} part(s) corrected by the server` : ''})${warnings.length ? ` — ${warnings.join('; ')}` : ''}`);
        const out = {
            success: true,
            files: files.map(n => `/workspace/artifacts/${n}`), title,
            template: { parts: Object.keys(filled).length, leftOut: state.omitted, design: page.intact ? `the template's ${page.styleBlocks} style block(s) and ${page.scriptBlocks} script(s) are in the report unchanged` : 'not verified' },
            ...(changed.length ? { correctedByServer: Object.fromEntries(changed.map(([k, v]) => [k, v.deviations])) } : {}),
            ...(warnings.length ? { warnings } : {}),
            ...(shown && shown.text ? { pageShows: shown.text.replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').slice(0, 1800) } : {}),
            note: `${failed.length ? `Not produced — ${failed.join('; ')}. ` : ''}Assembled from the user's template, rendered and delivered: the user already has the download. Do NOT preview it, publish it with make_downloadable or write the file again. To change something, send only the changed part again (fill_template parts) or a small correction (fill_template edits). Now write a SHORT closing message: at most four lines with the main conclusion — do not retell the report.`,
            _artifacts: artifacts,
        };
        if (typeof onBuilt === 'function') { try { onBuilt({ state: { ...state, markdown: '' }, ctx, root, result: out, exact: true }); } catch (_) { /* optional */ } }
        return out;
    }

    const fill = {
        name: 'fill_template',
        build(ctx) {
            if (!ctx || !ctx._promptTemplate || ctx._promptTemplate.mode !== 'parts') return null;
            // Agents only when the lead handed them parts of the report.
            if ((ctx.delegateDepth || 0) > 0 && !ctx._fillAssign) return null;
            return {
                type: 'function',
                function: {
                    name: 'fill_template',
                    description: 'Build the report from the user\'s own HTML template, exactly: get the template\'s parts, send each back filled in, and the server checks, assembles and delivers it. ' +
                        'Call with no arguments to receive the first parts. Send `parts` as {partId: filledHtml}; the next parts come back in the result.',
                    parameters: {
                        type: 'object',
                        properties: {
                            parts: { type: 'object', description: 'Filled parts: {"partId": "<the part\'s HTML, filled in>"}. Several per call is fine.' },
                            ...(ctx._fillAssign || typeof ctx._startFillTeam !== 'function' ? {} : { findings: { type: 'string', description: 'Everything the report rests on, in plain text: each fact with its exact value, hashes, addresses, names, the timeline, what was not done. Given once, free agents write the parts side by side from it.' } }),
                            omit: { type: 'array', items: { type: 'string' }, description: 'Ids of sections that truly do not apply to this report.' },
                            fields: { type: 'object', description: 'Values for blanks outside the parts (named in the result as fieldsNeeded).' },
                            edits: { type: 'array', items: { type: 'object' }, description: 'Small corrections to parts already sent: [{find, replace}].' },
                            show: { type: 'array', items: { type: 'string' }, description: 'Ids of parts whose template HTML you want to see (again).' },
                            title: { type: 'string', description: 'Report title (page title and file name).' },
                            format: { type: 'string', description: 'html (default) or html,pdf.' },
                            new: { type: 'boolean', description: 'Start another report from the template instead of changing the one already made.' },
                        },
                        required: [],
                    },
                },
            };
        },
        async execute(args = {}, ctx) {
            const key = await workspaceOf(ctx).catch(() => 'none');
            return inTurn(String(key), () => fill._fill(args, ctx));
        },
        async _fill(args = {}, ctx) {
            const T = ctx && ctx._promptTemplate;
            if (!T || T.mode !== 'parts') return { success: false, error: 'no HTML template is attached to these instructions — use create_report' };
            const split = splitOf(T);
            const root = await workspaceOf(ctx);
            const hash = hashOf(T);
            const sent = sentParts(args, new Set(split.parts.map(p => p.id)));
            const edits = (Array.isArray(args.edits) ? args.edits : asArray(args.edits)).filter(isObj).slice(0, 30);
            const omit = asList(args.omit ?? args.skip);
            const show = asList(args.show);
            const fields = asObject(args.fields);
            const acting = sent.length || edits.length || omit.length || fields;

            // Which report: the one named, the one this reply is working on,
            // one still being filled, or — when something is being sent — the
            // one already delivered.
            const all = await listFills(root, hash);
            const want = args.filename ? RB.fileBase(args.filename) : (ctx._fillBase || '');
            // `new` starts another report once one is finished. While one is
            // still being filled it would throw the accepted parts away, so
            // the report in progress is kept and the result says so.
            const assign = (ctx && ctx._fillAssign) || null;                // an agent writing some of the parts
            const mine = assign ? new Set(assign.ids || []) : null;
            // (Only the report this reply is already filling: in a later turn
            // `new` means a new report, as it says.)
            const filling = ctx._fillBase ? all.find(s => s.base === ctx._fillBase && !s.delivered && Object.values(s.parts || {}).some(v => v && v.ok)) : null;
            const keptInstead = !!(args.new && filling && !assign);
            let state = assign ? (all.find(s => s.base === assign.base) || null)
                : (keptInstead && filling) || (want && all.find(s => s.base === want)) || (!args.new && all.find(s => !s.delivered)) || (!args.new && acting && all[0]) || null;
            if (assign && !state) return { success: false, error: `the report "${assign.base}" is not there any more — reply that your parts could not be written` };
            if (!state) {
                // (A title with a slash in it — "… 149.245.192.134/777" — is not a path.)
                let base = RB.fileBase(args.filename, plainText(args.title).replace(/[\\/]+/g, ' ') || split.title || T.name || 'report');
                for (let n = 2; all.some(s => s.base === base); n++) base = `${base.replace(/-\d+$/, '')}-${n}`;
                state = { base, hash, template: T.name || '', title: '', parts: {}, omitted: [], fields: {}, formats: [], delivered: false, total: split.parts.length, at: new Date().toISOString() };
            }
            ctx._fillBase = state.base;
            if (args.title && !assign) state.title = plainText(args.title);
            if (fields && !assign) state.fields = { ...state.fields, ...fields };
            const byId = new Map(split.parts.map(p => [p.id, p]));
            for (const k of Object.keys(state.parts)) if (!byId.has(k)) delete state.parts[k];
            state.omitted = state.omitted.filter(id => byId.has(id));

            const accepted = [], rejected = {}, corrected = {}, problems = [];
            let changed = false;
            for (const id of omit) {
                const p = resolvePart(split, id, '');
                if (!p) { problems.push(`"${id}" is not a part of the template`); continue; }
                if (mine && !mine.has(p.id)) { problems.push(`"${p.id}" is a teammate's part — leave it`); continue; }
                if (!p.section) { problems.push(`"${p.id}" frames the page and cannot be left out`); continue; }
                if (!state.omitted.includes(p.id)) { state.omitted.push(p.id); delete state.parts[p.id]; changed = true; }
            }
            for (const s of sent) {
                const p = resolvePart(split, s.id, s.html);
                if (!p) { problems.push(`"${s.id || s.html.trim().slice(0, 40)}" matches no part of the template — the part ids are: ${(mine ? [...mine] : split.parts.map(x => x.id)).join(', ')}`); continue; }
                if (mine && !mine.has(p.id)) { problems.push(`"${p.id}" is a teammate's part — write only yours: ${[...mine].join(', ')}`); continue; }
                const prev = state.parts[p.id] || { attempts: 0 };
                const r = TX.checkPart(split, p, s.html);
                const tries = (prev.attempts || 0) + 1;
                state.omitted = state.omitted.filter(x => x !== p.id);
                if (r.ok) { state.parts[p.id] = { ok: true, html: r.html, attempts: tries, deviations: [] }; accepted.push(p.id); changed = true; continue; }
                const hard = r.issues.filter(i => ['root', 'unclosed', 'empty'].includes(i.code));
                if (tries <= FILL_REJECTS || hard.length) {
                    // Keep what was accepted before; a worse resend does not
                    // replace it. What was sent stays as a draft, so a small
                    // slip can be put right with an edit instead of a resend.
                    state.parts[p.id] = { ...prev, attempts: tries, draft: r.html };
                    rejected[p.id] = r.issues.slice(0, 10).map(i => i.msg);
                    continue;
                }
                // It has had its tries: the server puts right what it can and
                // says what it changed and what still differs.
                const fix = TX.repairPart(split, p, r.html);
                const again = TX.checkPart(split, p, fix.html);
                state.parts[p.id] = { ok: true, html: again.html || fix.html, attempts: tries, deviations: [...fix.done, ...again.issues.map(i => `differs from the template: ${i.msg}`)] };
                corrected[p.id] = state.parts[p.id].deviations;
                accepted.push(p.id); changed = true;
            }
            const notApplied = [];
            for (const e of edits) {
                const find = String(e.find ?? e.old ?? ''), rep = String(e.replace ?? e.with ?? e.new ?? '');
                if (!find) continue;
                const only = e.part ? (resolvePart(split, e.part, '') || {}).id : null;
                const textOf = (v) => (v && v.ok ? v.html : (v && v.draft) || '');
                const where = Object.entries(state.parts).filter(([k, v]) => textOf(v).includes(find) && (!only || k === only));
                if (!where.length) { notApplied.push({ find: find.slice(0, 100), error: 'that text is in no part sent so far (copy it exactly, including tags)' }); continue; }
                for (const [k, v] of where) {
                    const next = textOf(v).split(find).join(rep);
                    const r = TX.checkPart(split, byId.get(k), next);
                    if (!v.ok) {
                        // A part that was returned: the edit is applied to what
                        // was sent, and it is in once it matches the template.
                        if (r.ok) { state.parts[k] = { ok: true, html: r.html, attempts: v.attempts || 1, deviations: [] }; delete rejected[k]; accepted.push(k); changed = true; }
                        else { state.parts[k] = { ...v, draft: r.html || next }; rejected[k] = r.issues.slice(0, 10).map(i => i.msg); }
                        continue;
                    }
                    if (!r.ok && !v.deviations.length) { notApplied.push({ find: find.slice(0, 100), part: k, error: `the result would no longer match the template: ${r.issues.slice(0, 3).map(i => i.msg).join('; ')}` }); continue; }
                    state.parts[k] = { ...v, html: r.html || next }; accepted.push(k); changed = true;
                }
            }

            const done = (id) => state.omitted.includes(id) || (state.parts[id] && state.parts[id].ok);
            const remaining = split.parts.filter(p => !done(p.id)).map(p => p.id);
            const asked = String((ctx && ctx._docAsk) || '');
            const formats = [...new Set(['html', ...RB.parseFormats(args.format || args.formats, []), ...(RB.wantsDocument(asked) ? RB.wantedFormats(asked) : []), ...(state.formats || []), ...((ctx && ctx._templateFormats) || [])])];
            await write(fillFile(root, state.base), JSON.stringify(state));

            const head = {
                report: state.base,
                ...(accepted.length ? { accepted: [...new Set(accepted)] } : {}),
                ...(Object.keys(rejected).length ? { rejected } : {}),
                ...(Object.keys(corrected).length ? { acceptedAfterServerCorrection: corrected } : {}),
                ...(problems.length ? { problems } : {}),
                ...(notApplied.length ? { editsNotApplied: notApplied } : {}),
            };
            const doneCountAll = split.parts.length - remaining.length;
            if (assign) {
                // An agent: only its own parts, and the lead delivers.
                const open = remaining.filter(id => mine.has(id));
                if (!open.length) {
                    return { success: true, ...head, progress: `all ${mine.size} of your parts are in (${doneCountAll} of ${split.parts.length} of the report)`, note: 'Every part you were given is accepted. Reply now with one short line per part saying what you put in it — nothing else. The lead delivers the report.' };
                }
            } else if (!remaining.length && (changed || !state.delivered)) {
                const out = await deliverFill(state, split, ctx, formats);
                return { ...head, ...out };
            }
            // The team: free agents write the parts side by side from the
            // lead's findings (a report of 19 parts took one model ~5 minutes
            // of typing with a second copy idle beside it).
            const team = ctx._fillTeam || null;
            const teamBusy = !!(team && typeof team.running === 'function' && team.running());
            const teamCan = !assign && !team && typeof ctx._startFillTeam === 'function' && remaining.length >= FILL_TEAM_MIN_PARTS;
            const findings = typeof args.findings === 'string' ? args.findings.trim() : '';
            if (teamCan && findings) {
                if (findings.length < 400) {
                    return { success: false, ...head, error: 'findings is too short to write a report from. Give everything it rests on: each fact with its exact value (hashes, sizes, names, addresses, paths), what each file does, the timeline, the indicators, what was not done and why. The agents see ONLY that text.' };
                }
                state.findings = findings.slice(0, 30000);
                await write(fillFile(root, state.base), JSON.stringify(state));
                let started = null;
                try {
                    started = await ctx._startFillTeam({
                        base: state.base, title: state.title || split.title || state.base, findings: state.findings,
                        parts: split.parts.filter(p => remaining.includes(p.id)).map(p => ({ id: p.id, label: p.label, chars: p.chars })),
                    });
                } catch (e) { log(`[fill_template] team not started: ${e.message}`); }
                if (started && Array.isArray(started.agents) && started.agents.length) {
                    ctx._fillTeam = started;
                    return {
                        success: true, ...head, teamFill: true,
                        progress: `${doneCountAll} of ${split.parts.length} parts done`,
                        agents: started.agents.map(a => ({ name: a.name, parts: a.parts })),
                        note: `${started.agents.length} agent${started.agents.length === 1 ? ' is' : 's are'} writing the report's parts now, from your findings. Do NOT write parts yourself. Call await_assistant now and wait for them; then call fill_template with no arguments: it delivers the report, or shows the few parts that still need you.`,
                    };
                }
            }
            // The lead is asked for the findings before anything else: twice
            // (the first time a model asked to see the parts instead, and then
            // wrote all nineteen alone), after that the parts are its own.
            if (teamCan && !findings && !sent.length && !edits.length && (ctx._fillTeamOffered || 0) < 2 && (typeof ctx._startFillTeam.available !== 'function' || ctx._startFillTeam.available())) {
                ctx._fillTeamOffered = (ctx._fillTeamOffered || 0) + 1;
                const titles = split.parts.filter(p => remaining.includes(p.id) && p.section).map(p => p.label).filter(Boolean);
                return {
                    success: true, ...head, teamAvailable: true, waitingFor: 'findings',
                    progress: `${doneCountAll} of ${split.parts.length} parts done`,
                    ...(ctx._fillTeamOffered === 1 ? { parts: split.parts.filter(p => remaining.includes(p.id)).map(p => (p.label && p.label !== p.id ? `${p.id} (${p.label})` : p.id)) } : {}),
                    note: `${ctx._fillTeamOffered === 1 ? 'NEXT STEP' : 'NOT STARTED YET — the template\'s markup is not handed to you; your agents get it'}: call fill_template with \`findings\` (and \`title\`). Free agents then write all the parts side by side, which is much faster than writing them yourself. \`findings\` is plain text with everything the report rests on — the agents see ONLY that text, so leave nothing out: each fact with its exact value (hashes, sizes, names, addresses, paths, dates), what each file does and how, the indicators, the timeline, what was not done and why.${titles.length ? ` It has to cover these sections: ${titles.join('; ')}.` : ''}`,
                };
            }
            // Hand out the next parts to fill: asked-for ones first.
            const next = {};
            let budget = FILL_NEXT_CHARS;
            const theirs = teamBusy ? new Set(team.ids || []) : null;      // parts agents are writing right now
            const queue = [...show.map(id => resolvePart(split, id, '')).filter(p => p && (!mine || mine.has(p.id))), ...split.parts.filter(p => remaining.includes(p.id) && (!mine || mine.has(p.id)) && !(theirs && theirs.has(p.id)) && !(state.parts[p.id] && state.parts[p.id].attempts) && !(ctx._fillShown && ctx._fillShown.has(`${state.base}:${p.id}`)))];
            // A part's markup is handed out once per reply (it stays in the
            // conversation); `show` asks for it again.
            if (!ctx._fillShown) ctx._fillShown = new Set();
            for (const p of queue) {
                if (next[p.id]) continue;
                if (Object.keys(next).length && budget - p.chars < 0) break;
                next[p.id] = p.html; budget -= p.chars;
                ctx._fillShown.add(`${state.base}:${p.id}`);
            }
            const scope = (id) => (!mine || mine.has(id)) && !(theirs && theirs.has(id));
            const unseen = remaining.filter(id => scope(id) && !next[id] && !(state.parts[id] && state.parts[id].attempts) && !ctx._fillShown.has(`${state.base}:${id}`));
            const doneCount = split.parts.length - remaining.length;
            const fieldsNeeded = split.glueFields.filter(f => !/title|heading|date|yyyy|generated|today/i.test(f) && !(f in (state.fields || {})));
            const lines = [];
            if (Object.keys(rejected).length) lines.push(`NOT accepted: ${Object.keys(rejected).join(', ')} — ${Object.keys(rejected).length > 1 ? 'they differ' : 'it differs'} from the template (see "rejected"); what you sent is kept as a draft. Put right exactly those points — nothing else — the cheap way where you can: edits: [{part, find, replace}] with the exact markup to change (a class, a heading, a missing closing tag, a cell). Only when a part needs more than a few edits, send it again whole, starting from the template's own markup. The other parts in this call are in; go on with the next ones in the same call.`);
            if (Object.keys(next).length) lines.push(`${doneCount ? 'Next' : 'Start here'}: "next" holds the template's HTML for ${Object.keys(next).join(', ')}. Send ${Object.keys(next).length > 1 ? 'them' : 'it'} back in ONE fill_template call (parts) with every {{placeholder}} and every sample value replaced by what you actually found, sample rows repeated or deleted to fit the real data, numbers set where the markup carries them (data-count, --score, --w …) — and every element, class, id, heading and table column kept exactly as it is. Text taken from files or samples is HTML-escaped (&lt; &gt; &amp;).`);
            if (!doneCount && !sent.length) lines.push('A section that truly does not apply to this case goes in `omit`; otherwise keep every block and say "None observed" inside it.');
            if (fieldsNeeded.length) lines.push(`Also pass fields: {${fieldsNeeded.map(f => `"${f}": …`).join(', ')}}.`);
            const haveNotSent = remaining.filter(id => scope(id) && !next[id] && !rejected[id] && ctx._fillShown.has(`${state.base}:${id}`));
            if (theirs) lines.push(`Your agents are still writing: ${remaining.filter(id => theirs.has(id)).join(', ')}. Do not write those — call await_assistant and wait for them.`);
            if (mine) lines.push(`Your parts still open: ${remaining.filter(id => mine.has(id)).join(', ')}.`);
            if (haveNotSent.length) lines.push(`Still to send (you already have their HTML above): ${haveNotSent.join(', ')}.`);
            if (unseen.length && !Object.keys(next).length) lines.push(`Not handed out yet: ${unseen.join(', ')} — call fill_template again (or show) for their HTML.`);
            if (keptInstead) lines.push(`"new" was not applied: the report "${state.base}" is still being filled and its accepted parts are kept. Go on with the remaining parts.`);
            if (state.delivered && !changed) lines.push(`The report "${state.base}" is already delivered. Send changed parts or edits to update it, or new:true to start another report from the template.`);
            // A call that brought at least one part in is progress, not a
            // failed call: the parts it returned are listed with what to fix.
            // (A failure here would count against the turn in the loop guards
            // and in what the model is told about "failed" tools.)
            const nothingIn = (sent.length || edits.length) && !accepted.length;
            return {
                success: !nothingIn && !(problems.length && !sent.length && !edits.length),
                ...head,
                progress: `${doneCount} of ${split.parts.length} parts done`,
                remaining: mine ? remaining.filter(id => mine.has(id)) : remaining,
                ...(Object.keys(next).length ? { next } : {}),
                ...(fieldsNeeded.length && !mine ? { fieldsNeeded } : {}),
                note: lines.join(' '),
            };
        },
    };

    // What a follow-up turn should know about reports already made here.
    async function describeReports(ctx) {
        try {
            const root = await workspaceOf(ctx);
            const list = (await listReports(root)).slice(0, 3);
            const out = [];
            for (const x of list) { const s = await loadState(root, x.base); out.push({ base: x.base, title: s.title, formats: s.formats || [], sections: RB.splitSections(s.markdown || '').filter(q => q.heading).map(q => q.heading), data: !!s.data }); }
            return out;
        } catch (_) { return []; }
    }
    // Change the text of a delivered report and rebuild it (the team review).
    async function patchReport(base, ctx, fn) {
        const root = await workspaceOf(ctx);
        const state = await loadState(root, base);
        const next = fn(state);
        if (!next) return null;
        return build(next, ctx, { wantFormats: next.formats || ['html'] });
    }
    // Reports built from the attached template in this conversation.
    async function describeFills(ctx) {
        try {
            const root = await workspaceOf(ctx);
            // Only reports made from the template attached now.
            return (await listFills(root, ctx && ctx._promptTemplate ? hashOf(ctx._promptTemplate) : null)).slice(0, 4).map(s => ({ base: s.base, title: s.title || '', delivered: !!s.delivered, done: Object.values(s.parts || {}).filter(v => v && v.ok).length + (s.omitted || []).length, total: s.total || Object.keys(s.parts || {}).length + (s.omitted || []).length, hash: s.hash }));
        } catch (_) { return []; }
    }
    async function saveTemplate(ctx) {
        if (!ctx || !ctx._reportTemplate || !ctx._reportTemplate.path) return;
        const root = await workspaceOf(ctx);
        await write(path.join(root, ctx._reportTemplate.path.replace(/^\/workspace\//, '')), ctx._reportTemplate.html);
    }
    return { saveTemplate, create, update, fill, describeReports, describeFills, patchReport, workspaceOf };
}

module.exports = { createReportTools, REPORT_DIR };
