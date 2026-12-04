/**
 * 信息流：capture every real chat-completion request and attribute its pieces to sources.
 */
import { t } from '../../i18n/i18n';
import { signal } from '@preact/signals';
import { alignIdentifiers, type StructuredMessage } from '../../core/align';
import {
  attribute,
  type AttributionResult,
  type Category,
  type ChatMessageInfo,
  type ExtensionPromptInfo,
  type PresetPromptInfo,
  type WIEntryInfo,
  scaleTokens,
} from '../../core/attribute';
import { contentToText } from '../../core/text';
import { charaFileName, ctx, currentCharacter, loaded, substitute, type Any } from '../../st/st';
import { slow } from '../../st/perf';
import type { ReplyUsage } from '../../core/usage';

export interface ActivatedWI extends WIEntryInfo {
  uid: string;
  keys: string[];
  matchedKeys: string[];
  constant: boolean;
  order: number;
}

export interface Capture {
  id: number;
  time: Date;
  chatId: string;
  genType: string;
  genTypeLabel: string;
  targetFloor: number | null;
  presetName: string;
  cardName: string;
  result: AttributionResult;
  wi: ActivatedWI[];
  rawChat: { role: string; content: string }[];
  /** The API's limits when this turn was sent (Chat Completion settings). */
  budget?: Budget;
  /** 这一轮的用量和用时（回复写完后由 usage.ts 挂上；接口不给用量时只有用时） */
  usage?: ReplyUsage;
}

/** 上下文上限（这一轮能发多少 + 回复）和回复上限，以及当时聊天记录有几楼。 */
export interface Budget {
  context: number;
  reply: number;
  chatLength: number;
  /** 发这一轮时隐藏着的楼层（楼层上有幽灵图标）。酒馆不发隐藏的楼层。 */
  hidden: number[];
}

function readBudget(): Budget | undefined {
  const s = loaded.openai?.oai_settings;
  if (!s) return undefined;
  const context = Number(s.openai_max_context) || 0;
  const reply = Number(s.openai_max_tokens) || 0;
  if (!context && !reply) return undefined;
  const chat: Any[] = ctx().chat ?? [];
  const hidden: number[] = [];
  chat.forEach((m, i) => { if (m.is_system) hidden.push(i); });
  return { context, reply, chatLength: chat.length, hidden };
}

export const captures = signal<Capture[]>([]);
/** 留多少轮。每轮都存着整份提示词，长上下文时很占内存（手机内存紧张时页面会被系统重新加载），所以手机上少留。 */
const maxCaptures = (): number => (window.innerWidth < 1000 ? 10 : 20);
let nextId = 1;

/** 当前存档（花费明细只显示它的轮次；换存档时跟着变，花费明细跟着重画） */
export const currentChat = signal('');

/**
 * 内存里只留 maxCaptures 轮：按时间从新到旧排，超出时先删别的存档最旧的，再删当前存档最旧的。
 * 新的一轮进来、从浏览器里读回旧轮次（keep.ts），都用这一条规则。
 */
function setCaptures(list: Capture[]): void {
  const all = [...list].sort((x, y) => y.time.getTime() - x.time.getTime());
  for (const own of [false, true]) {
    for (let i = all.length - 1; all.length > maxCaptures() && i >= 0; i--) if ((all[i].chatId === currentChat.value) === own) all.splice(i, 1);
  }
  captures.value = all;
}

/** 存档改名（keep.ts）：内存里属于旧名字的轮次改成新名字 */
export function renameCaptures(from: string, to: string): void {
  if (currentChat.value === from) currentChat.value = to;
  if (!captures.value.some((c) => c.chatId === from)) return;
  captures.value = captures.value.map((c) => (c.chatId === from ? { ...c, chatId: to } : c));
}

/** 从浏览器里读回来的轮次（keep.ts）：重新编号后放进去 */
export function restoreCaptures(list: Omit<Capture, 'id'>[]): void {
  setCaptures([...captures.value, ...list.map((c) => ({ ...c, id: nextId++ }))]);
}

let pendingWI: Any[] = [];
/**
 * 一次生成只拼一次提示词。正文生成开始之后、还没拼的那一次算这一轮（mainGen）；
 * 插件在这期间先发的后台生成（quiet，比如回复前先让 AI 规划）先拼，算后台（quietGens 个还没拼）。
 * 两样都不是的（插件直接找 AI 发请求，比如配图提示词，不发「生成开始」）也算后台，不然会被当成「这一轮」、还标成下一楼。
 */
