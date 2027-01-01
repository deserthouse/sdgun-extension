// C01 响应 schema（zod）。字段=实测形态（2026-10-22 E1-5 实采修正：三读端点均为
// 顶层 list 信封——{success, code:100, msg, list, ...}，无 data 包装页 meta，
// 翻页以 p+step 迭代、列表短于 step 即尾页）。未知字段透传。
import { z } from 'zod';

const okCode = z.number().int();

// P0 修正（2026-11-06 用户实装实测）：forumView 列表**混插广告行**（_type='pic_ad'，
// 无 tid/subject，投放期首行即广告）——行级必填假设打死整页。tid/subject 容忍
// null/缺省，广告行由渲染层按 tid 过滤（ThreadPreviewCard 已守卫）。
const ForumRow = z.object({
  tid: z.union([z.number(), z.string()]).nullable().optional(),
  subject: z.string().nullable().optional(),
  des: z.string().optional(),
  // 封面图组（2026-10-29 实采：字符串 URL 数组，picapp 域；可为 '[]'/null）
  pics: z.array(z.string()).nullable().optional(),
  user_name: z.string().optional(),
  reply_count: z.union([z.number(), z.string()]).optional(),
  is_top: z.unknown().optional(),
  typeid: z.unknown().optional(),
}).passthrough();

export const ForumViewResp = z.object({
  success: z.boolean(),
  code: okCode,
  list: z.array(ForumRow),
  toplist: z.unknown().optional(),
}).passthrough();

// 楼层不变量（C01a）：commentList 恒从 floor=2 起，主楼由 threadView 独立承载——
// 契约面直接拒绝 floor=1（业务不变量进 schema，不是注释）
const Floor = z.union([
  z.number().int().gte(2),
  z.string().regex(/^\d+$/).refine((s) => parseInt(s, 10) >= 2, 'floor starts at 2'),
]).nullable(); // P0 防御：null 楼层不得打死整页（契约 floor>=2 仅约束有值行）

export const CommentListResp = z.object({
  success: z.boolean(),
  list: z.array(z.object({
    id: z.union([z.number(), z.string()]).optional(), // 实测键=id（pid 为旧记，保留可选）
    floor: Floor.optional(),
    content: z.string().optional(), // HTML 串（渲染端 DOMPurify 清洗——清洗在 client，不在 SW）
    user_name: z.string().optional(),
    // C1-2 引用（真实形态样本 tests/probe_out/to_comment_sample_2026-10-25.json）：
    // {id=被引用 pid, user_name, content(HTML 串), floor, time, ...}；被引楼层可能已删
    // → 所有字段 optional，渲染端缺失容忍。
    // P0（2026-11-06 用户实装实测）：无引用楼层的 to_comment 有三种真实形态——
    // 缺省 / null / **空数组 []**（数组形态曾致整响应 ResponseUnverified）。
    to_comment: z.union([
      z.object({
        id: z.union([z.number(), z.string()]).optional(),
        user_name: z.string().optional(),
        content: z.string().optional(),
        floor: z.union([z.number(), z.string()]).optional(),
        time: z.string().optional(),
      }).passthrough(),
      z.array(z.unknown()), // 空数组（真实实测）
    ]).nullable().optional(),
  }).passthrough()),
  page: z.union([z.number(), z.string()]).optional(),
  total_page: z.union([z.number(), z.string()]).optional(),
  count: z.union([z.number(), z.string()]).optional(),
}).passthrough();

export const ThreadViewResp = z.object({
  success: z.boolean(),
  data: z.object({
    title: z.string(), // 主楼标题唯一源（C01a）
  }).passthrough(),
}).passthrough();

export const CircleTreeResp = z.object({
  success: z.boolean(),
  list: z.array(z.object({
    id: z.union([z.number(), z.string()]),
    name: z.string(),
    circle_list: z.array(z.object({
      type_value: z.string(), // =论坛 fid（circle id 另存；实测恒字符串）
      name: z.string(),
    }).passthrough()),
  }).passthrough()),
}).passthrough();

