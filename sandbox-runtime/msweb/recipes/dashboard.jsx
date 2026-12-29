import { useMemo, useState } from 'react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ArrowDownRight, ArrowUpRight, Search } from 'lucide-react';
import '@fontsource-variable/geist';
// Tailwind is added by the build because the page uses its class names.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DATA = MONTHS.map((month, i) => ({ month, revenue: Math.round(42000 + i * 3100 + Math.sin(i) * 6000), orders: Math.round(620 + i * 28 + Math.cos(i * 1.3) * 90) }));
const ORDERS = [
  { id: 'A-1042', customer: 'Lindqvist & Co', total: 1840, status: 'Paid' },
  { id: 'A-1041', customer: 'Harbour Print', total: 312, status: 'Open' },
  { id: 'A-1040', customer: 'Mora Studio', total: 960, status: 'Paid' },
  { id: 'A-1039', customer: 'Fennel Kitchen', total: 2275, status: 'Overdue' },
];
const money = (n) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const TONE = { Paid: 'bg-emerald-100 text-emerald-800', Open: 'bg-sky-100 text-sky-800', Overdue: 'bg-rose-100 text-rose-800' };

function Stat({ label, value, change }) {
  const up = change >= 0, Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <div className="rounded-xl border border-zinc-200 bg-white p-5">
      <p className="text-sm text-zinc-500">{label}</p>
      <p className="mt-2 text-3xl font-semibold tracking-tight tabular-nums">{value}</p>
      <p className={`mt-1 flex items-center gap-1 text-sm ${up ? 'text-emerald-700' : 'text-rose-700'}`}><Icon className="size-4" />{Math.abs(change)}% on last year</p>
    </div>
  );
}

export default function App() {
  const [months, setMonths] = useState(12);
  const [query, setQuery] = useState('');
  const rows = DATA.slice(-months);
  const found = useMemo(() => ORDERS.filter((o) => (o.id + o.customer + o.status).toLowerCase().includes(query.toLowerCase())), [query]);
  const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
  return (
    <div className="min-h-dvh bg-zinc-50 text-zinc-900" style={{ fontFamily: "'Geist Variable', sans-serif" }}>
      <div className="mx-auto max-w-6xl px-5 py-8">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-2xl font-semibold tracking-tight">Sales</h1>
          <div role="group" aria-label="Period" className="flex rounded-lg border border-zinc-200 bg-white p-1">
            {[3, 6, 12].map((n) => (
              <button key={n} onClick={() => setMonths(n)} aria-pressed={months === n} className={`rounded-md px-3 py-1.5 text-sm font-medium ${months === n ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:bg-zinc-100'}`}>{n} months</button>
            ))}
          </div>
        </header>
        <section className="mt-6 grid gap-4 sm:grid-cols-3">
          <Stat label="Revenue" value={money(sum('revenue'))} change={12.4} />
          <Stat label="Orders" value={sum('orders').toLocaleString()} change={6.1} />
          <Stat label="Average order" value={money(sum('revenue') / sum('orders'))} change={-1.8} />
        </section>
        <section className="mt-4 grid gap-4 lg:grid-cols-[2fr_1fr]">
          <figure className="rounded-xl border border-zinc-200 bg-white p-5">
            <figcaption className="font-medium">Revenue by month</figcaption>
            <div className="mt-4 h-64">
              <ResponsiveContainer>
                <AreaChart data={rows} margin={{ left: 0, right: 8, top: 4, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="#e4e4e7" />
                  <XAxis dataKey="month" tickLine={false} axisLine={false} fontSize={12} />
                  <YAxis tickFormatter={(v) => `${v / 1000}k`} tickLine={false} axisLine={false} fontSize={12} width={36} />
                  <Tooltip formatter={(v) => money(v)} />
                  <Area dataKey="revenue" name="Revenue" type="monotone" stroke="#2563eb" strokeWidth={2} fill="#2563eb" fillOpacity={0.12} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </figure>
          <figure className="rounded-xl border border-zinc-200 bg-white p-5">
            <figcaption className="font-medium">Orders</figcaption>
            <div className="mt-4 h-64">
              <ResponsiveContainer>
                <BarChart data={rows}><XAxis dataKey="month" tickLine={false} axisLine={false} fontSize={12} /><Tooltip /><Bar dataKey="orders" name="Orders" fill="#0f766e" radius={[4, 4, 0, 0]} /></BarChart>
              </ResponsiveContainer>
            </div>
          </figure>
        </section>
        <section className="mt-4 rounded-xl border border-zinc-200 bg-white">
          <div className="flex items-center gap-2 border-b border-zinc-200 px-5 py-3">
            <Search className="size-4 text-zinc-400" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find an order" aria-label="Find an order" className="w-full bg-transparent py-1 outline-none" />
          </div>
          <ul className="divide-y divide-zinc-100">
            {found.map((o) => (
              <li key={o.id} className="flex items-center gap-4 px-5 py-3 text-sm">
                <span className="w-16 text-zinc-500 tabular-nums">{o.id}</span><span className="flex-1 font-medium">{o.customer}</span>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${TONE[o.status]}`}>{o.status}</span><span className="w-20 text-right tabular-nums">{money(o.total)}</span>
              </li>
            ))}
            {!found.length && <li className="px-5 py-8 text-center text-sm text-zinc-500">No order matches "{query}".</li>}
          </ul>
        </section>
      </div>
    </div>
  );
}
