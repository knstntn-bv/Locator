import { attachEventImage } from '../event-image';
import { attachLocationFields, createField, editorFormData } from '../event-editor/fields';
import { adminParams } from '../event-editor/values';
import type { AdminEvent as Event } from '../events';
import { fieldLabels, profileName, formatUserName, type Directory } from './fields';
import type { AdminSession } from './session';
import type { Actions } from './actions';

export function setupEditor(session: AdminSession, actions: Actions, directory: Directory, saved: (text: string) => Promise<void>) {
  const { client, signal, adminRole, currentProfileId } = session;
  const createButton = document.querySelector<HTMLButtonElement>('#create')!;
  const editor = document.querySelector<HTMLDialogElement>('#editor')!;
  const editForm = document.querySelector<HTMLFormElement>('#edit-form')!;
  const editError = document.querySelector<HTMLElement>('#edit-error')!;
  const fields = document.querySelector<HTMLElement>('#edit-fields')!;
  const cancelEdit = document.querySelector<HTMLButtonElement>('#cancel-edit')!;
  let editingId: string | null = null;
  let saving = false;
  let editedImage: File | null | undefined;
  let currentImagePath: string | null = null;
  actions.register(busy => { createButton.disabled = busy; });
  signal.addEventListener('abort', () => {
    editor.close();
    createButton.disabled = true;
    fields.replaceChildren();
    editError.textContent = '';
    cancelEdit.disabled = false;
    editForm.querySelector<HTMLButtonElement>('#save-edit')!.disabled = false;
    editedImage = undefined;
    currentImagePath = editingId = null;
  }, { once: true });

  function adminFieldOptions(key: string, event?: Event) {
    if (key === 'creator_id') return { value: profileName(directory, event?.creator_id ?? currentProfileId) };
    if (key === 'organizer_id') return {
      choices: [{ id: '', name: 'Не указан' }, ...directory.profiles.map(profile => ({
        id: profile.id, name: formatUserName(profile.name),
      }))],
    };
    if (key === 'visibility') return {
      value: event?.visibility ?? 'public',
      choices: [
        { id: 'public', name: 'Всем' }, { id: 'friends', name: 'Друзьям' },
        { id: 'creator', name: 'Организатору' }, { id: 'invite', name: 'По приглашению' },
      ],
    };
    return {};
  }

  function openEditor(event?: Event) {
    if (actions.busy) return;
    const { categories } = directory;
    editedImage = undefined;
    currentImagePath = event?.image_path ?? null;
    editingId = event?.id ?? null; fields.replaceChildren(); editError.textContent = '';
    document.querySelector('#editor-title')!.textContent = event ? 'Редактировать событие' : 'Создать событие';
    const editorKeys = [
      'id', 'title', 'category_id', 'visibility', 'description',
      'start_date', 'end_date', 'start_time', 'end_time', 'timezone',
      'cost', 'website_url', 'registration_url', 'creator_id', 'organizer_id',
      'location_name', 'address', 'latitude', 'longitude',
    ];
    for (const key of editorKeys) {
      if (adminRole && key === 'creator_id') attachEventImage(fields, currentImagePath ? client.storage.from('event-images').getPublicUrl(currentImagePath).data.publicUrl : null, value => { editedImage = value; });
      if (key === 'start_date' || key === 'location_name') {
        const divider = document.createElement('hr'); divider.className = 'editor-divider';
        const heading = document.createElement('h3'); heading.className = 'editor-block-title'; heading.textContent = key === 'start_date' ? 'Даты и время' : 'Локация';
        fields.append(divider, heading);
      }
      const { label, input } = createField(key, fieldLabels[key], {
        event, categories,
        ...adminFieldOptions(key, event),
      });
      if (input instanceof HTMLInputElement) {
        input.readOnly = ['id', 'creator_id'].includes(key);
        if (key === 'id' && !event) input.placeholder = 'Будет создан автоматически';
      }
      input.required = key === 'visibility';
      fields.append(label);
    }
    attachLocationFields(editForm, fields, editor);
    const updateTimezoneLabels = () => {
      const select = editForm.elements.namedItem('timezone') as HTMLSelectElement;
      const date = (editForm.elements.namedItem('start_date') as HTMLInputElement).value;
      // Use the event's calendar date; noon UTC avoids dependence on the device timezone.
      const reference = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T12:00:00Z`) : new Date();
      if (!Number.isFinite(reference.getTime())) return;
      for (const option of Array.from(select.options)) {
        const offset = new Intl.DateTimeFormat('en', { timeZone: option.value, timeZoneName: 'longOffset' }).formatToParts(reference).find(part => part.type === 'timeZoneName')!.value.replace('GMT', 'UTC');
        option.textContent = `(${offset === 'UTC' ? 'UTC+00:00' : offset}) ${option.value}`;
      }
    };
    (editForm.elements.namedItem('start_date') as HTMLInputElement).addEventListener('change', updateTimezoneLabels);
    updateTimezoneLabels();
    editor.showModal();
  }

  cancelEdit.addEventListener('click', () => editor.close(), { signal });
  createButton.addEventListener('click', () => openEditor(), { signal });
  editor.addEventListener('cancel', event => { if (saving) event.preventDefault(); }, { signal });
  editForm.addEventListener('submit', event => {
    event.preventDefault();
    if (actions.busy || !editor.open) return;
    if (!editForm.reportValidity()) return;
    editError.textContent = '';
    let params: ReturnType<typeof adminParams>;
    try {
      params = adminParams(editorFormData(editForm), editingId);
    } catch (error) { editError.textContent = (error as Error).message; return; }
    void actions.run(async () => {
      saving = true;
      const enabled = editForm.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement | HTMLTextAreaElement>(':enabled');
      enabled.forEach(control => { control.disabled = true; });
      try {
        let imagePath = currentImagePath;
        if (editedImage instanceof File) {
          const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[editedImage.type]!;
          imagePath = `${crypto.randomUUID()}.${extension}`;
          const reservation = await client.rpc('reserve_event_image', { path: imagePath });
          if (signal.aborted) return;
          if (reservation.error) throw new Error(reservation.error.message);
          const upload = await client.storage.from('event-images').upload(imagePath, editedImage, { upsert: false, contentType: editedImage.type });
          if (signal.aborted) return;
          if (upload.error) throw new Error(upload.error.message);
        } else if (editedImage === null) imagePath = null;
        if (adminRole) params.items[0].image_path = imagePath;
        const { error } = await client.rpc('save_local_events', params);
        if (error) throw new Error(error.message);
        if (signal.aborted) return;
        editor.close();
        await saved(editingId ? 'Событие сохранено.' : 'Событие создано.');
      } catch (error) {
        throw new Error(`Не удалось сохранить: ${(error as Error).message}`);
      } finally {
        saving = false;
        if (!signal.aborted) enabled.forEach(control => { control.disabled = false; });
      }
    }, editError);
  }, { signal });
  return openEditor;
}
