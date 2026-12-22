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

- [Oswald](https://fonts.google.com/specimen/Oswald) — OFL 1.1
- [IBM Plex Sans и IBM Plex Mono](https://github.com/IBM/plex) — OFL 1.1

Файлы WOFF2 из пакетов Fontsource и тексты лицензий лежат в `public/fonts/`.

## Иконки

SVG-иконки интерфейса в `src/ui/icons.ts` и `src/ui/itemIcons.ts` нарисованы для проекта.

## Аудио

Реплики Коли в `public/audio/voice/` сгенерированы локально через Piper с русской моделью `ru_RU-denis-medium`. В карточке модели для обучающего набора указана лицензия CC0. [Карточка модели](https://huggingface.co/rhasspy/piper-voices/blob/main/ru/ru_RU/denis/medium/MODEL_CARD)

Финальная реплика человека в Гарсингах сгенерирована локально голосом Microsoft Pavel из Windows Speech OneCore.

Эффекты и окружение в `public/audio/sfx/` синтезированы собственным скриптом `scripts/gen_sfx.py`. Сторонние аудиозаписи для них не использованы.

## Графика

Все модели и материалы — процедурная геометрия Three.js (конусы, сферы, капсулы) и собственные цвета/материалы. Сторонние 3D-ассеты не используются.
