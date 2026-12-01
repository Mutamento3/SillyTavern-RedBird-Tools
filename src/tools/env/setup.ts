/**
 * 全局 / 本卡专用（规则见 dev/角色档案重做-spec.md）。
 *
 * - 全局 = 酒馆现在的设置，不另外存。本卡专用存在 profiles[卡]，只存和全局不一样的项。
 * - 进卡换上本卡专用之前，把这些项原来是什么记进 settings().baseline；离卡时换回去（见 core/setup.ts leavePlan）。
 *   只记本卡专用的项。这张卡换上的模型（卡专用或预设专用）也记，离卡换回全局模型。关掉别的卡的书、正则归属这些规则改的，改了就留着，不记、不换回。
 * - 角色档案里改的才算本卡专用（setCardItem）；酒馆面板里改的是全局，除非那一项已经是本卡专用（模型除外，见 leaveCard）。
 *
 * 项的键：preset（预设名）/ model / w:书名（开 / 关）/ r:正则 id（开 / 关）。
 * 美化（cardLook.ts 自己换、自己换回）和人设（酒馆自己的「连接到角色」）不走这里。
 */
import { APP_NAME, charaFileName, ctx, currentCharacter, loaded, reloadChatSafe, runSlash, saveSettings, settings, slashQuote, toast, type Any, type Baseline, type EnvProfile } from '../../st/st';
import { markDeleted } from '../../st/store';
import { leavePlan, migrateProfile, migrateWorlds, unnamedRegex, worldDefault, type WorldFacts } from '../../core/setup';
import { currentModel, modelLabel, modelsApply, presetBindsConnection, presetConnection, sameModel, setModel, withoutModelGuard, writePresetModel, type ModelChoice } from '../model';
import { updateSource } from '../sources';
import { openDrawer } from '../../shell/drawers';
import { archiveVersion, currentPresetName, presetApi, presetNames, switchPreset, worldNames } from '../cards/cards';

const GLOBAL = 0; // ST regex SCRIPT_TYPES.GLOBAL

export function globalWorlds(): string[] {
  return [...(loaded.worldInfo?.selected_world_info ?? [])];
}
export function globalRegex(): Any[] {
  return loaded.regexEngine?.getScriptsByType?.(GLOBAL) ?? [];
}

// ------------------------------------------------------------- profile ---

/** 这张卡的本卡专用（读到旧格式就转成新格式并存回去）。 */
export function profileOf(avatar: string): EnvProfile | undefined {
  const s = settings();
  const p = s.profiles[avatar];
  if (!p) return undefined;
  // 酒馆的世界书 / 正则模块、角色列表没读到时不转：转的时候要知道现在开着哪些、哪本书是哪张卡的，读不到会转错
  if (!loaded.worldInfo || !loaded.regexEngine || !(ctx().characters ?? []).length) return p;
  let next = migrateProfile(p, { worldsOn: globalWorlds(), regex: globalRegex().map((r: Any) => ({ id: String(r.id), name: r.scriptName, on: !r.disabled })) });
  if (next.v !== 2) {
    const known = worldNames();
    const { worlds, attach } = migrateWorlds(next.worlds ?? {}, worldFacts(avatar), known.length ? new Set(known) : undefined);
    if (attach.length && findCharacter(avatar)) setAttached(avatar, [...attachedBooks(avatar), ...attach]);
    next = { ...next, v: 2 };
    if (Object.keys(worlds).length) next.worlds = worlds; else delete next.worlds;
  }
  if (next !== p) {
    if (profileEmpty(next)) { delete s.profiles[avatar]; markDeleted('profiles', avatar); saveSettings(); return undefined; }
    s.profiles[avatar] = { ...next, updatedAt: p.updatedAt ?? p.savedAt ?? new Date().toISOString() };
    saveSettings();
  }
  return s.profiles[avatar];
}

/** 所有卡的旧格式都转一遍（启动时调用；store 合并回来的旧格式，读的时候也会再转）。 */
export function migrateAll(): void {
  for (const avatar of Object.keys(settings().profiles)) profileOf(avatar);
  const s = settings() as unknown as Record<string, unknown>;
  // 两个开关去掉了：本卡专用的一定会换上
  if ('autoApplyEnv' in s || 'cardLook' in s) { delete s.autoApplyEnv; delete s.cardLook; saveSettings(); }
}

