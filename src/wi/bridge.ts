/**
 * 红鸟版世界书编辑器和酒馆之间的那一层。原则：不另存一份数据、不另记一份状态。
 * - 正在编辑哪本书：就是酒馆编辑器下拉框（#world_editor_select）选的那本。工具箱别处（自动打开这张卡的书、
 *   从全局工具箱点书名打开）都是改这个下拉框，红鸟版跟着变。
 * - 书的数据：酒馆缓存里的那个对象（loadWorldInfo 给的就是它，酒馆自己的编辑器也改它），改完用酒馆的 saveWorldInfo 存。
 * - 全局设置：改酒馆面板里原来的那些输入框并触发事件，由酒馆自己的代码记下、存档、通知别的插件。
 * - 整本书的操作（新建、导入、导出、重命名、复制、删除）：点酒馆原来的按钮，用酒馆自己的确认框和流程。
 */
import { signal } from '@preact/signals';
import { ctx, loaded } from '../st/st';
import { openBookInEditor } from '../shell/worldNote';
import type { WiData } from './model';

/** 书、书的内容、全局设置变了就加一，界面重新读。 */
export const wiTick = signal(0);
const bump = () => { wiTick.value++; };

function select(): HTMLSelectElement | null {
  return document.getElementById('world_editor_select') as HTMLSelectElement | null;
}

export function bookNames(): string[] {
  const names = loaded.worldInfo?.world_names;
  return Array.isArray(names) ? [...names] : [];
}

/** 酒馆编辑器现在选的书（没选是空字符串）。 */
export function editorBook(): string {
  const sel = select();
  return sel && sel.value !== '' ? (sel.selectedOptions[0]?.textContent ?? '') : '';
}

export function openBook(name: string): void {
  openBookInEditor(name);
}

export async function loadBook(name: string): Promise<WiData | null> {
  if (!name) return null;
  const data = await loaded.worldInfo?.loadWorldInfo?.(name);
  return data && typeof data === 'object' && data.entries ? (data as WiData) : null;
}

/** 存：文字类的改动传 now=false（酒馆自己会等一会儿再存，连续打字只存一次），开关、批量改传 true。 */
export async function saveBook(name: string, data: WiData, now: boolean): Promise<void> {
  await loaded.worldInfo?.saveWorldInfo?.(name, data, now);
}

/** 酒馆编辑器重新画这本书（切回酒馆原版、或别处改了书之后）。 */
export function redrawStEditor(name: string): void {
  if (name) loaded.worldInfo?.reloadEditor?.(name);
}

