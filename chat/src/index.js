import './csrfFetch'; // Patch window.fetch with CSRF header before any request runs
import './utils/viewport'; // Real screen size: browser bars, keyboard, "Desktop site"
import React from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
// One file per part of the screen, after the base styles. Phone rules live here
// and nowhere else; `@screen phone` is PHONE_QUERY from utils/overlay.js.
import './styles/phone.css';
import './styles/composer.css';
import './styles/nav.css';
import './styles/messages.css';
import './styles/blocks.css';
import './styles/settings.css';
import './styles/panels.css';
import './styles/files.css';
import './styles/dialogs.css';
import './styles/argus.css';
import App from './App';

const container = document.getElementById('root');
const root = createRoot(container);
root.render(<App />);
