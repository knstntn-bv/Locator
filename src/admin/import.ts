import { buildImportPlan, parseImportPatches, type Patch, type Choice, type ImportSnapshot, type PlanRow } from '../incremental-import';
import { missingEventFields, type ImportedEvent } from '../events-import';
import { fieldLabels } from './fields';
import type { AdminSession } from './session';
import type { Actions } from './actions';

export function setupImport(session: AdminSession, actions: Actions, afterImport: () => Promise<void>) {
  const { client, signal } = session;
  const { message, run } = actions;
  let fileVersion = 0;
  let conflict = false;
  const file = document.querySelector<HTMLInputElement>('#file')!;
  const add = document.querySelector<HTMLButtonElement>('#import')!;
  const validation = document.querySelector<HTMLElement>('#validation')!;
  let pending: Patch[] = [];
  let importSnapshot: ImportSnapshot | null = null;
  let importChoices: (Choice | '')[] = [];
  let importPlan: PlanRow[] = [];
  const importPreview = document.createElement('div'); importPreview.className = 'import-preview';
  const reloadImportPreview = document.createElement('button'); reloadImportPreview.type = 'button'; reloadImportPreview.textContent = 'Пересчитать предпросмотр';
  validation.after(reloadImportPreview, importPreview);
  function importDates(value: { start_date?: string | null; end_date?: string | null }): string {
    const date = (input: string) => input.split('-').reverse().join('.');
    if (!value.start_date && !value.end_date) return 'даты не указаны';
    if (value.start_date && value.start_date === value.end_date) return date(value.start_date);
    return `${value.start_date ? date(value.start_date) : 'начало не указано'} — ${value.end_date ? date(value.end_date) : 'окончание не указано'}`;
  }
  function renderImportPreview() {
    importPreview.replaceChildren();
    importPlan = importSnapshot ? buildImportPlan(pending, importSnapshot, importChoices) : [];
    let unresolved = 0;
    for (const [index, row] of importPlan.entries()) {
      if (!row.choice) unresolved++;
      const card = document.createElement('details'); card.open = !row.choice;
      const title = document.createElement('summary');
      title.textContent = `${index + 1}. ${row.patch.title ?? 'Без названия'} (${importDates(row.patch)}) — ${row.choice === 'create' ? 'Новое событие' : row.choice === 'skip' ? 'Пропуск' : !row.choice ? 'Требуется выбор' : row.changes.length ? 'Обновление' : 'Без изменений'}`;
      card.append(title);
      const label = document.createElement('label'); label.textContent = 'Действие';
      const select = document.createElement('select'); select.disabled = actions.busy; select.setAttribute('aria-label', `Действие для события ${index + 1}`);
      const options = [['', 'Выберите действие'], ['create', `Создать отдельное событие (${importDates(row.patch)})`], ['skip', 'Пропустить'], ...row.candidates.map(candidate => [
        `update:${candidate.record.id}`,
        `Обновить: ${candidate.record.input.title ?? 'Без названия'}, ${importDates(candidate.record.input)}, ${candidate.record.input.address ?? candidate.record.input.location_name ?? 'без места'}${candidate.exact ? '' : ' (проверьте дату и адрес)'}`,
      ])];
      for (const [value, caption] of options) { const option = document.createElement('option'); option.value = value; option.textContent = caption; select.append(option); }
      select.value = row.choice;
      select.addEventListener('change', () => { importChoices[index] = select.value as Choice | ''; renderImportPreview(); actions.update(); });
      label.append(select); card.append(label);
      if (row.error) { const error = document.createElement('p'); error.className = 'import-error'; error.textContent = `Нельзя применить: ${row.error}. Выберите другое действие или исправьте JSON.`; card.append(error); }
      if (row.after) {
        const missing = missingEventFields(row.after);
        const state = document.createElement('p'); state.textContent = missing.length ? `Черновик: ${missing.join(', ')}` : 'Готово к публикации'; card.append(state);
        const table = document.createElement('table');
        const header = document.createElement('tr');
        for (const text of ['Поле', 'Было', 'Станет']) { const th = document.createElement('th'); th.textContent = text; header.append(th); }
        table.append(header);
        for (const key of row.changes) {
          const line = document.createElement('tr');
          for (const value of [fieldLabels[key] ?? key, row.before?.[key as keyof ImportedEvent] ?? '—', row.after[key as keyof ImportedEvent] ?? '—']) { const td = document.createElement('td'); td.textContent = String(value); line.append(td); }
          table.append(line);
        }
        if (row.changes.length) card.append(table);
      }
      importPreview.append(card);
    }
    validation.textContent = importPlan.length ? `Событий: ${importPlan.length}. Новых: ${importPlan.filter(row => row.choice === 'create').length}; обновлений: ${importPlan.filter(row => row.choice.startsWith('update:')).length}; пропусков: ${importPlan.filter(row => row.choice === 'skip').length}; требуют выбора: ${unresolved}. Организатор и изображения импортом не меняются.` : 'Массив пуст.';
    add.textContent = 'Подтвердить и применить импорт';
  }

  function resetImport() {
    conflict = false;
    pending = [];
    importSnapshot = null;
    importChoices = [];
    importPlan = [];
    importPreview.replaceChildren();
    validation.textContent = '';
  }
  signal.addEventListener('abort', () => {
    resetImport();
    file.value = '';
    importPreview.remove();
    reloadImportPreview.remove();
    add.disabled = true;
  }, { once: true });
  actions.register(busy => {
    file.disabled = busy;
    add.disabled = busy || conflict || !importPlan.length || importPlan.some(row => !row.choice || row.error)
      || importPlan.every(row => row.choice === 'skip');
    reloadImportPreview.disabled = busy || !pending.length;
    importPreview.querySelectorAll('select').forEach(select => { select.disabled = busy; });
  });

  file.addEventListener('change', async () => {
    const version = ++fileVersion;
    resetImport(); actions.update();
    const selected = file.files?.[0]; if (!selected || signal.aborted) return;
    try {
      const text = await selected.text(); if (version !== fileVersion || signal.aborted) return;
      const patches = parseImportPatches(text);
      validation.textContent = 'Сопоставляем с событиями в базе…';
      const { data, error } = await client.rpc('event_import_snapshot');
      if (version !== fileVersion || signal.aborted) return;
      if (error) throw new Error(error.message);
      pending = patches; importSnapshot = data as ImportSnapshot;
      renderImportPreview();
    } catch (error) { if (!signal.aborted && version === fileVersion) { resetImport(); validation.textContent = (error as Error).message; } }
    actions.update();
  }, { signal });

  reloadImportPreview.addEventListener('click', () => void run(async () => {
    const { data, error } = await client.rpc('event_import_snapshot');
    if (error) throw new Error(error.message);
    if (signal.aborted) return;
    conflict = false;
    importSnapshot = data as ImportSnapshot; importChoices = []; renderImportPreview();
    message.textContent = 'Предпросмотр обновлён. Проверьте действия и изменения заново.';
  }), { signal });

  add.addEventListener('click', () => {
    if (actions.busy || conflict || !importSnapshot || !importPlan.length || importPlan.some(row => !row.choice || row.error)) return;
    if (!window.confirm('Применить выбранные добавления и обновления? Переданные данные заменят ручные правки.')) return;
    void run(async () => {
      const operations = importPlan.map(row => ({ action: row.choice === 'create' ? 'create' : row.choice === 'skip' ? 'skip' : 'update', target: row.choice.startsWith('update:') ? row.choice.slice(7) : null, patch: row.patch }));
      const { data, error } = await client.rpc('apply_event_import', { operations, expected_revision: importSnapshot!.revision });
      if (signal.aborted) return;
      if (error?.code === '40001') {
        conflict = true;
        throw new Error('Данные изменились. Нажмите «Пересчитать предпросмотр» и заново проверьте действия.');
      }
      if (error) throw new Error(`Импорт не выполнен: ${error.message}`);
      resetImport(); file.value = '';
      message.textContent = `Добавлено: ${data.created}; обновлено: ${data.updated}; без изменений: ${data.unchanged}; пропущено: ${data.skipped}.`;
      await afterImport();
    });
  }, { signal });
}
