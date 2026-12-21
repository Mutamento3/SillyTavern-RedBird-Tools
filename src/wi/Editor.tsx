/**
 * 红鸟版世界书编辑器（放在酒馆的世界书面板里，三栏界面才有）。
 * 从上到下一个方向：书 → 全局（默认收起）→ 搜索 / 筛选 / 排序 / 管理 → 条目列表。
 * 条目多也不分页：一直往下滚，分批画（useBatch）。点一行展开成一张卡片就地改，可以同时展开好几条。
 * 「管理」和首页、全局工具箱是同一个管理条。右上「酒馆原版」切回酒馆自己的编辑器（别的插件对编辑器的改动都在那边）。
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { t } from '../i18n/i18n';
import { askText, confirmText, loaded, toast } from '../st/st';
import { Empty, ManageBar, ManageBtn, ManageSeg, pickState, Toggle, useBatch, useTokenCount, CheckRow } from '../ui/common';
import { MoreMenu } from '../ui/Menu';
import { MenuAct, Popup, Select } from '../ui/pages/setupParts';
import { IconPicker } from '../shell/Home';
import { currentBookScopes } from '../tools/flow/capture';
import {
  applyAll, chance, counts, FILTERS, filterLabel, keysText, ops, POS, positionChoices, positionLabel, samePos, SORTS, sortLabel, splitKeys,
  titleOf, triggerOf, visibleEntries, type Filter, type PosChoice, type Sort, type Trigger, type WiData, type WiEntry,
} from './model';
import {
  bookActions, bookNames, deleteEntry, duplicateEntry, editorBook, enabledBooks, loadBook, newEntry, numRange, openBook,
  readCheck, readNum, readSelect, saveBook, setEnabledBooks, wiTick, writeCheck, writeNum, writeSelect,
} from './bridge';
import { setWiMode } from './mount';

const STEP = 80;

function remembered<T extends string>(key: string, def: T, ok: readonly T[]): T {
  try { const v = localStorage.getItem(key) as T | null; return v && ok.includes(v) ? v : def; } catch { return def; }
}
function remember(key: string, v: string): void {
  try { localStorage.setItem(key, v); } catch { /* 存不了就只管这一次 */ }
}

/** 这本书在这次聊天里是怎么加载的（「这张卡」「这个聊天」…），没加载是空字符串。 */
function scopeOf(name: string): string {
  const s = currentBookScopes();
  if (s.character.has(name)) return t('这张卡');
  if (s.chat.has(name)) return t('这个聊天');
  if (s.persona.has(name)) return t('用户人设');
  if (s.global.has(name)) return t('全局');
  return '';
}

