import type { FastifyInstance } from 'fastify';
import type { Ctx } from '../context.ts';
import { one } from '../db/connection.ts';
import { applyNames, matchNames, unconfirmedPlayers } from '../fnet/names.ts';
import { getState, pollOnce } from '../fnet/sync.ts';
import { parseRevenueFile } from '../import/excel-parser.ts';
import { MAX_FILE_BYTES } from '../import/import-service.ts';
import { AppError, badRequest, notFound } from '../lib/errors.ts';
import { todayVN } from '../lib/time.ts';
import { requireStaff, staffActor } from '../modules/auth.ts';
import { getSettings } from '../modules/settings.ts';

export function registerAdminFnetRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db } = ctx;
  const anyStaff = requireStaff(ctx);
  const adminOnly = requireStaff(ctx, ['ADMIN']);

  const requireFnet = () => {
    if (!ctx.fnet) throw notFound('Chưa bật đọc trực tiếp FNet (thiếu mục "fnet" trong config.json).', 'FNET_OFF');
    return ctx.fnet;
  };

  app.get('/api/admin/fnet/status', { preHandler: anyStaff }, async () => {
    if (!ctx.fnet) return { enabled: false };
    const today = todayVN();
    const t = one<{ n: number; vnd: number | null }>(
      db,
      'SELECT COUNT(*) AS n, SUM(amount_vnd) AS vnd FROM fnet_payments WHERE txn_date = :d',
      { d: today },
    )!;
    return {
      enabled: true,
      cursor: getState(db, 'cursor'),
      lastOkAt: getState(db, 'last_ok_at'),
      lastError: getState(db, 'last_error'),
      lastErrorAt: getState(db, 'last_error_at'),
      todayTopups: t.n,
      todayVnd: t.vnd ?? 0,
      unconfirmed: unconfirmedPlayers(db),
    };
  });

  /** Đọc FNet ngay, không chờ tới lượt. */
  app.post('/api/admin/fnet/poll', { preHandler: adminOnly }, async () => {
    const added = await pollOnce(ctx, requireFnet());
    return { added, lastError: getState(db, 'last_error') };
  });

  /** Học tên đăng nhập từ file "Thống kê doanh thu" — KHÔNG cộng voucher. */
  app.post('/api/admin/fnet/names', { preHandler: adminOnly }, async (req) => {
    const source = requireFnet();
    const file = await req.file({ limits: { fileSize: MAX_FILE_BYTES, files: 1 } });
    if (!file) throw badRequest('Chưa chọn file.');
    if (!/\.(xlsx|xls)$/i.test(file.filename)) throw badRequest('Chỉ nhận file Excel .xlsx hoặc .xls.', 'BAD_FILE_TYPE');
    const parsed = parseRevenueFile(await file.toBuffer());
    const dates = [...new Set(parsed.rows.map((r) => r.date).filter((d): d is string => !!d))].sort();
    if (!dates.length) throw badRequest('File không có dòng giao dịch nào có ngày.', 'EMPTY_FILE');
    let payments;
    try {
      payments = await source.topupsBetween(dates[0], dates[dates.length - 1]);
    } catch (err) {
      req.log.error({ err }, 'Không đọc được FNet khi học tên');
      throw new AppError(503, 'FNET_UNAVAILABLE', 'Không kết nối được CSDL FNet. Kiểm tra MySQL của FNet đang chạy rồi thử lại.');
    }
    const match = matchNames(parsed.rows, payments, getSettings(db).eligibleSources);
    const applied = applyNames(db, match.matches, 'EXCEL', staffActor(req));
    return {
      fileName: file.filename,
      dateFrom: dates[0],
      dateTo: dates[dates.length - 1],
      rowsUsed: match.rowsUsed,
      usersMatched: match.matches.length,
      unmatchedRows: match.unmatchedRows.slice(0, 50),
      unmatchedCount: match.unmatchedRows.length,
      conflicts: match.conflicts,
      ...applied,
      unconfirmed: unconfirmedPlayers(db),
    };
  });
}
