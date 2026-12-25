import type { client } from '../events';
import { button, el } from '../ui';

export type Person = {
  id: string; name: string; organized: number; going:number; follows_you: boolean;
  relation: 'none' | 'self' | 'incoming' | 'outgoing' | 'friend';
  retry_at: string | null;
};
type Operation = 'send' | 'withdraw' | 'accept' | 'decline' | 'remove';

export function setupRelationships(db: NonNullable<typeof client>, dialog: HTMLDialogElement,
  hooks: { changed():void; refresh():void; fail():void }) {
  let epoch = 0;
  const busy = new Set<string>();
  async function mutate(p: Person, op: Operation) {
    if (busy.has(p.id)) return;
    busy.add(p.id);
    const owner = epoch;
    dialog.querySelectorAll<HTMLButtonElement>('[data-pair]').forEach(b => {
      if (b.dataset.pair === p.id) b.disabled = true;
    });
    const {error} = await db.rpc('change_friendship',{other_id:p.id, operation:op});
    if (epoch !== owner) return;
    busy.delete(p.id);
    if (error) hooks.fail();
    hooks.refresh();
    if (op === 'accept' || op === 'remove' || op === 'send' || error) hooks.changed();
  }
  function action(p: Person, text: string, op: Operation, cls = '') {
    const b = button(text, () => void mutate(p,op),cls);
    b.dataset.pair = p.id;
    b.disabled = busy.has(p.id);
    b.setAttribute('aria-label', text + ' · @' + p.name);
    return b;
  }
  function relationship(p: Person, compact = false) {
    const box = el('div','people-actions');
    switch(p.relation) {
      case 'incoming':
        box.append(action(p,'Принять','accept','people-primary'),action(p,'Отклонить','decline'));
        break;
      case 'outgoing':
        box.append(action(p,compact ? 'Отозвать' : 'Отозвать заявку','withdraw'));
        break;
      case 'friend':
        box.append(action(p,'Удалить из друзей','remove','people-danger'));
        break;
      case 'none':
        if (p.retry_at) {
          const retry = new Date(p.retry_at);
          const date = retry.toLocaleDateString('ru', { day: 'numeric', month: 'long' });
          const time = retry.toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });
          box.append(el('small', '', `Повторная заявка доступна с ${date}, ${time}`));
        } else box.append(action(p,compact ? 'В друзья' : 'Добавить в друзья','send',compact?'people-soft':'people-primary'));
    }
    return box;
  }
  return { action, relationship, reset() { ++epoch; busy.clear(); } };
}