export function WiEditor() {
  void wiTick.value;
  const book = editorBook();
  const [data, setData] = useState<WiData | null>(null);
  const [rev, setRev] = useState(0);
  const touch = () => setRev((r) => r + 1);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>(() => remembered('rbt-wi-filter', 'all', FILTERS));
  const [sort, setSort] = useState<Sort>(() => remembered('rbt-wi-sort', 'order', SORTS));
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [managing, setManaging] = useState(false);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const listRef = useRef<HTMLDivElement>(null);

  // 书换了、或者别处改了这本书：重新拿（拿到的是酒馆缓存里的同一个对象，别处可能直接改了它，所以总是重新算一遍）
  useEffect(() => {
    let live = true;
    if (!book) { setData(null); return; }
    void loadBook(book).then((d) => { if (live) { setData(d); touch(); } });
    return () => { live = false; };
  }, [book, wiTick.value]);
  // 换书时清掉展开、选择和搜索
  useEffect(() => { setOpen(new Set()); setPicked(new Set()); setManaging(false); setQ(''); }, [book]);

  const list = useMemo(() => visibleEntries(data, { q, filter, sort }), [data, rev, q, filter, sort]);
  const { total, on } = useMemo(() => counts(data), [data, rev]);
  const scroller = useRef<HTMLElement | null>(null);
  useEffect(() => { scroller.current = document.getElementById('WorldInfo'); }, []);
  const [n, setN, end] = useBatch(scroller, list.length, STEP);
  useEffect(() => setN(STEP), [q, filter, sort, book]);

  const save = (now: boolean) => { if (book && data) void saveBook(book, data, now); };
  const edit = (e: WiEntry, patch: Partial<WiEntry>, now = false) => { Object.assign(e, patch); touch(); save(now); };
  const toggleOpen = (uid: number) => setOpen((s) => { const x = new Set(s); if (x.has(uid)) x.delete(uid); else x.add(uid); return x; });

  const add = () => {
    if (!book || !data) return;
    const uid = newEntry(book, data);
    if (uid === null) { toast('error', t('没能新建条目。请再试一次。')); return; }
    // 新条目放在最上面看得到的地方：清掉搜索和筛选
    setQ(''); setFilter('all');
    setOpen((s) => new Set(s).add(uid));
    touch(); save(true);
  };

  /** 删除（一条或多条）：先问，删完给 8 秒撤销。 */
  const remove = async (uids: number[]) => {
    if (!book || !data || !uids.length) return;
    const one = uids.length === 1 ? data.entries[uids[0]] : null;
    const ok = await confirmText(
      one ? t('删除条目「{name}」？', { name: titleOf(one) }) : t('删除选中的 {n} 条？', { n: uids.length }),
      t('从世界书「{book}」里删除。删除后 8 秒内可以撤销。', { book }), t('删除'));
    if (!ok) return;
    const kept = uids.map((u) => data.entries[u]).filter(Boolean).map((e) => structuredClone(e));
    for (const u of uids) await deleteEntry(data, u);
    setPicked(new Set()); touch(); save(true);
    const target = data;
    toast('success', t('已删除 {n} 条。点这里撤销。', { n: kept.length }), undefined, {
      timeOut: 8000,
      onclick: () => { for (const e of kept) if (!target.entries[e.uid]) target.entries[e.uid] = e; touch(); void saveBook(book, target, true); },
    });
  };

  const duplicate = (uid: number) => {
    if (!book || !data) return;
    const nu = duplicateEntry(data, uid);
    if (nu === null) return;
    setOpen((s) => new Set(s).add(nu));
    touch(); save(true);
  };

  /** 移到 / 复制到另一本书：自己搬（一次存两本书、提示一次），不一条条调用酒馆的移动。 */
  const move = async (uids: number[], to: string, keep: boolean) => {
    if (!book || !data || !uids.length || to === book) return;
    const target = await loadBook(to);
    if (!target) { toast('error', t('没能打开世界书「{book}」。请再试一次。', { book: to })); return; }
    let moved = 0;
    for (const u of uids) {
      const e = data.entries[u];
      if (!e) continue;
      const nu = loaded.worldInfo?.getFreeWorldEntryUid?.(target);
      if (!Number.isInteger(nu)) break;
      const maxIdx = Object.values(target.entries).reduce((m, x) => Math.max(m, Number(x.displayIndex ?? -1)), -1);
      target.entries[nu] = { ...structuredClone(e), uid: nu, displayIndex: maxIdx + 1 };
      if (!keep) delete data.entries[u];
      moved++;
    }
    await saveBook(to, target, true);
    if (!keep) await saveBook(book, data, true);
    setPicked(new Set()); touch();
    toast('success', keep ? t('已复制 {n} 条到「{book}」。', { n: moved, book: to }) : t('已移动 {n} 条到「{book}」。', { n: moved, book: to }));
  };

  const stopManaging = () => { setManaging(false); setPicked(new Set()); };
  const batch = (fn: (e: WiEntry) => boolean) => { if (!data) return; if (applyAll(data, [...picked], fn)) { touch(); save(true); } };
  const askOrder = () => {
    void askText(t('把 {n} 条的顺序改成', { n: picked.size }), '100', t('确定')).then((v) => {
      if (v === null) return;
      const num = Number(v);
      if (!Number.isFinite(num) || v === '') { toast('warning', t('顺序要填数字。')); return; }
      batch(ops.order(Math.round(num)));
    });
  };

  if (!book) {
    return (
      <div class="rbt-wi">
        <Global />
        <EditorHead book="" />
        <Empty>{t('选一本世界书来编辑，或者新建一本。')}</Empty>
      </div>
    );
  }

  const shown = list.slice(0, n);
  const pe = data ? [...picked].map((u) => data.entries[u]).filter(Boolean) : [];
  const allState = pickState(list.filter((e) => picked.has(e.uid)).length, list.length);
  const pickAll = () => setPicked(allState === 'all' ? new Set() : new Set(list.map((e) => e.uid)));
  const searching = !!q.trim() || filter !== 'all';

  return (
    <div class="rbt-wi" data-lint-spacing="ok">
      {/* 管理时只管条目：全局藏起来，书也不能换 */}
      {!managing && <Global />}
      <EditorHead book={book} locked={managing} />
      <div class={'rbt-wi-tools' + (managing ? ' managing' : '')}>
        <label class="rbt-search rbt-wi-search">
          <i class="fa-solid fa-magnifying-glass" />
          <input type="search" placeholder={t('搜索标题、关键字、内容')} value={q} onInput={(e) => setQ((e.currentTarget as HTMLInputElement).value)} />
        </label>
        <IconPicker icon="fa-filter" name={t('筛选')} label={filter === 'all' ? t('筛选') : filterLabel(filter)} title={t('只看开着的、关着的，或某种触发方式的条目')} active={filter !== 'all'}
          value={filter} onChange={(v) => { setFilter(v as Filter); remember('rbt-wi-filter', v); }}
          options={FILTERS.map((f) => ({ value: f, text: filterLabel(f) }))} />
        <IconPicker icon="fa-arrow-down-wide-short" name={t('排序')} label={t('排序：{by}', { by: sortLabel(sort) })} title={t('排序方式')}
          value={sort} onChange={(v) => { setSort(v as Sort); remember('rbt-wi-sort', v); }}
          options={SORTS.map((s) => ({ value: s, text: sortLabel(s) }))} />
        <span class="rbt-wi-count">{searching ? t('找到 {n} 条（共 {total}）', { n: list.length, total }) : t('{total} 条 · 已开 {on}', { total, on })}</span>
        <button type="button" class={'rbt-home-select rbt-home-manage' + (managing ? ' active' : '')} aria-pressed={managing} disabled={!total}
          onClick={() => (managing ? stopManaging() : setManaging(true))}>
          <i class={`fa-solid ${managing ? 'fa-xmark' : 'fa-list-check'} fa-fw`} /> <span class="rbt-home-picker-text">{managing ? t('退出管理') : t('管理')}</span>
        </button>
        {!managing && <button type="button" class="rbt-home-btn accent rbt-wi-new" onClick={add}><i class="fa-solid fa-plus" /> {t('新建条目')}</button>}
      </div>

      <div class="rbt-wi-list" ref={listRef} role="list">
        {!total && <Empty>{t('这本世界书还没有条目。')}</Empty>}
        {total > 0 && !list.length && <Empty>{t('没有符合的条目。')}</Empty>}
        {shown.map((e) => (managing
          ? <PickRowItem key={e.uid} e={e} picked={picked.has(e.uid)} onPick={() => setPicked((s) => { const x = new Set(s); if (x.has(e.uid)) x.delete(e.uid); else x.add(e.uid); return x; })} />
          : open.has(e.uid)
            ? <EntryCard key={e.uid} e={e} book={book} edit={edit} onClose={() => toggleOpen(e.uid)} onDuplicate={() => duplicate(e.uid)} onMove={(to, keep) => { void move([e.uid], to, keep); }} onDelete={() => { void remove([e.uid]); }} />
            : <EntryRow key={e.uid} e={e} book={book} edit={edit} onOpen={() => toggleOpen(e.uid)} onDuplicate={() => duplicate(e.uid)} onMove={(to, keep) => { void move([e.uid], to, keep); }} onDelete={() => { void remove([e.uid]); }} />))}
        {end}
      </div>

      {managing && (
        <ManageBar label={t('对选中的条目')} all={{ state: allState, disabled: !list.length, onClick: pickAll }} onExit={stopManaging}>
          <ManageSeg label={t('开关')} disabled={!picked.size} options={[
            { key: 'on', text: t('开启'), on: !!pe.length && pe.every((e) => !e.disable), onClick: () => batch(ops.enable(true)) },
            { key: 'off', text: t('关闭'), on: !!pe.length && pe.every((e) => e.disable), onClick: () => batch(ops.enable(false)) },
          ]} />
          <ManageSeg label={t('触发方式')} disabled={!picked.size} options={[
            { key: 'c', text: <><span class="rbt-wi-dot constant" aria-hidden="true" />{t('常驻')}</>, on: !!pe.length && pe.every((e) => triggerOf(e) === 'constant'), onClick: () => batch(ops.trigger('constant')) },
            { key: 'k', text: <><span class="rbt-wi-dot keyword" aria-hidden="true" />{t('关键字')}</>, on: !!pe.length && pe.every((e) => triggerOf(e) === 'keyword'), onClick: () => batch(ops.trigger('keyword')) },
          ]} />
          <PosMenuBtn disabled={!picked.size} onPick={(c) => batch(ops.position(c))} />
          <ManageBtn icon="fa-arrow-down-1-9" disabled={!picked.size} onClick={askOrder}>{t('顺序')}</ManageBtn>
          <BookMenuBtn book={book} disabled={!picked.size} onPick={(to, keep) => { void move([...picked], to, keep); }} />
          <ManageBtn icon="fa-trash-can" danger disabled={!picked.size} onClick={() => { void remove([...picked]); }}>{picked.size ? t('删除 ({n})', { n: picked.size }) : t('删除')}</ManageBtn>
        </ManageBar>
      )}
    </div>
  );
}

