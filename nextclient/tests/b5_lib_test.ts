// 批 5（2027-01-01，审查报告 §三十八 38.3「验收」的浏览器一栏）：聚焦页官方模块的库层单测（纯函数，离线）。
// 由 tests/b5_lib.py 用 esbuild 打包后交给便携 node 运行。与安卓的 Batch5FocusModulesTest 是同一张表。
// 覆盖：
//   M1 配置 → 模块：类型挑得出、show=false 与不认识的类型跳过、次序照接口
//   M2 配置 → 模块：缺关键字段的跳过；不是配置的形态回空表
//   M3 轮播槽位的高÷宽 = 官方算法（PicSlideColorDataView 的表）
//   M4 横幅的高÷宽 = 官方算法（BannerDataView）
//   M5 各块的内容：轮播要有图、公告取前 limit 条、常用工具四个、全部工具 14 → 13
//   M6 ~ M11 链接怎么走：38.2 那张表逐行（帖子 / 板块、官方独有、needlogin、站外、空与别的协议、画成什么链接）
//   M12 轮播的「广告」角标与翻页
// 每条输出一行 [PASS] / [FAIL]；有 FAIL 时进程退出码 1。
import {
  allTools, bannerHeightOverWidth, carouselHeightOverWidth, carouselIsAd, carouselSlides, defaultTools, moduleHref,
  moduleLinkTarget, moduleSpecs, nextCarouselPage, noticeLines, type ModuleTarget,
} from '../lib/focusmodules';

const results: { name: string; ok: boolean; detail: string }[] = [];
function check(name: string, ok: boolean, detail: unknown = ''): void {
  results.push({ name, ok, detail: JSON.stringify(detail) });
}
const eq = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

// ---- 夹具：照 2027-01-01 取到的形状 ----
const slide = (place: string, style: number, showTypeSelect = 1, shown = true, sh: unknown = '', sw: unknown = '') =>
  ({ _name: '图片轮播', _type: 'pic_slide', style, show: shown, name: '图片轮播', place, sh, sw, show_type_select: showTypeSelect });
const liveConfig6 = {
  success: true, code: 200,
  data: {
    channel_name: '聚焦',
    operative_config: [
      slide('pic_slide_1559697851', 2),
      { _type: 'user_tool', show: true, name: '常用工具（右方+号扩展）' },
      { _type: 'banner_component', show: true, name: '横幅组件', style: '5', title: '', items: [
        { picId: '11106907', link: '/mag/circle/v1/forum/threadViewPage?tid=1505390&themecolor=000000', pic: 'http://picapp.sdgun.net/pic/20230630/qi_niu_1688119222259_495_745_538.png' }] },
      { _type: 'rolling_notice', show: true, name: '滚动公告', count: '1', limit: '3', source: 101, pic_tburl: 'http://picapp.sdgun.net/pic/20190830/qi_niu_1567151744843_393_232_610.jpg' },
      slide('pic_slide_1591965655', 3),
      slide('pic_slide_hidden', 2, 1, false),
      { _type: 'something_new', show: true, name: '站点新加的组件' },
    ],
  },
};
const slidesBody = (...ids: number[]) => ({
  list: ids.map((id) => ({
    id, title: `t${id}`, link: `https://mobile.yangkeduo.com/goods${id}.html?ps=x`, pic: String(29583000 + id),
    pic_arr: [{ aid: String(29583000 + id), url: `http://picapp.sdgun.net/pic/${id}.jpg`, width: 750, height: 250 }],
  })),
});
const noticesBody = (...ids: number[]) => ({ success: true, count: ids.length, list: ids.map((id) => ({ id: String(id), title: `公告 ${id}`, link: `https://mag1.sdgun.net/mag/circle/v1/forum/threadViewPage?tid=${id}&circle_id=` })) });
const tool = (title: string, link: string) => ({ title, link, pic: `http://picapp.sdgun.net/pic/${title}.png` });
const fourTools = { success: true, list: [
  tool('打卡签到', 'https://shuidan.app1.magcloud.net/mag/addon/v1/sign/signView?needlogin=1'),
  tool('每日任务', '/mag/user/v1/user/task?needlogin=1'),
  tool('歼敌删帖', 'http://bbs.sdgun.com.cn/plugin.php?id=zimucms_shantie'),
  tool('歼敌商城', '/mag/addon/v1/mall/home?needlogin=1')] };
