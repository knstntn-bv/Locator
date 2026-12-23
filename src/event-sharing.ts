export function eventLink(base: string, id: string): string {
  const url = new URL(base);
  url.search = ''; url.hash = '';
  url.searchParams.set('event', id);
  return url.href;
}
export function validEventId(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}
