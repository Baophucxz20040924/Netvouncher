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
  /** Tổng tiền đã tặng trên FNet có ghi chú mã này (cộng dồn các lần). */
  givenVnd: number;
  /** UserId trên FNet của khách, ví dụ "71" hoặc "120, 845": quầy tìm đúng tài khoản khi tặng tiền. */
  fnetUserIds: string | null;
}

const SPIN_SELECT = `
  SELECT w.id, w.code, w.player_id AS playerId, p.username, w.cost_x100 AS costX100, w.prize_id AS prizeId,
         w.prize_label AS prizeLabel, w.prize_kind AS prizeKind, w.prize_value_vnd AS prizeValueVnd, w.status,
         w.created_at AS createdAt, w.handled_at AS handledAt, s.display_name AS handledByName,
         w.fnet_voucher_id AS fnetVoucherId,
         COALESCE((SELECT SUM(g.amount_vnd) FROM wheel_spin_gifts g WHERE g.spin_id = w.id), 0) AS givenVnd,
         (SELECT GROUP_CONCAT(f.fnet_user_id, ', ') FROM fnet_users f WHERE f.player_id = w.player_id) AS fnetUserIds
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
    const r = one<{ status: string; code: string; prize_label: string; prize_kind: string }>(
      db,
      'SELECT status, code, prize_label, prize_kind FROM wheel_spins WHERE id = :id',
      { id },
    );
    if (!r) throw notFound('Không tìm thấy lượt quay.');
    if (r.status !== 'PENDING') throw conflict('Quà của lượt quay này đã được trao hoặc không có quà.', 'SPIN_NOT_PENDING');
    // Thưởng tiền chỉ xác nhận qua ghi chú "Quản lý tặng tiền" trên FNet, để mọi khoản tặng đều đối chiếu được.
    if (r.prize_kind === 'CREDIT') {
      throw conflict(`Thưởng tiền tự xác nhận khi tặng tiền trên FNet có ghi chú ${r.code}, không bấm tay.`, 'CREDIT_AUTO_ONLY');
    }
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
