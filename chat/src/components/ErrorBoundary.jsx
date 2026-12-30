import React from 'react';

/**
 * Keeps one failed part from taking the whole page down: React removes the
 * entire app when a component throws while drawing and nothing catches it
 * (the reader is left with a blank page). `fallback` is drawn instead, with
 * a way to try again; a new `resetKey` (another screen, another chat) clears
 * the failure by itself.
 */
export default class ErrorBoundary extends React.Component {
    constructor(props) {
        super(props);
        this.state = { error: null };
        this.retry = () => this.setState({ error: null });
    }

    static getDerivedStateFromError(error) { return { error }; }

    componentDidCatch(error, info) {
        // eslint-disable-next-line no-console
        console.error('[ui] a part of the page could not be drawn:', error, info && info.componentStack);
    }

    componentDidUpdate(prev) {
        if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
    }

    render() {
        if (!this.state.error) return this.props.children;
        const f = this.props.fallback;
        return typeof f === 'function' ? f({ error: this.state.error, retry: this.retry }) : (f || null);
    }
}

/** The plain fallback for a whole view. */
export function PageFailed({ retry, what = 'This page' }) {
    return (
        <div role="alert" style={{ display: 'grid', placeItems: 'center', height: '100%', padding: 24, textAlign: 'center', color: 'var(--ink-2)' }}>
            <div style={{ maxWidth: 420 }}>
                <p style={{ margin: '0 0 6px', color: 'var(--ink)', fontSize: 16, fontWeight: 600 }}>{what} ran into a problem</p>
                <p style={{ margin: '0 0 14px', fontSize: 13.5 }}>Nothing was lost. Try again, or reload the page.</p>
                <button type="button" className="ctl ctl-secondary" style={{ marginRight: 8 }} onClick={retry}>Try again</button>
                <button type="button" className="ctl ctl-secondary" onClick={() => window.location.reload()}>Reload</button>
            </div>
        </div>
    );
}
