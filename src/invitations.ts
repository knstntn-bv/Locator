import { client } from './events';
import { avatar, button, el } from './social-ui';
import { confirmAction, icon } from './ui';
import { showToast } from './toast';
import './invitations.css';

type Person = { id:string; name:string; token:string };
type Section = 'members'|'pending'|'friends';
type Operation = 'accept'|'decline'|'revoke'|'exclude'|'leave';

async function answer(id:string,token:string,operation:Operation) {
  return client!.rpc('answer_invitation',{target_event:id,token,operation});
}

export function manageInvitations(id:string,title:string,changed:()=>void,pick=false) {
  const db = client!;
  const dialog = el('dialog','invite-dialog');
  const heading = el('h2');
  const search = el('input');
  search.type='search';
  search.placeholder='Поиск среди друзей';
  search.setAttribute('aria-label',search.placeholder);
  const body = el('div','invite-body');
  const footer = el('footer');
  const invite = button('Пригласить друзей',()=>render(true),'primary-button');
  const status = el('small');
  status.setAttribute('role','status');
  dialog.append(heading,el('strong','',title),search,invite,body,status,footer);
  document.body.append(dialog);
  const selected = new Set<string>();
  let generation=0, busy=false, timer=0;
  const send = button('',async()=>{
    if (busy || !selected.size) return;
    busy=true;
    update();
    const {data,error}=await db.rpc('invite_friends',{target_event:id,recipients:[...selected]});
    busy=false;
    if (!dialog.open) return;
    update();
    if (error) {status.textContent='Не удалось отправить приглашения. Повторите попытку.';return;}
    for(const sent of data) selected.delete(sent);
    changed();
    if(selected.size) {
      update();
      status.textContent='Не отправлено приглашений: '+selected.size+'. Проверьте, остались ли вы друзьями.';
      return;
    }
    render(false);
    status.textContent='Приглашения отправлены.';
  },'primary-button');
  function update() {
    send.disabled=busy || !selected.size;
    send.textContent=busy?'Отправляем…':'Пригласить · '+selected.size;
    search.disabled=busy;
    body.inert=busy;
  }
  function person(p:Person,section:Section) {
    const name=el('strong','','@'+p.name);
    if(section==='friends'){
      const row=el('label','invite-row');
      const check=el('input');
      check.type='checkbox';check.checked=selected.has(p.id);
      check.onchange=()=>{
        if(check.checked) selected.add(p.id); else selected.delete(p.id);
        update();
      };
      row.append(avatar(p.name),name,check);
      return row;
    }
    const row=el('div','invite-row');
    const pending=section==='pending';
    const action=button(pending?'Отозвать':'Исключить',async()=>{
      if(busy) return;
      if(!pending && !await confirmAction('Исключить @'+p.name+'?',
        'Участник потеряет доступ к событию. Отметка и комментарий будут удалены. Уведомление не отправится.','Исключить')) return;
      if(!row.isConnected || !dialog.open) return;
      busy=true;update();invite.disabled=true;
      const {error}=await answer(id,p.token,pending?'revoke':'exclude');
      busy=false;invite.disabled=false;
      if(!dialog.open) return;
      render(false);
      if(error) status.textContent='Не удалось выполнить действие. Проверьте список.';
      changed();
    },pending?'':'invite-danger');
    row.append(avatar(p.name),name,action);
    return row;
  }
  function list(section:Section) {
    const node=el('section');
    body.append(node);
    const current=generation;
    const caption=el('h3','',section==='members'?'Подтвердили':'Ждём ответа');
    if(section!=='friends') node.append(caption);
    const more=button('Загружаем…',()=>void load());
    node.append(more);
    let offset=0;
    async function load() {
      more.disabled=true;
      const {data,error}=await db.rpc('invitation_people',{target_event:id,section,term:search.value.trim(),page_offset:offset});
      if(!dialog.open || generation!==current) return;
      more.disabled=false;
      if(error) { more.textContent='Повторить загрузку';return; }
      for(const p of data) node.insertBefore(person(p,section),more);
      offset+=data.length;
      more.textContent='Показать ещё';
      more.hidden=data.length<50;
      if(!offset) node.append(el('small','',section==='friends'?'Нет подходящих друзей.':'Пока никого.'));
    }
    void load();
  }
  function render(choosing:boolean) {
    generation++;window.clearTimeout(timer);
    heading.textContent=choosing?'Пригласить друзей':'Приглашения';
    dialog.setAttribute('aria-label',heading.textContent);
    status.textContent='';
    search.hidden=!choosing;invite.hidden=choosing;search.value='';
    body.replaceChildren();body.scrollTop=0;
    footer.replaceChildren(button(choosing?(pick?'Позже':'Назад'):'Закрыть',()=>{
      if(busy) return;
      if(choosing && !pick) render(false); else dialog.close();
    }));
    if(choosing) {footer.append(send);list('friends');}
    else {pick=false;list('members');list('pending');}
    update();
  }
  search.oninput=()=>{
    generation++; window.clearTimeout(timer);
    body.replaceChildren();
    timer=window.setTimeout(()=>list('friends'),180);
  };
  dialog.oncancel=e=>{if(busy)e.preventDefault();};
  let owner:string|undefined;
  const {data:{subscription}}=db.auth.onAuthStateChange((_,session)=>{
    if(!session || (owner && owner!==session.user.id)) dialog.close();
    owner=session?.user.id;
  });
  dialog.onclose=()=>{generation++;window.clearTimeout(timer);subscription.unsubscribe();dialog.remove();};
  dialog.showModal();
  render(pick);
  if(pick) search.focus();
}

