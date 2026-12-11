export interface PlayerMe {
  id: number;
  username: string;
  displayName: string;
  balanceX100: number;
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
}

export interface PlayerSummary {
  username: string;
  displayName: string;
  balanceX100: number;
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
}
