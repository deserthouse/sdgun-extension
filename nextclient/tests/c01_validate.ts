// C01 契约验证（N-5）：登记表与 schema 编译 + 全部夹具过 schema + C01a 事实抽检。
// 由 tests/g0_c01_contracts.py 经 esbuild 打包后以便携 node 运行；退出码 0=全过。
// 批 B「发帖页契约」（2026-12-05）更正：这里原来断言「登记恰好 7 个端点、全部只读（写面封存）」，
// 那是 G0 实验期的口径；登记表早已是全量的（读面、读取可能标已读、写面都在册），这条断言一直没人跑、也没人改。
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ENDPOINTS } from '../../contracts/api/endpoints';
import { ForumViewResp, CommentListResp, ThreadViewResp, CircleTreeResp, InfoListResp, QiNiuTokenResp,
  QiNiuPicSaveResp, ThreadAddColumnInfoResp } from '../../contracts/api/schemas';

const root = process.cwd().endsWith('nextclient') ? process.cwd() : join(process.cwd(), 'nextclient');
const fixturesDir = join(root, '..', 'contracts', 'fixtures');
const out = { checks: [], fails: 0 };

function check(name: string, ok: boolean, detail: unknown = '') {
  const line = { name, ok, detail: String(detail).slice(0, 200) };
  out.checks.push(line);
  if (!ok) out.fails += 1;
  console.log((ok ? '[PASS] ' : '[FAIL] ') + name, '|', String(detail).slice(0, 140));
}

// 1) 登记表完整性。数字写死：登记表增删时这里必须跟着改——让每一次增删都是有意识的
type Entry = { host: string; path: string; method: string; paramLocation: string; sideEffect: string; auth: string; pagination: string; notes: string };
const E = ENDPOINTS as unknown as Record<string, Entry>;
const ids = Object.keys(E);
const byEffect = (k: string) => ids.filter((id) => E[id].sideEffect === k);
check('登记 59 端点：读 29 / 读取可能标已读 6 / 写 24（2026-12-14 批 4 加 infoListByCatIdV3；批 5 加聚焦页模块的读面；2027-01-02 批 6 ① 加 circleAttention / circleCancelAttention；批 6 ③ 加 notifySettingGet / notifySettingUpdate；批 6 ④ 加 blacks / blackAdd / blackDelete；批 6 ② 浏览器补充加 changePswdPhoneCode）',
  ids.length === 59 && byEffect('read-only').length === 29 && byEffect('read-may-mutate').length === 6
  && byEffect('write').length === 24,
  `${ids.length} / ${byEffect('read-only').length} / ${byEffect('read-may-mutate').length} / ${byEffect('write').length}`);
// 批 6 ② 浏览器补充（审查报告 §四十二 42.5）：改密两步——jadx ChangePasswordActivity 的两个 POST 表单（发验证码 country_code / phone；改密 phone / password / code）
check('changePswdPhoneCode / changePassword：mag1 的 POST、表单、写面、必须登录、不分页；说明里不再写 oldpassword',
  ['changePswdPhoneCode', 'changePassword'].every((id) => E[id].method === 'POST' && E[id].paramLocation === 'form'
    && E[id].host === 'mag1.sdgun.net' && E[id].sideEffect === 'write' && E[id].auth === 'token-required' && E[id].pagination === 'none')
  && E.changePswdPhoneCode.path === '/mag/user/v1/User/changePswdPhoneCode'
  && E.changePassword.path === '/mag/user/v5/user/changePassword'
  && !/参数名（oldpassword\/newpassword）/.test(E.changePassword.notes) && /phone \/ password/.test(E.changePassword.notes)
  && /country_code \/ phone/.test(E.changePswdPhoneCode.notes),
  `${E.changePswdPhoneCode.path} / ${E.changePassword.path}`);
// 批 6 ③（审查报告 §四十）：消息提醒——读是 GET read-only，改也是 GET（官方如此）但归写面、必须登录
check('notifySettingGet / notifySettingUpdate：mag1 的 v2 userNotify 路径；读是只读、改是写面；都是 GET、必须登录、不分页',
  E.notifySettingGet.method === 'GET' && E.notifySettingGet.sideEffect === 'read-only' && E.notifySettingGet.auth === 'token-required'
  && E.notifySettingUpdate.method === 'GET' && E.notifySettingUpdate.sideEffect === 'write' && E.notifySettingUpdate.auth === 'token-required'
  && E.notifySettingGet.pagination === 'none' && E.notifySettingUpdate.pagination === 'none'
  && E.notifySettingGet.host === 'mag1.sdgun.net' && E.notifySettingGet.path === '/mag/user/v2/userNotify/notifySettingGet'
  && E.notifySettingUpdate.path === '/mag/user/v2/userNotify/notifySettingUpdate',
  `${E.notifySettingGet.path} / ${E.notifySettingUpdate.path}`);
