interface Result { data: unknown; error: unknown }
export async function cleanupImageQueue(check: () => PromiseLike<Result>, invoke: () => PromiseLike<Result>): Promise<string | null> {
  try {
    const pending = await check();
    if (pending.error || typeof pending.data !== 'boolean') return 'Не удалось проверить очередь изображений.';
    if (!pending.data) return null;
    const result = await invoke();
    if (result.error) return 'Не удалось запустить очистку изображений; очередь сохранена до следующего удаления.';
    const data = result.data as { failed?: number; error?: string } | null;
    if (!data || data.error || typeof data.failed !== 'number') return 'Не удалось подтвердить результат очистки изображений; очередь будет проверена повторно.';
    return data.failed > 0 ? 'Часть очереди изображений не очищена; повторим при следующем удалении.' : null;
  } catch { return 'Не удалось завершить проверку или очистку изображений; повторим при следующем удалении.'; }
}
