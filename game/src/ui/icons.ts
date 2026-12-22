import type { AchievementId } from '../game/achievements';
import { ITEM_ICONS } from './itemIcons';

/** Единый набор 24×24, линия 2 px */
const ICONS: Record<string, string> = {
  ...ITEM_ICONS,

  // Действия и управление
  camera: '<path d="M3 8h4l2-3h6l2 3h4v11H3z"/><circle cx="12" cy="13" r="3.5"/>',
  hand: '<path d="M8 13V6a1.500 1.500 0 0 1 3 0v5-6.500a1.500 1.500 0 0 1 3 0V11 6a1.500 1.500 0 0 1 3 0v8c0 4-2 7-5.500 7-3 0-4.500-1.500-6-4.500L4 13c1-1.500 2.500-1 4 1"/>',
  pack: '<path d="M6 9c0-4 2-5 6-5s6 1 6 5v12H6zM9 4V2h6v2M6 12h12m-9 3h6v6M6 14H3v5h3m12-5h3v5h-3"/>',
  map: '<path d="m3 6 6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14m6-12v14"/>',
  share: '<path d="M3 13h5l2 2h4l2-2h5v7H3zM12 3v8M9 8l3 3 3-3"/>',
  call: '<path d="M3 10v4h4l9 5V5l-9 5zM19 9c1.500 1.500 1.500 4.500 0 6M8 15l1 6h3l-1-4"/>',
  award: '<circle cx="12" cy="9" r="6"/><path d="m8.500 14-1.500 7 5-3 5 3-1.500-7"/>',
  settings: '<path d="M4 7h9m4 0h3M4 17h3m4 0h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  restart: '<path d="M4 12a8 8 0 1 0 2.500-5.800M4 4v5h5"/>',
  more: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="4"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  journal: '<path d="M6 3h14v18H6zM3 7h5m-5 5h5m-5 5h5m3-9h5m-5 4h5"/>',
  left: '<path d="m15 5-7 7 7 7"/>',
  right: '<path d="m9 5 7 7-7 7"/>',
  target: '<circle cx="12" cy="12" r="7"/><path d="M12 2v5m0 10v5M2 12h5m10 0h5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14"/>',
  stand: '<circle cx="12" cy="4" r="2"/><path d="M12 8v6l-4 7m4-7 4 7M7 12l5-4 5 4"/>',
  talk: '<path d="M3 4h18v12H11l-5 5v-5H3zM8 9h8m-8 3h5"/>',

  // Показатели
  weight: '<path d="M6 9h12l3 12H3z"/><circle cx="12" cy="6" r="3"/>',
  people: '<circle cx="9" cy="8" r="3.500"/><path d="M3 20c0-8 12-8 12 0M15 5a3.500 3.500 0 0 1 0 6m2 3c3 0 4 3 4 6"/>',
  eye: '<path d="M2 12c5-8 15-8 20 0-5 8-15 8-20 0z"/><circle cx="12" cy="12" r="3"/>',
  energy: '<path d="M13 2 5 14h6l-1 8 9-13h-6z"/>',
  stamina: '<path d="M12 20C4 14 3 11 3 8.500a4.500 4.500 0 0 1 9-1 4.500 4.500 0 0 1 9 1C21 11 20 14 12 20zM7 11h3l1.500-2 2 4 1.500-2h2"/>',
  drop: '<path d="M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z"/>',
  wet: '<path d="M8 3c3 4 4 5.500 4 8a4 4 0 0 1-8 0c0-2.500 1-4 4-8zM17 11c2 3 3 4 3 6a3 3 0 0 1-6 0c0-2 1-3 3-6z"/>',
  rage: '<circle cx="12" cy="12" r="9"/><path d="m7.500 8.500 3 1.500m6-1.500-3 1.500m-5 6.500c2-2.500 5-2.500 7 0"/>',
  sanity: '<path d="M12 5c-2-3-6-1-6 2-3 1-3 5-1 6-1 3 1 6 4 5 1 2 3 1 3 0zM12 5c2-3 6-1 6 2 3 1 3 5 1 6 1 3-1 6-4 5-1 2-3 1-3 0z"/>',
  phone: '<path d="M7 2h10v20H7zm4 16h2"/>',
  fire: '<path d="M12 2c1 4 6 7 6 12a6 6 0 0 1-12 0c0-2 1-4 3-5 0 2 1 3 2 3 1-3-1-6 1-10z"/>',
  beaver: '<path d="M5 8c0-3 3-4 4-2 2-1 4-1 6 0 1-2 4-1 4 2 2 8-2 13-7 13S3 16 5 8zM9 11h.01M15 11h.01M10 17h4v4m-4-4v4m2-4v4"/>',
  cloud: '<path d="M7 15a4 4 0 0 1 0-8 5.500 5.500 0 0 1 10.500 1.500A3.300 3.300 0 0 1 17 15zM8 18l-1 3m6-3-1 3m6-3-1 3"/>',
  lock: '<path d="M5 11h14v10H5zM8 11V8a4 4 0 0 1 8 0v3"/>',
  alert: '<path d="M12 3 2 20h20zM12 10v4m0 3h.01"/>',

  // События
  mushroom: '<path d="M3 12c0-11 18-11 18 0zM9 12v6c0 4 6 4 6 0v-6"/>',
  star: '<path d="m12 3 2.700 6 6.300.6-4.800 4.300 1.400 6.300L12 17l-5.600 3.200 1.400-6.300L3 9.600 9.300 9z"/>',
  skull: '<path d="M5 17C1 8 6 3 12 3s11 5 7 14h-3v4H8v-4zM9 11h.01M15 11h.01M12 14v2"/>',
  boar: '<path d="M4 10 3 4l5 3h8l5-3-1 6c1 7-3 11-8 11S3 17 4 10zM8 11h.01M16 11h.01"/><ellipse cx="12" cy="16" rx="3.500" ry="2.500"/>',
  flag: '<path d="M5 22V3h15l-3 5 3 5H5"/>',
  spiral: '<path d="M12 12a2 2 0 0 1 2 2c0 2-2 3-4 3-3 0-5-2-5-5 0-4 3-7 7-7 5 0 8 3 8 8 0 3-1 5-3 7"/>',
  wind: '<path d="M3 9h11a3 3 0 1 0-3-3M3 13h15a3 3 0 1 1-3 3M3 17h8"/>',
};

export const ACHIEVEMENT_ICONS: Record<AchievementId, string> = {
  first_km: 'shoe1',
  gnaw_shot: 'camera',
  five_hundred: 'star',
  beaver_meet: 'beaver',
  fungi_five: 'mushroom',
  squirrel_dawn: 'nuts',
  reunite: 'people',
  zombie_pal: 'skull',
  boar_kick: 'boar',
  camp_champ: 'knife2',
  finish_line: 'flag',
  mind_blown: 'spiral',
  gas_crisis: 'wind',
  rain_hike: 'cloud',
  woodcutter: 'axe',
  call_echo: 'call',
};

export function icon(name: string): string {
  return `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] ?? ICONS.pack}</svg>`;
}

/** Подставляет SVG во все элементы с data-icon */
export function hydrateIcons(root: ParentNode = document) {
  root.querySelectorAll<HTMLElement>('[data-icon]').forEach((el) => {
    el.innerHTML = icon(el.dataset.icon!);
  });
}