export function profileEmpty(p: EnvProfile): boolean {
  return !p.preset && !p.model && !p.theme && !Object.keys(p.worlds ?? {}).length && !Object.keys(p.regex ?? {}).length;
}

/** 这张卡哪些项是本卡专用（美化、人设除外）。 */
export function overriddenKeys(p: EnvProfile | undefined): string[] {
  if (!p) return [];
  return [
    ...(p.preset ? ['preset'] : []),
    ...(p.model ? ['model'] : []),
    ...Object.keys(p.worlds ?? {}).map((w) => `w:${w}`),
    ...Object.keys(p.regex ?? {}).map((id) => `r:${id}`),
  ];
}

function writeProfile(avatar: string, cardName: string, edit: (p: EnvProfile) => void): void {
  const s = settings();
  const p: EnvProfile = { ...(profileOf(avatar) ?? { cardName }) };
  if (p.worlds) p.worlds = { ...p.worlds };
  if (p.regex) p.regex = { ...p.regex };
  edit(p);
  p.cardName = cardName;
  p.v = 2;
  p.updatedAt = new Date().toISOString();
  if (p.worlds && !Object.keys(p.worlds).length) delete p.worlds;
  if (p.regex && !Object.keys(p.regex).length) delete p.regex;
  if (profileEmpty(p)) { delete s.profiles[avatar]; markDeleted('profiles', avatar); }
  else s.profiles[avatar] = p;
  saveSettings();
  archiveVersion.value++;
}

/** 把一项写进 / 移出这张卡的记录（value === undefined = 移出）。 */
function setProfileKey(p: EnvProfile, key: string, value: unknown): void {
  if (key === 'preset') { if (value === undefined) delete p.preset; else p.preset = { api: presetApi(), name: String(value) }; }
  else if (key === 'model') { if (value === undefined) delete p.model; else p.model = value as ModelChoice; }
  else if (key.startsWith('w:')) { const w = key.slice(2); p.worlds ??= {}; if (value === undefined) delete p.worlds[w]; else p.worlds[w] = !!value; }
  else if (key.startsWith('r:')) { const id = key.slice(2); p.regex ??= {}; if (value === undefined) delete p.regex[id]; else p.regex[id] = !!value; }
}

/** 本卡专用记录里这一项的值（预设返回名字）。 */
export function profileValue(p: EnvProfile, key: string): unknown {
  if (key === 'preset') return p.preset?.name;
  if (key === 'model') return p.model;
  if (key.startsWith('w:')) return p.worlds?.[key.slice(2)];
  if (key.startsWith('r:')) return p.regex?.[key.slice(2)];
  return undefined;
}

// ---------------------------------------------------------------- live ---

/** 现在酒馆里这一项是什么（正则不在了 = undefined）。 */
export function liveValue(key: string): unknown {
  if (key === 'preset') return currentPresetName();
  if (key === 'model') return currentModel();
  if (key.startsWith('w:')) return globalWorlds().includes(key.slice(2));
  if (key.startsWith('r:')) {
    const r = globalRegex().find((x: Any) => String(x.id) === key.slice(2));
    return r ? !r.disabled : undefined;
  }
  return undefined;
}

export function sameValue(key: string, a: unknown, b: unknown): boolean {
  return key === 'model' ? sameModel(a as ModelChoice | null, b as ModelChoice | null) : a === b;
}

/**
 * 把几项换成给的值。先换预设（换预设可能顺带换模型，所以模型在后面），世界书用 /world，正则一次存好。
 * 预设总是在 withoutModelGuard 里换：这是工具箱要换的，不弹「模型被预设换掉了」。
 * `inChatLoad`：在酒馆换聊天的过程中（CHAT_CHANGED 里）调用，只改显示的正则要等聊天载入完再重画。
 * `quiet`：玩家自己在角色档案里换的，换预设顺带换掉模型时不弹提示。没带模型、也不是玩家换的，照常让「模型被预设换掉了」的提示把模型换回来。
 * 返回换成功的项。
 */