// 批 6 ①（审查报告 §三十九）：加入 / 退出板块——官方 JoinCircleDataView 的两个 POST，表单 circle_id；退出那条的路径官方就是拼成 Cancle
check('circleAttention / circleCancelAttention：mag1 的 POST、表单、写面、必须登录、不分页',
  ['circleAttention', 'circleCancelAttention'].every((id) => E[id].method === 'POST' && E[id].paramLocation === 'form'
    && E[id].host === 'mag1.sdgun.net' && E[id].sideEffect === 'write' && E[id].auth === 'token-required' && E[id].pagination === 'none')
  && E.circleAttention.path === '/mag/circle/v1/show/circleAttention'
  && E.circleCancelAttention.path === '/mag/circle/v1/show/circleCancleAttention',
  `${E.circleAttention.path} / ${E.circleCancelAttention.path}`);
// 批 6 ④（审查报告 §四十一）：拉黑 / 解除拉黑——官方 UserHomeActivity / BlackListActivity 的两个 POST，表单 black_id；名单是 GET、分页
check('blacks / blackAdd / blackDelete：mag1 的 User/ 路径；名单是只读分页、两个写面是 POST 表单；都必须登录',
  E.blacks.method === 'GET' && E.blacks.sideEffect === 'read-only' && E.blacks.pagination === 'page' && E.blacks.auth === 'token-required'
  && E.blacks.host === 'mag1.sdgun.net' && E.blacks.path === '/mag/user/v1/User/blacks'
  && ['blackAdd', 'blackDelete'].every((id) => E[id].method === 'POST' && E[id].paramLocation === 'form'
    && E[id].host === 'mag1.sdgun.net' && E[id].sideEffect === 'write' && E[id].auth === 'token-required' && E[id].pagination === 'none')
  && E.blackAdd.path === '/mag/user/v1/User/blackAdd' && E.blackDelete.path === '/mag/user/v1/User/blackDelete',
  `${E.blacks.path} / ${E.blackAdd.path} / ${E.blackDelete.path}`);
// 批 4：今日热议、本周最热走的 v3 路径与 v2 的那一条同一主机、都只读、游客可读；条目 schema 共用
check('infoListByCatIdV3：mag1 的 v3 路径、只读、游客可读、分页，与 v2 那一条同一份响应 schema',
  E.infoListByCatIdV3.host === 'mag1.sdgun.net' && E.infoListByCatIdV3.path === '/mag/info/v3/info/infoListByCatId'
  && E.infoListByCatIdV3.sideEffect === 'read-only' && E.infoListByCatIdV3.auth === 'guest-ok'
  && E.infoListByCatIdV3.pagination === 'page' && ENDPOINTS.infoListByCatIdV3.response === ENDPOINTS.infoListByCatId.response,
  `${E.infoListByCatIdV3.host}${E.infoListByCatIdV3.path}`);
for (const id of ids) {
  const e = E[id];
  check(`${id}: host/path 已验证组合`,
    (e.host === 'app.sdgun.com.cn' || e.host === 'mag1.sdgun.net') && (e.path.startsWith('/mag/') || e.path.startsWith('/core/')),
    `${e.host}${e.path}`);
  check(`${id}: 方法与副作用分级在册（GET/POST；read-only / read-may-mutate / write）`,
    (e.method === 'GET' || e.method === 'POST') && ['read-only', 'read-may-mutate', 'write'].includes(e.sideEffect),
    `${e.method} ${e.sideEffect}`);
  // 写面必须登录、不分页；每一条都要有登记说明（参数形态与依据）
  if (e.sideEffect === 'write') {
    check(`${id}: 写面必须登录、不分页、有说明`, e.auth === 'token-required' && e.pagination === 'none' && e.notes.length > 10,
      `${e.auth} / ${e.pagination}`);
  }
}

// 1b) 发帖写链的登记（批 B，2026-12-05 的实测更正）
check('threadAddColumnInfo：登记表写明响应里没有 circle_id，circle_id 取自板块树节点',
  E.threadAddColumnInfo.notes.includes('没有 circle_id') && E.circleTree.notes.includes('circle_id'),
  E.threadAddColumnInfo.notes.slice(0, 60));
