export interface PlayerMe {
  id: number;
  username: string;
  displayName: string;
  balanceX100: number;
  /** false = hội viên FNet chưa biết tên đăng nhập (tên tạm #UserId). */
  nameConfirmed: boolean;
  /** Đăng nhập tự động theo máy trạm (không dùng mật khẩu). */
  viaMachine: boolean;
  mustChangePassword: boolean;
}

export interface StaffMe {
  id: number;
  username: string;
  displayName: string;
  role: 'ADMIN' | 'STAFF';
  mustChangePassword: boolean;
}

export interface ShopItem {
  id: number;
  name: string;
  description: string;
  imagePath: string | null;
  category: string;
  priceX100: number;
  stock: number | null;
}

export interface AdminShopItem extends ShopItem {
  isActive: number;
  sortOrder: number;
  updatedAt: string;
  redeemedCount: number;
  /** > 0: quà giờ chơi, mỗi phần nạp bao nhiêu đồng vào tài khoản FNet. */
  creditVnd: number;
}

export interface Paged<T> {
  items: T[];
  total: number;
  page?: number;
  pageSize?: number;
}

export interface LedgerItem {
  id: number;
  type: string;
  deltaX100: number;
  balanceAfterX100: number;
  amountVnd: number | null;
  topupCount: number | null;
  businessDate: string | null;
  batchId?: number | null;
  note: string | null;
  actorName?: string | null;
  actorType?: string;
  createdAt: string;
}

export interface Redemption {
  id: number;
  code: string;
  playerId: number;
  username: string;
  itemId: number;
  itemName: string;
  unitPriceX100: number;
  quantity: number;
  totalX100: number;
  status: 'PENDING' | 'FULFILLED' | 'CANCELLED' | 'REJECTED';
  reason: string | null;
  createdAt: string;
  handledAt: string | null;
  handledByName: string | null;
  imagePath: string | null;
  /** > 0: quà giờ chơi, số tiền quầy phải tặng trên FNet (ghi chú mã DV); tự xác nhận, không bấm tay. */
  creditVnd: number;
  /** Tổng tiền đã tặng trên FNet có ghi chú mã đơn này (cộng dồn các lần). */
  givenVnd: number;
  fnetVoucherId: number | null;
  /** UserId trên FNet của khách, ví dụ "71" hoặc "120, 845". */
  fnetUserIds: string | null;
}

export interface PlayerSummary {
  username: string;
  displayName: string;
  balanceX100: number;
  nameConfirmed: boolean;
  /** Voucher cộng ngay khi nạp (đọc trực tiếp FNet). */
  liveCredit: boolean;
  lifetimeTopupVnd: number;
  lifetimeVouchersX100: number;
  vndPerVoucher: number;
  cafeName: string;
  announcement: string;
  shopOpen: boolean;
  pendingRedemptions: number;
  lastCredit: { businessDate: string; amountVnd: number; deltaX100: number; topupCount: number } | null;
  affordable: ShopItem[];
  next: Array<ShopItem & { missingX100: number; missingVnd: number }>;
}

export interface BatchView {
  id: number;
  fileName: string;
  status: 'PREVIEW' | 'COMMITTED' | 'DISCARDED' | 'ROLLED_BACK';
  dateFrom: string | null;
  dateTo: string | null;
  rowsTotal: number;
  rowsCounted: number;
  rowsSkipped: number;
  totalVnd: number;
  totalVouchersX100: number;
  playersCredited: number;
  playersCreated: number;
  uploadedAt: string;
  uploadedByName: string | null;
  committedAt: string | null;
  committedByName: string | null;
  rolledBackAt: string | null;
  rolledBackByName: string | null;
  rollbackReason: string | null;
}

export interface ImportSummary {
  batch: BatchView;
  dates: string[];
  totals: { rows: number; counted: number; skipped: number; vnd: number; vouchersX100: number; playersCredited: number; playersCreated: number };
  byResult: Array<{ result: string; label: string; rows: number; vnd: number }>;
  sources: Array<{ source: string; rows: number; vnd: number; counted: number }>;
  methods: Array<{ method: string; rows: number; vnd: number; counted: number }>;
  players: Array<{
    playerId: number | null;
    username: string;
    displayName: string;
    isNew: boolean;
    topupCount: number;
    reversalCount: number;
    amountVnd: number;
    balanceBeforeX100: number;
    deltaX100: number;
    balanceAfterX100: number;
    uncollectedX100: number;
  }>;
  skippedRows: Array<{
    rowNumber: number;
    username: string;
    date: string | null;
    time: string | null;
    source: string;
    amountVnd: number | null;
    method: string;
    result: string;
    resultLabel: string;
    reason: string | null;
  }>;
  warnings: string[];
}

