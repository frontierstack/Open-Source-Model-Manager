import { useState } from 'react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { closestCorners, DndContext, KeyboardSensor, PointerSensor, useDroppable, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { nanoid } from 'nanoid';
import { GripVertical, Plus, Trash2 } from 'lucide-react';
import '@fontsource-variable/figtree';

const COLUMNS = { todo: 'To do', doing: 'In progress', done: 'Done' };
const useBoard = create(persist((set) => ({
  cards: [{ id: '1', col: 'todo', text: 'Write the invitation' }, { id: '2', col: 'todo', text: 'Book the room' }, { id: '3', col: 'doing', text: 'Pick a date' }, { id: '4', col: 'done', text: 'Ask who can come' }],
  add: (col, text) => set((s) => ({ cards: [...s.cards, { id: nanoid(6), col, text }] })),
  remove: (id) => set((s) => ({ cards: s.cards.filter((c) => c.id !== id) })),
  move: (id, over) => set((s) => {
    const card = s.cards.find((c) => c.id === id), target = s.cards.find((c) => c.id === over);
    const rest = s.cards.filter((c) => c.id !== id), next = { ...card, col: target ? target.col : over };
    const at = target ? rest.findIndex((c) => c.id === over) + (s.cards.indexOf(card) < s.cards.indexOf(target) && card.col === target.col ? 1 : 0) : rest.length;
    return { cards: [...rest.slice(0, at), next, ...rest.slice(at)] };
  }),
}), { name: 'board' }));

function Card({ card }) {
  const remove = useBoard((s) => s.remove);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: card.id });
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }} className={`group flex items-center gap-2 rounded-lg bg-white p-3 shadow-sm ${isDragging ? 'z-10 opacity-70 shadow-lg' : ''}`}>
      <button {...attributes} {...listeners} aria-label={`Move ${card.text}`} className="cursor-grab touch-none text-stone-400"><GripVertical className="size-4" /></button>
      <span className="flex-1">{card.text}</span>
      <button onClick={() => remove(card.id)} aria-label={`Delete ${card.text}`} className="text-stone-300 hover:text-red-600"><Trash2 className="size-4" /></button>
    </li>
  );
}

function Column({ id, title }) {
  const cards = useBoard((s) => s.cards), add = useBoard((s) => s.add);
  const mine = cards.filter((c) => c.col === id);
  const [text, setText] = useState('');
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <section ref={setNodeRef} className={`flex min-h-64 flex-col rounded-2xl p-4 transition ${isOver ? 'bg-amber-200' : 'bg-stone-200'}`}>
      <h2 className="mb-3 flex justify-between font-semibold">{title}<span className="text-stone-500">{mine.length}</span></h2>
      <SortableContext items={mine.map((c) => c.id)} strategy={verticalListSortingStrategy}>
        <ul className="flex flex-1 flex-col gap-2">{mine.map((c) => <Card key={c.id} card={c} />)}{!mine.length && <li className="rounded-lg border-2 border-dashed border-stone-300 p-4 text-center text-sm text-stone-500">Drop a card here</li>}</ul>
      </SortableContext>
      <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { add(id, text.trim()); setText(''); } }}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a card" aria-label={`Add a card to ${title}`} className="min-w-0 flex-1 rounded-lg bg-white/70 px-3 py-2 outline-amber-500" />
        <button aria-label="Add" className="rounded-lg bg-stone-800 px-3 text-white hover:bg-stone-700"><Plus className="size-4" /></button>
      </form>
    </section>
  );
}

export default function App() {
  const move = useBoard((s) => s.move);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  return (
    <main className="min-h-dvh bg-stone-100 p-6 text-stone-900" style={{ fontFamily: "'Figtree Variable', sans-serif" }}>
      <h1 className="mx-auto mb-6 max-w-5xl text-3xl font-bold">Summer party</h1>
      <DndContext sensors={sensors} collisionDetection={closestCorners} onDragEnd={({ active, over }) => over && over.id !== active.id && move(active.id, over.id)}>
        <div className="mx-auto grid max-w-5xl gap-4 md:grid-cols-3">{Object.entries(COLUMNS).map(([id, title]) => <Column key={id} id={id} title={title} />)}</div>
      </DndContext>
    </main>
  );
}