let mainGen: string | null = null;
let quietGens = 0;
/** 这一轮正文的提示词拼好的时间（用量那边靠它认出哪个请求是正文：拼好之前插件发的请求不算） */
export let mainPromptAt = 0;
/** 在聊天里点了某一楼的用量那一行：花费明细打开这一楼那一轮（看完就清掉） */
export const flowFocus = signal<number | null>(null);

const GEN_LABELS: Record<string, string> = {
  normal: t('正常发送'),
  swipe: t('重新生成（滑动）'),
  regenerate: t('重新生成'),
  continue: t('继续'),
  impersonate: t('扮演用户'),
  quiet: t('插件后台调用'),
  preview: t('预览'),
  ask_command: '/ask',
};

// ------------------------------------------------------------- scopes ---

export interface BookScopes {
  global: Set<string>;
  character: Set<string>;
  chat: Set<string>;
  persona: Set<string>;
}

export function currentBookScopes(): BookScopes {
  const c = ctx();
  const wi = loaded.worldInfo;
  const char = currentCharacter();
  const character = new Set<string>();
  if (char) {
    const linked = char.data?.extensions?.world;
    if (linked) character.add(linked);
    const extra = wi?.world_info?.charLore?.find((e: Any) => e.name === charaFileName(char.avatar));
    for (const b of extra?.extraBooks ?? []) character.add(b);
  }
  const chatBook = c.chatMetadata?.world_info;
  const personaBook = c.powerUserSettings?.persona_description_lorebook;
  return {
    global: new Set<string>(wi?.selected_world_info ?? []),
    character,
    chat: new Set<string>(chatBook ? [chatBook] : []),
    persona: new Set<string>(personaBook ? [personaBook] : []),
  };
}

export function bookCategory(book: string, scopes: BookScopes): Category {
  if (scopes.chat.has(book)) return 'wi_chat';
  if (scopes.character.has(book)) return 'wi_character';
  if (scopes.persona.has(book)) return 'wi_persona';
  if (scopes.global.has(book)) return 'wi_global';
  return 'wi_other';
}

// ------------------------------------------------------------ helpers ---

function keyMatches(key: string, haystack: string): boolean {
  const m = key.match(/^\/([\s\S]+)\/([a-z]*)$/i);
  if (m) {
    try {
      return new RegExp(m[1], m[2].replace(/g/g, '')).test(haystack);
    } catch {
      return false;
    }
  }
  return haystack.toLowerCase().includes(key.toLowerCase());
}

/** 只有带宏的文字才需要酒馆替换：{{user}} 这类，或旧写法 <USER> <BOT> <CHAR>。大多数条目都没有，跳过能省下大半时间 */
const sub = (text: string): string => (text.includes('{{') || /<(USER|BOT|CHAR|CHARIFNOTGROUP|GROUP)>/i.test(text) ? substitute(text) : text);

function collectWI(entries: Any[], scopes: BookScopes, chat: Any[]): ActivatedWI[] {
  const depth = Number(loaded.worldInfo?.world_info_depth ?? 2);
  // 扫描范围只和扫描深度有关：聊天只过滤一次，同一个深度只拼一次（原来每个条目都把整个聊天过一遍）
  const visible = chat.filter((m: Any) => !m.is_system);
  const recentByDepth = new Map<number, string>();
  const recentFor = (n: number): string => {
    let r = recentByDepth.get(n);
    if (r === undefined) { r = visible.slice(-n).map((m: Any) => m.mes ?? '').join('\n'); recentByDepth.set(n, r); }
    return r;
  };
  return entries.map((e: Any) => {
    const scanDepth = typeof e.scanDepth === 'number' ? e.scanDepth : depth;
    const recent = recentFor(Math.max(1, scanDepth));
    const keys: string[] = Array.isArray(e.key) ? e.key.filter(Boolean) : [];
    const book = String(e.world ?? '');
    return {
      key: `${book}:${e.uid}`,
      uid: String(e.uid),
      book,
      title: e.comment || keys.slice(0, 3).join(', ') || `#${e.uid}`,
      content: sub(String(e.content ?? '')),
      category: bookCategory(book, scopes),
      position: typeof e.position === 'number' ? e.position : undefined,
      depth: typeof e.depth === 'number' ? e.depth : undefined,
      keys,
      matchedKeys: keys.filter((k) => keyMatches(k, recent)),
      constant: !!e.constant,
      order: Number(e.order ?? 100),
    };
  });
}

