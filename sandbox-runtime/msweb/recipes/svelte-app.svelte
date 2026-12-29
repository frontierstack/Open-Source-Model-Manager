<script>
  import { flip } from 'svelte/animate';
  import { fade, scale } from 'svelte/transition';
  import '@fontsource-variable/fredoka';

  const PAIRS = ['🦊', '🐙', '🦉', '🐝', '🦔', '🐳'];
  const deal = () => [...PAIRS, ...PAIRS].map((face, id) => ({ id, face, open: false, found: false })).sort(() => Math.random() - 0.5);
  let cards = $state(deal());
  let moves = $state(0);
  let left = $derived(PAIRS.length - cards.filter((c) => c.found).length / 2);

  function turn(card) {
    const open = cards.filter((c) => c.open && !c.found);
    if (card.open || open.length === 2) return;
    card.open = true;
    if (open.length !== 1) return;
    moves++;
    if (open[0].face === card.face) card.found = open[0].found = true;
    else setTimeout(() => { card.open = open[0].open = false; }, 800);
  }
</script>

<main>
  <header><h1>Find the pairs</h1><p>{moves} moves, {left} to go</p><button class="new" onclick={() => { cards = deal(); moves = 0; }}>New game</button></header>
  <div class="grid">
    {#each cards as card (card.id)}
      <button class="card" class:open={card.open} class:found={card.found} animate:flip={{ duration: 400 }} onclick={() => turn(card)} aria-label={card.open ? card.face : 'Closed card'}>
        {#if card.open}<span in:scale={{ duration: 180 }}>{card.face}</span>{/if}
      </button>
    {/each}
  </div>
  {#if left === 0}<p class="win" in:fade>Done in {moves} moves.</p>{/if}
</main>

<style>
  :global(body) { margin: 0; background: #ffe9d6; color: #3d2645; font-family: 'Fredoka Variable', sans-serif; }
  main { max-width: 560px; margin: 0 auto; padding: 32px 16px; }
  header { display: flex; flex-wrap: wrap; gap: 4px 16px; align-items: baseline; } h1 { margin: 0; flex: 1 1 100%; font-size: 2.2rem; } header p { flex: 1; font-size: 1.1rem; }
  .new { border: 0; border-radius: 999px; padding: 12px 20px; background: #3d2645; color: #fff; font: inherit; cursor: pointer; }
  .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-top: 12px; }
  .card { aspect-ratio: 1; border: 0; border-radius: 18px; background: #832161; font-size: clamp(2rem, 9vw, 3.4rem); cursor: pointer; transition: background .2s, transform .2s; } .card:hover { transform: translateY(-3px); }
  .open { background: #fff; } .found { background: #b8e0d2; } .win { font-size: 1.4rem; text-align: center; }
</style>
