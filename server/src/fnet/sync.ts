/**
 * Đọc tiền nạp mới từ FNet và cộng voucher ngay (không cần import file cuối ngày).
 *
 * Quy tắc giống hệt import Excel: voucher tính trên tiền nạp RÒNG của mỗi hội viên trong ngày.
 * Mỗi lần có giao dịch mới của (UserId, ngày), tính lại số voucher của cả ngày rồi chỉ ghi phần chênh lệch,
 * nên dòng trừ lại tiền nạp (số âm) trong ngày được bù trừ đúng; số dư không bao giờ âm.
 */
import type { Ctx } from '../context.ts';
import { SYSTEM_ACTOR } from '../context.ts';
import { all, one, run, tx, type DB } from '../db/connection.ts';
import { vndToX100 } from '../import/voucher-calc.ts';
import { formatVnd } from '../lib/text.ts';
import { nowVN } from '../lib/time.ts';
import { applyLedger } from '../modules/ledger.ts';
import { getSettings } from '../modules/settings.ts';
import { applyGiftNotes } from '../modules/fnet-gifts.ts';
import type { FnetPayment, FnetSource } from './source.ts';

const BATCH = 500;

export function getState(db: DB, key: string): string | null {
  return one<{ value: string | null }>(db, 'SELECT value FROM fnet_state WHERE key = :key', { key })?.value ?? null;
}

export function setState(db: DB, key: string, value: string | null): void {
  run(db, 'INSERT INTO fnet_state(key, value) VALUES (:key, :value) ON CONFLICT(key) DO UPDATE SET value = excluded.value', {
    key,
    value,
  });
}

export const placeholderUsername = (fnetUserId: number) => `#${fnetUserId}`;

/** Tài khoản của UserId FNet; chưa có thì tạo tài khoản "chưa xác nhận tên" (gọi trong tx). */
export function ensureFnetPlayer(db: DB, fnetUserId: number): number {
  const link = one<{ player_id: number }>(db, 'SELECT player_id FROM fnet_users WHERE fnet_user_id = :u', { u: fnetUserId });
  if (link) return link.player_id;
  const username = placeholderUsername(fnetUserId);
  const at = nowVN();
  const existing = one<{ id: number }>(db, 'SELECT id FROM players WHERE username = :u', { u: username });
  const playerId =
    existing?.id ??
    run(
      db,
      `INSERT INTO players(username, display_name, password_hash, must_change_password, created_via, created_at, name_confirmed)
       VALUES (:username, :display, NULL, 1, 'IMPORT', :at, 0)`,
      { username, display: `Hội viên ${username}`, at },
    ).lastInsertRowid;
  run(db, 'INSERT INTO fnet_users(fnet_user_id, player_id, name_source, created_at) VALUES (:u, :p, NULL, :at)', {
    u: fnetUserId,
    p: playerId,
    at,
  });
  return playerId;
}

/** Tính lại một (UserId, ngày) từ các giao dịch đã đọc và ghi phần voucher chênh lệch (gọi trong tx). */
const WEEKDAY = ['Chủ nhật', 'thứ Hai', 'thứ Ba', 'thứ Tư', 'thứ Năm', 'thứ Sáu', 'thứ Bảy'];
export const weekdayOf = (isoDate: string) => new Date(`${isoDate}T00:00:00Z`).getUTCDay();

