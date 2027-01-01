// 发帖正文的组装与表情代码（批 B「发帖页契约」，2026-12-05）。
// 与安卓端 feature/thread/PostContent.kt、Smilies 同构；依据是官方 APK 的 ThreadPostActivity.toThreadContent / toPost
// 与 TextFaceUtil（2026-12-05 反编译核对，安卓端已用假服务上机验证）。
// 站点事实（contracts/api/endpoints.ts 12-05 的实测更正）：
//  - 发帖的 content 是「内容块」的 JSON 数组，图片靠附件编号引用（不是行内 <img>）；
//  - 回复的 content 是纯文字，表情是 {:名字:} 代码，图片走 image=附件编号。
// 以前浏览器端把图写成正文里的 <img>、circle_id 取自 threadAddColumnInfoV2（那个响应里没有这个字段），
// 真实登录下发帖一直发不出去。

const LINK = /(?<!')(https?:\/\/[a-zA-Z0-9.-]+(?::\d+)?(?:\/[a-zA-Z0-9.\-~!@#$%^&*+?:_/=<>]*)?)/gi;

/** 官方 WebObj.webAddALabel：把裸链接包成 [url=链接]链接[/url]（前面紧挨着单引号的不算） */
export function webAddALabel(text: string): string {
  return text.replace(LINK, '[url=$1]$1[/url]');
}

const LEGACY_IMG = /\n?<img src="[^"]*" alt="[^"]*">/g;

/**
 * alpha.22 及以前的编辑器把传好的图写成正文里的 `<img src="…" alt="…">`（前面带一个换行）。
 * 图片现在走附件编号，这些标记留在正文里只会被当成文字发出去——恢复草稿时去掉。只认那一种写法，别的照旧。
 */
export function dropLegacyImgMarks(text: string): string {
  return text.replace(LEGACY_IMG, '');
}

export interface PostDraft {
  text: string;
  /** 已换到附件编号的图片（发帖时每张各占一个块） */
  imageAids: string[];
  /** 已换到编号的视频 [video_aid, pic_aid]（批 6 ③；发帖时每段各占一个块，安卓 PostContent 同构） */
  videos?: [string, string][];
}

/** 官方 toThreadContent 同构：一段文字一个块（没写文字就没有这个块）；每张图各占一个块 */
export function threadBlocks(draft: PostDraft): string {
  const arr: Record<string, unknown>[] = [];
  if (draft.text.trim()) arr.push({ type: 'text', content: draft.text.trim() });
  for (const aid of draft.imageAids) arr.push({ type: 'imgurl', list: [aid] });
  for (const v of draft.videos ?? []) arr.push({ type: 'video', list: [{ video_aid: v[0], pic_aid: v[1] }] });
  return JSON.stringify(arr);
}

/** 发到 threadAdd 的 content：块的 JSON，外面再过一遍链接包装（官方就是对这个整串做的） */
export function threadBody(draft: PostDraft): string {
  return webAddALabel(threadBlocks(draft));
}

/** threadAdd 的 users 参数：@ 到的用户编号，逗号分隔、末尾也带一个逗号（官方 checkUser 的拼法）；没 @ 人就不带 */
export function usersParam(uids: string[]): string {
  const kept = uids.map((u) => String(u).trim()).filter((u) => /^\d+$/.test(u) && Number(u) > 0);
  return kept.length ? `${kept.join(',')},` : '';
}

export interface ReplySpec {
  tid: string;
  /** 引用的楼层，没有就空 */
  replyId: string | null;
  /** 帖子所在板块的 fid */
  fid: string;
  text: string;
  imageAids: string[];
  mentionUids: string[];
  /** 带视频时：video = video_aid、image 改放封面的编号（官方 CommonCommentActivity 的回调；回复里图片和视频只能选一种） */
  video?: { videoAid: string; picAid: string };
}

/**
 * replyAdd 的表单（官方 CommonCommentActivity）：tid、reply_id、circle_id=帖子所在板块的 fid、content（纯文字）、
 * image=图片编号逗号串；@ 了人才带 users。
 */
export function replyParams(spec: ReplySpec): Record<string, string> {
  const m: Record<string, string> = {
    tid: spec.tid,
    reply_id: spec.replyId ?? '',
    circle_id: spec.fid,
    content: spec.text.trim(),
    image: spec.imageAids.filter((a) => a.trim()).join(','),
  };
  if (spec.video) { m.video = spec.video.videoAid; m.image = spec.video.picAid; }
  const users = usersParam(spec.mentionUids);
  if (users) m.users = users;
  return m;
}

// ---- 表情 ----

/** 站方表情目录（不含域名）：测试缝下接在夹具的根地址后面，所以域名和目录分开写 */
export const SMILEY_DIR = 'public/emotion/';
export const SMILEY_BASE = 'https://mag1.sdgun.net/' + SMILEY_DIR;

/** 常用 18 个：名字 → 文件名（官方 faceRecommendMap） */
export const SMILEY_COMMON: [string, string][] = [
  ['嘿哈', 'face_heiha'], ['捂脸', 'face_wulian'], ['机智', 'face_jizhi'], ['皱眉', 'face_zhoumei'],
  ['吃瓜', 'face_chigua'], ['加油', 'face_jiayou'], ['天呐', 'face_tianna'], ['Umm', 'face_umm'],
  ['社会人', 'face_shehuiren'], ['旺柴', 'face_wangchai'], ['好的', 'face_ok'], ['哇', 'face_wa'],
  ['翻白眼', 'face_fanbaiyan'], ['666', 'face_666'], ['让我看看', 'face_kankan'], ['叹气', 'face_tanqi'],
  ['苦涩', 'face_kuse'], ['裂开', 'face_liekai'],
];

/** 内置 92 个（官方 TextFaceUtil.facenames，顺序不能动） */
export const SMILEY_BUILT_IN: string[] = [
  '爱你', '奸笑', '鼓掌', '沮丧', '拜拜', '悲伤', '调皮', '鄙视', '闭嘴', '恶心',
  '馋嘴', '抱抱', '吃惊', '打哈欠', '打脸', '惊讶', '打头', '憨笑', '害羞', '汗',
  '口罩', '微笑', '糗', '哼', '色', '挤眼', '可爱', '可怜', '得意', '困',
  '懒得理你', '大哭', '暴怒', '怒骂', '钱', '亲亲', '傻眼', '生病', '失望', '糗大了',
  '睡着了', '思考', '太开心', '偷笑', '吐', '抠鼻孔', '委屈', '笑哭', '大笑', '嘘',
  '阴险', '疑问', '右哼哼', '左哼哼', '晕', '抓狂', '男孩儿', '女孩儿', '围观', '奥特曼',
  '狗狗', '喵', '神兽', '兔子', '熊猫', '猪头', '不要', '赞', '哈哈', '来啊',
  'OK', '弱', '握手', '耶', '牛', '作揖', '防毒面具', '肥皂', '旅行', '炸弹',
  '玫瑰', '礼品', '蛋糕', '给力', '囧', '萌', '神马', 'V5', '双喜', '毛线',
  '飞机', '干杯',
];

const COMMON_FILES = new Map(SMILEY_COMMON);
const BUILT_INDEX = new Map(SMILEY_BUILT_IN.map((n, i) => [n, i]));
const CODE = /\{:([^:{}]+):\}/g;

export function smileyCode(name: string): string {
  return `{:${name}:}`;
}

/** 内置表情的图片文件名：第 i 个（从 0 数）是 face_00(i+1)；i ≥ 91 时跳过一个号 */
function builtInFile(i: number): string {
  const n = i >= 91 ? i + 2 : i + 1;
  return `face_${n < 10 ? '00' : '0'}${n}.png`;
}

/** 表情图片的路径（不含域名）：常用那一套是各自的文件名，内置的那一套按序号 */
function smileyPath(name: string): string {
  const common = COMMON_FILES.get(name);
  if (common) return `${common}.png`;
  const i = BUILT_INDEX.get(name);
  return i === undefined ? '' : builtInFile(i);
}

/** 表情的图片地址（站方 emotion 目录下）；两套里都没有这个名字 = 空串。[base] 给了就用它（离线套件指向夹具） */
export function smileyUrl(name: string, base: string = SMILEY_BASE): string {
  const p = smileyPath(name);
  return p ? base + p : '';
}

export type PreviewPart = { kind: 'text'; text: string } | { kind: 'smiley'; path: string; name: string };

/** 一行带表情代码的文字 → 预览用的片段：认识的代码变成表情，其余是文字；不认识的代码照原样当文字 */
export function previewParts(line: string, base: string = SMILEY_BASE): PreviewPart[] {
  const out: PreviewPart[] = [];
  let last = 0;
  for (const m of line.matchAll(CODE)) {
    const at = m.index ?? 0;
    const url = smileyUrl(m[1], base);
    if (!url) continue;
    if (at > last) out.push({ kind: 'text', text: line.slice(last, at) });
    out.push({ kind: 'smiley', path: url, name: m[1] });
    last = at + m[0].length;
  }
  if (last < line.length) out.push({ kind: 'text', text: line.slice(last) });
  return out;
}
