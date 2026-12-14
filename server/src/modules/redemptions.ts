import type { Actor } from '../context.ts';
import { all, one, run, tx, type DB } from '../db/connection.ts';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.ts';
import { formatVoucher } from '../lib/text.ts';
import { nowVN } from '../lib/time.ts';
import { audit } from './audit.ts';
import { applyLedger } from './ledger.ts';
import { getSettings } from './settings.ts';

export type RedemptionStatus = 'PENDING' | 'FULFILLED' | 'CANCELLED' | 'REJECTED';

export interface RedemptionView {
  id: number;
  code: string;
  playerId: number;
  username: string;
  itemId: number;
  itemName: string;
  unitPriceX100: number;
  quantity: number;
  totalX100: number;
  status: RedemptionStatus;
  reason: string | null;
  createdAt: string;
  handledAt: string | null;
  handledByName: string | null;
  imagePath: string | null;
  /** > 0: quà giờ chơi, số tiền quầy phải tặng trên FNet (ghi chú mã DV); tự xác nhận, không bấm tay. */
  creditVnd: number;
  /** Tổng tiền đã tặng trên FNet có ghi chú mã đơn này (cộng dồn các lần). */
  givenVnd: number;
  fnetVoucherId: number | null;
  /** UserId trên FNet của khách, ví dụ "71" hoặc "120, 845". */
  fnetUserIds: string | null;
}

export const REDEMPTION_SELECT = `
  SELECT r.id, r.code, r.player_id AS playerId, p.username, r.item_id AS itemId, r.item_name AS itemName,
         r.unit_price_x100 AS unitPriceX100, r.quantity, r.total_x100 AS totalX100, r.status, r.reason,
         r.created_at AS createdAt, r.handled_at AS handledAt, s.display_name AS handledByName, i.image_path AS imagePath,
         r.credit_vnd AS creditVnd, r.fnet_voucher_id AS fnetVoucherId,
         COALESCE((SELECT SUM(g.amount_vnd) FROM redemption_gifts g WHERE g.redemption_id = r.id), 0) AS givenVnd,
         (SELECT GROUP_CONCAT(f.fnet_user_id, ', ') FROM fnet_users f WHERE f.player_id = r.player_id) AS fnetUserIds
  FROM redemptions r
  JOIN players p ON p.id = r.player_id
  JOIN shop_items i ON i.id = r.item_id
  LEFT JOIN staff_accounts s ON s.id = r.handled_by`;

export function getRedemption(db: DB, id: number): RedemptionView {
  const r = one<RedemptionView>(db, `${REDEMPTION_SELECT} WHERE r.id = :id`, { id });
  if (!r) throw notFound('Không tìm thấy đơn đổi quà.');
  return r;
}

/** Đặt đổi quà: trừ voucher và giữ hàng ngay, đơn chờ nhân viên giao tại quầy. */
export function createRedemption(db: DB, playerId: number, itemId: number, quantity: number, actor: Actor): RedemptionView {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) throw badRequest('Số lượng phải từ 1 đến 10.');
  const settings = getSettings(db);
  const id = tx(db, () => {
    if (!settings.shopOpen) throw conflict('Cửa hàng đổi quà đang tạm đóng.', 'SHOP_CLOSED');
    const player = one<{ balance_x100: number; status: string }>(db, 'SELECT balance_x100, status FROM players WHERE id = :id', {
      id: playerId,
    });
    if (!player) throw notFound('Không tìm thấy người chơi.');
    if (player.status !== 'ACTIVE') throw forbidden('Tài khoản đang bị khóa.', 'ACCOUNT_LOCKED');
    const item = one<{ id: number; name: string; price_x100: number; stock: number | null; is_active: number; credit_vnd: number }>(
      db,
      'SELECT id, name, price_x100, stock, is_active, credit_vnd FROM shop_items WHERE id = :id',
      { id: itemId },
    );
    if (!item || !item.is_active) throw notFound('Món quà này không còn trong cửa hàng.');
    if (item.stock !== null && item.stock < quantity) {
      throw conflict(item.stock === 0 ? 'Món quà này đã hết hàng.' : `Chỉ còn ${item.stock} phần.`, 'OUT_OF_STOCK');
    }
    const pending = one<{ n: number }>(db, `SELECT COUNT(*) AS n FROM redemptions WHERE player_id = :id AND status = 'PENDING'`, {
      id: playerId,
    })!.n;
    if (pending >= settings.maxPendingRedemptions) {
      throw conflict(
        `Bạn đang có ${pending} đơn chờ nhận. Hãy nhận quà tại quầy trước khi đổi thêm.`,
        'TOO_MANY_PENDING',
      );
    }
    const total = item.price_x100 * quantity;
    if (player.balance_x100 < total) {
      throw conflict(
        `Bạn còn thiếu ${formatVoucher(total - player.balance_x100)} voucher để đổi món này.`,
        'INSUFFICIENT_BALANCE',
      );
    }
    const rid = run(
      db,
      `INSERT INTO redemptions(player_id, item_id, item_name, unit_price_x100, quantity, total_x100, status, created_at, credit_vnd)
       VALUES (:playerId, :itemId, :name, :price, :qty, :total, 'PENDING', :at, :credit)`,
      { playerId, itemId, name: item.name, price: item.price_x100, qty: quantity, total, at: nowVN(), credit: item.credit_vnd * quantity },
    ).lastInsertRowid;
    run(db, 'UPDATE redemptions SET code = :code WHERE id = :id', { code: `DV-${String(rid).padStart(6, '0')}`, id: rid });
    if (item.stock !== null) run(db, 'UPDATE shop_items SET stock = stock - :qty WHERE id = :id', { qty: quantity, id: itemId });
    applyLedger(db, {
      playerId,
      type: 'REDEEM',
      deltaX100: -total,
      redemptionId: rid,
      note: `Đổi ${quantity} × ${item.name}`,
      actor,
    });
    return rid;
  });
  return getRedemption(db, id);
}

