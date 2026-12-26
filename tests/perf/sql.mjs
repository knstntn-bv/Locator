import { socialFixture } from '../social-fixture.ts';
const rounds=Number(process.argv[2]||30);
let cleanup;
const {db,login,a,b,c}=await socialFixture({after(fn){cleanup=fn}},'schema');
try {
  await db.exec(`update users set role='admin' where id='${c}';
    insert into friendships(sender,recipient,accepted_at) values('${a}','${b}',now());`);
  let previous=0;
  for(const n of [1000,10000,100000]){
    await db.exec(`reset role;
      insert into events(title,start_date,end_date,latitude,longitude,creator_id,organizer_id,visibility)
      select case when i%23<>0 then 'Example '||i end,d,d+case when i%37=0 then 45 else 0 end,
      55.7,37.6,'${b}',case when i%2=0 then '${b}' else '${c}' end::uuid,
      case when i%5=0 then 'creator' else 'public' end
      from (select i,current_date+(i%365) d from generate_series(${previous+1},${n}) i) t;
      analyze events;`);
    previous=n;
    await login(2);
    const cursor=(await db.query('select start_date::text as day,id from events order by start_date,id limit 1 offset '+(n*.8-1))).rows[0];
    const after=`(start_date,id)>('${cursor.day}','${cursor.id}')`;
    let deepIds;
    for(const [name,index,where,limit,offset] of [
      ['admin',2,'true',51,0],['deep',2,'true',51,Math.floor(n*.8)],
      ['cursor',2,after,51,0],
      ['week',0,'end_date>=current_date and start_date<=current_date+6',500,0],
      ['months',0,'end_date>=current_date and start_date<=current_date+89',500,0],
      ['friends',0,'end_date>=current_date and start_date<=current_date+6 and in_friend_plans(e)',500,0]
    ]){
      await login(index);
      const countOnly=process.argv.includes('--counts');
      if(countOnly && index!==0)continue;
      const sql=`select ${countOnly?'count(*)::int as total':'e.*'} from events e where ${where} ${index===0?'and not is_draft and in_event_audience(e)':''}
        ${countOnly?'':'order by start_date,id limit '+limit+' offset '+offset}`;
      const times=[];
      let bytes,count;
      for(let i=0;i<=rounds;i++){
        const start=performance.now();
        const {rows}=await db.query(sql);
        times.push(performance.now()-start);
        if(!i){
          count=countOnly?rows[0].total:rows.length;bytes=Buffer.byteLength(JSON.stringify(rows));
          if(name==='deep')deepIds=rows.map(r=>r.id).join();
          if(name==='cursor' && rows.map(r=>r.id).join()!==deepIds)throw Error('page mismatch');
        }
      }
      const plan=(await db.query('explain (analyze,buffers,format json) '+sql)).rows[0]['QUERY PLAN'][0];
      const cold=times.shift();
      times.sort((a,b)=>a-b);
      console.log(JSON.stringify({n,name,count,bytes,cold,median:times[Math.ceil(rounds*.5)-1],p95:times[Math.ceil(rounds*.95)-1],
        execution:plan['Execution Time'],hits:plan.Plan['Shared Hit Blocks'],scan:plan.Plan.Plans?.[0]?.Plans?.[0]?.['Node Type']}));
    }
  }
} finally {await cleanup()}
