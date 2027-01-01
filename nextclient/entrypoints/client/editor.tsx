// 编辑器：撰帖/回复工作区（批D 生产适配器——登录后提交走真实端点；
// agent/离线验证经 host override 指向合成后端；真实写入=账号本人动作）。
// 批 B「发帖页契约」（2026-12-05）：写链照安卓端 A-12 已用假服务上机验证的契约重做——
//  · 发帖的 circle_id 取板块树节点的 id（threadAddColumnInfoV2 的响应里没有这个字段，
//    以前据此取值，真实登录下发帖一直发不出去）；
//  · 图片走七牛三步上传换附件编号（lib/qiniu）：发帖正文是内容块，回复是纯文字 + image=编号；
//  · 表情是站方的 {:名字:} 代码（面板与预览随安卓端）；板块要求分类时必选。
import { useEffect, useMemo, useRef, useState } from 'react';
import { useEndpoint } from '../../lib/queries';
import { draftKey, loadDraft, saveDraftDraft, clearDraft, useDraftOwner,
  type DraftAttachment, type DraftMention, type EditorDraft } from '../../lib/draft';
import { runMutation, type MutationState } from '../../lib/mutation';
import { verifyPicSecurityCode } from '../../lib/auth';
import { hostOverrideBase, testSeamsWanted } from '../../lib/broker';
import { CaptchaImage } from './CaptchaImage';
import { useSession } from '../../lib/session';
import { StateBlock } from './StateBlock';
import { SafeImg } from './SafeImg';
import { imageDims, isFileGone, MAX_VIDEO_BYTES, parseVideoRule, probeVideo, QiniuError, uploadPicture,
  uploadVideo, videoRuleIssue, type VideoRule } from '../../lib/qiniu';
import { dropLegacyImgMarks, previewParts, replyParams, smileyCode, smileyUrl, threadBody, usersParam,
  SMILEY_BASE, SMILEY_BUILT_IN, SMILEY_COMMON, SMILEY_DIR } from '../../lib/postcontent';

/* eslint-disable @typescript-eslint/no-explicit-any */

type SubmitState =
  | { phase: 'idle'; state?: undefined }
  | { phase: 'busy'; state: MutationState }
  | { phase: 'done'; state: MutationState; msg?: string; local?: boolean };

// R7-12（alpha.24，浏览器部分）：「结果未知」的锁跟着这一份稿走，不只停在页面上。提交得到结果未知之后
// 离开编辑器，锁原先随页面一起没了：回来看到的是普通的「发布」按钮，再点一次就是重发。
// 现在把提交那一刻的正文（撰帖还有标题）记在本机（键以 sdg2.draft. 开头，「清除本机缓存」连草稿一起留着它）；
// 重新打开时稿还是那一份，就照旧锁着，直到点「我已核对，继续」。发成功了、被驳回了或稿变了，这条记录作废。
const UNKNOWN_PREFIX = 'sdg2.draft.unknown.';
type UnknownMark = { content: string; title?: string };

function readUnknownMark(k: string): UnknownMark | null {
  try {
    const raw = localStorage.getItem(UNKNOWN_PREFIX + k);
    const m = raw ? JSON.parse(raw) as UnknownMark : null;
    return m && typeof m.content === 'string' ? m : null;
  } catch { return null; }
}

function writeUnknownMark(k: string, m: UnknownMark | null) {
  try {
    if (m) localStorage.setItem(UNKNOWN_PREFIX + k, JSON.stringify(m));
    else localStorage.removeItem(UNKNOWN_PREFIX + k);
  } catch { /* 存储不可用时锁只停在页面上 */ }
}

/** 回复引用的那一楼：楼层编号、作者、摘要（随稿存着；编辑器顶部那一行提示用） */
type QuoteInfo = { pid: string; name?: string; text?: string; floor?: string };

/** 名单跟正文走（批 4R-a，审查报告 §二十七：F03 的浏览器同款）：正文里已经没有「@名字」的，不再留在名单里——
 *  此前删掉正文里的 @ 之后名单照旧，发布时 users 里还带着这个人 */
function mentionsIn(text: string, list: DraftMention[]): DraftMention[] {
  const kept = list.filter((m) => text.includes(`@${m.name}`));
  return kept.length === list.length ? list : kept;
}

function sameAsUnknownMark(m: UnknownMark, d: EditorDraft, replyMode: boolean): boolean {
  return m.content === d.content && (replyMode || m.title === (d.title ?? ''));
}

// 一张图 / 一段视频在上传链上的状态：进行中 / 已换到附件编号 / 失败（可重试、可移除）
interface Att {
  opId: string;     // 上传操作唯一 id（归属门 / 乱序去重）
  name: string;     // 原文件名
  kind: 'image' | 'video';  // 批 6 ③：视频也在这一张表里（本地预览 = 取出来的第一帧）
  state: 'uploading' | 'done' | 'failed';
  pct: number;      // 上传进度（0..99）
  msg: string;      // 失败原因
  fatal?: boolean;  // 失败且重试也没用（文件读不到了）：不给「重试」，只留「移除」
  aid: string;      // 图片：图片的附件编号；视频：video_aid（done 之后才有）
  picAid: string;   // 视频：封面的 pic_aid（回复的 image 参数放它；发帖时与 video_aid 一起占一个视频块）
  url: string;      // 服务端给的图片地址（可能没有；视频没有）
  width: number;    // 视频：封面的尺寸
  height: number;
  size: number;     // 文件字节数（随稿恢复的没有 = 0；站方的大小限制按它判）
  durationSec: number | null;  // 视频时长（探到才有；站方的时长限制按它判）
  local: string;    // 本地预览图（blob:），刷新后没有
  file?: File;      // 选中的文件（只在内存里）：上传失败后重试用
}

const MAX_IMG = 8 * 1024 * 1024;
/** 回复里图片和视频只能选一种（官方 CommonCommentActivity 的回调：带视频时 image 参数放的是封面） */
const REPLY_MEDIA_PICK = '回复里图片和视频只能选一种';

function fromDraft(a: DraftAttachment): Att {
  const kind = a.kind === 'video' ? 'video' : 'image';
  return { opId: a.opId, name: a.name, kind, state: 'done', pct: 100, msg: '', aid: a.aid, picAid: a.picAid ?? '',
    url: a.url ?? '', width: a.width ?? 0, height: a.height ?? 0, size: 0, durationSec: a.durationSec ?? null, local: '' };
}

function toDraft(a: Att): DraftAttachment {
  return { opId: a.opId, name: a.name, aid: a.aid, url: a.url, width: a.width, height: a.height,
    kind: a.kind, picAid: a.picAid, durationSec: a.durationSec ?? undefined };
}

const isImage = (a: Att) => a.kind !== 'video';
// 视频 = done 且两个编号都在（封面编号缺了发不出去）
const isDone = (a: Att) => a.state === 'done' && a.aid !== '' && (isImage(a) || a.picAid !== '');
const usableIds = (list: Att[]) => list.filter((a) => isDone(a) && isImage(a)).map((a) => a.aid);
const videoPairs = (list: Att[]): [string, string][] =>
  list.filter((a) => isDone(a) && !isImage(a)).map((a): [string, string] => [a.aid, a.picAid]);

function revokeLocal(a: Att) {
  if (a.local) {
    try { URL.revokeObjectURL(a.local); } catch { /* 已失效 */ }
  }
}

