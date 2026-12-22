import React from 'react';
import Button from '@mui/material/Button';

// One broken tab must not blank the whole console.
export default class TabBoundary extends React.Component {
    constructor(props) {
        super(props);
        this.state = { failed: false };
    }

    static getDerivedStateFromError() {
        return { failed: true };
    }

    render() {
        if (!this.state.failed) return this.props.children;
        return (
            <div role="alert" className="mx-auto flex max-w-md flex-col items-center gap-3 px-4 py-16 text-center">
                <p className="m-0 text-base font-semibold" style={{ color: 'var(--text-primary)' }}>This page could not be opened</p>
                <p className="m-0 text-sm" style={{ color: 'var(--text-tertiary)' }}>
                    The console may have been updated since you opened it, or the connection dropped.
                </p>
                <Button variant="contained" onClick={() => window.location.reload()}>Reload</Button>
            </div>
        );
    }
}
