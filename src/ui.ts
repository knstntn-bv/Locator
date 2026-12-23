export const icons = {
  check: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6"/><circle cx="12" cy="7" r=".8" fill="currentColor" stroke="none"/>',
  warning: '<path d="M10.3 4a2 2 0 0 1 3.4 0l8 14a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3Z"/><path d="M12 9v5"/><circle cx="12" cy="17" r=".8" fill="currentColor" stroke="none"/>',
  error: '<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6m0-6-6 6"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/>',
  location: '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',
  star: '<path d="m12 2.8 2.85 5.78 6.38.93-4.62 4.5 1.09 6.36L12 17.37l-5.7 3 1.09-6.36-4.62-4.5 6.38-.93Z"/>',
  logout: '<path d="M9 4H4v16h5m5-12 4 4-4 4m-6-4h14"/>',
  trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
  external: '<path d="M14 3h7v7m0-7L10 14M10 3H4a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-6"/>',
};
export function icon(name: keyof typeof icons) {
  const span = document.createElement('span'); span.className = 'ui-icon';
  span.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
  return span;
}
export function closeButton(close: () => void) {
  const button = document.createElement('button'); button.type = 'button';
  button.className = 'icon-button dialog-close'; button.textContent = '×';
  button.setAttribute('aria-label', 'Закрыть'); button.onclick = close; return button;
}
export function closeOnBackdrop(dialog: HTMLDialogElement) {
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close();
  });
}
export function listHeader(title: HTMLHeadingElement) {
  const header = document.createElement('header'); header.className = 'list-header';
  header.append(title); return header;
}
export function labelTable(table: HTMLTableElement) {
  const labels = [...table.querySelectorAll('th')].map(cell => cell.textContent || '');
  table.querySelectorAll('tbody tr').forEach(row => row.querySelectorAll('td').forEach((cell, index) => {
    if (index > 0) cell.dataset.label = labels[index];
  }));
}
export function confirmAction(title: string, message: string, action = 'Удалить'): Promise<boolean> {
  return new Promise(resolve => {
    const previous = document.activeElement as HTMLElement | null;
    const dialog = document.createElement('dialog'); dialog.className = 'confirm-dialog';
    const heading = document.createElement('h2'); heading.id = 'confirm-title'; heading.textContent = title;
    dialog.setAttribute('aria-labelledby', heading.id);
    const text = document.createElement('p'); text.textContent = message;
    const footer = document.createElement('div'); footer.className = 'edit-actions';
    const cancel = document.createElement('button'); cancel.textContent = 'Отмена'; cancel.onclick = () => dialog.close();
    const accept = document.createElement('button'); accept.textContent = action; accept.className = 'danger-button';
    accept.onclick = () => dialog.close('confirmed'); footer.append(cancel, accept);
    dialog.append(heading, text, footer); document.body.append(dialog);
    dialog.addEventListener('close', () => { const accepted = dialog.returnValue === 'confirmed'; dialog.remove(); previous?.focus(); resolve(accepted); }, { once: true });
    dialog.showModal(); cancel.focus();
  });
}