/** 现在编辑的世界书：选书（后面写这本书在这次聊天里怎么加载的）、整本书的操作。管理时锁住（不能换书）。 */
function EditorHead({ book, locked }: { book: string; locked?: boolean }) {
  const [open, setOpen] = useState(false);
  const names = bookNames();
  const scope = book ? scopeOf(book) : '';
  return (
    <div class="rbt-wi-headwrap">
      <div class="rbt-wi-label">{t('现在编辑的世界书')}</div>
      <div class="rbt-wi-head">
        <Popup title={t('世界书')} placeholder={t('搜世界书名字')} open={open && !locked} onClose={() => setOpen(false)} cls="rbt-wi-bookpop"
          top={<>
            <MenuAct icon="fa-plus" title={t('新建世界书')} onPick={() => { setOpen(false); bookActions.create(); }} />
            <MenuAct icon="fa-file-import" title={t('导入世界书')} onPick={() => { setOpen(false); bookActions.import(); }} />
          </>}
          options={names.map((name) => ({ key: name, title: name, sub: scopeOf(name) || undefined, selected: name === book, onPick: () => { setOpen(false); openBook(name); } }))}>
          <button type="button" class={`rbt-pick-box rbt-wi-book ${open ? 'open' : ''}`} disabled={locked} aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)}>
            <i class="fa-solid fa-book-atlas rbt-wi-book-icon" aria-hidden="true" />
            <span class={`rbt-pick-v ${book ? '' : 'rbt-muted'}`}>{book || t('选择世界书')}</span>
            {scope && <span class="rbt-wi-scope">{scope}</span>}
            {!locked && <i class={`fa-solid ${open ? 'fa-chevron-up' : 'fa-chevron-down'} rbt-pick-ar`} aria-hidden="true" />}
          </button>
        </Popup>
        {book && !locked && <MoreMenu title={book} items={[
          { icon: 'fa-file-export', text: t('导出'), onClick: bookActions.export },
          { icon: 'fa-pen', text: t('重命名'), onClick: bookActions.rename },
          { icon: 'fa-clone', text: t('复制'), onClick: bookActions.duplicate },
          { icon: 'fa-trash-can', text: t('删除'), danger: true, onClick: bookActions.delete },
        ]} />}
      </div>
    </div>
  );
}