export const InfoListResp = z.object({
  success: z.boolean(),
  list: z.array(z.object({
    id: z.union([z.number(), z.string()]), // InfoId 命名空间（与 tid 不可混用）
    title: z.string().optional(),
  }).passthrough()),
}).passthrough();

// G3：消息组/通知（登录态；实测当前账号为合法空——空容忍渲染）
export const MsgGroupResp = z.object({
  success: z.boolean(),
  list: z.array(z.object({
    id: z.union([z.number(), z.string()]).optional(),
  }).passthrough()),
  asyn_ask: z.unknown().optional(),
}).passthrough();

// userNotifyIndex 实测形态（E1-5/G3 实采）：分类摘要对象（无 list）——
// has_letter/system_notify_count/friend_apply_count/service(客服卡) 等
export const NotifyResp = z.object({
  success: z.boolean(),
  data: z.object({
    has_letter: z.unknown().optional(),
    system_notify_count: z.unknown().optional(),
    friend_apply_count: z.unknown().optional(),
  }).passthrough(),
  asyn_ask: z.unknown().optional(),
}).passthrough();

// notifyList 通知历史（C4-1 静态取证 2026-10-25：官 APK
// net.duohuo.magappx.API.Chat.notifyList=/mag/user/v3/UserNotify/notifyList；
// 分页参数 DataPage p/last_time/step；行字段 SystemNotifyDbBean 15 个）。
// 响应整体信封待登录实测（C4 凭据批）——行字段全 optional、passthrough。
export const NotifyListResp = z.object({
  success: z.boolean(),
  list: z.array(z.object({
    id: z.unknown().optional(),
    notifyId: z.unknown().optional(),
    title: z.string().optional(),
    content: z.string().optional(),
    time: z.string().optional(),
    pic: z.string().optional(),
    link: z.string().optional(),
  }).passthrough()),
}).passthrough();

// R1/E31-07 BoardRef：fid（论坛板块 id，URL/树体系）与 circle_id（服务端在
// threadAddColumnInfoV2 响应中下发的圈子 id）是不同字段——官 APK
// ThreadPostActivity 从该响应 SafeJsonUtil 读 circle_id 后回填 threadAdd。
// 编辑器发帖必须走 column-info 换取 circle_id，不得直接以 fid 冒充。
export interface BoardRef {
  fid: string;
  circleId: string; // 服务端下发；column-info 未返回时为 ''（受限模式）
}

// R1 ReplyTarget：回复目标（tid 必备；replyId=被回复楼层 pid，官方
// FroumFriendsDataView 实证 param reply_id=被回复评论 id；quote 场景传入）
export interface ReplyTarget {
  tid: string;
  replyId?: string;
  circleId: string;
}

// threadAddColumnInfoV2 响应。字段全 optional passthrough。
// 2026-12-05 实测更正：响应里没有 circle_id——旧字段表（data.circle_id/title/sortid/classified_id/
// type_id/circle_name）抄自 jadx 的编辑分支，新建帖走不到；此前登记表写「threadAdd 的 circle_id
// 必须取自此响应」是错的，真实响应 data.types=[{id,name}] 分类、data.type_require 是否必选分类，
// 顶层 publish_tips_text 版块发帖说明。circle_id 的真正来源是 circleTree 节点的 id。
export const ThreadAddColumnInfoResp = z.object({
  success: z.boolean(),
  data: z.object({
    fid: z.string().optional(),
    name: z.string().optional(),
    type_require: z.boolean().nullable().optional(),
    types: z.array(z.object({ id: z.number(), name: z.string() }).passthrough()).optional(),
    classified_require: z.unknown().optional(),
    classifieds: z.array(z.unknown()).optional(),
  }).passthrough().optional(),
  publish_tips_text: z.string().optional(),
  user_publish_privacy: z.unknown().optional(),
}).passthrough();

// 七牛上传三步。getQiNiuToken 的形状是 2026-12-05 登录态只读实测；
// 两个换编号端点是写面，从未真实调用，形状取自 jadx QiNiuUploader.getAid / getVideoAid——编号是字符串还是数字没有实证，两种都收。
const Aid = z.union([z.string(), z.number()]);

