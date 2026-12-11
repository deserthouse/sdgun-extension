// E00-1 认证头实验：SW 侧 DNR session 规则管理（假 token，仅实验）。
// 验证目标（work_plan N-1）：
//   ① 扩展 origin 发起、精确 host+path 命中时 User-Agent 被 rewrite 为 MAGAPPX 形态；
//   ② 非扩展 initiator 同路径头不在场（initiatorDomains 隔离）；
//   ③ 图片类型不命中（resourceTypes 仅 xmlhttprequest）；
//   ④ epoch 栅栏：停止即清空 session 规则（getSessionRules 归零）。
// initiatorDomains 以 chrome.runtime.id 为成员——"Chrome 把扩展 origin 视作以其 id
// 参与 initiator 域匹配"正是 E00-1 要实证的假设；若断言 ② 失败即构成 Chrome 限制证据。
import { browser } from 'wxt/browser';
import { magUa, newUtdid } from '../lib/guestua';

const MAGAPPX_UA =
  'Mozilla/5.0 (Linux; Android 15; SDG-G0-LAB) AppleWebKit/537.36 (KHTML, like Gecko) ' +
  'Version/4.0 Chrome/124.0.0.0 Mobile Safari/537.36 MAGAPPX/2.9.0/30042/FAKE_TOKEN_G0_LAB/client';

type LabMsg =
  | { type: 'authRules:start'; host: string; path: string; epoch: string }
  | { type: 'authRules:stop' }
  | { type: 'lab:probe' }
  | { type: 'epoch:start'; epoch: string; token?: string }
  | { type: 'epoch:stop' }
  | { type: 'epoch:probe' }
  | { type: 'auth:activate'; token: string }
  | { type: 'auth:deactivate' }
  | { type: 'sdg2:openClient'; hash: string; inPlace?: boolean };

async function installUaRules(utdid: string, token?: string): Promise<void> {
  const ua = magUa(utdid, token);
  await browser.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [9101, 9102],
    addRules: [9101, 9102].map((id, i) => ({
      id,
      // R3-11（alpha.24）：优先级 2，高于旧线的静态 UA 规则（101，优先级 1）。扩展发往 app.sdgun.com.cn/mag/
      // 的请求两条规则都命中、改的是同一个头——原来两条同为优先级 1，谁赢取决于浏览器应用规则的次序
      //（没有文档承诺）。把意图写进优先级，不赌次序。
      priority: 2,
      action: {
        type: 'modifyHeaders' as never,
        requestHeaders: [
          { header: 'User-Agent', operation: 'set' as never, value: ua },
        ],
      },
      condition: {
        urlFilter: i === 0 ? '||app.sdgun.com.cn/mag/' : '||mag1.sdgun.net/mag/',
        resourceTypes: ['xmlhttprequest' as never],
        initiatorDomains: [browser.runtime.id],
      },
    })),
  });
}

// R3-05（alpha.24）：实验室消息（authRules:* / lab:probe）只在实验室构建（SDG_LAB_PERMS=1，见 wxt.config 的
// define）里存在，产品构建里由打包器把那几个分支整个去掉。authRules:start 按消息给的 host / path 装规则，
// 不该随产品发布。
declare const __SDG_LAB__: boolean;

type Sender = { id?: string; url?: string; tab?: { id?: number } };

// R7-25（alpha.24）：会改规则、带凭据的消息只认扩展自己的页面（客户端页；实验室构建里还有实验页）。
// 以前对任何来源都照办（sender 只用来取标签号）——现在内容脚本只发 sdg2:openClient，
// 但将来多一个内容脚本就多一个口子。
const PRIVILEGED_PAGES = __SDG_LAB__
  ? ['client.html', 'authlab.html', 'rsalab.html'] : ['client.html'];