/** 标题栏里「世界书」右边：红鸟版 / 酒馆原版，二选一。 */
export function ModeSwitch({ mode }: { mode: 'red' | 'st' }) {
  return (
    <div class="rbt-wi-seg sm rbt-wi-modeseg" role="radiogroup" aria-label={t('编辑器')}>
      <button type="button" role="radio" aria-checked={mode === 'red'} class={mode === 'red' ? 'on' : ''} onClick={() => setWiMode('red')}>{t('红鸟版')}</button>
      <button type="button" role="radio" aria-checked={mode === 'st'} class={mode === 'st' ? 'on' : ''} title={t('酒馆原来的世界书编辑器。别的插件对编辑器的改动在这里')} onClick={() => setWiMode('st')}>{t('酒馆原版')}</button>
    </div>
  );
}

const STRATEGIES = [
  { value: '0', label: t('平均分配') },
  { value: '1', label: t('角色世界书优先') },
  { value: '2', label: t('全局世界书优先') },
];

/** 全局：对所有聊天都起作用。默认收起，收起时一行写出要点。 */
function Global() {
  void wiTick.value;
  const [open, setOpen] = useState(() => { try { return localStorage.getItem('rbt-wi-global') === '1'; } catch { return false; } });
  const toggle = () => { setOpen(!open); remember('rbt-wi-global', open ? '0' : '1'); };
  const on = enabledBooks();
  const depth = readNum('world_info_depth');
  const budget = readNum('world_info_budget');
  const sum = [
    on.length ? t('已启用 {n} 本：{names}', { n: on.length, names: on.join('、') }) : t('没有启用的世界书'),
    t('扫描深度 {n}', { n: depth }),
    t('上下文 {n}%', { n: budget }),
    ...(readCheck('world_info_recursive') ? [t('递归扫描')] : []),
  ].join(' · ');
  return (
    <section class={'rbt-wi-global' + (open ? ' open' : '')}>
      <button type="button" class="rbt-wi-global-top" aria-expanded={open} onClick={toggle}>
        <b>{t('全局')}</b><span class="rbt-wi-scope">{t('所有聊天')}</span>
        {!open && <span class="rbt-wi-global-sum">{sum}</span>}
        <span class="rbt-wi-grow" />
        <i class={`fa-solid ${open ? 'fa-chevron-up' : 'fa-chevron-down'}`} aria-hidden="true" />
      </button>
      {open && (
        <div class="rbt-wi-global-body">
          <h4>{t('已启用的世界书')}</h4>
          <EnabledBooks on={on} />
          <h4>{t('扫描')}</h4>
          <NumRow id="world_info_depth" label={t('扫描深度')} unit={t('条消息')} />
          <CheckRow label={t('包括名称')} checked={readCheck('world_info_include_names')} onChange={(v) => writeCheck('world_info_include_names', v)} />
          <CheckRow label={t('区分大小写')} checked={readCheck('world_info_case_sensitive')} onChange={(v) => writeCheck('world_info_case_sensitive', v)} />
          <CheckRow label={t('匹配整个单词')} checked={readCheck('world_info_match_whole_words')} onChange={(v) => writeCheck('world_info_match_whole_words', v)} />
          <h4>{t('预算')}</h4>
          <NumRow id="world_info_budget" label={t('上下文百分比')} unit="%" />
          <NumRow id="world_info_budget_cap" label={t('Token 预算上限')} zeroIsNone />
          <CheckRow label={t('超出预算时提醒')} checked={readCheck('world_info_overflow_alert')} onChange={(v) => writeCheck('world_info_overflow_alert', v)} />
          <h4>{t('递归')}</h4>
          <CheckRow label={t('递归扫描')} checked={readCheck('world_info_recursive')} onChange={(v) => writeCheck('world_info_recursive', v)} />
          <NumRow id="world_info_max_recursion_steps" label={t('最大递归深度')} zeroIsNone />
          <h4>{t('最小激活')}</h4>
          <NumRow id="world_info_min_activations" label={t('最小激活数')} unit={t('条')} />
          <NumRow id="world_info_min_activations_depth_max" label={t('最大深度')} zeroIsNone />
          <h4>{t('排序')}</h4>
          <div class="rbt-wi-field">
            <span class="rbt-wi-label">{t('插入策略')}</span>
            <Select title={t('插入策略')} value={readSelect('world_info_character_strategy') || '1'} options={STRATEGIES} onChange={(v) => writeSelect('world_info_character_strategy', v)} />
          </div>
          <CheckRow label={t('使用群组评分')} checked={readCheck('world_info_use_group_scoring')} onChange={(v) => writeCheck('world_info_use_group_scoring', v)} />
        </div>
      )}
    </section>
  );
}

