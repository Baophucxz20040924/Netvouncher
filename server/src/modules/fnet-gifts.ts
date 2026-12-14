/**
 * Tự xác nhận các khoản thưởng tiền khi quầy dùng "Quản lý tặng tiền" trên FNet và ghi mã vào ô ghi chú:
 * - VQ-xxxxxx: lượt vòng quay trúng thưởng tiền;
 * - DV-xxxxxx: đơn đổi quà "giờ chơi" (món có số tiền nạp vào tài khoản).
 * Server chỉ đọc FNet; mọi khoản tiền vẫn do nhân viên tặng trên FNet.
 */
import type { Actor } from '../context.ts';
import { one, run, tx, type DB } from '../db/connection.ts';
import { nowVN } from '../lib/time.ts';
import { audit } from './audit.ts';

export interface GiftNote {
  voucherId: number;
  fnetUserId: number;
  amountVnd: number;
  userNote: string;
}

export interface GiftResult {
  fulfilled: string[];
  /** Đã ghi nhận một phần, còn thiếu: chờ quầy tặng thêm. */
  partial: Array<{ code: string; givenVnd: number; missingVnd: number }>;
  /** Mã có trong ghi chú nhưng cần quầy kiểm tra (sai người, dư tiền, không phải quà tiền…). */
  issues: Array<{ voucherId: number; codes: string[]; reason: string }>;
}

/** Nhật ký các lần tặng cần kiểm tra. WHEEL_AUTO_MISMATCH là tên cũ (trước khi có mã DV), vẫn đọc để không mất lịch sử. */
export const GIFT_ISSUE_ACTIONS = ['FNET_GIFT_MISMATCH', 'WHEEL_AUTO_MISMATCH'] as const;

/** Lấy các mã VQ / DV trong ghi chú, chấp nhận "VQ-000012", "vq 12", "DV12". */
export function codesInNote(note: string): string[] {
  const out = new Set<string>();
  for (const m of note.matchAll(/\b(VQ|DV)\s*-?\s*(\d{1,6})(?!\d)/gi)) out.add(`${m[1]!.toUpperCase()}-${m[2]!.padStart(6, '0')}`);
  return [...out];
}

const vnd = (n: number) => `${n.toLocaleString('vi-VN')}đ`;

interface Target {
  kind: 'SPIN' | 'REDEMPTION';
  id: number;
  code: string;
  playerId: number;
  status: string;
  /** Số tiền phải tặng; 0 = không phải quà tiền. */
  expected: number;
  given: number;
}

function loadTarget(db: DB, code: string): Target | null {
  if (code.startsWith('VQ-')) {
    const r = one<{ id: number; player_id: number; status: string; prize_kind: string; prize_value_vnd: number; given: number }>(
      db,
      `SELECT w.id, w.player_id, w.status, w.prize_kind, w.prize_value_vnd,
              COALESCE((SELECT SUM(amount_vnd) FROM wheel_spin_gifts g WHERE g.spin_id = w.id), 0) AS given
       FROM wheel_spins w WHERE w.code = :code`,
      { code },
    );
    if (!r) return null;
    return {
      kind: 'SPIN',
      id: r.id,
      code,
      playerId: r.player_id,
      status: r.status,
      expected: r.prize_kind === 'CREDIT' ? r.prize_value_vnd : 0,
      given: r.given,
    };
  }
  const r = one<{ id: number; player_id: number; status: string; credit_vnd: number; given: number }>(
    db,
    `SELECT r.id, r.player_id, r.status, r.credit_vnd,
            COALESCE((SELECT SUM(amount_vnd) FROM redemption_gifts g WHERE g.redemption_id = r.id), 0) AS given
     FROM redemptions r WHERE r.code = :code`,
    { code },
  );
  if (!r) return null;
  return { kind: 'REDEMPTION', id: r.id, code, playerId: r.player_id, status: r.status, expected: r.credit_vnd, given: r.given };
}

/**
 * Mỗi lần tặng tiền có ghi chú mã được cộng dồn vào mã đó (chỉ khi mã là quà tiền và thuộc đúng tài khoản FNet được tặng):
 * - đủ tiền: tự chuyển Đã trao / Đã giao;
 * - còn thiếu: vẫn chờ, trang quầy hiện còn thiếu bao nhiêu để tặng thêm (ghi cùng mã);
 * - dư: khách đã nhận đủ nên vẫn chuyển xong, và ghi nhật ký số tiền dư để quầy quyết định trừ lại.
 * Một lần tặng ghi nhiều mã thì số tiền phải bằng đúng tổng phần còn thiếu của các mã, vì không biết chia cho mã nào.
 * Sai người, sai loại, mã không có: không ghi nhận gì, chỉ ghi nhật ký để quầy xem.
 */
