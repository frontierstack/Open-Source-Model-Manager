import { motion, useReducedMotion } from 'motion/react';
import { ArrowRight, Leaf, MapPin, Truck } from 'lucide-react';
import '@fontsource-variable/fraunces';
import '@fontsource-variable/instrument-sans';
import './style.css';

/* style.css next to this file:
@import "tailwindcss";
@theme {
  --font-display: 'Fraunces Variable', serif;
  --font-sans: 'Instrument Sans Variable', sans-serif;
  --color-paper: #f6f1e7;
  --color-ink: #1f2a1c;
  --color-leaf: #2f6b3a;
  --color-clay: #c8553d;
}
*/

const STEPS = [
  { icon: Leaf, title: 'Picked the same morning', text: 'Eleven farms within 40 km harvest after your order closes, not before.' },
  { icon: Truck, title: 'On your step by six', text: 'Delivered by cargo bike in a crate you hand back the week after.' },
  { icon: MapPin, title: 'You know the field', text: 'Every bunch carries the name of the farm and the row it grew in.' },
];

export default function App() {
  const still = useReducedMotion();
  const rise = (delay = 0) => (still ? {} : { initial: { opacity: 0, y: 24 }, whileInView: { opacity: 1, y: 0 }, viewport: { once: true, margin: '-60px' }, transition: { duration: 0.6, delay, ease: [0.2, 0.7, 0.2, 1] } });
  return (
    <div className="min-h-dvh bg-paper font-sans text-ink antialiased">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-6">
        <a href="#top" className="font-display text-2xl font-semibold tracking-tight">Morrow</a>
        <nav className="hidden gap-8 text-sm font-medium sm:flex">
          <a className="hover:text-leaf" href="#how">How it works</a>
          <a className="hover:text-leaf" href="#order">This week's crate</a>
        </nav>
      </header>
      <main id="top" className="mx-auto max-w-6xl px-6">
        <section className="grid items-end gap-10 pb-20 pt-12 lg:grid-cols-[1.3fr_1fr] lg:pt-20">
          <motion.h1 {...rise()} className="font-display text-5xl leading-[1.02] tracking-tight text-balance sm:text-7xl">
            Vegetables that were in the ground this morning
          </motion.h1>
          <motion.div {...rise(0.12)} className="max-w-md">
            <p className="text-lg leading-relaxed">A weekly crate from farms you can cycle to. Order by Tuesday, eat on Wednesday.</p>
            <a href="#order" className="group mt-6 inline-flex items-center gap-2 rounded-full bg-leaf px-6 py-3.5 font-medium text-white transition hover:bg-ink focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-leaf">
              See this week's crate <ArrowRight className="size-4 transition group-hover:translate-x-1" />
            </a>
          </motion.div>
        </section>
        <section id="how" className="grid gap-10 border-t border-ink/15 py-16 md:grid-cols-3">
          {STEPS.map(({ icon: Icon, title, text }, i) => (
            <motion.article key={title} {...rise(i * 0.08)}>
              <Icon className="size-7 text-clay" strokeWidth={1.6} />
              <h2 className="mt-5 font-display text-2xl">{title}</h2>
              <p className="mt-2 leading-relaxed text-ink/75">{text}</p>
            </motion.article>
          ))}
        </section>
        <motion.section id="order" {...rise()} className="my-16 rounded-3xl bg-ink px-8 py-14 text-paper sm:px-14">
          <h2 className="font-display text-4xl tracking-tight sm:text-5xl">Week 24: beetroot, chard, early peas</h2>
          <p className="mt-4 max-w-xl text-paper/75">Feeds two for four evenings. 24 euros, delivery included, skip any week.</p>
          <form className="mt-8 flex max-w-lg flex-col gap-3 sm:flex-row" onSubmit={(e) => e.preventDefault()}>
            <input type="email" required aria-label="Email address" placeholder="you@example.com" className="flex-1 rounded-full bg-paper/10 px-5 py-3.5 placeholder:text-paper/50 focus:outline-2 focus:outline-paper" />
            <button className="rounded-full bg-clay px-6 py-3.5 font-medium transition hover:brightness-110">Hold a crate for me</button>
          </form>
        </motion.section>
      </main>
    </div>
  );
}