check('getQiNiuToken 归「读取可能标已读」而不是只读：只读闸要拦在上传链的第一步',
  E.getQiNiuToken.sideEffect === 'read-may-mutate', E.getQiNiuToken.sideEffect);
check('uploadQiNiuPicNew / uploadQiNiuVideoNew / uploadPicNew 是写面',
  ['uploadQiNiuPicNew', 'uploadQiNiuVideoNew', 'uploadPicNew'].every((id) => E[id].sideEffect === 'write'), '');
check('replyAdd / threadAdd 是写面且不分页',
  ['replyAdd', 'threadAdd'].every((id) => E[id].sideEffect === 'write' && E[id].pagination === 'none'), '');

// 2) 夹具过 schema（含恶意夹具反例：commentList 缺 floor 必须失败）
const fxDir = readdirSync(fixturesDir).filter((f) => f.endsWith('.json'));
check('夹具 5 份在场', fxDir.length === 5, fxDir.join(','));
const schemaOf: Record<string, import('zod').ZodTypeAny> = {
  'forumView.json': ForumViewResp,
  'commentList.json': CommentListResp,
  'threadView.json': ThreadViewResp,
  'circleTree.json': CircleTreeResp,
  'infoListByCatId.json': InfoListResp,
};
for (const f of fxDir) {
  const raw = JSON.parse(readFileSync(join(fixturesDir, f), 'utf-8'));
  const r = schemaOf[f].safeParse(raw);
  check(`夹具 ${f} 过 schema`, r.success, r.success ? 'ok' : JSON.stringify(r.error.issues).slice(0, 160));
}

// 3) C01a 事实抽检（防夹具漂移）
const cl = JSON.parse(readFileSync(join(fixturesDir, 'commentList.json'), 'utf-8'));
check('C01a：commentList 首楼层=2（楼层为字符串，恒从 2 起）', String(cl.list[0].floor) === '2', cl.list[0].floor);
const tv = JSON.parse(readFileSync(join(fixturesDir, 'threadView.json'), 'utf-8'));
check('C01a：threadView.title 在场（标题唯一源）', typeof tv.data.title === 'string', tv.data.title);
const ct = JSON.parse(readFileSync(join(fixturesDir, 'circleTree.json'), 'utf-8'));
check('C01a：circleTree 组含 circle_list[].type_value（=fid，实测顶层 list）',
      ct.list.length >= 2 && ct.list.every((g: { circle_list: unknown[] }) => g.circle_list.length >= 1),
      ct.list.map((g: { name: string }) => g.name));
check('C01a：circleTree 节点带 id（发帖的 circle_id 就是它；2026-12-05 实测 fid=153 ↔ id=162）',
      ct.list.every((g: { circle_list: { id?: unknown }[] }) => g.circle_list.every((c) => c.id !== undefined)),
      ct.list[0].circle_list[0].id);
const fv = JSON.parse(readFileSync(join(fixturesDir, 'forumView.json'), 'utf-8'));
check('forumView 实测信封：顶层 list + code=100 + toplist 在场（E1-5 修正）',
      Array.isArray(fv.list) && fv.code === 100 && 'toplist' in fv, Object.keys(fv));

// 4) 反例：schema 必须拒绝坏形状
const badFloor = { success: true, list: [{ floor: 1, content: 'x' }] };
check('反例：floor=1 首楼被 schema 拒绝（floor 恒从 2）',
  !CommentListResp.safeParse(badFloor).success, 'rejected');
const noTitle = { success: true, data: { tid: 1 } };
check('反例：threadView 无 title 被拒绝', !ThreadViewResp.safeParse(noTitle).success, 'rejected');
check('反例：七牛令牌应答的 data 不是字符串被拒绝', !QiNiuTokenResp.safeParse({ success: true, data: { token: 'x' } }).success, 'rejected');
check('反例：换编号应答缺 aid 被拒绝', !QiNiuPicSaveResp.safeParse({ success: true, data: { url: 'https://x/y.png' } }).success, 'rejected');
check('撰帖元数据的真实形状过 schema（2026-12-05 实测：data.types / data.type_require / 顶层 publish_tips_text）',
  ThreadAddColumnInfoResp.safeParse({ success: true, code: 100, msg: null,
    data: { fid: '153', name: '卫星区', type_require: null, types: [] }, publish_tips_text: '本版只允许……' }).success, 'ok');

console.log(JSON.stringify({ summary: out.fails === 0 ? 'PASS' : 'FAIL', fails: out.fails }));
process.exit(out.fails === 0 ? 0 : 1);
