import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type { Ctx } from '../src/context.ts';
import { all, one } from '../src/db/connection.ts';
import { buildTestApp, FILE_0912, FILE_1012, makeFnetFile, multipart, readFnetRows } from './helpers.ts';

let app: FastifyInstance;
let ctx: Ctx;
let adminCookie = '';
const playerCookies = new Map<string, string>();

function cookieOf(res: LightMyRequestResponse, name: string): string {
  const c = res.cookies.find((x) => x.name === name);
  assert.ok(c, `thiếu cookie ${name}`);
  return c.value;
}

async function call(method: 'GET' | 'POST' | 'PUT', url: string, opts: { staff?: string; player?: string; body?: unknown } = {}) {
  const cookies: Record<string, string> = {};
  if (opts.staff) cookies.nv_staff = opts.staff;
  if (opts.player) cookies.nv_player = opts.player;
  const res = await app.inject({ method, url, cookies, payload: opts.body as object | undefined });
  return { status: res.statusCode, body: res.json(), res };
}

async function upload(file: string | Buffer, name: string, staff = adminCookie) {
  const buf = typeof file === 'string' ? fs.readFileSync(file) : file;
  const mp = await multipart(buf, name);
  const res = await app.inject({ method: 'POST', url: '/api/admin/imports', cookies: { nv_staff: staff }, ...mp });
  return { status: res.statusCode, body: res.json() };
}

function balance(username: string): number {
  return one<{ balance_x100: number }>(ctx.db, 'SELECT balance_x100 FROM players WHERE username = :u', { u: username })!.balance_x100;
}

async function loginPlayer(username: string, password = '1', newPassword = 'pass1234') {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } });
  assert.equal(res.statusCode, 200, res.body);
  const cookie = cookieOf(res, 'nv_player');
  if (res.json().mustChangePassword) {
    const r = await call('POST', '/api/me/password', { player: cookie, body: { newPassword } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  }
  playerCookies.set(username, cookie);
  return cookie;
}

before(async () => {
  ({ app, ctx } = await buildTestApp());
});
after(async () => {
  await app.close();
});

describe('Khởi tạo và đăng nhập quản trị', () => {
  it('chưa có admin thì cần khởi tạo', async () => {
    const r = await call('GET', '/api/admin/setup-status');
    assert.deepEqual(r.body, { needsSetup: true, isLocal: true });
  });

  it('không cho khởi tạo từ máy khác trong LAN', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/setup',
      remoteAddress: '192.168.1.25',
      payload: { username: 'chuquan', displayName: 'Chủ quán', password: 'matkhau123' },
    });
    assert.equal(res.statusCode, 403);
  });

  it('khởi tạo admin từ localhost', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/setup',
      payload: { username: 'chuquan', displayName: 'Chủ quán', password: 'matkhau123' },
    });
    assert.equal(res.statusCode, 200, res.body);
    adminCookie = cookieOf(res, 'nv_staff');
    const again = await app.inject({
      method: 'POST',
      url: '/api/admin/setup',
      payload: { username: 'quanly2', displayName: 'Quản lý 2', password: 'matkhau123' },
    });
    assert.equal(again.statusCode, 409);
  });

  it('chặn request khác nguồn gốc (CSRF)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/auth/logout',
      headers: { origin: 'http://evil.example', host: 'localhost:8080' },
    });
    assert.equal(res.statusCode, 403);
  });
});

