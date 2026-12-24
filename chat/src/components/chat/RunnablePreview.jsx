import React, { useRef, useState } from 'react';
import { Play, Square, Loader2, AlertCircle } from 'lucide-react';
import CodeBlock from './CodeBlock';
import { fmtBytes } from '../../utils/artifacts';

// Run-in-panel for Python / Java artifacts. Posts to the same
// /api/sandbox/run-code endpoint the inline code-block Run button uses, then
// shows stdout / stderr and any image artifacts. `children` replaces the
// built-in code view (the phone page shows the code its own way).
export default function RunnablePreview({ code, language, children }) {
    const serverLang = language === 'java' ? 'java' : 'python';
    const [state, setState] = useState('idle'); // idle | running | done | error
    const [output, setOutput] = useState(null);
    const abortRef = useRef(null);

    const run = async () => {
        setState('running');
        setOutput(null);
        abortRef.current = new AbortController();
        try {
            const res = await fetch('/api/sandbox/run-code', {
                method: 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ language: serverLang, code, timeoutMs: 60_000 }),
                signal: abortRef.current.signal,
            });
            const data = await res.json();
            setState(!res.ok || data.success === false ? 'error' : 'done');
            setOutput(data);
        } catch (e) {
            if (e.name === 'AbortError') { setState('idle'); setOutput(null); return; }
            setState('error');
            setOutput({ error: e.message });
        } finally {
            abortRef.current = null;
        }
    };
    const stop = () => { if (abortRef.current) abortRef.current.abort(); };

    return (
        <div className="run-view">
            <div className="run-head">
                <span className="run-where">{serverLang} · sandbox</span>
                {state === 'running' ? (
                    <button className="ui-btn ui-btn-sm run-stop" onClick={stop}>
                        <Square strokeWidth={2.5} /> Stop
                    </button>
                ) : (
                    <button className="ui-btn ui-btn-sm ui-btn-primary" onClick={run}>
                        <Play strokeWidth={2.5} /> Run
                    </button>
                )}
            </div>

            {children || <CodeBlock code={code} language={language} isStreaming={false} />}

            {state === 'running' && (
                <div className="run-busy"><Loader2 className="animate-spin" /> executing in sandbox…</div>
            )}

            {output && (state === 'done' || state === 'error') && (
                <div className="run-out">
                    <div className="run-out-head">
                        {state === 'error' && <AlertCircle />}
                        output
                        {typeof output.durationMs === 'number' && <span>{Math.round(output.durationMs)}ms</span>}
                    </div>
                    {output.stdout && <pre>{output.stdout}</pre>}
                    {output.stderr && <pre className="is-error is-second">{output.stderr}</pre>}
                    {output.error && !output.stdout && !output.stderr && <pre className="is-error">{output.error}</pre>}
                    {output.timedOut && <div className="run-timeout">execution timed out</div>}
                    {Array.isArray(output.artifacts) && output.artifacts.length > 0 && (
                        <div className="run-files">
                            {output.artifacts.map(a => (
                                <div key={a.runId + '/' + a.name}>
                                    {/\.(png|jpe?g|gif|webp|svg)$/i.test(a.name) && <img src={a.url} alt={a.name} />}
                                    <div className="run-file">
                                        <span>{a.name}</span>
                                        <span className="run-file-size">{fmtBytes(a.size)}</span>
                                        <a href={a.url} target="_blank" rel="noreferrer" download={a.name}>download</a>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
