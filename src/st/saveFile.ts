/**
 * 把文件交给玩家保存。
 *
 * iPhone、iPad 上（从主屏幕打开的酒馆、TT 这类 App）用下载链接会把整页换成文件预览，
 * 那一页没有返回键，退不回酒馆。所以那里弹系统的分享菜单（存储到文件、存储图像），用完自动回来；
 * 其他地方照常下载。
 */
import { t } from '../i18n/i18n';
import { toast } from './st';

const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

function download(f: File): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(f);
  a.download = f.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

type Shared = 'saved' | 'closed' | 'blocked' | 'failed';

async function share(files: File[]): Promise<Shared> {
  try {
    await navigator.share({ files });
    return 'saved';
  } catch (e) {
    const why = (e as Error).name;
    // 玩家自己关掉了分享菜单 / 准备文件（比如从酒馆取卡）花的时间长了，系统不让直接弹菜单
    return why === 'AbortError' ? 'closed' : why === 'NotAllowedError' ? 'blocked' : 'failed';
  }
}

/** 存这些文件。玩家关掉了分享菜单（或没点通知）时返回 false，调用方就不用再存后面的了。 */
export async function saveFiles(files: File[]): Promise<boolean> {
  if (!files.length) return true;
  if (IOS && navigator.canShare?.({ files })) {
    let r = await share(files);
    // 系统不让直接弹：等玩家点一下通知再弹，点了以后才算这一批存完
    if (r === 'blocked') {
      r = await new Promise<Shared>((done) => {
        let tapped = false;
        toast('info', t('文件准备好了。点这里保存。'), undefined, {
          onclick: () => { tapped = true; void share(files).then(done); },
          onHidden: () => { if (!tapped) done('closed'); },
          timeOut: 15000,
        });
      });
    }
    if (r !== 'failed') return r === 'saved';
  }
  for (const f of files) download(f);
  return true;
}