function EnabledBooks({ on }: { on: string[] }) {
  const [open, setOpen] = useState(false);
  const rest = bookNames().filter((n) => !on.includes(n));
  return (
    <div class="rbt-wi-chips">
      {on.map((name) => (
        <span key={name} class="rbt-wi-chip">
          {name}
          <button type="button" aria-label={t('不再启用「{name}」', { name })} title={t('不再启用')} onClick={() => setEnabledBooks(on.filter((x) => x !== name))}><i class="fa-solid fa-xmark" /></button>
        </span>
      ))}
      <Popup title={t('启用世界书')} placeholder={t('搜世界书名字')} open={open} onClose={() => setOpen(false)} cls="rbt-wi-bookpop"
        options={rest.map((name) => ({ key: name, title: name, onPick: () => { setOpen(false); setEnabledBooks([...on, name]); } }))}>
        <button type="button" class="rbt-wi-chip add" disabled={!rest.length} onClick={() => setOpen(!open)}><i class="fa-solid fa-plus" /> {t('添加')}</button>
      </Popup>
    </div>
  );
}

/** 数字框：标签在左，框紧跟着，单位在后。zeroIsNone：0 显示成「不限」（框空着），清空也是 0。 */
function NumRow({ id, label, unit, zeroIsNone }: { id: string; label: string; unit?: string; zeroIsNone?: boolean }) {
  const v = readNum(id);
  const r = numRange(id);
  return (
    <label class="rbt-wi-field">
      <span class="rbt-wi-label">{label}</span>
      <NumBox value={v} min={r.min} max={r.max} none={zeroIsNone} onChange={(n) => writeNum(id, n)} />
      {unit && <span class="rbt-wi-unit">{unit}</span>}
    </label>
  );
}

