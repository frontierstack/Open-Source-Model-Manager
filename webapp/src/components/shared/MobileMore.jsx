import React from 'react';
import { ChevronDown } from 'lucide-react';

// Phone: tucks the rarely used part of a long form or card behind one row.
// On the desktop the children render as they are.
export default function MobileMore({ isMobile, label, open = false, children }) {
    if (!isMobile) return <>{children}</>;
    return (
        <details className="mmore" open={open || undefined}>
            <summary>{label}<ChevronDown size={18} strokeWidth={1.75} aria-hidden="true" /></summary>
            <div className="mmore__body">{children}</div>
        </details>
    );
}
