export function attachEventImage(container: HTMLElement, current: string | null, onChange: (value: File | null) => void) {
  const panel = document.createElement('div'); panel.className = 'event-image-editor';
  const label = document.createElement('label'); label.textContent = 'Изображение события (JPEG, PNG, WebP, до 5 МБ)';
  const file = document.createElement('input'); file.type = 'file'; file.accept = 'image/jpeg,image/png,image/webp';
  const preview = document.createElement('img'); preview.alt = 'Изображение события';
  const error = document.createElement('p'); error.setAttribute('role', 'alert');
  const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = 'Удалить изображение';
  let version = 0;
  const save = container.closest('form')!.querySelector<HTMLButtonElement>('[type=submit]')!;
  const show = (value: string | null) => { preview.hidden = !value; remove.hidden = !value; if (value) preview.src = value; else preview.removeAttribute('src'); };
  show(current);
  remove.addEventListener('click', () => { version++; save.disabled = false; file.value = ''; error.textContent = ''; show(null); onChange(null); });
  file.addEventListener('change', async () => {
    const request = ++version; error.textContent = '';
    const selected = file.files?.[0]; if (!selected) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(selected.type) || selected.size > 5 * 1024 * 1024) { error.textContent = 'Выберите JPEG, PNG или WebP размером до 5 МБ.'; file.value = ''; return; }
    save.disabled = true;
    try {
      const data = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(selected); });
      const image = new Image(); image.src = data; await image.decode();
      if (request !== version || !panel.isConnected) return;
      show(data); onChange(selected);
    } catch { if (request === version) { error.textContent = 'Не удалось прочитать изображение.'; file.value = ''; } }
    finally { if (request === version && panel.isConnected) save.disabled = false; }
  });
  label.append(file); panel.append(label, preview, remove, error); container.append(panel);
}
