import * as original from '../../src/events.ts?fixture';
import * as social from './backend.ts';

const source = location.pathname.startsWith('/tests/ui/') ? social : original;
export const { client, loadCategories } = source;
export async function loadEvents(...args: Parameters<typeof original.loadEvents>) {
  const start = performance.now();
  const data = await source.loadEvents(...args);
  performance.measure('loadEvents', { start });
  return data;
}