function settleDay(
  db: DB,
  fnetUserId: number,
  date: string,
  rule: { vndPerVoucher: number; noVoucherWeekdays: number[] },
  latest: FnetPayment | null,
): void {
  const { vndPerVoucher } = rule;
  // Ngày quán đã tặng tiền nạp x2 (mặc định thứ Hai): vẫn ghi tiền nạp, nhưng không quy ra voucher.
  const noVoucher = rule.noVoucherWeekdays.includes(weekdayOf(date));
  const amounts = all<{ amount_vnd: number }>(
    db,
    'SELECT amount_vnd FROM fnet_payments WHERE fnet_user_id = :u AND txn_date = :d ORDER BY voucher_id',
    { u: fnetUserId, d: date },
  ).map((r) => r.amount_vnd);
  const net = amounts.reduce((s, a) => s + a, 0);
  // Lần nạp bị trừ lại đúng bằng số tiền đó coi như chưa từng nạp (giống import Excel).
  const remaining = amounts.filter((a) => a > 0);
  for (const n of amounts.filter((a) => a < 0)) {
    const i = remaining.indexOf(-n);
    if (i >= 0) remaining.splice(i, 1);
  }
  const target = noVoucher ? 0 : net < 0 ? -vndToX100(-net, vndPerVoucher) : vndToX100(net, vndPerVoucher);

  const done = one<{ credited_x100: number; credited_vnd: number; credited_topups: number }>(
    db,
    'SELECT credited_x100, credited_vnd, credited_topups FROM fnet_day_credits WHERE fnet_user_id = :u AND txn_date = :d',
    { u: fnetUserId, d: date },
  ) ?? { credited_x100: 0, credited_vnd: 0, credited_topups: 0 };

  const vndDelta = net - done.credited_vnd;
  const topupDelta = remaining.length - done.credited_topups;
  let delta = target - done.credited_x100;
  if (delta === 0 && vndDelta === 0 && topupDelta === 0) return;

  const playerId = ensureFnetPlayer(db, fnetUserId);
  const balance = one<{ balance_x100: number }>(db, 'SELECT balance_x100 FROM players WHERE id = :id', { id: playerId })!.balance_x100;
  let note: string;
  if (noVoucher && delta === 0) {
    const what = vndDelta < 0 ? `Trừ lại ${formatVnd(-vndDelta)}` : latest ? `Nạp ${formatVnd(latest.amountVnd)} lúc ${latest.time.slice(0, 5)}` : 'Nạp tiền';
    note = `${what} — ${WEEKDAY[weekdayOf(date)]} đã tặng tiền nạp nên không cộng voucher`;
  } else if (delta < 0) {
    const short = balance + delta < 0 ? -(balance + delta) : 0;
    if (short) delta = -Math.max(balance, 0);
    note = short ? 'Trừ lại tiền nạp; số dư không đủ nên chỉ trừ về 0' : 'Trừ lại tiền nạp';
  } else {
    note = latest ? `Nạp ${formatVnd(latest.amountVnd)} lúc ${latest.time.slice(0, 5)}${latest.machineName ? ` (${latest.machineName})` : ''}` : 'Nạp tiền';
  }
  applyLedger(db, {
    playerId,
    type: 'IMPORT_EARN',
    deltaX100: delta,
    amountVnd: vndDelta,
    topupCount: topupDelta,
    businessDate: date,
    note,
    actor: SYSTEM_ACTOR,
  });
  run(
    db,
    `UPDATE players SET lifetime_topup_vnd = lifetime_topup_vnd + :vnd, lifetime_vouchers_x100 = lifetime_vouchers_x100 + :x WHERE id = :id`,
    { vnd: vndDelta, x: delta, id: playerId },
  );
  run(
    db,
    `INSERT INTO fnet_day_credits(fnet_user_id, txn_date, credited_x100, credited_vnd, credited_topups)
     VALUES (:u, :d, :x, :vnd, :t)
     ON CONFLICT(fnet_user_id, txn_date) DO UPDATE SET credited_x100 = credited_x100 + :x, credited_vnd = :vnd, credited_topups = :t`,
    { u: fnetUserId, d: date, x: delta, vnd: net, t: remaining.length },
  );
}

/** Ghi các giao dịch mới đọc được và cộng voucher. Trả về số giao dịch mới. */
export function applyPayments(db: DB, payments: FnetPayment[]): number {
  if (!payments.length) return 0;
  return tx(db, () => {
    const s = getSettings(db);
    const rule = { vndPerVoucher: s.vndPerVoucher, noVoucherWeekdays: s.noVoucherWeekdays };
    const at = nowVN();
    const touched = new Map<string, FnetPayment>();
    let added = 0;
    for (const p of payments) {
      const r = run(
        db,
        `INSERT OR IGNORE INTO fnet_payments(voucher_id, fnet_user_id, txn_date, txn_time, amount_vnd, machine_name, read_at)
         VALUES (:id, :u, :d, :t, :a, :m, :at)`,
        { id: p.voucherId, u: p.fnetUserId, d: p.date, t: p.time, a: p.amountVnd, m: p.machineName, at },
      );
      if (r.changes) {
        added += 1;
        touched.set(`${p.fnetUserId}|${p.date}`, p);
      }
    }
    for (const p of touched.values()) settleDay(db, p.fnetUserId, p.date, rule, p);
    const maxId = Math.max(...payments.map((p) => p.voucherId));
    if (maxId > Number(getState(db, 'cursor') ?? 0)) setState(db, 'cursor', String(maxId));
    return added;
  });
}

