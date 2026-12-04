/**
 * 世界书面板：酒馆的「已启用的世界书」只列全局世界书，编辑器也不会自动打开这张卡的书，
 * 看起来就像"没加载"。这里做两件事：
 * 1. 写清楚现在实际加载了哪些书（按 这张卡 / 聊天 / 用户设定 / 全局 分组），书名可以点，点了就在编辑器里打开。
 *    电脑上写在标题栏里（一行，放不下截断）；手机上写在标题栏下面、跟着页面滚走：
 *    手机上要换行，书多了会很高，放在钉住的标题栏里会挡住内容，打开输入法时更是什么都看不到；
 * 2. 换卡或开新聊天后第一次打开面板时，如果编辑器是空的、或者还停在一本这次没加载的书上，就自动打开这张卡的书。
 *    同一个聊天里，你自己选了别的书就不再动它。
 */
import { t } from '../i18n/i18n';
import { ctx } from '../st/st';
import { currentBookScopes } from '../tools/flow/capture';
import { isPhone } from '../ui/Menu';
import { openDrawers, sheetNoteElement } from './drawers';

function editorSelect(): HTMLSelectElement | null {
  return document.getElementById('world_editor_select') as HTMLSelectElement | null;
}

function selectedBook(): string {
  const sel = editorSelect();
  return sel && sel.value !== '' ? (sel.selectedOptions[0]?.textContent ?? '') : '';
}

export function openBookInEditor(name: string): void {
  const sel = editorSelect();
  if (!sel) return;
  const opt = [...sel.options].find((o) => o.value !== '' && o.textContent === name);
  if (!opt || sel.value === opt.value) return;
  sel.value = opt.value;
  const $ = window.jQuery;
  if ($) $(sel).trigger('change');
  else sel.dispatchEvent(new Event('change', { bubbles: true }));
}

function loadedGroups(): { label: string; books: string[] }[] {
  const s = currentBookScopes();
  return [
    { label: t('这张卡'), books: [...s.character] },
    { label: t('这个聊天'), books: [...s.chat] },
    { label: t('用户人设'), books: [...s.persona] },
    { label: t('全局'), books: [...s.global] },
  ].filter((g) => g.books.length);
}

/** 手机上的位置：标题栏下面，内容最上面 */
function phoneSlot(head: HTMLElement): HTMLElement {
  let slot = head.nextElementSibling as HTMLElement | null;
  if (!slot?.classList.contains('rbt-world-loaded')) {
    slot = document.createElement('div');
    slot.className = 'rbt-sheet-note rbt-world-loaded';
    head.after(slot);
  }
  return slot;
}

function render(): void {
  const headNote = sheetNoteElement('worldinfo');
  const head = headNote?.closest<HTMLElement>('.rbt-sheet-head');
  if (!headNote || !head) return;
  const slot = phoneSlot(head);
  const note = isPhone() ? slot : headNote;
  headNote.textContent = headNote.title = '';
  slot.textContent = slot.title = '';
  const groups = loadedGroups();
  if (!groups.length) {
    note.textContent = t('现在没有加载任何世界书');
    return;
  }
  const current = selectedBook();
  note.append(t('已加载 — '));
  groups.forEach((g, gi) => {
    if (gi) note.append(t('；'));
    note.append(`${g.label}${t('：')}`);
    g.books.forEach((b, bi) => {
      if (bi) note.append(t('、'));
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `rbt-note-book${b === current ? ' active' : ''}`;
      btn.textContent = b;
      btn.title = b === current ? t('编辑器里正在显示这本') : t('在编辑器里打开这本');
      btn.addEventListener('click', () => { openBookInEditor(b); render(); });
      note.append(btn);
    });
  });
  note.title = groups.map((g) => `${g.label}${t('：')}${g.books.join(t('、'))}`).join(t('；'));
}

let autoDoneFor = '';

function autoSelect(): void {
  const chatId = String(ctx().getCurrentChatId?.() ?? '');
  if (!chatId || autoDoneFor === chatId) return;
  autoDoneFor = chatId;
  const groups = loadedGroups();
  const loaded = groups.flatMap((g) => g.books);
  const s = currentBookScopes();
  const preferred = [...s.character][0] ?? [...s.chat][0];
  if (!preferred) return;
  const current = selectedBook();
  if (!current || !loaded.includes(current)) openBookInEditor(preferred);
}

export function installWorldNote(): void {
  window.matchMedia?.('(max-width: 1000px)').addEventListener?.('change', render);
  openDrawers.subscribe((open) => {
    if (!open.includes('worldinfo')) return;
    autoSelect();
    render();
  });
  // Keep the highlighted name in sync when the user picks a book in ST's own dropdown.
  document.addEventListener('change', (e) => {
    if ((e.target as HTMLElement)?.id === 'world_editor_select') render();
  });
}