export function applyGiftNotes(db: DB, gifts: GiftNote[], actor: Actor): GiftResult {
  const result: GiftResult = { fulfilled: [], partial: [], issues: [] };
  for (const g of gifts) {
    const codes = codesInNote(g.userNote);
    if (!codes.length) continue;
    const issue = tx(db, (): string | null => {
      const owner = one<{ player_id: number }>(db, 'SELECT player_id FROM fnet_users WHERE fnet_user_id = :id', { id: g.fnetUserId });
      const targets: Target[] = [];
      for (const code of codes) {
        const t = loadTarget(db, code);
        if (!t) return `không có ${code.startsWith('VQ-') ? 'lượt quay' : 'đơn đổi quà'} ${code}`;
        if (t.expected <= 0) {
          return t.kind === 'SPIN' ? `${code} không phải thưởng tiền vào tài khoản` : `${code} không phải quà giờ chơi (nạp tiền vào tài khoản)`;
        }
        if (t.status === 'CANCELLED' || t.status === 'REJECTED') return `đơn ${code} đã bị hủy hoặc từ chối, voucher đã hoàn cho khách`;
        if (!owner || owner.player_id !== t.playerId) return `${code} không thuộc tài khoản FNet UserId ${g.fnetUserId}`;
        targets.push(t);
      }

      const record = (t: Target, amount: number) =>
        run(
          db,
          t.kind === 'SPIN'
            ? 'INSERT OR IGNORE INTO wheel_spin_gifts (spin_id, fnet_voucher_id, amount_vnd, created_at) VALUES (:id, :v, :a, :at)'
            : 'INSERT OR IGNORE INTO redemption_gifts (redemption_id, fnet_voucher_id, amount_vnd, created_at) VALUES (:id, :v, :a, :at)',
          { id: t.id, v: g.voucherId, a: amount, at: nowVN() },
        );
      const finish = (t: Target, given: number) => {
        run(
          db,
          `UPDATE ${t.kind === 'SPIN' ? 'wheel_spins' : 'redemptions'}
           SET status = 'FULFILLED', handled_at = :at, fnet_voucher_id = :vid WHERE id = :id`,
          { at: nowVN(), vid: g.voucherId, id: t.id },
        );
        audit(
          db,
          actor,
          t.kind === 'SPIN' ? 'WHEEL_AUTO_FULFILL' : 'REDEMPTION_AUTO_FULFILL',
          { type: t.kind === 'SPIN' ? 'wheel_spin' : 'redemption', id: t.id },
          { code: t.code, fnetVoucherId: g.voucherId, amountVnd: g.amountVnd, givenVnd: given },
        );
        result.fulfilled.push(t.code);
      };

      if (targets.length > 1) {
        const done = targets.filter((t) => t.status !== 'PENDING');
        if (done.length) return `${done.map((t) => t.code).join(', ')} đã được trao trước đó`;
        const missing = targets.reduce((sum, t) => sum + (t.expected - t.given), 0);
        if (missing !== g.amountVnd) {
          return `một lần tặng ${vnd(g.amountVnd)} cho nhiều mã phải bằng đúng tổng còn thiếu ${vnd(missing)} của ${codes.join(', ')}; tặng riêng từng mã sẽ được cộng dồn`;
        }
        for (const t of targets) {
          record(t, t.expected - t.given);
          finish(t, t.expected);
        }
        return null;
      }

      const t = targets[0]!;
      record(t, g.amountVnd);
      const given = t.given + g.amountVnd;
      if (t.status === 'FULFILLED') {
        return `${t.code} đã được trao trước đó; lần này tặng thêm ${vnd(g.amountVnd)}, tổng đã tặng ${vnd(given)}, dư ${vnd(given - t.expected)}`;
      }
      if (given < t.expected) {
        result.partial.push({ code: t.code, givenVnd: given, missingVnd: t.expected - given });
        audit(
          db,
          actor,
          t.kind === 'SPIN' ? 'WHEEL_GIFT_PARTIAL' : 'REDEMPTION_GIFT_PARTIAL',
          { type: t.kind === 'SPIN' ? 'wheel_spin' : 'redemption', id: t.id },
          { code: t.code, fnetVoucherId: g.voucherId, amountVnd: g.amountVnd, givenVnd: given },
        );
        return null;
      }
      finish(t, given);
      if (given > t.expected) {
        return `${t.code} cần tặng ${vnd(t.expected)} nhưng đã tặng tổng ${vnd(given)}, dư ${vnd(given - t.expected)} (đã chuyển xong)`;
      }
      return null;
    });
    if (issue) {
      result.issues.push({ voucherId: g.voucherId, codes, reason: issue });
      tx(db, () => audit(db, actor, 'FNET_GIFT_MISMATCH', { type: 'fnet_payment', id: g.voucherId }, { codes, note: g.userNote, reason: issue }));
    }
  }
  return result;
}
