/**
 * Tính voucher — hàm thuần, không đụng CSDL.
 * Voucher tính lẻ: lưu số nguyên đơn vị 0,01 voucher (×100), làm tròn xuống.
 * Với 10.000đ/voucher: 1.000đ → 10 (0,1 voucher); 14.000đ → 140 (1,4 voucher).
 */
export function vndToX100(amountVnd: number, vndPerVoucher: number): number {
  return Math.floor((amountVnd * 100) / vndPerVoucher);
}

/** Số tiền cần nạp thêm để có đủ `missingX100` voucher (làm tròn lên). */
export function x100ToVnd(missingX100: number, vndPerVoucher: number): number {
  return Math.ceil((missingX100 * vndPerVoucher) / 100);
}

export interface CreditInputRow {
  username: string;
  usernameRaw: string;
  date: string;
  amountVnd: number;
}

export interface CreditLine {
  date: string;
  /** Tiền nạp ròng trong ngày (đã trừ các dòng trừ lại tiền). Âm nếu ngày đó chỉ có trừ lại. */
  amountVnd: number;
  /** Số lần nạp thực: không tính lần nạp đã bị trừ lại đúng bằng số tiền đó. */
  topupCount: number;
  /** Số dòng trừ lại tiền nạp (số tiền âm) trong ngày. */
  reversalCount: number;
  deltaX100: number;
}

export interface PlayerCredit {
  username: string;
  displayName: string;
  amountVnd: number;
  topupCount: number;
  reversalCount: number;
  deltaX100: number;
  /** Mỗi ngày một dòng, để báo cáo theo ngày luôn chính xác. */
  lines: CreditLine[];
}

/** Quy đổi tiền ròng ra voucher, đối xứng hai chiều: trừ lại 15.000đ thì mất đúng 1,5 voucher. */
function signedX100(amountVnd: number, vndPerVoucher: number): number {
  const x = vndToX100(Math.abs(amountVnd), vndPerVoucher);
  return amountVnd < 0 ? -x : x;
}

/**
 * Gộp các dòng hợp lệ theo (người chơi, ngày) rồi quy đổi ra voucher.
 *
 * FNet ghi "trừ lại tiền nạp" (nạp nhầm tài khoản, bấm trùng, hoàn tiền) thành một dòng "Tiền nạp hội viên"
 * có số tiền âm. Vì vậy voucher được tính trên tiền nạp RÒNG của mỗi người trong ngày. Ngày nào ròng = 0
 * (nạp rồi trừ lại hết) thì không tạo dòng nào; người chơi không còn dòng nào thì không có trong kết quả.
 */
export function planCredits(rows: CreditInputRow[], vndPerVoucher: number): PlayerCredit[] {
  type Day = { amount: number; positives: number[]; negatives: number[] };
  const users = new Map<string, { displayName: string; byDate: Map<string, Day> }>();
  for (const r of rows) {
    let u = users.get(r.username);
    if (!u) {
      u = { displayName: r.usernameRaw || r.username, byDate: new Map() };
      users.set(r.username, u);
    }
    const d = u.byDate.get(r.date) ?? { amount: 0, positives: [], negatives: [] };
    d.amount += r.amountVnd;
    if (r.amountVnd >= 0) d.positives.push(r.amountVnd);
    else d.negatives.push(-r.amountVnd);
    u.byDate.set(r.date, d);
  }

  const out: PlayerCredit[] = [];
  for (const [username, u] of users) {
    const lines: CreditLine[] = [...u.byDate.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .filter(([, d]) => d.amount !== 0)
      .map(([date, d]) => {
        // Lần nạp bị trừ lại đúng bằng số tiền đó coi như chưa từng nạp.
        const remaining = [...d.positives];
        for (const n of d.negatives) {
          const i = remaining.indexOf(n);
          if (i >= 0) remaining.splice(i, 1);
        }
        return {
          date,
          amountVnd: d.amount,
          topupCount: remaining.length,
          reversalCount: d.negatives.length,
          deltaX100: signedX100(d.amount, vndPerVoucher),
        };
      });
    if (!lines.length) continue;
    out.push({
      username,
      displayName: u.displayName,
      amountVnd: lines.reduce((s, l) => s + l.amountVnd, 0),
      topupCount: lines.reduce((s, l) => s + l.topupCount, 0),
      reversalCount: lines.reduce((s, l) => s + l.reversalCount, 0),
      deltaX100: lines.reduce((s, l) => s + l.deltaX100, 0),
      lines,
    });
  }
  return out.sort((a, b) => a.username.localeCompare(b.username));
}

export interface SettledLine extends CreditLine {
  /** Phần voucher lẽ ra phải trừ nhưng không trừ được vì số dư không đủ (luôn ≥ 0). */
  uncollectedX100: number;
}

/**
 * Áp các dòng theo thứ tự ngày lên số dư hiện có. Dòng trừ (khi trừ lại tiền của ngày đã import trước đó)
 * không bao giờ làm số dư âm: phần thiếu được ghi lại để admin xem và tự điều chỉnh nếu cần.
 */
export function settleLines(lines: CreditLine[], balanceBeforeX100: number): { lines: SettledLine[]; uncollectedX100: number } {
  let balance = balanceBeforeX100;
  let uncollected = 0;
  const settled = lines.map((l) => {
    let delta = l.deltaX100;
    let short = 0;
    if (delta < 0 && balance + delta < 0) {
      short = -(balance + delta);
      delta = -Math.max(balance, 0);
    }
    balance += delta;
    uncollected += short;
    return { ...l, deltaX100: delta, uncollectedX100: short };
  });
  return { lines: settled, uncollectedX100: uncollected };
}
