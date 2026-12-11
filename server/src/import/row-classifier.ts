import type { Settings } from '../modules/settings.ts';
import { containsKeyword, normKey } from '../lib/text.ts';

export type RowResult =
  | 'COUNTED'
  | 'SKIPPED_SOURCE'
  | 'SKIPPED_BONUS'
  | 'SKIPPED_WALKIN'
  | 'SKIPPED_INVALID'
  | 'SKIPPED_DUPLICATE';

export const RESULT_LABEL: Record<RowResult, string> = {
  COUNTED: 'Được tính',
  SKIPPED_SOURCE: 'Nguồn thu không tính',
  SKIPPED_BONUS: 'Tiền tặng / khuyến mãi',
  SKIPPED_WALKIN: 'Khách vãng lai',
  SKIPPED_INVALID: 'Dữ liệu lỗi',
  SKIPPED_DUPLICATE: 'Đã tính trước đó',
};

export interface ClassifyInput {
  username: string;
  source: string;
  method: string;
  parseError: string | null;
  fingerprint: string | null;
}

export interface Classification {
  result: RowResult;
  reason: string | null;
}

/**
 * Quy tắc SPEC §4.3. Thứ tự kiểm tra: tiền tặng → nguồn thu → khách vãng lai → lỗi dữ liệu → trùng.
 * Chỉ tiền nạp thật ("Tiền nạp hội viên") mới được tính; tiền tặng không bao giờ được tính.
 */
export function makeClassifier(s: Settings) {
  const eligible = new Set(s.eligibleSources.map(normKey));
  let walkin: RegExp | null = null;
  try {
    walkin = new RegExp(s.walkinPattern, 'i');
  } catch {
    walkin = null;
  }

  return (r: ClassifyInput, isDuplicate: (fingerprint: string) => boolean): Classification => {
    const bonus = s.bonusKeywords.find((k) => containsKeyword(r.source, k) || containsKeyword(r.method, k));
    if (bonus) return { result: 'SKIPPED_BONUS', reason: `Tiền tặng / khuyến mãi (từ khóa "${bonus}") — không tính voucher` };
    if (!eligible.has(normKey(r.source))) {
      return {
        result: 'SKIPPED_SOURCE',
        reason: r.source ? `Nguồn thu "${r.source}" không được tính voucher` : 'Không có nguồn thu',
      };
    }
    if (walkin && r.username && walkin.test(r.username)) {
      return { result: 'SKIPPED_WALKIN', reason: 'Tên máy của khách vãng lai, không phải tài khoản hội viên' };
    }
    if (r.parseError) return { result: 'SKIPPED_INVALID', reason: r.parseError };
    if (r.fingerprint && isDuplicate(r.fingerprint)) {
      return { result: 'SKIPPED_DUPLICATE', reason: 'Giao dịch này đã được tính ở một lần import trước' };
    }
    return { result: 'COUNTED', reason: null };
  };
}
