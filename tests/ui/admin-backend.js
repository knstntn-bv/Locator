// In-memory responses for admin.html and the offline map. No network fallback.
import { DEFAULT_CATEGORY_ID } from '../../src/events-import.ts';

const params = new URLSearchParams(location.search);
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const users = ['admin','curator','user'].map((role, i) => ({
  id: id(i+1), auth_user_id: id(i+1), role, name: role, email: role+'@example.test',
  created_at: '2026-01-01T00:00:00Z',
}));
const categories = [{ id: DEFAULT_CATEGORY_ID, name: 'Событие' }];
if(params.get('markers')==='clusters') categories.push({id:'concert',name:'Концерт'});
const map = !location.pathname.endsWith('admin.html');
let current = map ? null : users.find(u => u.role === (params.get('role') ?? 'admin'));
let serial = 1000;
const day = map ? new Intl.DateTimeFormat('sv-SE').format(new Date()) : '2026-12-25';
function sample(i) {
  const draft = i % 25 === 24;
  return {
    id: id(++serial), title: i === 1 ? 'Длинное название '.repeat(10) : 'Событие '+i,
    creator_id: users[i%2].id, organizer_id: users[(i+1)%2].id,
    event_kind: 'general', visibility: i%7 === 6 ? 'creator' : 'public',
    category_id: DEFAULT_CATEGORY_ID, description: '', is_draft: draft, pending_times: {},
    start_date: draft ? null : day, end_date: draft ? null : day,
    timezone: i%2 ? 'Asia/Tokyo' : 'Europe/Moscow', starts_at: null, ends_at: null,
    location_name: 'Парк', latitude: 55.73+(i%20)/500, longitude: 37.56+(i%47)/500,
    cost: null, address: null, image_path: null, website_url: null, registration_url: null,
  };
}
const events = Array.from({length: Number(params.get('size') ?? 12)}, (_,i)=>sample(i));
const listeners = new Set();
const session = () => current ? { user: { id: current.id, email: current.email } } : null;
let failure, gate;
let revision = 1;
export const fixture = {
  calls: [], events,
  pendingImages: false,
  changeRevision() { revision++; },
  role(role) {
    current = users.find(user => user.role === role);
    listeners.forEach(fn => fn(current ? 'SIGNED_IN' : 'SIGNED_OUT', session()));
  },
  fail(action) { failure = action; },
  hold(action) {
    const {promise, resolve} = Promise.withResolvers();
    gate = {action, promise};
    return resolve;
  },
};

async function request(action, args, execute) {
  const start = performance.now();
  const log = { action, args, role: current?.role, rows: 0, bytes: 0 };
  fixture.calls.push(log);
  if (action === 'apply_event_import' && args.expected_revision !== 'v'+revision) {
    log.failed = true;
    return {data:null,error:{code:'40001',message:'revision conflict'}};
  }
  if (failure === action) {
    failure = undefined;
    log.failed = true;
    return { data: null, error: new Error('fixture: '+action) };
  }
  const data = structuredClone(execute());
  if (action==='events.select' && Array.isArray(data)) log.creators=[...new Set(data.map(row=>row.creator_id))];
  log.rows = Array.isArray(data) ? data.length : 0;
  log.bytes = new TextEncoder().encode(JSON.stringify(data)).length;
  if (gate?.action === action) {
    const pending = gate.promise;
    gate = undefined;
    log.waiting = true;
    await pending;
    log.waiting = false;
  }
  log.ms = performance.now()-start;
  return { data, error: null };
}

