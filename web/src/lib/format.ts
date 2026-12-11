/** Voucher lưu ×100 → hiển thị kiểu Việt Nam: 640 → "6,4". */
export function fmtVoucher(x100: number | null | undefined): string {
  return ((x100 ?? 0) / 100).toLocaleString('vi-VN', { maximumFractionDigits: 2 });
}

export function fmtSignedVoucher(x100: number): string {
  return `${x100 > 0 ? '+' : ''}${fmtVoucher(x100)}`;
}

export function fmtVnd(n: number | null | undefined): string {
  return `${(n ?? 0).toLocaleString('vi-VN')}đ`;
}

export function fmtNumber(n: number | null | undefined): string {
  return (n ?? 0).toLocaleString('vi-VN');
}

/** "2026-12-10" → "10/12/2026" */
export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

/** "2026-12-10 21:39:00" → "10/12/2026 21:39" */
export function fmtDateTime(s: string | null | undefined): string {
  if (!s) return '';
  return `${fmtDate(s.slice(0, 10))} ${s.slice(11, 16)}`;
}

/** Nhập "1,5" hoặc "1.5" → 150. Trả về null nếu không hợp lệ hoặc quá 2 chữ số thập phân. */
export function parseVoucherInput(s: string): number | null {
  const t = s.trim().replace(',', '.');
  if (!/^-?\d+(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}

export const LEDGER_LABEL: Record<string, string> = {
  IMPORT_EARN: 'Nạp tiền',
  IMPORT_ROLLBACK: 'Hoàn tác import',
  REDEEM: 'Đổi quà',
  REDEEM_REFUND: 'Hoàn voucher',
  ADJUST: 'Điều chỉnh',
};

/** Dòng nhập từ FNet có số voucher âm là lần trừ lại tiền nạp (nạp nhầm, bấm trùng, hoàn tiền). */
export function ledgerLabel(type: string, deltaX100: number): string {
  if (type === 'IMPORT_EARN' && deltaX100 < 0) return 'Trừ lại tiền nạp';
  return LEDGER_LABEL[type] ?? type;
}

export const REDEMPTION_LABEL: Record<string, string> = {
  PENDING: 'Chờ nhận',
  FULFILLED: 'Đã nhận',
  CANCELLED: 'Đã hủy',
  REJECTED: 'Bị từ chối',
};

export const BATCH_LABEL: Record<string, string> = {
  PREVIEW: 'Đang xem trước',
  COMMITTED: 'Đã cộng voucher',
  DISCARDED: 'Đã hủy',
  ROLLED_BACK: 'Đã hoàn tác',
};

export const CATEGORY_ICON: Record<string, string> = {
  'Đồ uống': '🥤',
  'Đồ ăn': '🍜',
  'Giờ chơi': '🎮',
  'Quà tặng': '🎁',
};

export const itemIcon = (category: string) => CATEGORY_ICON[category] ?? '🎁';
