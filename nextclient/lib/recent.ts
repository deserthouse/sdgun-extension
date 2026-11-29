// 「最近访问过的板块」（R2-1，账本 U07）：首页「板块速览」显示最近去过的几个板块，而不是固定的头两组。
// 只记板块编号这一个数字串，最多 16 个，最近去过的在前。页面上显示最近的 8 个（lib/pages 里筛掉板块树里已经没有的再截取）——
// 记的比显示的多，几个下线了的板块才不至于把真实去过的挤出名额外（套件 H7 抓到）。
const KEY = 'sdg2.recentBoards.v1';
const MAX = 16;

export function recentBoards(): string[] {
  try {
    const arr = JSON.parse(localStorage.getItem(KEY) || '[]');
    if (!Array.isArray(arr)) return [];
    const out: string[] = [];        // 只认数字串；重复的只留第一个（记录被别处改坏时也不至于在页面上出现两个一样的入口）
    for (const x of arr) {
      if (typeof x === 'string' && /^\d+$/.test(x) && !out.includes(x)) out.push(x);
      if (out.length >= MAX) break;
    }
    return out;
  } catch { return []; }
}

export function rememberBoard(fid: string): void {
  if (!/^\d+$/.test(fid)) return;
  try {
    const next = [fid, ...recentBoards().filter((x) => x !== fid)].slice(0, MAX);
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch { /* 存储异常时下次仍按默认显示，无害 */ }
}
