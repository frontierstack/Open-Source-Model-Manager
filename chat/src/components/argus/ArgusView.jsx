import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import {
    Activity as ActivityIcon, CalendarClock, ChevronLeft, ChevronRight, LayoutDashboard, ListChecks, MoreHorizontal,
    Plug, ShieldCheck, SlidersHorizontal,
} from 'lucide-react';
import './argus.css';
import { ArgusMark } from './bits';
import { ArgusUI, Head, Skeleton } from './parts';
import Overview from './Overview';
import JobPage from './JobPage';
import Tasks from './Tasks';
import { Connections, Permissions, Schedules } from './Controls';
import { Activity, Preferences } from './Records';
import { useConfirm } from '../ConfirmDialog';
import ErrorBoundary from '../ErrorBoundary';
import { useChatStore } from '../../stores/useChatStore';
import { usePhone } from '../../utils/overlay';
import { loadSnapshot, useArgus, wantSnapshot } from '../../utils/argus';

const NAV = [
    ['overview', 'Overview', LayoutDashboard],
    ['tasks', 'Tasks', ListChecks],
    ['schedules', 'Automations', CalendarClock],
    ['permissions', 'Permissions', ShieldCheck],
    ['connections', 'Connections', Plug],
    ['activity', 'Activity', ActivityIcon],
    ['preferences', 'Preferences', SlidersHorizontal],
];
const SCREENS = { overview: Overview, tasks: Tasks, schedules: Schedules, permissions: Permissions, connections: Connections, activity: Activity, preferences: Preferences };

function Rail({ screen, approvals, running, me, go, leave }) {
    const cur = screen === 'job' ? 'tasks' : screen;
    const name = (me && (me.name || me.username)) || 'You';
    return (
        <nav className="ag-rail" aria-label="Argus">
            <div className="ag-logo"><ArgusMark />Argus</div>
            {NAV.map(([id, label, Icon], i) => (
                <React.Fragment key={id}>
                    {/* Work first, then what Argus may do, then the record of it. */}
                    {(i === 3 || i === 5) && <span className="ag-rail-gap" aria-hidden="true" />}
                    <button type="button" className="ag-n" aria-current={cur === id ? 'page' : undefined} onClick={() => go(id)}>
                        <Icon strokeWidth={1.9} />
                        <span>{label}</span>
                        {id === 'overview' && approvals > 0 && <span className="ag-ct" aria-label={`${approvals} need approval`}>{approvals}</span>}
                        {id === 'overview' && !approvals && running > 0 && <span className="ag-pulse" aria-label={`${running} running`} />}
                    </button>
                </React.Fragment>
            ))}
            <span className="ag-fill" />
            <button type="button" className="ag-n ag-leave" onClick={leave}><ChevronLeft strokeWidth={2} /><span>Back to chats</span></button>
            <div className="ag-acct">
                <i>{name.charAt(0).toUpperCase()}</i>
                <span><b>{name}</b><br /><span className="ag-soft">{me && me.username && me.username !== name ? me.username : 'Your account'}</span></span>
            </div>
        </nav>
    );
}

function PhoneBars({ screen, approvals, go, leave }) {
    const inMore = NAV.slice(3).some(n => n[0] === screen) || screen === 'more';
    const cur = screen === 'job' ? 'tasks' : screen;
    return (
        <>
            <header className="ag-top">
                <div className="ag-logo"><ArgusMark size={26} />Argus</div>
                <button type="button" className="ag-btn is-link" onClick={leave}><ChevronLeft strokeWidth={2} />Chats</button>
            </header>
            <nav className="ag-tabs" aria-label="Argus">
                {NAV.slice(0, 3).map(([id, label, Icon]) => (
                    <button key={id} type="button" aria-current={cur === id ? 'page' : undefined} onClick={() => go(id)}>
                        <span className="ag-tab-ic"><Icon strokeWidth={1.9} />{id === 'overview' && approvals > 0 && <span className="ag-ct">{approvals}</span>}</span>
                        <span>{label}</span>
                    </button>
                ))}
                <button type="button" aria-current={inMore ? 'page' : undefined} onClick={() => go('more')}>
                    <span className="ag-tab-ic"><MoreHorizontal strokeWidth={2.2} /></span>
                    <span>More</span>
                </button>
            </nav>
        </>
    );
}