function flattenCollection(coll: Any, out: StructuredMessage[] = []): StructuredMessage[] {
  for (const item of coll?.collection ?? []) {
    if (Array.isArray(item?.collection)) flattenCollection(item, out);
    else if (item && (item.content || item.tool_calls)) out.push({ identifier: item.identifier, content: item.content });
  }
  return out;
}

function presetPrompts(): { prompts: PresetPromptInfo[]; overridden: string[] } {
  const pm = loaded.openai?.promptManager;
  const c = ctx();
  const list: Any[] = c.chatCompletionSettings?.prompts ?? [];
  const prompts: PresetPromptInfo[] = [];
  for (const p of list) {
    if (!p?.identifier) continue;
    let enabled = true;
    try {
      if (pm?.activeCharacter) enabled = pm.getPromptOrderEntry(pm.activeCharacter, p.identifier)?.enabled ?? false;
    } catch { /* ignore */ }
    if (!enabled) continue;
    prompts.push({
      identifier: p.identifier,
      name: p.name || p.identifier,
      content: substitute(String(p.content ?? '')),
      marker: !!p.marker,
      absolute: Number(p.injection_position) === 1,
      depth: Number(p.injection_depth ?? 4),
    });
  }
  return { prompts, overridden: Array.isArray(pm?.overriddenPrompts) ? pm.overriddenPrompts : [] };
}

function extensionPrompts(): ExtensionPromptInfo[] {
  const eps = ctx().extensionPrompts ?? {};
  return Object.entries(eps)
    .filter(([, v]: [string, Any]) => v && typeof v.value === 'string' && v.value.trim())
    .map(([key, v]: [string, Any]) => ({ key, value: substitute(v.value), inChat: Number(v.position) === 1, depth: Number(v.depth ?? 0) }));
}

function presetName(): string {
  try {
    return ctx().getPresetManager()?.getSelectedPresetName?.() ?? '';
  } catch {
    return '';
  }
}

// ------------------------------------------------------------- capture ---

/** chatLen：拼好提示词那一刻聊天有几楼（分析是等页面空闲才做的，那时 AI 这一楼可能已经开始写、加进聊天了） */
function buildCapture(chatOut: Any[], structured: StructuredMessage[], wiRaw: Any[], gen: { type: string; quiet: boolean }, chatLen: number): Capture {
  const c = ctx();
  const char = currentCharacter();
  const scopes = currentBookScopes();
  const chat: Any[] = (c.chat ?? []).slice(0, chatLen);
  const wi = collectWI(wiRaw, scopes, chat);
  const { prompts, overridden } = presetPrompts();
  const chatMessages: ChatMessageInfo[] = chat
    .map((m: Any, index: number) => ({ index, isUser: !!m.is_user, name: String(m.name ?? ''), text: String(m.mes ?? ''), sys: !!m.is_system }))
    .filter((m) => !m.sys)
    .map(({ sys: _sys, ...m }) => m);

  const result = attribute({
    chat: chatOut,
    identifiers: structured.length ? alignIdentifiers(chatOut, structured) : null,
    presetPrompts: prompts,
    overridden,
    wiEntries: wi,
    extensionPrompts: extensionPrompts(),
    chatMessages,
    card: char ? { name: char.name, depthPrompt: substitute(char.data?.extensions?.depth_prompt?.prompt ?? '') } : null,
    persona: substitute(c.powerUserSettings?.persona_description ?? ''),
  });

  const type = gen.quiet ? 'quiet' : gen.type;
  // 换一版、继续：写在最后一楼上；重新生成：酒馆拼提示词之前已经删了最后一楼，和新发一样写在最后面
  const targetFloor = type === 'quiet' || type === 'impersonate'
    ? null
    : ['swipe', 'continue'].includes(type) ? chat.length - 1 : chat.length;

  return {
    id: nextId++,
    time: new Date(),
    chatId: String(c.getCurrentChatId?.() ?? ''),
    genType: type,
    genTypeLabel: GEN_LABELS[type] ?? type,
    targetFloor,
    presetName: presetName(),
    cardName: char?.name ?? (c.groupId ? t('群聊') : ''),
    result,
    wi,
    rawChat: chatOut.map((m: Any) => ({ role: String(m.role), content: contentToText(m.content) })),
  };
}

