/**
 * 角色档案：每一项写现在用的是什么、谁在用（全局 / 本卡专用 / …），点框在原地改。
 * 规则见 dev/角色档案重做-spec.md；读写本卡专用走 tools/env/setup.ts。
 */
import type { ComponentChildren } from 'preact';
import { signal } from '@preact/signals';
import { matchSearch } from '../../core/text';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { isPhone } from '../Menu';
import { APP_NAME, ctx, loaded, settings, toast, type Any } from '../../st/st';
import { apiLabel, archiveVersion, bindCardWorld, currentPresetName, presetApi, presetNames, thumbnailUrl, worldNames, type CardInfo } from '../../tools/cards/cards';
import { currentModel, modelLabel, modelsApply, sameModel, SOURCE_LABEL, stModelList, type ModelChoice } from '../../tools/model';
import { attachBook, attachedBooks, bookOwners, cardUses, detachBook, globalRegex, globalValue, makeGlobal, presetModel, profileOf, setCardItem, setCardUse, worldFacts } from '../../tools/env/setup';
import { buildEnvReport } from '../../tools/env/env';
import { entriesText, rereadEntries } from '../../tools/worldCounts';
import { openDrawer } from '../../shell/drawers';
import { working } from '../../st/busy';
import { bindPersona, boundPersonas, personaTick, unbindPersona, watchPersonas } from './parts';
import { createPersona, lockChatPersona, personaDesc, personaIds, personaLabel, personaName, personaThumb, personaTitle } from '../../st/personas';
import { shortSaveName } from '../../shell/recent';
import { editRegex } from './GlobalPage';
import { GLOBAL_TAB_LABELS, openDetail, openGlobal, useFocusSection, type Detail } from '../views';
import { Toggle } from '../common';
import { t } from '../../i18n/i18n';

// --------------------------------------------------------------- bits ---

export type PillKind = 'global' | 'card' | 'chat' | 'preset' | 'persona';
const PILL_TEXT: Record<PillKind, string> = { global: t('全局'), card: t('本卡专用'), chat: t('本存档专用'), preset: t('本预设专用'), persona: t('本人设专用') };

/** 谁在用这一项：灰色「全局」，其余蓝色带图标。 */
export function Pill({ kind, img }: { kind: PillKind; img?: string }) {
  const icon = kind === 'chat' ? <i class="fa-regular fa-message" aria-hidden="true" />
    : kind === 'preset' ? <i class="fa-solid fa-sliders" aria-hidden="true" />
      : (kind === 'card' || kind === 'persona') && img ? <img class="rbt-pill-av" src={img} alt="" /> : null;
  return <span class={`rbt-pill ${kind === 'global' ? 'rbt-pill-g' : 'rbt-pill-c'}`}>{icon}{PILL_TEXT[kind]}</span>;
}


export interface Opt { key: string; title: string; sub?: string; /** 选项右边的小东西（比如美化的色块） */ trail?: ComponentChildren; /** 分组：和上一个不同时，前面加一个小标题 */ group?: string; lead?: string; /** lead 是横图（背景）：长方形，不是圆头像 */ wideLead?: boolean; selected?: boolean; disabled?: boolean; onPick: () => void }

/**
 * 一行：左边小字名字，右边整行是框（全名换行、标签在右、箭头图标）。点框弹出选择框：
 * 电脑上盖在下面的内容上；手机上从底部弹出（点外面关掉）。选项多（超过 8 个）时上面有搜索框。
 * 选择框里：top（「全局」和「让所有卡都用」，都是关于全局的，放最上面不用往下翻）→ head（「卡名专用」小标题）+ options → bottom（去面板的按钮）。
 */
export function PickRow({ k, title, placeholder, value, sub, lead, pill, thumb, disabled, busy, open, onToggle, onClose, above, top, head, options, bottom, cls }: {
  k: string; title?: string; placeholder?: string; value: ComponentChildren; sub?: string; lead?: string; pill?: ComponentChildren; thumb?: string; disabled?: boolean;
  /** 正在换：箭头换成转圈，框不变淡（变淡 + 还是旧的值，看着像卡住了） */
  busy?: boolean;
  open: boolean; onToggle: () => void; onClose: () => void;
  above?: ComponentChildren; top?: ComponentChildren; head?: string; options?: Opt[]; bottom?: ComponentChildren;
  cls?: string;
}) {
  return (
    <Popup title={title ?? k} placeholder={placeholder} open={open} onClose={onClose} above={above} top={top} head={head} options={options} bottom={bottom} cls={cls}>
      <div class="rbt-pick-row">
        <span class="rbt-pick-k">{k}</span>
        <button type="button" class={`rbt-pick-box ${open ? 'open' : ''}`} disabled={disabled || busy} aria-busy={busy || undefined} aria-expanded={open} aria-haspopup="listbox" onClick={onToggle}>
          {lead && <img class="rbt-pick-lead" src={lead} alt="" />}
          <span class="rbt-pick-v">{value}{sub && <small>{sub}</small>}</span>
          {pill}
          {thumb && <img class="rbt-pick-thumb" src={thumb} alt="" />}
          {busy ? <span class="rbt-spin rbt-pick-ar" role="status" aria-label={t('正在换')} />
            : !disabled && <i class={`fa-solid ${open ? 'fa-chevron-up' : 'fa-chevron-down'} rbt-pick-ar`} aria-hidden="true" />}
        </button>
      </div>
    </Popup>
  );
}