const fourteenTools = { success: true, data: { default: [], all: [{ name: '全部工具', items: [
  tool('版规', 'https://mag1.sdgun.net/mag/circle/v1/forum/threadViewPage?tid=51231&needlogin=1'),
  tool('歼敌删帖', 'http://bbs.sdgun.com.cn/plugin.php?id=zimucms_shantie'),
  tool('关注动态', 'shuidan://friendTimeline?needlogin=1'),
  tool('改用户名', 'http://bbs.sdgun.com.cn/plugin.php?id=zimucms_gaiming'),
  tool('名人榜', 'http://bbs.sdgun.com.cn/plugin.php?id=fn_ranking&m=list&rid=6'),
  tool('打卡签到', 'https://shuidan.app1.magcloud.net/mag/addon/v1/sign/signView?needlogin=1'),
  tool('萌新入坑', '/mag/circle/v1/forum/threadViewPage?tid=1505390'),
  tool('附近频道', 'shuidan://nearby?needlogin=1'),
  tool('每日任务', '/mag/user/v1/user/task?needlogin=1'),
  tool('官方群聊', 'shuidan://channelList?channel_id=10&needlogin=1'),
  tool('全部工具', 'magapp://toollist'),
  tool('歼敌充值', '/mag/user/v1/gradeScore/scoreTopUp?needlogin=1'),
  tool('歼敌商城', '/mag/addon/v1/mall/home?needlogin=1'),
  tool('卡包', 'shuidan://cardwallet?needlogin=1')] }] } };

// ---- M1 / M2 配置 → 模块 ----
const specs = moduleSpecs(liveConfig6);
check('M1 配置 → 模块：五个按次序，show=false 的与不认识的类型跳过；槽位的宽比高照官方算法（style 2 → 16:5、style 3 → 16:3、横幅 5:1）',
  eq(specs.map((s) => s.kind), ['carousel', 'tools', 'banner', 'notice', 'carousel'])
  && eq(specs.map((s) => s.order), [0, 1, 2, 3, 4])
  && specs[0].kind === 'carousel' && specs[0].place === 'pic_slide_1559697851' && Math.abs(specs[0].ratio - 16 / 5) < 1e-9
  && specs[4].kind === 'carousel' && Math.abs(specs[4].ratio - 16 / 3) < 1e-9
  && specs[2].kind === 'banner' && Math.abs(specs[2].ratio - 5) < 1e-9 && specs[2].pic.endsWith('qi_niu_1688119222259_495_745_538.png')
  && specs[2].link === '/mag/circle/v1/forum/threadViewPage?tid=1505390&themecolor=000000'
  && specs[3].kind === 'notice' && specs[3].source === 101 && specs[3].limit === 3 && !!specs[3].icon && specs[3].icon!.includes('qi_niu_1567151744843'),
  specs.map((s) => ({ ...s })));
const spotty = moduleSpecs({ data: { operative_config: [
  slide('', 2), slide('ok', 2),
  { _type: 'banner_component', show: true, items: [] },
  { _type: 'banner_component', show: true, items: [{ link: '/x' }] },
  { _type: 'rolling_notice', show: true, source: 0 },
  { _type: 'rolling_notice', show: true, source: 5 }] } });
check('M2 配置 → 模块：缺关键字段的跳过（轮播没有 place、横幅没有图、公告没有 source）；不是配置的形态回空表',
  eq(spotty.map((s) => s.kind), ['carousel', 'notice']) && eq(spotty.map((s) => s.order), [1, 5])
  && eq(moduleSpecs('not json'), []) && eq(moduleSpecs({ success: false, code: 1001 }), []) && eq(moduleSpecs({ data: { operative_config: 'oops' } }), [])
  && eq(moduleSpecs({ data: { operative_config: [] } }), []),
  spotty);