export const QiNiuTokenResp = z.object({
  success: z.boolean(),
  code: z.number().optional(),
  msg: z.string().nullable().optional(),
  data: z.string(), // AK:签名:URL-safe Base64 的策略
}).passthrough();

export const QiNiuPicSaveResp = z.object({
  success: z.boolean(),
  msg: z.string().nullable().optional(),
  data: z.object({
    aid: Aid,
    url: z.string().optional(),
  }).passthrough(),
}).passthrough();

export const QiNiuVideoSaveResp = z.object({
  success: z.boolean(),
  video_aid: Aid.optional(),
  pic_aid: Aid.optional(),
  video_url: z.string().optional(),
  pic_url: z.string().optional(),
}).passthrough();

// 我的回复（jadx API.User.replyList；2026-12-05 登录态只读实测 17 行）
export const UserReplyListResp = z.object({
  success: z.boolean(),
  code: z.number().optional(),
  msg: z.string().nullable().optional(),
  page: z.unknown().optional(),
  step: z.unknown().optional(),
  list: z.array(z.object({
    id: z.union([z.number(), z.string()]), // 这条回复自己的楼层号
    tid: z.union([z.number(), z.string()]),
    fid: z.unknown().optional(),
    user_name: z.string().optional(),
    user_id: z.unknown().optional(),
    pubdate: z.string().optional(),
    content: z.string().optional(),
    pic_arr: z.array(z.object({
      url: z.string().optional(), tburl: z.string().optional(),
      width: z.unknown().optional(), height: z.unknown().optional(),
    }).passthrough()).optional(),
    pic_count: z.unknown().optional(),
    is_reply: z.unknown().optional(),
    reply_info: z.string().optional(),
    reply_content: z.string().optional(),
    forumname: z.string().optional(),
    link: z.string().optional(),
  }).passthrough()),
}).passthrough();

// 黑名单（批 6 ④；jadx BlackListActivity：GET p&step，行 = BlackAlls 模型）
export const BlackListResp = z.object({
  success: z.boolean(),
  code: z.number().optional(),
  msg: z.string().nullable().optional(),
  list: z.array(z.object({
    user_id: z.union([z.number(), z.string()]).optional(),
    name: z.string().optional(),
    head: z.string().nullable().optional(),
    sex: z.number().optional(),
    cert_pic_url: z.string().nullable().optional(),
    medal_pic_url: z.string().nullable().optional(),
  }).passthrough()).optional(),
}).passthrough();
// 消息提醒的当前设置（批 6 ③；jadx InfoNotificationActivity：data 里各项 1 / 0，顶层 user_special_relation）
export const NotifySettingResp = z.object({
  success: z.boolean(),
  code: z.number().optional(),
  msg: z.string().nullable().optional(),
  data: z.record(z.string(), z.unknown()).optional(),
  user_special_relation: z.unknown().optional(),
}).passthrough();

// 未读数索引 v3（jadx IndexTabActivity.updateUnreadLabel；2026-12-05 登录态只读实测）
export const NotifyIndexV3Resp = z.object({
  success: z.boolean(),
  code: z.number().optional(),
  data: z.object({
    has_letter: z.boolean(),
    notifyList: z.array(z.object({
      code: z.string(),
      count: z.number(),
      content: z.string().optional(),
      create_time: z.unknown().optional(), // 类型未记录
      create_time_str: z.unknown().optional(),
    }).passthrough()),
  }).passthrough(),
}).passthrough();

// R4-1 附件上传响应（官 APK uploadPicNew——形态待真数据核；宽松 passthrough）
export const UploadResp = z.object({
  success: z.boolean(),
  url: z.string().optional(),
  attachment_id: z.unknown().optional(),
}).passthrough();

// R3-3 他人主页（官 APK UserHomeActivity.loadHeadViewInfo：v5/user/userHome，
// GET uid 或 name 二选一）。响应字段形态待真数据核——passthrough 宽松。
export const UserProfileResp = z.object({
  success: z.boolean(),
  data: z.object({
    id: z.unknown().optional(),
    name: z.string().optional(),
    head: z.string().optional(),
    sign: z.string().optional(),
    group_name: z.string().optional(),
    group_level: z.unknown().optional(),
    thread_count: z.unknown().optional(),
    post_count: z.unknown().optional(),
    fans_num: z.unknown().optional(),
    follow_num: z.unknown().optional(),
  }).passthrough().optional(),
}).passthrough();

