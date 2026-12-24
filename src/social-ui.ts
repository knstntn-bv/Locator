import { attachAvatar } from './avatar-images';

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  return node;
}
export function button(text: string, action: () => void, cls = '') {
  const b = el('button', cls, text);
  b.type = 'button';
  b.onclick = action;
  return b;
}
export function avatar(name: string) {
  const a = el('span', 'people-avatar', name.slice(0, 1).toUpperCase());
  a.setAttribute('aria-hidden', 'true');
  attachAvatar(a,name);
  return a;
}

export const audienceLabels = { self:'Только я', friends:'Друзья', all:'Все', participants:'Участники события' };
export type Audience = keyof typeof audienceLabels;
