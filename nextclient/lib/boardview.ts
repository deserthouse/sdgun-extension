// 板块页的状态裁决（R3-2，账本 U11、U12）。纯函数，便于单测。
// 此前板块页的各块（头卡、分类、排序、状态卡、列表、翻页器）互不感知：
// 无权限的板块同屏出现权限卡、带重试的失败卡、可点的下一页、整排分类与排序、发帖按钮；
// 筛选出空分类时列表区一片空白、翻页器照旧。这里把「什么状态下该显示什么」集中成一处。
import type { Fail, NineState } from './broker';

export interface BoardViewInput {
  list: NineState;
  listFail: Fail | null;
  detail: NineState;
  page: number;
  /** 本页行数（未按分类过滤） */
  rowsOnPage: number;
  /** 按分类过滤后剩的行数 */
  visibleRows: number;
  filterActive: boolean;
  /** 当前没有登录——权限卡上多给一个「去登录」 */
  anonymous: boolean;
  /** 已经探明是最后一页（顺着往后翻翻到了空页） */
  atLastPage: boolean;
}

/** 列表被拒的三种情形，决定这一页留哪一张卡 */
export type DenialKind =
  // 没权限：业务码 1003，或服务器说「无权限」
  | 'permission'
  // 板块级权限门：服务器用「需要登录」的话拒绝，但登录了也进不去（fid54 一类，S0 勘定）
  | 'gate'
  // 业务码 1001：登录就能看
  | 'login';

export interface BoardView {
  /** 列表被拒：整页只留一张说明卡，其余全不显示 */
  denied: boolean;
  /** 「需要登录或额外权限才能查看」这张卡 +「用网页版打开」（没权限 / 权限门） */
  permissionCard: boolean;
  /** 权限卡上多一个「去登录」（没登录的时候——登录了才有机会，不能只给一条网页版的出路） */
  loginEntry: boolean;
  /** 头卡（板块名 / 图标 / 统计 / 发帖） */
  showHead: boolean;
  /** 头卡信息自己没加载出来：一张可重试的卡（列表被拒时不再画，否则同屏两张卡） */
  headNotice: boolean;
  /** 列表自己的状态块（加载中 / 失败 / 离线 /「需要登录后查看」/ 没选分类时的「暂无内容」） */
  listNotice: boolean;
  showFilters: boolean;
  showSort: boolean;
  /** 头卡上的「发帖」 */
  showCompose: boolean;
  /** 选了分类但一行都没有：显示「该分类下暂无帖子」+「查看全部」 */
  filteredEmpty: boolean;
  /** 没选分类、本页一行都没有 */
  unfilteredEmpty: boolean;
  /** 已探明是最后一页：翻页器下面写一句「已经是最后一页了」（R1-3） */
  showNoMore: boolean;
  showPager: boolean;
}

/** 列表请求已有结果（含空结果）；旧数据在后台刷新时也算 */
const SETTLED: NineState[] = ['Data', 'Empty', 'Stale', 'Refreshing'];

/** 这次失败属于哪一种「被拒」——有专门的业务码最好，没有时退回看服务器原话 */
export function denialKind(state: NineState, fail: Fail | null): DenialKind | null {
  if (state === 'PermissionDenied') return 'permission';
  if (state === 'AuthRequired') return 'login';
  if (state !== 'RetryableError') return null;
  const msg = fail?.msg ?? '';
  if (/无权限|没有权限/.test(msg)) return 'permission';
  if (/尚未登录|需要登录/.test(msg)) return 'gate';
  return null;
}

export function boardViewState(i: BoardViewInput): BoardView {
  const kind = denialKind(i.list, i.listFail);
  const denied = kind !== null;
  const permissionCard = kind === 'permission' || kind === 'gate';
  const settled = SETTLED.includes(i.list);
  const filteredEmpty = i.filterActive && settled && i.visibleRows === 0;
  const unfilteredEmpty = !i.filterActive && settled && i.rowsOnPage === 0;
  return {
    denied,
    permissionCard,
    loginEntry: permissionCard && i.anonymous,
    showHead: !denied,
    headNotice: !denied && (i.detail === 'RetryableError' || i.detail === 'PermissionDenied'),
    // 业务码 1001：「需要登录后查看」这张卡由公共状态组件画（带「去登录」）。
    // 没选分类而列表为空时，状态块自己会画「暂无内容」——但只在第一页；翻到后面的空页会自动退回（R1-3）。
    // 选了分类为空则交给下面的筛选空态卡
    listNotice: kind === 'login' || (!denied && (!settled || (unfilteredEmpty && i.page === 1))),
    showFilters: !denied,
    showSort: !denied,
    showCompose: !denied,
    filteredEmpty: !denied && filteredEmpty,
    unfilteredEmpty: !denied && unfilteredEmpty,
    showNoMore: !denied && i.atLastPage,
    // 筛选为空、或第一页就空，翻页器没有意义
    showPager: !denied && settled && !filteredEmpty && !(unfilteredEmpty && i.page === 1),
  };
}
