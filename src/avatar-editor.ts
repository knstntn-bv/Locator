import { client } from './events';
import { avatarBucket, showSavedAvatar } from './avatar-images';
import { cropBounds, drawCrop, exportCrop, frameRatio, type Crop } from './avatar-crop';
import { avatar, button, el } from './social-ui';
import { confirmAction } from './ui';
import { showToast } from './toast';
import './avatar.css';

export function setupAvatarEditor() {
  const dialog = el('dialog','avatar-editor');
  dialog.setAttribute('aria-labelledby','avatar-title');
  document.body.append(dialog);
  let version = 0;
  let image: ImageBitmap | undefined;

  function reset() {
    version++;
    image?.close();
    image = undefined;
    dialog.close();
    dialog.replaceChildren();
  }
  dialog.onclose = () => { if (!dialog.open) reset(); };

  function open(id:string, name:string) {
    reset();
    const session = version;
    const title = el('h2','','Редактировать профиль');
    title.id = 'avatar-title';
    title.tabIndex = -1;
    const body = el('div','avatar-body');
    const current = el('div','avatar-current');
    current.append(avatar(name),el('strong','','@'+name));
    const file = el('input');
    file.type = 'file';
    file.accept = 'image/jpeg,image/png,image/webp';
    file.hidden = true;
    const choose = button('Выбрать фото',()=>file.click(),'avatar-select');
    const hint = el('small','','JPEG, PNG или WebP до 10 МБ');
    const error = el('p','avatar-error');
    error.setAttribute('role','alert');
    const stage = el('div','avatar-stage');
    stage.hidden = true;
    const canvas = el('canvas');
    canvas.width = canvas.height = 768;
    canvas.tabIndex = 0;
    canvas.setAttribute('aria-label','Перемещение фотографии. Используйте стрелки или перетаскивание.');
    const instruction = el('small','','Перетащите фото и подберите масштаб. Сохранится область внутри круга.');
    const zoomLabel = el('label','','Масштаб');
    const zoom = el('input');
    zoom.type='range'; zoom.min='1'; zoom.max='4'; zoom.step='0.01'; zoom.value='1';
    const level = el('output');
    const scaleRow = el('div','avatar-scale');
    zoom.id = 'avatar-zoom';
    zoomLabel.htmlFor = zoom.id;
    scaleRow.append(zoomLabel,zoom,level);
    stage.append(canvas,instruction,scaleRow);
    body.append(current,stage,choose,file,hint,error);
    const footer = el('footer');
    const cancel = button('Отмена',()=>void leave());
    const save = button('Сохранить',()=>void submit(),'primary-button');
    footer.append(cancel,save);
    dialog.replaceChildren(title,body,footer);

    let crop: Crop;
    let saving = false;
    let loading = false;
    let drag: {id:number; x:number; y:number; start:Crop} | undefined;
    function controls() {
      choose.disabled = saving || loading;
      save.disabled = saving || loading || !image;
      cancel.disabled = saving;
      zoom.disabled = saving;
      save.textContent = saving ? 'Сохраняем…' : 'Сохранить';
      choose.textContent = loading ? 'Загружаем…' : image ? 'Выбрать другое фото' : 'Выбрать фото';
    }
    function render(x?:number,y?:number) {
      if (!image || saving) return;
      crop = cropBounds(image.width,image.height,zoom.valueAsNumber,x,y);
      level.textContent = Math.round(100*zoom.valueAsNumber)+'%';
      zoom.setAttribute('aria-valuetext',level.textContent);
      drawCrop(canvas,image,crop,true);
    }
    file.onchange = async () => {
      const selected = file.files?.[0];
      if (!selected || saving || loading) return;
      file.value = '';
      if (!file.accept.split(',').includes(selected.type) || selected.size > 10*1024*1024) {
        error.textContent = 'Выберите JPEG, PNG или WebP до 10 МБ.';
        return;
      }
      error.textContent = '';
      loading = true;
      controls();
      try {
        const bitmap = await createImageBitmap(selected,{imageOrientation:'from-image'});
        if (session !== version) { bitmap.close(); return; }
        image?.close();
        image = bitmap;
        drag = undefined;
        zoom.value = '1';
        current.hidden = true;
        stage.hidden = false;
        hint.hidden = true;
        render();
        body.scrollTop = 0;
        canvas.focus({preventScroll:true});
      } catch {
        error.textContent = 'Не удалось прочитать изображение. Выберите другой файл.';
      } finally {
        loading = false;
        controls();
      }
    };
    zoom.oninput = () => render(crop.x,crop.y);
    canvas.onpointerdown = e => {
      if (!image || saving || e.button !== 0 || drag) return;
      canvas.setPointerCapture(e.pointerId);
      drag = {id:e.pointerId,x:e.clientX,y:e.clientY,start:crop};
    };
    canvas.onpointermove = e => {
      if (!drag || drag.id !== e.pointerId) return;
      const factor = drag.start.size/(canvas.getBoundingClientRect().width*frameRatio);
      render(drag.start.x-(e.clientX-drag.x)*factor,drag.start.y-(e.clientY-drag.y)*factor);
    };
    canvas.onlostpointercapture = e => { if (drag?.id === e.pointerId) drag = undefined; };
    canvas.onkeydown = e => {
      const delta = ({ArrowRight:[1,0],ArrowLeft:[-1,0],ArrowUp:[0,-1],ArrowDown:[0,1]})[e.key];
      if (!delta) return;
      e.preventDefault();
      const step = crop.size/(e.shiftKey ? 10 : 100);
      render(crop.x-delta[0]*step,crop.y-delta[1]*step);
    };
    async function leave() {
      if (saving) return;
      if (image && !await confirmAction('Выйти без сохранения?', 'Выбранное фото не сохранится.', 'Выйти')) return;
      if (session === version) reset();
    }
    async function submit() {
      if (!image || loading || saving || !client) return;
      saving = true;
      controls();
      error.textContent = '';
      try {
        const blob = await exportCrop(image,crop);
        if (session !== version) return;
        const {error: uploadError} = await client.storage.from(avatarBucket).upload(id+'.jpg',blob,{
          contentType:'image/jpeg',cacheControl:'0',upsert:true
        });
        if (session !== version) return;
        if (uploadError) throw uploadError;
        showSavedAvatar(name,blob);
        reset();
        showToast('Аватар сохранён.',{type:'success'});
      } catch {
        if (session !== version) return;
        saving = false;
        controls();
        error.textContent = 'Не удалось сохранить аватар. Попробуйте ещё раз.';
        error.scrollIntoView({block:'nearest'});
      }
    }
    dialog.oncancel = e => { e.preventDefault(); void leave(); };
    dialog.onclick = e => {
      if (e.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      if (e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom) void leave();
    };
    controls();
    dialog.showModal();
    title.focus();
  }
  return {open,reset};
}
