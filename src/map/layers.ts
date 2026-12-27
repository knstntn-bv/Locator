import { LngLat, type Map as MapLibre, type MapMouseEvent, type FilterSpecification, type GeoJSONSource } from 'maplibre-gl';
import { categoryAppearance, categoryPinSvg, pinOutline } from '../category-markers';
import type { Event } from '../events';
import { nearestLongitude, points, revisionGuard } from './points';
import { showToast } from '../toast';

const sourceId = 'eventr-events';
const ids = ['eventr-selected','eventr-pins','eventr-groups'];
const empty = points([],0,()=>'');

function canvas(size:number, height = size) {
  const node = document.createElement('canvas');
  node.width = size*2;
  node.height = height*2;
  const ctx = node.getContext('2d')!;
  ctx.scale(2,2);
  return ctx;
}
async function pin(svg:string) {
  const ctx = canvas(44,56);
  const image = new Image(88,112);
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  try {
    await image.decode();
    ctx.drawImage(image,0,0,44,56);
  } catch {
    ctx.fillStyle = '#176b73';
    ctx.beginPath(); ctx.arc(22,34,20,0,Math.PI*2); ctx.fill();
  }
  return ctx.getImageData(0,0,88,112);
}

export function setupLayers(map:MapLibre, clustered:boolean, hooks:{
  pick(point:LngLat):boolean;
  preview(event:Event,point:LngLat):void;
  group(count:number,read:()=>Promise<Event[]>):void;
  close():void;
}) {
  const options = new URLSearchParams(location.search);
  const radius = [40,50,60].find(n=>String(n)===options.get('radius')) ?? 50;
  const maxZoom = Math.ceil(map.getMaxZoom());
  const cache = new Map<string,{name:string; data:Promise<ImageData>}>();
  const images = new Set<string>();
  // Keep codes stable across filters and style reloads. Zero denotes a mixed group.
  const categoryCodes = new Map<string,number>();
  const colors = [''];
  function categoryCode(event:Event) {
    const name = event.category?.name ?? '';
    const key = event.category_id + ':' + name;
    let code = categoryCodes.get(key);
    if (code === undefined) {
      code = colors.length;
      categoryCodes.set(key,code);
      colors.push(categoryAppearance(name).color);
    }
    return code;
  }
  const action = revisionGuard();
  let events = new Map<string,Event>();
  const byAnchor = new Map<string,string[]>();
  const anchor = (event:Event) => [event.longitude,event.latitude].join();
  let selected = '';
  let revision = 0;
  let ready = false;
  let removed = false;
  const source = () => map.getSource<GeoJSONSource>(sourceId);
  function register(name:string,data:ImageData) {
    if (!map.hasImage(name)) {
      map.addImage(name,data,{pixelRatio:2});
      images.add(name);
    }
  }
  function countImage(id:string) {
    const match = /^eventr-number-(\d+)-(\d+)$/.exec(id);
    if (!match) return;
    const [,code,count] = match;
    const base = colors[Number(code)];
    const ctx = canvas(66,58);
    const outline = new Path2D(pinOutline);
    // All three tips meet at the geographic anchor. Keep the front pin upright.
    for (const [angle,color,tint] of [[-0.34,'#52b2a4',0.44],[0.34,'#23877e',0.22],[0,'#105852',0]] as const) {
      ctx.save();
      ctx.translate(33,56);
      ctx.rotate(angle);
      ctx.translate(-22,-55);
      ctx.fillStyle = base || color;
      ctx.fill(outline);
      if (base && tint) {
        ctx.fillStyle = `rgba(255,255,255,${tint})`;
        ctx.fill(outline);
      }
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.stroke(outline);
      ctx.beginPath();
      ctx.arc(22,22,15.5,0,Math.PI*2);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.restore();
    }
    ctx.font = 'bold ' + Math.min(18, 49/count.length) + 'px Arial';
    ctx.fillStyle = base || '#105852';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(count,33,24,27);
    if (base) {
      ctx.fillStyle = 'rgba(0,0,0,0.32)';
      ctx.fillText(count,33,24,27);
    }
    register(id,ctx.getImageData(0,0,ctx.canvas.width,ctx.canvas.height));
  }
  function filter(id:string):FilterSpecification {
    return ['all',['==',['get','revision'],revision],
      id===ids[0]?['==',['get','key'],selected]:['has',id===ids[1]?'key':'point_count']];
  }
  function select(key:string) {
    if (selected===key) return;
    selected = key;
    if (ready) map.setFilter(ids[0],filter(ids[0]));
  }
  function syncLayers() {
    if (map.getLayer(ids[1])) {
      for (const id of ids) if (map.getLayer(id)) {
        map.setFilter(id,filter(id));
        map.setLayoutProperty(id,'visibility','visible');
      }
      return;
    }
    if (clustered) {
      map.addLayer({id:ids[2],type:'symbol',source:sourceId,
        filter:filter(ids[2]),
        layout:{'icon-anchor':'bottom','icon-image':['concat','eventr-number-',
          ['to-string',['case',['==',['get','categoryMin'],['get','categoryMax']],['get','categoryMin'],0]],
          '-',['to-string',['get','point_count']]],
          'icon-allow-overlap':true,'icon-ignore-placement':true}});
    }
    for (const active of [false,true]) {
      map.addLayer({id:active?ids[0]:ids[1],type:'symbol',source:sourceId,
        filter:filter(active?ids[0]:ids[1]),
        layout:{'icon-image':['get','pin'],'icon-anchor':'bottom','icon-size':active?1.1:1,
          'icon-allow-overlap':true,'icon-ignore-placement':true}});
    }
  }
  function hide() {
    ++revision;
    ready = false;
    action.invalidate();
    map.getCanvas().style.cursor = '';
    if (!removed && map.style) {
      for (const id of ids) if (map.getLayer(id)) map.setLayoutProperty(id,'visibility','none');
    }
  }
  async function draw() {
    const version = revision;
    if (!events.size || removed || !map.getStyle()) return;
    const names = new Map<string,string>();
    const pending = new Set<{name:string; data:Promise<ImageData>}>();
    const data = points(events.values(),version,event=>{
      const category = event.category?.name ?? '';
      if (!names.has(category)) {
        const svg = categoryPinSvg(category);
        if (!cache.has(svg)) cache.set(svg,{name:'eventr-pin-'+cache.size,data:pin(svg)});
        const icon = cache.get(svg)!;
        pending.add(icon);
        names.set(category,icon.name);
      }
      return names.get(category)!;
    },clustered?categoryCode:undefined);
    try {
      const loaded = await Promise.all([...pending].map(async icon=>({name:icon.name,data:await icon.data})));
      if (version!==revision) return;
      for (const icon of loaded) register(icon.name,icon.data);
      if (!source()) map.addSource(sourceId,{type:'geojson',data:empty,cluster:clustered,
        // MapLibre requires the source ceiling to exceed the last clustered zoom.
        clusterRadius:radius,clusterMaxZoom:maxZoom,maxzoom:maxZoom+1,
        clusterProperties:{revision:['max',['get','revision']],
          categoryMin:['min',['get','category']],categoryMax:['max',['get','category']]}});
      await source()!.setData(data);
      if (version!==revision) return;
      syncLayers();
      ready = true;
    } catch {
      if (version===revision) showToast('Не удалось показать метки. Откройте список событий.',{type:'error'});
    }
  }
  function styleLoaded() { hide(); void draw(); }
  function beginUpdate() {
    if (ready && !removed) {
      // Hiding layers only changes pixels on the next render. Hide the old frame now.
      const canvas = map.getCanvas();
      canvas.style.opacity = '0';
      map.once('render',()=>{canvas.style.opacity='';});
    }
    hide();
    byAnchor.clear();
    selected = '';
  }
  function clear() {
    if (!events.size) return;
    beginUpdate();
    events = new Map();
    void source()?.setData(empty).catch(()=>{});
  }
  function render(next:Map<string,Event>) {
    if (!next.size) return clear();
    beginUpdate();
    events = next;
    for (const event of next.values()) {
      const key = anchor(event);
      const group = byAnchor.get(key);
      if (group) group.push(event.id);
      else byAnchor.set(key,[event.id]);
    }
    void draw();
  }
  function hits(e:MapMouseEvent) {
    if (!ready) return [];
    return map.queryRenderedFeatures(e.point,{layers:clustered?ids:ids.slice(0,2)})
      .filter(f=>f.properties.revision===revision);
  }
  function hover(e:MapMouseEvent) {
    map.getCanvas().style.cursor = hits(e).length?'pointer':'';
  }
  function cancel() { action.invalidate(); }
  async function click(e:MapMouseEvent) {
    cancel();
    const active = action.capture();
    const features = hits(e);
    const keys = new Set(features.map(f=>f.properties.key).filter(key=>events.has(key)));
    const group = features.find(f=>f.properties.cluster);
    // A symbol query may return only the top feature at an identical anchor.
    const anchors = new Set([...keys].map(key=>anchor(events.get(key)!)));
    for (const key of anchors) {
      for (const id of byAnchor.get(key) ?? []) keys.add(id);
    }
    const rows = [...keys].map(key=>events.get(key)!);
    const single = rows.length===1 && !group ? rows[0] : undefined;
    if (hooks.pick(single?new LngLat(single.longitude,single.latitude):e.lngLat.wrap())) return;
    if (single) {
      hooks.preview(single,new LngLat(nearestLongitude(single.longitude,e.lngLat.lng),single.latitude));
      return;
    }
    hooks.close();
    if (!group || group.geometry.type!=='Point') {
      if (rows.length) hooks.group(rows.length,async()=>rows);
      return;
    }
    const {cluster_id:id,point_count:count} = group.properties;
    const [lon,lat] = group.geometry.coordinates;
    const version = revision;
    const read = async () => {
      const result = new Map<string,Event>();
      for(let offset=0;offset<count;offset+=100) {
        if (version!==revision) throw Error();
        const leaves = await source()!.getClusterLeaves(id,100,offset);
        if (version!==revision) throw Error();
        for (const leaf of leaves) {
          const key = leaf.properties?.key;
          if (events.has(key)) result.set(key,events.get(key)!);
        }
      }
      if (result.size!==count) throw Error();
      return [...result.values()];
    };
    if (map.getZoom() >= map.getMaxZoom()) {
      hooks.group(count,read);
      return;
    }
    try {
      const zoom = await source()!.getClusterExpansionZoom(id);
      if (!active()) return;
      if (zoom<=map.getZoom() || zoom>map.getMaxZoom() || zoom>maxZoom) {
        hooks.group(count,read);
      } else {
        map.easeTo({center:[nearestLongitude(lon,e.lngLat.lng),lat],zoom,offset:[0,32],
          duration:matchMedia('(prefers-reduced-motion: reduce)').matches?0:300});
      }
    } catch {
      if (active()) hooks.group(count,read);
    }
  }
  map.on('style.load',styleLoaded);
  if (clustered) map.setMissingStyleImageResolver(countImage);
  map.on('movestart',cancel);
  map.on('click',click);
  map.on('mousemove',hover);
  document.addEventListener('pointerdown',cancel,true);
  document.addEventListener('keydown',cancel,true);
  function remove() {
    removed = true;
    hide();
    events = new Map();
    byAnchor.clear();
    map.off('style.load',styleLoaded);
    if (clustered) map.setMissingStyleImageResolver(null);
    map.off('movestart',cancel);
    map.off('click',click);
    map.off('mousemove',hover);
    document.removeEventListener('pointerdown',cancel,true);
    document.removeEventListener('keydown',cancel,true);
    for (const id of ids) if (map.style && map.getLayer(id)) map.removeLayer(id);
    if (map.style && source()) map.removeSource(sourceId);
    for(const name of images) if(map.style && map.hasImage(name)) map.removeImage(name);
    images.clear();
    cache.clear();
  }
  return {render,select,clear,remove};
}
