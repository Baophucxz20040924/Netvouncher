import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Ctx } from '../context.ts';
import { all, one, type DB } from '../db/connection.ts';
import { badRequest } from '../lib/errors.ts';
import { addDays, isIsoDate, todayVN } from '../lib/time.ts';
import { requireStaff, staffActor } from '../modules/auth.ts';
import { fulfillRedemption, listRedemptions, rejectRedemption, type RedemptionStatus } from '../modules/redemptions.ts';
import { idParam, pageQuery, parse, strQuery } from './util.ts';

export interface DailyRow {
  date: string;
  topupVnd: number;
  vouchersX100: number;
  playersCredited: number;
  newPlayers: number;
  redeemedX100: number;
  redemptions: number;
}

/** Thống kê theo ngày giao dịch trong file FNet (không phải ngày bấm import). Lô đã hoàn tác không được tính. */
export function dailyReport(db: DB, from: string, to: string): DailyRow[] {
  const earn = all<{ date: string; topupVnd: number; vouchersX100: number; playersCredited: number; newPlayers: number }>(
    db,
    `SELECT l.business_date AS date, SUM(l.amount_vnd) AS topupVnd, SUM(l.delta_x100) AS vouchersX100,
            COUNT(DISTINCT l.player_id) AS playersCredited,
            COUNT(DISTINCT CASE WHEN p.created_batch_id = l.batch_id
                                  OR (l.batch_id IS NULL AND substr(p.created_at, 1, 10) = l.business_date) THEN l.player_id END) AS newPlayers
     FROM voucher_ledger l
     LEFT JOIN import_batches b ON b.id = l.batch_id
     JOIN players p ON p.id = l.player_id
     WHERE l.type = 'IMPORT_EARN' AND (l.batch_id IS NULL OR b.status = 'COMMITTED') AND l.business_date BETWEEN :from AND :to
     GROUP BY l.business_date`,
    { from, to },
  );
  const redeem = all<{ date: string; redeemedX100: number; redemptions: number }>(
    db,
    // Voucher đã dùng = đổi quà + vòng quay may mắn; "redemptions" chỉ đếm đơn đổi quà.
    `SELECT date, SUM(x) AS redeemedX100, SUM(n) AS redemptions FROM (
       SELECT substr(created_at, 1, 10) AS date, total_x100 AS x, 1 AS n
       FROM redemptions WHERE status IN ('PENDING','FULFILLED') AND substr(created_at, 1, 10) BETWEEN :from AND :to
       UNION ALL
       SELECT substr(created_at, 1, 10), cost_x100, 0
       FROM wheel_spins WHERE substr(created_at, 1, 10) BETWEEN :from AND :to
     ) GROUP BY date`,
    { from, to },
  );
  const byDate = new Map<string, DailyRow>();
  const row = (date: string) => {
    let r = byDate.get(date);
    if (!r) {
      r = { date, topupVnd: 0, vouchersX100: 0, playersCredited: 0, newPlayers: 0, redeemedX100: 0, redemptions: 0 };
      byDate.set(date, r);
    }
    return r;
  };
  for (const e of earn) Object.assign(row(e.date), e);
  for (const r of redeem) Object.assign(row(r.date), r);
  const out: DailyRow[] = [];
  for (let d = to; d >= from; d = addDays(d, -1)) out.push(byDate.get(d) ?? row(d));
  return out;
}

function dateRange(req: { query: unknown }): { from: string; to: string } {
  const q = req.query as Record<string, unknown>;
  const to = isIsoDate(q.to) ? q.to : todayVN();
  const from = isIsoDate(q.from) ? q.from : addDays(to, -29);
  if (from > to) throw badRequest('Ngày bắt đầu phải trước ngày kết thúc.');
  if (addDays(from, 366) < to) throw badRequest('Chỉ xem tối đa 1 năm mỗi lần.');
  return { from, to };
}