/** 点一个按钮（children）弹出的选择框，PickRow、「＋ 附加世界书」、首页的排序和筛选共用。 */
export function Popup({ title, placeholder, open, onClose, above, top, head, options, bottom, wide, cls, fixed, children }: {
  title: string; placeholder?: string; open: boolean; onClose: () => void;
  /** 标题下面、不跟着列表滚动的一块（比如人设的「本卡 | 本存档」） */
  above?: ComponentChildren;
  top?: ComponentChildren; head?: string; options?: Opt[]; bottom?: ComponentChildren;
  /** 选择框和按钮左边对齐（PickRow 里是和框对齐） */
  wide?: boolean;
  /** 外层再加的 class（各处自己定选择框在电脑上的位置和宽度） */
  cls?: string;
  /** 电脑上按屏幕位置贴着按钮弹出：按钮在会滚动、会裁切的框里（比如角色表）时用，不然选择框会被框裁掉。外面一滚动就关掉 */
  fixed?: boolean;
  children: ComponentChildren;
}) {
  const [q, setQ] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) { setQ(''); return; }
    // 电脑上选择框往下展开，按钮在面板底部时会被面板挡住一截：把面板滚到能看全
    if (!isPhone() && !fixed) sheetRef.current?.scrollIntoView({ block: 'nearest' });
    const scroll = (e: Event) => { if (!sheetRef.current?.contains(e.target as Node)) onClose(); };
    if (fixed && !isPhone()) window.addEventListener('scroll', scroll, true);
    // 手机上点外面是点到遮罩上，遮罩自己会关（这里再关，那一下点击会落到下面的按钮上）
    const away = (e: PointerEvent) => { const t = e.target as Node; if (!isPhone() && !ref.current?.contains(t) && !sheetRef.current?.contains(t)) onClose(); };
    // Esc 只关这个选择框，不要连带关掉外面的全局工具箱或酒馆面板
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', esc, true); window.removeEventListener('scroll', scroll, true); };
  }, [open]);
  // fixed：贴着按钮左下角；下面放不下就放到按钮上面。全局工具箱的窗口带 transform，fixed 是相对窗口算的：先放上去，量一下差多少再挪
  useLayoutEffect(() => {
    // 没打开时不量：量位置会逼浏览器马上排一遍整页，打开酒馆时每个选择框都白排一次
    if (!open || !fixed || isPhone()) return;
    const m = sheetRef.current, b = ref.current?.getBoundingClientRect();
    if (!m || !b) return;
    const h = m.offsetHeight;
    const top = window.innerHeight - b.bottom < h + 12 && b.top > window.innerHeight - b.bottom ? b.top - 4 - h : b.bottom + 4;
    Object.assign(m.style, { position: 'fixed', top: `${top}px`, left: `${b.left}px`, right: 'auto', width: '320px' });
    const r = m.getBoundingClientRect();
    m.style.top = `${top + (top - r.top)}px`;
    m.style.left = `${b.left + (b.left - r.left)}px`;
  }, [open]);
  // 手机上从底部弹出：放到页面最外层（工具箱面板里的 fixed 会被面板裁掉）
  const sheet = (node: ComponentChildren) => (isPhone() ? createPortal(<div class="rbt-scope rbt-menu-portal">{node}</div>, document.body) : node);
  const list = (options ?? []).filter((o) => matchSearch(q, o.title, o.sub));
  return (
    <div class={`rbt-pick ${open ? 'open' : ''} ${wide ? 'wide' : ''} ${cls ?? ''}`} ref={ref}>
      {children}
      {open && sheet(<>
        <div class="rbt-menu-scrim" onClick={onClose} />
        <div class="rbt-menu" role="listbox" aria-label={title} ref={sheetRef}>
          <div class="rbt-menu-title">{title}<button type="button" class="rbt-iconbtn" aria-label={t('关闭')} onClick={onClose}><i class="fa-solid fa-xmark" /></button></div>
          {above}
          {(options?.length ?? 0) > 8 && <input class="text_pole rbt-input rbt-menu-search" placeholder={placeholder ?? t('搜{title}名字', { title })} value={q} onInput={(e) => setQ((e.currentTarget as HTMLInputElement).value)} />}
          <div class="rbt-menu-scroll">
            {!q.trim() && top}
            {head && <>{!q.trim() && top && <MenuLine />}<MenuHead>{head}</MenuHead></>}
            {list.map((o, i) => [o.group && o.group !== list[i - 1]?.group && <MenuHead key={`g:${o.group}`}>{o.group}</MenuHead>, <MenuOpt key={o.key} title={o.title} sub={o.sub} lead={o.lead} wideLead={o.wideLead} trail={o.trail} selected={o.selected} disabled={o.disabled} onPick={o.onPick} />])}
            {q.trim() && !list.length && <div class="rbt-menu-empty">{t('没有找到「{q}」', { q: q.trim() })}</div>}
            {!q.trim() && bottom}
          </div>
        </div>
      </>)}
    </div>
  );
}

export function MenuOpt({ title, sub, lead, wideLead, trail, selected, disabled, onPick }: { title: ComponentChildren; sub?: string; lead?: string; wideLead?: boolean; trail?: ComponentChildren; selected?: boolean; disabled?: boolean; onPick: () => void }) {
  return (
    <button type="button" role="option" aria-selected={!!selected} aria-disabled={disabled || undefined} disabled={disabled} class={`rbt-menu-opt ${selected ? 'cur' : ''}`} onClick={onPick}>
      <span class="rbt-menu-tick">{selected && <i class="fa-solid fa-check" aria-hidden="true" />}</span>
      {lead && <img class={`rbt-pick-lead ${wideLead ? 'wide' : ''}`} src={lead} alt="" />}
      <span class="rbt-menu-t">{title}{sub && <small>{sub}</small>}</span>
      {trail}
    </button>
  );
}
export const MenuHead = ({ children }: { children: ComponentChildren }) => <div class="rbt-menu-head">{children}</div>;
const MenuLine = () => <div class="rbt-menu-line" />;
/** 菜单里的一个动作（不是选项）：左边灰色图标。 */
export function MenuAct({ icon, title, sub, onPick }: { icon: string; title: string; sub?: string; onPick: () => void }) {
  return (
    <button type="button" class="rbt-menu-opt rbt-menu-all" onClick={onPick}>
      <span class="rbt-menu-tick"><i class={`fa-solid ${icon}`} aria-hidden="true" /></span>
      <span class="rbt-menu-t">{title}{sub && <small>{sub}</small>}</span>
    </button>
  );
}
const MenuAll = ({ name, onPick }: { name: string; onPick: () => void }) => <MenuAct icon="fa-arrow-right" title={t('让所有卡都用「{name}」', { name })} sub={t('没设本卡专用的卡也会换成它')} onPick={onPick} />;
/** 菜单底部的按钮。`inside`：在工具箱里打开详情（结尾 ›），否则去酒馆面板（结尾 ↗）。 */
export function MenuFoot({ label, onClick, inside }: { label: string; onClick: () => void; inside?: boolean }) {
  return <div class="rbt-menu-foot"><button type="button" class="rbt-btn rbt-btn-small" onClick={onClick}><span class="rbt-menu-foot-t">{label}</span> <i class={`fa-solid ${inside ? 'fa-chevron-right' : 'fa-arrow-up-right-from-square'}`} aria-hidden="true" /></button></div>;
}