// R2 forumDetail 板块元数据（api_survey 实采+静态取证：板块名/图标/今日帖/
// 总帖/orders 枚举/moderators/children 子板块/threadtypes 筛选）。
// 实际信封待真数据核（当前=合成夹具+api_survey 行描述）。
export const ForumDetailResp = z.object({
  success: z.boolean(),
  data: z.object({
    name: z.string().optional(),
    icon: z.string().optional(),
    today_num: z.unknown().optional(),
    total_num: z.unknown().optional(),
    // S1（2026-11-20 三轮复审+主审取证）：threadtypes 真实三形态——
    // ①数组（夹具/历史兼容）②字符串（fid153=''）③**字典**（fid175/54/188/199：
    // {required,listable,types:{typeid→name 对象}}——meta/fd_175.json 实证）。
    // 字典形态曾被 union 拒→forumDetail 整体 ResponseUnverified→板块头卡连坐丢失（三轮 P1）。
    threadtypes: z.union([
      z.array(z.object({
        typeid: z.unknown().optional(),
        name: z.string().optional(),
      }).passthrough()),
      z.string(),
      z.object({
        required: z.unknown().optional(),
        listable: z.unknown().optional(),
        types: z.record(z.string(), z.string()),
      }).passthrough(),
    ]).nullable().optional(),
    moderators: z.unknown().optional(),
    children: z.unknown().optional(),
  }).passthrough().optional(),
}).passthrough();

// 写面通用响应（批D）：写端点响应形态未实测（真实写入=用户 MANUAL）——
// 只断言 success 布尔，其余透传；broker 在 success:false 时抛业务失败。
export const WriteResp = z.object({
  success: z.boolean(),
}).passthrough();

// C4-2 我的板块：2026-10-21 登录态实采 3 行（api_survey §L60：
// isjoined/new_content/p_circle/simple_des；行=circle 对象、同树形态 type_value=fid）
export const UserCircleListResp = z.object({
  success: z.boolean(),
  list: z.array(z.object({
    id: z.unknown().optional(),
    type_value: z.string().optional(), // =论坛 fid（circle id 另存；树同款）
    fid: z.unknown().optional(), // 兜底键（形态以实采为准时字段名待登录复核）
    name: z.string().optional(),
    icon_url: z.string().optional(),
    isjoined: z.unknown().optional(),
    new_content: z.unknown().optional(),
    simple_des: z.string().optional(),
  }).passthrough()),
}).passthrough();

// C4-3 收藏列表：静态取证（UserCollectActivity + UserCollectItem getter 集）
// id/userId/title/pic/catName/key/link/toUserId/createTimeStr/name…
export const UserCollectListResp = z.object({
  success: z.boolean(),
  list: z.array(z.object({
    id: z.unknown().optional(),
    title: z.string().optional(),
    catName: z.string().optional(),
    pic: z.string().optional(),
    link: z.string().optional(),
    createTimeStr: z.string().optional(),
    name: z.string().optional(),
  }).passthrough()),
}).passthrough();

// C4-4 消息详情：静态取证（LetterChatActivity + LetterChatBean）
// mid/uid/name/head/title/content/dateline…
export const UserMessageListResp = z.object({
  success: z.boolean(),
  list: z.array(z.object({
    mid: z.unknown().optional(),
    uid: z.unknown().optional(),
    name: z.string().optional(),
    head: z.string().optional(),
    title: z.string().optional(),
    content: z.string().optional(),
    dateline: z.unknown().optional(),
  }).passthrough()),
}).passthrough();

