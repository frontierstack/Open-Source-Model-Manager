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
    async function write(file, data) { await fs.writeFile(file, data); await fs.chmod(file, 0o666).catch(() => {}); }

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
        const convQ = ctx?.conversationId ? `?conv=${encodeURIComponent(String(ctx.conversationId))}` : '';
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
                    description: 'Make a finished, professionally designed report or document (HTML, PDF, Word, PowerPoint) from markdown or a data object — one call, no HTML/CSS/Python. ' +
                        'It applies the design (or the user\'s own HTML template), renders, checks and delivers the files. Use it for every report, summary document, write-up, one-pager or slide deck.',
                    parameters: {
                        type: 'object',
                        properties: {
                            title: { type: 'string', description: 'Report title.' },
                            subtitle: { type: 'string', description: 'One line under the title.' },
                            markdown: { type: 'string', description: 'The whole body: ## per section, tables, lists, > [!WARNING] callouts, ```kpis and ```chart blocks.' },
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
                    description: 'Change, extend or finish a report made with create_report by sending only what changes: section markdown, edits [{find, replace}], data values or a format. ' +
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
    async function saveTemplate(ctx) {
        if (!ctx || !ctx._reportTemplate) return;
        const root = await workspaceOf(ctx);
        await write(path.join(root, ctx._reportTemplate.path.replace(/^\/workspace\//, '')), ctx._reportTemplate.html);
    }
    return { saveTemplate, create, update, describeReports, patchReport, workspaceOf };
}

module.exports = { createReportTools, REPORT_DIR };
