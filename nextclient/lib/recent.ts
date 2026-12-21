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

// 板块编号 → 板块名，上一次见到的（批 4，alpha.25）。首页信息流的每一行标出它来自哪个板块：v2 的七路条目只带板块编号，
// 名字要查板块树。板块树比信息流晚到时标签要等树到了才出现——窄屏上标签排在说明行开头，它一出现那一行多折一行，下面的行
// 被推走（375 宽、板块树晚 0.4 秒：实测偏移 0.0226）。见过的名字记在本地：树还没到就先用它标，树到了名字相同，不重新折行。
// 只有装过之后头一次打开、板块树又比信息流晚到，才会有那么一回。只有公开的板块编号和名字；树到了以树为准（改过名的话
// 标签跟着换）。「清除本机缓存」会把它一起清掉（它是缓存）。条数封顶，防止无限增长
const NAME_KEY = 'sdg2.boardNames.v1';
const NAME_MAX = 300;
const NAME_LEN_MAX = 60;

export function knownBoardNames(): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    const obj = JSON.parse(localStorage.getItem(NAME_KEY) || '{}');
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
    for (const [fid, name] of Object.entries(obj as Record<string, unknown>)) {
      if (/^\d+$/.test(fid) && typeof name === 'string' && name && name.length <= NAME_LEN_MAX) out[fid] = name;
      if (Object.keys(out).length >= NAME_MAX) break;
    }
  } catch { /* 读不出来就当没有，等板块树 */ }
  return out;
}

export function rememberBoardNames(names: Record<string, string>): void {
  try {
    const next = knownBoardNames();
    for (const [fid, name] of Object.entries(names)) {
      if (/^\d+$/.test(fid) && name && name.length <= NAME_LEN_MAX) next[fid] = name;
    }
    const keys = Object.keys(next);
    if (keys.length > NAME_MAX) for (const k of keys.slice(0, keys.length - NAME_MAX)) delete next[k];
    localStorage.setItem(NAME_KEY, JSON.stringify(next));
  } catch { /* 存储异常时下次仍要等板块树，无害 */ }
}
