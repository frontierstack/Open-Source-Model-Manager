<script setup>
import { computed, ref } from 'vue';
import { useLocalStorage } from '@vueuse/core';
import { Check, Plus, X } from 'lucide-vue-next';
import '@fontsource-variable/bricolage-grotesque';

const habits = useLocalStorage('habits', [{ name: 'Walk 20 minutes', days: [0, 1, 3] }, { name: 'Read before bed', days: [2, 3, 4] }]);
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const name = ref('');
const done = computed(() => habits.value.reduce((n, h) => n + h.days.length, 0));
const toggle = (h, d) => { h.days = h.days.includes(d) ? h.days.filter((x) => x !== d) : [...h.days, d]; };
const add = () => { if (name.value.trim()) habits.value.push({ name: name.value.trim(), days: [] }); name.value = ''; };
</script>

<template>
  <main>
    <h1>This week</h1>
    <p>{{ done }} of {{ habits.length * 7 }} boxes ticked</p>
    <TransitionGroup name="list" tag="ul">
      <li v-for="(h, i) in habits" :key="h.name">
        <strong>{{ h.name }}</strong>
        <div class="days">
          <button v-for="(d, n) in DAYS" :key="d" :class="{ on: h.days.includes(n) }" :aria-pressed="h.days.includes(n)" :aria-label="`${h.name}, ${d}`" @click="toggle(h, n)"><Check v-if="h.days.includes(n)" :size="16" /><span v-else>{{ d[0] }}</span></button>
        </div>
        <button class="x" :aria-label="`Remove ${h.name}`" @click="habits.splice(i, 1)"><X :size="16" /></button>
      </li>
    </TransitionGroup>
    <form @submit.prevent="add"><input v-model="name" placeholder="Add a habit" aria-label="Add a habit" /><button aria-label="Add"><Plus :size="18" /></button></form>
  </main>
</template>

<style>
body { margin: 0; background: #e7f0ea; color: #14342b; font-family: 'Bricolage Grotesque Variable', sans-serif; }
main { max-width: 620px; margin: 0 auto; padding: 48px 20px; }
h1 { font-size: 2.6rem; margin: 0; } ul { list-style: none; padding: 0; } p { margin-top: 4px; }
li { position: relative; background: #fff; border-radius: 16px; padding: 18px; margin-bottom: 12px; }
.days { display: grid; grid-template-columns: repeat(7, 1fr); gap: 6px; margin-top: 12px; }
.days button { height: 44px; border: 0; border-radius: 10px; background: #edf3ef; font: inherit; cursor: pointer; display: grid; place-items: center; } .days .on { background: #ff8a5b; color: #14342b; }
.x { position: absolute; top: 14px; right: 14px; border: 0; background: none; cursor: pointer; color: #7b9489; }
form { display: flex; gap: 8px; } input { flex: 1; padding: 14px; border: 2px solid #bfd3c7; border-radius: 12px; font: inherit; } form button { width: 52px; border: 0; border-radius: 12px; background: #14342b; color: #fff; cursor: pointer; }
.list-enter-from, .list-leave-to { opacity: 0; transform: translateY(12px); } .list-enter-active, .list-leave-active { transition: .25s; }
</style>
