import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Ctx } from '../context.ts';
import { all, one, run, tx } from '../db/connection.ts';
import { userAtIp } from '../fnet/machine.ts';
import { ensureFnetPlayer } from '../fnet/sync.ts';
import { x100ToVnd } from '../import/voucher-calc.ts';
import { AppError, badRequest, forbidden, notFound, unauthorized } from '../lib/errors.ts';
import { hashPassword, safeEqual, verifyPassword } from '../lib/password.ts';
import { normUsername } from '../lib/text.ts';
import { nowVN } from '../lib/time.ts';
import {
  createSession,
  destroyAllSessions,
  destroySession,
  LoginLimiter,
  mustChangePlayerPassword,
  playerActor,
  requirePlayer,
  type PlayerRecord,
} from '../modules/auth.ts';
import { cancelRedemption, createRedemption, listRedemptions } from '../modules/redemptions.ts';
import { getSettings } from '../modules/settings.ts';
import { newPlayerPassword, pageQuery, parse, idParam } from './util.ts';

const ITEM_SELECT = `
  SELECT id, name, description, image_path AS imagePath, category, price_x100 AS priceX100, stock
  FROM shop_items WHERE is_active = 1`;

export interface ShopItemPublic {
  id: number;
  name: string;
  description: string;
  imagePath: string | null;
  category: string;
  priceX100: number;
  stock: number | null;
}

async function checkPlayerPassword(p: PlayerRecord, password: string, defaultPassword: string): Promise<boolean> {
  if (p.password_hash === null) return safeEqual(password, defaultPassword);
  return verifyPassword(password, p.password_hash);
}

