import { mkdir, writeFile } from 'node:fs/promises';
import { avatarSvg, randomConfig, parts, layerSvg, palettes } from './v1/avatar.js';

const root = new URL('./v1/', import.meta.url);
for (const [group, variants] of Object.entries(parts)) {
  await mkdir(new URL(`layers/${group}/`, root), { recursive: true });
  for (const part of variants) await writeFile(new URL(`layers/${group}/${part.id}.svg`, root), layerSvg(group, part.id));
}
let seed = 71;
const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const examples = Array.from({ length: 24 }, () => randomConfig(random));
await writeFile(new URL('examples.json', root), JSON.stringify(examples, null, 2) + '\n');
const cells = examples.map((config, index) => `<g transform="translate(${4 + index % 6 * 40} ${4 + Math.floor(index / 6) * 40})">${avatarSvg(config).replace('viewBox="0 0 32 32"', 'width="32" height="32" viewBox="0 0 32 32"')}</g>`);
await writeFile(new URL('contact-sheet.svg', root), `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="640" viewBox="0 0 240 160"><rect width="240" height="160" fill="#f7f3eb"/>${cells.join('')}</svg>\n`);
await writeFile(new URL('manifest.json', root), JSON.stringify({ version: 1, grid: 32, layerOrder: ['body', 'head', 'hair', 'upper', 'lower'], parts: Object.fromEntries(Object.entries(parts).map(([group, variants]) => [group, variants.map(({id,name}) => ({id,name,file:`layers/${group}/${id}.svg`}))])), palettes }, null, 2) + '\n');
console.log('Exported 29 transparent layers, manifest and 24 example avatars.');