function clickSt(id: string): void {
  const el = document.getElementById(id);
  if (!el) return;
  const $ = window.jQuery;
  if ($) $(el).trigger('click');
  else el.click();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * 酒馆的「重命名」「复制」按钮只认它编辑器里正在显示的那本书。
 * 先让编辑器换到这本（全局工具箱里打开的书不一定是编辑器里那本），等它换好再点。
 */
async function withStBook(name: string, id: string): Promise<void> {
  if (editorBook() !== name) {
    openBook(name);
    for (let i = 0; i < 30 && editorBook() !== name; i++) await sleep(100);
    if (editorBook() !== name) return;
    // 酒馆换书后要重新画编辑器、重新绑按钮
    await sleep(500);
  }
  clickSt(id);
}

/** 新建、导入：和哪本书无关，直接点酒馆的按钮。重命名、复制：先确认编辑器里是这本书。 */
export const bookActions = {
  create: () => clickSt('world_create_button'),
  import: () => clickSt('world_import_button'),
  rename: (name: string) => withStBook(name, 'world_popup_name_button'),
  duplicate: (name: string) => withStBook(name, 'world_duplicate'),
};

export function newEntry(name: string, data: WiData): number | null {
  const e = loaded.worldInfo?.createWorldInfoEntry?.(name, data);
  return e && Number.isInteger(e.uid) ? e.uid : null;
}

export function duplicateEntry(data: WiData, uid: number): number | null {
  const e = loaded.worldInfo?.duplicateWorldInfoEntry?.(data, uid);
  return e && Number.isInteger(e.uid) ? e.uid : null;
}

/** 不弹酒馆的确认框（确认由我们自己问过了）。 */
export async function deleteEntry(data: WiData, uid: number): Promise<boolean> {
  return !!(await loaded.worldInfo?.deleteWorldInfoEntry?.(data, uid, { silent: true }));
}

/** 移到 / 复制到另一本书。酒馆会自己存两本书、提示结果。 */
export async function moveEntry(from: string, to: string, uid: number, keep: boolean): Promise<boolean> {
  return !!(await loaded.worldInfo?.moveWorldInfoEntry?.(from, to, uid, { deleteOriginal: !keep }));
}

// —— 全局设置 ——

export interface GlobalNum { id: string; label: string; unit?: string; /** 0 表示不限 */ zeroIsNone?: boolean }

/** 读酒馆面板里那个输入框的值（酒馆启动时已经填好，和酒馆内存里的一致）。 */
export function stInput(id: string): HTMLInputElement | HTMLSelectElement | null {
  return document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null;
}

export function readNum(id: string): number {
  return Number(stInput(id)?.value ?? 0) || 0;
}

export function numRange(id: string): { min: number; max: number; step: number } {
  const el = stInput(id) as HTMLInputElement | null;
  return { min: Number(el?.min || 0), max: Number(el?.max || 9999), step: Number(el?.step || 1) || 1 };
}

export function writeNum(id: string, v: number): void {
  const el = stInput(id);
  if (!el) return;
  const { min, max } = numRange(id);
  const n = Math.min(max, Math.max(min, Math.round(v)));
  const $ = window.jQuery;
  if ($) $(el).val(n).trigger('input');
  else { el.value = String(n); el.dispatchEvent(new Event('input', { bubbles: true })); }
  bump();
}

export function readCheck(id: string): boolean {
  return !!(stInput(id) as HTMLInputElement | null)?.checked;
}

export function writeCheck(id: string, v: boolean): void {
  const el = stInput(id) as HTMLInputElement | null;
  if (!el) return;
  el.checked = v;
  // 酒馆有的听 input，有的听 change，两个都发
  const $ = window.jQuery;
  if ($) $(el).trigger('input').trigger('change');
  else { el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }
  bump();
}

export function readSelect(id: string): string {
  return stInput(id)?.value ?? '';
}

export function writeSelect(id: string, v: string): void {
  const el = stInput(id);
  if (!el) return;
  const $ = window.jQuery;
  if ($) $(el).val(v).trigger('change');
  else { el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); }
  bump();
}

/** 已启用的（全局）世界书。 */
export function enabledBooks(): string[] {
  const sel = loaded.worldInfo?.selected_world_info;
  return Array.isArray(sel) ? [...sel] : [];
}

export function setEnabledBooks(names: string[]): void {
  const el = document.getElementById('world_info') as HTMLSelectElement | null;
  if (!el) return;
  const all = bookNames();
  for (const o of el.options) o.selected = names.includes(all[Number(o.value)] ?? '');
  const $ = window.jQuery;
  if ($) $(el).trigger('change');
  else el.dispatchEvent(new Event('change', { bubbles: true }));
  bump();
}

let installed = false;

/** 书换了、书的内容或全局设置变了，界面重新读。 */
export function installBridge(): void {
  if (installed) return;
  installed = true;
  const c = ctx();
  const types = c.eventTypes ?? c.event_types ?? {};
  for (const ev of [types.WORLDINFO_UPDATED, types.WORLDINFO_SETTINGS_UPDATED, types.CHAT_CHANGED]) {
    if (ev) c.eventSource?.on?.(ev, bump);
  }
  // 编辑器下拉框换了书（我们自己换、工具箱别处换、酒馆自己换都算）
  document.addEventListener('change', (e) => { if ((e.target as Element | null)?.id === 'world_editor_select') bump(); }, true);
  const $ = window.jQuery;
  // jQuery 的 trigger('change') 不走原生事件，另外再听一次
  if ($) $(document).on('change', '#world_editor_select', bump);
}