// F2-1 粉丝/关注列表（v3 userFansList/userFollowList=2026-11-03 真账号只读实测信封；
// v1 myFansList/MyFollowsList 实测需 user_id 参数→产品统一走 v3 双端点）。
// 真实行键（soak_20261103）：user_id/name/head/status/cert_des/cert_pic_url/
// medal_pic_url/group_ico_src/is_vip/special_relation_status…（jadx getter=userId
// 但 JSON 键=user_id——soak 实测修正）。
export const FansListResp = z.object({
  success: z.boolean(),
  list: z.array(z.object({
    user_id: z.unknown().optional(),
    userId: z.unknown().optional(), // jadx 旧记（真数据未见，防御保留）
    name: z.string().optional(),
    head: z.string().optional(),
    status: z.unknown().optional(),
    cert_des: z.string().optional(),
    cert_pic_url: z.string().optional(),
    distance_info: z.string().optional(),
  }).passthrough()),
}).passthrough();

// F2-2 用户帖子列表（2026-11-02 静态取证：userContentList v1[self 论坛帖子，
// UserForumContentActivity]+userForumOrShowPage v2[用户页 tab_config config_id=3
// 论坛帖子 tab；UserForumOrShowFragment param user_id+config_id，行 bean=FriendDynamicBean
// 当 config_id==='3']）。行字段 tid/title/fid/forumName/commentCount/click/
// createTimeStr/contentDesc。link 常量与 tab_config 下发 link 的等价性为推断（已记录），
// 响应形态待真数据核。
export const UserContentListResp = z.object({
  success: z.boolean(),
  list: z.array(z.object({
    id: z.unknown().optional(),
    tid: z.unknown().optional(),
    title: z.string().optional(),
    fid: z.unknown().optional(),
    forum_name: z.string().optional(), // 真实键（soak 实测；jadx getter=forumName）
    forumName: z.string().optional(),
    comment_count: z.unknown().optional(), // 真实键
    commentCount: z.unknown().optional(),
    click: z.unknown().optional(),
    create_time_str: z.string().optional(), // 真实键
    createTimeStr: z.string().optional(),
    video_url: z.string().optional(),
    pics_arr: z.array(z.unknown()).optional(),
    contentDesc: z.string().optional(),
  }).passthrough()),
}).passthrough();

// G2 访客列表（2026-11-03 真账号实测两形态）：myVisitor v3 行=嵌套
// {user:{user_id,name,head,medal_pic_url,…}, visit_time_str, visit_des…}；
// listUserVisitor v1 行=扁平 {user_id,name,head,sign,…}。两形态并存宽松。
export const VisitorListResp = z.object({
  success: z.boolean(),
  list: z.array(z.object({
    user_id: z.unknown().optional(),
    name: z.string().optional(),
    head: z.string().optional(),
    visit_time_str: z.string().optional(),
    visit_des: z.unknown().optional(),
    // R3-09（alpha.24）：已注销 / 已删除的访客，站方回 user:null 是合理形态——登记成可为 null，
    // 否则一行这样的记录会让整份应答判成「结构问题」，整页变成错误卡
    user: z.object({
      user_id: z.unknown().optional(),
      name: z.string().optional(),
      head: z.string().optional(),
    }).passthrough().nullable().optional(),
  }).passthrough()),
}).passthrough();

// G4 搜索（2026-11-03 实测定性：allTopicSearch=**圈子搜索**——行={id,name,info,
// icon_tburl,link,is_open_activity}，与 2026-10-21 测绘「无帖子内容搜索 API」互证；
// 帖子内容搜索维持 H5 承载）。topicSearch(Show/topicSearch)=圈內搜索另一形态（实测
// code=0 拒，参数语境不同——登记保留不使用）。
export const TopicSearchResp = z.object({
  success: z.boolean(),
  is_exist: z.unknown().optional(),
  list: z.array(z.object({
    id: z.unknown().optional(),
    name: z.string().optional(),
    info: z.string().optional(),
    icon_tburl: z.string().optional(),
    link: z.string().optional(),
  }).passthrough()),
}).passthrough();

// N-D 工具宫格（toolsDefaultGetFour 2026-11-05 只读探针实测 4 行：
// title/link/pic/keywords；link 外站/站内分流由渲染层 cardLinkTarget 决定）
export const ToolsResp = z.object({
  success: z.boolean(),
  list: z.array(z.object({
    title: z.string().optional(),
    link: z.string().optional(),
    pic: z.string().optional(),
    keywords: z.string().optional(),
  }).passthrough()),
}).passthrough();

