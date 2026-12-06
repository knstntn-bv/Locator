import { createClient } from 'npm:@supabase/supabase-js@2';
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const reply = (data: unknown, status = 200) => Response.json(data, { status, headers: cors });
  if (request.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);
  const url = Deno.env.get('SUPABASE_URL')!;
  const authorization = request.headers.get('Authorization') ?? '';
  const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authorization } } });
  const identity = await caller.auth.getUser();
  if (identity.error || !identity.data.user) return reply({ error: 'Unauthorized' }, 401);
  const access = await caller.rpc('is_admin');
  if (access.error || access.data !== true) return reply({ error: 'Administrator access required' }, 403);
  const client = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const cutoff = new Date().toISOString();
  let after = '', deleted = 0, failed = 0;
  // Keyset pagination visits every eligible path once, including past failed jobs.
  while (true) {
    const { data: jobs, error } = await client.from('event_image_cleanup').select('path').lte('delete_after', cutoff).gt('path', after).order('path').limit(100);
    if (error) return reply({ error: 'Queue read failed', deleted, failed }, 500);
    if (!jobs?.length) break;
    for (const job of jobs) {
      after = job.path;
      try {
        const linked = await client.from('events').select('id').eq('image_path', job.path).limit(1);
        if (linked.error) { failed++; continue; }
        if (!linked.data?.length) {
          const result = await client.storage.from('event-images').remove([job.path]);
          if (result.error) { failed++; continue; }
          deleted++;
        }
        const done = await client.from('event_image_cleanup').delete().eq('path', job.path).lte('delete_after', cutoff);
        if (done.error) failed++;
      } catch { failed++; }
    }
  }
  return reply({ deleted, failed });
});