describe('Import file cuối ngày', () => {
  let batch1 = 0;
  let batch2 = 0;

  it('xem trước file 09/12: 9 dòng, 7 hợp lệ, 91.000đ, 9,1 voucher, 6 tài khoản mới', async () => {
    const r = await upload(FILE_0912, 'thong-ke-doanh-thu-ngày 9-12-2926.xlsx');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const s = r.body;
    batch1 = s.batch.id;
    assert.equal(s.batch.status, 'PREVIEW');
    assert.equal(s.batch.fileName, 'thong-ke-doanh-thu-ngày 9-12-2926.xlsx');
    assert.deepEqual(s.totals, { rows: 9, counted: 7, skipped: 2, vnd: 91000, vouchersX100: 910, playersCredited: 6, playersCreated: 6 });
    assert.deepEqual(s.dates, ['2026-12-09']);
    assert.equal(s.skippedRows.length, 2);
    // Xem trước chưa tạo tài khoản nào.
    assert.equal(one<{ n: number }>(ctx.db, 'SELECT COUNT(*) AS n FROM players')!.n, 0);
  });

  it('xác nhận cộng voucher', async () => {
    const r = await call('POST', `/api/admin/imports/${batch1}/commit`, { staff: adminCookie });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.batch.status, 'COMMITTED');
    assert.equal(balance('MEOMUOP99'), 250);
    assert.equal(balance('GAUCON12'), 20);
    assert.equal(r.body.players.filter((p: { isNew: boolean }) => p.isNew).length, 6);
  });

  it('tải lại đúng file đó bị chặn', async () => {
    const r = await upload(FILE_0912, 'lan-2.xlsx');
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'DUPLICATE_FILE');
  });

  it('file 10/12: 333.000đ, 33,3 voucher, 23 người, 20 tài khoản mới; cộng tiếp cho người cũ', async () => {
    const r = await upload(FILE_1012, 'thong-ke-doanh-thu (1).xlsx');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    batch2 = r.body.batch.id;
    assert.deepEqual(r.body.totals, { rows: 32, counted: 31, skipped: 1, vnd: 333000, vouchersX100: 3330, playersCredited: 23, playersCreated: 20 });
    const c = await call('POST', `/api/admin/imports/${batch2}/commit`, { staff: adminCookie });
    assert.equal(c.status, 200);
    assert.equal(balance('RONGDEN07'), 640);
    assert.equal(balance('GAUCON12'), 220);
    assert.equal(balance('SAOBANG'), 300);
    assert.equal(balance('0900000001'), 10);
  });

  it('file chồng ngày: chỉ giao dịch mới được tính; tiền tặng bị loại', async () => {
    const rows = readFnetRows(FILE_1012);
    rows.push(['NAI', '10/12/2026', '17:00:00', 'Tiền nạp hội viên', 5000, 'Tiền mặt', 'A']);
    rows.push(['NAI', '10/12/2026', '17:00:00', 'Tiền tặng hội viên', 5000, 'Khuyến mãi', 'A']);
    const r = await upload(makeFnetFile(rows), 'xuat-lai-10-12.xlsx');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.totals.counted, 1);
    assert.equal(r.body.totals.vouchersX100, 50);
    const reasons = Object.fromEntries(r.body.byResult.map((x: { result: string; rows: number }) => [x.result, x.rows]));
    assert.deepEqual(reasons, { SKIPPED_DUPLICATE: 31, SKIPPED_SOURCE: 1, COUNTED: 1, SKIPPED_BONUS: 1 });
    assert.ok(r.body.warnings.some((w: string) => w.includes('đã có lô import')));
    const c = await call('POST', `/api/admin/imports/${r.body.batch.id}/commit`, { staff: adminCookie });
    assert.equal(c.status, 200);
    assert.equal(balance('NAI'), 150);
  });

  it('thống kê theo ngày', async () => {
    const r = await call('GET', '/api/admin/reports/daily?from=2026-12-09&to=2026-12-10', { staff: adminCookie });
    const byDate = Object.fromEntries(r.body.days.map((d: { date: string }) => [d.date, d]));
    assert.deepEqual(
      [byDate['2026-12-09'].topupVnd, byDate['2026-12-09'].vouchersX100, byDate['2026-12-09'].playersCredited, byDate['2026-12-09'].newPlayers],
      [91000, 910, 6, 6],
    );
    assert.deepEqual(
      [byDate['2026-12-10'].topupVnd, byDate['2026-12-10'].vouchersX100, byDate['2026-12-10'].playersCredited, byDate['2026-12-10'].newPlayers],
      [338000, 3380, 23, 20],
    );
  });

  it('hoàn tác lô rồi import lại được', async () => {
    const preview = await call('GET', `/api/admin/imports/${batch1}/rollback-preview`, { staff: adminCookie });
    assert.equal(preview.body.players.length, 6);
    const r = await call('POST', `/api/admin/imports/${batch1}/rollback`, { staff: adminCookie, body: { reason: 'Thử hoàn tác' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(balance('MEOMUOP99'), 0);
    assert.equal(balance('RONGDEN07'), 500);
    const again = await upload(FILE_0912, 'nhap-lai.xlsx');
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.equal(again.body.totals.counted, 7);
    assert.equal(again.body.totals.playersCreated, 0);
    await call('POST', `/api/admin/imports/${again.body.batch.id}/commit`, { staff: adminCookie });
    assert.equal(balance('MEOMUOP99'), 250);
    assert.equal(balance('RONGDEN07'), 640);
  });
});

describe('Người chơi', () => {
  it('đăng nhập bằng số điện thoại + mật khẩu mặc định, bị bắt đổi mật khẩu', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: '0900000001', password: '1' } });
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().mustChangePassword, true);
    const cookie = cookieOf(res, 'nv_player');
    const blocked = await call('GET', '/api/me/summary', { player: cookie });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.error.code, 'PASSWORD_CHANGE_REQUIRED');
    const same = await call('POST', '/api/me/password', { player: cookie, body: { newPassword: '1' } });
    assert.equal(same.status, 400);
    const ok = await call('POST', '/api/me/password', { player: cookie, body: { newPassword: 'abcd' } });
    assert.equal(ok.status, 200);
    const sum = await call('GET', '/api/me/summary', { player: cookie });
    assert.equal(sum.status, 200);
    assert.equal(sum.body.balanceX100, 10);
  });

  it('sai mật khẩu nhiều lần thì bị tạm khóa đăng nhập', async () => {
    for (let i = 0; i < 5; i++) {
      const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'caoxanh', password: 'sai' } });
      assert.equal(r.statusCode, 401);
    }
    const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'caoxanh', password: '1' } });
    assert.equal(r.statusCode, 429);
  });
});

