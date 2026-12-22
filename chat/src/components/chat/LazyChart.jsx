import React from 'react';
import { lazyPart } from '../../utils/lazyPart';

// Recharts is a fifth of the app's code and most chats hold no chart. The
// placeholder has a chart card's usual height, so nothing jumps when it lands.
export default lazyPart(
    () => import(/* webpackChunkName: "charts" */ './ChartBlock'),
    <div className="chart-card" style={{ minHeight: 360 }} aria-busy="true" />,
);
