// 「编号 → 昵称（明文）」的本地记忆（账本 U03）。
// 站点事实（2026-11-24 实测）：资料接口 userHome 返回的 name 是一段 172 字符的密文，不是昵称；
// 而列表行、楼层、粉丝关注行里的 user_name 是明文。凡是拿到「编号 + 昵称」的地方顺手记一笔，
// 资料页就能显示见过的明文，而不是密文。
import { useSyncExternalStore } from 'react';

const KEY = 'sdg2.names.v1';
const MAX = 500;            // 只记最近见过的这么多位，防止无限增长
const MAX_NAME = 40;        // 真实昵称远短于此；密文是定长的 172 字符——按长度就能分开
const FALLBACK_NAME = '该用户';

let cache = new Map<string, string>();
const listeners = new Set<() => void>();

function load(): void {
  try {
    const raw = sessionStorage.getItem(KEY);
    const obj = raw ? JSON.parse(raw) : null;
    if (obj && typeof obj === 'object') {
      for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
        const n = usableName(v);
        if (n) cache.set(k, n);
      }
    }
  } catch { /* 读不到就当没有 */ }
}
function save(): void {
  try {
    while (cache.size > MAX) cache.delete(cache.keys().next().value as string);
    sessionStorage.setItem(KEY, JSON.stringify(Object.fromEntries(cache)));
  } catch { /* 存储异常时只在内存里记着 */ }
}
function emit(): void {
  for (const l of listeners) l();
}
load();

/** 这串字能不能当昵称显示：空的、或长得像密文的都不行 */
export function usableName(name: unknown): string {
  const s = typeof name === 'string' ? name.trim() : '';
  return s.length >= 1 && s.length <= MAX_NAME ? s : '';
}

/** 记下「这个编号的昵称是……」；昵称不可用时什么都不做 */
export function rememberName(uid: unknown, name: unknown): void {
  const id = String(uid ?? '');
  const n = usableName(name);
  if (!id || !n || cache.get(id) === n) return;
  cache.set(id, n);
  save();
  emit();
}

/** 列表行 / 楼层 / 粉丝关注行的通用入口：行里带编号和昵称就记 */
export function rememberRows(rows: unknown): void {
  if (!Array.isArray(rows)) return;
  for (const r of rows as unknown[]) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    rememberName(o.user_id ?? o.userId ?? o.uid, o.user_name ?? o.name ?? o.username);
  }
}

export function knownName(uid: unknown): string {
  return cache.get(String(uid ?? '')) ?? '';
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/** 订阅式的取用：别的组件后来记下了昵称，这里会自动重新渲染 */
export function useKnownName(uid: unknown): string {
  const id = String(uid ?? '');
  return useSyncExternalStore(subscribe, () => cache.get(id) ?? '', () => '');
}

/**
 * 资料页显示名。来源按优先级：见过的明文 > 本人登录名 > 接口返回的名字（仅当它短得像昵称）> 兜底文字。
 * 「TA 的帖子」第一行的作者名属于「见过的明文」——帖子列表到达时会被记下。
 */
export function resolveDisplayName(uid: unknown, selfName: unknown, apiName: unknown): string {
  return knownName(uid) || usableName(selfName) || usableName(apiName) || FALLBACK_NAME;
}

export { FALLBACK_NAME };
