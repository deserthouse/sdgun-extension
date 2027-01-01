// 回复草稿键（E70-04 修复）：owner（guest/账号 id）+ tid（+未来回复目标 pid）三维隔离。
// 键切换必须无条件重绘为存值或空串——首版只在新值非空时 setText 导致跨帖串留（截图复现）。
import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { getAuth } from './auth';

export function draftKey(owner: string, tid: string): string {
  return `sdg2.draft.${owner}.${tid}`;
}

export const GUEST_OWNER = 'guest';

// W1/E28-02：草稿 owner 实时派生（storage.onChanged 跨标签广播 + 卸载兜底）——
// 身份切换后键空间立即更新，后输入写新账号键，旧账号键保留原文。
export function useDraftOwner(): string | null {
  const [owner, setOwner] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const read = () => {
      getAuth()
        .then((a) => { if (alive) setOwner(a ? `u${a.userId}` : GUEST_OWNER); })
        // 读取瞬时失败≠登出——保持现 owner 不降级（降级只认成功读到的 null），
        // 否则草稿会写进 guest 键（W1/E28-02 实测抓到的写串路径）
        .catch(() => { /* 保留现值；下次 read/广播再试 */ });
    };
    read();
    const lst = (changes: Record<string, unknown>, area: string) => {
      if (area === 'session' && 'auth.current' in changes) read();
    };
    browser.storage.onChanged.addListener(lst);
    const t = setInterval(read, 3000); // 广播兜底
    return () => {
      alive = false;
      browser.storage.onChanged.removeListener(lst);
      clearInterval(t);
    };
  }, []);
  return owner;
}

// C1-5 回复草稿统一读写（帖子页 ReplyDraft 与编辑器 tid 模式共用一键——
// 此前ReplyDraft 存纯文本、编辑器存 JSON {title,board,content}，同键互踩）。
// 存储格式=JSON {content}；历史纯文本值读侧兼容（读时迁移，写时统一 JSON）。
export function loadReplyDraftText(key: string): string {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return '';
    if (raw.startsWith('{')) {
      let d: unknown;
      try {
        d = JSON.parse(raw);
      } catch {
        // R3-15（alpha.24）：解析不了就不是 JSON——是用户手打的、以 { 开头的纯文本草稿（旧版存的）。
        // 此前这种情况读成空串，之后一保存整份就被 {content: 新文字} 覆盖掉。
        return raw;
      }
      const content = d && typeof d === 'object' && !Array.isArray(d)
        ? (d as { content?: unknown }).content : undefined;
      return typeof content === 'string' ? content : '';
    }
    return raw;
  } catch {
    return '';
  }
}

/** 返回存没存上：浏览器拒绝写入（隐私模式、配额满）时是 false——调用方别再写「已保存」（批 4R-a，审查报告 §二十七 SC-03） */
export function saveReplyDraftText(key: string, text: string): boolean {
  // 只换正文、保留稿里的其它字段（批 B「发帖页契约」）：完整编辑器里加的图片、引用楼层、@ 到的人
  // 都存在同一份稿里——帖子页的快捷输入框每敲一个字就整份重写的话，这些会被它抹掉
  let base: Record<string, unknown> = {};
  try {
    const raw = localStorage.getItem(key);
    if (raw && raw.startsWith('{')) {
      const o = JSON.parse(raw) as unknown;
      if (o && typeof o === 'object' && !Array.isArray(o)) base = o as Record<string, unknown>;
    }
  } catch { /* 读不出来就从空稿开始 */ }
  base.content = text;
  try {
    localStorage.setItem(key, JSON.stringify(base));
    return true;
  } catch {
    return false; // 存储不可用时丢持久化
  }
}

