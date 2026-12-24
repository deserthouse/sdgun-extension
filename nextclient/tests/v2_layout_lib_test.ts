// 批 V2（审查报告 §三十四 34.5 B2）：currentFloor 的真值表。驱动：tests/ux_v2_layout.py（esbuild 打包 → 便携 node 运行）。
// 只依赖 lib/railpos，不碰 wxt / browser。
import { currentFloor } from '../lib/railpos';

let fails = 0;
function eq(label: string, got: unknown, want: unknown) {
  const ok = got === want;
  if (!ok) fails++;
  console.log((ok ? '[PASS] ' : '[FAIL] ') + label + ' | ' + JSON.stringify(got) + (ok ? '' : ' != ' + JSON.stringify(want)));
}

eq('滚到最上面：第一楼', currentFloor([900, 1200, 1500], 0), 0);
eq('离哪一楼近就是哪一楼', currentFloor([900, 1200, 1500], 1260), 1);
eq('楼顶在视口上沿之上（已经滚过去一截）也按距离算', currentFloor([900, 1200, 1500], 1480), 2);
eq('正好在两楼中间：取前面那一楼', currentFloor([900, 1200], 1050), 0);
eq('滚到最下面：最后一楼', currentFloor([900, 1200, 1500], 5000), 2);
eq('只有一楼', currentFloor([700], 0), 0);
eq('没有楼', currentFloor([], 100), -1);
eq('楼顶不是数的跳过', currentFloor([NaN, 1200], 0), 1);
eq('楼顶全是坏数', currentFloor([NaN, Infinity], 0), -1);
eq('滚动位置不是数：没有当前楼层（不猜）', currentFloor([300, 900], NaN), -1);
process.exit(fails ? 1 : 0);
