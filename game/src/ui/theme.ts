/** Компактная раскладка. Условие дублируется в styles/responsive*.css */
export const COMPACT_QUERY = '(max-width: 899.98px), (max-height: 560px)';

/** Цвета и шрифты для canvas (в CSS — styles/tokens.css) */
export const THEME = {
  bg: '#141a16',
  inset: '#101511',
  line: '#5b6c54',
  text: '#ece8d9',
  muted: '#aab39c',
  brass: '#d4a65a',
  goal: '#f0b84a',
  camp: '#4ec7c4',
  fontNum: "'IBM Plex Mono', Consolas, monospace",
} as const;