function NumBox({ value, min, max, none, onChange, label }: { value: number; min?: number; max?: number; none?: boolean; onChange: (n: number) => void; label?: string }) {
  const shown = none && !value ? '' : String(value);
  return (
    <input type="number" class="text_pole rbt-input rbt-wi-num" inputMode="numeric" aria-label={label} min={min} max={max} value={shown} placeholder={none ? t('不限') : ''}
      onChange={(e) => {
        const el = e.currentTarget as HTMLInputElement;
        const raw = el.value.trim();
        let n = raw === '' ? (none ? 0 : value) : Number(raw);
        if (!Number.isFinite(n)) n = value;
        if (min !== undefined) n = Math.max(min, n);
        if (max !== undefined) n = Math.min(max, n);
        n = Math.round(n);
        el.value = none && !n ? '' : String(n);
        if (n !== value) onChange(n);
      }} />
  );
}

/** 条目类型的小圆点：常驻蓝、关键字绿、向量紫（和文字一起出现，不单靠颜色）。 */
function Dot({ e }: { e: WiEntry }) {
  return <span class={`rbt-wi-dot ${triggerOf(e)}`} aria-hidden="true" />;
}

function subText(e: WiEntry): string {
  const tr = triggerOf(e);
  if (tr === 'constant') return t('常驻');
  const keys = keysText(e) || t('没有关键字');
  return tr === 'vector' ? t('向量 · {keys}', { keys }) : keys;
}

interface RowActs { book: string; edit: (e: WiEntry, patch: Partial<WiEntry>, now?: boolean) => void; onDuplicate: () => void; onMove: (to: string, keep: boolean) => void; onDelete: () => void }

function rowMenu(e: WiEntry, a: RowActs, pickBook: () => void) {
  return <MoreMenu title={titleOf(e)} items={[
    { icon: 'fa-clone', text: t('复制'), onClick: a.onDuplicate },
    { icon: 'fa-folder-open', text: t('移动到…'), onClick: pickBook },
    { icon: 'fa-trash-can', text: t('删除'), danger: true, onClick: a.onDelete },
  ]} />;
}

function EntryRow({ e, onOpen, ...a }: RowActs & { e: WiEntry; onOpen: () => void }) {
  const [moving, setMoving] = useState(false);
  const p = chance(e);
  return (
    <div class={'rbt-wi-row' + (e.disable ? ' off' : '')} role="listitem">
      <Toggle checked={!e.disable} title={e.disable ? t('已关闭') : t('已开启')} onChange={(v) => a.edit(e, { disable: !v }, true)} />
      <button type="button" class="rbt-wi-main" aria-expanded={false} onClick={onOpen}>
        <span class="rbt-wi-title"><Dot e={e} /><span class="rbt-wi-name">{titleOf(e)}</span>{p < 100 && <span class="rbt-wi-prob">{p}%</span>}</span>
        <span class="rbt-wi-sub">{subText(e)}<span class="rbt-wi-m"> · {positionLabel(e)} · {e.order}</span></span>
      </button>
      <span class="rbt-wi-pos">{positionLabel(e)}</span>
      <span class="rbt-wi-order" title={t('顺序')}>{e.order}</span>
      <MoveTo book={a.book} open={moving} onClose={() => setMoving(false)} onPick={a.onMove}>{rowMenu(e, a, () => setMoving(true))}</MoveTo>
    </div>
  );
}

/** 「移动到…」选书：列出别的书，最上面「复制到…」和「移动到…」两种。 */
function MoveTo({ book, open, onClose, onPick, children }: { book: string; open: boolean; onClose: () => void; onPick: (to: string, keep: boolean) => void; children: ComponentChildren }) {
  const [keep, setKeep] = useState(false);
  const names = bookNames().filter((n) => n !== book);
  return (
    <Popup title={keep ? t('复制到世界书') : t('移动到世界书')} placeholder={t('搜世界书名字')} open={open} onClose={onClose} cls="rbt-wi-bookpop rbt-wi-movepop"
      top={<div class="rbt-wi-seg sm" role="group">
        <button type="button" class={!keep ? 'on' : ''} aria-pressed={!keep} onClick={() => setKeep(false)}>{t('移动')}</button>
        <button type="button" class={keep ? 'on' : ''} aria-pressed={keep} onClick={() => setKeep(true)}>{t('复制')}</button>
      </div>}
      options={names.map((name) => ({ key: name, title: name, onPick: () => { onClose(); onPick(name, keep); } }))}>
      {children}
    </Popup>
  );
}