export async function applyLive(changes: Record<string, unknown>, { inChatLoad = false, quiet = false } = {}): Promise<string[]> {
  const done: string[] = [];
  const preset = changes.preset as string | undefined;
  const model = changes.model as ModelChoice | null | undefined;
  if (preset && preset !== currentPresetName() && presetNames().includes(preset)) {
    const ok = model || quiet ? await withoutModelGuard(() => switchPreset(preset)) : await switchPreset(preset);
    if (ok) done.push('preset');
  }
  if (model && !sameModel(model, currentModel())) {
    if (await withoutModelGuard(() => setModel(model))) done.push('model');
  }
  for (const [key, v] of Object.entries(changes)) {
    if (!key.startsWith('w:') || liveValue(key) === !!v) continue;
    await runSlash(`/world state=${v ? 'on' : 'off'} silent=true ${slashQuote(key.slice(2))}`);
    if (liveValue(key) === !!v) done.push(key);
  }
  const rx = Object.entries(changes).filter(([k, v]) => k.startsWith('r:') && liveValue(k) !== undefined && liveValue(k) !== !!v);
  if (rx.length) {
    const want = new Map(rx.map(([k, v]) => [k.slice(2), !v]));
    const re = loaded.regexEngine;
    const next = globalRegex().map((r: Any) => (want.has(String(r.id)) ? { ...r, disabled: want.get(String(r.id)) } : r));
    await re?.saveScriptsByType(next, GLOBAL);
    saveSettings();
    done.push(...rx.map(([k]) => k));
    // 只改显示的正则要重画消息才看得到。酒馆正在换聊天时不能马上重画（各个监听者会跑两遍），等它载完
    const chatId = ctx().getCurrentChatId?.();
    if (chatId && next.some((r: Any) => want.has(String(r.id)) && r.markdownOnly)) {
      if (!inChatLoad) await reloadChatSafe();
      else setTimeout(() => { if (ctx().getCurrentChatId?.() === chatId) void reloadChatSafe(); }, 1000);
    }
  }
  return done;
}

// ------------------------------------------------------------ baseline ---

function baseline(): Baseline | undefined {
  return settings().baseline;
}

/**
 * 进卡（或在角色档案里改）时：这几项原来是什么（before）记下来。同一张卡已经记过的项，原值不变。
 * after 先记成要换成的值，换完再用 settleBaseline 改成实际换成的。
 */
export function recordBaseline(avatar: string, targets: Record<string, unknown>): void {
  const s = settings();
  if (!Object.keys(targets).length) return;
  if (!s.baseline || s.baseline.avatar !== avatar) s.baseline = { avatar, items: {} };
  for (const [key, after] of Object.entries(targets)) {
    const old = s.baseline.items[key];
    s.baseline.items[key] = { before: old ? old.before : liveValue(key), after };
  }
  saveSettings();
}

/** 换完以后：没换成的项，after 改成现在实际的值（不然离卡时会把全局的值当成玩家改的，存进这张卡）。 */
export function settleBaseline(avatar: string, keys: string[], done: string[]): void {
  const b = baseline();
  if (!b || b.avatar !== avatar) return;
  for (const k of keys) if (!done.includes(k) && b.items[k]) b.items[k].after = liveValue(k);
  saveSettings();
}

/**
 * 离开记了原值的那张卡（换卡、回首页、进群聊）：本卡专用的项在别处改过的，记进那张卡；
 * 还是进卡时换上的，换回原来的。`noSave`：刷新页面后第一次离开，不知道这期间在哪改的，只换回、不记。
 */
export async function leaveCard({ noSave = false, inChatLoad = false } = {}): Promise<void> {
  const b = baseline();
  if (!b) return;
  const p = profileOf(b.avatar);
  const live: Record<string, unknown> = {};
  for (const key of Object.keys(b.items)) { const v = liveValue(key); if (v !== undefined) live[key] = v; }
  const keys = new Set(overriddenKeys(p));
  // 换了 API：现在的预设是另一种 API 的，不能记成这张卡的
  if (p?.preset && p.preset.api !== presetApi()) keys.delete('preset');
  // 模型不记：换预设时酒馆会把预设里存的模型一起换上（「将预设与 API 配置绑定」默认开着），
  // 分不清是玩家改的还是预设带进来的，记了就会把玩家没选过的模型存成这张卡的。要改这张卡的模型，在角色档案里改
  keys.delete('model');
  const { restore, save } = leavePlan(b.items, live, noSave ? new Set() : keys, sameValue);
  // 改成和默认一样的：这张卡不用再单独记
  if (Object.keys(save).length && p) writeProfile(b.avatar, p.cardName, (q) => { for (const [k, v] of Object.entries(save)) setProfileKey(q, k, cardDefault(b.avatar, k) === v ? undefined : v); });
  delete settings().baseline;
  saveSettings();
  await applyLive(restore, { inChatLoad });
}

