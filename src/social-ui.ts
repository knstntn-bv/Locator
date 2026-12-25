import { attachAvatar } from './avatar-images';

import { el } from './ui';
export { el, button } from './ui';

export function avatar(name: string) {
  const a = el('span', 'people-avatar', name.slice(0, 1).toUpperCase());
  a.setAttribute('aria-hidden', 'true');
  attachAvatar(a,name);
  return a;
}

export const audienceLabels = { self:'Только я', friends:'Друзья', all:'Все', participants:'Участники события' };
export type Audience = keyof typeof audienceLabels;