function PickRowItem({ e, picked, onPick }: { e: WiEntry; picked: boolean; onPick: () => void }) {
  const p = chance(e);
  return (
    <button type="button" role="listitem" aria-pressed={picked} class={'rbt-wi-row pick' + (e.disable ? ' off' : '') + (picked ? ' picked' : '')} onClick={onPick}>
      <span class={`rbt-mbar-check ${picked ? 'all' : 'none'}`} aria-hidden="true">{picked && <i class="fa-solid fa-check" />}</span>
      <span class="rbt-wi-main">
        <span class="rbt-wi-title"><Dot e={e} /><span class="rbt-wi-name">{titleOf(e)}</span>{p < 100 && <span class="rbt-wi-prob">{p}%</span>}</span>
        <span class="rbt-wi-sub">{subText(e)}<span class="rbt-wi-m"> · {positionLabel(e)} · {e.order}</span></span>
      </span>
      <span class="rbt-wi-pos">{positionLabel(e)}</span>
      <span class="rbt-wi-order">{e.order}</span>
      <span class="rbt-wi-morespace" />
    </button>
  );
}

const TRIGGERS: { v: Trigger; label: string }[] = [
  { v: 'constant', label: t('常驻') },
  { v: 'keyword', label: t('关键字') },
  { v: 'vector', label: t('向量') },
];

