// 「上次这个列表出了几行、这个区块渲染出来多高」的本地记忆（R4-1，账本 U15）：骨架的条数和最小高度照它画，
// 骨架换成内容时高度才对得上。第一次打开没有记忆，用调用方给的默认值。只记数字，不含任何内容。
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

const KEY = 'sdg2.rows.v1';
const MAX_KEYS = 50;       // 频道、板块各占一个键，封顶防止无限增长
const MAX_ROWS = 50;

function readAll(store: string = KEY): Record<string, number> {
  try {
    const obj = JSON.parse(localStorage.getItem(store) || '{}');
    return obj && typeof obj === 'object' ? (obj as Record<string, number>) : {};
  } catch { return {}; }
}

function clamp(n: unknown): number | null {
  const v = Number(n);
  return Number.isInteger(v) && v >= 1 && v <= MAX_ROWS ? v : null;
}

/** 记下「这个列表上次出了 n 行」；空列表记成 1（下次是一条骨架接一张「暂无内容」，高度相近） */
export function rememberRowCount(key: string, n: number): void {
  if (!Number.isFinite(n) || n < 0) return;
  try {
    const all = readAll();
    delete all[key];
    all[key] = clamp(Math.max(1, Math.round(n))) ?? 1;
    const keys = Object.keys(all);
    if (keys.length > MAX_KEYS) for (const k of keys.slice(0, keys.length - MAX_KEYS)) delete all[k];
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch { /* 存储异常时下次仍用默认条数，无害 */ }
}

/** 骨架该画几行：有数据时记下这次的行数；没有数据（正在加载）时取上次的行数，没有记忆就用 fallback */
export function useSkeletonRows(key: string, count: number | null, fallback: number): number {
  useEffect(() => { if (count !== null) rememberRowCount(key, count); }, [key, count]);
  if (count !== null) return Math.max(1, count);
  return clamp(readAll()[key]) ?? fallback;
}

// ---- 高度记忆（R2-1，R4-1 收尾时留下的缺口）----
// 条数只对「每行一样高」的列表有效。真实的卡片有高有矮：资讯卡在 375 宽下有标题、两三行摘要和一行来源，
// 比一条骨架行高出一截，第一次打开、接口又慢的时候还是会跳（实测 0.08）。所以把区块上次渲染出来的高度也记下来。

const HKEY = 'sdg2.heights.v1';
const MAX_H = 20_000;

export function rememberedHeight(key: string): number | null {
  const v = Number(readAll(HKEY)[key]);
  return Number.isFinite(v) && v >= 1 && v <= MAX_H ? v : null;
}

function rememberHeight(key: string, h: number): void {
  try {
    const all = readAll(HKEY);
    delete all[key];
    all[key] = Math.round(h);
    const keys = Object.keys(all);
    if (keys.length > MAX_KEYS) for (const k of keys.slice(0, keys.length - MAX_KEYS)) delete all[k];
    localStorage.setItem(HKEY, JSON.stringify(all));
  } catch { /* 存储异常时下次仍不设最小高度，无害 */ }
}

/** 一次挂载里，布局副作用连着改高度最多这么多次。每提交一次都「量出来和记下的不一样、改一次、重画、再量又不一样」，
 *  连着这么多次，说明容器的高度在跟着记下的值变（反馈环）——再量下去就是死循环，到第 50 次 React 掐断并卸掉整页
 *  （2026-12-14 首页：骨架的最短显示时间里，「加载更多」画在骨架下面，量到的「骨架 + 按钮行」被记成骨架的高度）。
 *  到了这个数这一次挂载不再改；哪一次量到的和记下的一样了，重新开始数。正常的路径连着改一两次就稳住 */
const MAX_CORRECTIONS = 8;

/** 记住某个区块上次渲染出来的高度。把 ref 挂在包住「骨架或内容」的容器上；ready 为真的每次渲染都量一次
 *  （行数、窗口宽度变了都跟着更新）。加载中把 height 当容器的最小高度，骨架换成内容时高度就对得上。
 *  ready 只在「容器里画的就是内容」时为真：画着骨架的时候量，量到的是骨架自己的高度 */
export function useRememberedHeight<T extends HTMLElement>(key: string, ready: boolean): { ref: React.RefObject<T | null>; height: number | null } {
  const ref = useRef<T | null>(null);
  const [height, setHeight] = useState<number | null>(() => rememberedHeight(key));
  const cur = useRef({ key, height });
  const chain = useRef(0);
  if (cur.current.key !== key) {            // 换了区块：改读新键的记忆
    cur.current = { key, height: rememberedHeight(key) };
    chain.current = 0;
    setHeight(cur.current.height);
  }
  useLayoutEffect(() => {
    if (!ready) return;
    const el = ref.current;
    if (!el) return;
    const h = Math.round(el.getBoundingClientRect().height);
    if (h <= 0) return;
    if (h === cur.current.height) {
      chain.current = 0;
      return;
    }
    if (chain.current >= MAX_CORRECTIONS) {
      // 只报一次：报过之后 chain 只增不减，直到量稳
      if (chain.current === MAX_CORRECTIONS) console.warn(`[sdg2] 高度记忆停了：区块 ${key} 连着改了 ${MAX_CORRECTIONS} 次高度还没稳（容器的高度在跟着记下的值变）`);
      chain.current += 1;
      return;
    }
    chain.current += 1;
    cur.current.height = h;
    rememberHeight(key, h);
    setHeight(h);
  });
  return { ref, height };
}
