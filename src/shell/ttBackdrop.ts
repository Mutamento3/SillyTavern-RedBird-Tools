/**
 * TT（TauriTavern）手机上，状态栏和底部横条那两条不归网页管：TT 自己画，贴上聊天背景图（#bg1）对应的那一截，
 * #bg1 看不见时涂 body 的底色（见 TT 源码 src/scripts/window-backdrop.js、docs/API/Layout.md）。
 * 所以全屏面板打开时，中间是面板色，上下两条还是背景图，看着像多了两道边。
 *
 * 全屏面板打开时：藏起 #bg1，把 body 底色设成面板的颜色，再请 TT 重画那两条；面板都关了就恢复。
 * 面板盖满整屏，藏背景图看不出来。聊天、首页这些能看到背景图的页面不动。
 */
import { effect } from '@preact/signals';
import { openDrawers, openExt } from './drawers';
import { sheetOpen } from '../ui/views';
import { panelOpen } from '../ui/Panel';

const COVER = 'rbt-tt-cover';

/** 1×1 画布：看一个颜色是不是完全不透明（color-mix 算出来的颜色字符串格式不一，交给浏览器算） */
const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
function opaque(color: string): boolean {
  if (!probe) return false;
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = 'transparent';
  probe.fillStyle = color;
  probe.fillRect(0, 0, 1, 1);
  return probe.getImageData(0, 0, 1, 1).data[3] === 255;
}

/** 盖满整屏、不透明的那一层的底色：从屏幕最上沿那一点往外找。没有（看得到背景图）= null。 */
function coverColor(): string | null {
  for (let e = document.elementFromPoint(innerWidth / 2, 1); e && e !== document.body; e = e.parentElement) {
    const r = e.getBoundingClientRect();
    if (r.top > 0 || r.left > 0 || r.right < innerWidth - 1 || r.bottom < innerHeight - 1) continue;
    const bg = getComputedStyle(e).backgroundColor;
    if (opaque(bg)) return bg;
  }
  return null;
}

export function installTTBackdrop(): void {
  if (!(window as { __TAURI_RUNNING__?: boolean }).__TAURI_RUNNING__) return;
  // TT 原样提供酒馆的脚本（不打包），这里拿到的就是 TT 自己在用的同一个模块
  const path = '/scripts/window-backdrop.js';
  const tt = import(/* @vite-ignore */ path).catch(() => null) as Promise<{ applyWindowBackdrop?: () => void } | null>;
  const paint = (color: string | null): void => {
    const b = document.body;
    if (color === (b.classList.contains(COVER) ? b.style.getPropertyValue('--rbt-tt-cover') : null)) return;
    if (color) { b.style.setProperty('--rbt-tt-cover', color); b.classList.add(COVER); }
    else { b.classList.remove(COVER); b.style.removeProperty('--rbt-tt-cover'); }
    void tt.then((m) => m?.applyWindowBackdrop?.());
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  effect(() => {
    const open = openDrawers.value.length > 0 || openExt.value.length > 0 || sheetOpen.value || panelOpen.value;
    clearTimeout(timer);
    // 关面板：马上换回背景图（面板滑走时露出来的是背景图）
    if (!open) { paint(null); return; }
    // 开面板：等它展开完再看盖没盖满整屏
    timer = setTimeout(() => paint(coverColor()), 400);
  });
}