// ---- M3 / M4 官方的高宽比表 ----
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9;
const h = carouselHeightOverWidth;
check('M3 轮播槽位的高÷宽 = 官方 PicSlideColorDataView 的表：show_type_select 1 / 3 / 2 各一张；5 自定缺一个按 style 1；sh、sw 是空串时当 0',
  near(h(1, 1, 0, 0), 7 / 16) && near(h(1, 2, 0, 0), 5 / 16) && near(h(1, 3, 0, 0), 3 / 16) && near(h(1, 5, 156, 328), 156 / 328)
  && near(h(1, 0, 0, 0), 7 / 16) && near(h(1, 9, 0, 0), 7 / 16) && near(h(1, 5, 0, 328), 7 / 16) && near(h(1, 5, 156, 0), 7 / 16)
  && near(h(3, 1, 0, 0), 156 / 328) && near(h(3, 2, 0, 0), 111 / 328) && near(h(3, 3, 0, 0), 68 / 328) && near(h(3, 5, 0, 0), 156 / 328) && near(h(3, 5, 200, 300), 200 / 300)
  && near(h(2, 1, 0, 0), 164 / 345) && near(h(2, 2, 0, 0), 117 / 345) && near(h(2, 3, 0, 0), 67 / 345) && near(h(2, 5, 0, 0), 164 / 345) && near(h(2, 4, 0, 0), 164 / 345),
  [h(1, 2, 0, 0), h(1, 3, 0, 0), h(3, 2, 0, 0), h(2, 3, 0, 0)]);
const b = bannerHeightOverWidth;
check('M4 横幅的高÷宽 = 官方 BannerDataView："1" 1:1、"2" 3:4、"3" 9:16、"4" 1:4、"5" 1:5、"6" 自定、别的按 1:4',
  near(b('1', 0, 0), 1) && near(b('2', 0, 0), 3 / 4) && near(b('3', 0, 0), 9 / 16) && near(b('4', 0, 0), 1 / 4) && near(b('5', 0, 0), 1 / 5)
  && near(b('6', 10, 3), 3 / 10) && near(b('6', 0, 3), 1 / 4) && near(b('6', 10, 0), 1 / 4) && near(b(null, 0, 0), 1 / 4) && near(b('7', 0, 0), 1 / 4),
  [b('5', 0, 0), b('6', 10, 3)]);

// ---- M5 各块的内容 ----
const slides = carouselSlides(slidesBody(651, 782));
const noPic = carouselSlides({ list: [{ id: 5, title: 't', pic: '29583', pic_arr: [] }] });
const all = allTools(fourteenTools);
check('M5 轮播要有图的地址（pic_arr 空的不画）、公告取前 limit 条、常用工具四个、全部工具 14 → 13（「全部工具」自己不列）',
  eq(slides.map((s) => s.id), ['651', '782']) && slides[0].pic === 'http://picapp.sdgun.net/pic/651.jpg' && slides[1].link === 'https://mobile.yangkeduo.com/goods782.html?ps=x'
  && noPic.length === 0 && carouselSlides('x').length === 0
  && eq(noticeLines(noticesBody(4558253, 4464004, 3965204), 2).map((n) => n.id), ['4558253', '4464004']) && noticeLines(noticesBody(1, 2), 0).length === 1
  && eq(defaultTools(fourTools).map((t) => t.title), ['打卡签到', '每日任务', '歼敌删帖', '歼敌商城'])
  && all.length === 13 && all[0].title === '版规' && all[2].title === '关注动态' && all[12].title === '卡包' && allTools({ data: {} }).length === 0,
  { slides: slides.length, all: all.map((t) => t.title) });

