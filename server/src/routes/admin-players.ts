import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Ctx } from '../context.ts';
import { all, one, run, tx } from '../db/connection.ts';
import { badRequest, conflict, notFound } from '../lib/errors.ts';
import { normUsername } from '../lib/text.ts';
import { audit } from '../modules/audit.ts';
import { destroyAllSessions, requireStaff, staffActor } from '../modules/auth.ts';
import { applyLedger, createPlayer } from '../modules/ledger.ts';
import { listRedemptions } from '../modules/redemptions.ts';
import { getSettings } from '../modules/settings.ts';
import { idParam, pageQuery, parse, strQuery } from './util.ts';

const PLAYER_SELECT = `
  SELECT id, username, display_name AS displayName, status, balance_x100 AS balanceX100,
         lifetime_topup_vnd AS lifetimeTopupVnd, lifetime_vouchers_x100 AS lifetimeVouchersX100,
         created_via AS createdVia, created_at AS createdAt, last_login_at AS lastLoginAt,
         (password_hash IS NULL) AS usesDefaultPassword, must_change_password AS mustChangePassword,
         name_confirmed AS nameConfirmed,
         (SELECT group_concat(f.fnet_user_id, ', ') FROM fnet_users f WHERE f.player_id = players.id) AS fnetUserIds
  FROM players`;

const SORTS: Record<string, string> = {
  username: 'username ASC',
  balance: 'balance_x100 DESC, username',
  topup: 'lifetime_topup_vnd DESC, username',
  recent: 'id DESC',
};

export function registerAdminPlayerRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db } = ctx;
  const anyStaff = requireStaff(ctx);
  const adminOnly = requireStaff(ctx, ['ADMIN']);

  const getPlayer = (id: number) => {
    const p = one<Record<string, unknown>>(db, `${PLAYER_SELECT} WHERE id = :id`, { id });
    if (!p) throw notFound('Không tìm thấy người chơi.');
    return p;
  };

  app.get('/api/admin/players', { preHandler: anyStaff }, async (req) => {
    const page = pageQuery(req);
    const size = 30;
    const q = strQuery(req, 'q');
    const sort = SORTS[strQuery(req, 'sort') ?? 'username'] ?? SORTS.username;
    const where = q ? 'WHERE username LIKE :q' : '';
    const params: Record<string, string> = q ? { q: `%${normUsername(q)}%` } : {};
    const total = one<{ n: number }>(db, `SELECT COUNT(*) AS n FROM players ${where}`, params)!.n;
    const items = all(db, `${PLAYER_SELECT} ${where} ORDER BY ${sort} LIMIT :limit OFFSET :offset`, {
      ...params,
      limit: size,
      offset: (page - 1) * size,
    });
    return { items, total, page, pageSize: size };
  });

  app.get('/api/admin/players/:id', { preHandler: anyStaff }, async (req) => {
    const id = idParam(req);
    return { player: getPlayer(id), redemptions: listRedemptions(db, { playerId: id, page: 1, pageSize: 10 }).items };
  });

  app.get('/api/admin/players/:id/ledger', { preHandler: anyStaff }, async (req) => {
    const id = idParam(req);
    const page = pageQuery(req);
    const size = 30;
    const total = one<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM voucher_ledger WHERE player_id = :id', { id })!.n;
    const items = all(
      db,
      `SELECT l.id, l.type, l.delta_x100 AS deltaX100, l.balance_after_x100 AS balanceAfterX100, l.amount_vnd AS amountVnd,
              l.topup_count AS topupCount, l.business_date AS businessDate, l.batch_id AS batchId, l.redemption_id AS redemptionId,
              l.note, l.actor_type AS actorType, s.display_name AS actorName, l.created_at AS createdAt
       FROM voucher_ledger l LEFT JOIN staff_accounts s ON l.actor_type = 'STAFF' AND s.id = l.actor_id
       WHERE l.player_id = :id ORDER BY l.id DESC LIMIT :limit OFFSET :offset`,
      { id, limit: size, offset: (page - 1) * size },
    );
    return { items, total, page, pageSize: size };
  });

  /** Tạo tài khoản thủ công (tên phải đúng tên trong FNet). */
  app.post('/api/admin/players', { preHandler: adminOnly }, async (req) => {
    const body = parse(z.object({ username: z.string().trim().min(1).max(64) }), req.body);
    const username = normUsername(body.username);
    const id = tx(db, () => {
      if (one(db, 'SELECT 1 AS x FROM players WHERE username = :u', { u: username })) throw conflict('Người chơi này đã có tài khoản.', 'USERNAME_TAKEN');
      const newId = createPlayer(db, { username, displayName: body.username.trim(), via: 'MANUAL' });
      audit(db, staffActor(req), 'PLAYER_CREATE', { type: 'player', id: newId }, { username });
      return newId;
    });
    return getPlayer(id);
  });

  /** Nhân viên quầy cũng được reset mật khẩu cho khách quên mật khẩu (sau khi nhận diện khách). */
  app.post('/api/admin/players/:id/reset-password', { preHandler: anyStaff }, async (req) => {
    const id = idParam(req);
    tx(db, () => {
      getPlayer(id);
      run(db, 'UPDATE players SET password_hash = NULL, must_change_password = 1 WHERE id = :id', { id });
      destroyAllSessions(db, 'PLAYER', id);
      audit(db, staffActor(req), 'PLAYER_RESET_PASSWORD', { type: 'player', id });
    });
    return { ok: true, defaultPassword: getSettings(db).defaultPassword };
  });

  for (const [action, status] of [
    ['lock', 'LOCKED'],
    ['unlock', 'ACTIVE'],
  ] as const) {
    app.post(`/api/admin/players/:id/${action}`, { preHandler: adminOnly }, async (req) => {
      const id = idParam(req);
      tx(db, () => {
        getPlayer(id);
        run(db, 'UPDATE players SET status = :status WHERE id = :id', { status, id });
        if (status === 'LOCKED') destroyAllSessions(db, 'PLAYER', id);
        audit(db, staffActor(req), status === 'LOCKED' ? 'PLAYER_LOCK' : 'PLAYER_UNLOCK', { type: 'player', id });
      });
      return getPlayer(id);
    });
  }

  /** Điều chỉnh voucher thủ công (bù sai sót, thưởng sự kiện) — bắt buộc lý do. */
  app.post('/api/admin/players/:id/adjust', { preHandler: adminOnly }, async (req) => {
    const id = idParam(req);
    const body = parse(
      z.object({
        deltaX100: z.number().int().min(-100_000_00).max(100_000_00),
        note: z.string().trim().min(1, 'Vui lòng nhập lý do').max(500),
      }),
      req.body,
    );
    if (body.deltaX100 === 0) throw badRequest('Số voucher điều chỉnh phải khác 0.');
    tx(db, () => {
      getPlayer(id);
      const after = applyLedger(db, { playerId: id, type: 'ADJUST', deltaX100: body.deltaX100, note: body.note, actor: staffActor(req) });
      audit(db, staffActor(req), 'PLAYER_ADJUST', { type: 'player', id }, { deltaX100: body.deltaX100, note: body.note, balanceAfterX100: after });
    });
    return getPlayer(id);
  });
}