function fromOwnPage(sender: Sender | undefined): boolean {
  if (!sender || sender.id !== browser.runtime.id || typeof sender.url !== 'string') return false;
  // 取扩展页面的根地址（wxt 给 getURL 的参数定了字面量类型，不能直接传变量）
  const base = browser.runtime.getURL('/client.html').replace(/[^/]*$/, '');
  return PRIVILEGED_PAGES.some((p) => (sender.url as string).startsWith(base + p));
}

export default defineBackground(() => {
  // E70-08：工具栏点击 → 打开客户端页（已开则聚焦）
  browser.action.onClicked.addListener(async () => {
    const url = browser.runtime.getURL('/client.html#/focus');
    const tabs = await browser.tabs.query({ url: url.split('#')[0] + '*' });
    if (tabs.length) {
      await browser.tabs.update(tabs[0].id, { active: true });
    } else {
      await browser.tabs.create({ url });
    }
  });

  // N-4：会话状态只住 storage.session（SW 重启可重建、浏览器重启归零），
  // 模块级不持任何可变状态（强停后旧内存态自然丢弃=epoch 栅栏的另一半）。
  browser.runtime.onMessage.addListener(async (msg: LabMsg, sender: Sender) => {
    // R7-25：只有扩展自己的页面能发消息；会改规则 / 带凭据的那几类还必须来自客户端页（或实验页）
    if (!sender || sender.id !== browser.runtime.id) return undefined;
    const privileged = ['epoch:start', 'epoch:stop', 'auth:activate', 'auth:deactivate',
      'authRules:start', 'authRules:stop', 'lab:probe'];
    if (privileged.includes(msg.type) && !fromOwnPage(sender)) return undefined;
    if (__SDG_LAB__ && msg.type === 'authRules:start') {
      try {
        await browser.declarativeNetRequest.updateSessionRules({
          removeRuleIds: [9001],
          addRules: [{
            id: 9001,
            priority: 1,
            action: {
              type: 'modifyHeaders' as never,
              requestHeaders: [
                { header: 'User-Agent', operation: 'set' as never, value: MAGAPPX_UA },
              ],
            },
            condition: {
              urlFilter: `||${msg.host}${msg.path}`,
              resourceTypes: ['xmlhttprequest' as never],
              initiatorDomains: [browser.runtime.id], // ②：非扩展 initiator 不命中
            },
          }],
        });
        await browser.storage.session.set({ epoch: msg.epoch, setAt: Date.now() });
        return { ok: true, epoch: msg.epoch, uaTail: MAGAPPX_UA.split('/').pop() };
      } catch (e) {
        return { ok: false, error: String(e) };
      }
    }
    if (__SDG_LAB__ && msg.type === 'authRules:stop') {
      await browser.declarativeNetRequest.updateSessionRules({ removeRuleIds: [9001] });
      const rules = await browser.declarativeNetRequest.getSessionRules();
      return { ok: true, remaining: rules.length };
    }
    if (__SDG_LAB__ && msg.type === 'lab:probe') {
      const st = await browser.storage.session.get(['epoch', 'setAt']);
      const rules = await browser.declarativeNetRequest.getSessionRules();
      return {
        ok: true,
        epoch: st.epoch ?? null,
        setAt: st.setAt ?? null,
        rulesCount: rules.length,
      };
    }
    // ---- E1-2/E1-5 会话 epoch（产品命名空间；模式=E00-4 验证口径）----
    // epoch:start：记账入 storage.session + 安装游客 UA 规则（app 域 WAF 丢弃非
    // MAGAPPX UA 连接，E00-1/E1-5 双实证；游客 UA 无凭据——合成 utdid+公开盐）。
    // epoch:stop：清账 + 清全部会话规则（9001 认证实验/9101 app/9102 mag1 游客）。
    if (msg.type === 'epoch:start') {
      const st0 = await browser.storage.sync.get({ 'sdg2.utdid': null });
      let utdid = st0['sdg2.utdid'] as string | null;
      if (!utdid) {
        utdid = newUtdid();
        await browser.storage.sync.set({ 'sdg2.utdid': utdid });
      }
      const authSt = await browser.storage.session.get({ 'auth.current': null });
      const token = msg.token
        ?? ((authSt['auth.current'] as { token?: string } | null)?.token) ?? undefined;
      await installUaRules(utdid, token);
      await browser.storage.session.set({ 'epoch.current': msg.epoch, 'epoch.setAt': Date.now() });
      const rules = await browser.declarativeNetRequest.getSessionRules();
      return { ok: true, epoch: msg.epoch, rulesCount: rules.length };
    }
    if (msg.type === 'epoch:stop') {
      await browser.storage.session.remove(['epoch.current', 'epoch.setAt']);
      await browser.declarativeNetRequest.updateSessionRules({ removeRuleIds: [9001, 9101, 9102] });
      return { ok: true };
    }
    // ---- E1-6 登录态：epoch 存活期内把会话 UA 升级为携带 token 的登录态（或降回游客）----
    if (msg.type === 'auth:activate') {
      const st0 = await browser.storage.sync.get({ 'sdg2.utdid': null });
      const utdid = (st0['sdg2.utdid'] as string | null) ?? newUtdid();
      await installUaRules(utdid, msg.token);
      return { ok: true };
    }
    if (msg.type === 'auth:deactivate') {
      const st0 = await browser.storage.sync.get({ 'sdg2.utdid': null });
      const utdid = (st0['sdg2.utdid'] as string | null) ?? newUtdid();
      await installUaRules(utdid); // 降回游客 UA（无凭据）
      return { ok: true };
    }
    if (msg.type === 'sdg2:openClient') {
      // E31-01 修复：集中规范化——hash 去重前导 # 再补一个，白名单路由前缀，
      // 空/非法路由回默认 #/focus（此前裸拼丢 # → ERR_FILE_NOT_FOUND 实测）
      const raw = String((msg as { hash?: string }).hash ?? '').replace(/^[#/]+/, '');
      // R5-2 / R5-3（账本 U19、U41）：路由白名单含个人主页及其粉丝 / 关注子路由——论坛网页上的个人主页链接、
      // 经典阅读页的楼主链接都由此进客户端的资料页
      const okRoute = /^(focus|community|messages|my|board\/\d+(?:\/\d+)?|thread\/\d+(?:\/\d+)?|user\/\d+(?:\/(fans|follows))?|editor(?:\?tid=\d+)?)$/.test(raw);
      const url = browser.runtime.getURL('/client.html') + '#/' + (okRoute ? raw : 'focus');
      // R5-2（账本 U19）：从论坛网页（内容脚本）发来的，就地导航——原来那个标签直接变成客户端页面。
      // 此前一律新开标签，用户每点一个论坛链接就多一个标签，外加一个停在半截的旧标签。
      // 最小样本实测（2026-11-29）：后台把一个普通网页标签导航到本扩展的页面，不需要额外权限。
      // 就地导航失败时退回到新开标签；不是从网页发来的（弹窗、扩展页）照旧新开
      const tabId = (msg as { inPlace?: boolean }).inPlace === true ? sender.tab?.id : undefined;
      if (typeof tabId === 'number') {
        try {
          await browser.tabs.update(tabId, { url });
          return { ok: true, url, inPlace: true };
        } catch {
          // 落到下面：新开标签
        }
      }
      await browser.tabs.create({ url });
      return { ok: true, url, inPlace: false };
    }
    if (msg.type === 'epoch:probe') {
      const st = await browser.storage.session.get(['epoch.current', 'epoch.setAt']);
      const rules = await browser.declarativeNetRequest.getSessionRules();
      return {
        ok: true,
        epoch: (st['epoch.current'] as string) ?? null,
        rulesCount: rules.length,
      };
    }
    return undefined;
  });
});