interface Board { fid: string; name: string; cid: string }

// tid 模式（C1-5）：从帖子页「回复」进入——无标题/板块选择（目标已定），
// 草稿与帖子页 ReplyDraft 共用 owner+tid 键。
export function EditorPage({ tid, fid: entryFid }: { tid?: string; fid?: string }) {
  const [title, setTitle] = useState('');
  const [board, setBoard] = useState('');
  const [typeId, setTypeId] = useState<string | null>(null); // 分类（threadAdd 的 type_id）
  const [content, setContent] = useState('');
  const [preview, setPreview] = useState(false);
  const [faces, setFaces] = useState(false);   // 表情面板开合
  // R1/WP4-B：附件=结构化列表，随稿持久化（B1104-02）。
  // 批 B：图片不再插进正文——上传后换到的附件编号在发布时各占一个内容块
  const [atts, setAtts] = useState<Att[]>([]);
  const [mentions, setMentions] = useState<DraftMention[]>([]);
  const [upErr, setUpErr] = useState('');
  const taRef = useRef<HTMLTextAreaElement | null>(null); // 选区感知插入（BU-03）
  const mountedRef = useRef(true);
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);
  // R1/W3 竞态根治：异步回调（上传结果）读渲染闭包会拿到发起时的旧附件表 / 正文，
  // 乱序到达互相覆盖——ref 镜像每渲染同步的最新值，回调一律读 ref
  const attsRef = useRef(atts);
  attsRef.current = atts;
  const contentRef = useRef(content);
  contentRef.current = content;
  // R1/E31-07 ReplyTarget：被回复楼层 pid（引用暂存时记录），提交作 reply_id
  const [quotePid, setQuotePid] = useState<string | null>(null);
  // 引用的是哪一楼、谁、说了什么（批 4 收尾，审查报告 §二十七 SC-02）：只给顶部那一行提示用；随稿存着，刷新后还在
  const [quoteInfo, setQuoteInfo] = useState<QuoteInfo | null>(null);
  // 草稿存不上（浏览器拒绝写入本机存储）：页面写明（批 4R-a，审查报告 §二十七 SC-03）。能写了就收回
  const [saveFailed, setSaveFailed] = useState(false);
  // 必选分类没选就点了发布（批 V1-a，审查报告 §二十八.4 第 4 条）：错误写回分类下面、焦点带回分类——
  // 此前只有最底下的发布按钮旁边有一句，离分类隔着一整块正文
  const [typeMissing, setTypeMissing] = useState(false);
  const typeBoxRef = useRef<HTMLDivElement | null>(null);
  // 落稿用的全量镜像：上传这类异步回调完成时拿到的渲染闭包已经过期（用户这期间可能改了标题、正文），
  // 写稿一律从镜像取没被改动的字段
  const stRef = useRef({ content, atts, title, board, quotePid, typeId, mentions, quoteInfo });
  stRef.current = { content, atts, title, board, quotePid, typeId, mentions, quoteInfo };
  const fileRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLInputElement | null>(null);
  const [submit, setSubmit] = useState<SubmitState>({ phase: 'idle' });
  const [flash, setFlash] = useState(false); // E31-03：成功瞬态提示（与 idle 收束解耦）
  const flashTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(flashTimer.current), []);
  const { session } = useSession();
  const authed = session !== 'loading' && session.auth !== null;

  // W1/E28-02：owner 实时派生（身份切换即换键空间）
  const owner = useDraftOwner() ?? '';
  // E31-02：归属门——mutation 发起时冻结 owner+epoch，结果落地前核对仍是同一身份
  const ownRef = useRef<{ owner: string; epoch: string | null }>({ owner: '', epoch: null });
  ownRef.current = { owner, epoch: session === 'loading' ? null : session.epoch };
  const replyMode = Boolean(tid);
  const seams = testSeamsWanted();
  // 回复要知道帖子在哪个板块（circle_id）与标题，从 threadView 补全。
  // R4-04（alpha.24）：只有回复模式才取。此前撰帖模式用占位参数 { tid: 0 } 也发一条——注定失败的请求，
  // 每次打开发帖页都发一遍，错误态又没处渲染。
  const tv = useEndpoint('threadView', { tid: tid ?? 0 }, { enabled: replyMode });
  const fid = String((tv.data as any)?.data?.fid ?? '');
  const threadTitle = String((tv.data as any)?.data?.title ?? `帖子 ${tid}`);
  const draftK = replyMode ? draftKey(owner, tid!) : draftKey(owner, 'editor');
  // R4-2 写链验证码：CaptchaNeeded → 图码卡 → verify 成功后重提交
  const [capState, setCapState] = useState<{ active: boolean; code: string; err: string }>(
    { active: false, code: '', err: '' });
  // R1/BU-03 @候选：userSearch GET name；300ms 防抖+登录门（游客不点火）；无结果=诚实空态
  const [atOpen, setAtOpen] = useState(false);
  const [atQuery, setAtQuery] = useState('');
  const [atDebounced, setAtDebounced] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setAtDebounced(atQuery.trim()), 300);
    return () => clearTimeout(t);
  }, [atQuery]);
  const atQ = useEndpoint('userSearch', { name: atDebounced },
    { enabled: atOpen && authed && atDebounced !== '' });
  // E24-04 修复：key=null（身份未 ready）→ 不加载也不允许编辑；
  // key 变化 → 无条件恢复存值或清空（不做 dLoaded 单次封死——异步 auth 变化会换 key）
  const identityReady = draftK !== null;

  // 批 B：circle_id 取板块树节点的 id（与 fid 是两套编号）。树只在发帖模式取（回复模式零请求）
  const tree = useEndpoint('circleTree', undefined, { enabled: !replyMode });
  const boards = useMemo(() => {
    const out: Board[] = [];
    for (const g of (tree.data as any)?.list ?? []) {
      for (const c of g.circle_list ?? []) {
        out.push({ fid: String(c.type_value), name: String(c.name ?? ''), cid: c.id == null ? '' : String(c.id) });
      }
    }
    return out;
  }, [tree.data]);
  const circleId = boards.find((b) => b.fid === board)?.cid ?? '';
  const boardName = boards.find((b) => b.fid === board)?.name ?? '';
  // 板块的分类与发帖说明（GET fid）。选了板才请求（否则占位参数也发请求——r1 B1 反例）
  const colInfo = useEndpoint('threadAddColumnInfo',
    !replyMode && board ? { fid: board, sortid: '' } : undefined,
    { enabled: !replyMode && board !== '' });
  const colData = (colInfo.data as any)?.data ?? null;
  const types: { id: number; name: string }[] = Array.isArray(colData?.types) ? colData.types : [];
  const typeRequire = colData?.type_require === true;
  const tips = String((colInfo.data as any)?.publish_tips_text ?? '');
  const typeName = typeId === null ? '' : String((types.find((t) => String(t.id) === typeId) ?? {}).name ?? typeId);
  const uploading = atts.some((a) => a.state === 'uploading');
  const imageAids = usableIds(atts);
  const videos = videoPairs(atts);
  // 批 6 ③：站方对视频的限制（同一个响应顶层的 user_publish_privacy.video_config；选了板才有）。没说 = null（不拦）；
  // 说这个账号不能发 = 不给入口。回复模式没有这一条——回复只能带一段视频，大小按兜底上限拦
  const videoRule: VideoRule | null = parseVideoRule((colInfo.data as any)?.user_publish_privacy?.video_config);
  const videoAllowed = videoRule?.open !== false;
  const videoRuleRef = useRef(videoRule);
  videoRuleRef.current = videoRule;
  // 空标题 / 空内容 / 没选板块：按钮灰着（常规做法）。板块的发布参数没就绪、分类没选这类要点了才说得清的，
  // 不灰——点下去由 localProblem 把那句话给用户看
  const canSubmit = Boolean(authed) && !uploading &&
    (replyMode ? (Boolean(content.trim()) || imageAids.length > 0 || videos.length > 0)
               : Boolean(title.trim()) && (Boolean(content.trim()) || imageAids.length > 0 || videos.length > 0)
                 && Boolean(board));

  // 草稿恢复（v2：content/title/board/typeId/mentions/quotePid/attachments 一次重建）
  useEffect(() => {
    if (!draftK) return;
    const d = loadDraft(draftK);
    // alpha.22 及以前存的稿：传好的图写成正文里的 <img>，现在图片走附件编号，这些标记留着只会被当成文字发出去
    if (replyMode) {
      let c = dropLegacyImgMarks(d.content);
      // 引用的是哪一楼：稿里记着的；帖子页的引用暂存是用户最新点的那个「引用」，与稿里的不是同一楼就直接生效
      //（批 4 收尾，SC-02：此前稿里已有内容时不生效——在帖子页点了另一楼的「引用」，发出去回复的还是稿里原来那一楼，
      // 编辑器里也不写引用的是谁）。稿是空的照旧把「回复 某某(楼层)：摘要」放在正文开头；稿里已经有字就只换目标、不动正文
      let quoted: QuoteInfo | null = d.quotePid ? { pid: d.quotePid, ...(d.quote ?? {}) } : null;
      // W3/批B：引用回复——帖子页暂存的引用（键含 owner，切换身份自动失效）
      try {
        const qk = `sdg2.quote.${owner}.${tid}`;
        const raw = localStorage.getItem(qk);
        if (raw) {
          const q = JSON.parse(raw) as { pid?: string; name?: string; text?: string; floor?: string };
          if (q.pid && String(q.pid) !== (quoted?.pid ?? '')) {
            quoted = { pid: String(q.pid), name: q.name, text: q.text, floor: q.floor };
            if (!c.trim()) c = `回复 ${q.name ?? ''}(${q.pid})：${q.text ?? ''}
`;
          }
          // R4-4：引用暂存保留（刷新恢复），仅发布成功 / 取消引用时删除
        }
      } catch { /* 引用暂存损坏则忽略 */ }
      setContent(c);
      // R4-05（alpha.24）：与其他字段同规则——新恢复的这份稿没有引用就清空。原先是「稿里有则覆盖、
      // 没有则保留上一个值」（d.quotePid ?? prev）：编辑器开着的时候换了身份（草稿键跟着变），
      // 上一个身份引用的楼层号会留在状态里，新身份发回复时被当成 reply_id 发出去。
      setQuotePid(quoted?.pid ?? null);
      setQuoteInfo(quoted);
      setAtts(d.attachments.map(fromDraft));
      setMentions(d.mentions ?? []);
      setTitle('');
      setBoard('');
      setTypeId(null);
      // R7-12：重新打开时，上一次提交结果未知、稿还是那一份 → 接着锁；稿变了记录作废
      const mark0 = draftK ? readUnknownMark(draftK) : null;
      if (mark0 && sameAsUnknownMark(mark0, d, true)) setSubmit({ phase: 'done', state: 'OutcomeUnknown', msg: '' });
      else if (mark0 && draftK) writeUnknownMark(draftK, null);
      return;
    }
    setTitle(d.title ?? '');
    setContent(dropLegacyImgMarks(d.content));
    // 从板块页进来（地址上带着板块）：板块就是进来的那一个——此前沿用稿里上一次用的板块（批 4R-a，SC-05）
    setBoard(entryFid ?? d.board ?? '');
    setTypeId(d.typeId ?? null);
    setAtts(d.attachments.map(fromDraft));
    setMentions(d.mentions ?? []);
    setQuotePid(null);
    setQuoteInfo(null);
    const mark1 = draftK ? readUnknownMark(draftK) : null;
    if (mark1 && sameAsUnknownMark(mark1, d, false)) setSubmit({ phase: 'done', state: 'OutcomeUnknown', msg: '' });
    else if (mark1 && draftK) writeUnknownMark(draftK, null);
  }, [draftK, replyMode]);

  // 离开（或换了键空间）时放掉本地预览图
  useEffect(() => () => {
    attsRef.current.forEach(revokeLocal);
  }, [draftK]);

  // 本地校验的提示只在点「发布」时给；输入一变就清掉——选完分类，上一条「请先选一个分类」不能还留在底下像是没选上
  // （与安卓端同一处缺陷，两端都是读证据截图看出来的）。服务器给的驳回理由不在这里清：那是下一次提交之前都该看得见的
  useEffect(() => {
    setSubmit((s) => (s.phase === 'done' && s.local ? { phase: 'idle' } : s));
  }, [title, content, typeId, board, fid, atts, mentions]);

  // R1/WP4-B 统一持久化入口：没给的字段取镜像里的最新值——调用方把自己改的那一项传进来
  // （setState 是异步的，不传会存成旧值）。上传中 / 失败的图不入稿，只有换到编号的才算
  function writeDraft(over: Partial<{ content: string; atts: Att[]; title: string; board: string;
    quotePid: string | null; quoteInfo: QuoteInfo | null; typeId: string | null; mentions: DraftMention[] }> = {}) {
    if (!draftK) return;
    const s = { ...stRef.current, ...over };
    const d: EditorDraft = { v: 2, content: s.content, mentions: s.mentions,
      attachments: s.atts.filter(isDone).map(toDraft) };
    if (replyMode) {
      d.quotePid = s.quotePid;
      if (s.quotePid && s.quoteInfo && s.quoteInfo.pid === s.quotePid) d.quote = s.quoteInfo;
    } else {
      d.title = s.title;
      d.board = s.board;
      d.typeId = s.typeId ?? undefined;
    }
    const ok = saveDraftDraft(draftK, d);
    setSaveFailed(!ok); // 同值时 React 自己跳过重绘；不拿闭包里的旧值比（同一轮里连着存两次会比错）
  }

  // R1/BU-03 选区感知插入：光标/选区处替换、焦点恢复（表情 / @ 共用）。返回新的正文，落稿由调用方一并做
  //（@ 那一下正文和名单要写进同一份稿）
  function insertText(text: string): string {
    const ta = taRef.current;
    const cur = contentRef.current; // 最新正文（非渲染闭包——W3 竞态）
    let next: string;
    let caret: number;
    if (ta) {
      const start = ta.selectionStart ?? cur.length;
      const end = ta.selectionEnd ?? start;
      next = cur.slice(0, start) + text + cur.slice(end);
      caret = start + text.length;
    } else {
      next = cur + text; // textarea 未挂载（预览态等）→ 追加
      caret = next.length;
    }
    setContent(next);
    setTimeout(() => {
      const el = taRef.current;
      if (el) { el.focus(); el.setSelectionRange(caret, caret); }
    }, 0);
    return next;
  }

  function pickBoard(v: string) {
    setBoard(v);
    setTypeId(null); // 分类属于板块，换了板就清掉（选完分类，上一条「请先选一个分类」不能还留在底下像是选上了）
    writeDraft({ board: v, typeId: null });
  }

  // ---- 图片：七牛三步上传（取令牌 → 传文件 → 换附件编号）----
  async function runUpload(opId: string, file: File, target: string) {
    // R1/B1104-01 上传归属门：发起时冻结 owner/epoch/目标，结果落地前逐项复核；
    // 不符→零 setState/零草稿写（服务端可能已执行，只是不进新身份 UI——不声称「未执行」）
    const mine = { ...ownRef.current };
    const ok = () => ownRef.current.owner === mine.owner && ownRef.current.epoch === mine.epoch
      && (replyMode ? tid! : 'editor') === target && mountedRef.current;
    const patch = (p: Partial<Att>, persist: boolean) => {
      const next = attsRef.current.map((a) => (a.opId === opId ? { ...a, ...p } : a)); // 最新附件表（W3 乱序）
      setAtts(next);
      if (persist) writeDraft({ atts: next });
    };
    try {
      const dims = await imageDims(file);
      const r = await uploadPicture(file, (pct) => { if (ok()) patch({ pct }, false); }, dims);
      if (!ok()) return;
      patch({ state: 'done', pct: 100, aid: r.aid, url: r.url, width: r.width, height: r.height }, true);
    } catch (ex) {
      if (!ok()) return; // 迟到失败同样不进新身份 UI
      patch({ state: 'failed', msg: (ex instanceof Error ? ex.message : String(ex)).slice(0, 120), fatal: isFileGone(ex) }, false);
    }
  }

  function startUpload(f: File) {
    if (!f.type.startsWith('image/')) {
      setUpErr('仅支持图片文件');
      return;
    }
    if (f.size > MAX_IMG) {
      setUpErr('图片超过 8MB 限制');
      return;
    }
    // 回复里图片和视频只能选一种（官方 CommonCommentActivity 的回调：带视频时 video = video_aid、image 放封面）
    if (replyMode && attsRef.current.some((a) => !isImage(a))) {
      setUpErr(REPLY_MEDIA_PICK);
      return;
    }
    setUpErr('');
    const opId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    let local = '';
    try { local = URL.createObjectURL(f); } catch { /* 预览图做不出来不影响上传 */ }
    const next: Att[] = [...attsRef.current, { opId, name: f.name, kind: 'image', state: 'uploading', pct: 0, msg: '',
      aid: '', picAid: '', url: '', width: 0, height: 0, size: f.size, durationSec: null, local, file: f }];
    setAtts(next);
    void runUpload(opId, f, replyMode ? tid! : 'editor');
  }

  // ---- 视频（批 6 ③，审查报告 §四十）：本地探时长与第一帧 → 传视频 → 传封面 → uploadQiNiuVideoNew 换两个编号 ----
  function startVideoUpload(f: File) {
    if (!f.type.startsWith('video/')) {
      setUpErr('仅支持视频文件');
      return;
    }
    // 安卓同款：视频按 mp4 传（key 的扩展名与 MIME 都是它），别的容器不收
    if (f.type !== 'video/mp4' && !/\.mp4$/i.test(f.name)) {
      setUpErr('视频只支持 mp4 格式');
      return;
    }
    if (f.size > MAX_VIDEO_BYTES) {
      setUpErr('视频超过 200MB 限制');
      return;
    }
    // 时长要探了才知道，这里先按大小判；探完在 runVideoUpload 里再判一遍
    const sizeIssue = videoRuleIssue(videoRuleRef.current, f.size, null);
    if (sizeIssue) {
      setUpErr(sizeIssue);
      return;
    }
    if (replyMode && attsRef.current.length > 0) {
      setUpErr(attsRef.current.every(isImage) ? REPLY_MEDIA_PICK : '回复里只能带一段视频');
      return;
    }
    setUpErr('');
    const opId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const next: Att[] = [...attsRef.current, { opId, name: f.name, kind: 'video', state: 'uploading', pct: 0, msg: '',
      aid: '', picAid: '', url: '', width: 0, height: 0, size: f.size, durationSec: null, local: '', file: f }];
    setAtts(next);
    void runVideoUpload(opId, f, replyMode ? tid! : 'editor');
  }

  async function runVideoUpload(opId: string, file: File, target: string) {
    // 归属门与图片那条一样：发起时冻结 owner/epoch/目标，结果落地前逐项复核
    const mine = { ...ownRef.current };
    const ok = () => ownRef.current.owner === mine.owner && ownRef.current.epoch === mine.epoch
      && (replyMode ? tid! : 'editor') === target && mountedRef.current;
    const patch = (p: Partial<Att>, persist: boolean) => {
      const next = attsRef.current.map((a) => (a.opId === opId ? { ...a, ...p } : a));
      setAtts(next);
      if (persist) writeDraft({ atts: next });
    };
    try {
      const probed = await probeVideo(file);
      if (!ok()) return;
      const issue = videoRuleIssue(videoRuleRef.current, file.size, probed.durationSec);
      if (issue) {
        // 太长 / 太大 / 这块板不让发：重试也没用，只留「移除」
        patch({ state: 'failed', msg: issue, fatal: true, durationSec: probed.durationSec }, false);
        return;
      }
      if (!probed.cover) {
        throw new QiniuError('读不出这段视频的画面（浏览器不支持它的编码），换一段试试', 'video-unusable');
      }
      const prev = attsRef.current.find((a) => a.opId === opId);
      if (prev) revokeLocal(prev); // 重试：上一回的封面预览放掉
      let local = '';
      try { local = URL.createObjectURL(probed.cover); } catch { /* 预览图做不出来不影响上传 */ }
      // 时长、封面、尺寸写在一回里：patch 读的是渲染后的附件表，同一步里连写两回后一回会把前一回盖掉
      patch({ durationSec: probed.durationSec, local, width: probed.coverWidth, height: probed.coverHeight }, false);
      const dims = { width: probed.coverWidth, height: probed.coverHeight };
      const r = await uploadVideo(file, probed.cover, dims, (pct) => { if (ok()) patch({ pct }, false); });
      if (!ok()) return;
      patch({ state: 'done', pct: 100, aid: r.videoAid, picAid: r.picAid }, true);
    } catch (ex) {
      if (!ok()) return; // 迟到失败同样不进新身份 UI
      patch({ state: 'failed', msg: (ex instanceof Error ? ex.message : String(ex)).slice(0, 120),
        fatal: isFileGone(ex) || (ex instanceof QiniuError && ex.reason === 'video-unusable') }, false);
    }
  }

  function retryAtt(opId: string) {
    const a = attsRef.current.find((x) => x.opId === opId);
    if (!a || !a.file || a.state === 'uploading') return;
    setAtts(attsRef.current.map((x) => (x.opId === opId ? { ...x, state: 'uploading' as const, pct: 0, msg: '', fatal: false } : x)));
    if (isImage(a)) void runUpload(opId, a.file, replyMode ? tid! : 'editor');
    else void runVideoUpload(opId, a.file, replyMode ? tid! : 'editor');
  }

  function removeAtt(opId: string) {
    const a = attsRef.current.find((x) => x.opId === opId);
    if (a) revokeLocal(a);
    const next = attsRef.current.filter((x) => x.opId !== opId);
    setAtts(next);
    writeDraft({ atts: next });
  }

  // 本地校验：返回给用户看的一句话，没问题 = 空串
  function localProblem(): string {
    if (!authed) return '请先登录';
    // 图与视频各说各的（两样都在传的时候说视频——它慢）
    if (atts.some((a) => a.state === 'uploading')) {
      return atts.some((a) => a.state === 'uploading' && !isImage(a)) ? '还有视频没传完，等它传完再发'
        : '还有图片没传完，等它传完再发';
    }
    const bad = atts.find((a) => a.state === 'failed');
    if (bad) {
      // 视频重试也没用的那一种（太长 / 太大 / 读不出画面）在按钮旁边把原因再说一遍——行上那句离按钮远
      if (!isImage(bad)) return bad.fatal ? `这段视频发不了：${bad.msg}` : '有视频没传上去，重试或移掉它再发';
      return '有图片没传上去，重试或移掉它再发';
    }
    const media = imageAids.length > 0 || videos.length > 0;
    if (replyMode) {
      if (!content.trim() && !media) return '回复内容不能为空';
      // 稿里两样都有（不是从这个编辑器选的）：站方只收一样，不替用户挑
      if (videos.length > 0 && imageAids.length > 0) return REPLY_MEDIA_PICK;
      if (!fid) return '未能确定所属板块，请稍后重试';
      return '';
    }
    if (!title.trim()) return '标题不能为空';
    if (!content.trim() && !media) return '请写点内容，或者加一张图';
    if (!board) return '请先选择板块';
    // 稿里的板块不在板块树里（下拉框里写明了）：说清楚是这一回事，不与「板块在、参数没就绪」混作一句
    if (boards.length > 0 && !boards.some((b) => b.fid === board)) return '稿里的板块不在列表里了，请重新选择板块';
    if (!circleId) return '该板块的发布参数未就绪，请稍后重试';
    if (typeRequire && !typeId) return '请先选一个分类';
    // 换了板之后视频按新板的规则再判一遍（选的时候判的是当时那块板的规则）
    for (const a of atts) {
      if (!isDone(a) || isImage(a)) continue;
      const issue = videoRuleIssue(videoRule, a.size, a.durationSec);
      if (issue) return issue;
    }
    return '';
  }

  async function doSubmit() {
    if (submit.phase === 'busy') return;
    // 上一次的「已发布 ✓」只留 3 秒，但不留到这一次：紧接着再发一次而被驳回时，两条话会同时挂在按钮旁边（读截图看到的）
    window.clearTimeout(flashTimer.current);
    setFlash(false);
    const problem = localProblem();
    const missingType = problem === '请先选一个分类';
    setTypeMissing(missingType);
    if (problem) {
      // 本地没过：直接把这句话给用户看，不带「已驳回」字样——那是服务器才有的说法
      if (missingType) typeBoxRef.current?.focus();
      setSubmit({ phase: 'done', state: 'Rejected', msg: problem, local: true });
      return;
    }
    setSubmit({ phase: 'busy', state: 'Validating' });
    // E31-02：冻结发起时归属与已提交快照——迟到结果不得污染新身份 UI/草稿
    const mine = { ...ownRef.current };
    const key0 = draftK;
    const snap = { title, board, content, typeId, mentions };
    const aids = imageAids;
    const sentIds = new Set(atts.filter(isDone).map((a) => a.opId));
    const q0 = quotePid;
    // 名单只算正文里还留着的（恢复出来的稿、插入的 @ 不经过正文那一步的同步）
    const live = mentionsIn(content, mentions);
    const users = usersParam(live.map((m) => m.uid));
    const r = await runMutation({
      endpointId: replyMode ? 'replyAdd' : 'threadAdd',
      // 官方契约（安卓端 A-12 上机验证）：发帖=内容块 JSON；回复=纯文字 + image=附件编号。
      // 批 6 ③：视频——发帖每段一个 {type:'video'} 块；回复 video = video_aid、image 放封面的编号
      params: replyMode
        ? replyParams({ tid: tid!, replyId: quotePid, fid, text: content, imageAids: aids, mentionUids: live.map((m) => m.uid),
            ...(videos.length > 0 ? { video: { videoAid: videos[0][0], picAid: videos[0][1] } } : {}) })
        : { title, content: threadBody({ text: content, imageAids: aids, videos }), fid: board, circle_id: circleId,
            ...(typeId ? { type_id: typeId } : {}), ...(users ? { users } : {}) },
      timeoutMs: 15000,
    });
    // 归属守卫：身份已换（跨标签登出/换号）→ 整个结果静默丢弃（不 setState/不动草稿）
    if (ownRef.current.owner !== mine.owner || ownRef.current.epoch !== mine.epoch) {
      return;
    }
    // E31-03：成功终态收束——两种模式统一；仅清「已提交的那份」，
    // 提交期间的后续输入保留（不误清新内容）
    if (r.state === 'Confirmed') {
      atts.filter((a) => sentIds.has(a.opId)).forEach(revokeLocal);
      setContent((prev) => (prev === snap.content ? '' : prev));
      setAtts((prev) => prev.filter((a) => !sentIds.has(a.opId)));
      setMentions((prev) => (prev === snap.mentions ? [] : prev));
      setQuotePid((prev) => (prev === q0 ? null : prev)); // 引用随这一条回复发出去就不再带进下一条
      if (!replyMode) {
        setTitle((prev) => (prev === snap.title ? '' : prev));
        setBoard((prev) => (prev === snap.board ? '' : prev));
        setTypeId((prev) => (prev === snap.typeId ? null : prev));
      }
      // 存下来的稿按同一条规则收：只去掉已提交的那份，提交期间的后续输入留着。
      // 不重写的话，发出去的图片会留在稿里，刷新后被下一条帖子再带一遍
      if (key0) {
        writeUnknownMark(key0, null);
        try {
          const k = stRef.current;
          const rest = {
            content: k.content === snap.content ? '' : k.content,
            atts: k.atts.filter((a) => isDone(a) && !sentIds.has(a.opId)),
            mentions: k.mentions === snap.mentions ? [] : k.mentions,
            title: k.title === snap.title ? '' : k.title,
            board: k.board === snap.board ? '' : k.board,
            typeId: k.typeId === snap.typeId ? null : k.typeId,
            quotePid: k.quotePid === q0 ? null : k.quotePid,
          };
          if (rest.content.trim() === '' && rest.atts.length === 0 && (replyMode || rest.title.trim() === '')) {
            clearDraft(key0);
          } else {
            const d: EditorDraft = { v: 2, content: rest.content, mentions: rest.mentions,
              attachments: rest.atts.map(toDraft) };
            if (replyMode) {
              d.quotePid = rest.quotePid;
              if (rest.quotePid && k.quoteInfo && k.quoteInfo.pid === rest.quotePid) d.quote = k.quoteInfo;
            } else {
              d.title = rest.title;
              d.board = rest.board;
              d.typeId = rest.typeId ?? undefined;
            }
            saveDraftDraft(draftK, d);
          }
        } catch { /* 损坏草稿不阻塞收束 */ }
      }
      try {
        const qk0 = replyMode ? `sdg2.quote.${mine.owner}.${tid}` : null;
        if (qk0) localStorage.removeItem(qk0); // R4-4：发布成功清引用暂存
      } catch { /* 存储不可用 */ }
      setSubmit({ phase: 'idle' }); // 结束态=可开始新内容（防旧「已发布」+满表单并存）
      setFlash(true);
      window.clearTimeout(flashTimer.current);
      flashTimer.current = window.setTimeout(() => setFlash(false), 3000);
      return;
    }
    // R4-2：写链 1009 → 展开验证码卡（草稿保留，验证后自动重提交）
    if (r.state === 'CaptchaNeeded') {
      setSubmit({ phase: 'idle' });
      setCapState({ active: true, code: '', err: '' });
      return;
    }
    // OutcomeUnknown：保稿+锁提交（明确恢复动作），Rejected/其他：可改后重试
    if (key0) {
      // R7-12：结果未知的这一份稿记下来，离开再回来还锁着；被驳回就不是「未知」，记录作废
      writeUnknownMark(key0, r.state === 'OutcomeUnknown'
        ? { content: snap.content, ...(replyMode ? {} : { title: snap.title }) } : null);
    }
    setSubmit({ phase: 'done', state: r.state, msg: r.msg });
  }

  // 取消引用（批 4 收尾，SC-02）：这一条回复不带 reply_id；正文不动；帖子页的引用暂存一并清掉，刷新后不再带回来
  function dropQuote() {
    setQuotePid(null);
    setQuoteInfo(null);
    writeDraft({ quotePid: null, quoteInfo: null });
    try {
      if (replyMode) localStorage.removeItem(`sdg2.quote.${owner}.${tid}`);
    } catch { /* 存储不可用 */ }
  }

  // R4-2：验证码验证成功 → 自动重提交（归属守卫在 doSubmit 内）
  async function doCaptchaVerify() {
    if (!capState.code.trim()) return;
    setCapState((v) => ({ ...v, err: '' }));
    const v = await verifyPicSecurityCode(capState.code.trim());
    if (!v.ok) {
      setCapState((v0) => ({ ...v0, err: v.msg ?? '验证码不正确' }));
      return;
    }
    setCapState({ active: false, code: '', err: '' });
    await doSubmit();
  }

  const stateText: Record<MutationState, string> = {
    Draft: '草稿', Validating: '校验中…', Submitting: '提交中…',
    Confirmed: '已发布', Rejected: '已驳回', CaptchaNeeded: '需要图形验证',
    OutcomeUnknown: '结果未知——请勿重复提交',
  };
  // 表情图片取站方的 emotion 目录；离线套件里跟着测试缝指向夹具（不出本机）。
  // 测试缝给的是夹具的根地址，目录部分要照站方的接上——少了它地址落到夹具根下，取不到图
  const seam = hostOverrideBase();
  const smileyBase = seam ? `${seam.replace(/\/+$/, '')}/${SMILEY_DIR}` : SMILEY_BASE;
  const smileySrc = (name: string) => smileyUrl(name, smileyBase);
  const doneAtts = atts.filter(isDone);

  return (
    <div data-test="editor" style={{ maxWidth: 720 }}>
      {/* 首行（批 V1-a，审查报告 §二十八.4 第 4 条）：返回 · 回复哪一帖 / 发帖到哪个板块 · 草稿状态。
          此前桌面直接从「标题」输入框开始，回复模式只有一句「回复：标题 · 草稿与帖子页共用…」。
          游客在这里给一个看得见的登录入口，并说明草稿只在本机 */}
      <div className="ed-head" data-test="ed-head">
        <a className="ed-back" data-test="ed-back" href={replyMode ? `#/thread/${tid}` : entryFid ? `#/board/${entryFid}` : '#/focus'}>
          ‹ {replyMode ? '回到帖子' : entryFid ? '回到板块' : '返回'}
        </a>
        {replyMode ? (
          <span className="ed-target" data-test="ed-reply-context">回复：<strong>{threadTitle}</strong>{quotePid
            ? <span data-test="ed-quote-floor"> · 引用第 {quoteInfo?.floor || quotePid} 楼</span> : null}</span>
        ) : (
          <span className="ed-target" data-test="ed-target">发帖到：
            <strong data-test="ed-target-board">{boardName || (board ? `板块 ${board}` : '还没选板块')}</strong></span>
        )}
        {session !== 'loading' && !authed && (
          <a className="btn" data-test="ed-login" href="#/my">前往登录 ›</a>
        )}
        <span className="ed-draft" data-test="ed-draft-state" data-state={saveFailed ? 'failed' : identityReady ? 'saved' : 'waiting'}>
          {saveFailed ? '草稿没存上' : identityReady ? (authed ? '草稿已保存在本机' : '草稿只保存在本机') : ''}
        </span>
      </div>
      {/* 这一条回复引用的是哪一楼（批 4 收尾，SC-02）：写出来、可以取消——此前只有发出去的参数里带着，界面上看不出来 */}
      {replyMode && quotePid && (
        <div className="chiprow" data-test="reply-quote" style={{ marginBottom: 12 }}>
          <span className="chip" data-test="reply-quote-chip">
            引用 {quoteInfo?.floor || quotePid} 楼{quoteInfo?.name ? ` · ${quoteInfo.name}` : ''}
            <button type="button" className="quote-remove" data-test="reply-quote-remove" aria-label="取消引用这一楼"
              onClick={dropQuote}>×</button>
          </span>
        </div>
      )}
      {saveFailed && (
        <p className="page-sub" data-test="ed-draft-failed" style={{ color: 'var(--accent)', margin: '0 0 12px' }}>
          草稿没存上：浏览器拒绝写入本机存储。发布之前不要刷新或离开这个页面。
        </p>
      )}
      <div className="composer" data-test="ed-workspace">
        {!replyMode && (
          <div className="composer-field">
            <label className="composer-label" htmlFor="ed-title">标题</label>
            <input id="ed-title" className="composer-input" data-test="ed-title" value={title}
              disabled={!identityReady}
              onChange={(e) => { setTitle(e.target.value); writeDraft({ title: e.target.value }); }} />
          </div>
        )}
        {!replyMode && (
          <div className="composer-field">
            <BoardSelect value={board} boards={boards} state={tree.state} fail={tree.fail}
              onRetry={() => tree.refetch()} onChange={pickBoard} />
          </div>
        )}
        {/* 批 B：板块的分类（要求必选时不给「不选」）与发帖说明 */}
        {!replyMode && colInfo.state === 'RetryableError' && (
          <div className="card-meta" data-test="ed-type-error" style={{ marginBottom: 'var(--sp-2)' }}>
            这个板块的分类没取到。
            <button className="btn" data-test="ed-type-retry" style={{ marginLeft: 8, padding: '2px 10px' }}
              onClick={() => colInfo.refetch()}>重试</button>
          </div>
        )}
        {!replyMode && types.length > 0 && (
          <div className="composer-field" data-test="ed-type" ref={typeBoxRef} tabIndex={-1}>
            <div className="composer-label" id="ed-type-label">{typeRequire ? '分类（必选）' : '分类'}</div>
            <div className="chiprow" style={{ marginBottom: 0 }} role="group" aria-labelledby="ed-type-label">
              {!typeRequire && (
                <button className={'btn' + (typeId === null ? ' on' : '')} data-test="ed-type-none" aria-pressed={typeId === null}
                  style={typeId === null ? { borderColor: 'var(--accent)', color: 'var(--accent)' } : {}}
                  onClick={() => { setTypeId(null); setTypeMissing(false); writeDraft({ typeId: null }); }}>不选</button>
              )}
              {types.map((t) => {
                const on = typeId === String(t.id);
                return (
                  <button key={t.id} className={'btn' + (on ? ' on' : '')} data-test={`ed-type-${t.id}`} aria-pressed={on}
                    style={on ? { borderColor: 'var(--accent)', color: 'var(--accent)' } : {}}
                    onClick={() => { setTypeId(String(t.id)); setTypeMissing(false); writeDraft({ typeId: String(t.id) }) }}>{t.name}</button>
                );
              })}
            </div>
            {/* 批 V1-a：没选必选分类就点发布，错误写在分类下面（发布按钮旁边那一句照旧） */}
            {typeMissing && (
              <div className="card-meta" role="alert" data-test="ed-type-missing" style={{ color: 'var(--accent)', marginTop: 6 }}>
                这个板块要求选一个分类
              </div>
            )}
          </div>
        )}
        {!replyMode && tips && (
          <p className="page-sub" data-test="ed-tips" style={{ margin: '0 2px var(--sp-3)' }}>版块说明：{tips}</p>
        )}
        <div className="composer-field">
          <div className="composer-toolbar">
            <label className="composer-label" style={{ marginBottom: 0 }} htmlFor="ed-content">正文</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <button className="btn" data-test="ed-at" title="插入 @提及"
                onClick={() => setAtOpen(!atOpen)}>@</button>
              <button className="btn" data-test="ed-emoji" aria-expanded={faces}
                onClick={() => setFaces(!faces)}>{faces ? '收起表情' : '表情'}</button>
              <button className="btn" data-test="ed-preview" aria-pressed={preview}
                onClick={() => { setPreview(!preview); setFaces(false); }}>{preview ? '继续编辑' : '预览'}</button>
            </div>
          </div>
          {preview
            ? <PostPreview title={replyMode ? '' : title} typeName={typeName} text={content} atts={doneAtts}
                smileySrc={smileySrc} />
            : <>
                <textarea id="ed-content" ref={taRef} className="composer-area" data-test="ed-content" value={content}
                  disabled={!identityReady}
                  onChange={(e) => { const v = e.target.value; setContent(v);
                // 名单跟正文走：正文里的「@名字」删掉了，名单里也不再留他
                const next = mentionsIn(v, mentions); if (next !== mentions) setMentions(next);
                writeDraft({ content: v, mentions: next }); }} />
                {faces && (
                  <div className="ed-smileys" data-test="ed-smileys">
                    <div className="composer-label">常用</div>
                    <div className="ed-smiley-row">
                      {SMILEY_COMMON.map(([name]) => (
                        <button key={name} type="button" className="ed-smiley" data-test={`ed-smiley-${name}`}
                          aria-label={`表情 ${name}`} title={name}
                          onClick={() => writeDraft({ content: insertText(smileyCode(name)) })}>
                          <SafeImg srcs={[smileySrc(name)]} alt="" width={26} height={26} />
                        </button>
                      ))}
                    </div>
                    <details data-test="ed-smileys-all">
                      <summary className="composer-label" style={{ marginTop: 'var(--sp-2)' }}>全部表情</summary>
                      <div className="ed-smiley-row">
                        {SMILEY_BUILT_IN.map((name) => (
                          <button key={name} type="button" className="ed-smiley" data-test={`ed-smiley-${name}`}
                            aria-label={`表情 ${name}`} title={name}
                            onClick={() => writeDraft({ content: insertText(smileyCode(name)) })}>
                            <SafeImg srcs={[smileySrc(name)]} alt="" width={26} height={26} />
                          </button>
                        ))}
                      </div>
                    </details>
                  </div>
                )}
                {atOpen && (
                  <div className="card" data-test="at-panel" style={{ marginTop: 6, padding: 10 }}>
                    <div className="composer-label">插入 @提及（输入名字片段搜索用户）</div>
                    <input className="composer-input" data-test="at-input" value={atQuery}
                      placeholder="用户名片段…" aria-label="用户搜索输入"
                      onChange={(e) => setAtQuery(e.target.value)} />
                    {atQ.state === 'InitialLoading' && <div className="card-meta">搜索中…</div>}
                    {atQ.state === 'Empty' && <div className="card-meta">没有匹配的用户</div>}
                    {atQ.state === 'RetryableError' && <div className="card-meta">搜索失败（可稍后重试）</div>}
                    {(((atQ.data as any)?.list ?? []) as any[]).map((u: any) => {
                      const uid = String(u.user_id ?? u.id ?? '');
                      const name = String(u.name ?? '');
                      return (
                        <button key={uid} className="btn" data-test="at-cand"
                          style={{ display: 'flex', width: '100%', justifyContent: 'space-between', marginTop: 4 }}
                          onClick={() => {
                            // 官方的 @ 选择器把「@名字 」写进正文；编号记进名单，发布时作 users 参数
                            const nextContent = insertText(`@${name} `);
                            const nextMentions = /^\d+$/.test(uid) && Number(uid) > 0 && !mentions.some((m) => m.uid === uid)
                              ? [...mentions, { uid, name }] : mentions;
                            writeDraft({ content: nextContent, mentions: nextMentions });
                            setMentions(nextMentions);
                            setAtOpen(false);
                            setAtQuery('');
                          }}>
                          <span>{name}</span>
                          <span style={{ color: 'var(--text3)' }}>{uid}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </>}
        </div>
        {mentions.length > 0 && (
          <div className="chiprow" data-test="ed-mentions" style={{ marginBottom: 'var(--sp-2)' }}>
            {mentions.map((m) => (
              <span key={m.uid} className="chip" data-test="ed-mention" style={{ gap: 6 }}>
                @{m.name}
                <button className="btn" data-test="ed-mention-remove" aria-label={`取消 @${m.name}`}
                  style={{ padding: '0 6px' }} onClick={() => {
                    const next = mentions.filter((x) => x.uid !== m.uid);
                    setMentions(next);
                    writeDraft({ mentions: next });
                  }}>×</button>
              </span>
            ))}
          </div>
        )}
        <div className="composer-field" data-test="ed-attachments">
          <div className="composer-label">{videoAllowed ? '图片 / 视频' : '图片'}</div>
          {atts.map((a) => (
            <div key={a.opId} className="card-meta" data-test="ed-att" data-state={a.state} data-kind={a.kind}
              style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
              {/* 视频在取到封面之前就被拦下（太长）时没有图可画：不画占位框 */}
              {(a.local || a.url) ? <SafeImg srcs={[a.local, a.url].filter(Boolean)} alt="" className="ed-att-thumb" /> : null}
              <span>{isImage(a) ? '📎' : '🎬'} {a.name}</span>
              {a.durationSec != null && <span data-test="ed-att-duration">{a.durationSec} 秒</span>}
              <span data-test="ed-att-status"
                style={{ color: a.state === 'failed' ? 'var(--accent)' : a.state === 'done' ? 'var(--ok)' : undefined }}>
                {a.state === 'uploading' ? `上传中 ${a.pct}%` : a.state === 'done' ? '上传成功' : a.msg}
              </span>
              {a.state === 'failed' && !a.fatal && (
                <button className="btn" data-test="ed-att-retry" style={{ padding: '2px 10px' }}
                  onClick={() => retryAtt(a.opId)}>重试</button>
              )}
              <button className="btn" data-test="ed-att-remove" style={{ padding: '2px 10px' }}
                aria-label={`${isImage(a) ? '移除图片' : '移除视频'} ${a.name}`} onClick={() => removeAtt(a.opId)}>移除</button>
            </div>
          ))}
          {upErr && <div className="card-meta" style={{ color: 'var(--accent)' }} data-test="up-error">{upErr}</div>}
          <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }}
            data-test="up-file"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) startUpload(f);
            }} />
          <button className="btn" data-test="up-pick" disabled={!authed || uploading}
            title={authed ? undefined : '登录后可上传图片'}
            onClick={() => fileRef.current?.click()}>
            {uploading ? '上传中…' : '添加图片'}
          </button>
          {/* 批 6 ③：视频（mp4；站方说这个账号不能发的时候不给入口） */}
          {videoAllowed && (
            <>
              <input ref={videoRef} type="file" accept="video/mp4" style={{ display: 'none' }} data-test="up-video-file"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) startVideoUpload(f);
                }} />
              <button className="btn" data-test="up-video-pick" disabled={!authed || uploading}
                title={authed ? undefined : '登录后可上传视频'}
                onClick={() => videoRef.current?.click()}>
                {uploading ? '上传中…' : '添加视频'}
              </button>
            </>
          )}
        </div>
        {capState.active && (
          <div className="card" data-test="ed-captcha" style={{ marginTop: 12 }}>
            <div className="composer-label">图形验证（发布前置）</div>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <CaptchaImage imgTest="ed-cap-img" />
              <input className="composer-input" data-test="ed-cap-input" value={capState.code}
                style={{ flex: 1 }} placeholder="输入图中字符" aria-label="图形验证码输入框"
                onChange={(e) => setCapState((v) => ({ ...v, code: e.target.value }))} />
              <button className="btn btn-primary" data-test="ed-cap-verify"
                disabled={!capState.code.trim()} onClick={doCaptchaVerify}>验证并发布</button>
            </div>
            {capState.err && (
              <div className="card-meta" style={{ color: 'var(--accent)' }}>{capState.err}</div>
            )}
          </div>
        )}
        <div className="chiprow" style={{ alignItems: 'center', margin: '16px 0 0' }}>
          <button className="btn btn-primary" data-test="ed-submit"
            disabled={!canSubmit || submit.phase === 'busy' || submit.state === 'OutcomeUnknown'}
            title={authed ? undefined : '登录后可发布'}
            onClick={doSubmit}>
            {submit.phase === 'busy' ? stateText[submit.state] : (replyMode ? '发布回复' : '发布')}
          </button>
          {submit.phase === 'done' && submit.state === 'OutcomeUnknown' && (
            <button className="btn" data-test="ed-unknown-reset"
              title="确认帖子状态后开始新内容（原草稿已保留在本机）"
              onClick={() => { if (draftK) writeUnknownMark(draftK, null); setSubmit({ phase: 'idle' }); }}>我已核对，继续</button>
          )}
          {flash && (
            <span data-test="ed-ok-flash" style={{ fontSize: 13, color: 'var(--accent)' }}>已发布 ✓</span>
          )}
          {submit.phase === 'done' && submit.state !== 'Confirmed' && (
          <span data-test="ed-state" style={{ fontSize: 13, color: 'var(--text3)' }}>
            {submit.local ? submit.msg : stateText[submit.state] + (submit.msg ? `：${submit.msg}` : '')}
          </span>
          )}
        </div>
        {/* 批 V1-a：这一句跟着登录状态走、只留一句——草稿存没存写在首行；原先不分登录与否都是一条长提示 */}
        <p className="page-sub" data-test="ed-note" style={{ margin: '10px 0 0' }}>
          {authed ? (replyMode ? '点「发布回复」即以你的账号真实回复。' : '点「发布」即以你的账号真实发表。') : '登录后才能发布。'}
        </p>
      </div>
      {/* 测试缝：g6b 驱动经 __editor.setBoard 预选板块。R4-08（alpha.24）：只在有测试专用的 host 覆盖时才挂 */}
      {seams ? (() => {
        (window as { __editor?: unknown }).__editor = {
          setBoard: (fid: string) => { pickBoard(fid); },
        };
        return null;
      })() : null}
    </div>
  );
}