/** 去酒馆面板的入口（分区右上角）。 */
export function PanelBtn({ label, onClick }: { label: string; onClick: () => void }) {
  return <button type="button" class="rbt-btn rbt-btn-small" onClick={(e) => { e.stopPropagation(); onClick(); }}>{label} <i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true" /></button>;
}

/**
 * 角色档案的一块：标题行（标题、收起时的摘要、面板按钮、箭头），点标题那一行在原地展开 / 收起。
 * 常用的几块（预设和模型、世界书、人设）默认展开，其余默认收起。
 */
export function FoldSection({ title, summary, tone, action, defaultOpen = false, want, children }: {
  title: string; summary?: string; tone?: 'ok' | 'warn' | 'dim'; action?: ComponentChildren; defaultOpen?: boolean;
  /** 变成 true 时展开这一块、滚到它（顶栏点人设头像时，聊天工具箱里的「用户人设」） */
  want?: boolean;
  children?: ComponentChildren;
}) {
  const ref = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(defaultOpen);
  useFocusSection(title, ref, () => setOpen(true));
  useEffect(() => { if (want) { setOpen(true); ref.current?.scrollIntoView({ block: 'start' }); } }, [want]);
  const can = !!children;
  return (
    <section ref={ref} class="rbt-card-section rbt-setup rbt-fold">
      <div class={`rbt-fold-head ${can ? 'can' : ''}`} role={can ? 'button' : undefined} tabIndex={can ? 0 : undefined} aria-expanded={can ? open : undefined}
        onClick={() => can && setOpen(!open)} onKeyDown={(e) => { if (can && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setOpen(!open); } }}>
        <h3 class="rbt-card-section-title">{title}</h3>
        <span class={`rbt-fold-sum ${tone ?? ''}`}>{open && can ? '' : summary}</span>
        {action && <span class="rbt-setup-acts">{action}</span>}
        {can && <i class={`fa-solid ${open ? 'fa-chevron-up' : 'fa-chevron-down'} rbt-pick-ar`} aria-hidden="true" />}
      </div>
      {open && can && <div class="rbt-fold-body">{children}</div>}
    </section>
  );
}

/**
 * 列表里的一条：名字（全名）、原因小字；右边按钮（移除）、开关（开 = 启用），最右边是编辑（各行的笔对齐）。
 * 能开关的用开关表示状态，和全局工具箱的列表一样。以前用「停用 / 启用」按钮，按钮上写的是点了会怎样，
 * 玩家会把它当成现在的状态看反。不能开关的（不在这里管的）停用时名字是灰的。
 */
export function UseRow({ name, on, sub, action, onToggle, onEdit }: {
  name: string; on: boolean; sub?: string;
  /** 普通按钮，比如「移除」 */
  action?: { label: string; onClick: () => void };
  onToggle?: (on: boolean) => void;
  onEdit?: () => void;
}) {
  return (
    <div class={`rbt-use ${on ? 'on' : ''}`}>
      <span class="rbt-use-n">{name}{sub && <small>{sub}</small>}</span>
      {action && <button type="button" class="rbt-btn rbt-btn-small rbt-use-act" onClick={action.onClick}>{action.label}</button>}
      {onToggle && <Toggle checked={on} onChange={onToggle} title={on ? t('停用「{name}」', { name }) : t('启用「{name}」', { name })} />}
      {onEdit && <button type="button" class="rbt-iconbtn rbt-use-edit" title={t('编辑「{name}」', { name })} aria-label={t('编辑「{name}」', { name })} onClick={onEdit}><i class="fa-solid fa-pen" /></button>}
    </div>
  );
}
/** 列表里一段的小标题：来源、数量、一句说明（不能收起）。 */
export const GroupHead = ({ title, count, note }: { title: string; /** 数量，比如「3 本」 */ count?: string; note?: string }) => {
  const small = [count ?? '', note ?? ''].filter(Boolean).join(' · ');
  return <div class="rbt-group-head"><span>{title}</span>{small && <small>{small}</small>}</div>;
};
/** 一段里出了问题（没允许运行）：一句话 + 去改的按钮。 */
const GroupIssue = ({ text, button, onClick }: { text: string; button?: string; onClick?: () => void }) => (
  <div class="rbt-group-issue"><span>{text}</span>{button && onClick && <button type="button" class="rbt-btn rbt-btn-small" onClick={onClick}>{button}</button>}</div>
);

/** 同一时间只开一个选择框。 */
function useOpen(): [string | null, (k: string) => void, () => void] {
  const [open, set] = useState<string | null>(null);
  return [open, (k) => set(open === k ? null : k), () => set(null)];
}