function More({ go, leave }) {
    return (
        <>
            <Head title="More" />
            <nav className="ag-card ag-more" aria-label="More screens">
                {NAV.slice(3).map(([id, label, Icon]) => (
                    <button key={id} type="button" onClick={() => go(id)}>
                        <Icon strokeWidth={1.9} /><span>{label}</span><ChevronRight strokeWidth={2} />
                    </button>
                ))}
            </nav>
            <button type="button" className="ag-btn is-alt" onClick={leave}>Back to chats</button>
        </>
    );
}

function Failed({ error }) {
    return (
        <div className="ag-page">
            <Head title="Argus could not be opened" sub={error || 'The server did not answer.'} />
            <p><button type="button" className="ag-btn" onClick={() => loadSnapshot()}>Try again</button></p>
        </div>
    );
}

export default function ArgusView({ showSnackbar }) {
    const phone = usePhone();
    const confirm = useConfirm();
    const status = useArgus(s => s.status);
    const error = useArgus(s => s.error);
    const snap = useArgus(s => s.snap);
    const summary = useArgus(s => s.summary);
    const skin = useArgus(s => s.skin);
    const screen = useArgus(s => s.screen);
    const jobId = useArgus(s => s.jobId);
    const go = useArgus(s => s.go);
    const setDraft = useArgus(s => s.setDraft);
    const setView = useChatStore(s => s.setView);
    const setActiveConversation = useChatStore(s => s.setActiveConversation);
    const main = useRef(null);

    useEffect(() => { wantSnapshot(true); return () => wantSnapshot(false); }, []);
    // A new screen starts at its top (the chat keeps to its end by itself).
    const restoreTop = useArgus(s => s.restoreTop);
    const back = useArgus(s => s.back);
    useEffect(() => { if (main.current) main.current.scrollTop = 0; }, [screen, jobId]);
    // Back from a task: the screen it was opened from, where it was left.
    useEffect(() => {
        if (!restoreTop || !main.current) return undefined;
        const el = main.current; const top = restoreTop.top;
        el.scrollTop = top;
        const t = setTimeout(() => { el.scrollTop = top; }, 60);      // once its lists have drawn
        return () => clearTimeout(t);
    }, [restoreTop && restoreTop.n]);

    const leave = useCallback(() => setView('chat'), [setView]);
    const say = useCallback((message, severity = 'info') => showSnackbar(message, severity), [showSnackbar]);
    const ui = useMemo(() => ({
        say,
        go,
        back,
        confirm,
        draft: setDraft,
        // Never rejects: what went wrong has been said.
        run: (promise, ok) => Promise.resolve(promise)
            .then((r) => { if (ok) say(ok, 'success'); return r; })
            .catch((e) => { say((e && e.message) || 'That did not work.', 'error'); }),
        openConversation: (id) => { setActiveConversation(id); setView('chat'); },
    }), [say, go, back, confirm, setDraft, setActiveConversation, setView]);

    const Screen = SCREENS[screen];
    const approvals = snap ? (snap.jobs || []).filter(j => j.status === 'you').length : (summary.approvals || 0);
    const running = snap ? (snap.jobs || []).filter(j => j.status === 'work').length : (summary.running || 0);
    let body;
    if (!snap && status === 'error') body = <Failed error={error} />;
    else if (!snap) body = <Skeleton />;
    else {
        body = (
            <div className="ag-page">
                {/* A screen that fails to draw shows this instead of a blank
                    app; going to another screen clears it. */}
                <ErrorBoundary
                    resetKey={`${screen}:${jobId || ''}`}
                    fallback={({ retry }) => (
                        <>
                            <Head title="This screen ran into a problem" sub="Nothing was lost. Your tasks keep running." />
                            <p className="ag-row">
                                <button type="button" className="ag-btn" onClick={() => { go('tasks'); retry(); }}>Back to tasks</button>
                                <button type="button" className="ag-btn is-alt" onClick={() => window.location.reload()}>Reload</button>
                            </p>
                        </>
                    )}
                >
                    {screen === 'job' ? <JobPage snap={snap} jobId={jobId} />
                        : screen === 'more' ? <More go={go} leave={leave} />
                        : Screen ? <Screen snap={snap} /> : <Overview snap={snap} />}
                </ErrorBoundary>
            </div>
        );
    }

    return (
        <ArgusUI.Provider value={ui}>
            <div className={`argus ag-app${phone ? ' is-phone' : ''}`} data-skin={skin} data-screen={screen}>
                {phone
                    ? <PhoneBars screen={screen} approvals={approvals} go={go} leave={leave} />
                    : <Rail screen={screen} approvals={approvals} running={running} me={snap && snap.me} go={go} leave={leave} />}
                <main className="ag-main" ref={main}>{body}</main>
            </div>
        </ArgusUI.Provider>
    );
}
