// 首页「最新」与「热议热榜」（R2-1，账本 U07、U08）。
//
// 两组内容出自同一组请求：七个主力讨论板块各取一页「最新回复」排序的帖子（forumView order=lastpost）。
//   最新 = 各页合并去重后按最后回复时间倒序（新帖和刚有人回复的帖都在里面）；
//   热榜 = 其中最近 30 天发表的，按「回复 × 10 + 阅读」取前 10，同一板块最多 3 条，同一作者的连载只留最热的一篇。
//     为什么按「发表时间」而不是「最后回复时间」筛（2026-11-29 实网复验改的）：热门的教程长帖常年有人回，
//     按「30 天内有回复」筛，十条全是 2018 ~ 2025 年发的老长帖，而且全出自同一个板块——用户当初反感的正是这样的热榜；
//     回复和阅读都是累计量，老帖永远赢。最近一个月发表的新帖里谁最热，才是「此刻大家在讨论什么」。
//     一个月内发表的不足 5 条时放宽到一年并标注。
// 为什么不再各发各的请求：首屏请求预算是 10 个（资讯、板块树、工具各 1 个），只剩 7 个给首页流。
// 此前热榜取的是板块树里前 5 个板块的「热度排序」——正好是公告组的三个板块加两个讨论区，所以全是引导帖。
import { parseCountNum, textOf } from './format';

/** 主力讨论板块：板块树「玩具讨论」组里的七个。公告组（站务公告、版主轮值打卡、往期福利）与
 *  「（仅回帖）引导入门」不在其中。某个板块取不到（无权限、已下线）不影响其余。 */
export const HOME_BOARDS = ['153', '175', '176', '198', '194', '190', '195'] as const;
/** 这组请求的缓存时间（计划：缓存 1 分钟） */
export const HOME_FEED_STALE_MS = 60_000;
/** 每个板块取一页多少条 */
export const HOME_FEED_PAGE = 20;

export interface FeedRow {
  tid: string;
  [k: string]: unknown;
}
export interface HotRow {
  row: FeedRow;
  /** 同一连载里被并成这一条的篇数（含自己）；1 表示不是连载 */
  series: number;
}

const DAY = 86_400_000;

/** unix 秒（字符串或数字，10 位）→ 毫秒；不是时间戳的当 0 */
export function epochMs(v: unknown): number {
  const s = textOf(v).trim();
  return /^\d{10}$/.test(s) ? Number(s) * 1000 : 0;
}

/** 这篇帖「有动静」的时刻：最后回复时间；没有就退到发帖时间（没人回过的新帖同样该出现在最新里）。
 *  两个都没有当 0：排在最新的末尾，也不进热榜（没法证明它是最近 30 天的） */
export function activityMs(r: FeedRow): number {
  return Math.max(epochMs(r.last_reply_time), epochMs(r.create_time));
}

/** 合并各板块的一页：按帖子编号去重（一篇帖只会出现在自己所在的板块，这里只是保险），按最后回复时间倒序 */
export function mergeLatest(pages: readonly unknown[][]): FeedRow[] {
  const seen = new Set<string>();
  const out: FeedRow[] = [];
  for (const rows of pages) {
    if (!Array.isArray(rows)) continue;
    for (const r of rows) {
      if (!r || typeof r !== 'object') continue;
      const tid = textOf((r as FeedRow).tid);
      if (!tid || seen.has(tid)) continue;
      seen.add(tid);
      out.push({ ...(r as FeedRow), tid });
    }
  }
  return out.sort((a, b) => activityMs(b) - activityMs(a));
}

/** 连载的归并键：同一作者，标题去掉开头的括号前缀（【评测】、[水弹]…）和标点后的前 6 个字 */
export function seriesKey(r: FeedRow): string {
  const uid = textOf(r.user_id ?? r.userId).trim();
  if (!uid) return `tid:${textOf(r.tid)}`;      // 没有作者编号就不归并：真实站点每一行都有它，缺了说明行不对，不能当成「同一个人」
  const title = textOf(r.subject ?? r.title)
    .replace(/^[【\[（(][^】\]）)]{0,12}[】\]）)]/, '')
    .replace(/[\s\p{P}]+/gu, '');
  return `${uid}|${title.slice(0, 6)}`;
}

const heat = (r: FeedRow) => parseCountNum(r.reply_count) * 10 + parseCountNum(r.click);

/** 热榜里同一板块最多几条：不设上限的话，一个热门板块能把十格占满（2026-11-29 实网：十条全出自同一个板块） */
export const HOT_PER_BOARD = 3;
export const HOT_SIZE = 10;

function take(rows: readonly FeedRow[], createdSinceMs: number, now: number): HotRow[] {
  const groups = new Map<string, FeedRow[]>();
  for (const r of rows) {
    const c = epochMs(r.create_time);
    // 只收这段时间里发表的；没有发表时间的证明不了是近期的，也不收
    if (c < createdSinceMs || c > now + DAY) continue;
    const k = seriesKey(r);
    const g = groups.get(k);
    if (g) g.push(r); else groups.set(k, [r]);
  }
  // 同一连载只留最热的一篇，记下并掉了几篇
  const picked = [...groups.values()]
    .map((g): HotRow => ({ row: g.reduce((a, b) => (heat(b) > heat(a) ? b : a)), series: g.length }))
    .sort((a, b) => heat(b.row) - heat(a.row));
  const out: HotRow[] = [];
  const perBoard = new Map<string, number>();
  for (const h of picked) {
    const fid = textOf(h.row.fid);
    const n = perBoard.get(fid) ?? 0;
    if (n >= HOT_PER_BOARD) continue;          // 这个板块的名额用完了，让给别的板块
    perBoard.set(fid, n + 1);
    out.push(h);
    if (out.length >= HOT_SIZE) break;
  }
  return out;
}

/** 热榜：最近 30 天发表的帖子里取前 10（同一板块最多 HOT_PER_BOARD 条）；
 *  不足 5 条时放宽到最近一年发表的（relaxed 为真，界面据此标注） */
export function pickHot(rows: readonly FeedRow[], now = Date.now()): { rows: HotRow[]; relaxed: boolean } {
  const month = take(rows, now - 30 * DAY, now);
  if (month.length >= 5) return { rows: month, relaxed: false };
  const year = take(rows, now - 365 * DAY, now);
  return { rows: year, relaxed: year.length > month.length };
}
