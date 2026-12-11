import { createHash } from 'node:crypto';
import * as XLSX from 'xlsx';
import { badRequest } from '../lib/errors.ts';
import { normKey, normText, normUsername } from '../lib/text.ts';

export interface ParsedRow {
  /** Số dòng trong Excel (bắt đầu từ 1), để admin đối chiếu. */
  rowNumber: number;
  usernameRaw: string;
  /** Tên đã chuẩn hóa (chữ HOA) để so khớp tài khoản. */
  username: string;
  /** YYYY-MM-DD */
  date: string | null;
  /** HH:mm:ss */
  time: string | null;
  source: string;
  amountVnd: number | null;
  method: string;
  staff: string;
  /** Lỗi đọc dữ liệu của dòng; NULL nếu đọc được đầy đủ. */
  parseError: string | null;
  fingerprint: string | null;
}

export interface ParseResult {
  sheetName: string;
  headerRow: number;
  rows: ParsedRow[];
}

const FIELDS = {
  username: ['người dùng', 'tài khoản', 'tên đăng nhập', 'username', 'user'],
  date: ['ngày'],
  time: ['thời điểm', 'giờ', 'thời gian'],
  source: ['nguồn thu'],
  amount: ['số tiền'],
  method: ['phương thức', 'hình thức'],
  staff: ['nhân viên'],
} as const;
type Field = keyof typeof FIELDS;
const FIELD_NAMES = Object.keys(FIELDS) as Field[];
const REQUIRED: Field[] = ['username', 'date', 'time', 'source', 'amount'];
const LABEL: Record<Field, string> = {
  username: 'Người dùng',
  date: 'Ngày',
  time: 'Thời điểm',
  source: 'Nguồn thu',
  amount: 'Số tiền',
  method: 'Phương thức',
  staff: 'Nhân viên',
};

type Cell = XLSX.CellObject | undefined;

const pad = (n: number) => String(n).padStart(2, '0');

function isoDate(y: number, m: number, d: number): string | null {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

function parseDate(cell: Cell): string | null {
  if (!cell) return null;
  if (cell.t === 'n' && typeof cell.v === 'number') {
    const d = XLSX.SSF.parse_date_code(cell.v);
    return d ? isoDate(d.y, d.m, d.d) : null;
  }
  const s = normText(cell.v);
  let m = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})/);
  if (m) return isoDate(Number(m[3]), Number(m[2]), Number(m[1]));
  m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return isoDate(Number(m[1]), Number(m[2]), Number(m[3]));
  return null;
}

function parseTime(cell: Cell): string | null {
  if (!cell) return null;
  if (cell.t === 'n' && typeof cell.v === 'number') {
    const secs = Math.round((cell.v % 1) * 86400) % 86400;
    return `${pad(Math.floor(secs / 3600))}:${pad(Math.floor((secs % 3600) / 60))}:${pad(secs % 60)}`;
  }
  const m = normText(cell.v).match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  const [h, mi, s] = [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)];
  if (h > 23 || mi > 59 || s > 59) return null;
  return `${pad(h)}:${pad(mi)}:${pad(s)}`;
}

/** VND là số nguyên: "27.000", "27,000", "27.000đ" đều là 27000. */
function parseAmount(cell: Cell): number | null {
  if (!cell || cell.v === undefined || cell.v === null) return null;
  if (cell.t === 'n' && typeof cell.v === 'number') return Number.isFinite(cell.v) ? Math.round(cell.v) : null;
  const s = normText(cell.v);
  const digits = s.replace(/[^\d]/g, '');
  if (!digits) return null;
  const n = Number.parseInt(digits, 10);
  return /^-|^\(.*\)$/.test(s) ? -n : n;
}

/**
 * Tên người dùng luôn phải là chữ. Nếu Excel lưu dạng số thì thử lấy chuỗi hiển thị (giữ số 0 đầu);
 * nếu trông như số điện thoại đã mất số 0 (9 chữ số) thì báo lỗi thay vì đoán.
 */
function parseUsername(cell: Cell): { text: string; error: string | null } {
  if (!cell || cell.v === undefined || cell.v === null) return { text: '', error: 'Thiếu tên người dùng' };
  if (cell.t === 'n') {
    const shown = normText(cell.w);
    if (/^0\d+$/.test(shown)) return { text: shown, error: null };
    const s = String(cell.v);
    if (/^[1-9]\d{8}$/.test(s)) {
      return {
        text: s,
        error: `Tên người dùng "${s}" đang ở dạng số trong Excel, có thể đã mất số 0 ở đầu — kiểm tra lại trên FNet`,
      };
    }
    return { text: s, error: null };
  }
  const text = normText(cell.v);
  return { text, error: text ? null : 'Thiếu tên người dùng' };
}