// ---- M6 ~ M11 链接怎么走 ----
const T = moduleLinkTarget;
const expect = (want: ModuleTarget | null, link: unknown, loggedIn = false, name = '') => eq(T(link, loggedIn, name), want);
check('M6 帖子 / 板块：threadViewPage（官方接口域）、forum.php 的两种、shuidan:// 的两种、相对地址先补成 mag1 → 应用里的页面（带不带 needlogin 都一样）',
  expect({ kind: 'thread', tid: '1505390', pid: null }, 'https://mag1.sdgun.net/mag/circle/v1/forum/threadViewPage?tid=1505390&themecolor=000000')
  && expect({ kind: 'thread', tid: '51231', pid: null }, 'https://mag1.sdgun.net/mag/circle/v1/forum/threadViewPage?tid=51231&needlogin=1')
  && expect({ kind: 'thread', tid: '42', pid: '7' }, 'http://bbs.sdgun.com.cn/forum.php?mod=viewthread&tid=42&pid=7')
  && expect({ kind: 'thread', tid: '99', pid: '100' }, 'shuidan://forumThread?tid=99&pid=100')
  && expect({ kind: 'thread', tid: '77', pid: null }, 'https://bbs.sdgun.com.cn/thread-77-1-1.html')
  && expect({ kind: 'board', fid: '198' }, 'shuidan://forumThreadList?fid=198')
  && expect({ kind: 'board', fid: '7' }, 'https://bbs.sdgun.com.cn/forum.php?mod=forumdisplay&fid=7')
  && expect({ kind: 'user', uid: '5' }, 'https://bbs.sdgun.com.cn/space-uid-5.html')
  && expect({ kind: 'thread', tid: '1505390', pid: null }, '/mag/circle/v1/forum/threadViewPage?tid=1505390'),
  [T('https://bbs.sdgun.com.cn/thread-77-1-1.html'), T('shuidan://forumThread?tid=99&pid=100')]);
const appOnly = ['shuidan://friendTimeline?needlogin=1', 'shuidan://nearby?needlogin=1', 'shuidan://channelList?channel_id=10&needlogin=1', 'shuidan://cardwallet?needlogin=1'];
check('M7 官方客户端里的功能（shuidan:// 的其余形态、magapp://）→ 这里打不开：先于 needlogin 判、登没登录都一样；名字带出来给说明用',
  appOnly.every((l) => T(l, false, 'x')!.kind === 'app-only' && T(l, true, 'x')!.kind === 'app-only')
  && expect({ kind: 'app-only', name: '关注动态' }, 'shuidan://friendTimeline?needlogin=1', false, '关注动态')
  && expect({ kind: 'app-only', name: '全部工具' }, 'magapp://toollist', true, '全部工具')
  && expect({ kind: 'app-only', name: 'x' }, 'shuidan://forumThread?tid=abc', false, 'x'),
  appOnly.map((l) => T(l, true)));
const task = '/mag/user/v1/user/task?needlogin=1';
const sign = 'https://shuidan.app1.magcloud.net/mag/addon/v1/sign/signView?needlogin=1';
const bbsPlugin = 'http://bbs.sdgun.com.cn/plugin.php?id=zimucms_shantie';
check('M8 站内网页上带 needlogin=1：没登录先进登录页（#/my），登录了开站内网页；不要登录的站内网页游客也直接开；论坛域的地址带退出标记 sdgweb=1',
  expect({ kind: 'login' }, task, false) && expect({ kind: 'web', href: `https://mag1.sdgun.net${task}` }, task, true)
  && expect({ kind: 'login' }, sign, false) && expect({ kind: 'web', href: sign }, sign, true)
  && expect({ kind: 'web', href: 'http://bbs.sdgun.com.cn/plugin.php?id=zimucms_shantie&sdgweb=1' }, bbsPlugin, false)
  && expect({ kind: 'web', href: 'http://bbs.sdgun.com.cn/plugin.php?id=zimucms_shantie&sdgweb=1' }, bbsPlugin, true),
  [T(task, false), T(task, true), T(bbsPlugin, false)]);