/** 「让所有卡都用」：改完弹提示，能撤销。 */
function allCards(info: CardInfo, key: string, label: string): void {
  const undo = makeGlobal(info.avatar, info.name, key);
  toast('success', t('所有卡都用「{name}」了。点这里撤销。', { name: label }), APP_NAME, { onclick: () => { void undo(); }, timeOut: 8000 });
}

// ------------------------------------------------------ 预设和模型 ---

export function PresetModelSection({ info }: { info: CardInfo }) {
  void archiveVersion.value;
  const [open, toggle, close] = useOpen();
  // 刚选的值：换好之前就显示它（框里还写着旧的，看着像没点上）
  const [pending, setPending] = useState<{ k: 'preset' | 'model'; value: string; sub?: string } | null>(null);
  const p = profileOf(info.avatar);
  const live = info.isCurrent;
  // 换卡时自动换、提示里点「换回」也算：正在聊的这张卡，那一行一样转圈
  const presetBusy = pending?.k === 'preset' || (live && working.value.has('preset'));
  const modelBusy = pending?.k === 'model' || (live && working.value.has('model'));
  const busy = presetBusy || modelBusy;
  const api = presetApi();
  const names = presetNames();
  const own = p?.preset && p.preset.api === api ? p.preset.name : undefined;
  const preset = live ? currentPresetName() : own ?? String(globalValue('preset') ?? '');
  const globalPreset = String(globalValue('preset') ?? '');
  const run = async (next: NonNullable<typeof pending>, f: () => Promise<void>) => { close(); setPending(next); try { await f(); } finally { setPending(null); } };
  const pickModel = (m: ModelChoice) => run({ k: 'model', value: m.model, sub: SOURCE_LABEL[m.source] ?? m.source }, () => setCardItem(info.avatar, info.name, 'model', m));

  // 模型：本卡专用 > 预设专用模型 > 全局
  const fromPreset = presetModel(preset) ?? undefined;
  const model: ModelChoice | null = live ? currentModel() : p?.model ?? fromPreset ?? (globalValue('model') as ModelChoice | null);
  const modelKind: PillKind = p?.model ? 'card' : fromPreset && sameModel(fromPreset, model) ? 'preset' : 'global';
  const globalModel = globalValue('model') as ModelChoice | null;
  const cardImg = thumbnailUrl(info.avatar);

  return (
    <FoldSection title={t('预设和模型')} summary={preset || t('没有预设')} defaultOpen action={<>
      <PanelBtn label={t('预设设置')} onClick={() => openDrawer('preset')} />
      <PanelBtn label={t('API 设置')} onClick={() => openDrawer('api')} />
    </>}>
      <PickRow k={t('预设')} value={pending?.k === 'preset' ? pending.value : preset || t('没有预设')} pill={<Pill kind={own ? 'card' : 'global'} img={cardImg} />} disabled={busy} busy={presetBusy} open={open === 'preset'} onToggle={() => toggle('preset')} onClose={close}
        top={<>
          <MenuOpt title={t('全局')} sub={t('和其他卡一样：{name}', { name: globalPreset || '—' })} selected={!own} onPick={() => run({ k: 'preset', value: globalPreset }, () => setCardItem(info.avatar, info.name, 'preset', null))} />
          {live && own && own === currentPresetName() && <MenuAll name={own} onPick={() => { close(); allCards(info, 'preset', own); }} />}
        </>}
        head={t('{name}专用', { name: info.name })}
        options={names.map((n) => ({ key: n, title: n, selected: own === n, onPick: () => run({ k: 'preset', value: n }, () => setCardItem(info.avatar, info.name, 'preset', n)) }))}
        bottom={<>
          {preset && names.includes(preset) && <MenuFoot inside label={t('「{name}」的详情', { name: preset })} onClick={() => { close(); openGlobal('presets'); openDetail({ kind: 'preset', name: preset }, GLOBAL_TAB_LABELS.presets); }} />}
          <MenuFoot label={t('预设设置')} onClick={() => { close(); openDrawer('preset'); }} />
        </>} />
      {p?.preset && p.preset.api === api && !names.includes(p.preset.name) && <div class="rbt-pick-hint warn">{t('这张卡专用的「{name}」已经删掉了，现在用全局的。', { name: p.preset.name })}</div>}
      {p?.preset && p.preset.api !== api && <div class="rbt-pick-hint warn">{t('这张卡专用的「{name}」是「{api}」的预设，现在用的是「{cur}」，所以没换。', { name: p.preset.name, api: apiLabel(p.preset.api), cur: apiLabel(api) })}</div>}

      {modelsApply() && (
        <PickRow k={t('模型')} value={pending?.k === 'model' ? pending.value : model ? model.model : t('API 没连上')}
          sub={pending?.k === 'model' ? pending.sub : model ? (SOURCE_LABEL[model.source] ?? model.source) : undefined}
          pill={model ? <Pill kind={modelKind} img={cardImg} /> : undefined} disabled={busy || (live && !model)} busy={modelBusy} open={open === 'model'} onToggle={() => toggle('model')} onClose={close}
          top={<>
            <MenuOpt title={t('全局')} sub={t('和其他卡一样：{name}', { name: globalModel ? modelLabel(globalModel) : '—' })} selected={!p?.model} onPick={() => run({ k: 'model', value: globalModel?.model ?? '', sub: globalModel ? SOURCE_LABEL[globalModel.source] ?? globalModel.source : undefined }, () => setCardItem(info.avatar, info.name, 'model', null))} />
            {live && p?.model && sameModel(p.model, currentModel()) && <MenuAll name={modelLabel(p.model)} onPick={() => { close(); allCards(info, 'model', modelLabel(p.model!)); }} />}
          </>}
          head={t('{name}专用', { name: info.name })}
          options={stModelList(model?.source ?? '').map((o) => ({ key: o.id, title: o.label, selected: !!p?.model && p.model.source === model?.source && p.model.model === o.id,
            onPick: () => pickModel({ source: model!.source, model: o.id }) }))}
          bottom={<>
            <MenuHead>{t('列表里没有，手动填写')}</MenuHead>
            <ModelForm initial={p?.model ?? model ?? undefined} onUse={pickModel} />
            <MenuFoot label={t('API 设置')} onClick={() => { close(); openDrawer('api'); }} />
          </>} />
      )}
      {modelsApply() && live && !model && <div class="rbt-pick-hint">{t('连上以后才能选模型。点右上角「API 设置」。')}</div>}
    </FoldSection>
  );
}

