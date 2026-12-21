// G2 本地帖历史（Android ThreadHistoryStore 同构移植）：纯客户端记录，
// 打开帖子自动记录（tid 去重置顶，上限 100，FIFO 淘汰）；不构成任何请求。
// 批 4R-c（审查报告 §二十八，R7-20）：按身份隔离——每个账号一份、游客一份，换号之后看不到别的号的。
// 升级之前那一份不分身份的（键 sdg2.history）归升级后第一次用到它的那个身份（游客，或当时登录的账号），归过之后旧键就删掉。
export interface HistoryEntry {
  tid: string;
  title: string;
  ts: number;
}

/** 这一份历史是谁的：登录了 = 账号编号；没登录 = null（游客） */
export type HistoryOwner = string | number | null;

const KEY = 'sdg2.history';
const GUEST = 'guest';
const CAP = 100;

function keyFor(owner: HistoryOwner): string {
  return `${KEY}.${owner === null || owner === '' ? GUEST : `u.${owner}`}`;
}

function read(key: string): HistoryEntry[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) || '[]');
    if (!Array.isArray(v)) return [];
    return v.filter((e) => e && typeof e.tid === 'string');
  } catch {
    return [];
  }
}

/**
 * 不分身份的旧键（升级之前的）归 [owner]：自己名下已经有一份的并进去（自己的在前、按 tid 去重），然后删掉旧键。
 * 旧键不在就什么都不做——所以每个身份只会有第一次碰到它的时候拿得到。
 */
function claimLegacy(owner: HistoryOwner): void {
  let legacy: HistoryEntry[];
  try {
    if (localStorage.getItem(KEY) === null) return;
    legacy = read(KEY);
    localStorage.removeItem(KEY);
  } catch {
    return;
  }
  const key = keyFor(owner);
  const own = read(key);
  const seen = new Set(own.map((e) => e.tid));
  const merged = own.concat(legacy.filter((e) => !seen.has(e.tid))).slice(0, CAP);
  try {
    localStorage.setItem(key, JSON.stringify(merged));
  } catch { /* 存不下：这一份当没有，历史是增强功能 */ }
}

export function recordHistory(owner: HistoryOwner, tid: string, title: string): void {
  if (!tid || !title) return;
  try {
    claimLegacy(owner);
    const key = keyFor(owner);
    const arr = read(key).filter((e) => e.tid !== tid);
    arr.unshift({ tid, title: title.slice(0, 120), ts: Date.now() });
    localStorage.setItem(key, JSON.stringify(arr.slice(0, CAP)));
  } catch { /* 存储满/禁用：历史是增强功能，静默降级 */ }
}

export function loadHistory(owner: HistoryOwner): HistoryEntry[] {
  try {
    claimLegacy(owner);
  } catch { /* 同上 */ }
  return read(keyFor(owner));
}

export function clearHistory(owner: HistoryOwner): void {
  try {
    localStorage.removeItem(keyFor(owner));
  } catch { /* 同上 */ }
}