export function registerPlayerRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db } = ctx;
  const limiter = new LoginLimiter();
  const auth = requirePlayer(ctx);
  const authAllowMustChange = requirePlayer(ctx, { allowMustChange: true });

  const meView = (p: PlayerRecord, viaMachine = false) => ({
    id: p.id,
    username: p.username,
    displayName: p.display_name,
    balanceX100: p.balance_x100,
    nameConfirmed: p.name_confirmed === 1,
    viaMachine,
    mustChangePassword: !viaMachine && mustChangePlayerPassword(p, getSettings(db).forcePasswordChange),
  });

  app.get('/api/public/info', async () => {
    const s = getSettings(db);
    return { cafeName: s.cafeName, shopOpen: s.shopOpen, machineLogin: !!ctx.fnet };
  });

  /** Tự đăng nhập: nhận ra hội viên đang chơi trên máy trạm này qua phiên chơi của FNet. */
  app.post('/api/auth/machine', async (req, reply) => {
    if (!ctx.fnet) throw notFound('Chưa bật đọc trực tiếp FNet nên không tự đăng nhập được.', 'MACHINE_LOGIN_OFF');
    let fnetUserId: number | null;
    try {
      fnetUserId = await userAtIp(ctx.fnet, req.ip);
    } catch (err) {
      req.log.warn({ err }, 'Không hỏi được FNet ai đang ngồi máy');
      throw new AppError(503, 'FNET_UNAVAILABLE', 'Chưa kết nối được FNet, vui lòng đăng nhập bằng tên và mật khẩu.');
    }
    if (fnetUserId === null) throw unauthorized('Máy này chưa đăng nhập tài khoản hội viên FNet.', 'NO_FNET_SESSION');
    const playerId = tx(db, () => ensureFnetPlayer(db, fnetUserId));
    const p = one<PlayerRecord>(db, 'SELECT * FROM players WHERE id = :id', { id: playerId })!;
    if (p.status === 'LOCKED') throw forbidden('Tài khoản đang bị khóa, vui lòng liên hệ quầy.', 'ACCOUNT_LOCKED');
    createSession(db, 'PLAYER', p.id, req, reply, { fnetUserId });
    run(db, 'UPDATE players SET last_login_at = :at WHERE id = :id', { at: nowVN(), id: p.id });
    return meView(p, true);
  });

  app.post('/api/auth/login', async (req, reply) => {
    const body = parse(z.object({ username: z.string().trim().min(1).max(64), password: z.string().min(1).max(64) }), req.body);
    const username = normUsername(body.username);
    limiter.check('PLAYER', username, req.ip);
    const p = one<PlayerRecord>(db, 'SELECT * FROM players WHERE username = :u', { u: username });
    const settings = getSettings(db);
    // Tài khoản chưa xác nhận tên (#UserId) chỉ vào được bằng cách tự nhận diện máy, không bằng mật khẩu.
    if (!p || p.name_confirmed !== 1 || !(await checkPlayerPassword(p, body.password, settings.defaultPassword))) {
      limiter.fail('PLAYER', username, req.ip);
      throw unauthorized('Sai tên đăng nhập hoặc mật khẩu.', 'INVALID_CREDENTIALS');
    }
    if (p.status === 'LOCKED') throw forbidden('Tài khoản đang bị khóa, vui lòng liên hệ quầy.', 'ACCOUNT_LOCKED');
    limiter.success('PLAYER', username);
    createSession(db, 'PLAYER', p.id, req, reply);
    run(db, 'UPDATE players SET last_login_at = :at WHERE id = :id', { at: nowVN(), id: p.id });
    return meView(p);
  });

  app.post('/api/auth/logout', async (req, reply) => {
    destroySession(db, 'PLAYER', req, reply);
    return { ok: true };
  });

  app.get('/api/me', { preHandler: authAllowMustChange }, async (req) => meView(req.player!, req.playerViaMachine));

  app.post('/api/me/password', { preHandler: authAllowMustChange }, async (req) => {
    const p = req.player!;
    const settings = getSettings(db);
    const body = parse(z.object({ currentPassword: z.string().max(64).optional(), newPassword: newPlayerPassword }), req.body);
    // Vừa đăng nhập bằng mật khẩu mặc định và đang bị bắt đổi: không cần nhập lại mật khẩu cũ.
    if (!mustChangePlayerPassword(p, settings.forcePasswordChange)) {
      if (!body.currentPassword || !(await checkPlayerPassword(p, body.currentPassword, settings.defaultPassword))) {
        throw badRequest('Mật khẩu hiện tại không đúng.', 'WRONG_PASSWORD');
      }
    }
    if (body.newPassword === settings.defaultPassword) throw badRequest('Mật khẩu mới phải khác mật khẩu mặc định.');
    const hash = await hashPassword(body.newPassword);
    run(db, 'UPDATE players SET password_hash = :h, must_change_password = 0, password_changed_at = :at WHERE id = :id', {
      h: hash,
      at: nowVN(),
      id: p.id,
    });
    destroyAllSessions(db, 'PLAYER', p.id, req);
    return { ok: true };
  });

  app.get('/api/me/summary', { preHandler: auth }, async (req) => {
    const p = req.player!;
    const s = getSettings(db);
    const items = all<ShopItemPublic>(db, `${ITEM_SELECT} AND (stock IS NULL OR stock > 0) ORDER BY price_x100, sort_order, id`);
    const affordable = items.filter((i) => i.priceX100 <= p.balance_x100).slice(-4).reverse();
    const next = items
      .filter((i) => i.priceX100 > p.balance_x100)
      .slice(0, 3)
      .map((i) => {
        const missingX100 = i.priceX100 - p.balance_x100;
        return { ...i, missingX100, missingVnd: x100ToVnd(missingX100, s.vndPerVoucher) };
      });
    const lastCredit = one<{ businessDate: string; amountVnd: number; deltaX100: number; topupCount: number }>(
      db,
      `SELECT business_date AS businessDate, amount_vnd AS amountVnd, delta_x100 AS deltaX100, topup_count AS topupCount
       FROM voucher_ledger WHERE player_id = :id AND type = 'IMPORT_EARN' AND delta_x100 > 0 ORDER BY id DESC LIMIT 1`,
      { id: p.id },
    );
    const pending = one<{ n: number }>(db, `SELECT COUNT(*) AS n FROM redemptions WHERE player_id = :id AND status = 'PENDING'`, {
      id: p.id,
    })!.n;
    return {
      username: p.username,
      displayName: p.display_name,
      balanceX100: p.balance_x100,
      nameConfirmed: p.name_confirmed === 1,
      liveCredit: !!ctx.fnet,
      lifetimeTopupVnd: p.lifetime_topup_vnd,
      lifetimeVouchersX100: p.lifetime_vouchers_x100,
      vndPerVoucher: s.vndPerVoucher,
      cafeName: s.cafeName,
      announcement: s.announcement,
      shopOpen: s.shopOpen,
      pendingRedemptions: pending,
      lastCredit: lastCredit ?? null,
      affordable,
      next,
    };
  });

  app.get('/api/me/ledger', { preHandler: auth }, async (req) => {
    const page = pageQuery(req);
    const size = 20;
    const total = one<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM voucher_ledger WHERE player_id = :id', { id: req.player!.id })!.n;
    const items = all(
      db,
      `SELECT id, type, delta_x100 AS deltaX100, balance_after_x100 AS balanceAfterX100, amount_vnd AS amountVnd,
              topup_count AS topupCount, business_date AS businessDate, note, created_at AS createdAt
       FROM voucher_ledger WHERE player_id = :id ORDER BY id DESC LIMIT :limit OFFSET :offset`,
      { id: req.player!.id, limit: size, offset: (page - 1) * size },
    );
    return { items, total, page, pageSize: size };
  });

  app.get('/api/me/redemptions', { preHandler: auth }, async (req) => {
    return listRedemptions(db, { playerId: req.player!.id, page: pageQuery(req) });
  });

  app.get('/api/shop/items', { preHandler: auth }, async () => {
    const s = getSettings(db);
    return {
      shopOpen: s.shopOpen,
      categories: s.categories,
      vndPerVoucher: s.vndPerVoucher,
      items: all<ShopItemPublic>(db, `${ITEM_SELECT} ORDER BY sort_order, price_x100, id`),
    };
  });

  app.post('/api/redemptions', { preHandler: auth }, async (req) => {
    const body = parse(z.object({ itemId: z.number().int().positive(), quantity: z.number().int().min(1).max(10).default(1) }), req.body);
    return createRedemption(db, req.player!.id, body.itemId, body.quantity, playerActor(req));
  });

  app.post('/api/redemptions/:id/cancel', { preHandler: auth }, async (req) => {
    return cancelRedemption(db, idParam(req), req.player!.id, playerActor(req));
  });
}
