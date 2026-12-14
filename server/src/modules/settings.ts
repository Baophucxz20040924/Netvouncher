import { z } from 'zod';
import { all, run, tx, type DB } from '../db/connection.ts';
import { badRequest } from '../lib/errors.ts';
import { nowVN } from '../lib/time.ts';

export interface Settings {
  /** Số tiền (VND) cho 1 voucher. Voucher tính lẻ tới 0,01. */
  vndPerVoucher: number;
  /** Chỉ các nguồn thu này được tính voucher (so sánh không phân biệt hoa thường). */
  eligibleSources: string[];
  /** Nguồn thu hoặc phương thức chứa từ khóa này bị coi là tiền tặng và không tính. */
  bonusKeywords: string[];
  /** Regex tên máy của khách vãng lai. */
  walkinPattern: string;
  defaultPassword: string;
  forcePasswordChange: boolean;
  maxPendingRedemptions: number;
  shopOpen: boolean;
  cafeName: string;
  announcement: string;
  categories: string[];
  /**
   * Thứ trong tuần KHÔNG cộng voucher (0 = Chủ nhật, 1 = thứ Hai … 6 = thứ Bảy): ngày quán đã tặng tiền nạp x2.
   * Tiền nạp ngày đó vẫn được ghi nhận, chỉ không quy ra voucher. Áp dụng khi đọc trực tiếp FNet.
   */
  noVoucherWeekdays: number[];
  /** Vòng quay may mắn. */
  wheelEnabled: boolean;
  /** Số voucher (×100) cho mỗi lượt quay. */
  wheelCostX100: number;
  wheelPrizes: WheelPrize[];
}

export type WheelPrizeKind = 'NONE' | 'CREDIT' | 'ITEM';

export interface WheelPrize {
  /** Mã cố định của ô trên vòng quay. */
  id: string;
  label: string;
  /** NONE = không trúng; CREDIT = nạp tiền vào tài khoản FNet; ITEM = quà tại quầy. */
  kind: WheelPrizeKind;
  /** CREDIT: số tiền nạp; ITEM: giá vốn ước tính (để tính chi phí). */
  valueVnd: number;
  /** Trọng số: tỉ lệ trúng = weight / tổng weight. */
  weight: number;
}

/** Kỳ vọng ≈ 2.620đ chi phí mỗi lượt (5 voucher ≈ 50.000đ tiền nạp), trúng 55%. */
export const DEFAULT_WHEEL_PRIZES: WheelPrize[] = [
  { id: 'credit-2k', label: '2.000đ vào tài khoản', kind: 'CREDIT', valueVnd: 2000, weight: 20 },
  { id: 'none-1', label: 'Chúc bạn may mắn lần sau', kind: 'NONE', valueVnd: 0, weight: 45 },
  { id: 'sting', label: 'Sting vàng', kind: 'ITEM', valueVnd: 9000, weight: 8 },
  { id: 'credit-5k', label: '5.000đ vào tài khoản', kind: 'CREDIT', valueVnd: 5000, weight: 12 },
  { id: 'water', label: 'Nước suối', kind: 'ITEM', valueVnd: 4000, weight: 10 },
  { id: 'credit-10k', label: '10.000đ vào tài khoản', kind: 'CREDIT', valueVnd: 10000, weight: 5 },
];

export const DEFAULT_SETTINGS: Settings = {
  vndPerVoucher: 10000,
  eligibleSources: ['Tiền nạp hội viên'],
  bonusKeywords: ['tặng', 'khuyến mãi', 'khuyến mại', 'km', 'thưởng', 'bonus'],
  walkinPattern: '^MAY-\\d+$',
  defaultPassword: '1',
  forcePasswordChange: true,
  maxPendingRedemptions: 3,
  shopOpen: true,
  cafeName: 'Net Voucher',
  announcement: '',
  categories: ['Đồ uống', 'Đồ ăn', 'Giờ chơi', 'Quà tặng'],
  noVoucherWeekdays: [1],
  wheelEnabled: true,
  wheelCostX100: 500,
  wheelPrizes: DEFAULT_WHEEL_PRIZES,
};

const wheelPrizeSchema = z
  .object({
    id: z.string().trim().min(1).max(40),
    label: z.string().trim().min(1).max(60),
    kind: z.enum(['NONE', 'CREDIT', 'ITEM']),
    valueVnd: z.number().int().min(0).max(1_000_000),
    weight: z.number().int().min(0).max(10_000),
  })
  .strict();

const stringList = z.array(z.string().trim().min(1).max(100)).max(50);

export const settingsPatchSchema = z
  .object({
    vndPerVoucher: z.number().int().min(100).max(10_000_000),
    eligibleSources: stringList.min(1, 'Cần ít nhất một nguồn thu được tính'),
    bonusKeywords: stringList,
    walkinPattern: z
      .string()
      .max(200)
      .refine((p) => {
        try {
          new RegExp(p, 'i');
          return true;
        } catch {
          return false;
        }
      }, 'Mẫu tên máy không phải biểu thức chính quy hợp lệ'),
    defaultPassword: z.string().min(1).max(64),
    forcePasswordChange: z.boolean(),
    maxPendingRedemptions: z.number().int().min(1).max(50),
    noVoucherWeekdays: z.array(z.number().int().min(0).max(6)).max(7),
    shopOpen: z.boolean(),
    cafeName: z.string().trim().min(1).max(100),
    announcement: z.string().max(1000),
    categories: stringList,
    wheelEnabled: z.boolean(),
    wheelCostX100: z.number().int().min(10).max(100_000),
    wheelPrizes: z
      .array(wheelPrizeSchema)
      .min(2, 'Vòng quay cần ít nhất 2 ô')
      .max(12, 'Vòng quay tối đa 12 ô')
      .refine((ps) => new Set(ps.map((p) => p.id)).size === ps.length, 'Mã ô bị trùng')
      .refine((ps) => ps.some((p) => p.weight > 0), 'Cần ít nhất một ô có tỉ lệ lớn hơn 0'),
  })
  .partial()
  .strict();

export function getSettings(db: DB): Settings {
  const rows = all<{ key: string; value: string }>(db, 'SELECT key, value FROM settings');
  const out: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const r of rows) {
    if (r.key in DEFAULT_SETTINGS) {
      try {
        out[r.key] = JSON.parse(r.value);
      } catch {
        /* bỏ qua giá trị hỏng, dùng mặc định */
      }
    }
  }
  return out as unknown as Settings;
}

export function updateSettings(db: DB, patch: Partial<Settings>, actorId: number | null): Settings {
  const result = settingsPatchSchema.safeParse(patch);
  if (!result.success) {
    const issue = result.error.issues[0];
    const where = issue?.path.length ? ` (${issue.path.join('.')})` : '';
    throw badRequest(`Cài đặt không hợp lệ${where}: ${issue?.message ?? ''}`.trim(), 'VALIDATION_ERROR');
  }
  const parsed = result.data;
  tx(db, () => {
    for (const [key, value] of Object.entries(parsed)) {
      run(
        db,
        `INSERT INTO settings(key, value, updated_by, updated_at) VALUES (:key, :value, :by, :at)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
        { key, value: JSON.stringify(value), by: actorId, at: nowVN() },
      );
    }
  });
  return getSettings(db);
}
