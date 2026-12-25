let session: { user: { id: string; email: string } } | null = null;
const listeners: ((event: string, session: unknown) => void)[] = [];
export const calls: { action: string; values: unknown }[] = [];
const category = { id: '00000000-0000-4000-8000-000000000100', name: 'Событие' };
const event = {
  id: 'fixture-event', title: 'Прогулка по городу', description: 'Тестовое событие. Данные не отправляются в Supabase.',
  category_id: category.id, category, visibility: 'public', event_kind: 'personal', organizer_id: 'fixture-user', creator_id: 'fixture-user',
  start_date: '2026-12-22', end_date: '2026-12-22', timezone: 'Europe/Moscow',
  starts_at: '2026-12-22T15:00:00Z', ends_at: '2026-12-22T17:00:00Z',
  location_name: 'Набережная', address: 'Москва', latitude: 55.75, longitude: 37.61,
  cost: 'Бесплатно', website_url: null, registration_url: null, is_draft: false, pending_times: {},
};
export function setFixtureSession(signedIn: boolean, id = 'fixture-user') {
  session = signedIn ? { user: { id, email: 'demo@example.test' } } : null;
  listeners.forEach(callback => callback(signedIn ? 'SIGNED_IN' : 'SIGNED_OUT', session));
}
export const loadCategories = async () => [category];
export const loadEvents = async () => [event];
export const client = {
  auth: {
    getSession: async () => ({ data: { session }, error: null }),
    onAuthStateChange(callback: (event: string, session: unknown) => void) { listeners.push(callback); setTimeout(() => callback('INITIAL_SESSION', session), 0); return { data: { subscription: { unsubscribe() { const i=listeners.indexOf(callback); if(i>=0) listeners.splice(i,1); } } } }; },
    async signInWithPassword(values: { email: string }) {
      calls.push({ action: 'login', values });
      if (values.email === 'fail@example.test') return { data: { session: null }, error: { code: 'invalid_credentials' } };
      setFixtureSession(true); return { data: { session }, error: null };
    },
    async signUp(values: unknown) { calls.push({ action: 'register', values }); return { data: { session: null }, error: null }; },
    async signOut() { setFixtureSession(false); return { error: null }; },
  },
  async rpc(action: string, values: unknown) {
    calls.push({ action, values });
    return { data: action === 'current_user_id' ? 'fixture-user' : action === 'current_user_role' ? 'user' : null, error: null };
  },
  from(table: string) {
    const query = {
      abortSignal(signal: AbortSignal) { signal.throwIfAborted(); return query; },
      select() { return query; }, eq() { return query; }, order() { return query; }, range() { return query; }, returns() { return query; },
      async maybeSingle() { return { data: table === 'event_chats' ? { url: 'https://example.org/chat' } : null, error: null }; },
      delete() { return query; },
      upsert(values: unknown) { calls.push({ action: 'favorite', values }); return query; },
      then(resolve: (result: unknown) => unknown) { return Promise.resolve({ data: table === 'events' ? [event] : [], error: null }).then(resolve); },
    }; return query;
  },
};
