/**
 * Tool router — per-turn selection of a small RELEVANT subset of the native tool
 * catalog to ADVERTISE to the chat model, instead of shipping the whole
 * ~133-tool / ~18.8k-token catalog on every /api/chat/stream request.
 *
 * WHY: the full catalog is wasteful (huge prompt every turn -> slower, dilutes
 * attention) and for small-context models it is fatal — the block-diffusion
 * model must fit its WHOLE prompt in one ~4096-token compute batch, so it cannot
 * carry the catalog at all and today can't call tools.
 *
 * WHAT IT DOES NOT TOUCH (the no-regression contract): the tool REGISTRY and
 * name-based dispatch (chatTools.toolRegistry / executeToolCall / the Argus
 * engine / /v1 passthrough / load_skill) are unchanged — a tool the model names
 * still dispatches whether or not it was advertised. This module only decides
 * which tool SCHEMAS ride in the request `tools` array for a chat turn.
 *
 * SELECTION = CORE (always-on) ∪ STICKY (used earlier this conversation) ∪
 * INTENT-RULE deterministic hits ∪ SEMANTIC top-K (toolIndex), assembled under a
 * context/backend-adaptive token budget, always with find_tools appended so any
 * dropped tool is reachable in-conversation. Any error -> the caller fails OPEN
 * to the full catalog, so routing can only ADD efficiency, never subtract
 * capability.
 *
 * Semantic half lives in toolIndex.js; this file is the policy + compaction +
 * profile + sticky/recovery + the find_tools meta-tool.
 */

const toolIndex = require('./toolIndex');
const placePhoto = require('./placePhoto');

// ---- tunables (all env-overridable at turn time, no rebuild) --------------
const num = (k, d) => { const v = Number(process.env[k]); return Number.isFinite(v) ? v : d; };
const MODE = () => (process.env.TOOL_ROUTER_MODE || 'auto').toLowerCase();  // auto | on | off
// The chat-stream estimator over-counts tool schemas ~2.7x (field names -> 1 token);
// convert to a realistic token count before the skip/budget decisions.
const REAL_DIVISOR = () => num('TOOL_ROUTER_REAL_DIVISOR', 2.7);
const SKIP_ABS_TOK = () => num('TOOL_ROUTER_SKIP_ABS_TOK', 1200); // tiny catalogs never route
const SKIP_FRAC = () => num('TOOL_ROUTER_SKIP_FRAC', 0.04);       // route unless catalog < 4% of ctx
const BUDGET_FRAC = () => num('TOOL_ROUTER_BUDGET_FRAC', 0.06);
const BUDGET_MIN = () => num('TOOL_ROUTER_BUDGET_MIN', 1500);
const BUDGET_MAX = () => num('TOOL_ROUTER_BUDGET_MAX', 4500);
const KMAX = () => num('TOOL_ROUTER_KMAX', 48);
const SEM_STRONG = () => num('ROUTER_SEM_STRONG', 0.45);
const SEM_KEEP = () => num('ROUTER_SEM_KEEP', 0.28);   // calibrated on measured potion cosines; do NOT raise to 0.35
const SEM_FLOOR_N = () => num('ROUTER_SEM_FLOOR_N', 6);
// The best few get in below SEM_KEEP, but not whatever their score: "TCP vs UDP"
// used to come with convert_image, hex_convert and ping_host.
const SEM_FLOOR_MIN = () => num('ROUTER_SEM_FLOOR_MIN', 0.2);
const DIFFUSION_K = () => num('TOOL_ROUTER_DIFFUSION_K', 7);
const DIFFUSION_MAX_TOK = () => num('TOOL_ROUTER_DIFFUSION_MAX_TOK', 1100);

// Cheap token estimate — MUST match the chat-stream estimator (4 chars/token) so
// the router's budget math and the request's toolCatalogTokens agree.
function estTokens(s) { return Math.ceil(String(s || '').length / 4); }

// ---- CORE: always advertised when routing is active AND the tool is present.
// Cheap, high-utility, or load-bearing for a deterministic server pre-step.
const CORE = [
    'web',                    // the one consolidated retrieval tool — highest per-turn utility
    'base64_decode',          // UNCONDITIONAL: the pre-flight relies on it staying callable for a slipped blob
    'record_learning',        // only present when memory enabled (build() null-gates it)
    'make_downloadable',      // systemPrompt mandates it for file delivery
    // The sandbox INTERPRETERS. Core for the same reason make_downloadable is:
    // they are load-bearing for a whole class of asks and cannot be reached by
    // semantics. run_python's description is necessarily generic ("execute
    // code"), so its embedding is far from every concrete request that NEEDS it
    // ("review this pcap", "parse this log", "compute the totals") — the router
    // ranked it nowhere and the model, able to WRITE a file but not RUN one,
    // spiralled: 116 tool calls over two turns building an infinite regress of
    // runner scripts (runner.py -> go.py -> ... -> please_run.py), each
    // subprocess.run()-ing the previous, plus create_xlsx(rowsFile=*.py) and
    // read_pdf(*.py) as improvised execution primitives. A platform whose
    // sandbox is its core value must always advertise its interpreter.
    // Measured cost: ~130 tok, 2.7% of the 4500-tok max catalog budget.
    'run_python',
    'run_node',
    // The way out when no tool fits, and it has to be in reach at that moment:
    // added mid-turn it would make the backend re-read the whole prompt.
    'create_tool',
    // Parallel worker agents. Load-bearing the same way the interpreters are:
    // the model must be able to fan a multi-part request out on its own, and
    // "research X and Y" embeds nowhere near a tool called delegate.
    'delegate',
    // The stronger model's help line — only present when a checker is
    // configured (build() null-gates it), so it costs nothing otherwise.
    'consult_expert',
    // The lead hand-off pair — only present on a turn where the stronger model
    // took the lead (build() null-gates both on ctx.assistantModel). They are
    // core for the same reason delegate is: the whole point is that the lead
    // dispatches legwork EARLY and keeps writing, which it cannot do if the
    // router hid the tool behind the embedding of "find me the canvas docs".
    'ask_assistant',
    'share_finding',
    'message_teammate',
    'team_board',
    'await_assistant',
];
// Diffusion runs on a tiny budget — a leaner core (drop record_learning/make_downloadable).
const CORE_DIFFUSION = ['web', 'base64_decode', 'run_python', 'read_file', 'load_skill'];

