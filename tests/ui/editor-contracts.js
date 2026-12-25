// Expected wire values recorded before extracting the shared editor fields.
const common = {
  title:null, description:'', start_date:null, end_date:null, start_time:null, end_time:null,
  timezone:'Europe/Moscow', location_name:null, address:null, latitude:null, longitude:null,
  category_id:'00000000-0000-4000-8000-000000000100', cost:null,
  website_url:null, registration_url:null,
};
export const adminDraft = {...common, visibility:'public', organizer_id:null, image_path:null, title:'Черновик'};
export const adminEdit = {
  ...adminDraft, title:'Правка', start_date:'2026-12-25', end_date:'2026-12-25',
  timezone:'Asia/Tokyo', location_name:'Парк', latitude:55.73, longitude:37.56,
  organizer_id:'00000000-0000-4000-8000-000000000002',
};
export const personal = {...common, visibility:'creator', organizer_id:'fixture-user', chat_url:null};

export function expectSave(actual, event_id, item) {
  const expected = {event_id, items:[item]};
  function compare(a,b,path) {
    if (a===b) return;
    if (a && b && typeof a==='object' && typeof b==='object' && Array.isArray(a)===Array.isArray(b)) {
      for (const key of new Set([...Object.keys(a),...Object.keys(b)])) {
        if (!Object.hasOwn(a,key) || !Object.hasOwn(b,key)) throw Error(path+'.'+key+' unexpected/missing');
        compare(a[key],b[key],path+'.'+key);
      }
      return;
    }
    throw Error(path+': '+JSON.stringify(a)+' expected '+JSON.stringify(b));
  }
  compare(actual,expected,'save');
}