export function registerAdminOpsRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db } = ctx;
  const anyStaff = requireStaff(ctx);
  const adminOnly = requireStaff(ctx, ['ADMIN']);

  /* ---------- Đơn đổi quà (Admin + nhân viên quầy) ---------- */

  app.get('/api/admin/redemptions', { preHandler: anyStaff }, async (req) => {
    const status = strQuery(req, 'status') as RedemptionStatus | undefined;
    if (status && !['PENDING', 'FULFILLED', 'CANCELLED', 'REJECTED'].includes(status)) throw badRequest('Trạng thái không hợp lệ.');
    const page = pageQuery(req);
    return { ...listRedemptions(db, { status, q: strQuery(req, 'q'), page }), page, pageSize: 30 };
  });

  app.get('/api/admin/redemptions/pending-count', { preHandler: anyStaff }, async () => ({
    count: one<{ n: number }>(db, `SELECT COUNT(*) AS n FROM redemptions WHERE status = 'PENDING'`)!.n,
    spins: one<{ n: number }>(db, `SELECT COUNT(*) AS n FROM wheel_spins WHERE status = 'PENDING'`)!.n,
    // Mã lớn nhất đang chờ: trang quầy so với lần trước để phát âm báo khi có đơn / lượt trúng mới.
    lastRedemptionId: one<{ n: number }>(db, `SELECT COALESCE(MAX(id), 0) AS n FROM redemptions WHERE status = 'PENDING'`)!.n,
    lastSpinId: one<{ n: number }>(db, `SELECT COALESCE(MAX(id), 0) AS n FROM wheel_spins WHERE status = 'PENDING'`)!.n,
  }));

  app.post('/api/admin/redemptions/:id/fulfill', { preHandler: anyStaff }, async (req) =>
    fulfillRedemption(db, idParam(req), staffActor(req)),
  );

  app.post('/api/admin/redemptions/:id/reject', { preHandler: anyStaff }, async (req) => {
    const body = parse(z.object({ reason: z.string().trim().min(1, 'Vui lòng nhập lý do').max(500) }), req.body);
    return rejectRedemption(db, idParam(req), body.reason, staffActor(req));
  });

  /* ---------- Báo cáo (chỉ Admin) ---------- */

  app.get('/api/admin/reports/overview', { preHandler: adminOnly }, async () => {
    const today = todayVN();
    const yesterday = addDays(today, -1);
    const [t, y] = dailyReport(db, yesterday, today);
    const lastBatch = one<{ id: number; dateTo: string | null; committedAt: string; committedByName: string | null }>(
      db,
      `SELECT b.id, b.date_to AS dateTo, b.committed_at AS committedAt, s.display_name AS committedByName
       FROM import_batches b LEFT JOIN staff_accounts s ON s.id = b.committed_by
       WHERE b.status = 'COMMITTED' ORDER BY b.id DESC LIMIT 1`,
    );
    const lastImportedDate = one<{ d: string | null }>(db, `SELECT MAX(date_to) AS d FROM import_batches WHERE status = 'COMMITTED'`)!.d;
    const warnings: string[] = [];
    if (lastImportedDate && lastImportedDate < yesterday) {
      warnings.push(`Chưa import file thống kê từ ngày ${addDays(lastImportedDate, 1)} đến nay.`);
    }
    const totals = one<{ players: number; balanceX100: number }>(
      db,
      'SELECT COUNT(*) AS players, COALESCE(SUM(balance_x100), 0) AS balanceX100 FROM players',
    )!;
    return {
      today: t,
      yesterday: y,
      pendingRedemptions: one<{ n: number }>(db, `SELECT COUNT(*) AS n FROM redemptions WHERE status = 'PENDING'`)!.n,
      lastBatch: lastBatch ?? null,
      totalPlayers: totals.players,
      outstandingX100: totals.balanceX100,
      last30: dailyReport(db, addDays(today, -29), today),
      warnings,
    };
  });

  app.get('/api/admin/reports/daily', { preHandler: adminOnly }, async (req) => {
    const { from, to } = dateRange(req);
    return { from, to, days: dailyReport(db, from, to) };
  });

  app.get('/api/admin/reports/daily.csv', { preHandler: adminOnly }, async (req, reply) => {
    const { from, to } = dateRange(req);
    const lines = ['Ngày,Tiền nạp hợp lệ (VND),Voucher cộng,Người được cộng,Tài khoản mới,Voucher đã đổi,Số đơn đổi'];
    for (const d of dailyReport(db, from, to)) {
      lines.push(
        [d.date, d.topupVnd, (d.vouchersX100 / 100).toFixed(2), d.playersCredited, d.newPlayers, (d.redeemedX100 / 100).toFixed(2), d.redemptions].join(','),
      );
    }
    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', `attachment; filename="thong-ke-voucher-${from}-${to}.csv"`);
    return `﻿${lines.join('\r\n')}\r\n`; // BOM để Excel đọc đúng tiếng Việt
  });

  app.get('/api/admin/reports/daily/:date', { preHandler: adminOnly }, async (req) => {
    const date = (req.params as { date: string }).date;
    if (!isIsoDate(date)) throw badRequest('Ngày không hợp lệ.');
    return {
      date,
      players: all(
        db,
        `SELECT p.id AS playerId, p.username, SUM(l.amount_vnd) AS amountVnd, SUM(l.topup_count) AS topupCount,
                SUM(l.delta_x100) AS deltaX100,
                MAX(p.created_batch_id = l.batch_id OR (l.batch_id IS NULL AND substr(p.created_at, 1, 10) = l.business_date)) AS isNew,
                MIN(l.batch_id) AS batchId
         FROM voucher_ledger l LEFT JOIN import_batches b ON b.id = l.batch_id JOIN players p ON p.id = l.player_id
         WHERE l.type = 'IMPORT_EARN' AND (l.batch_id IS NULL OR b.status = 'COMMITTED') AND l.business_date = :date
         GROUP BY p.id ORDER BY SUM(l.amount_vnd) DESC, p.username`,
        { date },
      ),
    };
  });
}