export interface InvitationInfo {
  invite?:boolean; host?:boolean; token?:string; pending?:string; chat?:string; counts?:[number,number];
}

export function invitationActions(id:string,title:string,data:InvitationInfo,slot:HTMLElement,changed:(lost:boolean)=>void) {
  const actions=el('div','invite-actions');
  let busy=false;
  async function respond(op:'accept'|'decline'|'leave') {
    if(busy) return;
    if(op==='leave' && !await confirmAction('Отказаться от участия?',
      'Вы потеряете доступ к событию «'+title+'». Отметка и комментарий будут удалены.','Отказаться')) return;
    if(!actions.isConnected) return;
    busy=true;actions.inert=true;
    const {error}=await answer(id,(data.pending || data.token)!,op);
    busy=false;actions.inert=false;
    if(!actions.isConnected) return;
    if(error) {
      if(error.code==='42501') changed(true);
      showToast('Не удалось ответить. Проверьте, доступно ли приглашение.',{type:'error'});
    } else changed(op!=='accept');
  }
  if(data.pending) {
    const box=el('div','invite-prompt');
    const buttons=el('div');
    buttons.append(button('Отклонить',()=>respond('decline')),button('Принять',()=>respond('accept'),'primary-button'));
    box.append(el('strong','','Вас приглашают на событие'),
      el('small','','После принятия организатор и участники увидят вас в списке «Кто идёт».'),buttons);
    actions.append(box);
  }
  if(data.host && data.counts) {
    const manage=button('',()=>manageInvitations(id,title,()=>changed(false)),'invite-manage');
    manage.append(el('strong','','Приглашения'),el('small','','Участники · '+data.counts[0]+' / Ждём ответа · '+data.counts[1]),icon('next'));
    actions.append(manage);
  }
  if(data.chat && /^https:\/\//.test(data.chat)) {
    const link=el('a');
    link.href=data.chat;link.target='_blank';link.rel='noopener noreferrer';
    link.append(icon('external'),'Открыть чат');actions.append(link);
  }
  if(data.invite && data.token && !data.host) actions.append(button('Отказаться от участия',()=>respond('leave'),'invite-danger'));
  if(actions.childElementCount) slot.append(actions);
}
