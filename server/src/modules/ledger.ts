import type { Actor } from '../context.ts';
import { one, run, type DB } from '../db/connection.ts';
import { notFound } from '../lib/errors.ts';
import { nowVN } from '../lib/time.ts';

export type LedgerType = 'IMPORT_EARN' | 'IMPORT_ROLLBACK' | 'REDEEM' | 'REDEEM_REFUND' | 'ADJUST';

export interface LedgerEntry {
  playerId: number;
  type: LedgerType;
  deltaX100: number;
  amountVnd?: number | null;
  topupCount?: number | null;
  businessDate?: string | null;
  batchId?: number | null;
  redemptionId?: number | null;
  note?: string | null;
  actor: Actor;
}

/**
 * Ghi một dòng nhật ký voucher và cập nhật số dư người chơi.
 * Phải được gọi bên trong tx() để hai việc này luôn đi cùng nhau.
 * Trả về số dư sau thao tác (×100).
 */
export function applyLedger(db: DB, e: LedgerEntry): number {
  const p = one<{ balance_x100: number }>(db, 'SELECT balance_x100 FROM players WHERE id = :id', { id: e.playerId });
  if (!p) throw notFound('Không tìm thấy người chơi.');
  const after = p.balance_x100 + e.deltaX100;
  run(db, 'UPDATE players SET balance_x100 = :after WHERE id = :id', { after, id: e.playerId });
  run(
    db,
    `INSERT INTO voucher_ledger(player_id, type, delta_x100, balance_after_x100, amount_vnd, topup_count, business_date,
                                batch_id, redemption_id, note, actor_type, actor_id, created_at)
     VALUES (:playerId, :type, :delta, :after, :amount, :count, :date, :batchId, :redemptionId, :note, :actorType, :actorId, :at)`,
    {
      playerId: e.playerId,
      type: e.type,
      delta: e.deltaX100,
      after,
      amount: e.amountVnd ?? null,
      count: e.topupCount ?? null,
      date: e.businessDate ?? null,
      batchId: e.batchId ?? null,
      redemptionId: e.redemptionId ?? null,
      note: e.note ?? null,
      actorType: e.actor.type,
      actorId: e.actor.id,
      at: nowVN(),
    },
  );
  return after;
}

/** Tạo tài khoản người chơi; mật khẩu NULL nghĩa là đang dùng mật khẩu mặc định trong Cài đặt. */
export function createPlayer(
  db: DB,
  p: { username: string; displayName: string; via: 'IMPORT' | 'MANUAL'; batchId?: number | null },
): number {
  return run(
    db,
    `INSERT INTO players(username, display_name, password_hash, must_change_password, created_via, created_batch_id, created_at)
     VALUES (:username, :displayName, NULL, 1, :via, :batchId, :at)`,
    { username: p.username, displayName: p.displayName, via: p.via, batchId: p.batchId ?? null, at: nowVN() },
  ).lastInsertRowid;
}
