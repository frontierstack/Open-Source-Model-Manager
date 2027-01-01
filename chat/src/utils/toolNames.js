// A tool's name as a person would say it, for the narrow rows on phones:
// "run_python" -> "Python", "create_pdf" -> "Create PDF".
const NAMES = {
    web: 'Web',
    'web.search': 'Web search',
    'web.fetch': 'Web page',
    fetch_url: 'Web page',
    scrapling_fetch: 'Web page',
    playwright_fetch: 'Web page',
    playwright_interact: 'Use a page',
    crawl_pages: 'Several pages',
    compile_code: 'Compile',
    build_web_app: 'Build page',
    run_app: 'Live app',
    code_libraries: 'Libraries',
    run_python: 'Python',
    run_node: 'Node',
    run_bash: 'Shell',
    run_npm: 'npm',
    render_chart: 'Chart',
    chart_plot: 'Chart',
    grep_code: 'Search code',
    list_directory: 'List folder',
    append_to_file: 'Edit file',
    replace_lines: 'Edit file',
    find_image: 'Find pictures',
    generate_image: 'Make a picture',
    take_screenshot: 'Screenshot',
    place_photo: 'Place photo',
    make_downloadable: 'Prepare file',
    fetch_timeseries: 'Get data',
    virustotal_lookup: 'VirusTotal',
    base64_decode: 'Decode',
    delegate: 'Worker agents',
    first_pass: 'Plan lookups',
    ask_assistant: 'Hand over work',
    await_assistant: 'Wait for results',
    escalate: 'Stronger model',
    message_teammate: 'Message agent',
    send_to_argus: 'Send to Argus',
};
const CAPS = new Set(['pdf', 'csv', 'xlsx', 'docx', 'html', 'sql', 'url', 'dns', 'json', 'xml', 'ocr', 'msi', 'vsix', 'rss', 'upx', 'gdb', 'http', 'ip', 'api', 'db']);

export function toolTitle(name) {
    const key = String(name || '');
    if (NAMES[key]) return NAMES[key];
    const text = key.split(/[_.\s]+/).filter(Boolean)
        .map(w => (CAPS.has(w.toLowerCase()) ? w.toUpperCase() : w)).join(' ');
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : 'Tool';
}