/** 展开的条目：一张卡片，标题就地改。 */
function EntryCard({ e, onClose, ...a }: RowActs & { e: WiEntry; onClose: () => void }) {
  const [moving, setMoving] = useState(false);
  const tokens = useTokenCount(String(e.content ?? ''));
  const tr = triggerOf(e);
  const choices = positionChoices();
  const posKey = (c: PosChoice) => `${c.position}:${c.role ?? ''}`;
  const cur = choices.find((c) => samePos(e, c));
  const posOptions = [
    ...choices.map((c) => ({ value: posKey(c), label: c.label })),
    { value: `${POS.outlet}:`, label: t('出口') },
  ];
  const posValue = cur ? posKey(cur) : `${e.position}:`;
  return (
    <div class={'rbt-wi-card' + (e.disable ? ' off' : '')} role="listitem">
      <div class="rbt-wi-cardhead">
        <Toggle checked={!e.disable} title={e.disable ? t('已关闭') : t('已开启')} onChange={(v) => a.edit(e, { disable: !v }, true)} />
        <Dot e={e} />
        <input class="text_pole rbt-input rbt-wi-titlein" value={String(e.comment ?? '')} placeholder={titleOf(e)} aria-label={t('标题')}
          onInput={(ev) => a.edit(e, { comment: (ev.currentTarget as HTMLInputElement).value })} />
        <MoveTo book={a.book} open={moving} onClose={() => setMoving(false)} onPick={a.onMove}>{rowMenu(e, a, () => setMoving(true))}</MoveTo>
        <button type="button" class="rbt-iconbtn" title={t('收起')} aria-label={t('收起')} onClick={onClose}><i class="fa-solid fa-chevron-up" /></button>
      </div>
      <div class="rbt-wi-cardbody">
        <div class="rbt-wi-label">{t('触发方式')}</div>
        <div class="rbt-wi-seg" role="group" aria-label={t('触发方式')}>
          {TRIGGERS.map((x) => (
            <button key={x.v} type="button" class={tr === x.v ? 'on' : ''} aria-pressed={tr === x.v}
              onClick={() => { if (tr !== x.v) { ops.trigger(x.v)(e); a.edit(e, {}, true); } }}>
              <span class={`rbt-wi-dot ${x.v}`} aria-hidden="true" />{x.label}
            </button>
          ))}
        </div>
        {tr !== 'constant' && <>
          <div class="rbt-wi-label">{t('关键字')}</div>
          <KeyInput keys={e.key ?? []} onChange={(key) => a.edit(e, { key }, true)} />
        </>}
        <div class="rbt-wi-label rbt-wi-label-row"><span>{t('内容')}</span><span class="rbt-muted">{tokens === null ? '' : t('{n} Token', { n: tokens })}</span></div>
        <textarea class="text_pole rbt-input rbt-wi-content" rows={6} value={String(e.content ?? '')} aria-label={t('内容')}
          onInput={(ev) => a.edit(e, { content: (ev.currentTarget as HTMLTextAreaElement).value })} />
        <div class="rbt-wi-fields">
          <div class="rbt-wi-f">
            <span class="rbt-wi-label">{t('插入位置')}</span>
            <Select title={t('插入位置')} value={posValue} options={posOptions} onChange={(v) => {
              const [p, r] = v.split(':');
              const patch: Partial<WiEntry> = { position: Number(p) };
              if (r !== '') patch.role = Number(r);
              a.edit(e, patch, true);
            }} />
          </div>
          {e.position === POS.atDepth && (
            <div class="rbt-wi-f"><span class="rbt-wi-label">{t('深度')}</span><NumBox label={t('深度')} value={Number(e.depth ?? 4)} min={0} max={10000} onChange={(n) => a.edit(e, { depth: n }, true)} /></div>
          )}
          {e.position === POS.outlet && (
            <div class="rbt-wi-f"><span class="rbt-wi-label">{t('出口名称')}</span>
              <input class="text_pole rbt-input rbt-wi-outlet" value={String(e.outletName ?? '')} onInput={(ev) => a.edit(e, { outletName: (ev.currentTarget as HTMLInputElement).value })} /></div>
          )}
          <div class="rbt-wi-f"><span class="rbt-wi-label">{t('顺序')}</span><NumBox label={t('顺序')} value={Number(e.order ?? 100)} onChange={(n) => a.edit(e, { order: n }, true)} /></div>
          <div class="rbt-wi-f"><span class="rbt-wi-label">{t('触发概率')}</span>
            <span class="rbt-wi-numunit"><NumBox label={t('触发概率')} value={chance(e)} min={0} max={100} onChange={(n) => a.edit(e, { probability: n, useProbability: true }, true)} /><span class="rbt-wi-unit">%</span></span></div>
        </div>
        <div class="rbt-wi-cardfoot">
          <button type="button" class="rbt-linkbtn" title={t('次要关键字、递归、分组、黏性、角色过滤等，在酒馆原版里改')} onClick={() => setWiMode('st', titleOf(e))}>
            {t('更多设置（在酒馆原版里改）')} <i class="fa-solid fa-arrow-right" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}

/** 关键字：一个个小块，输入后回车（或逗号）加上，退格删掉最后一个。 */
function KeyInput({ keys, onChange }: { keys: string[]; onChange: (keys: string[]) => void }) {
  const [text, setText] = useState('');
  const commit = () => {
    const add = splitKeys(text).filter((k) => !keys.includes(k));
    setText('');
    if (add.length) onChange([...keys, ...add]);
  };
  return (
    <div class="rbt-wi-keys" onClick={(ev) => (ev.currentTarget.querySelector('input') as HTMLInputElement | null)?.focus()}>
      {keys.map((k, i) => (
        <span key={`${i}:${k}`} class="rbt-wi-chip">
          {k}
          <button type="button" aria-label={t('删掉关键字「{k}」', { k })} onClick={(ev) => { ev.stopPropagation(); onChange(keys.filter((_, j) => j !== i)); }}><i class="fa-solid fa-xmark" /></button>
        </span>
      ))}
      <input class="rbt-wi-keyin" value={text} placeholder={keys.length ? '' : t('输入后回车')} aria-label={t('添加关键字')}
        onInput={(ev) => {
          const v = (ev.currentTarget as HTMLInputElement).value;
          if (/[,，]$/.test(v) && !/^\//.test(v)) { setText(v.slice(0, -1)); setTimeout(commit); return; }
          setText(v);
        }}
        onKeyDown={(ev) => {
          if (ev.key === 'Enter') { ev.preventDefault(); commit(); }
          else if (ev.key === 'Backspace' && !text && keys.length) onChange(keys.slice(0, -1));
        }}
        onBlur={commit} />
    </div>
  );
}

function PosPopup({ open, onClose, onPick, children }: { open: boolean; onClose: () => void; onPick: (c: PosChoice) => void; children: ComponentChildren }) {
  return (
    <Popup title={t('插入位置')} open={open} onClose={onClose} cls="rbt-move" noSearch
      options={positionChoices().map((c) => ({ key: `${c.position}:${c.role ?? ''}`, title: c.label, onPick: () => { onClose(); onPick(c); } }))}>
      {children}
    </Popup>
  );
}

/** 管理条上的「插入位置 ⌄」。 */
function PosMenuBtn({ disabled, onPick }: { disabled: boolean; onPick: (c: PosChoice) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <PosPopup open={open} onClose={() => setOpen(false)} onPick={onPick}>
      <ManageBtn icon="fa-arrow-right-to-bracket" chevron disabled={disabled} pressed={open} onClick={() => setOpen(!open)}>{t('插入位置')}</ManageBtn>
    </PosPopup>
  );
}

/** 管理条上的「移动 ⌄」：选书，可以切换移动 / 复制。 */
function BookMenuBtn({ book, disabled, onPick }: { book: string; disabled: boolean; onPick: (to: string, keep: boolean) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <MoveTo book={book} open={open} onClose={() => setOpen(false)} onPick={onPick}>
      <ManageBtn icon="fa-folder-open" chevron disabled={disabled} pressed={open} onClick={() => setOpen(!open)}>{t('移动')}</ManageBtn>
    </MoveTo>
  );
}


