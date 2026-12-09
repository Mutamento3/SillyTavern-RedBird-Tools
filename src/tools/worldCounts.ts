/**
 * 每本世界书启用了几条、一共几条（角色档案里每本书下面写「28 / 30 条启用」）。
 * 第一次用到某本书时读一次；酒馆保存了某本书（在世界书面板里开关、改条目）就按存下的内容重算那本。
 */
import { t } from '../i18n/i18n';
import { signal } from '@preact/signals';
import { ctx, type Any } from '../st/st';

const counts = signal<Record<string, { on: number; total: number }>>({});
const asked = new Set<string>();
let listening = false;

/** 按读到的内容算条数。不是一本世界书（读不到、文件没了）就不写，返回 false。 */
function count(name: string, data: Any): boolean {
  if (!data?.entries || typeof data.entries !== 'object') return false;
  const list: Any[] = Object.values(data.entries);
  counts.value = { ...counts.value, [name]: { on: list.filter((e) => !e?.disable).length, total: list.length } };
  return true;
}

async function load(name: string): Promise<void> {
  // 读不到就不写条数；过 30 秒以后再显示时重读一次（手机网络断了一下这种）。不马上重读：文件没了的书每次重画都会去读
  let ok = false;
  try { ok = count(name, await ctx().loadWorldInfo?.(name)); } catch { /* 下面重试 */ }
  if (!ok) setTimeout(() => asked.delete(name), 30000);
}

/** 「28 / 30 条启用」：每本一样的写法、一样的灰字（关一部分很常见，不当成警告）；还没读到时 undefined（读到后界面会自己更新）。 */
export function entriesText(name: string): string | undefined {
  if (!listening) {
    listening = true;
    const c = ctx();
    c.eventSource?.on(c.eventTypes?.WORLDINFO_UPDATED, (n: string, data: Any) => { if (asked.has(n)) count(n, data); });
  }
  const c = counts.value[name];
  if (!c && !asked.has(name)) { asked.add(name); void load(name); }
  if (!c) return undefined;
  return t('{on} / {total} 条启用', { on: c.on, total: c.total });
}
