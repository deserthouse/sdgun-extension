// 「加载更多」列表的追加逻辑（R3-2，账本 U38）。
// 此前 7 个列表各写一遍「只和旧页比对」的去重：「已见」集合在循环里从不更新，同一页载荷里
// 重复出现的行会整段进列表。统一成按稳定编号保序去重、每收一条立即登记。
import { useState } from 'react';
import type { NineState } from './broker';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** 把新到达的一页接到已有行后面：之前有过的、以及这一页里前面已经出现过的，都不再进 */
export function appendUnique<T>(prev: readonly T[], fresh: readonly T[], idOf: (r: T) => string): T[] {
  const seen = new Set(prev.map(idOf));
  const out = [...prev];
  for (const r of fresh) {
    const k = idOf(r);
    // 没有编号的行无从判断是不是重复，一律保留——宁可多留一条，也不悄悄丢数据
    if (k !== '') {
      if (seen.has(k)) continue;
      seen.add(k);
    }
    out.push(r);
  }
  return out;
}

export interface PagedQuery {
  data: unknown;
  state: NineState;
  isFetching: boolean;
  refetch: () => unknown;
}

/** 每页条数：到达的一页不满这么多，就认为没有下一页了 */
export const PAGE_SIZE = 20;

/**
 * 「加载更多」列表的通用状态：累积行、是否还能翻、追加是否失败。
 * 页码由调用方持有（查询参数要用它），这里只负责把每一页接上去。
 */
export function useAccumulatedRows(q: PagedQuery, idOf: (r: any) => string, resetKey: string, page: number) {
  // 行在渲染时同步算出来，不经过副作用（2026-11-29）。原先行存在状态里、由副作用在数据到达之后才写进去：
  // 于是数据到达的那一帧骨架已经消失、行还没来，列表高度瞬间是 0——下面的内容先跳上去、下一帧再跳回来
  // （首页接口慢的时候实测多出 0.06 的布局偏移；切换频道时还会有一帧旧条目和骨架同时出现）。
  // 「按本次渲染的结果调整本组件的状态」是 React 认可的写法：React 立刻用新状态重画一次，然后才提交到页面。
  const [rows, setRows] = useState<any[]>([]);
  const [seen, setSeen] = useState<{ key: string; page: number; data: unknown }>({ key: resetKey, page: 0, data: undefined });
  const settled = q.state === 'Data' || q.state === 'Stale' || q.state === 'Empty';
  if (seen.key !== resetKey) {
    setSeen({ key: resetKey, page: 0, data: undefined });
    setRows([]);
  } else if (settled && (seen.page !== page || seen.data !== q.data)) {
    // 空结果也接：第 1 页回空就是把列表清空（内容可能被删了），不能留着上一批行
    const arrived = ((q.data as any)?.list ?? []) as any[];
    setSeen({ key: resetKey, page, data: q.data });
    setRows(page === 1 ? appendUnique([], arrived, idOf) : appendUnique(rows, arrived, idOf));
  }
  const ok = q.state === 'Data' || q.state === 'Stale';
  const fresh = ((q.data as any)?.list ?? []) as any[];
  return {
    rows,
    canMore: ok && fresh.length >= PAGE_SIZE,
    /** 第 2 页及以后没加载出来——已到的行留在原位，底部给一个就地重试 */
    appendFailed: page > 1 && q.state === 'RetryableError',
  };
}
