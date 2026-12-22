import {
  ITEMS,
  randomStarterInventory,
  takeAllPreset,
  lightPreset,
  packWeight,
  packCalories,
  type Inventory,
  type ItemDef,
} from '../game/items';
import { fmt } from '../utils/math';
import { icon } from './icons';

const GROUP_HINTS: Record<string, string> = {
  Провизия: 'Еда и вода в рюкзаке',
  Ножи: 'Один вариант на выбор',
  Обувь: 'Один вариант на выбор',
  Одежда: 'Можно комбинировать',
  Снаряжение: 'Инструменты похода',
};

export function createSetupUI(onStart: (hour: number, inv: Inventory, seed: number) => void) {
  // При первом открытии сборов — случайный набор; дальше только руками / пресеты
  let config = randomStarterInventory();
  const equipment = document.getElementById('equipment')!;
  const packWeightEl = document.getElementById('packWeight')!;
  const packCalEl = document.getElementById('packCal')!;
  const packNote = document.getElementById('packNote')!;

  function itemCard(i: ItemDef) {
    const k = (i as { k?: number }).k;
    const n = config[i.id] || 0;
    const info = `<span class="item-ico">${icon(i.id)}</span>
      <span class="desc"><b>${i.name}</b><small>${Math.round(i.w * 1000)} г${k ? ` · ${k} ккал` : ''} · ${i.desc}</small></span>`;
    if (i.kind === 'qty') {
      return `<div class="item-card${n ? ' packed' : ''}">${info}
        <div class="stepper">
          <button type="button" class="btn icon-only" data-id="${i.id}" data-d="-1" aria-label="Меньше: ${i.name}" ${n ? '' : 'disabled'}>${icon('minus')}</button>
          <b>${n}</b>
          <button type="button" class="btn icon-only" data-id="${i.id}" data-d="1" aria-label="Больше: ${i.name}" ${n >= (i.max ?? 99) ? 'disabled' : ''}>${icon('plus')}</button>
        </div>
      </div>`;
    }
    const type = i.kind === 'radio' ? 'radio' : 'checkbox';
    return `<label class="item-card">${info}<input type="${type}" name="${i.group}" data-item="${i.id}" ${n ? 'checked' : ''}></label>`;
  }

  function render() {
    // Перерисовка не должна сбрасывать фокус клавиатуры
    const focused = document.activeElement as HTMLElement | null;
    const { id, d, item } = focused && equipment.contains(focused) ? focused.dataset : ({} as DOMStringMap);

    const groups = [...new Set(ITEMS.map((i) => i.group))];
    equipment.innerHTML = groups
      .map(
        (g) => `<article class="panel gear" data-group="${g}">
          <header class="gear-head"><h3>${g}</h3><p>${GROUP_HINTS[g] ?? ''}</p></header>
          <div class="gear-body">${ITEMS.filter((i) => i.group === g).map(itemCard).join('')}</div>
        </article>`,
      )
      .join('');

    if (id) equipment.querySelector<HTMLElement>(`[data-id="${id}"][data-d="${d}"]`)?.focus({ preventScroll: true });
    if (item) equipment.querySelector<HTMLElement>(`[data-item="${item}"]`)?.focus({ preventScroll: true });

    const w = packWeight(config);
    packWeightEl.textContent = w.toFixed(2) + ' кг';
    packCalEl.textContent = fmt(packCalories(config));
    packNote.textContent =
      w > 13
        ? 'Коля готов к автономной экспедиции на Марс.'
        : w > 7
          ? 'Всё предусмотрел. Кроме веса рюкзака.'
          : w > 3
            ? 'Коля считает себя опытным туристом.'
            : 'Коля уверен, что ненадолго.';
  }

  equipment.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('button[data-id]') as HTMLButtonElement | null;
    if (!btn) return;
    const id = btn.dataset.id!;
    const d = Number(btn.dataset.d);
    const item = ITEMS.find((i) => i.id === id)!;
    config[id] = Math.max(0, Math.min(item.max ?? 99, (config[id] || 0) + d));
    render();
  });

  equipment.addEventListener('change', (e) => {
    const input = e.target as HTMLInputElement;
    if (!input.dataset.item) return;
    const id = input.dataset.item;
    const item = ITEMS.find((i) => i.id === id)!;
    if (item.kind === 'radio') {
      for (const it of ITEMS.filter((x) => x.group === item.group)) config[it.id] = 0;
    }
    config[id] = input.checked ? 1 : 0;
    render();
  });

  document.getElementById('presetAll')!.onclick = () => {
    config = takeAllPreset();
    render();
  };
  document.getElementById('presetLight')!.onclick = () => {
    config = lightPreset();
    render();
  };

  document.getElementById('startBtn')!.onclick = () => {
    const hour = Number((document.getElementById('startHour') as HTMLSelectElement).value);
    const seedRaw = (document.getElementById('seedInput') as HTMLInputElement).value.trim();
    const seed = seedRaw ? Number(seedRaw) || hash(seedRaw) : (Math.random() * 1e9) >>> 0;
    onStart(hour, { ...config }, seed);
  };

  render();
}

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
