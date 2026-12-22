export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export function show(el: HTMLElement, on: boolean) {
  el.classList.toggle('hidden', !on);
}

/** updateHUD идёт каждый кадр: DOM трогаем только при реальном изменении */
export function setText(id: string, value: string) {
  const el = $(id);
  if (el.textContent !== value) el.textContent = value;
}

const lastHtml = new WeakMap<HTMLElement, string>();

export function setHtml(el: HTMLElement, html: string) {
  if (lastHtml.get(el) === html) return;
  lastHtml.set(el, html);
  el.innerHTML = html;
}

/** Своё окно вместо confirm(). Esc и кнопка отмены дают false */
export function askRestart(): Promise<boolean> {
  const dialog = $<HTMLDialogElement>('confirmDialog');
  if (dialog.open) return Promise.resolve(false);
  dialog.returnValue = 'cancel';
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok'), { once: true });
  });
}
