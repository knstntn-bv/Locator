interface CategoryAppearance { color: string; icon: string }
// 24×24 line icons share a stroke weight and optical size inside the white badge.
export const categoryAppearances: Record<string, CategoryAppearance> = {
  'выставка': { color: '#8B5AC2', icon: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8" cy="9" r="1.5"/><path d="m4 18 5-5 3 3 4-6 4 8"/>' },
  'игра': { color: '#2878CC', icon: '<rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="8" cy="8" r=".8" fill="currentColor"/><circle cx="16" cy="8" r=".8" fill="currentColor"/><circle cx="12" cy="12" r=".8" fill="currentColor"/><circle cx="8" cy="16" r=".8" fill="currentColor"/><circle cx="16" cy="16" r=".8" fill="currentColor"/>' },
  'квиз': { color: '#C58A14', icon: '<path d="M8 8a4 4 0 0 1 8 0c0 3-4 3-4 6"/><circle cx="12" cy="18" r=".8" fill="currentColor"/>' },
  'кинопоказ': { color: '#5353B8', icon: '<rect x="3" y="9" width="18" height="11" rx="2"/><path d="m3 9-1-4 17-3 1 4-17 3m3-4 3 3m3-4 3 3"/><path d="m10 12 5 2.5-5 2.5z" fill="currentColor" stroke="none"/>' },
  'концерт': { color: '#D83C7B', icon: '<path d="M9 17V6l11-2v11M9 10l11-2"/><ellipse cx="6" cy="18" rx="3" ry="2"/><ellipse cx="17" cy="16" rx="3" ry="2"/>' },
  'митап': { color: '#13899A', icon: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2m1-15a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 4v2"/>' },
  'событие': { color: '#64748B', icon: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 11h18m-14 4h3m4 0h3m-10 3h3"/>' },
  'спектакль': { color: '#B84244', icon: '<path d="M3 5q5-3 10 0v5c0 4-3 6-5 7-2-1-5-3-5-7zm11 4q4-1 7 1v5c0 3-2 5-4 6-2-1-4-3-4-6"/><path d="M6 8h1m3 0h1m-5 4q2 2 4 0m6 0h1m2 0h1m-4 5q2-2 4 0"/>' },
  'фестиваль': { color: '#E07826', icon: '<path d="M2 5q10 5 20 0M3 6l2 5 4-3m1 0 2 6 3-6m1-1 3 4 2-5M4 21l8-10 8 10zm8-10v10"/>' },
  'ярмарка': { color: '#348D57', icon: '<path d="m4 4-2 6h20l-2-6zM4 13v8h16v-8M8 21v-6h5v6M7 4l-1 6m6-6v6m5-6 1 6"/><path d="M2 10v1a2.5 2.5 0 0 0 5 0 2.5 2.5 0 0 0 5 0 2.5 2.5 0 0 0 5 0 2.5 2.5 0 0 0 5 0v-1"/>' },
};
export function categoryAppearance(name?: string | null): CategoryAppearance {
  const key = name?.trim().toLowerCase();
  if (!key) return categoryAppearances['событие'];
  if (Object.hasOwn(categoryAppearances, key)) return categoryAppearances[key];
  // New custom categories get a stable color and a generic event symbol.
  const hue = [...key].reduce((hash, character) => (hash * 31 + character.charCodeAt(0)) >>> 0, 0) % 360;
  return { color: `hsl(${hue} 52% 43%)`, icon: categoryAppearances['событие'].icon };
}
export const pinOutline = 'M22 1C10.4 1 1 10.4 1 22c0 14 21 33 21 33s21-19 21-33C43 10.4 33.6 1 22 1Z';

export function categoryPinSvg(name?: string | null): string {
  const { color, icon } = categoryAppearance(name);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="44" height="56" viewBox="0 0 44 56" aria-hidden="true" focusable="false"><path d="${pinOutline}" fill="${color}" stroke="#fff" stroke-width="1.5"/><circle cx="22" cy="22" r="15.5" fill="#fff"/><g transform="translate(10 10)" fill="none" stroke="${color}" color="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${icon}</g></svg>`;
}
export function createCategoryMarker(title: string, category?: string | null): HTMLElement {
  const element = document.createElement('div'); element.className = 'event-marker';
  element.innerHTML = categoryPinSvg(category);
  element.setAttribute('aria-label', `${title} — ${category || 'Событие'}`);
  element.title = `${category || 'Событие'} · ${title}`;
  return element;
}
