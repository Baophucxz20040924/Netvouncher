import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Ctx } from '../context.ts';
import { all, one, run, tx } from '../db/connection.ts';
import { badRequest, conflict, forbidden, notFound, unauthorized } from '../lib/errors.ts';
import { hashPassword, verifyPassword } from '../lib/password.ts';
import { nowVN } from '../lib/time.ts';
import { audit } from '../modules/audit.ts';
import {
  createSession,
  destroyAllSessions,
  destroySession,
  isLocalRequest,
  LoginLimiter,
  requireStaff,
  staffActor,
  type StaffRecord,
} from '../modules/auth.ts';
import { getSettings, updateSettings } from '../modules/settings.ts';
import { idParam, newStaffPassword, pageQuery, parse } from './util.ts';

const staffView = (s: StaffRecord) => ({
  id: s.id,
  username: s.username,
  displayName: s.display_name,
  role: s.role,
  mustChangePassword: s.must_change_password === 1,
});

const usernameSchema = z
  .string()
  .trim()
  .min(3, 'Tên đăng nhập cần ít nhất 3 ký tự')
  .max(32)
  .regex(/^[A-Za-z0-9._-]+$/, 'Tên đăng nhập chỉ gồm chữ không dấu, số, dấu chấm, gạch dưới, gạch ngang');

