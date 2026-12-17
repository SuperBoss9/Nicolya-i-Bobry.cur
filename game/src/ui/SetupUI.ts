import {
  ITEMS,
  randomStarterInventory,
  takeAllPreset,
  lightPreset,
  packWeight,
  packCalories,
  type Inventory,
} from '../game/items';
import { fmt } from '../utils/math';

const GROUP_META: Record<string, { icon: string; hint: string }> = {
  Провизия: { icon: '🍫', hint: 'Еда и вода в рюкзаке' },
  Ножи: { icon: '🗡️', hint: 'Один вариант на выбор' },
  Обувь: { icon: '🥾', hint: 'Один вариант на выбор' },
  Одежда: { icon: '🧥', hint: 'Можно комбинировать' },
  Снаряжение: { icon: '⛺', hint: 'Инструменты похода' },
};

const FOOD_ICONS: Record<string, string> = {
  snickers: '🍫',
  stew: '🥫',
  nuts: '🥜',
  water: '💧',
};

export function createSetupUI(onStart: (hour: number, inv: Inventory, seed: number) => void) {
  // При первом открытии сборов — случайный набор; дальше только руками / пресеты
  let config = randomStarterInventory();
  const equipment = document.getElementById('equipment')!;
  const packWeightEl = document.getElementById('packWeight')!;
  const packCalEl = document.getElementById('packCal')!;
  const packNote = document.getElementById('packNote')!;

  function render() {
    const groups = [...new Set(ITEMS.map((i) => i.group))];
    equipment.innerHTML = groups
      .map((g) => {
        const meta = GROUP_META[g] || { icon: '📦', hint: '' };
        let body = '';
        if (g === 'Провизия') {
          const rows = ITEMS.filter((i) => i.group === g)
            .map((i) => {
              const k = (i as { k?: number }).k;
              return `<tr>
                <td><span class="food-ico">${FOOD_ICONS[i.id] || '📦'}</span></td>
                <td><b>${i.name}</b><small>${i.desc}</small></td>
                <td>${Math.round(i.w * 1000)} г</td>
                <td>${k ? k + ' ккал' : '—'}</td>
                <td class="qty"><button type="button" class="small" data-id="${i.id}" data-d="-1">−</button><b>${config[i.id] || 0}</b><button type="button" class="small" data-id="${i.id}" data-d="1">+</button></td>
              </tr>`;
            })
            .join('');
          body = `<table class="food-table">
            <thead><tr><th></th><th>Продукт</th><th>Масса</th><th>Энергия</th><th>Кол-во</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>`;
        } else {
          body = ITEMS.filter((i) => i.group === g)
            .map((i) => {
              const desc = `<div class="desc"><b>${i.name}</b><small>${Math.round(i.w * 1000)} г · ${
                (i as { k?: number }).k ? (i as { k?: number }).k + ' ккал · ' : ''
              }${i.desc}</small></div>`;
              if (i.kind === 'qty') {
                return `<div class="option">${desc}<div class="qty"><button type="button" class="small" data-id="${i.id}" data-d="-1">−</button><b>${config[i.id] || 0}</b><button type="button" class="small" data-id="${i.id}" data-d="1">+</button></div></div>`;
              }
              const type = i.kind === 'radio' ? 'radio' : 'checkbox';
              const checked = config[i.id] ? 'checked' : '';
              return `<div class="option">${desc}<input aria-label="${i.name}" type="${type}" name="${i.group}" data-item="${i.id}" ${checked}></div>`;
            })
            .join('');
        }
        const slug = g.toLowerCase().replace(/\s+/g, '-');
        return `<article class="island island-gear island-${slug}" data-group="${g}">
          <header class="island-head">
            <span class="island-icon" aria-hidden="true">${meta.icon}</span>
            <div>
              <h3>${g}</h3>
              ${meta.hint ? `<p class="island-hint">${meta.hint}</p>` : ''}
            </div>
          </header>
          <div class="island-body">${body}</div>
        </article>`;
      })
      .join('');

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
      config[id] = input.checked ? 1 : 0;
    } else {
      config[id] = input.checked ? 1 : 0;
    }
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
