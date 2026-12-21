/**
 * 存档（聊天记录文件）的新名字，按酒馆服务器的规则先清理一遍（它用 sanitize-filename：去掉 / ? < > \ : * | " 和控制字符，
 * 去掉末尾的点和空格，「.」「..」和 Windows 保留名不能用）。先在这里清理，置顶、上次打开的存档记的名字才和服务器上的文件一致。
 * 清理完是空的返回 ''。
 */
export function cleanChatName(name: string): string {
  const s = name
    .replace(/[/?<>\\:*|"]/g, '')
    .replace(/[\u0000-\u001f\u0080-\u009f]/g, '')
    .trim()
    .replace(/[. ]+$/, '');
  if (/^\.+$/.test(s) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i.test(s)) return '';
  return s;
}