/**
 * Một lần đọc. Lần đầu tiên (chưa có con trỏ) chỉ ghi nhớ vị trí hiện tại của FNet, KHÔNG cộng
 * các giao dịch cũ — hệ thống chỉ tính tiền nạp kể từ lúc bắt đầu chạy (hoặc từ lúc làm trống dữ liệu).
 */
export async function pollOnce(ctx: Ctx, source: FnetSource): Promise<number> {
  const { db } = ctx;
  let total = 0;
  try {
    let cursor = getState(db, 'cursor');
    if (cursor === null) {
      const max = await source.maxVoucherId();
      tx(db, () => setState(db, 'cursor', String(max)));
      ctx.log.info({ cursor: max }, 'FNet: bắt đầu đọc tiền nạp từ giao dịch tiếp theo');
      cursor = String(max);
    }
    for (;;) {
      const rows = await source.topupsAfter(Number(cursor), BATCH);
      if (!rows.length) break;
      total += applyPayments(db, rows);
      cursor = String(rows[rows.length - 1].voucherId);
      if (rows.length < BATCH) break;
    }
    await pollGifts(ctx, source);
    tx(db, () => {
      setState(db, 'last_ok_at', nowVN());
      setState(db, 'last_error', null);
    });
    if (total) ctx.log.info({ total }, 'FNet: đã cộng voucher cho giao dịch mới');
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    ctx.log.error({ err }, 'FNet: đọc giao dịch thất bại');
    try {
      tx(db, () => {
        setState(db, 'last_error', message);
        setState(db, 'last_error_at', nowVN());
      });
    } catch {
      /* bỏ qua */
    }
  }
  return total;
}

/**
 * Đọc các lần "Quản lý tặng tiền" có ghi chú: ghi chú chứa mã VQ-xxxxxx thì tự xác nhận thưởng tiền của vòng quay.
 * Lần đầu chỉ ghi nhớ vị trí, không xét các lần tặng cũ.
 */
async function pollGifts(ctx: Ctx, source: FnetSource): Promise<void> {
  const { db } = ctx;
  let cursor = getState(db, 'gift_cursor');
  if (cursor === null) {
    const max = await source.maxVoucherId();
    tx(db, () => setState(db, 'gift_cursor', String(max)));
    return;
  }
  for (;;) {
    const gifts = await source.giftsAfter(Number(cursor), BATCH);
    if (!gifts.length) break;
    const r = applyGiftNotes(db, gifts, SYSTEM_ACTOR);
    cursor = String(gifts[gifts.length - 1]!.voucherId);
    tx(db, () => setState(db, 'gift_cursor', cursor));
    if (r.fulfilled.length) ctx.log.info({ codes: r.fulfilled }, 'FNet: tự xác nhận thưởng tiền (VQ/DV) từ ghi chú tặng tiền');
    for (const p of r.partial) ctx.log.info(p, 'FNet: đã ghi nhận một phần tiền tặng, còn thiếu');
    for (const i of r.issues) ctx.log.warn(i, 'FNet: ghi chú tặng tiền có mã nhưng cần kiểm tra');
    if (gifts.length < BATCH) break;
  }
}

/** Chạy pollOnce định kỳ. Trả về hàm dừng. */
export function startPolling(ctx: Ctx, source: FnetSource, seconds: number): () => void {
  let running = false;
  let stopped = false;
  const tick = async () => {
    if (running || stopped) return;
    running = true;
    try {
      await pollOnce(ctx, source);
    } finally {
      running = false;
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), seconds * 1000);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