// 批 5（2027-01-01，审查报告 §三十八 38.1）：聚焦页的官方模块。形态是这一天以游客身份取的。
// 频道配置（channelConfigById）：data.operative_config 是模块数组，_type 区分（pic_slide / user_tool / banner_component /
// rolling_notice…）；这里只登记画得来的四种用到的字段，别的 passthrough 放行
export const ChannelConfigResp = z.object({
  success: z.boolean().optional(),
  data: z.object({
    channel_name: z.string().nullable().optional(),
    operative_config: z.array(z.object({
      _type: z.string().nullable().optional(),
      name: z.string().nullable().optional(),
      show: z.boolean().optional(),
      // pic_slide：place、style、show_type_select 定槽位的高宽比（sh / sw 是空串时按缺省）
      place: z.string().nullable().optional(),
      style: z.unknown().optional(),
      show_type_select: z.unknown().optional(),
      sh: z.unknown().optional(),
      sw: z.unknown().optional(),
      // banner_component：只画第一项的图
      items: z.array(z.object({
        pic: z.string().nullable().optional(),
        link: z.string().nullable().optional(),
      }).passthrough()).optional(),
      custom_width_ratio: z.unknown().optional(),
      custom_height_ratio: z.unknown().optional(),
      // rolling_notice：source 是公告的分类（眼下 101），limit 是轮着显示的条数
      source: z.unknown().optional(),
      limit: z.unknown().optional(),
      pic_tburl: z.string().nullable().optional(),
    }).passthrough()).optional(),
  }).passthrough(),
}).passthrough();

// 轮播位（ad/listNotEndByPlace）：没有 code 字段；图在 list[].pic_arr[].url（pic 是附件编号，不是地址）
export const AdListResp = z.object({
  list: z.array(z.object({
    id: z.unknown().optional(),
    title: z.string().nullable().optional(),
    link: z.string().nullable().optional(),
    pic: z.unknown().optional(),
    pic_arr: z.array(z.object({
      url: z.string().nullable().optional(),
      width: z.unknown().optional(),
      height: z.unknown().optional(),
    }).passthrough()).optional(),
  }).passthrough()).optional(),
}).passthrough();

// 全部工具（toolsAllGet）：data.all[].items 接起来是站点的全部工具（「全部工具」自己那一项在渲染层摘掉）
export const ToolsAllResp = z.object({
  success: z.boolean().optional(),
  data: z.object({
    all: z.array(z.object({
      name: z.string().nullable().optional(),
      items: z.array(z.object({
        title: z.string().nullable().optional(),
        link: z.string().nullable().optional(),
        pic: z.string().nullable().optional(),
      }).passthrough()).optional(),
    }).passthrough()).optional(),
  }).passthrough(),
}).passthrough();

// R1/BU-03 用户搜索（@候选；userSearch GET name singlePage——jadx+Android 双证）。
// 行键待真数据核：user_id/name/head 防御双读（jadx getter≠JSON 键教训）。
export const UserSearchResp = z.object({
  success: z.boolean(),
  list: z.array(z.object({
    user_id: z.unknown().optional(),
    id: z.unknown().optional(),
    name: z.string().optional(),
    head: z.string().optional(),
  }).passthrough()),
}).passthrough();

// G3 投票（threadView 附带投票对象——VoteListItem 消费字段：id/title/options[{id,
// optionText,num,pic}]/num/isExpired/isAnonymous/expireTime；真实帖样本未采，
// 行字段 passthrough 宽松+「待真帖样本」注记）
export const VoteObj = z.object({
  id: z.unknown().optional(),
  title: z.string().optional(),
  num: z.unknown().optional(),
  isExpired: z.unknown().optional(),
  isAnonymous: z.unknown().optional(),
  options: z.array(z.object({
    id: z.unknown().optional(),
    optionText: z.string().optional(),
    num: z.unknown().optional(),
    pic: z.string().optional(),
  }).passthrough()).optional(),
}).passthrough().optional();