function cellText(cell: Cell): string {
  return cell ? normText(cell.v) : '';
}

export function sha256(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

/**
 * Dấu vân tay của giao dịch để chống cộng trùng giữa các lần import.
 * Các dòng giống hệt nhau trong cùng file được đánh số thứ tự lặp (#1, #2…) nên vẫn được tính đủ.
 */
export function assignFingerprints(rows: ParsedRow[]): void {
  const seen = new Map<string, number>();
  for (const r of rows) {
    if (!r.username || !r.date || r.amountVnd === null) {
      r.fingerprint = null;
      continue;
    }
    const base = [r.username, r.date, r.time ?? '', normKey(r.source), r.amountVnd, normKey(r.method), normKey(r.staff)].join('|');
    const k = (seen.get(base) ?? 0) + 1;
    seen.set(base, k);
    r.fingerprint = sha256(`${base}#${k}`);
  }
}

export function parseRevenueFile(buf: Buffer): ParseResult {
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(buf, { type: 'buffer', cellDates: false, dense: false });
  } catch {
    throw badRequest('Không đọc được file. Hãy chọn file Excel (.xlsx hoặc .xls) "Thống kê doanh thu" xuất từ FNet.', 'BAD_FILE');
  }
  const sheetName = wb.SheetNames.find((n) => normKey(n) === 'revenue') ?? wb.SheetNames[0];
  const ws = sheetName ? wb.Sheets[sheetName] : undefined;
  if (!ws || !ws['!ref']) throw badRequest('File Excel không có dữ liệu.', 'EMPTY_FILE');

  const range = XLSX.utils.decode_range(ws['!ref']);
  const at = (r: number, c: number): Cell => ws[XLSX.utils.encode_cell({ r, c })] as Cell;

  // Dò dòng tiêu đề trong 20 dòng đầu, ánh xạ cột theo tên (không dựa vào vị trí).
  let header: { row: number; map: Partial<Record<Field, number>> } | null = null;
  let best: Partial<Record<Field, number>> = {};
  for (let r = range.s.r; r <= Math.min(range.e.r, range.s.r + 19); r++) {
    const map: Partial<Record<Field, number>> = {};
    for (let c = range.s.c; c <= range.e.c; c++) {
      const key = normKey(at(r, c)?.v);
      for (const f of FIELD_NAMES) {
        if (map[f] === undefined && (FIELDS[f] as readonly string[]).includes(key)) map[f] = c;
      }
    }
    if (REQUIRED.every((f) => map[f] !== undefined)) {
      header = { row: r, map };
      break;
    }
    if (Object.keys(map).length > Object.keys(best).length) best = map;
  }
  if (!header) {
    const missing = REQUIRED.filter((f) => best[f] === undefined).map((f) => LABEL[f]);
    throw badRequest(
      `File thiếu cột: ${missing.join(', ')}. Hãy dùng file "Thống kê doanh thu" xuất từ FNet.`,
      'MISSING_COLUMNS',
      { missing },
    );
  }

  const { map } = header;
  const get = (r: number, f: Field): Cell => (map[f] === undefined ? undefined : at(r, map[f]!));
  const rows: ParsedRow[] = [];

  for (let r = header.row + 1; r <= range.e.r; r++) {
    const keyCells = [get(r, 'username'), get(r, 'date'), get(r, 'source'), get(r, 'amount')];
    if (keyCells.every((c) => cellText(c) === '')) continue; // dòng trống
    const user = parseUsername(get(r, 'username'));
    const date = parseDate(get(r, 'date'));
    if (normKey(user.text).startsWith('tổng') && !date) continue; // dòng tổng cộng

    const errors: string[] = [];
    if (user.error) errors.push(user.error);
    if (!date) errors.push(`Ngày không hợp lệ: "${cellText(get(r, 'date'))}"`);
    const amount = parseAmount(get(r, 'amount'));
    // Số tiền âm là hợp lệ: FNet ghi việc trừ lại tiền nạp (nạp nhầm, bấm trùng, hoàn tiền) bằng số âm.
    if (amount === null) errors.push('Không đọc được số tiền');
    else if (amount === 0) errors.push('Số tiền bằng 0');

    rows.push({
      rowNumber: r + 1,
      usernameRaw: user.text,
      username: normUsername(user.text),
      date,
      time: parseTime(get(r, 'time')),
      source: cellText(get(r, 'source')),
      amountVnd: amount,
      method: cellText(get(r, 'method')),
      staff: cellText(get(r, 'staff')),
      parseError: errors.length ? errors.join('; ') : null,
      fingerprint: null,
    });
  }

  assignFingerprints(rows);
  return { sheetName: sheetName!, headerRow: header.row + 1, rows };
}
