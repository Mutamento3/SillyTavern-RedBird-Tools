/**
 * 聊天往上翻了以后，输入区上方正中出现一个「↓」，点了回到最新消息。
 * 按钮放在输入区（#form_sheld）里、消息外面：位置跟着输入区的高度走，不碰消息本身。
 * 只在三栏界面里显示（shell.css）。
 */
import { t } from '../i18n/i18n';

/** 离最底下超过这么多才显示（和 usage.ts 判断「本来就看着最底下」用同一个数） */
const FAR = 160;

export function installToLatest(): void {
  const chat = document.getElementById('chat');
  const form = document.getElementById('form_sheld');
  if (!chat || !form) { setTimeout(installToLatest, 1000); return; }
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'rbt-to-latest fa-solid fa-arrow-down';
  b.title = t('回到最新消息');
  b.setAttribute('aria-label', b.title);
  b.hidden = true;
  // 直接跳，不放滚动动画：隔着很多楼时不用等
  b.addEventListener('click', () => { chat.scrollTop = chat.scrollHeight; });
  form.append(b);
  let queued = false;
  const check = () => { queued = false; b.hidden = chat.scrollHeight - chat.scrollTop - chat.clientHeight <= FAR; };
  const soon = () => { if (!queued) { queued = true; requestAnimationFrame(check); } };
  chat.addEventListener('scroll', soon, { passive: true });
  // 换聊天、加载更早的消息、来了新消息：没滚动，离最底下的距离也变了
  new MutationObserver(soon).observe(chat, { childList: true });
}