// ---- INTENT RULES: deterministic capability -> tool names, GUARANTEED recall
// for known-critical intents regardless of embeddings. GENERIC capability
// triggers only (no topics/domains). A rule fires if its regex hits the query.
const INTENT_RULES = [
    // Recurring / watched / background work -> Argus, the background agent.
    // Without this the model never sees send_to_argus and falls back to "write a
    // cron job yourself". Kept ahead of the web rule: "every morning fetch the
    // latest news" matches both, and the schedule is what was asked for.
    [/\b(argus|automat\w*|background (job|task|agent)|in the background|schedule[ds]?|scheduling|recurring|cron|workflow|every (morning|day|night|hour|week|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d+\s*(min|hour|day))|each (morning|day|week)|daily|hourly|weekly|notify me when|alert me when|let me know when|monitor (this|the|a) (page|site|url)|keep an eye on)\b/i, ['send_to_argus']],
    [/\b(send|hand|pass|give|forward|delegate|assign)\b[^.\n]{0,30}\bto (the |my )?agent\b/i, ['send_to_argus']],
    // Multi-part / parallel work -> worker agents (delegate is core, but naming
    // it here pins it through the per-conversation selection cache too).
    [/\b(in parallel|simultaneously|concurrently|at the same time|side by side|(two|three|four|multiple|several|parallel|separate|different|\d+) (agents?|workers?|researchers?|assistants?|sub-?agents?|sub-?tasks?)|\bdelegate\b|\b(compare|comparison|contrast|versus|vs\.?)\b|\b(each|all|every one) of (these|those|the following|them)\b|\bboth\b[^.\n]{0,40}\b(sites?|urls?|pages?|files?|repos?|companies|products?|options?|topics?|papers?|articles?)\b)/i, ['delegate']],
    [/\b(search|google|look ?up|latest|current|news|headline|today'?s|recent)\b|https?:\/\/|www\./i, ['web']],
    // Decoding / de-obfuscating content is COMPUTED: the routine has to run on
    // the real bytes. Without an interpreter on offer the model read the
    // obfuscated text and wrote a "decoded" result from imagination.
    [/\b(de-?obfuscat\w*|deob\b|decrypt\w*|decod(?:e|ed|ing)\b|un-?pack\w*|unxor|xor[- ]?decod\w*|decipher\w*)/i, ['run_python', 'read_file', 'grep_code', 'make_downloadable']],
    // Git history of a repository ("run git log", "recent commits", "who
    // changed this file"): the git_* skills return it structured in one call.
    // Without the rule they were often not advertised, and the model ran git
    // through run_python's subprocess instead (2026-11-07).
    [/\bgit (?:log|show|blame|diff|history|shortlog)\b|\bcommit (?:history|log|messages?|diffs?)\b|\b(?:recent|last|latest|newest|first|previous) (?:\d+ |few |several )?commits?\b|\bwho (?:changed|wrote|modified|committed|authored)\b|\b(?:blame|changelog of)\b[^.\n]{0,40}\b(?:file|line|repo|repository)\b|\bcommits? (?:to|in|on|of|touching) (?:the |this |that )?(?:repo|repository|branch|file)\b/i, ['git_log', 'git_show_commit', 'git_file_history', 'git_blame', 'git_clone_shallow']],
    [/\bdns\b|\b(a|mx|txt|ns|cname)\s+record|nslookup|resolve .*(domain|host)/i, ['dns_lookup']],
    [/\bvirus\s*total\b|malware|reputation|\b[a-f0-9]{32,64}\b/i, ['virustotal_lookup']],
    [/\bbase ?64\b|decode this/i, ['base64_decode']],
    [/\b(graph|chart|plot|visuali[sz]e|bar chart|line chart|pie chart|scatter)\b/i, ['render_chart']],
    // Counting / charting the ENTRIES of a page (posts per month, breaches over
    // time, releases per year) -> count_entries: models reading the text and
    // counting by eye got every month wrong (81 vs 136 posts on one leak site).
    [/\b(graph|chart|plot|count|counts|counting|tally|how many|number of|trend|trending|per (?:month|week|day|year|quarter)|by (?:month|week|year|quarter)|monthly|weekly|over time)\b[^.\n]{0,80}\b(posts?|breach\w*|victims?|entries|releases?|incidents?|attacks?|articles?|leaks?|events?|activity|commits?|issues?|cves?|vulnerabilit\w+|listings?|jobs?|reviews?|uploads?|announcements?|outages?|filings?|cases?)\b|\b(posts?|breach\w*|victims?|entries|releases?|incidents?|attacks?|articles?|leaks?|events?|commits?|issues?|cves?|listings?|jobs?|reviews?|uploads?|outages?|filings?|cases?)\b[^.\n]{0,40}\b(per|by|each|every) (?:month|week|day|year|quarter)\b/i, ['count_entries', 'render_chart']],
    // A NEW picture (or an edit of one) -> the image model, when one is loaded
    // (generate_image is only built then). Ahead of find_image, which is for
    // existing pictures from the web.
    [/\b(generate|draw|paint|sketch|illustrate|render|design|create|make|produce|imagine|whip up)\b[^.\n]{0,60}\b(image|picture|pic|photo|illustration|drawing|painting|artwork|art|logo|icon|wallpaper|poster|portrait|avatar|sticker|meme|banner|cover art|concept art)s?\b|\b(draw|paint|sketch|illustrate)\b (me |us )?(a|an|the|some|my)\b|\b(text[- ]to[- ]image|image generation|img2img)\b|\b(edit|change|modify|restyle|retouch|recolou?r) (this|the|that|my) (image|picture|photo|pic)\b/i, ['generate_image']],
    // The same wish without a drawing verb: "I need a logo for my bakery".
    [/\b(?:need|want|would like|looking for|come up with|give me)\b[^.\n]{0,40}\b(?:logo|icon|illustration|drawing|painting|artwork|wallpaper|poster|avatar|sticker|banner|cover art|concept art|mascot)s?\b/i, ['generate_image']],
    [/\b(picture|image|photo|drawing|logo|icon) of\b|show me (a|an) (picture|image|photo)/i, ['find_image']],
    // Image EXTRACTION from a page ("extract/grab the main image from <url>")
    // and screenshot asks — without these the model flails with generic
    // web/parse_html loops and never reaches find_image's browser extraction
    // (observed: 15 tool calls, no image, on a "extract the main image" ask).
    [/\b(extract|grab|pull|capture|fetch|scrape|display|show|save|get|download|collect|gather|list|give me|find)\b[^.\n]{0,60}\b(main |hero |lead |og:?|cover )?(image|picture|photo|img|thumbnail)s?\b|\b(image|picture|photo)s?\b[^.\n]{0,40}\bfrom (this|that|the|a) (page|site|url|link|article|listing)/i, ['find_image']],
    // A multi-step goal on a live site (forms, filters, carts, multi-page
    // flows) or an explicit ask for a browser agent → the browser-use agent.
    [/\b(browser[- ]?(agent|use)|ai browser|drive (a|the) browser|use (a|the) (real )?browser to|automate (the|this|that|a) (browser|website|site|web ?page))\b|\b(fill (in|out)|complete|submit) (the |this |that |a |an )?(web ?|online |search |contact |signup |sign-up |registration |application )?form\b|\b(go|navigate|head) to (https?:\/\/\S+|www\.\S+|[\w-]+\.(com|org|net|io|gov|edu|co|dev|app)\S*) (and|then)\b[^.\n]{0,80}\b(click|select|choose|search|filter|sort|fill|type|enter|submit|add|book|check out|sign up|log ?in|page through|open)\b|\b(add (it|this|that|them|\w+) to (the |my )?cart|check ?out on|book (a|an|the) .{0,40}\bon\b)/i, ['browser_agent']],
    // A picture of a real address, house or building -> the map's street-level
    // photo. Without it the model ran image searches (look-alikes from
    // elsewhere) and said no photo could be shown.
    [{ test: (t) => placePhoto.ROUTE_RE.test(t) || placePhoto.wantsPlacePhoto(t) }, ['place_photo', 'take_screenshot']],
    [/\bscreen ?(shot|grab|cap(ture)?)s?\b|\bsnapshot of\b|\bcapture (the|this|that|a) (page|site|website|screen)\b|\bwhat (does|do) .{1,60} look like\b/i, ['take_screenshot']],
    // Testing/previewing a page the MODEL wrote ("test it in playwright", "the
    // animator isn't displaying", "console error …", "blank canvas"). Without
    // this the model tries to build a browser INSIDE the sandbox (17 run_node
    // calls, ENOSPC ×5, no answer). Anchored to a page/html/canvas/app word so
    // "the search isn't working" does not drag it in.
    [/^(?=[\s\S]*\b(html|page|canvas|animat\w*|browser|react|webpage|web ?app|playwright|puppeteer|chrome|chromium|headless|console)\b)[\s\S]*(\b(test|check|verify|preview|render|open|load|run|debug|try)\b[^.\n]{0,50}\b(in (a |the |my |an? )?(browser|playwright|puppeteer|chrome|chromium|headless)|html (file|page)|\.html\b|web ?page)|\b(isn'?t|not|doesn'?t|won'?t|nothing|no longer|still not|fails? to) (displaying|rendering|showing|loading|working|shows?|renders?|displays?|appears?|loads?|works?)\b|\b(blank|black|empty|white) (page|screen|canvas)\b|\b(page|screen|canvas|animation|animator|app) (is|looks|stays|remains|appears|renders|comes up) (blank|black|empty|white|frozen|dead)\b|\bconsole (error|log|warning)s?\b|\buncaught\b|\breferenceerror\b|\btypeerror\b)/i, ['preview_html']],
    // Saving working code as a reusable tool ("save that as a tool", "add it
    // to the tools library", "make this a skill so you can reuse it").
    [/\b(save|keep|store|add|turn|make|register|create)\b[^.\n]{0,40}\b(as |into |to |in )?(a |an |the |my |your )?(new )?(reusable )?(tool|skill)s?\b(?! ?(call|calls|use|output|result))|\b(tools?|skills?) (library|catalog)\b/i, ['create_tool']],
    // A written procedure asked for by name (load_skill lists them).
    [/\b(use|load|follow|apply|run)\b[^.\n]{0,50}\b(skill|procedure|playbook)\b/i, ['load_skill']],
    // Improving a tool the model made earlier ("your calendar tool misses
    // all-day events, fix it").
    [/\b(fix|improve|update|change|extend|modify|edit|adjust|correct|repair|upgrade|rewrite)\b[^.\n]{0,60}\b(tools?|skills?)\b|\b(your|my|the|that|this) [\w-]+ (tool|skill)\b[^.\n]{0,60}\b(fails?|wrong|broken|misses|missing|should|needs?|doesn'?t|does not|can'?t)\b/i, ['update_tool', 'create_tool']],
    // Downloading a video ("give me a downloadable link for <youtube url>",
    // "download this video", "save it as mp4"). Without this the router never
    // offered download_video and the model hand-rolled yt-dlp in run_python /
    // run_node, which lacks the JS challenge solver YouTube now requires.
    [/^(?=[\s\S]*\b(download\w*|save|grab|rip|get me|mp4|offline)\b)[\s\S]*(\b(youtube\.com|youtu\.be|vimeo\.com|dailymotion\.com|twitch\.tv|tiktok\.com|instagram\.com\/(reel|p)\/|x\.com\/[^\s/]+\/status|twitter\.com\/[^\s/]+\/status|reddit\.com\/r\/[^\s]+\/comments)|\b(video|clip|episode|livestream|stream|reel)s?\b)/i, ['download_video', 'make_downloadable']],
    [/\b(video|clip|movie|footage|trailer)\b|play (me )?a|watch a/i, ['find_video']],
    [/\.(xlsx|xls|csv)\b|spreadsheet|excel/i, ['read_xlsx', 'create_xlsx']],
    [/\btranscri|\.(mp3|wav|m4a|flac|ogg)\b|audio (file|clip)/i, ['transcribe_audio']],
    [/\.(zip|zipx|tar|gz|tgz|7z|rar|bz2|xz|zst|tzst|lz4|lzma|cab|msu|msi|deb|rpm|cpio|iso|dmg|wim|arj|lzh|xar)\b|archiveId=|\[Archive uploaded|\b(decompress|unpack|unarchive|extract)\b[\s\S]{0,60}\b(archive|cab(inet)?|installer|package|compressed)\b/i, ['extract_archive']],
    [/\b(grep|find in|search) (the )?code|where is .* (defined|function)|outline (the|this) file|read the file\b/i, ['grep_code', 'read_file', 'outline_file']],
    [/\b(xor|hex ?dump|hex ?convert|extract strings|carve|entropy|magic bytes)\b/i, ['xor_bytes', 'hex_dump', 'extract_strings']],
    // Reverse engineering / binary analysis. An uploaded executable, library
    // or shellcode is opaque to read_file/grep_code; these route to the
    // static-analysis toolchain (LIEF/radare2/objdump/capstone/gdb) so the
    // model reaches for the right instrument instead of hand-rolling parsers.
    [/\b(disassemb\w*|decompil\w*|reverse[- ]?engineer\w*|\brev\b|pseudo[- ]?code|assembly|shellcode|opcodes?|byte ?code|packed|unpack|upx|obfuscat\w*|control[- ]flow|call ?graph|\bELF\b|\bPE\b(?:32|\+)?|mach-?o|\.(?:exe|dll|so|dylib|elf|bin|o|ko|sys|efi)\b|entry ?point|import table|\bIAT\b|\bGOT\b|\bPLT\b|debugger|gdb|breakpoint|\bmalware\b|firmware|\bCTF\b|crackme|binary (?:analysis|triage)|\.(?:apk|jar|dex|class|pyc|pyd|scr|ocx)\b|pyinstaller|nuitka|autoit|\.net (?:assembly|binary|executable|malware)|android (?:app|package|malware)|ransomware|trojan|botnet|backdoor|info ?stealer|dropper|rootkit|keylogger|\bRAT\b|\bC2\b|unpacker|crypter|strings? (?:of|in|from) (?:the|this|that) (?:binary|file|sample|executable))\b/i,
        ['binary_info', 'decompile', 'unpack_binary', 'deobfuscate_script', 'capabilities', 'emulate', 'extract_strings', 'disassemble', 'hex_dump', 'gdb_batch']],
    // Scripts and documents that carry code: the de-obfuscator and the triage
    // call, not a hand-written decoder in run_python.
    [/\b(de-?obfuscat\w*|obfuscated|encoded (?:command|script|payload)|-enc(?:odedcommand)?\b|frombase64string|string (?:table|decoder)|electron|\.asar\b|\.(?:ps1|vbs|vbe|jse|wsf|hta|lnk|docm|xlsm|bat|cmd)\b|macros?\b|malicious (?:script|document|shortcut|pdf|package|installer)|suspicious (?:file|script|document|attachment|installer|link|exe)|phishing (?:attachment|document)|loader|stager|payload)\b/i,
        ['binary_info', 'deobfuscate_script', 'extract_archive', 'decompile', 'run_python', 'grep_code', 'read_file']],
    [/\b(emulat\w*|capa\b|capabilit(?:y|ies) of|what (?:can|does) (?:it|this (?:file|exe|binary|program|sample)) do|att&ck|mitre|yara|floss|stack strings?|unpack(?:ed|s)? (?:itself|in memory)|self-decrypt\w*|crypter|protector|themida|vmprotect|confuser\w*|de4dot|\.net reactor|pyarmor|allatori|zelix|string (?:encryption|decryption))\b/i,
        ['binary_info', 'capabilities', 'emulate', 'unpack_binary', 'decompile', 'extract_strings']],
    // Building from source. Without it the model ran gcc from run_python, or
    // decided there was no compiler. "Compile a list / report" is not this.
    [/\b(gcc|g\+\+|clang|mingw|nasm|makefile|cmake|cargo|rustc|javac|cross[- ]?compil\w*)\b|\b(?:re)?compil(?:e|es|ed|ing)\b(?!\s+(?:(?:me|us|a|an|the|all|your|these|those|this|that|my|of|into|in|together|complete|full|short|detailed|new)\s+)*(?:list|report|summary|table|overview|comparison|data|results?|findings|information|info|notes|sources|document|spreadsheet|statistics|stats|ranking|playlist|collection|guide|timeline)\b)|\b(?:re)?build\b[^.\n]{0,40}(?:\bfrom (?:the )?sources?\b|\b(?:binary|executable|exe|dll|shared library|debian package)\b)|\b(?:in|into|to) (?:an? )?(?:\.?exe|executable|native binary)\b/i,
        ['compile_code', 'create_file', 'replace_lines', 'make_downloadable']],
    // Making a page, an app or a game. The tool that brings the libraries and the
    // one that shows how to import them ride with the file tools and the browser
    // check; without them the model wrote CDN tags and its own copies of libraries.
    [/\b(?:build|make|create|write|design|code|develop|generate|craft|prototype|mock ?up|redesign|give me|want|need)\b[^.\n]{0,90}\b(?:web ?(?:site|page|app)s?|landing ?pages?|home ?pages?|(?:html|single|one|sign-?up|login|pricing|product|contact|about)[- ]pages?|front-?ends?|user interfaces?|ui|apps?|(?:mini |browser |arcade |video |puzzle |platform |3d )?games?|dashboards?|portfolios?|visuali[sz]ers?|visuali[sz]ations?|simulat(?:ion|or)s?|animations?|animated|interactive|3-?d (?:scene|model|globe|world|viewer|animation)s?|calculators?|configurators?|kanban|to-?do (?:list|app)|carousels?|sliders?|hero sections?|components?|widgets?|synth(?:esi[sz]er)?s?|drum machines?|editors?|playgrounds?|clones?|shaders?|particles?|parallax|storefronts?|web ?shops?)\b|\b(?:three\.?js|threejs|react(?:\.?js)?|vue(?:\.?js)?|svelte|tailwind(?:css)?|gsap|framer[- ]motion|d3(?:\.?js)?|p5(?:\.?js)?|phaser|pixi(?:\.?js)?|babylon(?:\.?js)?|webgl|react[- ]three|r3f|shadcn|bootstrap|alpine\.?js|tone\.?js|matter\.?js|chart\.?js|leaflet|canvas (?:game|animation)|glsl)\b/i,
        ['build_web_app', 'run_app', 'code_libraries', 'create_file', 'append_to_file', 'search_replace_file', 'preview_html']],
    // What needs a server: a backend, a database, accounts, or a framework that is one.
    [/\b(?:next\.?js|nuxt|express(?:\.?js)?|fastify|nest\.?js|flask|fastapi|django|streamlit|gradio|nicegui|full[- ]?stack|back-?end|rest api|web ?server|sqlite|prisma)\b|\b(?:app|site|website|page|tool)\b[^.\n]{0,80}\b(?:database|log ?ins?|sign ?ups?|user accounts?|server)\b|\b(?:build|make|create|write|develop|code|want|need)\b[^.\n]{0,90}\bwith (?:(?:a|an|its|own|user|real|simple|and) )*(?:log ?ins?|sign[- ]?(?:in|up)s?|accounts?|database|backend)\b|\b(?:run|start|launch|open|restart|stop)\b[^.\n]{0,40}\b(?:the|my|this|that) (?:web ?)?(?:app|server|site)\b/i,
        ['run_app', 'create_file', 'append_to_file', 'search_replace_file', 'preview_html', 'code_libraries']],
    // Python for the same: web frameworks, charts, terminal apps.
    [/\b(?:flask|fastapi|django|streamlit|gradio|nicegui|plotly|bokeh|altair|seaborn|textual|jinja2?)\b|\bpython\b[^.\n]{0,40}\b(?:web ?app|gui|dashboard|api|terminal app|tui)\b/i, ['code_libraries', 'run_python', 'create_file', 'make_downloadable']],
    // Windows Installer triage: one call reads every table, decodes custom
    // actions and carves their payloads — the alternative was the model
    // guessing pymsi's API across a dozen run_python scripts.
    [/\.msi\b|\bmsi (?:file|package|installer)\b|\bwindows installer\b|\bcustom actions?\b|\b(?:decompil\w*|unpack\w*|inspect\w*|analy[sz]\w*) (?:the |this |that )?(?:msi|installer)\b/i, ['inspect_msi', 'extract_strings']],
    // Network-capture / traffic forensics. A capture is opaque to every reading
    // tool on the platform (read_file returns binary, grep_code finds nothing),
    // so the ONLY way to answer is to parse it in the sandbox — dpkt is baked
    // into the image for exactly this. run_python is core now, but naming it
    // here also pins it through the per-conversation selection cache and adds
    // the byte/string tools a capture review actually needs.
    [/\b(pcap|pcapng|packet capture|network capture|capture file|tcpdump|wireshark|netflow|\.cap\b|pcap file)\b/i,
        ['run_python', 'read_file', 'extract_strings', 'hex_dump', 'get_file_metadata']],
    // Explicit "run/execute/compute" asks. The interpreters' descriptions are
    // necessarily generic, so even a DIRECT request to run code can miss the
    // semantic cut. Deterministic recall costs nothing when they are already core.
    [/\b(run|execute|interpret) (this|that|the|my|it|some)?\s*(python|node|js|javascript|code|script|program|snippet)\b|\bwrite (and run|a script|some code|a program)\b|\b(compute|calculate|crunch|tally) (the|these|those|all)\b/i,
        ['run_python', 'run_node']],
    [/\b(stock|ticker|share price|time ?series|ohlc|market data)\b|\$[A-Z]{1,5}\b/i, ['fetch_timeseries']],
    [/\b(remember|note that|keep in mind|i prefer|from now on)\b/i, ['record_learning']],
    // A download that lives behind a site's download button (drivers, BIOS,
    // firmware, installers, release files): download_file needs a direct URL,
    // and on support/vendor pages the link is built by JavaScript, so the
    // browser agent (which clicks the button and hands over the file) must be
    // offered too — without it the model went hunting archived snapshots.
    [/\b(download|get|grab|fetch|save)\b[^.\n]{0,60}\b(bios|uefi|firmware|drivers?|installer|setup( file)?|update (file|package|utility)|utility|software|release (file|asset)|iso|\.zip|\.exe|\.msi|\.dmg|\.iso|from (the )?(support|download|vendor|manufacturer) (page|site))\b/i, ['browser_agent', 'download_file']],
    [/\b(download|save (this|it) as|export (to|as)) (a )?(pdf|csv|file|xlsx)\b/i, ['make_downloadable', 'create_file', 'download_file']],
    // Download of a remote FILE / package / tarball / archive / repo (not just
    // doc formats) — download_file preserves original bytes; extract_archive
    // unpacks it. Without this the model reaches for http_request/web on a .tgz,
    // gets a binary descriptor telling it to "use download_file", and — if the
    // router didn't advertise download_file — reasons "I don't have download_file"
    // and dead-ends (observed on an npm-package malware review).
    [/\b(download|fetch|grab|pull|retrieve|save|get)\b[\s\S]{0,40}?\b(tarball|\.tgz|\.tar\b|\.zip|\.gz|package|archive|repo|repositor|binary|dependenc|module|source|npm|pypi|gem|crate)\b|registry\.npmjs\.org|files\.pythonhosted\.org|codeload\.github|\.tgz(\b|$)/i, ['download_file', 'extract_archive']],
    // VS Code extensions: download_vsix resolves the id/link to the package
    // (Marketplace, Open VSX, any version or platform). Without it the model
    // hand-builds gallery API URLs or scrapes the extension page.
    [/\.vsix\b|\bvsix\b|\b(?:vs ?code|visual studio code|vscodium|cursor|open ?vsx)\b[\s\S]{0,30}?\bextensions?\b|\bextensions?\b[\s\S]{0,30}?\b(?:for|from|in) (?:vs ?code|visual studio code|vscodium|open ?vsx)\b|marketplace\.visualstudio\.com|open-vsx\.org|vscode:extension\//i,
        ['download_vsix', 'extract_archive', 'scan_source_files', 'grep_code']],
    // Package / repo static-analysis & malware-review workflow: get the files,
    // unpack, grep across them, read, decode base64. Forces the whole path so a
    // "review this npm package for malware" turn never strands on a missing tool.
    [/\bmalware|malicious|suspicious|payload|\bc2\b|postinstall|obfuscat|exfiltrat|backdoor|\b(analy[sz]e|review|inspect|audit|examine|scan)\b[\s\S]{0,40}?\b(npm|package|repo|repositor|tarball|library|module|dependenc|source ?code|codebase|files?)\b/i, ['download_file', 'extract_archive', 'grep_code', 'scan_source_files', 'read_file', 'base64_decode']],
    // Document CREATION — "give me this as a pdf report", "make a docx", "turn this
    // into a pdf". The creator tools MUST ride along whenever a document format is
    // named with a creation-ish verb: make_downloadable is core-always but can only
    // PUBLISH an existing file, and a catalog with the publisher but no creator
    // strands the model (observed: 4 failed make_downloadable calls on a nonexistent
    // .html, 20 web loops, then "I don't have a create_file tool" — no PDF delivered).
    [/\b(make|create|generate|write|produce|prepare|give|format|turn|convert|export|save|download|render|compile)\b[\s\S]{0,80}?\b(pdf|docx|word document)\b|\bpdf\b[\s\S]{0,40}?\b(report|version|file|document|copy)\b/i, ['create_report', 'html_to_pdf', 'create_file']],
    // Reports, write-ups, decks in any format -> the one tool that turns
    // content into a finished document (and edits one already made).
    [/\b(?:html|pdf|word|docx|pptx?|power ?point|summary|analysis|status|incident|research|executive)?\s*(?:reports?|write-?ups?|one-?pagers?|white ?papers?|slide ?decks?|slides|presentations?|memos?|proposals?|fact ?sheets?)\b/i, ['create_report', 'update_report']],
    // READING an existing PDF (extract/parse/summarize its text), distinct from
    // the CREATION rule above. Without this the model hand-rolls pypdf/pdfplumber
    // in run_python because read_pdf has no deterministic recall.
    [/\b(read|extract|parse|pull|scrape|ocr|summari[sz]e|analy[sz]e|search)\b[\s\S]{0,40}?\bpdf\b|\.pdf\b[\s\S]{0,30}?\b(text|contents?|tables?|says?|contains?)\b|\bpdf\b[\s\S]{0,20}?\b(text|contents?|tables?)\b/i, ['read_pdf', 'pdf_page_count', 'pdf_to_images']],
    // OCR — text out of an image/screenshot/scan. Otherwise the model runs
    // pytesseract in run_python (the skill exists and auto-upscales for accuracy).
    [/\bocr\b|\b(read|extract|get|pull|transcribe|recogni[sz]e)\b[\s\S]{0,30}?\btext\b[\s\S]{0,25}?\b(image|picture|photo|screenshot|scan|\.png|\.jpe?g|\.gif|\.bmp|\.tiff?)\b|\btext\b[\s\S]{0,12}?\b(in|from|on)\b[\s\S]{0,12}?\b(image|screenshot|photo|scan)\b/i, ['ocr_image']],
    // SQLite / a .db file — read-only SELECTs. Otherwise the model opens it with
    // sqlite3 in run_python.
    [/\b(\.sqlite3?|\.db)\b|\bsqlite\b|\b(query|select from|read|dump|inspect|list)\b[\s\S]{0,25}?\b(database|\.db\b|sqlite|table)\b|\bSELECT\b[\s\S]{0,30}?\bFROM\b/i, ['query_sqlite']],
    // Everyday file work named in a few words, which the embedding ranks too low
    // ("Rename draft.txt to final.txt" scored under 0.2 for move_file).
    [/\b(rename|move)\b[^\n]{0,80}?(?:[\w-]\.[a-z][a-z0-9]{0,5}\b|\b(files?|folder|director(y|ies))\b)/i, ['move_file']],
    [/\b(change|replace|swap|set|update|edit|fix|correct|remove|delete|bump|add)\b[^\n]{0,100}?\b(in|inside|from|of|to)\s+(the (file )?)?[`"']?[\w./-]*[\w-]\.[a-z][a-z0-9]{0,5}\b/i, ['search_replace_file', 'replace_lines', 'read_file']],
    [/\b(diff\w*|compare|changed|changes)\b[^\n]{0,60}?[\w-]\.[a-z][a-z0-9]{0,5}\b[^\n]{0,30}?\b(and|vs\.?|with|to|against)\b[^\n]{0,30}?[\w-]\.[a-z][a-z0-9]{0,5}\b/i, ['diff_files']],
    [/\bcommit\s+[0-9a-f]{6,40}\b/i, ['git_show_commit', 'git_log']],
    // Clone a git repo to inspect it — git_clone_shallow lands it under
    // /workspace/gh-clones for the other file tools; otherwise the model shells
    // out to `git clone` in run_python (or reaches for download_file).
    [/\bgit clone\b|\bclone\b[\s\S]{0,30}?\b(repo|repositor|github|gitlab|bitbucket)\b|\bgithub\.com\/[\w.-]+\/[\w.-]+/i, ['git_clone_shallow', 'scan_source_files', 'grep_code']],
];

// ---- find_tools discovery meta-tool (the universal reachability backstop).
// Registered hidden (build()->null) so routing-OFF stays byte-identical and the
// registry still dispatches it by name; selectForTurn injects its def directly
// when a profile is active. Its execute searches the FULL catalog and pushes the
// matches into ctx._forcedToolNames so the grow-only loop advertises them next round.
// NOTE the first sentence carries the TRIGGER, not the mechanics. Under an
// active profile compactSchema shows the model only the first sentence (<=150
// chars), so the old text's actionable line ("use this before saying a
// capability is unavailable") — which lived in sentence three — was never
// visible to a routed model. That is why a model missing an interpreter wrote
// 44 wrapper scripts instead of asking for one. Mechanics move to sentence two.
const FIND_TOOLS_DESC = 'Search all tools by what you need to do, when none of the tools listed here fits. ' +
    'Use it before a workaround, a wrapper script or saying something is impossible.\n\n' +
    'Returns the matching tools with a one-line description; they can be called on your next step.';
const FIND_TOOLS_PARAMS = {
    type: 'object',
    properties: { need: { type: 'string', description: 'what you want to do, e.g. "convert an image to grayscale"' } },
    required: ['need'],
};
const MAKERS = new Set(['create_tool', 'update_tool']);
const FIND_KEEP = 0.25;   // below: not worth showing
async function findToolsExecute(args, ctx) {
    const need = String(args?.need || '').trim();
    const full = (ctx && ctx.fullToolCatalog) || [];
    if (!need || !full.length) return { tools: [], note: 'no query or no catalog' };
    let ranked;
    const sem = await toolIndex.search(full, need, 12).catch(() => null);
    if (sem && sem.size) ranked = [...sem.entries()];
    else ranked = [...toolIndex.keywordScore(full, need).entries()];
    ranked.sort((a, b) => b[1] - a[1]);
    const byName = new Map(full.map(d => [d.function.name, d]));
    const aboutTools = /\b(tool|skill)s?\b/i.test(need);
    ranked = ranked.filter(([n]) => byName.has(n) && n !== 'find_tools' && (aboutTools || !MAKERS.has(n)));
    if (aboutTools) for (const n of MAKERS) if (byName.has(n)) ranked = [[n, 1], ...ranked.filter(([x]) => x !== n)];
    // Each hit is added to the prompt, so a long tail of weak ones costs a
    // re-read of the conversation and buries the right one.
    const best = ranked.length ? ranked[0][1] : 0;
    const names = ranked.filter(([, s], i) => i < 2 || s >= Math.max(sem ? FIND_KEEP : 0, best * 0.55)).slice(0, 6).map(([n]) => n);
    const canMake = byName.has('create_tool');
    if (ctx && ctx._forcedToolNames) { names.forEach(n => ctx._forcedToolNames.add(n)); if (canMake) ctx._forcedToolNames.add('create_tool'); }
    return {
        tools: names.map(n => ({ name: n, description: toolIndex.leadText(byName.get(n)?.function?.description) })),
        // The score cannot tell "the right tool" from "the nearest wrong one"
        // (a short ask scores 0.40 on both), so the model is told to judge.
        note: (names.length ? 'You can call these on your next step. Use one only if its description really covers the job. If none does' : 'No tool matches') +
            (canMake ? ', write it yourself: run_python for a one-time job, create_tool when the same need will come up again (a file format, a website, an API, a conversion). The test run of create_tool on your real input gives you the result.' : ', do it with a script in run_python.'),
    };
}
// OpenAI schema — what selectForTurn ADVERTISES (compactSchema reads {type,function}).
const findToolsDef = {
    type: 'function',
    function: { name: 'find_tools', description: FIND_TOOLS_DESC, parameters: FIND_TOOLS_PARAMS },
};
// Registry def (flat shape chatTools.registerTool expects). build()->null keeps
// it HIDDEN from the normal catalog (routing-OFF stays byte-identical) while
// executeToolCall still dispatches it by name.
const findToolsTool = {
    name: 'find_tools',
    description: FIND_TOOLS_DESC,
    parameters: FIND_TOOLS_PARAMS,
    build: () => null,
    execute: findToolsExecute,
};

// ---------------------------------------------------------------------------
// Schema compaction — SHALLOW COPY, never mutates the registry def.
// ---------------------------------------------------------------------------
const PARAM_HINT_CAP = 140;

/** level: 'off' (verbatim) | 'light' | 'aggressive'. Returns a new def object. */
function compactSchema(def, level) {
    if (level === 'off' || !def?.function) return def;
    const fn = def.function;
    const descCap = level === 'aggressive' ? 90 : 150;
    const params = fn.parameters && typeof fn.parameters === 'object' ? fn.parameters : { type: 'object', properties: {} };
    const props = params.properties || {};
    const newProps = {};
    for (const [k, v] of Object.entries(props)) {
        const nv = { type: v && v.type ? v.type : 'string' };
        if (v && v.enum) nv.enum = v.enum;                         // enums are load-bearing — keep verbatim
        if (level === 'light' && v && typeof v.description === 'string') {
            nv.description = toolIndex.clipSentences(v.description, PARAM_HINT_CAP);   // light keeps a short param hint
        }
        if (v && v.items && v.type === 'array') nv.items = v.items.type ? { type: v.items.type } : {};
        newProps[k] = nv;
    }
    const newParams = { type: 'object', properties: newProps };
    if (Array.isArray(params.required)) newParams.required = params.required;  // NEVER drop required names
    return {
        type: 'function',
        function: { name: fn.name, description: level === 'aggressive' ? toolIndex.clipText(toolIndex.trimDescription(fn.description), descCap) : toolIndex.leadText(fn.description, descCap), parameters: newParams },
    };
}

// ---------------------------------------------------------------------------
// Sticky: tools this conversation has used stay available (mandatory tier).
// ---------------------------------------------------------------------------
const STICKY_CAP = 16;
const sticky = new Map();  // convId -> { names: Set, at: ts }
setInterval(() => {
    const cutoff = Date.now() - 6 * 3600 * 1000;
    for (const [k, v] of sticky) if (v.at < cutoff) sticky.delete(k);
    while (sticky.size > 500) sticky.delete(sticky.keys().next().value);
}, 30 * 60 * 1000).unref?.();

function recordConversationToolUse(convId, name) {
    if (!convId || !name) return;
    let e = sticky.get(convId);
    if (!e) { e = { names: new Set(), at: 0 }; sticky.set(convId, e); }
    e.names.delete(name);   // re-used = most recent again
    e.names.add(name);
    e.at = Date.now();
    // keep the most recent STICKY_CAP
    if (e.names.size > STICKY_CAP) {
        const arr = [...e.names];
        e.names = new Set(arr.slice(arr.length - STICKY_CAP));
    }
}

// ---------------------------------------------------------------------------
// Per-conversation selection stability (prompt-cache friendliness).
//
// llama.cpp reuses the KV cache for the LONGEST COMMON PREFIX of consecutive
// requests on a slot. The tool schemas render into the chat-template prefix
// (before the history), so a per-turn re-selection that changes even ONE tool
// (or their order) invalidates the whole cache and forces a full prompt
// re-eval — measured 2,842 tokens / 10.4s of dead "Thinking..." time on a
// 2-turn Qwen-35B conversation. To keep the prefix byte-identical across
// turns, a conversation REUSES its previous advertised array verbatim while
// it still covers the new turn's needs, and otherwise GROWS it append-only
// (old order preserved, new tools at the end) so the prefix diverges as late
// as possible. Falls back to a fresh selection when the union would blow the
// budget (accepting one re-eval).
// ---------------------------------------------------------------------------
function getSelectionCache(convId) {
    const e = convId && sticky.get(convId);
    return (e && e.lastSel) || null;
}
function setSelectionCache(convId, sel, level) {
    if (!convId) return;
    let e = sticky.get(convId);
    if (!e) { e = { names: new Set(), at: 0 }; sticky.set(convId, e); }
    e.at = Date.now();
    e.lastSel = {
        level,
        names: sel.tools.map(t => t.function.name),
        tools: sel.tools.slice(),
        advertisedNames: new Set(sel.advertisedNames),
    };
}

/** Sticky names for a conversation, SEEDED from inbound history tool_calls so a
 *  fresh process / background turn / reconnect still preserves in-use tools. */
function getSticky(convId, chatMessages) {
    const out = new Set();
    const e = convId && sticky.get(convId);
    if (e) e.names.forEach(n => out.add(n));
    for (const m of (chatMessages || [])) {
        if (m && Array.isArray(m.tool_calls)) {
            for (const c of m.tool_calls) { const n = c?.function?.name; if (n) out.add(n); }
        }
        if (m && m.role === 'tool' && m.name) out.add(m.name);
    }
    // cap
    return new Set([...out].slice(-STICKY_CAP));
}

// ---------------------------------------------------------------------------
// Profile resolution
// ---------------------------------------------------------------------------
/** -> 'off' | 'balanced' | 'aggressive'. */
function resolveProfile({ instance, contextSize, fullCatalogTokens, reqOverride }) {
    if (MODE() === 'off') return 'off';
    if (reqOverride === false) return 'off';
    const isDiffusion = !!(instance && instance.isDiffusion);
    if (isDiffusion) return 'aggressive';           // forced — cannot fit the catalog otherwise
    const ctx = Number(contextSize) || 4096;
    const realTok = (Number(fullCatalogTokens) || 0) / REAL_DIVISOR();
    if (MODE() !== 'on') {
        // 'auto': skip only when the catalog is genuinely tiny relative to context.
        if (realTok <= Math.max(SKIP_ABS_TOK(), ctx * SKIP_FRAC())) return 'off';
    }
    return ctx <= 8192 ? 'aggressive' : 'balanced';
}

// ---------------------------------------------------------------------------
// Core selection
// ---------------------------------------------------------------------------
/**
 * selectForTurn -> { tools, advertisedNames:Set, mode, droppedCount }
 *  fullCatalog     : the full built catalog (array of OpenAI tool defs)
 *  query           : clean latest user text
 *  contextSize     : model ctx
 *  profile         : 'balanced' | 'aggressive'
 *  isDiffusion     : bool
 *  stickyNames     : Set (getSticky)
 *  forcedNames     : Set (server pre-flights that NAMED a tool this turn)
 *  hardCeilingTok  : optional absolute token ceiling for the tool block (diffusion ubatch fit)
 */
async function selectForTurn(opts) {
    const {
        fullCatalog = [], query = '', contextSize = 4096, profile = 'balanced',
        isDiffusion = false, stickyNames = new Set(), forcedNames = new Set(),
        hardCeilingTok = null, convId = null, intentText = null, semanticTail = 'all',
        companions = null,
    } = opts || {};
    // Intent rules match against the user query PLUS (optionally) the system
    // prompt, so a persona ("you are to download a copy, then grep_code the
    // files") reliably gets its capability tools every turn even when the
    // per-turn user message is terse. Semantic search still uses `query` only
    // (mixing the whole system prompt in would dilute the embedding).
    const intentQuery = intentText ? (String(query) + '\n' + String(intentText)) : query;

    // Defensive: drop malformed defs (no .function.name) instead of throwing —
    // a single bad entry would otherwise trip the seam's fail-open and silently
    // disable routing for the whole turn.
    const validCatalog = fullCatalog.filter(d => d && d.function && d.function.name);
    const present = new Map(validCatalog.map(d => [d.function.name, d]));
    const level = profile === 'aggressive' ? 'aggressive' : (profile === 'balanced' ? 'light' : 'off');

    // budget
    let budget;
    if (isDiffusion) {
        budget = Math.min(DIFFUSION_MAX_TOK(), hardCeilingTok != null ? hardCeilingTok : DIFFUSION_MAX_TOK());
    } else if (profile === 'aggressive') {
        budget = Math.max(800, Math.min(1800, Math.floor(contextSize * 0.15)));
    } else {
        budget = Math.max(BUDGET_MIN(), Math.min(BUDGET_MAX(), Math.floor(contextSize * BUDGET_FRAC())));
    }
    const kmax = isDiffusion ? DIFFUSION_K() : KMAX();

    // 1) semantic (may be null -> keyword)
    let sem = await toolIndex.search(fullCatalog, query, Math.min(60, fullCatalog.length)).catch(() => null);
    let mode = 'semantic';
    if (!sem) { sem = toolIndex.keywordScore(fullCatalog, query); mode = query ? 'keyword' : 'none'; }

    // 2) intent rules
    const intent = new Set();
    for (const [re, names] of INTENT_RULES) {
        if (re.test(intentQuery)) names.forEach(n => present.has(n) && intent.add(n));
    }

    // 3) assemble mandatory tiers (bypass soft budget, honor hard ceiling)
    const coreList = isDiffusion ? CORE_DIFFUSION : CORE;
    const mandatory = [];
    const seen = new Set();
    const pushIf = (n) => { if (n && present.has(n) && !seen.has(n)) { seen.add(n); mandatory.push(n); } };
    forcedNames.forEach(pushIf);          // server pre-flights that named a tool
    coreList.forEach(pushIf);             // core (present-gated)
    stickyNames.forEach(pushIf);          // used earlier this conversation
    intent.forEach(pushIf);               // deterministic intent hits

    // 4) semantic tail by score
    const semRanked = [...sem.entries()].filter(([n]) => present.has(n)).sort((a, b) => b[1] - a[1]);
    const strong = [], keep = [], floor = [];
    semRanked.forEach(([n, s], i) => {
        if (seen.has(n)) return;
        if (s >= SEM_STRONG()) strong.push(n);
        else if (s >= SEM_KEEP()) keep.push(n);
        else if (i < SEM_FLOOR_N() && (mode !== 'semantic' || s >= SEM_FLOOR_MIN())) floor.push(n);
    });

    // 5) fill under budget: mandatory first (honor hard ceiling), then strong, keep, floor.
    const chosen = [];
    const chosenSet = new Set();
    let spent = 0;
    const compactOf = new Map();
    const costOf = (n) => {
        if (compactOf.has(n)) return estTokens(JSON.stringify(compactOf.get(n)));
        const c = compactSchema(present.get(n), level);
        compactOf.set(n, c);
        return estTokens(JSON.stringify(c));
    };
    const hardCeil = hardCeilingTok != null ? hardCeilingTok : Infinity;
    const take = (n, mandatoryTier) => {
        if (chosenSet.has(n) || !present.has(n)) return;
        const c = costOf(n);
        if (mandatoryTier) {
            if (spent + c > hardCeil && chosen.length) return;  // hard ceiling can still drop lowest-priority mandatory
        } else {
            if (chosen.length >= kmax) return;
            if (spent + c > Math.min(budget, hardCeil)) return;
        }
        chosen.push(n); chosenSet.add(n); spent += c;
    };
    mandatory.forEach(n => take(n, true));
    strong.forEach(n => take(n, false));
    // {names, add}: when one of `names` is offered, `add` is offered with it.
    const pairUp = () => { if (companions && companions.add && (companions.names || []).some(n => chosenSet.has(n))) take(companions.add, true); };
    // semanticTail 'strong': mandatory tiers + strong semantic picks only.
    if (semanticTail !== 'strong') {
        keep.forEach(n => take(n, false));
        floor.forEach(n => take(n, false));
    }
    pairUp();

    // 6) always append find_tools (its own def, bypassing the present-gate) when routing is active.
    const outTools = chosen.map(n => compactOf.get(n) || compactSchema(present.get(n), level));
    const ftCost = estTokens(JSON.stringify(compactSchema(findToolsDef, level)));
    if (spent + ftCost <= hardCeil || !outTools.length) {
        outTools.push(compactSchema(findToolsDef, level));
        chosenSet.add('find_tools');
    }

    // 7) Per-conversation prompt-cache stability (see getSelectionCache): reuse
    // the previous turn's array VERBATIM when it still covers this turn's picks;
    // otherwise grow it append-only. A byte-identical tools block keeps the
    // rendered prompt prefix identical -> llama.cpp reuses the KV cache instead
    // of re-evaluating the whole history (measured ~10s/turn on a 35B model).
    if (convId) {
        const cached = getSelectionCache(convId);
        if (cached && cached.level === level) {
            const stale = cached.names.some(n => n !== 'find_tools' && !present.has(n));
            if (!stale) {
                const cachedSet = new Set(cached.names);
                // Coverage = what this turn genuinely NEEDS: the mandatory tiers
                // (forced/core/sticky/intent) + STRONG semantic picks. The
                // borderline KEEP/FLOOR tail differs on every query — chasing it
                // would grow (and invalidate) the block every turn, and a full
                // prompt re-eval (~10s on a 35B) costs far more than the tail is
                // worth; find_tools + name-dispatch + grow-on-use recover it.
                const needed = [...new Set([...mandatory, ...strong])].filter(n => present.has(n));
                const missing = needed.filter(n => !cachedSet.has(n));
                if (!missing.length) {
                    // full coverage -> byte-identical reuse
                    return {
                        tools: cached.tools.slice(),
                        advertisedNames: new Set(cached.advertisedNames),
                        mode: mode + '+stable',
                        droppedCount: fullCatalog.length - cached.names.length,
                    };
                }
                // append-only grow, bounded so a long conversation can't bloat the block
                const grownCount = cached.names.length + missing.length;
                const grownTools = [...cached.tools, ...missing.map(n => compactOf.get(n) || compactSchema(present.get(n), level))];
                const grownCost = estTokens(JSON.stringify(grownTools));
                if (grownCount <= Math.ceil(kmax * 1.5) && grownCost <= Math.min(budget * 1.5, hardCeil)) {
                    const grown = {
                        tools: grownTools,
                        advertisedNames: new Set([...cached.advertisedNames, ...missing]),
                        mode: mode + '+grown',
                        droppedCount: fullCatalog.length - grownCount,
                    };
                    setSelectionCache(convId, grown, level);
                    return grown;
                }
                // fall through: union too big -> fresh selection (one re-eval)
            }
        }
    }

    const fresh = {
        tools: outTools.slice(),   // plain mutable array (forced-synthesis length=0/push restore still works)
        advertisedNames: chosenSet,
        mode,
        droppedCount: fullCatalog.length - chosen.length,
    };
    if (convId) setSelectionCache(convId, fresh, level);
    return fresh;
}

/**
 * The tools a text names by its intent. For a message sent during a turn: every
 * tool added then makes the backend read the conversation again, so matches by
 * meaning are left to find_tools.
 */
function intentTools(fullCatalog, text) {
    const present = new Set((fullCatalog || []).map(d => d && d.function && d.function.name).filter(Boolean));
    const out = new Set();
    for (const [re, names] of INTENT_RULES) if (re.test(String(text || ''))) names.forEach(n => present.has(n) && out.add(n));
    return [...out];
}

module.exports = {
    intentTools,
    resolveProfile,
    selectForTurn,
    compactSchema,
    recordConversationToolUse,
    getSticky,
    findToolsDef,
    findToolsTool,
    CORE,
    INTENT_RULES,
    estTokens,
};