/** 模型没有列表可选：选服务、填模型名。 */
export function ModelForm({ initial, onUse }: { initial?: ModelChoice; onUse: (m: ModelChoice) => void }) {
  const [source, setSource] = useState(initial?.source ?? 'openrouter');
  const [name, setName] = useState(initial?.model ?? '');
  const sources = Object.keys(SOURCE_LABEL);
  const ok = name.trim().length > 0;
  return (
    <div class="rbt-menu-form">
      <select class="text_pole rbt-select" value={source} onChange={(e) => setSource((e.currentTarget as HTMLSelectElement).value)}>
        {!sources.includes(source) && <option value={source}>{source}</option>}
        {sources.map((s) => <option key={s} value={s}>{SOURCE_LABEL[s]}</option>)}
      </select>
      <input class="text_pole rbt-input" placeholder={t('模型名，和「API 设置」里的一样')} value={name} onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && ok) onUse({ source, model: name.trim() }); }} />
      <button type="button" class="rbt-btn rbt-btn-small rbt-btn-primary" disabled={!ok} onClick={() => onUse({ source, model: name.trim() })}>{t('用这个')}</button>
    </div>
  );
}

// ----------------------------------------------------------- 人设 ---

/**
 * 顶栏点人设头像（手机上角色名后面的头像、电脑上状态栏里的人设）：打开聊天工具箱「角色档案」，
 * 展开「用户人设」并打开人设选择框——换人设、新建、复制、「编辑人设 ↗」都在里面。PersonaSetupSection 接住后清掉。
 */
export const pickPersona = signal(false);

