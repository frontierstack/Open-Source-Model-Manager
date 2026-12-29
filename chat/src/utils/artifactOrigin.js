// Tools that bring a file in from outside instead of making one.
const FETCH_TOOL = /^(download_\w+|convert_youtube_to_mp3|http_request|fetch_url|web|browser_agent|scrapling_fetch|playwright_fetch|git_clone_shallow)$/;

const lastPart = (v) => {
    const s = String(v || '').split(/[?#]/)[0].replace(/\/+$/, '').split('/').pop();
    try { return decodeURIComponent(s); } catch (_) { return s; }
};

/** Where a file comes from, read off the tool call it is attached to. `sure`
 *  means the call names the file: calls that run at the same time also list
 *  each other's files. */
export function originOf(call, name) {
    const tool = call.label || call.name || '';
    let args = call.args && typeof call.args === 'object' ? call.args : null;
    if (!args && call.arguments) {
        try { args = typeof call.arguments === 'string' ? JSON.parse(call.arguments) : call.arguments; } catch (_) { args = null; }
    }
    args = args || {};
    const fetched = FETCH_TOOL.test(tool);
    const named = Object.values(args).some(v => typeof v === 'string' && v.length < 2000 && lastPart(v) === name);
    let host = '';
    if (fetched) try { host = new URL(args.url || '').hostname.replace(/^www\./, ''); } catch (_) { /* no address */ }
    return {
        tool, host, fetched: fetched && !/^(browser-agent-|screenshot)/i.test(name), sure: named,
        // Handed to the user: on request, or a program that was built for them.
        delivered: tool === 'make_downloadable' || tool === 'compile_code' || tool === 'build_web_app',
        source: lastPart(args.sourcePath),
        purpose: typeof call.purpose === 'string' ? call.purpose.trim() : '',
    };
}
