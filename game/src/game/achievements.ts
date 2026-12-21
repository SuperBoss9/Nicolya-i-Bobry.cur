export type AchievementId =
  | 'first_km'
  | 'gnaw_shot'
  | 'five_hundred'
  | 'beaver_meet'
  | 'fungi_five'
  | 'squirrel_dawn'
  | 'reunite'
  | 'zombie_pal'
  | 'boar_kick'
  | 'camp_champ'
  | 'finish_line'
  | 'mind_blown'
  | 'gas_crisis'
  | 'rain_hike'
  | 'woodcutter'
  | 'call_echo';

export interface AchievementDef {
  id: AchievementId;
  icon: string;
  title: string;
  desc: string;
}

export const ACHIEVEMENTS: AchievementDef[] = [
  { id: 'first_km', icon: '🥾', title: 'Первый километр', desc: 'Пройти 1 км по лесу' },
  { id: 'gnaw_shot', icon: '📸', title: 'Бобровый репортёр', desc: 'Сфотографировать погрыз' },
  { id: 'five_hundred', icon: '⭐', title: 'Полтысячи', desc: 'Набрать 500 бобробаллов' },
  { id: 'beaver_meet', icon: '🦫', title: 'Живой бобр', desc: 'Встретить бобра у просеки' },
  { id: 'fungi_five', icon: '🍄', title: 'Грибник', desc: 'Съесть 5 грибов' },
  { id: 'squirrel_dawn', icon: '🐿️', title: 'Беличий час', desc: 'Увидеть белку на просеке' },
  { id: 'reunite', icon: '🤝', title: 'Никого не бросаем', desc: 'Вернуть потерявшегося спутника' },
  { id: 'zombie_pal', icon: '🧟', title: 'Турист-зомби', desc: 'Взять зомби в отряд' },
  { id: 'boar_kick', icon: '🐗', title: 'Не сегодня', desc: 'Отогнать атакующего кабана' },
  { id: 'camp_champ', icon: '🪓', title: 'Кривая лопата', desc: 'Победить главаря денисовцев' },
  { id: 'finish_line', icon: '🏁', title: 'Дошёл', desc: 'Добраться до человека в Гарсингах' },
  { id: 'mind_blown', icon: '🌀', title: 'Рассудок сдал', desc: 'Опустить рассудок до нуля' },
  { id: 'gas_crisis', icon: '💨', title: 'Концерт', desc: 'Получить несварение от грибов' },
  { id: 'rain_hike', icon: '🌧️', title: 'Мокрый поход', desc: 'Идти под дождём' },
  { id: 'woodcutter', icon: '🪓', title: 'Лесоруб', desc: 'Расчистить 10 завалов топором' },
  { id: 'call_echo', icon: '📢', title: 'Ау!', desc: 'Позвать потеряшек кличем' },
];

const STORAGE_KEY = 'pohod-achievements';

export function loadUnlocked(): Set<AchievementId> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw) as string[];
    return new Set(arr.filter((id): id is AchievementId => ACHIEVEMENTS.some((a) => a.id === id)));
  } catch {
    return new Set();
  }
}

export function saveUnlocked(set: Set<AchievementId>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...set]));
  } catch {
    /* среда без localStorage (тесты) */
  }
}

/** Новый поход — ачивки только за текущий забег */
export function resetUnlocked(): Set<AchievementId> {
  const empty = new Set<AchievementId>();
  saveUnlocked(empty);
  return empty;
}

export function achievementById(id: AchievementId): AchievementDef {
  return ACHIEVEMENTS.find((a) => a.id === id)!;
}
