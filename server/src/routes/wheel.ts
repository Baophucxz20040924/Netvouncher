import type { FastifyInstance } from 'fastify';
import type { Ctx } from '../context.ts';
import { badRequest } from '../lib/errors.ts';
import { isIsoDate } from '../lib/time.ts';
import { playerActor, requirePlayer, requireStaff, staffActor } from '../modules/auth.ts';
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

  app.post('/api/admin/wheel/spins/:id/fulfill', { preHandler: anyStaff }, async (req) => fulfillSpin(db, idParam(req), staffActor(req)));
}
