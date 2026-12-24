import { client } from './events';

export const avatarBucket = 'avatars';
type Batch = Map<string, HTMLElement[]>;
const pending: Batch = new Map();
const images = new WeakMap<HTMLElement, HTMLImageElement>();
let generation = 0;
let account: string | null | undefined;

function display(node: HTMLElement, src: string, local = false) {
  // A slow signed URL request must not overwrite a newer local save.
  if (!local && images.has(node)) return;
  const img = new Image();
  images.set(node, img);
  img.alt = '';
  img.onload = () => {
    if (images.get(node) !== img) return;
    node.querySelector('img')?.remove();
    node.append(img);
  };
  img.src = src;
}

function invalidate() {
  generation++;
  pending.clear();
}

client?.auth.onAuthStateChange((_,session) => {
  const id = session?.user.id ?? null;
  if (id === account) return;
  account = id;
  invalidate();
  document.querySelectorAll<HTMLElement>('[data-avatar]').forEach(node => {
    images.delete(node);
    node.querySelector('img')?.remove();
  });
});

async function loadBatch(batch: Batch, names: string[], current: number) {
  if (!client || !names.length) return;
  const {data, error} = await client.rpc('profile_avatars', {profile_names:names});
  if (current !== generation || error || !data?.length) return;
  const owners = new Map<string,string>();
  for (const item of data) owners.set(item.object_path, item.profile_name);
  const links = await client.storage.from(avatarBucket).createSignedUrls([...owners.keys()],120);
  if (current !== generation || links.error) return;
  for (const entry of links.data) {
    const name = entry.path && owners.get(entry.path);
    if (!name || !entry.signedUrl) continue;
    for (const node of batch.get(name) ?? []) display(node, entry.signedUrl);
  }
}

// List rows are built synchronously. Group all their requests before hitting Storage.
export function attachAvatar(node: HTMLElement, name: string) {
  node.dataset.avatar = name;
  if (!client || !account) return;
  if (!pending.size) queueMicrotask(() => {
    const batch = new Map(pending);
    pending.clear();
    const names = [...batch.keys()];
    for (let i=0; i<names.length; i+=100) {
      // Initials remain usable during loading and on network errors.
      void loadBatch(batch,names.slice(i,i+100),generation).catch(()=>{});
    }
  });
  const targets = pending.get(name) ?? [];
  targets.push(node);
  pending.set(name,targets);
}

export function showSavedAvatar(name: string, file: Blob) {
  const reader = new FileReader();
  const current = generation;
  reader.onload = () => {
    if (generation !== current || typeof reader.result !== 'string') return;
    for (const node of document.querySelectorAll<HTMLElement>('[data-avatar]')) {
      if (node.dataset.avatar === name) display(node, reader.result, true);
    }
  };
  reader.readAsDataURL(file);
}