export function registerAdminSystemRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db } = ctx;
  const limiter = new LoginLimiter();
  const anyStaff = requireStaff(ctx);
  const anyStaffAllowMustChange = requireStaff(ctx, ['ADMIN', 'STAFF'], { allowMustChange: true });
  const adminOnly = requireStaff(ctx, ['ADMIN']);

  const hasAdmin = () => !!one(db, `SELECT 1 AS x FROM staff_accounts WHERE role = 'ADMIN' AND is_active = 1 LIMIT 1`);

  /* ---------- Khởi tạo lần đầu (chỉ từ chính máy tính tiền) ---------- */

  app.get('/api/admin/setup-status', async (req) => ({ needsSetup: !hasAdmin(), isLocal: isLocalRequest(req) }));

  app.post('/api/admin/setup', async (req, reply) => {
    if (!isLocalRequest(req)) throw forbidden('Chỉ tạo được tài khoản quản trị đầu tiên ngay trên máy tính tiền (localhost).');
    const body = parse(
      z.object({ username: usernameSchema, displayName: z.string().trim().min(1).max(64), password: newStaffPassword }),
      req.body,
    );
    const hash = await hashPassword(body.password);
    const id = tx(db, () => {
      if (hasAdmin()) throw conflict('Hệ thống đã có tài khoản quản trị.', 'ALREADY_SETUP');
      const newId = run(
        db,
        `INSERT INTO staff_accounts(username, display_name, password_hash, role, must_change_password, created_at)
         VALUES (:u, :n, :h, 'ADMIN', 0, :at)`,
        { u: body.username, n: body.displayName, h: hash, at: nowVN() },
      ).lastInsertRowid;
      audit(db, { type: 'STAFF', id: newId, name: body.displayName, ip: req.ip }, 'SETUP_ADMIN', { type: 'staff', id: newId });
      return newId;
    });
    createSession(db, 'STAFF', id, req, reply);
    return staffView(one<StaffRecord>(db, 'SELECT * FROM staff_accounts WHERE id = :id', { id })!);
  });

  /* ---------- Đăng nhập khu quản lý ---------- */

  app.post('/api/admin/auth/login', async (req, reply) => {
    const body = parse(z.object({ username: z.string().trim().min(1).max(64), password: z.string().min(1).max(64) }), req.body);
    const key = body.username.toLowerCase();
    limiter.check('STAFF', key, req.ip);
    const s = one<StaffRecord>(db, 'SELECT * FROM staff_accounts WHERE username = :u', { u: body.username });
    if (!s || !s.is_active || !(await verifyPassword(body.password, s.password_hash))) {
      limiter.fail('STAFF', key, req.ip);
      throw unauthorized('Sai tên đăng nhập hoặc mật khẩu.', 'INVALID_CREDENTIALS');
    }
    limiter.success('STAFF', key);
    createSession(db, 'STAFF', s.id, req, reply);
    run(db, 'UPDATE staff_accounts SET last_login_at = :at WHERE id = :id', { at: nowVN(), id: s.id });
    return staffView(s);
  });

  app.post('/api/admin/auth/logout', async (req, reply) => {
    destroySession(db, 'STAFF', req, reply);
    return { ok: true };
  });

  app.get('/api/admin/me', { preHandler: anyStaffAllowMustChange }, async (req) => staffView(req.staff!));

  app.post('/api/admin/me/password', { preHandler: anyStaffAllowMustChange }, async (req) => {
    const body = parse(z.object({ currentPassword: z.string().min(1).max(64), newPassword: newStaffPassword }), req.body);
    const s = req.staff!;
    if (!(await verifyPassword(body.currentPassword, s.password_hash))) throw badRequest('Mật khẩu hiện tại không đúng.', 'WRONG_PASSWORD');
    if (body.currentPassword === body.newPassword) throw badRequest('Mật khẩu mới phải khác mật khẩu hiện tại.');
    const hash = await hashPassword(body.newPassword);
    run(db, 'UPDATE staff_accounts SET password_hash = :h, must_change_password = 0 WHERE id = :id', { h: hash, id: s.id });
    destroyAllSessions(db, 'STAFF', s.id, req);
    audit(db, staffActor(req), 'STAFF_CHANGE_OWN_PASSWORD', { type: 'staff', id: s.id });
    return { ok: true };
  });

  /* ---------- Tài khoản nhân viên (chỉ Admin) ---------- */

  app.get('/api/admin/staff', { preHandler: adminOnly }, async () =>
    all(
      db,
      `SELECT id, username, display_name AS displayName, role, is_active AS isActive, must_change_password AS mustChangePassword,
              created_at AS createdAt, last_login_at AS lastLoginAt
       FROM staff_accounts ORDER BY role, username`,
    ),
  );

  app.post('/api/admin/staff', { preHandler: adminOnly }, async (req) => {
    const body = parse(
      z.object({
        username: usernameSchema,
        displayName: z.string().trim().min(1).max(64),
        role: z.enum(['ADMIN', 'STAFF']),
        password: newStaffPassword,
      }),
      req.body,
    );
    if (one(db, 'SELECT 1 AS x FROM staff_accounts WHERE username = :u', { u: body.username })) {
      throw conflict('Tên đăng nhập này đã tồn tại.', 'USERNAME_TAKEN');
    }
    const hash = await hashPassword(body.password);
    const id = tx(db, () => {
      const newId = run(
        db,
        `INSERT INTO staff_accounts(username, display_name, password_hash, role, must_change_password, created_at)
         VALUES (:u, :n, :h, :role, 1, :at)`,
        { u: body.username, n: body.displayName, h: hash, role: body.role, at: nowVN() },
      ).lastInsertRowid;
      audit(db, staffActor(req), 'STAFF_CREATE', { type: 'staff', id: newId }, { username: body.username, role: body.role });
      return newId;
    });
    return { id };
  });

  app.put('/api/admin/staff/:id', { preHandler: adminOnly }, async (req) => {
    const id = idParam(req);
    const body = parse(
      z.object({
        displayName: z.string().trim().min(1).max(64).optional(),
        role: z.enum(['ADMIN', 'STAFF']).optional(),
        isActive: z.boolean().optional(),
      }),
      req.body,
    );
    tx(db, () => {
      const s = one<StaffRecord>(db, 'SELECT * FROM staff_accounts WHERE id = :id', { id });
      if (!s) throw notFound('Không tìm thấy tài khoản nhân viên.');
      const removesAdmin = s.role === 'ADMIN' && s.is_active === 1 && (body.role === 'STAFF' || body.isActive === false);
      if (removesAdmin) {
        if (id === req.staff!.id) throw badRequest('Bạn không thể tự hạ quyền hoặc tự khóa tài khoản của mình.');
        const admins = one<{ n: number }>(db, `SELECT COUNT(*) AS n FROM staff_accounts WHERE role = 'ADMIN' AND is_active = 1`)!.n;
        if (admins <= 1) throw badRequest('Phải còn ít nhất một tài khoản quản trị đang hoạt động.');
      }
      run(
        db,
        `UPDATE staff_accounts SET display_name = :n, role = :role, is_active = :active WHERE id = :id`,
        {
          n: body.displayName ?? s.display_name,
          role: body.role ?? s.role,
          active: body.isActive === undefined ? s.is_active : body.isActive ? 1 : 0,
          id,
        },
      );
      if (body.isActive === false) destroyAllSessions(db, 'STAFF', id);
      audit(db, staffActor(req), 'STAFF_UPDATE', { type: 'staff', id }, body);
    });
    return { ok: true };
  });

  app.post('/api/admin/staff/:id/reset-password', { preHandler: adminOnly }, async (req) => {
    const id = idParam(req);
    const body = parse(z.object({ password: newStaffPassword }), req.body);
    if (!one(db, 'SELECT 1 AS x FROM staff_accounts WHERE id = :id', { id })) throw notFound('Không tìm thấy tài khoản nhân viên.');
    const hash = await hashPassword(body.password);
    tx(db, () => {
      run(db, 'UPDATE staff_accounts SET password_hash = :h, must_change_password = 1 WHERE id = :id', { h: hash, id });
      destroyAllSessions(db, 'STAFF', id);
      audit(db, staffActor(req), 'STAFF_RESET_PASSWORD', { type: 'staff', id });
    });
    return { ok: true };
  });

  /* ---------- Cài đặt & nhật ký (chỉ Admin) ---------- */

  app.get('/api/admin/settings', { preHandler: anyStaff }, async (req) => {
    const s = getSettings(db);
    // Nhân viên chỉ cần vài thông tin hiển thị; cài đặt đầy đủ chỉ dành cho Admin.
    if (req.staff!.role !== 'ADMIN') return { cafeName: s.cafeName, vndPerVoucher: s.vndPerVoucher, defaultPassword: s.defaultPassword };
    return s;
  });

  app.put('/api/admin/settings', { preHandler: adminOnly }, async (req) => {
    const before = getSettings(db);
    const after = updateSettings(db, req.body as Record<string, unknown>, req.staff!.id);
    const changed = Object.fromEntries(
      Object.keys(req.body as object).map((k) => [k, { from: (before as unknown as Record<string, unknown>)[k], to: (after as unknown as Record<string, unknown>)[k] }]),
    );
    audit(db, staffActor(req), 'SETTINGS_UPDATE', { type: 'settings' }, changed);
    return after;
  });

  app.get('/api/admin/audit', { preHandler: adminOnly }, async (req) => {
    const page = pageQuery(req);
    const size = 50;
    const total = one<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM audit_logs')!.n;
    const items = all(
      db,
      `SELECT id, actor_type AS actorType, actor_name AS actorName, action, target_type AS targetType, target_id AS targetId,
              details, ip, created_at AS createdAt
       FROM audit_logs ORDER BY id DESC LIMIT :limit OFFSET :offset`,
      { limit: size, offset: (page - 1) * size },
    );
    return { items, total, page, pageSize: size };
  });
}
