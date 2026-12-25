export const PAGE_SIZE = 500;

type Page<T> = {
  data: T[] | null;
  error: unknown;
  count?: number | null;
};

// The reader builds a fresh query for each inclusive range, with a stable,
// unique ordering. Offset pagination does not provide a database snapshot.
export async function collectPages<T>(
  size: number,
  read: (from: number, to: number, signal: AbortSignal) => PromiseLike<Page<T>>,
  signal: AbortSignal = new AbortController().signal,
): Promise<T[]> {
  if (!Number.isSafeInteger(size) || size < 1) throw new RangeError('Некорректный размер страницы.');
  const rows: T[] = [];
  let pageSize = size;
  for (;;) {
    signal.throwIfAborted();
    const from = rows.length;
    const { data, error, count } = await read(from, from + pageSize - 1, signal);
    signal.throwIfAborted();
    if (error) throw error;
    if (!data || data.length > pageSize) throw new Error('Некорректный ответ при загрузке страницы.');

    // Ask for an exact count on the first request only. A shorter first
    // response can mean a lower PostgREST limit instead of the final page.
    if (from === 0 && count != null && count > data.length && data.length < pageSize) {
      if (!data.length) throw new Error('Сервер не вернул доступные строки.');
      pageSize = data.length;
    }
    rows.push(...data);
    if (data.length < pageSize) return rows;
  }
}