// ------------------------------------------------- 角色档案里改的 ---

const isCurrent = (avatar: string) => String(currentCharacter()?.avatar ?? '') === avatar;

/**
 * 在角色档案里改一项：value 是要用的值 → 存成本卡专用；null → 回到全局。
 * 正在聊的卡马上换；别的卡只改记录，下次进卡生效。
 * 选预设时，模型跟着换成这张卡的、或者这个预设推荐的（和进卡时一样）。
 */
export async function setCardItem(avatar: string, cardName: string, key: string, value: unknown): Promise<void> {
  if (value === null) {
    writeProfile(avatar, cardName, (p) => setProfileKey(p, key, undefined));
    const b = baseline();
    if (isCurrent(avatar) && b?.avatar === avatar && key in b.items) {
        const before = b.items[key].before;
      const changes: Record<string, unknown> = { [key]: before };
      // 模型按「角色卡专用 > 预设专用 > 全局」重新定：去掉预设或模型后可能还有另一个专用模型；都没有就换回原来的全局模型
      const m = key === 'preset' || key === 'model' ? modelFor(avatar, key === 'preset' ? String(before) : currentPresetName()) : undefined;
      if (m) { recordBaseline(avatar, { model: m }); changes.model = m; }
      else if (key === 'preset' && b.items.model) { changes.model = b.items.model.before; delete b.items.model; }
      if (!(key === 'model' && m)) delete b.items[key];
      saveSettings();
      const done = await applyLive(changes, { quiet: true });
      if (m) settleBaseline(avatar, ['model'], done);
      warnIfModelMissed(changes.model as ModelChoice | null | undefined);
    }
    return;
  }
  writeProfile(avatar, cardName, (p) => setProfileKey(p, key, value));
  if (!isCurrent(avatar)) return;
  recordBaseline(avatar, { [key]: value });
  const changes: Record<string, unknown> = { [key]: value };
  // 换预设时模型跟着换成这张卡的或这个预设专用的，也记原值，离卡换回全局模型
  const m = key === 'preset' ? modelFor(avatar, String(value)) : undefined;
  if (m) { recordBaseline(avatar, { model: m }); changes.model = m; }
  settleBaseline(avatar, m ? [key, 'model'] : [key], await applyLive(changes, { quiet: true }));
  warnIfModelMissed(changes.model as ModelChoice | undefined);
}

/** 在角色档案里换模型没换成（多半是那个 API 还没填密钥）：要说出来，不然看着像换好了 */
function warnIfModelMissed(m: ModelChoice | null | undefined): void {
  if (!m || sameModel(currentModel(), m)) return;
  toast('warning', `没能换成 ${modelLabel(m)}。这个 API 可能还没填密钥。点这里打开「API 设置」。`, '模型', { onclick: () => openDrawer('api') });
}

/**
 * 「让所有卡都用「X」」：现在的值变成全局，这张卡不再单独记这一项。只在正在聊、而且现在用的就是 X 时能用。
 * 返回撤销。
 */
export function makeGlobal(avatar: string, cardName: string, key: string): () => Promise<void> {
  const prev = profileOf(avatar);
  const prevValue = prev ? profileValue(prev, key) : undefined;
  const b = baseline();
  const prevItem = b?.avatar === avatar ? b.items[key] : undefined;
  writeProfile(avatar, cardName, (p) => setProfileKey(p, key, undefined));
  if (prevItem) { delete b!.items[key]; saveSettings(); }
  return async () => {
    writeProfile(avatar, cardName, (p) => setProfileKey(p, key, prevValue));
    if (prevItem && isCurrent(avatar)) {
      const st = settings();
      if (!st.baseline || st.baseline.avatar !== avatar) st.baseline = { avatar, items: {} };
      st.baseline.items[key] = prevItem;
      saveSettings();
    }
  };
}

