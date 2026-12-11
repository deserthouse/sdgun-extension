// 实验室构建（E70-08）：把 entrypoints_lab/* 复制进 entrypoints/ 后执行
// SDG_LAB_PERMS=1 wxt build；产品构建（wxt build）不含实验页。
// R3-12（alpha.24）：构建完（成败都算）把复制进去的实验页删掉——原先留着，同一次工作树上之后出的
// 任何产品包（含发版脚本缺省的那次构建）都会把实验页打进去。
// 用法：node tools/build-lab.mjs（在 nextclient/ 内或由驱动以绝对路径调）
import { cpSync, existsSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const lab = join(root, 'entrypoints_lab');
if (!existsSync(lab)) { console.error('no entrypoints_lab'); process.exit(1); }
const copied = [];
let status = 1;
try {
  for (const d of ['authlab', 'rsalab']) {
    cpSync(join(lab, d), join(root, 'entrypoints', d), { recursive: true });
    copied.push(join(root, 'entrypoints', d));
  }
  const env = { ...process.env, SDG_LAB_PERMS: '1' };
  const r = spawnSync(process.execPath, [join(root, 'node_modules/wxt/bin/wxt.mjs'), 'build'],
    { cwd: root, env, stdio: 'inherit' });
  status = r.status ?? 1;
} finally {
  for (const d of copied) rmSync(d, { recursive: true, force: true });
}
process.exit(status);
