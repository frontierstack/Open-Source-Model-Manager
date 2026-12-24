import React, { useState } from 'react';
import { avatarLetter, colorForHostname, getHostname, pageTitle } from '../../utils/sites';

/** A site's icon in a small square; its letter when there is none (or `letter`). */
export function SiteIcon({ host, size = 20, ring = false, letter = false }) {
    const [failed, setFailed] = useState(letter);
    const { bg, fg } = colorForHostname(host);
    return (
        <span
            className={'srcx-icon' + (ring ? ' srcx-icon--ring' : '')}
            style={{ width: size, height: size, background: failed ? bg : 'var(--surface)', color: fg }}
            aria-hidden="true"
        >
            {failed ? (
                <span className="srcx-letter" style={{ fontSize: Math.round(size * 0.5) }}>{avatarLetter(host)}</span>
            ) : (
                <img
                    src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`}
                    alt=""
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    onError={() => setFailed(true)}
                />
            )}
        </span>
    );
}

/**
 * Web pages as rows a finger can hit: icon, title in up to two lines, site
 * below. One tap opens the page. `letters` keeps the icons off the network.
 */
export default function SourceRows({ pages, letters = false }) {
    return (
        <ul className="src-rows">
            {pages.map((page, i) => {
                const host = getHostname(page.url) || '';
                return (
                    <li key={`${page.url}-${i}`}>
                        <a className="src-row" href={page.url} target="_blank" rel="noopener noreferrer">
                            <SiteIcon host={host} size={22} letter={letters} />
                            <span className="src-row-text">
                                <span className="src-row-title">{pageTitle(page)}</span>
                                <span className="src-row-host">{host}</span>
                            </span>
                        </a>
                    </li>
                );
            })}
        </ul>
    );
}
