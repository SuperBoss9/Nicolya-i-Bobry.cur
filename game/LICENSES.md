# Лицензии и источники

## Код игры

Исходный код проекта «Поход к бобрам» в каталоге `game/` — собственная реализация по ТЗ.

Прототип `pohod_k_bobram_v0.8.html` использован только как референс механик и баланса; код не копировался дословно.

## Зависимости

| Пакет | Лицензия | Назначение |
|---|---|---|
| [three](https://threejs.org/) | MIT | 3D-рендер |
| [vite](https://vitejs.dev/) | MIT | Сборка / dev-server |
| [typescript](https://www.typescriptlang.org/) | Apache-2.0 | Типизация |
| [vitest](https://vitest.dev/) | MIT | Тесты |

## Шрифты

- [Manrope](https://fonts.google.com/specimen/Manrope) — OFL
- [IBM Plex Sans](https://fonts.google.com/specimen/IBM+Plex+Sans) — OFL  
  Подключаются через Google Fonts CDN в `src/styles/main.css`. Для полностью офлайн-режима скачайте файлы локально и замените `@import`.

## Аудио

Реплики в `public/audio/voice/*.wav` сгенерированы локально через Windows Speech API (`Microsoft Irina Desktop`, ru-RU). Это синтез, не запись голоса конкретного человека. Файлы можно заменить своими записями с той же схемой имён.

Процедурные шаги/SFX создаются в рантайме через Web Audio API (шум + фильтры) — отдельных сторонних сэмплов нет.

## Графика

Все модели и материалы — процедурная геометрия Three.js (конусы, сферы, капсулы) и собственные цвета/материалы. Сторонние 3D-ассеты не используются.
