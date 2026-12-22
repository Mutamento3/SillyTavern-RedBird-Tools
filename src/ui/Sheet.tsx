/**
 * 一块浮在最上面的面板：电脑上在窗口中间，手机上从底部弹出。点外面、按 Esc 或点 ✕ 关掉。
 * 世界书面板的「全局设置」和「关联的角色卡和备注」用它。
 */
import type { ComponentChildren } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect } from 'preact/hooks';
import { t } from '../i18n/i18n';

export function Sheet({ title, sub, onClose, wide, children }: { title: string; sub?: string; onClose: () => void; wide?: boolean; children: ComponentChildren }) {
  useEffect(() => {
    // Esc 只关这一块，不要连带关掉下面的酒馆面板
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // 面板里开着的下拉菜单、正在输入的数值框先处理这一下 Esc（关菜单、取消输入），面板不关
      const el = e.target as HTMLElement | null;
      if (el?.closest?.('.rbt-sheet2') && el.matches('input:not([type=checkbox]):not([type=radio]), textarea, select')) return;
      if (document.querySelector('.rbt-sheet2 .rbt-menu, .rbt-menu-portal .rbt-menu')) return;
      e.stopPropagation(); onClose();
    };
    document.addEventListener('keydown', esc, true);
    return () => document.removeEventListener('keydown', esc, true);
  }, []);
  return createPortal(
    <div class="rbt-scope rbt-sheet2-wrap">
      <div class="rbt-sheet2-scrim" onClick={onClose} />
      <div class={`rbt-sheet2 ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div class="rbt-sheet2-grab" aria-hidden="true" />
        <div class="rbt-sheet2-head">
          <div class="rbt-sheet2-t"><b>{title}</b>{sub && <small>{sub}</small>}</div>
          <button type="button" class="rbt-iconbtn rbt-sheet2-x" aria-label={t('关闭')} onClick={onClose}><i class="fa-solid fa-xmark" /></button>
        </div>
        <div class="rbt-sheet2-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
