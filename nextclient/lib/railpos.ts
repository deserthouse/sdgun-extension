// 批 V2（审查报告 §三十四 34.5 B2）：宽屏右栏「楼层速览」里，当前楼层是哪一楼。纯函数，ux_v2_layout 拿真值表钉。
/**
 * 各楼的顶部（文档坐标）里离视口上沿最近的那一楼的序号；没有可用的数回 -1。距离相同取前面那一楼。
 * 楼顶在视口上沿之上（已经滚过去一截）与在之下一样按距离算：读到哪一楼，它离上沿最近。
 */
export function currentFloor(tops: number[], scrollTop: number): number {
  let best = -1;
  let bestGap = Infinity;
  for (let i = 0; i < tops.length; i++) {
    if (!Number.isFinite(tops[i])) continue;
    const gap = Math.abs(tops[i] - scrollTop);
    if (gap < bestGap) {
      bestGap = gap;
      best = i;
    }
  }
  return best;
}
