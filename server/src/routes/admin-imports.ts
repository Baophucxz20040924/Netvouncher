import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Ctx } from '../context.ts';
import { badRequest, conflict } from '../lib/errors.ts';
import {
  commitBatch,
  createPreview,
  discardBatch,
  getImportSummary,
  listBatches,
  MAX_FILE_BYTES,
  rollbackBatch,
  rollbackPreview,
} from '../import/import-service.ts';
import { requireStaff, staffActor } from '../modules/auth.ts';
import { idParam, pageQuery, parse } from './util.ts';

export function registerAdminImportRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db } = ctx;
  const adminOnly = requireStaff(ctx, ['ADMIN']);

  app.post('/api/admin/imports', { preHandler: adminOnly }, async (req) => {
    if (ctx.fnet) {
      throw conflict(
        'Voucher đang được cộng tự động từ FNet nên không import để cộng voucher nữa (tránh cộng hai lần). File Excel giờ chỉ dùng để nhận tên hội viên.',
        'FNET_MODE',
      );
    }
    const file = await req.file({ limits: { fileSize: MAX_FILE_BYTES, files: 1 } });
    if (!file) throw badRequest('Chưa chọn file.');
    if (!/\.(xlsx|xls)$/i.test(file.filename)) throw badRequest('Chỉ nhận file Excel .xlsx hoặc .xls.', 'BAD_FILE_TYPE');
    const buf = await file.toBuffer();
    return createPreview(ctx, buf, file.filename, staffActor(req));
  });

  app.get('/api/admin/imports', { preHandler: adminOnly }, async (req) => {
    const page = pageQuery(req);
    return { ...listBatches(db, page), page, pageSize: 20 };
  });

  app.get('/api/admin/imports/:id', { preHandler: adminOnly }, async (req) => getImportSummary(db, idParam(req)));

  app.post('/api/admin/imports/:id/commit', { preHandler: adminOnly }, async (req) => {
    if (ctx.fnet) throw conflict('Voucher đang được cộng tự động từ FNet nên không xác nhận lô import cũ được.', 'FNET_MODE');
    return commitBatch(ctx, idParam(req), staffActor(req));
  });

  app.post('/api/admin/imports/:id/discard', { preHandler: adminOnly }, async (req) => {
    discardBatch(db, idParam(req), staffActor(req));
    return { ok: true };
  });

  app.get('/api/admin/imports/:id/rollback-preview', { preHandler: adminOnly }, async (req) => rollbackPreview(db, idParam(req)));

  app.post('/api/admin/imports/:id/rollback', { preHandler: adminOnly }, async (req) => {
    const body = parse(z.object({ reason: z.string().trim().min(1, 'Vui lòng nhập lý do').max(500) }), req.body);
    return rollbackBatch(ctx, idParam(req), body.reason, staffActor(req));
  });
}
