import React from 'react';

/**
 * ThinkingIndicator - Animated three-dot loading indicator with an
 * optional short verb-phrase label (e.g. "Reading file", "Searching the
 * web") so the user has a hint at what's happening without staring at
 * silent dots during a tool call.
 */
export default function ThinkingIndicator({ label }) {
    return (
        <div className="live-line">
            {label ? <span className="live-line-label">{label}</span> : null}
            <span className="live-line-dots" aria-hidden="true">
                <i className="thinking-dot" />
                <i className="thinking-dot" />
                <i className="thinking-dot" />
            </span>
        </div>
    );
}
