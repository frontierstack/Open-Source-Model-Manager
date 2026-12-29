import React from 'react';
import { ChevronRight } from 'lucide-react';
import { ArgusMark } from '../argus/bits';
import { useArgus } from '../../utils/argus';

/**
 * The way into Argus from the list of chats. An amber count says how many jobs
 * wait for an approval; a dot says that it is working.
 */
export function ArgusNavRow({ className, onOpen, chevron = false }) {
    const approvals = useArgus(s => s.summary.approvals || 0);
    const running = useArgus(s => s.summary.running || 0);
    const skin = useArgus(s => s.skin);
    const title = approvals
        ? `Argus: ${approvals} ${approvals === 1 ? 'task needs' : 'tasks need'} your approval`
        : running ? `Argus is working on ${running} ${running === 1 ? 'job' : 'jobs'}` : 'Argus, your agent';
    return (
        <button type="button" onClick={onOpen} className={`${className} ag-navrow`} title={title} aria-label={title}>
            <span className="argus ag-navmark" data-skin={skin}><ArgusMark size={18} /></span>
            <span>Argus</span>
            {approvals > 0
                ? <span className="argus ag-navcount" data-skin={skin}>{approvals}</span>
                : running > 0 ? <span className="argus ag-navdot" data-skin={skin} />
                : chevron ? <ChevronRight style={{ width: 14, height: 14, marginLeft: 'auto', opacity: 0.55 }} strokeWidth={2} /> : null}
        </button>
    );
}
