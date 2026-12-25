type View = 'people' | 'profile' | 'inbox' | 'plans' | 'attendees';

export function setupNavigation(dialog: HTMLDialogElement, content: HTMLElement, title: HTMLElement,
  render: (scroll?: number) => void, hooks: {menu(): void; closeMenu(): void}, canOpen: (name:string)=>boolean) {
  let view: View = 'people', profile = '';
  let previous: View | undefined, previousScroll = 0;
  function back() {
    if (view === 'profile' && previous) {
      view = previous;
      previous = undefined;
      render(previousScroll);
      title.focus();
    } else {
      dialog.close();
      if (view !== 'attendees') hooks.menu();
    }
  }
  function open(next: View, name = '') {
    if (!canOpen(name)) return;
    if (dialog.open && next === 'profile' && view !== 'profile') {
      previous = view; previousScroll = content.scrollTop;
    }
    if (dialog.open && (next === 'profile' || next === 'attendees')) {
      // A card opened from a plan can be above this very dialog.
      dialog.close();
      dialog.showModal();
    }
    view = next; profile = name;
    if (!dialog.open) {
      hooks.closeMenu();
      dialog.showModal();
    }
    render();
    title.focus();
  }
  return {
    open, back,
    get view() { return view; },
    get previous() { return previous; },
    get profile() { return profile; },
    clearPrevious() { previous = undefined; },
    reset() { previous = undefined; profile = ''; view = 'people'; }
  };
}
