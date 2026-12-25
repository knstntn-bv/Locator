import type { AdminSession } from './session';

// Each session owns its locks. Old requests may finish but cannot unlock a new screen.
export function createActions({ signal }: AdminSession, message: HTMLElement) {
  const controls = new Set<(busy: boolean) => void>();
  let busy = false;
  let reading: AbortController | undefined;

  function update() {
    if (!signal.aborted) controls.forEach(render => render(busy || !!reading));
  }

  signal.addEventListener('abort', () => {
    reading?.abort();
    message.textContent = '';
    controls.clear();
  }, { once: true });

  async function run(action: () => Promise<void>, errorTarget = message) {
    if (busy || reading || signal.aborted) return;
    busy = true;
    update();
    if (errorTarget === message) message.textContent = 'Выполняется…';
    try {
      await action();
    } catch (error) {
      if (!signal.aborted) errorTarget.textContent = (error as Error).message;
    } finally {
      busy = false;
      update();
    }
  }

  // Filters may supersede a page read, but must never interrupt a write.
  async function read(action: (request: AbortSignal) => Promise<void>) {
    if (busy || signal.aborted) return;
    reading?.abort();
    const request = new AbortController();
    reading = request;
    update();
    try {
      await action(request.signal);
    } catch (error) {
      if (!request.signal.aborted) message.textContent = (error as Error).message;
    } finally {
      if (reading === request) {
        reading = undefined;
        update();
      }
    }
  }

  return {
    run, read, update, message,
    get busy() { return busy || !!reading || signal.aborted; },
    get writing() { return busy; },
    register(render: (busy: boolean) => void) {
      controls.add(render);
      render(busy || !!reading);
    },
  };
}

export type Actions = ReturnType<typeof createActions>;