let previewing = false;
export const previewBusy = signal(false);

/**
 * Build the next prompt without sending it (ST's dry run, the same path its token counter uses).
 * Note: ST does not emit WORLD_INFO_ACTIVATED in dry runs, so lorebook text shows up as a block
 * without per-entry detail.
 */
export async function previewNextPrompt(): Promise<boolean> {
  if (previewBusy.value) return false;
  previewBusy.value = true;
  previewing = true;
  const before = captures.value[0]?.id;
  try {
    await ctx().generate('normal', {}, true);
    // Analysis is deferred with setTimeout; wait for it.
    await new Promise((r) => setTimeout(r, 50));
    return captures.value[0]?.id !== before;
  } catch (e) {
    console.error('[RedBird] preview failed', e);
    return false;
  } finally {
    previewing = false;
    previewBusy.value = false;
  }
}

export function installFlowCapture(): void {
  const c = ctx();
  const es = c.eventSource;
  const et = c.eventTypes;
  const readChat = () => { currentChat.value = String(ctx().getCurrentChatId?.() ?? ''); };
  es.on(et.CHAT_CHANGED, readChat);
  readChat();

  es.on(et.GENERATION_STARTED, (type: string, params: Any, dryRun: boolean) => {
    if (dryRun) return;
    if (params?.quiet_prompt) quietGens++;
    else { mainGen = type || 'normal'; quietGens = 0; }
    pendingWI = [];
  });
  // 插件的后台生成结束时酒馆也发「生成结束」，这时正文还没拼：只清后台的
  es.on(et.GENERATION_ENDED, () => { quietGens = 0; });
  es.on(et.GENERATION_STOPPED, () => { mainGen = null; quietGens = 0; });

  es.on(et.WORLD_INFO_ACTIVATED, (entries: Any[]) => {
    pendingWI = Array.isArray(entries) ? [...entries] : [];
  });

  const onPromptReady = (data: Any) => {
    if (!data || !Array.isArray(data.chat)) return;
    if (data.dryRun && !previewing) return;
    // Snapshot synchronously (later code may mutate), analyse after the request is on its way.
    const chatOut = data.chat.map((m: Any) => ({ role: m.role, content: m.content }));
    const structured = flattenCollection(loaded.openai?.promptManager?.messages);
    const wiRaw = pendingWI;
    const chatLen = ctx().chat?.length ?? 0;
    let gen = { type: 'quiet', quiet: true };
    if (data.dryRun) gen = { type: 'preview', quiet: false };
    else if (quietGens) quietGens--;
    else if (mainGen) { gen = { type: mainGen, quiet: false }; mainGen = null; mainPromptAt = Date.now(); }
    const budget = readBudget();
    // 酒馆刚用模型的分词器把这一轮算过一遍（在发这个事件之前），总数以它为准
    const stTokens = Number(loaded.openai?.promptManager?.tokenUsage) || 0;
    pendingWI = [];
    // 页面空闲时再分析（最多等 1.5 秒），别和酒馆刚开始的流式输出抢时间；「预览」要马上出结果
    const later = (fn: () => void): void => {
      if (!data.dryRun && typeof requestIdleCallback === 'function') requestIdleCallback(fn, { timeout: 1500 });
      else setTimeout(fn, 0);
    };
    later(() => {
      const t0 = performance.now();
      try {
        const cap = buildCapture(chatOut, structured, wiRaw, gen, chatLen);
        cap.result = scaleTokens(cap.result, stTokens);
        cap.budget = budget;
        // 原始提示词只留最新一轮（导出诊断只用最新的），旧的几轮去掉这一份
        setCaptures([cap, ...captures.value.map((x) => (x.rawChat.length ? { ...x, rawChat: [] } : x))]);
      } catch (e) {
        console.error('[RedBird] failed to analyse prompt', e);
      }
      slow('分析这一轮提示词', t0);
    });
  };

  // Run after every other listener (e.g. EJS templates) so we see the final text.
  if (typeof es.makeLast === 'function') es.makeLast(et.CHAT_COMPLETION_PROMPT_READY, onPromptReady);
  else es.on(et.CHAT_COMPLETION_PROMPT_READY, onPromptReady);
}