describe('Đổi quà và khu nhân viên', () => {
  let sting = 0;
  let mi = 0;
  let staffCookie = '';

  it('admin tạo vật phẩm (giá lẻ 1,5 voucher, tồn kho 2)', async () => {
    const r = await call('POST', '/api/admin/shop/items', {
      staff: adminCookie,
      body: { name: 'Sting', category: 'Đồ uống', priceX100: 150, stock: 2 },
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    sting = r.body.id;
    const m = await call('POST', '/api/admin/shop/items', { staff: adminCookie, body: { name: 'Mì ly', priceX100: 100, stock: null } });
    mi = m.body.id;
  });

  it('đổi 2 Sting: trừ 3 voucher và hết hàng; hủy 1 đơn thì hoàn lại', async () => {
    const cookie = await loginPlayer('RONGDEN07');
    const r = await call('POST', '/api/redemptions', { player: cookie, body: { itemId: sting, quantity: 2 } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.match(r.body.code, /^DV-\d{6}$/);
    assert.equal(balance('RONGDEN07'), 340);
    const out = await call('POST', '/api/redemptions', { player: cookie, body: { itemId: sting, quantity: 1 } });
    assert.equal(out.body.error.code, 'OUT_OF_STOCK');
    const cancel = await call('POST', `/api/redemptions/${r.body.id}/cancel`, { player: cookie });
    assert.equal(cancel.body.status, 'CANCELLED');
    assert.equal(balance('RONGDEN07'), 640);
    assert.equal(one<{ stock: number }>(ctx.db, 'SELECT stock FROM shop_items WHERE id = :id', { id: sting })!.stock, 2);
  });

  it('bấm đổi 2 lần cùng lúc khi chỉ đủ voucher cho 1 món → chỉ 1 đơn thành công', async () => {
    const cookie = await loginPlayer('THOTRANG'); // đúng 1 voucher
    const results = await Promise.all([
      call('POST', '/api/redemptions', { player: cookie, body: { itemId: mi } }),
      call('POST', '/api/redemptions', { player: cookie, body: { itemId: mi } }),
    ]);
    assert.deepEqual(results.map((x) => x.status).sort(), [200, 409]);
    assert.equal(balance('THOTRANG'), 0);
  });

  it('nhân viên quầy: chỉ thấy khu nhân viên, giao quà và reset mật khẩu khách', async () => {
    const created = await call('POST', '/api/admin/staff', {
      staff: adminCookie,
      body: { username: 'nv.ca1', displayName: 'Nhân viên ca 1', role: 'STAFF', password: 'tamthoi1' },
    });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const login = await app.inject({ method: 'POST', url: '/api/admin/auth/login', payload: { username: 'nv.ca1', password: 'tamthoi1' } });
    staffCookie = cookieOf(login, 'nv_staff');
    assert.equal(login.json().mustChangePassword, true);
    const blocked = await call('GET', '/api/admin/redemptions?status=PENDING', { staff: staffCookie });
    assert.equal(blocked.body.error.code, 'PASSWORD_CHANGE_REQUIRED');
    const pw = await call('POST', '/api/admin/me/password', { staff: staffCookie, body: { currentPassword: 'tamthoi1', newPassword: 'nhanvien1' } });
    assert.equal(pw.status, 200);

    const queue = await call('GET', '/api/admin/redemptions?status=PENDING', { staff: staffCookie });
    assert.equal(queue.status, 200);
    assert.equal(queue.body.items.length, 1);
    const done = await call('POST', `/api/admin/redemptions/${queue.body.items[0].id}/fulfill`, { staff: staffCookie });
    assert.equal(done.body.status, 'FULFILLED');
    assert.equal(done.body.handledByName, 'Nhân viên ca 1');

    // Không được vào khu của Admin.
    assert.equal((await upload(FILE_0912, 'x.xlsx', staffCookie)).status, 403);
    assert.equal((await call('GET', '/api/admin/reports/overview', { staff: staffCookie })).status, 403);
    assert.equal((await call('PUT', '/api/admin/settings', { staff: staffCookie, body: { cafeName: 'X' } })).status, 403);

    const player = one<{ id: number }>(ctx.db, `SELECT id FROM players WHERE username = 'RONGDEN07'`)!;
    const reset = await call('POST', `/api/admin/players/${player.id}/reset-password`, { staff: staffCookie });
    assert.deepEqual(reset.body, { ok: true, defaultPassword: '1' });
    const relog = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'rongden07', password: '1' } });
    assert.equal(relog.json().mustChangePassword, true);
  });

  it('nhân viên từ chối đơn thì khách được hoàn voucher', async () => {
    const cookie = await loginPlayer('SONGSAO12');
    const r = await call('POST', '/api/redemptions', { player: cookie, body: { itemId: mi } });
    assert.equal(balance('SONGSAO12'), 120);
    const rej = await call('POST', `/api/admin/redemptions/${r.body.id}/reject`, { staff: staffCookie, body: { reason: 'Hết mì' } });
    assert.equal(rej.body.status, 'REJECTED');
    assert.equal(balance('SONGSAO12'), 220);
  });

  it('khóa tài khoản thì không đăng nhập được', async () => {
    const p = one<{ id: number }>(ctx.db, `SELECT id FROM players WHERE username = 'MEOMUOP99'`)!;
    await call('POST', `/api/admin/players/${p.id}/lock`, { staff: adminCookie });
    const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'MEOMUOP99', password: '1' } });
    assert.equal(r.statusCode, 403);
  });

  it('điều chỉnh voucher thủ công có ghi nhật ký', async () => {
    const p = one<{ id: number }>(ctx.db, `SELECT id FROM players WHERE username = 'HAICAU7'`)!;
    const r = await call('POST', `/api/admin/players/${p.id}/adjust`, { staff: adminCookie, body: { deltaX100: 500, note: 'Thưởng top tuần' } });
    assert.equal(r.body.balanceX100, 650);
    const audit = await call('GET', '/api/admin/audit', { staff: adminCookie });
    assert.ok(audit.body.items.some((a: { action: string }) => a.action === 'PLAYER_ADJUST'));
  });

  it('bất biến: số dư mỗi người = tổng nhật ký voucher', () => {
    const bad = all(
      ctx.db,
      `SELECT p.username FROM players p
       WHERE p.balance_x100 <> (SELECT COALESCE(SUM(delta_x100), 0) FROM voucher_ledger l WHERE l.player_id = p.id)`,
    );
    assert.deepEqual(bad, []);
  });
});