check('M9 站外：三个轮播位的地址（淘宝那条末尾带空格）→ 站外；站外的主机带着 needlogin 也还是站外；像站内名字的外站不算站内',
  expect({ kind: 'external', href: 'https://mobile.yangkeduo.com/goods2.html?ps=xbOVk3TJwM' }, 'https://mobile.yangkeduo.com/goods2.html?ps=xbOVk3TJwM')
  && expect({ kind: 'external', href: 'https://e.tb.cn/h.jVnZ4uOcLd6gvih?tk=6ufpTCvbGwO' }, 'https://e.tb.cn/h.jVnZ4uOcLd6gvih?tk=6ufpTCvbGwO ')
  && expect({ kind: 'external', href: 'https://s.wsxc.cn/j2QmY4' }, 'https://s.wsxc.cn/j2QmY4')
  && expect({ kind: 'external', href: 'https://example.com/x?needlogin=1' }, 'https://example.com/x?needlogin=1', false)
  && expect({ kind: 'external', href: 'https://mag1.sdgun.net.evil.example/x' }, 'https://mag1.sdgun.net.evil.example/x', false),
  [T('https://e.tb.cn/h.jVnZ4uOcLd6gvih?tk=6ufpTCvbGwO '), T('https://mag1.sdgun.net.evil.example/x')]);
check('M10 空的、别的协议、没写协议的 → 不可点（null）',
  [null, undefined, '', '   ', 42, 'javascript:void(0)', 'mailto:a@b.c', 'forum.php?mod=forumdisplay&fid=7'].every((v) => T(v, false) === null),
  [T('javascript:void(0)'), T('forum.php?mod=forumdisplay&fid=7')]);
check('M11 链接画成什么：帖子 / 板块 / 用户是同窗的 hash 锚（楼层号跟着帖子号）、登录页是 #/my、站内网页与站外是新标签页、这里打不开的没有链接',
  eq(moduleHref({ kind: 'thread', tid: '99', pid: '100' }), { href: '#/thread/99/100', external: false })
  && eq(moduleHref({ kind: 'thread', tid: '99', pid: null }), { href: '#/thread/99', external: false })
  && eq(moduleHref({ kind: 'board', fid: '198' }), { href: '#/board/198', external: false })
  && eq(moduleHref({ kind: 'user', uid: '5' }), { href: '#/user/5', external: false })
  && eq(moduleHref({ kind: 'login' }), { href: '#/my', external: false })
  && eq(moduleHref({ kind: 'web', href: 'https://mag1.sdgun.net/x' }), { href: 'https://mag1.sdgun.net/x', external: true })
  && eq(moduleHref({ kind: 'external', href: 'https://e.tb.cn/x' }), { href: 'https://e.tb.cn/x', external: true })
  && moduleHref({ kind: 'app-only', name: 'x' }) === null && moduleHref(null) === null,
  [moduleHref(T('shuidan://forumThread?tid=99&pid=100')), moduleHref(T(task, false)), moduleHref(T('https://s.wsxc.cn/j2QmY4'))]);

// ---- M12 轮播的角标与翻页 ----
check('M12 轮播图上「广告」只写给站外的链接（needlogin 不改变是不是站外）；翻页到末页回第一页',
  carouselIsAd('https://mobile.yangkeduo.com/goods2.html') && carouselIsAd('https://e.tb.cn/h.jVnZ4uOcLd6gvih?tk=6ufpTCvbGwO ')
  && !carouselIsAd('https://mag1.sdgun.net/mag/circle/v1/forum/threadViewPage?tid=1505390') && !carouselIsAd('/mag/addon/v1/mall/home?needlogin=1') && !carouselIsAd('')
  && nextCarouselPage(0, 3) === 1 && nextCarouselPage(1, 3) === 2 && nextCarouselPage(2, 3) === 0 && nextCarouselPage(0, 1) === 0,
  [carouselIsAd('/mag/addon/v1/mall/home?needlogin=1'), nextCarouselPage(2, 3)]);

for (const r of results) console.log(`${r.ok ? '[PASS]' : '[FAIL]'} ${r.name} | ${r.detail}`);
const bad = results.filter((r) => !r.ok);
console.log(`\nb5_lib ${bad.length === 0 ? 'PASS' : `FAIL: ${bad.length} red`} / ${results.length}`);
process.exit(bad.length === 0 ? 0 : 1);
