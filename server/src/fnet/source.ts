/**
 * Đọc CSDL MySQL của FNet bằng tài khoản CHỈ ĐỌC (quyền SELECT). Chỉ có câu lệnh SELECT ở đây.
 *
 * Đã đối chiếu với file "Thống kê doanh thu" thật (11/12/2026, 899/899 dòng khớp):
 *   - paymenttb.PaymentType = 4  là "Tiền nạp hội viên" (dòng âm = trừ lại tiền nạp);
 *     11 = quản lý tặng tiền (khuyến mãi, ví dụ thứ Hai), 30 = tiền giờ khách vãng lai: KHÔNG tính.
 *   - Giờ trong file Excel = VoucherTime; VoucherId tăng dần theo thời gian.
 *   - usertb.UserName bị FNet mã hóa nên tên đăng nhập phải học từ file Excel (xem names.ts).
 *   - systemlogtb ghi phiên chơi: UserId + IP máy trạm, EndDate NULL khi đang chơi.
 */
import mysql from 'mysql2/promise';
import type { FnetConfig } from '../config.ts';

export const TOPUP_PAYMENT_TYPE = 4;
/** "Quản lý tặng tiền": ghi chú nhân viên gõ khi tặng nằm ở cột UserNote (Note do FNet tự điền). */
export const GIFT_PAYMENT_TYPE = 11;

export interface FnetGift {
  voucherId: number;
  fnetUserId: number;
  date: string;
  time: string;
  amountVnd: number;
  userNote: string;
}

export interface FnetPayment {
  voucherId: number;
  fnetUserId: number;
  date: string;   // YYYY-MM-DD
  time: string;   // HH:mm:ss
  amountVnd: number;
  machineName: string | null;
}

export interface FnetSource {
  /** Mã giao dịch lớn nhất hiện có (mọi loại). */
  maxVoucherId(): Promise<number>;
  /** Tiền nạp hội viên có VoucherId > afterId, theo thứ tự tăng dần. */
  topupsAfter(afterId: number, limit: number): Promise<FnetPayment[]>;
  /** Tiền nạp hội viên trong khoảng ngày (để học tên từ file Excel). */
  topupsBetween(from: string, to: string): Promise<FnetPayment[]>;
  /** Các lần tặng tiền CÓ ghi chú, VoucherId > afterId, theo thứ tự tăng dần (để tự xác nhận thưởng vòng quay). */
  giftsAfter(afterId: number, limit: number): Promise<FnetGift[]>;
  /** UserId đang chơi trên máy trạm có IP này (null nếu máy chưa đăng nhập FNet). */
  userAtIp(ip: string): Promise<number | null>;
  close(): Promise<void>;
}

const pad = (n: number) => String(n).padStart(2, '0');

function toDate(v: unknown): string {
  if (v instanceof Date) return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  return String(v).slice(0, 10);
}

function toPayment(r: Record<string, unknown>): FnetPayment {
  return {
    voucherId: Number(r.VoucherId),
    fnetUserId: Number(r.UserId),
    date: toDate(r.VoucherDate),
    time: String(r.VoucherTime).slice(0, 8),
    amountVnd: Math.round(Number(r.Amount)),
    machineName: r.MachineName ? String(r.MachineName) : null,
  };
}

const PAYMENT_COLUMNS = 'VoucherId, UserId, VoucherDate, VoucherTime, Amount, MachineName';

export function createMysqlSource(cfg: FnetConfig): FnetSource {
  const pool = mysql.createPool({
    host: cfg.host,
    port: cfg.port,
    user: cfg.user,
    password: cfg.password,
    database: cfg.database,
    connectionLimit: 2,
    connectTimeout: 5000,
    // Ngày giờ của FNet là giờ máy (Việt Nam); trả về dạng chuỗi để không bị đổi múi giờ.
    dateStrings: true,
    decimalNumbers: true,
  });
  const select = async (sql: string, params: unknown[]) => {
    const [rows] = await pool.query(sql, params);
    return rows as Record<string, unknown>[];
  };
  return {
    async maxVoucherId() {
      const rows = await select('SELECT COALESCE(MAX(VoucherId), 0) AS id FROM paymenttb', []);
      return Number(rows[0]?.id ?? 0);
    },
    async topupsAfter(afterId, limit) {
      const rows = await select(
        `SELECT ${PAYMENT_COLUMNS} FROM paymenttb WHERE VoucherId > ? AND PaymentType = ? ORDER BY VoucherId LIMIT ?`,
        [afterId, TOPUP_PAYMENT_TYPE, limit],
      );
      return rows.map(toPayment);
    },
    async topupsBetween(from, to) {
      const rows = await select(
        `SELECT ${PAYMENT_COLUMNS} FROM paymenttb WHERE VoucherDate BETWEEN ? AND ? AND PaymentType = ? ORDER BY VoucherId`,
        [from, to, TOPUP_PAYMENT_TYPE],
      );
      return rows.map(toPayment);
    },
    async giftsAfter(afterId, limit) {
      const rows = await select(
        `SELECT VoucherId, UserId, VoucherDate, VoucherTime, Amount, UserNote FROM paymenttb
         WHERE VoucherId > ? AND PaymentType = ? AND UserNote IS NOT NULL AND UserNote <> '' ORDER BY VoucherId LIMIT ?`,
        [afterId, GIFT_PAYMENT_TYPE, limit],
      );
      return rows.map((r) => ({
        voucherId: Number(r.VoucherId),
        fnetUserId: Number(r.UserId),
        date: toDate(r.VoucherDate),
        time: String(r.VoucherTime).slice(0, 8),
        amountVnd: Math.round(Number(r.Amount)),
        userNote: String(r.UserNote ?? ''),
      }));
    },
    async userAtIp(ip) {
      // Dòng mới nhất của máy này: đang có người chơi (UserId, chưa kết thúc) hay máy đang trống.
      const rows = await select(
        `SELECT UserId, Status, EndDate FROM systemlogtb
         WHERE IPAddress = ? AND EnterDate >= CURDATE() - INTERVAL 1 DAY
         ORDER BY SystemLogId DESC LIMIT 1`,
        [ip],
      );
      const r = rows[0];
      if (!r || r.UserId === null || r.EndDate !== null) return null;
      const status = Number(r.Status);
      return status === 3 || status === 4 ? Number(r.UserId) : null;
    },
    async close() {
      await pool.end();
    },
  };
}
