import { icon } from './ui';

export type ToastType = 'info' | 'success' | 'warning' | 'error';

let host: HTMLDivElement | undefined;
const active = new Map<string, { element: HTMLElement; restart: () => void }>();

/** Brief feedback without moving focus; errors stay visible longer. */
export function showToast(message: string, { type = 'info' }: { type?: ToastType } = {}) {
  // A popover outside a modal remains inert despite being visually on top.
  // Keep the notification inside the active dialog so it can be read and closed.
  const parent = Array.from(document.querySelectorAll('dialog[open]')).at(-1) ?? document.body;
  if (host && host.parentElement !== parent) {
    host.hidePopover?.();
    parent.append(host);
    if (active.size) host.showPopover?.();
  }
  const key = `${type}:${message}`;
  const existing = active.get(key);
  if (existing) { existing.restart(); return; }
  if (!host) {
    host = document.createElement('div');
    host.className = 'toast-region';
    host.setAttribute('popover', 'manual');
    host.setAttribute('aria-label', 'Уведомления');
    parent.append(host);
  }
  const element = document.createElement('div');
  element.className = `toast toast-${type}`;
  const text = document.createElement('span');
  text.className = 'toast-text';
  text.setAttribute('role', type === 'error' ? 'alert' : 'status');
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'toast-close';
  close.textContent = '×';
  close.setAttribute('aria-label', 'Закрыть уведомление');
  const symbols = { info: 'info', success: 'check', warning: 'warning', error: 'error' } as const;
  element.append(icon(symbols[type]));
  element.append(text, close);
  let timer: ReturnType<typeof setTimeout>;
  const dismiss = () => {
    clearTimeout(timer);
    active.delete(key);
    element.remove();
    if (!active.size) host?.hidePopover?.();
  };
  const restart = () => {
    clearTimeout(timer);
    timer = setTimeout(dismiss, type === 'error' ? 10000 : 5000);
  };
  close.addEventListener('click', dismiss);
  element.addEventListener('pointerenter', () => clearTimeout(timer));
  element.addEventListener('pointerleave', restart);
  element.addEventListener('focusin', () => clearTimeout(timer));
  element.addEventListener('focusout', restart);
  if (active.size >= 3) active.values().next().value?.element.querySelector('button')?.click();
  active.set(key, { element, restart });
  host.append(element);
  // Manual popovers appear above modal dialogs without taking keyboard focus.
  host.hidePopover?.();
  host.showPopover?.();
  text.textContent = message;
  restart();
}