export interface DailyRow {
  date: string;
  topupVnd: number;
  vouchersX100: number;
  playersCredited: number;
  newPlayers: number;
  redeemedX100: number;
  redemptions: number;
}

export interface AdminPlayer {
  id: number;
  username: string;
  displayName: string;
  status: 'ACTIVE' | 'LOCKED';
  balanceX100: number;
  lifetimeTopupVnd: number;
  lifetimeVouchersX100: number;
  createdVia: string;
  createdAt: string;
  lastLoginAt: string | null;
  usesDefaultPassword: number;
  mustChangePassword: number;
  /** 0 = chưa xác nhận tên (tên tạm #UserId FNet). */
  nameConfirmed: number;
  /** Các UserId trên FNet gắn với tài khoản này, ví dụ "1624" hoặc "120, 845". */
  fnetUserIds: string | null;
}

export interface Settings {
  vndPerVoucher: number;
  eligibleSources: string[];
  bonusKeywords: string[];
  walkinPattern: string;
  defaultPassword: string;
  forcePasswordChange: boolean;
  maxPendingRedemptions: number;
  shopOpen: boolean;
  cafeName: string;
  announcement: string;
  categories: string[];
  /** Thứ không cộng voucher: 0 = Chủ nhật, 1 = thứ Hai … 6 = thứ Bảy. */
  noVoucherWeekdays: number[];
  wheelEnabled: boolean;
  wheelCostX100: number;
  wheelPrizes: WheelPrize[];
}

export type WheelPrizeKind = 'NONE' | 'CREDIT' | 'ITEM';

export interface WheelPrize {
  id: string;
  label: string;
  kind: WheelPrizeKind;
  /** CREDIT: số tiền nạp vào tài khoản; ITEM: giá vốn ước tính. */
  valueVnd: number;
  weight: number;
}

export interface WheelSpin {
  id: number;
  code: string;
  playerId: number;
  username: string;
  costX100: number;
  prizeId: string;
  prizeLabel: string;
  prizeKind: WheelPrizeKind;
  prizeValueVnd: number;
  status: 'NONE' | 'PENDING' | 'FULFILLED';
  createdAt: string;
  handledAt: string | null;
  handledByName: string | null;
  /** Giao dịch tặng tiền trên FNet đã tự xác nhận lượt này. */
  fnetVoucherId: number | null;
  /** Tổng tiền đã tặng trên FNet có ghi chú mã này (cộng dồn các lần). */
  givenVnd: number;
  /** UserId trên FNet của khách, ví dụ "71" hoặc "120, 845". */
  fnetUserIds: string | null;
}

export interface WheelInfo {
  enabled: boolean;
  costX100: number;
  prizes: Array<Pick<WheelPrize, 'id' | 'label' | 'kind'>>;
  recent: WheelSpin[];
}

export interface WheelStats {
  spins: number;
  spentX100: number;
  wins: number;
  pending: number;
  prizeCostVnd: number;
}

export interface FnetUnconfirmed {
  id: number;
  username: string;
  balanceX100: number;
  createdAt: string;
  fnetUserIds: number[];
  /** Những ngày có nạp tiền: xuất file Thống kê doanh thu của các ngày này để hệ thống nhận tên. */
  topupDates: string[];
  lastMachine: string | null;
}

export interface FnetStatus {
  enabled: boolean;
  cursor?: string | null;
  lastOkAt?: string | null;
  lastError?: string | null;
  lastErrorAt?: string | null;
  todayTopups?: number;
  todayVnd?: number;
  unconfirmed?: FnetUnconfirmed[];
}

export interface FnetNamesResult {
  fileName: string;
  dateFrom: string;
  dateTo: string;
  rowsUsed: number;
  usersMatched: number;
  unmatchedCount: number;
  unmatchedRows: Array<{ rowNumber: number; username: string; date: string | null; time: string | null; amountVnd: number | null }>;
  conflicts: Array<{ fnetUserId: number; usernames: string[] }>;
  created: number;
  named: number;
  linked: number;
  merged: number;
  unchanged: number;
  mismatched: Array<{ fnetUserId: number; current: string; fromFile: string }>;
  unconfirmed: FnetUnconfirmed[];
}