function from(table) {
  const rows = {events, categories, users, user_subscriptions: [], event_favorites: [], admin_list_users: users}[table];
  if (!rows) throw Error('Unsupported table '+table);
  let method = 'select', fields = '*', single = false, insert, signal;
  const filters = [], order = [];
  let range = [0, Infinity];
  const query = {
    select(value = '*') { fields = value; return this; },
    upsert(value) { method = 'upsert'; insert = value; return this; },
    insert(value) { method = 'insert'; insert = value; return this; },
    delete() { method = 'delete'; return this; },
    single() { single = true; return this; },
    maybeSingle() { single = true; return this; },
    ilike(key,value) { filters.push([key,'ilike',value]); return this; },
    not(key,op,value) { filters.push([key,'not.'+op,value]); return this; },
    eq(key,value) { filters.push([key,'eq',value]); return this; },
    gte(key,value) { filters.push([key,'gte',value]); return this; },
    lte(key,value) { filters.push([key,'lte',value]); return this; },
    order(key) { order.push(key); return this; },
    range(a,b) { range = [a,b]; return this; },
    returns() { return this; },
    abortSignal(request) { request.throwIfAborted(); signal=request; return this; },
    then(resolve,reject) {
      const action = table==='admin_list_users' ? table : table+'.'+method;
      return request(action, {range,filters,fields,insert,order,signal}, () => {
        if (insert) { rows.push({...insert,id:id(++serial)}); return null; }
        const selected = rows.filter(row => filters.every(([key,op,value]) => {
          const field = key === 'in_event_audience' ? row.visibility === 'public' || (row.visibility === 'invite' && row.invited === current?.id && !!current) : row[key];
          if (op==='not.is') return field!==value;
          if (op==='ilike') return field?.toLowerCase().includes(value.slice(1,-1).replace(/\\(.)/g,'$1').toLowerCase());
          if (field==null && op!=='eq') return false;
          return op === 'eq' ? field === value : op === 'gte' ? field >= value : field <= value;
        })).sort((a,b) => {
          for (const key of order) {
            if (a[key] !== b[key]) return a[key] == null || (b[key] != null && a[key] > b[key]) ? 1 : -1;
          }
          return 0;
        }).slice(range[0],range[1]+1);
        if (method === 'delete') selected.forEach(row=>{
          if (table==='categories') {
            for (const event of events) if (event.category_id===row.id) event.category_id=DEFAULT_CATEGORY_ID;
          }
          rows.splice(rows.indexOf(row),1);
        });
        const result = fields === '*' ? selected : selected.map(row =>
          Object.fromEntries(fields.split(',').map(key => key.startsWith('category:')
            ? ['category', {name: categories.find(c=>c.id===row.category_id)?.name}] : [key,row[key]])));
        return single ? result[0] : result;
      }).then(resolve,reject);
    },
  };
  return query;
}

let mine = null;
const rpc = {
  current_user_id: () => current.id,
  current_user_role: () => current.role,
  social_inbox: () => ({unread:0,incoming:0}),
  profile_avatars: () => [],
  people_with_plans: () => [{name:'curator',id:users[1].id,relation:'none'}],
  plan_page: () => [],
  organized_events: () => [],
  going_summary: () => ({mine,total:0,names:[]}),
  set_going: args => mine = {audience:args.audience_value,comment:args.comment_text},
  event_organizer_name: () => 'curator',
  shared_event({event_id}) {
    const event = events.find(row=>row.id===event_id);
    if (!event) return {status:'unavailable'};
    if (event.visibility!=='public' && current?.id!==event.creator_id) return {status:'private'};
    return {status:'available',event};
  },
  admin_set_user_role({target_id,new_role}) {
    users.find(user=>user.id===target_id).role = new_role;
    return null;
  },
  has_pending_image_cleanup: () => fixture.pendingImages,
  reserve_event_image: () => null,
  save_local_events({items,event_id}) {
    const row = event_id ? events.find(event=>event.id===event_id) : sample(0);
    Object.assign(row, items[0], {is_draft: !items[0].start_date});
    if (!event_id) events.push(row);
    return row.id;
  },
  clear_all_events() { events.length = 0; return null; },
  event_import_snapshot: () => ({
    revision:'v'+revision,
    records:events.map(({id,creator_id,event_kind,visibility,starts_at,ends_at,is_draft,pending_times,image_path,...input}) =>
      ({id,input:{start_time:null,end_time:null,...input}})),
  }),
  apply_event_import({operations}) {
    const result = {created:0,updated:0,unchanged:0,skipped:0};
    for (const op of operations) {
      if (op.action === 'skip') result.skipped++;
      else if (op.action === 'create') {
        events.push({...sample(0), start_date:null,end_date:null,is_draft:true, ...op.patch});
        result.created++;
      } else {
        Object.assign(events.find(event=>event.id===op.target),op.patch);
        result.updated++;
      }
    }
    revision++;
    return result;
  },
};
export const client = {
  from,
  functions: { invoke: action=>request(action,{},()=>({deleted:1,failed:0})) },
  rpc(action,args) {
    if (action==='admin_list_users') return from(action);
    const response = request(action,args,()=>rpc[action](args));
    const call = fixture.calls.at(-1);
    response.abortSignal = signal => {
      signal.throwIfAborted();
      call.signal = signal;
      return response;
    };
    return response;
  },
  storage: {from:()=>({upload:path=>request('upload',{path},()=>({path})),getPublicUrl:()=>({data:{publicUrl:''}})})},
  auth: {
    getSession: async()=>({data:{session:session()},error:null}),
    onAuthStateChange(fn) { listeners.add(fn); return { data:{subscription:{unsubscribe:()=>listeners.delete(fn)}} }; },
    async signOut() { fixture.role('guest'); return {error:null}; },
    async signInWithPassword({email}) { fixture.role(email.split('@')[0]); return {data:{session:session()},error:null}; },
  },
};
