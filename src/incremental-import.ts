import { parseEvents, type ImportedEvent } from './events-import.ts';
export type Patch = Partial<ImportedEvent>;
export interface ImportRecord { id: string; input: ImportedEvent }
export interface ImportSnapshot { revision: string; records: ImportRecord[] }
export type Choice = 'create' | 'skip' | `update:${string}`;
export interface Candidate { record: ImportRecord; exact: boolean }
export interface PlanRow { patch: Patch; candidates: Candidate[]; choice: Choice | ''; before?: ImportedEvent; after?: ImportedEvent; changes: string[]; error?: string }
export const identityFields = ['title', 'start_date', 'location_name', 'address'] as const;
export const normalizeIdentity = (value: unknown) => typeof value === 'string' ? value.normalize('NFKC').replace(/[«»“”„‟‘’]/g, '"').trim().replace(/\s+/g, ' ').toLowerCase() : '';
export function parseImportPatches(text: string): Patch[] {
  const parsed = parseEvents(text, true);
  const raw = JSON.parse(text) as Record<string, unknown>[];
  return parsed.map((item, index) => Object.fromEntries(Object.keys(raw[index]).filter(key => key !== 'organizer_id').map(key => [key, item[key as keyof ImportedEvent]])) as Patch);
}
export function matchImport(patch: Patch, existing: ImportedEvent): boolean | null {
  const title = normalizeIdentity(patch.title);
  if (!title || title !== normalizeIdentity(existing.title)) return null;
  const address = normalizeIdentity(patch.address), oldAddress = normalizeIdentity(existing.address);
  const location = normalizeIdentity(patch.location_name), oldLocation = normalizeIdentity(existing.location_name);
  if (address && oldAddress && address !== oldAddress) return null;
  if (location && oldLocation && location !== oldLocation) return null;
  if (!(address && oldAddress) && !(location && oldLocation)) return null;
  return Boolean(address && oldAddress && patch.start_date && patch.start_date === existing.start_date);
}
export function mergeImport(before: ImportedEvent, patch: Patch): ImportedEvent {
  const after = { ...before };
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'organizer_id') continue;
    if (identityFields.includes(key as typeof identityFields[number]) && key !== 'start_date' && normalizeIdentity(before[key as keyof ImportedEvent])) continue;
    Object.assign(after, { [key]: value });
  }
  return after;
}
export function newImport(patch: Patch): ImportedEvent {
  // Defaults apply only to new events, never to omitted fields of updates.
  return parseEvents(JSON.stringify([{ ...patch, organizer_id: null }]), true)[0];
}
function equivalent(a: unknown, b: unknown, key: string) {
  if (key.endsWith('_time') && typeof a === 'string' && typeof b === 'string') {
    const seconds = (value: string) => { const parts = value.split(':').map(Number); return parts[0] * 3600 + parts[1] * 60 + (parts[2] ?? 0); };
    return seconds(a) === seconds(b);
  }
  return a === b;
}
function validateMerged(value: ImportedEvent): string | undefined {
  const checked = { ...value };
  for (const key of ['start_time', 'end_time'] as const) if (checked[key]) checked[key] = checked[key]!.slice(0, 5);
  try {
    parseEvents(JSON.stringify([{ ...checked, end_time: null }]), true);
    parseEvents(JSON.stringify([{ ...checked, start_time: null }]), true);
    if (value.start_date && value.start_date === value.end_date && value.start_time && value.end_time) {
      const seconds = (time: string) => { const parts = time.split(':').map(Number); return parts[0] * 3600 + parts[1] * 60 + (parts[2] ?? 0); };
      if (seconds(value.end_time) <= seconds(value.start_time)) return 'Время окончания должно быть позже начала.';
    }
  } catch (error) { return (error as Error).message; }
}
export function buildImportPlan(patches: Patch[], snapshot: ImportSnapshot, choices: (Choice | '')[] = []): PlanRow[] {
  const records = snapshot.records.map(record => ({ ...record, input: { ...record.input } }));
  return patches.map((patch, index) => {
    const candidates = records.flatMap(record => { const exact = matchImport(patch, record.input); return exact === null ? [] : [{ record: { ...record, input: { ...record.input } }, exact }]; });
    const exact = candidates.filter(candidate => candidate.exact);
    let choice = choices[index] ?? (candidates.length === 0 ? 'create' : candidates.length === 1 && exact.length === 1 && !exact[0].record.id.startsWith('file:') ? `update:${exact[0].record.id}` : '');
    if (choice.startsWith('update:') && !candidates.some(candidate => `update:${candidate.record.id}` === choice)) choice = '';
    const target = choice.startsWith('update:') ? records.find(record => `update:${record.id}` === choice) : undefined;
    const before = target ? { ...target.input } : undefined;
    const after = choice === 'create' ? newImport(patch) : before ? mergeImport(before, patch) : undefined;
    const changes = after ? Object.keys(after).filter(key => !before || !equivalent(before[key as keyof ImportedEvent], after[key as keyof ImportedEvent], key)) : [];
    if (after) { if (target) target.input = after; else records.push({ id: `file:${index}`, input: after }); }
    return { patch, candidates, choice: choice as Choice | '', before, after, changes, error: after ? validateMerged(after) : undefined };
  });
}