// ---- R1/WP4-B 统一编辑事务（B1104-01/02/03+BU-03）：v2 草稿模型 ----
// 所有写入口收敛 saveDraftDraft()；attachments（上传产物）随稿持久化
//（B1104-02：上传成功仅 setContent 不落稿——刷新丢引用）。读侧兼容 v1：
// 纯文本/{content}/{title,board,content} → v2。历史 v1 稿首读时无损迁移。
/** 已上传并换到附件编号的图片（批 B「发帖页契约」）：发帖时靠 aid 引用；url 是服务端给的图片地址（可能没有）
 *  批 6 ③：视频也存成一行——kind = 'video'，aid 是 video_aid、picAid 是封面的 pic_aid（没有 kind 的都是图片） */
export interface DraftAttachment {
  opId: string; // 上传操作唯一 id（归属门/乱序去重）
  name: string; // 原文件名（展示）
  aid: string;  // 附件编号（uploadQiNiuPicNew 换来的；发帖内容块里引用的就是它）
  url: string;
  width?: number;
  height?: number;
  kind?: 'image' | 'video';
  picAid?: string;
  durationSec?: number;
}
/** 正文里 @ 到的人（发帖 / 回复的 users 参数用） */
export interface DraftMention {
  uid: string;
  name: string;
}
export interface EditorDraft {
  v: 2;
  content: string;
  title?: string;
  board?: string;
  quotePid?: string | null;
  /** 引用的是谁、说了什么（回复用；只是给编辑器顶部那一行提示用，发出去的只有 quotePid） */
  quote?: { pid: string; name?: string; text?: string } | null;
  /** 选了的分类（threadAdd 的 type_id）；没选 = 不带 */
  typeId?: string;
  mentions?: DraftMention[];
  attachments: DraftAttachment[];
}

function parseDraft(raw: string | null): EditorDraft | null {
  if (raw === null || raw === '') return null;
  try {
    if (!raw.startsWith('{')) {
      // v1 纯文本（ReplyDraft 旧形态）
      return { v: 2, content: raw, attachments: [] };
    }
    const d = JSON.parse(raw) as Record<string, unknown>;
    if (d.v === 2) {
      const mentions = Array.isArray(d.mentions)
        ? d.mentions.filter((m): m is DraftMention => !!m && typeof m === 'object'
          && typeof (m as DraftMention).uid === 'string' && typeof (m as DraftMention).name === 'string')
        : [];
      return {
        v: 2,
        content: typeof d.content === 'string' ? d.content : '',
        title: typeof d.title === 'string' ? d.title : undefined,
        board: typeof d.board === 'string' ? d.board : undefined,
        quotePid: typeof d.quotePid === 'string' ? d.quotePid : null,
        quote: d.quote && typeof d.quote === 'object' && typeof (d.quote as { pid?: unknown }).pid === 'string'
          ? d.quote as { pid: string; name?: string; text?: string } : undefined,
        typeId: typeof d.typeId === 'string' ? d.typeId : undefined,
        mentions,
        // 没有附件编号的旧附件（以前是正文里的 <img> 地址）不发任何东西，留着也用不上——不恢复
        attachments: Array.isArray(d.attachments)
          ? d.attachments.filter((a) => a && typeof (a as DraftAttachment).aid === 'string'
            && (a as DraftAttachment).aid !== '')
          : [],
      };
    }
    // v1 JSON {content}/{title,board,content}
    const content = typeof d.content === 'string' ? d.content : '';
    return {
      v: 2,
      content,
      title: typeof d.title === 'string' ? d.title : undefined,
      board: typeof d.board === 'string' ? d.board : undefined,
      attachments: [],
    };
  } catch {
    return null;
  }
}

export function loadDraft(key: string): EditorDraft {
  return parseDraft(localStorage.getItem(key)) ?? { v: 2, content: '', attachments: [] };
}

/** 返回存没存上（同 saveReplyDraftText）：内存态仍在，只是不持久 */
export function saveDraftDraft(key: string, d: EditorDraft): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(d));
    return true;
  } catch {
    return false; // 存储不可用时丢持久化（内存态仍在）——增强功能静默降级
  }
}

/** 清草稿（发布成功收束用——E31-03 语义：只清「已提交的那份」由调用方核对快照） */
export function clearDraft(key: string): void {
  try { localStorage.removeItem(key); } catch { /* 同上 */ }
}