export function PersonaSetupSection({ info }: { info: CardInfo }) {
  void personaTick.value;
  useEffect(watchPersonas, []);
  const [open, toggle, close] = useOpen();
  const want = pickPersona.value && info.isCurrent;
  const c = ctx();
  const pu = c.powerUserSettings ?? {};
  const all = personaIds();
  const bound = boundPersonas(info.avatar);
  const def = String(pu.default_persona ?? '');
  const live = info.isCurrent;
  const cur = live ? String(loaded.personas?.user_avatar ?? '') : bound[0] ?? def;
  // 这段聊天锁定的人设（酒馆的「锁定到这个聊天」）：比本卡专用、全局都优先
  const locked = live ? String(c.chatMetadata?.persona ?? '') : '';
  const kind: PillKind = locked && locked === cur ? 'chat' : bound.length ? 'card' : 'global';
  // 本卡的人设：这张卡没锁定的聊天用它
  const cardLevel = bound[0] ?? def;
  const chatId = live ? String(c.getCurrentChatId?.() ?? '') : '';
  const chatName = chatId ? shortSaveName(chatId, info.name) : '';
  // 菜单改的是哪一层：打开时这段聊天锁定了就先显示「本存档」
  const [scope, setScope] = useState<'card' | 'chat'>('card');
  const openMenu = () => { if (open !== 'p') setScope(locked ? 'chat' : 'card'); toggle('p'); };
  // 等这一块展开、滚到位，再打开选择框（选择框按那一行的位置摆）
  useEffect(() => {
    if (!want) return;
    const t = setTimeout(() => { pickPersona.value = false; if (open !== 'p') openMenu(); }, 300);
    return () => clearTimeout(t);
  }, [want]);
  const use = async (id: string | null) => {
    close();
    const before = bound.slice();
    const was = String(loaded.personas?.user_avatar ?? '');
    // 选「全局」= 解开这张卡绑的人设；选一个 = 绑上它（酒馆没开「一张卡连多个人设」时会换掉原来的）
    if (id) bindPersona(id, info.avatar); else for (const b of before) unbindPersona(b, info.avatar);
    const to = id ?? def;
    // 这段聊天锁定了人设：只改本卡，眼前这段聊天不换
    if (live && !locked && to && to !== was) await loaded.personas?.setUserAvatar?.(to);
    personaTick.value++;
    if (before.length && !before.includes(id ?? '')) {
      toast('success', id ? t('已把「{card}」的人设换成「{name}」。点这里撤销。', { card: info.name, name: personaName(id) }) : t('「{card}」的人设改回全局了。点这里撤销。', { card: info.name }), APP_NAME, {
        timeOut: 8000,
        onclick: async () => { if (id) unbindPersona(id, info.avatar); for (const b of before) bindPersona(b, info.avatar); if (live && !locked && was) await loaded.personas?.setUserAvatar?.(was); personaTick.value++; },
      });
    }
  };
  const lock = async (id: string | null) => {
    close();
    try { await lockChatPersona(id, cardLevel); } catch (e) { toast('error', t('没能换人设。请再试一次。（{msg}）', { msg: (e as Error).message })); }
    personaTick.value++;
  };
  // 复制现在这个人设：给这张卡用（绑上）或只给这段聊天用（锁定），然后打开新人设的页面改
  const copyFor = async (src: string, where: 'card' | 'chat') => {
    close();
    const to = where === 'card' ? `${personaName(src)} · ${info.name}` : t('{name} 副本', { name: personaName(src) });
    try {
      const id = await createPersona({ name: to, description: personaDesc(src), from: src });
      if (where === 'card') {
        bindPersona(id, info.avatar);
        if (live && !locked) await loaded.personas?.setUserAvatar?.(id);
        toast('success', locked ? t('已复制成「{name}」，这张卡的其他聊天用它。', { name: to }) : t('已复制成「{name}」，「{card}」现在用它。', { name: to, card: info.name }));
      } else {
        await lockChatPersona(id);
        toast('success', t('已复制成「{name}」，这段聊天现在用它。', { name: to }));
      }
      personaTick.value++;
      openGlobal('personas');
      openDetail({ kind: 'persona', id }, GLOBAL_TAB_LABELS.personas);
    } catch (e) { toast('error', t('没能复制人设。请再试一次。（{msg}）', { msg: (e as Error).message })); }
  };
  const newFor = (d: Detail) => { close(); openGlobal('personas'); openDetail(d, GLOBAL_TAB_LABELS.personas); };
  // 编辑现在这个人设：打开全局工具箱里它的页面（不用先换成正在用的；不常用的设置在那页的「高级设置 ↗」里）
  const edit = () => { close(); if (cur) newFor({ kind: 'persona', id: cur }); else openDrawer('persona'); };
  const chatScope = live && scope === 'chat';
  const makeDefault = (id: string) => {
    close();
    const prevDef = def;
    const before = bound.slice();
    pu.default_persona = id;
    for (const b of before) unbindPersona(b, info.avatar);
    c.saveSettingsDebounced();
    personaTick.value++;
    toast('success', t('所有卡都用「{name}」了。点这里撤销。', { name: personaName(id) }), APP_NAME, {
      onclick: () => { pu.default_persona = prevDef; for (const b of before) bindPersona(b, info.avatar); c.saveSettingsDebounced(); personaTick.value++; }, timeOut: 8000,
    });
  };
  return (
    <FoldSection title={t('用户人设')} summary={cur ? personaLabel(cur) : t('没有人设')} defaultOpen want={want} action={<PanelBtn label={t('编辑人设')} onClick={edit} />}>
      <PickRow k={t('人设')} value={cur ? personaName(cur) : t('没有人设')} sub={cur ? personaTitle(cur) || undefined : undefined} lead={cur ? personaThumb(cur) : undefined}
        pill={<Pill kind={kind} img={thumbnailUrl(info.avatar)} />} open={open === 'p'} onToggle={openMenu} onClose={close}
        above={live && <div class="rbt-menu-scope">
          <div class="rbt-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={!chatScope} class={chatScope ? '' : 'active'} onClick={() => setScope('card')}>{t('本卡')}</button>
            <button type="button" role="tab" aria-selected={chatScope} class={chatScope ? 'active' : ''} onClick={() => setScope('chat')}>{t('本存档')}</button>
          </div>
          <small>{chatScope ? t('只改现在这段聊天「{name}」。这张卡的其他聊天和新聊天，还用本卡的人设。', { name: chatName }) : locked ? t('这张卡的其他聊天都用它，以后新开的也是。') : t('这张卡的所有聊天都用它，以后新开的也是。')}</small>
        </div>}
        top={chatScope
          ? <MenuOpt title={t('跟着本卡')} sub={cardLevel ? t('现在是：{name}', { name: personaLabel(cardLevel) }) : undefined} selected={!locked} onPick={() => { void lock(null); }} />
          : <>
            <MenuOpt title={t('全局')} lead={def ? personaThumb(def) : undefined} sub={def ? t('和其他卡一样：{name}', { name: personaLabel(def) }) : t('酒馆里还没设默认人设，会沿用上次用的')} selected={!bound.length} onPick={() => { void use(null); }} />
            {bound.length === 1 && <MenuAll name={personaName(bound[0])} onPick={() => makeDefault(bound[0])} />}
          </>}
        head={chatScope ? t('本存档专用') : t('{name}专用', { name: info.name })}
        options={all.map((id) => chatScope
          ? { key: id, title: personaName(id), sub: personaTitle(id) || undefined, lead: personaThumb(id), selected: locked === id, onPick: () => { void lock(id); } }
          : { key: id, title: personaName(id), sub: personaTitle(id) || undefined, lead: personaThumb(id), selected: bound.includes(id), onPick: () => { void use(id); } })}
        bottom={<>
          <MenuLine />
          {chatScope
            ? <MenuAct icon="fa-plus" title={t('给本存档新建人设')} onPick={() => newFor({ kind: 'persona-new', forChat: chatId })} />
            : <MenuAct icon="fa-plus" title={t('给「{name}」新建人设', { name: info.name })} onPick={() => newFor({ kind: 'persona-new', forCard: info.avatar })} />}
          {cur && <MenuAct icon="fa-copy" title={chatScope ? t('复制「{name}」给本存档用', { name: personaName(cur) }) : t('复制「{name}」给「{card}」用', { name: personaName(cur), card: info.name })} sub={t('在原来的基础上改，不影响「{name}」', { name: personaName(cur) })} onPick={() => { void copyFor(cur, chatScope ? 'chat' : 'card'); }} />}
          <MenuFoot label={t('编辑人设')} onClick={edit} />
        </>} />
      {locked && <div class="rbt-pick-hint">{t('只有这段聊天用「{name}」。', { name: personaName(locked) })}{cardLevel ? t('这张卡的其他聊天用「{name}」。', { name: personaName(cardLevel) }) : ''}</div>}
    </FoldSection>
  );
}

// --------------------------------------------------------- 世界书 ---

