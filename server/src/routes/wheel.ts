import type { FastifyInstance } from 'fastify';
import type { Ctx } from '../context.ts';
import { all } from '../db/connection.ts';
import { badRequest } from '../lib/errors.ts';
import { addDays, isIsoDate, todayVN } from '../lib/time.ts';
import { playerActor, requirePlayer, requireStaff, staffActor } from '../modules/auth.ts';
import { GIFT_ISSUE_ACTIONS } from '../modules/fnet-gifts.ts';
import { getSettings } from '../modules/settings.ts';
import { fulfillSpin, listSpins, spinWheel, wheelStats, type SpinStatus } from '../modules/wheel.ts';
import { idParam, pageQuery, strQuery } from './util.ts';

export function registerWheelRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db } = ctx;
  const auth = requirePlayer(ctx);
  const anyStaff = requireStaff(ctx);

  /* ---------- Người chơi ---------- */

  // Khách chỉ thấy tên các ô, không thấy tỉ lệ trúng hay giá vốn.
  app.get('/api/wheel', { preHandler: auth }, async (req) => {
    const s = getSettings(db);
    return {
      enabled: s.wheelEnabled,
      costX100: s.wheelCostX100,
      prizes: s.wheelPrizes.map((p) => ({ id: p.id, label: p.label, kind: p.kind })),
      recent: listSpins(db, { playerId: req.player!.id, page: 1, pageSize: 10 }).items,
    };
  });

  app.post('/api/wheel/spin', { preHandler: auth }, async (req) => spinWheel(db, req.player!.id, playerActor(req)));

  /* ---------- Nhân viên quầy: trao quà vòng quay ---------- */

  app.get('/api/admin/wheel/spins', { preHandler: anyStaff }, async (req) => {
    const status = strQuery(req, 'status') as SpinStatus | 'WON' | undefined;
    if (status && !['NONE', 'PENDING', 'FULFILLED', 'WON'].includes(status)) throw badRequest('Trạng thái không hợp lệ.');
    const page = pageQuery(req);
    return { ...listSpins(db, { status, q: strQuery(req, 'q'), page }), page, pageSize: 30 };
  });

  app.get('/api/admin/wheel/stats', { preHandler: anyStaff }, async (req) => {
    const from = strQuery(req, 'from');
    const to = strQuery(req, 'to');
    if ((from && !isIsoDate(from)) || (to && !isIsoDate(to))) throw badRequest('Ngày không hợp lệ.');
    return wheelStats(db, from, to);
  });

  // Lần tặng tiền trên FNet có ghi chú mã VQ/DV nhưng cần kiểm tra (7 ngày gần nhất): quầy kiểm tra và xử lý tay.
  // Trang Vòng quay và trang Đơn đổi quà dùng chung một danh sách.
  const giftIssues = async () => {
    const rows = all<{ id: number; fnetVoucherId: number; details: string; createdAt: string }>(
      db,
      `SELECT id, target_id AS fnetVoucherId, details, created_at AS createdAt FROM audit_logs
       WHERE action IN (${GIFT_ISSUE_ACTIONS.map((a) => `'${a}'`).join(',')}) AND created_at >= :since ORDER BY id DESC LIMIT 20`,
      { since: `${addDays(todayVN(), -7)} 00:00:00` },
    );
    return {
      items: rows.map((r) => {
        const d = JSON.parse(r.details || '{}') as { codes?: string[]; note?: string; reason?: string };
        return { id: r.id, fnetVoucherId: r.fnetVoucherId, createdAt: r.createdAt, codes: d.codes ?? [], note: d.note ?? '', reason: d.reason ?? '' };
      }),
    };
  };
  app.get('/api/admin/wheel/issues', { preHandler: anyStaff }, giftIssues);
  app.get('/api/admin/gift-issues', { preHandler: anyStaff }, giftIssues);

  app.post('/api/admin/wheel/spins/:id/fulfill', { preHandler: anyStaff }, async (req) => fulfillSpin(db, idParam(req), staffActor(req)));
}