/** 全局现在是什么：记了原值的用原值（那是进卡前的全局），没记的就是酒馆现在的。 */
export function globalValue(key: string): unknown {
  const b = baseline();
  if (b && key in b.items) return b.items[key].before;
  return liveValue(key);
}

/** 正在聊的卡专用了这一项（全局先收起来了）时，返回这张卡的名字；否则 null。 */
export function heldByCard(key: string): string | null {
  const b = baseline();
  return b && key in b.items && isCurrent(b.avatar) ? String(currentCharacter()?.name ?? '') : null;
}

/**
 * 全局工具箱里换全局：这一项收起了原值（baseline）时，原值改成新的，离卡时换回的就是它；
 * 正在聊的卡专用了这一项时，这张卡继续用自己的，否则直接换上。
 * 刷新页面后停在首页时，上一张卡的原值还收着（回到那张卡不用换），这时也要改原值，不然进出卡会换回旧的。
 */
export async function setGlobal(key: string, value: unknown): Promise<void> {
  const b = baseline();
  if (b && key in b.items && heldByCard(key) !== null) {
    b.items[key].before = value;
    saveSettings();
    archiveVersion.value++;
    return;
  }
  const modelWas = currentModel();
  if (key === 'preset') await switchPreset(String(value));
  else await applyLive({ [key]: value });
  // 原值记成实际换成的（没换成就还是现在的）；换预设时酒馆顺带换了模型的，模型的原值也跟着改
  if (b) {
    if (key in b.items) b.items[key].before = liveValue(key);
    if (key === 'preset' && 'model' in b.items && !sameModel(modelWas, currentModel())) b.items.model.before = currentModel();
    saveSettings();
  }
  archiveVersion.value++;
}

/** 刷新页面后停在首页：上一张卡收着这一项的原值（回到那张卡不用换）时，返回那张卡的名字；否则 null。 */
export function keptForCard(key: string): string | null {
  const b = baseline();
  if (!b || !(key in b.items) || isCurrent(b.avatar)) return null;
  return String(findCharacter(b.avatar)?.name ?? '');
}

/**
 * 预设专用模型：预设文件里存的 API 和模型（酒馆保存预设时顺手存进去的）。只在酒馆开着「将预设与 API 配置绑定」时算数，
 * 关着时酒馆换预设不换模型，工具箱也不换。没有是 null。
 */
export function presetModel(name: string): ModelChoice | null {
  if (!presetBindsConnection()) return null;
  const m = presetConnection(name);
  return m?.model ? m : null;
}

/**
 * 进这张卡、用这个预设时该换成的模型：角色卡专用模型 > 预设专用模型。都没有是 undefined（不换，用全局模型，
 * 也就是 API 面板里选的）。
 */
export function modelFor(avatar: string | undefined, preset: string): ModelChoice | undefined {
  return (avatar ? profileOf(avatar)?.model : undefined) ?? presetModel(preset) ?? undefined;
}

/** 正在聊的卡现在不用全局模型：用自己的（'card'）或预设专用模型（'preset'）。不是就 null。 */
export function modelHolder(): 'card' | 'preset' | null {
  const ch = currentCharacter();
  if (!ch) return null;
  if (profileOf(String(ch.avatar))?.model) return 'card';
  return presetModel(currentPresetName()) ? 'preset' : null;
}

/**
 * 改预设专用模型（写进预设文件，null = 不指定）。是正在用的预设、正在聊的卡又没设专用模型时，马上换上。
 * 返回存没存成。
 */
export async function setPresetModel(name: string, m: ModelChoice | null): Promise<boolean> {
  const ok = await writePresetModel(name, m);
  archiveVersion.value++;
  if (!ok) { toast('error', `没能改「${name}」的预设专用模型。刷新页面后再试一次。`, APP_NAME); return false; }
  if (modelsApply() && name === currentPresetName() && modelHolder() !== 'card') {
    // 正在聊的卡用的就是这个预设专用模型时，原值收着：去掉了就换回原来的全局模型，换了就记成新的
    const b = baseline();
    const held = b && 'model' in b.items && isCurrent(b.avatar) ? b.items.model : undefined;
    const want = modelFor(undefined, name) ?? (held?.before as ModelChoice | null | undefined) ?? undefined;
    if (want && !sameModel(want, currentModel())) { await applyLive({ model: want }); warnIfModelMissed(want); }
    if (held) { if (m) held.after = currentModel(); else delete b!.items.model; saveSettings(); }
  }
  return true;
}