export function WorldSetupSection({ info, openWorld, cardBook }: { info: CardInfo; openWorld: (name: string) => void; cardBook: ComponentChildren }) {
  void archiveVersion.value;
  const [open, setOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const avatar = info.avatar;
  // 每次打开（或换一张卡看）重读条数：这期间书可能在酒馆里删掉又导入了
  useEffect(rereadEntries, [avatar]);
  const live = info.isCurrent;
  const set = profileOf(avatar)?.worlds ?? {};
  const facts = worldFacts(avatar);
  const owners = bookOwners(avatar);
  const attached = attachedBooks(avatar);
  const known = worldNames();
  // 世界书列表还没读到时不筛（不然全都当成删掉了）
  const exists = (w: string) => !known.length || known.includes(w);
  // 全局的：真正的全局 + 这张卡单独设过的（停用了的也列出来）；这张卡自己的书在上面两组里，不重复
  const globals = [...new Set([...facts.global, ...Object.keys(set)])].filter((w) => exists(w) && !facts.mine.has(w)).sort((a, b) => a.localeCompare(b, 'zh'));
  const report = live ? buildEnvReport() : null;
  const chat = report ? report.items.filter((i) => i.scope === 'chat' && i.kind === 'worldbook').map((i) => i.name) : [];
  const persona = report ? report.items.filter((i) => i.scope === 'persona' && i.kind === 'worldbook').map((i) => i.name) : [];
  const detach = (w: string) => {
    detachBook(avatar, w);
    toast('success', t('已从「{card}」移除世界书「{name}」。点这里撤销。', { card: info.name, name: w }), APP_NAME, { onclick: () => attachBook(avatar, w), timeOut: 8000 });
  };
  // 所有书都列出来，不能附加的灰掉、写原因（不然看着像列表不全）
  // 这张卡还没有自己的世界书：绑的这本就设成它自己的（导出时一起打包）；已经有了，再绑的算附加
  const own = info.world.state === 'none';
  const bind = (w: string) => { if (own) void bindCardWorld(avatar, w); else attachBook(avatar, w); };
  const whyNot = (w: string) => (attached.includes(w) ? t('已绑定') : facts.mine.has(w) ? t('这张卡自带') : !own && facts.global.has(w) ? t('已是全局') : '');
  const addOpts: Opt[] = [...known].sort((a, b) => a.localeCompare(b, 'zh')).map((w) => {
    const why = whyNot(w);
    return { key: w, title: w, sub: why || undefined, disabled: !!why, onPick: () => { setOpen(false); bind(w); } };
  });
  // 从文件导入并绑定：用酒馆自己的导入（同名时酒馆会问要不要覆盖；文件不对时酒馆自己报错），导进来的那本绑给这张卡
  const importAndBind = async (file: File) => {
    const before = new Set(worldNames());
    if ((await loaded.worldInfo?.importWorldInfo?.(file)) === false) return;
    const base = file.name.replace(/\.[^.]*$/, '');
    const name = worldNames().find((w) => !before.has(w)) ?? (worldNames().includes(base) ? base : undefined);
    if (name) bind(name);
  };
  // 导入卡时没绑上：世界书和卡同名、又没绑给别的卡，多半就是这张卡的
  const guess = own ? known.find((w) => (w === info.name || w === info.world.importName) && !attached.includes(w) && !owners.get(w)) : undefined;
  const onCount = (info.world.state === 'ok' ? 1 : 0) + attached.filter(exists).length + globals.filter((w) => cardUses(avatar, `w:${w}`)).length + chat.length + persona.length;
  return (
    <FoldSection title={t('世界书')} summary={onCount ? t('{n} 本启用', { n: onCount }) : t('没有')} defaultOpen action={<PanelBtn label={t('世界书面板')} onClick={() => openDrawer('worldinfo')} />}>
      {info.world.state !== 'none' && <div class="rbt-use-group"><GroupHead title={t('角色卡自带')} />{cardBook}</div>}
      {guess && (
        <div class="rbt-use-guess">
          <span>{t('世界书「{name}」看起来是这张卡的，绑定给它？', { name: guess })}</span>
          <button type="button" class="rbt-btn rbt-btn-small" onClick={() => bind(guess)}>{t('绑定')}</button>
        </div>
      )}
      {attached.length > 0 && <div class="rbt-use-group">
        <GroupHead title={t('另外绑定的')} count={t('{n} 本', { n: attached.length })} />
        {attached.map((w) => <UseRow key={`x${w}`} name={w} on={exists(w)} sub={exists(w) ? entriesText(w) : t('这本已经不在了')} action={{ label: t('移除'), onClick: () => detach(w) }} onEdit={exists(w) ? () => openWorld(w) : undefined} />)}
      </div>}
      {globals.length > 0 && <div class="rbt-use-group">
        <GroupHead title={t('全局')} count={t('{n} 本', { n: globals.length })} note={t('所有卡共用')} />
        {globals.map((w) => {
          const key = `w:${w}`;
          const on = !!cardUses(avatar, key);
          const owner = owners.get(w);
          const why = owner ? (on ? t('角色卡「{name}」的书，这张卡也启用', { name: owner }) : t('角色卡「{name}」的书，进别的卡自动停用', { name: owner }))
            : w in set ? (set[w] ? t('只在这张卡启用') : t('只在这张卡停用')) : undefined;
          const sub = [entriesText(w), why].filter(Boolean).join(' · ') || undefined;
          return <UseRow key={`g${w}`} name={w} on={on} sub={sub} onToggle={(v) => { void setCardUse(avatar, info.name, key, v); }} onEdit={() => openWorld(w)} />;
        })}
      </div>}
      {chat.length > 0 && <div class="rbt-use-group"><GroupHead title={t('这个存档的')} />{chat.map((w) => <UseRow key={`c${w}`} name={w} on sub={entriesText(w)} onEdit={() => openWorld(w)} />)}</div>}
      {persona.length > 0 && <div class="rbt-use-group"><GroupHead title={t('人设「{name}」的', { name: personaName(String(loaded.personas?.user_avatar ?? '')) })} />{persona.map((w) => <UseRow key={`p${w}`} name={w} on sub={entriesText(w)} onEdit={() => openWorld(w)} />)}</div>}
      <Popup title={t('绑定世界书')} open={open} onClose={() => setOpen(false)} wide
        options={addOpts}
        bottom={<>
          {addOpts.length ? <MenuLine /> : <div class="rbt-menu-empty">{t('还没有世界书。')}</div>}
          <MenuAct icon="fa-plus" title={t('从文件导入并绑定')} onPick={() => { setOpen(false); fileRef.current?.click(); }} />
        </>}>
        <div class="rbt-use-add"><button type="button" class="rbt-btn rbt-btn-small" aria-expanded={open} onClick={() => setOpen(!open)}><i class="fa-solid fa-plus" aria-hidden="true" /> {t('绑定世界书')}</button></div>
      </Popup>
      <input ref={fileRef} type="file" accept=".json,.png,application/json,image/png" style={{ display: 'none' }} onChange={(e) => {
        const input = e.currentTarget as HTMLInputElement;
        const file = input.files?.[0];
        input.value = '';
        if (file) void importAndBind(file);
      }} />
    </FoldSection>
  );
}

// ----------------------------------------------------------- 正则 ---

export function RegexSetupSection({ info, openScoped }: { info: CardInfo; openScoped: () => void }) {
  void archiveVersion.value;
  const [q, setQ] = useState('');
  const avatar = info.avatar;
  const p = profileOf(avatar);
  const live = info.isCurrent;
  const report = live ? buildEnvReport() : null;
  const cardItem = report?.items.find((i) => i.id === 'rx:c');
  const presetItem = report?.items.find((i) => i.id === 'rx:p');
  const card: Any[] = (live ? [] : (ctx().characters ?? []).find((c: Any) => c.avatar === avatar)?.data?.extensions?.regex_scripts) ?? [];
  const preset = currentPresetName();
  const match = (n: string) => matchSearch(q, n);
  const allowed = live ? !!cardItem?.enabled : info.regex.allowed;
  const presetAllowed = !!presetItem?.enabled;
  const cardRows = live ? (cardItem?.subItems ?? []).map((s) => ({ key: s.id, name: s.name, on: s.enabled, toggle: s.toggle }))
    : card.map((r, i) => ({ key: String(r.id ?? i), name: r.scriptName || t('(未命名正则)'), on: !r.disabled, toggle: undefined }));
  const presetRows = (presetItem?.subItems ?? []).map((s) => ({ key: s.id, name: s.name, on: s.enabled, toggle: s.toggle }));
  const globRows = globalRegex().map((r: Any) => {
    const id = String(r.id);
    const key = `r:${id}`;
    const on = !!cardUses(avatar, key);
    const sub = p?.regex && id in p.regex ? (on ? t('只在这张卡启用') : t('只在这张卡停用')) : !on ? t('所有卡都停用') : undefined;
    return { id, key, name: r.scriptName || t('(未命名正则)'), on, sub };
  });
  const total = cardRows.filter((r) => r.on && allowed).length + globRows.filter((r) => r.on).length + presetRows.filter((r) => r.on && presetAllowed).length;
  const count = cardRows.length + globRows.length + presetRows.length;
  // 卡和预设里的正则：开关改在卡 / 预设里（和酒馆一样）；没允许运行时不能开关
  const flip = (r: { toggle?: (v: boolean) => unknown }, ok: boolean) => (r.toggle && ok ? (v: boolean) => { void r.toggle!(v); } : undefined);
  return (
    <FoldSection title={t('正则')} summary={count ? t('{n} 条启用', { n: total }) : t('没有')} tone={count ? undefined : 'dim'} action={<PanelBtn label={t('正则面板')} onClick={openScoped} />}>
      {count > 0 && <>
        {count > 8 && <input class="text_pole rbt-input rbt-search" placeholder={t('搜正则名字')} value={q} onInput={(e) => setQ((e.currentTarget as HTMLInputElement).value)} />}
        {cardRows.length > 0 && <div class="rbt-use-group">
          <GroupHead title={t('角色卡里的')} count={t('{n} 条@@正则', { n: cardRows.length })} />
          {!allowed && <GroupIssue text={t('酒馆还没允许这张卡的正则运行')} button={live ? t('允许运行') : undefined} onClick={() => { void cardItem?.toggle?.(true); }} />}
          {cardRows.filter((r) => match(r.name)).map((r) => (
            <UseRow key={`c${r.key}`} name={r.name} on={r.on && allowed} onToggle={flip(r, allowed)} onEdit={live ? () => editRegex(r.key) : undefined} />
          ))}
        </div>}
        {globRows.length > 0 && <div class="rbt-use-group">
          <GroupHead title={t('全局')} count={t('{n} 条@@正则', { n: globRows.length })} note={t('所有卡共用')} />
          {globRows.filter((r) => match(r.name)).map((r) => (
            <UseRow key={`g${r.id}`} name={r.name} on={r.on} sub={r.sub} onEdit={() => editRegex(r.id)}
              onToggle={(v) => { void setCardUse(avatar, info.name, r.key, v); }} />
          ))}
        </div>}
        {presetRows.length > 0 && <div class="rbt-use-group">
          <GroupHead title={t('预设「{name}」里的', { name: preset })} count={t('{n} 条@@正则', { n: presetRows.length })} note={t('改了会存进预设')} />
          {!presetAllowed && <GroupIssue text={t('酒馆还没允许预设「{name}」的正则运行', { name: preset })} button={t('允许运行')} onClick={() => { void presetItem?.toggle?.(true); }} />}
          {presetRows.filter((r) => match(r.name)).map((r) => (
            <UseRow key={`p${r.key}`} name={r.name} on={r.on && presetAllowed} onToggle={flip(r, presetAllowed)} onEdit={() => editRegex(r.key)} />
          ))}
        </div>}
      </>}
    </FoldSection>
  );
}