/** Hủy (người chơi) hoặc từ chối (nhân viên): hoàn voucher và trả hàng về kho. */
function refund(db: DB, id: number, status: 'CANCELLED' | 'REJECTED', reason: string | null, actor: Actor, playerId?: number): void {
  tx(db, () => {
    const r = one<{ player_id: number; item_id: number; quantity: number; total_x100: number; status: string; item_name: string; code: string }>(
      db,
      'SELECT player_id, item_id, quantity, total_x100, status, item_name, code FROM redemptions WHERE id = :id',
      { id },
    );
    if (!r || (playerId !== undefined && r.player_id !== playerId)) throw notFound('Không tìm thấy đơn đổi quà.');
    if (r.status !== 'PENDING') throw conflict('Đơn này đã được xử lý trước đó.', 'REDEMPTION_NOT_PENDING');
    const given = one<{ n: number }>(db, 'SELECT COALESCE(SUM(amount_vnd), 0) AS n FROM redemption_gifts WHERE redemption_id = :id', { id })!.n;
    if (given > 0) {
      throw conflict(
        `Đơn ${r.code} đã được tặng ${given.toLocaleString('vi-VN')}đ trên FNet nên không hủy được. Tặng nốt phần còn thiếu để hoàn tất đơn.`,
        'REDEMPTION_PARTLY_GIVEN',
      );
    }
    run(
      db,
      `UPDATE redemptions SET status = :status, reason = :reason, handled_by = :by, handled_at = :at WHERE id = :id`,
      { status, reason, by: actor.type === 'STAFF' ? actor.id : null, at: nowVN(), id },
    );
    run(db, 'UPDATE shop_items SET stock = stock + :qty WHERE id = :id AND stock IS NOT NULL', { qty: r.quantity, id: r.item_id });
    applyLedger(db, {
      playerId: r.player_id,
      type: 'REDEEM_REFUND',
      deltaX100: r.total_x100,
      redemptionId: id,
      note: status === 'CANCELLED' ? `Hủy đơn ${r.code}` : `Đơn ${r.code} bị từ chối: ${reason ?? ''}`.trim(),
      actor,
    });
    if (actor.type === 'STAFF') audit(db, actor, 'REDEMPTION_REJECT', { type: 'redemption', id }, { code: r.code, reason });
  });
}

export function cancelRedemption(db: DB, id: number, playerId: number, actor: Actor): RedemptionView {
  refund(db, id, 'CANCELLED', null, actor, playerId);
  return getRedemption(db, id);
}

export function rejectRedemption(db: DB, id: number, reason: string, actor: Actor): RedemptionView {
  if (!reason.trim()) throw badRequest('Vui lòng nhập lý do từ chối.');
  refund(db, id, 'REJECTED', reason.trim(), actor);
  return getRedemption(db, id);
}

export function fulfillRedemption(db: DB, id: number, actor: Actor): RedemptionView {
  tx(db, () => {
    const r = one<{ status: string; code: string; credit_vnd: number }>(db, 'SELECT status, code, credit_vnd FROM redemptions WHERE id = :id', { id });
    if (!r) throw notFound('Không tìm thấy đơn đổi quà.');
    if (r.status !== 'PENDING') throw conflict('Đơn này đã được xử lý trước đó.', 'REDEMPTION_NOT_PENDING');
    // Quà giờ chơi chỉ xác nhận qua ghi chú "Quản lý tặng tiền" trên FNet, để mọi khoản tặng đều đối chiếu được.
    if (r.credit_vnd > 0) {
      throw conflict(`Quà giờ chơi tự xác nhận khi tặng tiền trên FNet có ghi chú ${r.code}, không bấm tay.`, 'CREDIT_AUTO_ONLY');
    }
    run(db, `UPDATE redemptions SET status = 'FULFILLED', handled_by = :by, handled_at = :at WHERE id = :id`, {
      by: actor.id,
      at: nowVN(),
      id,
    });
    audit(db, actor, 'REDEMPTION_FULFILL', { type: 'redemption', id }, { code: r.code });
  });
  return getRedemption(db, id);
}

export function listRedemptions(
  db: DB,
  filter: { status?: RedemptionStatus; q?: string; playerId?: number; page: number; pageSize?: number },
): { items: RedemptionView[]; total: number } {
  const where: string[] = [];
  const params: Record<string, string | number> = {};
  if (filter.status) {
    where.push('r.status = :status');
    params.status = filter.status;
  }
  if (filter.playerId) {
    where.push('r.player_id = :playerId');
    params.playerId = filter.playerId;
  }
  if (filter.q?.trim()) {
    where.push('(r.code LIKE :q OR p.username LIKE :q)');
    params.q = `%${filter.q.trim().toUpperCase()}%`;
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const size = filter.pageSize ?? 30;
  const total = one<{ n: number }>(db, `SELECT COUNT(*) AS n FROM redemptions r JOIN players p ON p.id = r.player_id ${w}`, params)!.n;
  // Đơn chờ: cũ nhất lên trước (phục vụ theo thứ tự); còn lại: mới nhất lên trước.
  const order = filter.status === 'PENDING' ? 'r.id ASC' : 'r.id DESC';
  const items = all<RedemptionView>(db, `${REDEMPTION_SELECT} ${w} ORDER BY ${order} LIMIT :limit OFFSET :offset`, {
    ...params,
    limit: size,
    offset: (filter.page - 1) * size,
  });
  return { items, total };
}
