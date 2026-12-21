/**
 * 全局工具箱 › 备份 › 世界书备份：列出备份、用备份恢复。
 * 备份有两种（cards.ts 里存）：替换世界书前存的整本世界书，和用世界书更新角色卡前存的卡里那份（文件里有 character_book）。
 * 恢复前把现在的版本也备份一次，恢复错了还能再换回来。
 */
import { signal } from '@preact/signals';
import { t } from '../../i18n/i18n';
import { backupTime } from '../../core/cards';
import { confirmText, ctx, loaded, settings, toast, type Any } from '../../st/st';
import { refreshEnv } from '../env/env';
import { archiveVersion, backupCardBook, backupWorld, ensureFullCharacter, findChar, worldNames } from './cards';

export type WorldBackup = { file: string; world: string; at: string };

/** 读文件后才知道的：哪一种、哪张卡、几条；读不到 = missing */
export interface BackupInfo { missing: boolean; card: boolean; avatar: string; count: number }

const infos = new Map<string, BackupInfo>();
/** 读完一批备份信息后加一，列表重画 */
export const backupInfoTick = signal(0);

async function readBackup(file: string): Promise<Any | null> {
  try {
    const res = await fetch(`/user/files/${encodeURIComponent(file)}`, { cache: 'no-cache' });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function infoOf(data: Any | null): BackupInfo {
  if (!data) return { missing: true, card: false, avatar: '', count: 0 };
  if (data.character_book) return { missing: false, card: true, avatar: String(data.rbtBackupOf ?? ''), count: (data.character_book.entries ?? []).length };
  return { missing: false, card: false, avatar: '', count: Object.keys(data.entries ?? {}).length };
}

/** 全部备份，最新的在前 */
export function worldBackups(): WorldBackup[] {
  return settings().worldBackups.slice().reverse();
}

export function backupInfo(file: string): BackupInfo | undefined {
  return infos.get(file);
}

/** 读还没读过的备份文件（每个文件这次打开页面只读一次） */
export async function loadBackupInfos(list: WorldBackup[]): Promise<void> {
  const todo = list.filter((b) => !infos.has(b.file));
  if (!todo.length) return;
  await Promise.all(todo.map(async (b) => { infos.set(b.file, infoOf(await readBackup(b.file))); }));
  backupInfoTick.value++;
}

/** 卡的名字（卡删了用备份里记的世界书名） */
export function backupCardName(b: WorldBackup, info: BackupInfo): string {
  return findChar(info.avatar)?.char?.name ?? b.world;
}

export async function restoreBackup(b: WorldBackup): Promise<void> {
  const data = await readBackup(b.file);
  if (!data) {
    infos.set(b.file, infoOf(null));
    backupInfoTick.value++;
    toast('error', t('备份文件已不在，没能恢复。'));
    return;
  }
  if (data.character_book) await restoreCard(b, data);
  else await restoreWorld(b, data);
}

async function restoreWorld(b: WorldBackup, data: Any): Promise<void> {
  const name = b.world;
  const { rbtBackupOf: _, ...book } = data;
  const n = Object.keys(book.entries ?? {}).length;
  const wi = loaded.worldInfo;
  const exists = worldNames().includes(name);
  const time = backupTime(b.at);
  let body = t('这本世界书已删除。恢复后会重新创建它（{n} 条），不会自动绑定到角色卡。', { n });
  if (exists) {
    const cur = await wi?.loadWorldInfo?.(name);
    body = t('换回 {time} 备份的版本（{n} 条）。现在的版本（{m} 条）会先自动备份，恢复后也能再换回来。', { time, n, m: Object.keys(cur?.entries ?? {}).length });
  }
  if (!await confirmText(t('恢复世界书「{name}」？', { name }), body, t('恢复'))) return;
  try {
    if (!wi?.saveWorldInfo) throw new Error(t('读不到酒馆的世界书功能'));
    if (exists) await backupWorld(name);
    await wi.saveWorldInfo(name, book, true);
    await wi.updateWorldInfoList?.();
    wi.reloadEditor?.(name);
    refreshEnv();
    archiveVersion.value++;
    toast('success', exists ? t('已恢复世界书「{name}」。恢复前的版本已备份。', { name }) : t('已恢复世界书「{name}」。', { name }));
  } catch (e) {
    toast('error', t('没能恢复世界书「{name}」。请再试一次。（{msg}）', { name, msg: String((e as Error)?.message ?? e) }));
  }
}

async function restoreCard(b: WorldBackup, data: Any): Promise<void> {
  const avatar = String(data.rbtBackupOf ?? '');
  await ensureFullCharacter(avatar);
  const f = findChar(avatar);
  if (!f) {
    toast('error', t('角色卡已删除，没能恢复。'));
    return;
  }
  const card = f.char.name;
  const book = data.character_book;
  const n = (book.entries ?? []).length;
  const time = backupTime(b.at);
  const old = f.char.data?.character_book;
  const body = old
    ? t('卡里的世界书换回 {time} 备份的版本（{n} 条）。现在卡里的版本会先自动备份。以后导出或分享这张卡，带的是恢复后的版本。', { time, n })
    : t('卡里的世界书换回 {time} 备份的版本（{n} 条）。以后导出或分享这张卡，带的是恢复后的版本。', { time, n });
  if (!await confirmText(t('恢复「{card}」卡里的世界书？', { card }), body, t('恢复'))) return;
  try {
    if (old) await backupCardBook(avatar, b.world, old);
    const res = await fetch('/api/characters/merge-attributes', { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify({ avatar, data: { character_book: book } }) });
    if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
    if (f.char.data) f.char.data.character_book = book;
    refreshEnv();
    archiveVersion.value++;
    toast('success', old ? t('已恢复「{card}」卡里的世界书。恢复前的版本已备份。', { card }) : t('已恢复「{card}」卡里的世界书。', { card }));
  } catch (e) {
    toast('error', t('没能恢复「{card}」卡里的世界书。请再试一次。（{msg}）', { card, msg: String((e as Error)?.message ?? e) }));
  }
}
