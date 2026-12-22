// Original modular pixel artwork. Coordinates are integers on a 32 × 32 grid.
// Every part uses the same face landmarks: eyes y=15, mouth y=22, jaw y=27–28.
export const version = 1;
const path = (d, fill) => `<path d="${d}" fill="${fill}" fill-rule="evenodd"/>`;
const rect = (x, y, w, h, fill) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`;
const ink = '#343039';
const white = '#fff4df';
const heads = [
  ['soft', 'Мягкий силуэт', 'M10 5H22V7H25V10H26V21H24V25H21V27H11V25H8V21H6V10H7V7H10Z'],
  ['square', 'Квадратный', 'M8 5H24V7H26V24H24V27H8V24H6V7H8Z'],
  ['round', 'Круглый', 'M11 5H21V6H24V9H26V21H24V25H21V27H11V25H8V21H6V9H8V6H11Z'],
  ['long', 'Вытянутый', 'M10 4H22V6H25V21H23V26H20V28H12V26H9V21H7V6H10Z'],
  ['angular', 'Угловатый', 'M10 5H22V7H25V20H24V24H22V26H19V28H13V26H10V24H8V20H7V7H10Z'],
];

export const parts = {
  head: heads.map(([id, name, silhouette]) => ({ id, name, draw: c =>
    rect(5, 12, 3, 6, c.skin) + rect(24, 12, 3, 6, c.skin) + rect(6, 14, 1, 3, c.shade) + rect(25, 14, 1, 3, c.shade)
    + path(silhouette, c.skin) + rect(10, 10, 2, 2, c.light)
    + rect(23, 11, 1, 8, c.shade) + rect(15, 17, 2, 2, c.shade)
  })),
  hair: [
    { id: 'crop', name: 'Короткая', draw: c => path('M7 6H10V4H23V6H25V12H23V8H20V9H17V7H10V11H7Z', c.hair) + rect(11, 5, 9, 1, c.hairLight) },
    { id: 'side', name: 'Набок', draw: c => path('M7 6H10V3H22V4H25V8H23V10H17V9H12V11H9V14H7Z', c.hair) + rect(11, 4, 9, 1, c.hairLight) + rect(10, 6, 6, 1, c.hairLight) },
    { id: 'bob', name: 'Каре', draw: c => path('M6 8H8V4H24V6H26V22H23V10H20V8H12V10H9V22H6Z', c.hair) + rect(10, 5, 11, 1, c.hairLight) + rect(7, 11, 1, 8, c.hairLight) },
    { id: 'curls', name: 'Кудри', draw: c => path('M5 8V5H8V3H12V2H17V3H22V4H25V7H27V12H24V10H21V8H18V9H14V7H11V10H8V12H5Z', c.hair) + rect(9, 4, 3, 2, c.hairLight) + rect(16, 3, 3, 2, c.hairLight) + rect(22, 6, 2, 2, c.hairLight) },
    { id: 'spikes', name: 'Ёжик', draw: c => path('M7 10V4H10V6H12V2H15V5H18V1H21V5H24V3H26V11H23V8H20V9H17V7H12V9H9V12H7Z', c.hair) + rect(13, 4, 1, 2, c.hairLight) + rect(19, 3, 1, 2, c.hairLight) },
    { id: 'bun', name: 'Пучок', draw: c => path('M12 1H20V3H22V5H24V7H25V13H23V9H20V8H12V9H9V13H7V7H9V5H11V3H12Z', c.hair) + rect(13, 2, 6, 1, c.hairLight) + rect(11, 6, 9, 1, c.hairLight) },
    { id: 'middle', name: 'Пробор', draw: c => path('M7 6H10V3H15V5H17V3H22V5H25V15H23V10H21V8H18V7H16V6H14V8H11V11H9V16H7Z', c.hair) + rect(11, 4, 3, 1, c.hairLight) + rect(19, 4, 3, 1, c.hairLight) },
    { id: 'bald', name: 'Без волос', draw: c => rect(12, 8, 6, 1, c.light) + rect(11, 9, 2, 1, c.light) },
  ],
  upper: [
    { id: 'calm', name: 'Спокойный взгляд', draw: c => rect(9, 12, 4, 1, c.hair) + rect(19, 12, 4, 1, c.hair) + eyes() },
    { id: 'bright', name: 'Открытый взгляд', draw: c => rect(9, 11, 4, 1, c.hair) + rect(19, 11, 4, 1, c.hair) + rect(9, 14, 4, 3, white) + rect(19, 14, 4, 3, white) + rect(11, 14, 2, 3, ink) + rect(19, 14, 2, 3, ink) },
    { id: 'smile', name: 'Улыбка глазами', draw: c => rect(9, 12, 4, 1, c.hair) + rect(19, 12, 4, 1, c.hair) + path('M9 16V14H13V16H12V15H10V16Z M19 16V14H23V16H22V15H20V16Z', ink) },
    { id: 'brows', name: 'Густые брови', draw: c => rect(8, 11, 6, 2, c.hair) + rect(18, 11, 6, 2, c.hair) + eyes() },
    { id: 'wink', name: 'Подмигивание', draw: c => rect(9, 12, 4, 1, c.hair) + rect(19, 12, 4, 1, c.hair) + rect(10, 14, 2, 3, ink) + rect(19, 15, 4, 1, ink) + rect(20, 14, 2, 1, ink) },
    { id: 'glasses', name: 'Прямые очки', draw: c => eyes() + path('M6 14H14V15H18V14H26V16H24V19H18V16H14V19H8V16H6Z M9 15V18H13V15Z M19 15V18H23V15Z', ink) + rect(9, 15, 2, 1, white) + rect(19, 15, 2, 1, white) },
    { id: 'round-glasses', name: 'Круглые очки', draw: c => eyes() + path('M9 13H13V14H14V15H18V14H19V13H23V14H24V18H23V19H19V18H18V16H14V18H13V19H9V18H8V15H6V14H8V14H9Z M9 15V17H10V18H12V17H13V15H12V14H10V15Z M19 15V17H20V18H22V17H23V15H22V14H20V15Z', ink) },
    { id: 'patch', name: 'Повязка на глаз', draw: c => rect(10, 14, 2, 3, ink) + rect(9, 12, 4, 1, c.hair) + path('M17 13H24V17H23V18H19V17H18V15H16V14H14V13H12V12H10V11H8V10H7V9H9V10H11V11H13V12H15V13Z', ink) + rect(20, 14, 2, 1, '#625365') },
  ],
  lower: [
    { id: 'smile', name: 'Улыбка', draw: () => path('M12 20H14V21H18V20H20V22H18V23H14V22H12Z', ink) },
    { id: 'quiet', name: 'Спокойный рот', draw: () => rect(13, 21, 6, 1, ink) },
    { id: 'grin', name: 'Широкая улыбка', draw: () => rect(12, 20, 8, 3, ink) + rect(13, 20, 6, 1, white) + rect(14, 22, 4, 1, '#d87778') },
    { id: 'oh', name: 'Удивление', draw: () => rect(14, 20, 4, 4, ink) + rect(15, 21, 2, 1, '#aa5c66') },
    { id: 'mustache', name: 'Усы', draw: c => path('M11 19H15V18H17V19H21V21H18V20H17V21H15V20H14V21H11Z', c.hair) + rect(14, 22, 4, 1, ink) },
    { id: 'beard', name: 'Борода', draw: c => path('M9 19H11V21H13V20H19V21H21V19H23V23H21V25H19V26H13V25H11V23H9Z', c.hair) + rect(14, 21, 4, 1, c.skin) + rect(13, 24, 6, 1, c.hairLight) },
    { id: 'goatee', name: 'Эспаньолка', draw: c => rect(12, 19, 3, 1, c.hair) + rect(17, 19, 3, 1, c.hair) + rect(14, 21, 4, 1, ink) + path('M14 23H18V25H17V26H15V25H14Z', c.hair) },
    { id: 'stubble', name: 'Щетина', draw: c => rect(13, 21, 6, 1, ink) + [[10,20],[11,22],[13,24],[16,23],[19,24],[21,22],[22,20]].map(([x,y])=>rect(x,y,1,1,c.hair)).join('') },
  ].map(part => ({ ...part, draw: c => `<g transform="translate(0 1)">${part.draw(c)}</g>` })),
};

function eyes() { return rect(10, 14, 2, 3, ink) + rect(20, 14, 2, 3, ink) + rect(10, 14, 1, 1, white) + rect(20, 14, 1, 1, white); }

export const palettes = {
  skin: [
    { skin:'#f4d0ad', shade:'#dca07c', light:'#ffe5c7' },
    { skin:'#dfad82', shade:'#bd805e', light:'#f3c9a0' },
    { skin:'#ba805d', shade:'#92543f', light:'#d69a72' },
    { skin:'#925d48', shade:'#704033', light:'#b27a57' },
    { skin:'#714936', shade:'#52312b', light:'#936248' },
    { skin:'#e8bbab', shade:'#c58a81', light:'#fbd6c4' },
  ],
  hair: [
    { hair:'#43333a', hairLight:'#6a4850' },
    { hair:'#704536', hairLight:'#9f6747' },
    { hair:'#bd713b', hairLight:'#e99f52' },
    { hair:'#dfbc70', hairLight:'#f7dc9e' },
    { hair:'#8a8791', hairLight:'#c7c3c4' },
    { hair:'#5b537c', hairLight:'#8f83ae' },
  ],
  background: ['#c5dcd5','#e7c9a9','#c9cde4','#e8c1be','#d5d9ad','#b9d5e5'],
  shirt: ['#397f79','#b65951','#526f9d','#a17d45','#76618b','#ece1c7'],
};

export function randomConfig(random = Math.random) {
  const pick = array => array[Math.floor(random() * array.length)];
  return { version, ...Object.fromEntries(Object.entries(parts).map(([key, variants]) => [key === 'hair' ? 'hairstyle' : key, pick(variants).id])),
    ...Object.fromEntries(Object.entries(palettes).map(([key, variants]) => [key === 'hair' ? 'hairColor' : key, Math.floor(random() * variants.length)])) };
}

export function avatarSvg(config, { background = true } = {}) {
  if (config.version !== version) throw new Error('Unsupported userpic version');
  const colors = {};
  for (const [key, values] of Object.entries(palettes)) {
    const index = config[key === 'hair' ? 'hairColor' : key];
    if (!Number.isInteger(index) || index < 0 || index >= values.length) throw new Error(`Unknown palette: ${key}`);
    if (key === 'skin' || key === 'hair') Object.assign(colors, values[index]);
  }
  const body = rect(12, 24, 8, 5, colors.shade)
    + path('M9 27H12V26H20V27H23V29H26V32H6V29H9Z', ink)
    + path('M9 29H13V28H19V29H23V32H9Z', palettes.shirt[config.shirt])
    + rect(14, 28, 4, 1, white);
  const layers = Object.entries(parts).map(([key, variants]) => {
    const variant = variants.find(value => value.id === config[key === 'hair' ? 'hairstyle' : key]);
    if (!variant) throw new Error(`Unknown part: ${key}`);
    return `<g data-part="${key}" data-variant="${variant.id}">${variant.draw(colors)}</g>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" shape-rendering="crispEdges" role="img" aria-label="Пиксельный юзерпик">${background ? rect(0,0,32,32,palettes.background[config.background]) : ''}${body}${layers.join('')}</svg>`;
}

export function layerSvg(group, id, skin = 0, hair = 0) {
  const part = parts[group]?.find(value => value.id === id);
  if (!part || !palettes.skin[skin] || !palettes.hair[hair]) throw new Error('Unknown layer');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" shape-rendering="crispEdges">${part.draw({...palettes.skin[skin], ...palettes.hair[hair]})}</svg>`;
}
