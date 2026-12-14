import { randomInt } from 'node:crypto';
import type { Actor } from '../context.ts';
import { all, one, run, tx, type DB } from '../db/connection.ts';
import { conflict, forbidden, notFound } from '../lib/errors.ts';
import { formatVoucher } from '../lib/text.ts';
import { nowVN } from '../lib/time.ts';
import { audit } from './audit.ts';
import { applyLedger } from './ledger.ts';
import { getSettings, type WheelPrize } from './settings.ts';

export type SpinStatus = 'NONE' | 'PENDING' | 'FULFILLED';

export interface SpinView {
  id: number;
  code: string;
  playerId: number;
  username: string;
  costX100: number;
  prizeId: string;
  prizeLabel: string;
  prizeKind: WheelPrize['kind'];
  prizeValueVnd: number;
  status: SpinStatus;
  createdAt: string;
  handledAt: string | null;
  handledByName: string | null;
  /** Mã giao dịch "Quản lý tặng tiền" trên FNet đã tự xác nhận lượt này (null nếu quầy bấm tay). */
  fnetVoucherId: number | null;
}

const SPIN_SELECT = `
  SELECT w.id, w.code, w.player_id AS playerId, p.username, w.cost_x100 AS costX100, w.prize_id AS prizeId,
         w.prize_label AS prizeLabel, w.prize_kind AS prizeKind, w.prize_value_vnd AS prizeValueVnd, w.status,
         w.created_at AS createdAt, w.handled_at AS handledAt, s.display_name AS handledByName,
         w.fnet_voucher_id AS fnetVoucherId
  FROM wheel_spins w
  JOIN players p ON p.id = w.player_id
  LEFT JOIN staff_accounts s ON s.id = w.handled_by`;

export function getSpin(db: DB, id: number): SpinView {
  const r = one<SpinView>(db, `${SPIN_SELECT} WHERE w.id = :id`, { id });
  if (!r) throw notFound('Không tìm thấy lượt quay.');
  return r;
}

/** Chọn ô theo trọng số, dùng số ngẫu nhiên mật mã (không đoán trước được). */
export function pickPrize(prizes: WheelPrize[], rand: (max: number) => number = randomInt): WheelPrize {
  const total = prizes.reduce((s, p) => s + p.weight, 0);
  if (total <= 0) throw conflict('Vòng quay chưa được cài đặt tỉ lệ trúng.', 'WHEEL_MISCONFIGURED');
  let r = rand(total);
  for (const p of prizes) {
    if (r < p.weight) return p;
    r -= p.weight;
  }
  return prizes[prizes.length - 1]!;
}

/** Quay một lượt: trừ voucher, ghi kết quả. Quà trúng chờ nhân viên trao tại quầy. */
export function spinWheel(db: DB, playerId: number, actor: Actor): SpinView {
  const s = getSettings(db);
  const id = tx(db, () => {
    if (!s.wheelEnabled) throw conflict('Vòng quay may mắn đang tạm đóng.', 'WHEEL_CLOSED');
    const player = one<{ balance_x100: number; status: string }>(db, 'SELECT balance_x100, status FROM players WHERE id = :id', {
      id: playerId,
    });
    if (!player) throw notFound('Không tìm thấy người chơi.');
    if (player.status !== 'ACTIVE') throw forbidden('Tài khoản đang bị khóa.', 'ACCOUNT_LOCKED');
    if (player.balance_x100 < s.wheelCostX100) {
      throw conflict(
        `Bạn còn thiếu ${formatVoucher(s.wheelCostX100 - player.balance_x100)} voucher để quay.`,
        'INSUFFICIENT_BALANCE',
      );
    }
    const prize = pickPrize(s.wheelPrizes);
    const sid = run(
      db,
      `INSERT INTO wheel_spins(player_id, cost_x100, prize_id, prize_label, prize_kind, prize_value_vnd, status, created_at)
       VALUES (:playerId, :cost, :prizeId, :label, :kind, :value, :status, :at)`,
      {
        playerId,
        cost: s.wheelCostX100,
        prizeId: prize.id,
        label: prize.label,
        kind: prize.kind,
        value: prize.valueVnd,
        status: prize.kind === 'NONE' ? 'NONE' : 'PENDING',
        at: nowVN(),
      },
    ).lastInsertRowid;
    const code = `VQ-${String(sid).padStart(6, '0')}`;
    run(db, 'UPDATE wheel_spins SET code = :code WHERE id = :id', { code, id: sid });
    applyLedger(db, {
      playerId,
      type: 'REDEEM',
      deltaX100: -s.wheelCostX100,
      note: `Vòng quay may mắn ${code}: ${prize.label}`,
      actor,
    });
    return sid;
  });
  return getSpin(db, id);
}

export function fulfillSpin(db: DB, id: number, actor: Actor): SpinView {
  tx(db, () => {
    const r = one<{ status: string; code: string; prize_label: string }>(db, 'SELECT status, code, prize_label FROM wheel_spins WHERE id = :id', {
      id,
    });
    if (!r) throw notFound('Không tìm thấy lượt quay.');
    if (r.status !== 'PENDING') throw conflict('Quà của lượt quay này đã được trao hoặc không có quà.', 'SPIN_NOT_PENDING');
    run(db, `UPDATE wheel_spins SET status = 'FULFILLED', handled_by = :by, handled_at = :at WHERE id = :id`, {
      by: actor.id,
      at: nowVN(),
      id,
    });
    audit(db, actor, 'WHEEL_FULFILL', { type: 'wheel_spin', id }, { code: r.code, prize: r.prize_label });
  });
  return getSpin(db, id);
}