/**
 * 以前在工具箱里给预设记的「推荐模型」写进预设文件，变成预设专用模型，然后删掉旧记录（只做一次，写不进去的下次再试）。
 */
export async function migratePresetModels(): Promise<void> {
  const names = new Set(presetNames());
  for (const [name, rec] of Object.entries(settings().presetInfo ?? {})) {
    if (!rec.model || !names.has(name)) continue;
    if (await writePresetModel(name, rec.model)) updateSource('preset', name, { model: undefined });
  }
}

/**
 * 全局工具箱里换全局模型（就是 API 面板里的模型）。正在聊的卡用自己的模型时只改收起来的全局，离开这张卡后换上；
 * 否则马上换。
 */
export async function setGlobalModel(m: ModelChoice): Promise<void> {
  await setGlobal('model', m);
  if (heldByCard('model') === null) warnIfModelMissed(m);
}

/**
 * 0.6.52 的全局模型是工具箱另记的一份，现在全局模型就是 API 面板里的。升级时换上一次，删掉旧记录。
 * 现在的预设有专用模型时不换（以前的规则里预设专用模型也排在前面）。
 */
export async function migrateGlobalModel(): Promise<void> {
  const s = settings();
  const m = s.globalModel;
  // 现在不是聊天补全：留着，换回聊天补全后再换
  if (!m || !modelsApply()) return;
  delete s.globalModel;
  saveSettings();
  if (!presetModel(String(globalValue('preset') ?? currentPresetName()))) await setGlobalModel(m);
}

/** 「改回全局」：这张卡的本卡专用全部去掉（美化、人设由调用方一起处理）。返回撤销。 */
export async function revertCard(avatar: string): Promise<() => Promise<void>> {
  const s = settings();
  const prev = s.profiles[avatar] ? structuredClone(s.profiles[avatar]) : undefined;
  const b = baseline();
  const prevBase = b?.avatar === avatar ? structuredClone(b) : undefined;
  delete s.profiles[avatar];
  markDeleted('profiles', avatar);
  if (prevBase && isCurrent(avatar)) {
    delete s.baseline;
    saveSettings();
    await applyLive(Object.fromEntries(Object.entries(prevBase.items).map(([k, v]) => [k, v.before])));
  } else saveSettings();
  archiveVersion.value++;
  return async () => {
    if (prev) { s.profiles[avatar] = { ...prev, updatedAt: new Date().toISOString() }; saveSettings(); archiveVersion.value++; }
    if (prevBase && isCurrent(avatar)) {
      s.baseline = prevBase;
      saveSettings();
      await applyLive(Object.fromEntries(Object.entries(prevBase.items).map(([k, v]) => [k, v.after])));
    }
  };
}

/** 显示名：正则 id → 名字。 */
export function regexName(id: string): string {
  const r = globalRegex().find((x: Any) => String(x.id) === id);
  return unnamedRegex(r?.scriptName);
}

// ------------------------------------------- 世界书属于哪张卡、附加世界书 ---

function findCharacter(avatar: string): Any | undefined {
  return (ctx().characters ?? []).find((c: Any) => c.avatar === avatar);
}

/** 挂在这张卡上的附加世界书（酒馆「附加世界书」）。 */
export function attachedBooks(avatar: string): string[] {
  const e = (loaded.worldInfo?.world_info?.charLore ?? []).find((x: Any) => x.name === charaFileName(avatar));
  return [...(e?.extraBooks ?? [])];
}

/** 改这张卡的附加世界书：用酒馆自己的函数（老版本酒馆没有时，照它的写法改）。 */
function setAttached(avatar: string, books: string[]): void {
  const file = charaFileName(avatar);
  const next = [...new Set(books.filter(Boolean))];
  const wi = loaded.worldInfo;
  if (typeof wi?.charSetAuxWorlds === 'function') wi.charSetAuxWorlds(file, next);
  else {
    const lore: Any[] = wi?.world_info?.charLore ?? [];
    const i = lore.findIndex((e) => e.name === file);
    if (!next.length) { if (i !== -1) lore.splice(i, 1); }
    else if (i === -1) lore.push({ name: file, extraBooks: next });
    else lore[i] = { ...lore[i], extraBooks: next };
    if (wi?.world_info) wi.world_info.charLore = lore;
    ctx().saveSettingsDebounced?.();
  }
  archiveVersion.value++;
}