/** 预览：按发出去的样子——标题、分类、正文（表情是图、空行留白）、图片（文字块之后） */
function PostPreview({ title, typeName, text, atts, smileySrc }: {
  title: string; typeName: string; text: string; atts: Att[]; smileySrc: (name: string) => string;
}) {
  const lines = text.split('\n');
  return (
    <div className="card" data-test="ed-preview-view">
      {/* 批 V1-a：预览态写明白（切换按钮另有按下的样子） */}
      <div className="card-meta" data-test="ed-preview-label" style={{ marginTop: 0 }}>预览 · 按发布后的样子；要改内容点「继续编辑」</div>
      {title.trim() ? <div className="card-title">{title}</div> : null}
      {typeName ? <div className="card-meta">分类：{typeName}</div> : null}
      {!text.trim() && atts.length === 0 ? (
        <div className="card-sub">（无正文）</div>
      ) : (
        <div className="content-html" data-test="ed-preview-text">
          {lines.map((line, i) => (line.trim() === ''
            // 空行留白：首尾的空行不算
            ? (i > 0 && i < lines.length - 1 ? <div key={i} style={{ height: 8 }} aria-hidden="true" /> : null)
            : (
              <p key={i} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                {previewParts(line).map((p, j) => (p.kind === 'text'
                  ? <span key={j}>{p.text}</span>
                  : <SafeImg key={j} srcs={[smileySrc(p.name)]} alt={p.name} className="ed-preview-smiley" />))}
              </p>
            )))}
        </div>
      )}
      {atts.length > 0 && (
        <div className="ed-preview-imgs" data-test="ed-preview-imgs">
          {atts.map((a) => (
            isImage(a)
              ? <SafeImg key={a.opId} srcs={[a.local, a.url].filter(Boolean)} alt={a.name} className="ed-preview-img" />
              : (
                <span key={a.opId} className="ed-preview-video" data-test="ed-preview-video">
                  {a.local ? <SafeImg srcs={[a.local]} alt={a.name} className="ed-preview-img" /> : null}
                  🎬 视频{a.durationSec != null ? ` · ${a.durationSec} 秒` : ''}
                </span>
              )
          ))}
        </div>
      )}
    </div>
  );
}

// 发帖模式板块选择：树在页面上取（circle_id 也在那里），这里只负责画下拉
function BoardSelect({ value, boards, state, fail, onRetry, onChange }: {
  value: string; boards: Board[];
  state: ReturnType<typeof useEndpoint>['state']; fail: ReturnType<typeof useEndpoint>['fail'];
  onRetry: () => void; onChange: (v: string) => void;
}) {
  return (
    <>
      <label className="composer-label" htmlFor="ed-board">板块</label>
      <div>
        <StateBlock state={state} fail={fail} onRetry={onRetry} skeletonRows={1} />
      </div>
      <select id="ed-board" className="composer-input" data-test="ed-board" value={value}
        onChange={(e) => onChange(e.target.value)}>
        <option value="">选择板块…</option>
        {/* 稿里存的板块不在板块树里（板块下线、换了站点数据）：下拉框照实写出来，不让它悄悄显示成「选择板块…」 */}
        {value && boards.length > 0 && !boards.some((b) => b.fid === value) && (
          <option value={value}>（板块 {value} 不在列表里，请重新选择）</option>
        )}
        {boards.map((b) => <option key={b.fid} value={b.fid}>{b.name}</option>)}
      </select>
    </>
  );
}