export function listSpins(
  db: DB,
  filter: { status?: SpinStatus | 'WON'; q?: string; playerId?: number; page: number; pageSize?: number },
): { items: SpinView[]; total: number } {
  const where: string[] = [];
  const params: Record<string, string | number> = {};
  if (filter.status === 'WON') where.push(`w.status IN ('PENDING','FULFILLED')`);
  else if (filter.status) {
    where.push('w.status = :status');
    params.status = filter.status;
  }
  if (filter.playerId) {
    where.push('w.player_id = :playerId');
    params.playerId = filter.playerId;
  }
  if (filter.q?.trim()) {
    where.push('(w.code LIKE :q OR p.username LIKE :q)');
    params.q = `%${filter.q.trim().toUpperCase()}%`;
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const size = filter.pageSize ?? 30;
  const total = one<{ n: number }>(db, `SELECT COUNT(*) AS n FROM wheel_spins w JOIN players p ON p.id = w.player_id ${w}`, params)!.n;
  const order = filter.status === 'PENDING' ? 'w.id ASC' : 'w.id DESC';
  const items = all<SpinView>(db, `${SPIN_SELECT} ${w} ORDER BY ${order} LIMIT :limit OFFSET :offset`, {
    ...params,
    limit: size,
    offset: (filter.page - 1) * size,
  });
  return { items, total };
}

export interface WheelStats {
  spins: number;
  spentX100: number;
  wins: number;
  pending: number;
  /** Tổng chi phí quà đã trúng (tiền nạp tặng + giá vốn quà). */
  prizeCostVnd: number;
}

export function wheelStats(db: DB, from?: string, to?: string): WheelStats {
  const range = from && to ? 'WHERE substr(created_at, 1, 10) BETWEEN :from AND :to' : '';
  return one<WheelStats>(
    db,
    `SELECT COUNT(*) AS spins, COALESCE(SUM(cost_x100), 0) AS spentX100,
            COALESCE(SUM(status <> 'NONE'), 0) AS wins, COALESCE(SUM(status = 'PENDING'), 0) AS pending,
            COALESCE(SUM(prize_value_vnd), 0) AS prizeCostVnd
     FROM wheel_spins ${range}`,
    from && to ? { from, to } : {},
  )!;
}

/* ---------- Tự xác nhận thưởng tiền khi quầy tặng tiền trên FNet kèm ghi chú mã VQ ---------- */

export interface GiftNote {
  voucherId: number;
  fnetUserId: number;
  amountVnd: number;
  userNote: string;
}

export interface GiftResult {
  fulfilled: string[];
  /** Mã có trong ghi chú nhưng không khớp (sai người, sai tiền, không phải ô tiền…): để quầy xử lý tay. */
  issues: Array<{ voucherId: number; codes: string[]; reason: string }>;
}

/** Lấy các mã VQ trong ghi chú, chấp nhận "VQ-000012", "vq 12", "VQ12". */
export function codesInNote(note: string): string[] {
  const out = new Set<string>();
  for (const m of note.matchAll(/VQ\s*-?\s*(\d{1,6})(?!\d)/gi)) out.add(`VQ-${m[1]!.padStart(6, '0')}`);
  return [...out];
}

/**
 * Mỗi lần tặng tiền có ghi chú mã VQ: chỉ xác nhận khi mọi mã đều là thưởng tiền đang chờ, thuộc đúng tài khoản FNet được
 * tặng, và tổng tiền thưởng bằng đúng số tiền tặng. Không khớp thì không đổi gì và ghi nhật ký để quầy xem.
 */
export function applyGiftNotes(db: DB, gifts: GiftNote[], actor: Actor): GiftResult {
  const result: GiftResult = { fulfilled: [], issues: [] };
  for (const g of gifts) {
    const codes = codesInNote(g.userNote);
    if (!codes.length) continue;
    const issue = tx(db, (): string | null => {
      const owner = one<{ player_id: number }>(db, 'SELECT player_id FROM fnet_users WHERE fnet_user_id = :id', { id: g.fnetUserId });
      const spins: Array<{ id: number; code: string; player_id: number; status: string; prize_kind: string; prize_value_vnd: number }> = [];
      for (const code of codes) {
        const s = one<(typeof spins)[number]>(
          db,
          'SELECT id, code, player_id, status, prize_kind, prize_value_vnd FROM wheel_spins WHERE code = :code',
          { code },
        );
        if (!s) return `không có lượt quay ${code}`;
        if (s.prize_kind !== 'CREDIT') return `${code} không phải thưởng tiền vào tài khoản`;
        if (s.status === 'FULFILLED') return `${code} đã được trao trước đó`;
        if (!owner || owner.player_id !== s.player_id) return `${code} không thuộc tài khoản FNet UserId ${g.fnetUserId}`;
        spins.push(s);
      }
      const expected = spins.reduce((sum, s) => sum + s.prize_value_vnd, 0);
      if (expected !== g.amountVnd) return `tặng ${g.amountVnd}đ nhưng thưởng của ${codes.join(', ')} là ${expected}đ`;
      for (const s of spins) {
        run(db, `UPDATE wheel_spins SET status = 'FULFILLED', handled_at = :at, fnet_voucher_id = :vid WHERE id = :id`, {
          at: nowVN(),
          vid: g.voucherId,
          id: s.id,
        });
        audit(db, actor, 'WHEEL_AUTO_FULFILL', { type: 'wheel_spin', id: s.id }, { code: s.code, fnetVoucherId: g.voucherId, amountVnd: g.amountVnd });
        result.fulfilled.push(s.code);
      }
      return null;
    });
    if (issue) {
      result.issues.push({ voucherId: g.voucherId, codes, reason: issue });
      tx(db, () => audit(db, actor, 'WHEEL_AUTO_MISMATCH', { type: 'fnet_payment', id: g.voucherId }, { codes, note: g.userNote, reason: issue }));
    }
  }
  return result;
}