export function attachBook(avatar: string, book: string): void {
  setAttached(avatar, [...attachedBooks(avatar), book]);
}
export function detachBook(avatar: string, book: string): void {
  setAttached(avatar, attachedBooks(avatar).filter((b) => b !== book));
}

/** 这张卡自己的书：自带的 + 附加的。 */
export function ownBooks(avatar: string): Set<string> {
  const out = new Set(attachedBooks(avatar));
  const w = findCharacter(avatar)?.data?.extensions?.world;
  if (w) out.add(w);
  return out;
}

/** 书名 → 用它的别的卡的名字（自带或附加；不含这张卡）。 */
export function bookOwners(avatar: string): Map<string, string> {
  const out = new Map<string, string>();
  const chars: Any[] = ctx().characters ?? [];
  for (const ch of chars) {
    if (ch.avatar === avatar) continue;
    const w = ch.data?.extensions?.world;
    if (w && !out.has(w)) out.set(w, ch.name);
  }
  for (const e of loaded.worldInfo?.world_info?.charLore ?? []) {
    if (e.name === charaFileName(avatar)) continue;
    const ch = chars.find((c) => charaFileName(c.avatar) === e.name);
    if (!ch) continue;
    for (const b of e.extraBooks ?? []) if (!out.has(b)) out.set(b, ch.name);
  }
  return out;
}

/** 真正的全局世界书：正在聊的卡换掉的，按进卡前的算。 */
export function trueGlobalWorlds(): string[] {
  const out = new Set(globalWorlds());
  const b = baseline();
  if (b) for (const [k, v] of Object.entries(b.items)) if (k.startsWith('w:')) { if (v.before) out.add(k.slice(2)); else out.delete(k.slice(2)); }
  return [...out];
}

export function worldFacts(avatar: string): WorldFacts {
  return { global: new Set(trueGlobalWorlds()), others: new Set(bookOwners(avatar).keys()), mine: ownBooks(avatar) };
}


/**
 * 这张卡没单独设时，全局书 / 全局正则开不开（undefined = 正则不在了）。
 * 世界书：全局的开，别的卡的书停用。正则：跟全局。
 */
export function cardDefault(avatar: string, key: string): boolean | undefined {
  if (key.startsWith('w:')) return worldDefault(key.slice(2), worldFacts(avatar));
  if (key.startsWith('r:')) {
    const g = globalValue(key);
    return g === undefined ? undefined : !!g;
  }
  return undefined;
}

/** 这张卡现在用不用这本全局书 / 这条全局正则（单独设了的照它，没设的按默认）。 */
export function cardUses(avatar: string, key: string): boolean | undefined {
  const p = profileOf(avatar);
  const own = p ? profileValue(p, key) : undefined;
  return own === undefined ? cardDefault(avatar, key) : !!own;
}

/** 角色档案里点「停用 / 启用」：和默认一样就删掉这张卡的记录，不一样就记下。 */
export async function setCardUse(avatar: string, cardName: string, key: string, on: boolean): Promise<void> {
  await setCardItem(avatar, cardName, key, cardDefault(avatar, key) === on ? null : on);
}

/**
 * 「只给「X」用」：这本书从全局拿掉（它本来就绑在那张卡上），各卡关于这本书的记录一起删。返回撤销。
 */
export async function keepForOwner(book: string): Promise<() => Promise<void>> {
  const key = `w:${book}`;
  const s = settings();
  const prev: [string, string, boolean][] = [];
  for (const [avatar, p] of Object.entries(s.profiles)) {
    if (p.worlds && book in p.worlds) {
      prev.push([avatar, p.cardName, p.worlds[book]]);
      writeProfile(avatar, p.cardName, (q) => setProfileKey(q, key, undefined));
    }
  }
  await setGlobal(key, false);
  return async () => {
    for (const [avatar, name, v] of prev) writeProfile(avatar, name, (q) => setProfileKey(q, key, v));
    await setGlobal(key, true);
  };
}
