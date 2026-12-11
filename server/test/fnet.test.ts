/**
 * Đọc trực tiếp CSDL FNet: voucher cộng theo UserId ngay khi nạp; tên học từ file Excel (không cộng voucher);
 * tự đăng nhập theo máy trạm; seed tên; không cộng giao dịch có trước lúc bắt đầu.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { SYSTEM_ACTOR, type Ctx } from '../src/context.ts';
import { all, one } from '../src/db/connection.ts';
import { clearMachineCache } from '../src/fnet/machine.ts';
import { applyNames, matchNames } from '../src/fnet/names.ts';
import { getState, pollOnce } from '../src/fnet/sync.ts';
import { parseRevenueFile } from '../src/import/excel-parser.ts';
import { buildTestApp, FakeFnet, makeFnetFile, multipart } from './helpers.ts';

let app: FastifyInstance;
let ctx: Ctx;
const fnet = new FakeFnet();
let admin = '';

const D = '2026-12-22'; // thứ Ba
const DMY = '22/12/2026';
const excelRow = (u: string, t: string, a: number, source = 'Tiền nạp hội viên') => [u, DMY, t, source, a, 'Tiền mặt', 'A'];

const player = (username: string) =>
  one<{ id: number; balance_x100: number; name_confirmed: number; status: string; lifetime_topup_vnd: number }>(
    ctx.db,
    'SELECT id, balance_x100, name_confirmed, status, lifetime_topup_vnd FROM players WHERE username = :u',
    { u: username },
  );
const ledgerCount = () => one<{ n: number }>(ctx.db, 'SELECT COUNT(*) AS n FROM voucher_ledger')!.n;

async function api(method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) {
  const res = await app.inject({ method, url, cookies: { nv_staff: admin }, payload });
  return { status: res.statusCode, body: res.json() };
}

async function uploadNames(rows: Array<Array<string | number>>) {
  const mp = await multipart(makeFnetFile(rows), 'thong-ke.xlsx');
  const res = await app.inject({ method: 'POST', url: '/api/admin/fnet/names', cookies: { nv_staff: admin }, ...mp });
  return { status: res.statusCode, body: res.json() };
}

before(async () => {
  // Lịch sử có sẵn trong FNet trước khi Net Voucher chạy: không được cộng.
  fnet.pay(100, '2026-12-20', '09:00:00', 500000);
  fnet.otherPayment();
  ({ app, ctx } = await buildTestApp({ fnet }));
  const res = await app.inject({
    method: 'POST',
    url: '/api/admin/setup',
    payload: { username: 'chuquan', displayName: 'Chủ quán', password: 'matkhau123' },
  });
  admin = res.cookies.find((c) => c.name === 'nv_staff')!.value;
});
after(async () => {
  await app.close();
});

describe('Đọc tiền nạp trực tiếp từ FNet', () => {
  it('lần đọc đầu chỉ ghi nhớ vị trí, KHÔNG cộng giao dịch cũ', async () => {
    await pollOnce(ctx, fnet);
    assert.equal(getState(ctx.db, 'cursor'), '1001');
    assert.equal(ledgerCount(), 0);
    assert.equal(one<{ n: number }>(ctx.db, 'SELECT COUNT(*) AS n FROM players')!.n, 0);
  });

  it('khách mới nạp 20.000đ: có ngay 2 voucher ở tài khoản "chưa xác nhận" #101', async () => {
    fnet.pay(101, D, '10:00:00', 20000, 'MAY-03');
    fnet.otherPayment(); // tiền giờ khách vãng lai / tặng tiền: không đọc
    assert.equal(await pollOnce(ctx, fnet), 1);
    const p = player('#101')!;
    assert.equal(p.balance_x100, 200);
    assert.equal(p.name_confirmed, 0);
    assert.equal(p.lifetime_topup_vnd, 20000);
    const l = one<{ note: string; amount_vnd: number }>(ctx.db, 'SELECT note, amount_vnd FROM voucher_ledger ORDER BY id DESC LIMIT 1')!;
    assert.equal(l.amount_vnd, 20000);
    assert.match(l.note, /Nạp 20\.000đ lúc 10:00 \(MAY-03\)/);
  });

  it('đọc lại không cộng trùng', async () => {
    assert.equal(await pollOnce(ctx, fnet), 0);
    assert.equal(player('#101')!.balance_x100, 200);
  });

  it('tính trên tiền nạp ròng trong ngày: nạp 15.000đ rồi 15.000đ = 3 voucher; trừ lại 15.000đ còn 3,5 (tổng 35.000đ)', async () => {
    fnet.pay(101, D, '11:00:00', 15000);
    fnet.pay(101, D, '11:05:00', 15000);
    await pollOnce(ctx, fnet);
    assert.equal(player('#101')!.balance_x100, 500);
    fnet.pay(101, D, '11:06:00', -15000);
    await pollOnce(ctx, fnet);
    assert.equal(player('#101')!.balance_x100, 350);
    const day = one<{ credited_x100: number; credited_vnd: number; credited_topups: number }>(
      ctx.db,
      'SELECT * FROM fnet_day_credits WHERE fnet_user_id = 101',
    )!;
    assert.deepEqual([day.credited_x100, day.credited_vnd, day.credited_topups], [350, 35000, 2]);
  });

  it('lẻ voucher làm tròn theo cả ngày (5.500đ + 5.500đ = 1,1 voucher)', async () => {
    fnet.pay(103, D, '12:00:00', 5500);
    await pollOnce(ctx, fnet);
    fnet.pay(103, D, '12:30:00', 5500);
    await pollOnce(ctx, fnet);
    assert.equal(player('#103')!.balance_x100, 110);
  });

  it('trừ lại tiền khi số dư không đủ: chỉ trừ về 0, không âm', async () => {
    const id = player('#103')!.id;
    const adj = await api('POST', `/api/admin/players/${id}/adjust`, { deltaX100: -100, note: 'Giả lập đã đổi quà' });
    assert.equal(adj.status, 200);
    fnet.pay(103, D, '13:00:00', -11000);
    await pollOnce(ctx, fnet);
    assert.equal(player('#103')!.balance_x100, 0);
  });

  it('FNet mất kết nối: ghi lỗi, không thay đổi gì; nối lại thì đọc tiếp', async () => {
    fnet.pay(104, D, '14:00:00', 10000);
    fnet.failing = true;
    await pollOnce(ctx, fnet);
    assert.match(getState(ctx.db, 'last_error')!, /ECONNREFUSED/);
    assert.equal(player('#104'), undefined);
    fnet.failing = false;
    await pollOnce(ctx, fnet);
    assert.equal(getState(ctx.db, 'last_error'), null);
    assert.equal(player('#104')!.balance_x100, 100);
  });

  it('thứ Hai (đã tặng tiền nạp x2): ghi nhận tiền thực nạp nhưng KHÔNG cộng voucher', async () => {
    const MON = '2026-12-21';
    fnet.pay(105, MON, '09:00:00', 50000);
    fnet.pay(105, MON, '09:30:00', -10000);
    await pollOnce(ctx, fnet);
    const p = player('#105')!;
    assert.deepEqual([p.balance_x100, p.lifetime_topup_vnd], [0, 40000]);
    const notes = all<{ note: string; delta_x100: number }>(ctx.db, 'SELECT note, delta_x100 FROM voucher_ledger WHERE player_id = :id', { id: p.id });
    assert.ok(notes.every((n) => n.delta_x100 === 0));
    assert.match(notes[0].note, /thứ Hai đã tặng tiền nạp nên không cộng voucher/);
    // Ngày thường vẫn cộng như cũ.
    fnet.pay(105, D, '09:00:00', 10000);
    await pollOnce(ctx, fnet);
    assert.equal(player('#105')!.balance_x100, 100);
  });

  it('đổi cài đặt: bỏ thứ Hai khỏi danh sách thì thứ Hai được cộng voucher', async () => {
    const r = await api('PUT', '/api/admin/settings', { noVoucherWeekdays: [] });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    fnet.pay(107, '2026-12-28', '09:00:00', 20000);
    await pollOnce(ctx, fnet);
    assert.equal(player('#107')!.balance_x100, 200);
    await api('PUT', '/api/admin/settings', { noVoucherWeekdays: [1] });
  });

  it('import Excel để cộng voucher bị chặn khi đang đọc FNet (tránh cộng hai lần)', async () => {
    const mp = await multipart(makeFnetFile([excelRow('SAOBANG', '10:00:00', 20000)]), 'a.xlsx');
    const res = await app.inject({ method: 'POST', url: '/api/admin/imports', cookies: { nv_staff: admin }, ...mp });
    assert.equal(res.statusCode, 409);
    assert.equal(res.json().error.code, 'FNET_MODE');
  });

  it('báo cáo theo ngày tính cả voucher cộng từ FNet', async () => {
    const r = await api('GET', `/api/admin/reports/daily?from=${D}&to=${D}`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const day = (r.body.days as Array<{ date: string; topupVnd: number; newPlayers: number }>).find((d) => d.date === D)!;
    assert.equal(day.topupVnd, 35000 + 0 + 10000 + 10000); // #101 ròng 35.000đ, #103 ròng 0đ, #104 và #105 mỗi người 10.000đ
  });

  it('trang trạng thái liệt kê hội viên chưa xác nhận kèm ngày cần xuất file', async () => {
    const r = await api('GET', '/api/admin/fnet/status');
    assert.equal(r.body.enabled, true);
    const u = (r.body.unconfirmed as Array<{ username: string; topupDates: string[]; lastMachine: string | null }>).find(
      (x) => x.username === '#101',
    )!;
    assert.deepEqual(u.topupDates, [D]);
    assert.equal(u.lastMachine, 'MAY-03');
  });
});

describe('Đăng nhập', () => {
  it('tài khoản chưa xác nhận không đăng nhập bằng mật khẩu được', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: '#101', password: '1' } });
    assert.equal(r.statusCode, 401);
  });

  it('tự đăng nhập theo máy: vào thẳng, không bắt đổi mật khẩu; khách rời máy thì phiên hết hiệu lực', async () => {
    clearMachineCache();
    fnet.sessions.set('192.168.100.150', 101);
    const login = await app.inject({ method: 'POST', url: '/api/auth/machine', remoteAddress: '192.168.100.150' });
    assert.equal(login.statusCode, 200, login.body);
    assert.equal(login.json().mustChangePassword, false);
    assert.equal(login.json().nameConfirmed, false);
    const cookie = login.cookies.find((c) => c.name === 'nv_player')!.value;
    const me = await app.inject({ method: 'GET', url: '/api/me/summary', cookies: { nv_player: cookie }, remoteAddress: '192.168.100.150' });
    assert.equal(me.statusCode, 200, me.body);
    assert.equal(me.json().balanceX100, 350);

    // Cookie mang sang máy khác: không dùng được.
    const other = await app.inject({ method: 'GET', url: '/api/me', cookies: { nv_player: cookie }, remoteAddress: '192.168.100.151' });
    assert.equal(other.statusCode, 401);

    // Khách khác ngồi vào máy (phiên cũ đã bị xóa ở trên nên đăng nhập lại để kiểm tra trường hợp đổi người).
    const again = await app.inject({ method: 'POST', url: '/api/auth/machine', remoteAddress: '192.168.100.150' });
    const cookie2 = again.cookies.find((c) => c.name === 'nv_player')!.value;
    fnet.sessions.set('192.168.100.150', 104);
    clearMachineCache();
    const after = await app.inject({ method: 'GET', url: '/api/me', cookies: { nv_player: cookie2 }, remoteAddress: '192.168.100.150' });
    assert.equal(after.statusCode, 401);
  });

  it('máy chưa đăng nhập FNet thì báo rõ', async () => {
    clearMachineCache();
    const r = await app.inject({ method: 'POST', url: '/api/auth/machine', remoteAddress: '192.168.100.199' });
    assert.equal(r.statusCode, 401);
    assert.equal(r.json().error.code, 'NO_FNET_SESSION');
  });

  it('khách ngồi máy nhưng chưa từng nạp: vẫn vào được, số dư 0', async () => {
    clearMachineCache();
    fnet.sessions.set('192.168.100.160', 555);
    const r = await app.inject({ method: 'POST', url: '/api/auth/machine', remoteAddress: '::ffff:192.168.100.160' });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().balanceX100, 0);
    assert.equal(r.json().username, '#555');
  });
});

describe('Học tên từ file Excel (không cộng voucher)', () => {
  it('điền tên thật cho #101, giữ nguyên số dư, sau đó đăng nhập bằng tên được', async () => {
    const before = ledgerCount();
    const r = await uploadNames([
      excelRow('SAOBANG', '10:00:00', 20000),
      excelRow('SAOBANG', '11:00:00', 15000),
      excelRow('MAY-07', '10:30:00', 12000, 'Tiền giờ Khách vãng lai'),
    ]);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.named, 1);
    assert.equal(r.body.usersMatched, 1);
    assert.equal(ledgerCount(), before, 'không được ghi thêm voucher');
    assert.equal(player('#101'), undefined);
    const p = player('SAOBANG')!;
    assert.deepEqual([p.balance_x100, p.name_confirmed], [350, 1]);
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'saobang', password: '1' } });
    assert.equal(login.statusCode, 200, login.body);
  });

  it('import lại cùng file: không đổi gì', async () => {
    const r = await uploadNames([excelRow('SAOBANG', '10:00:00', 20000)]);
    assert.equal(r.body.unchanged, 1);
    assert.equal(r.body.named, 0);
  });

  it('dòng trong file không có trong FNet được liệt kê', async () => {
    const r = await uploadNames([excelRow('MAQUAI', '23:59:00', 77000)]);
    assert.equal(r.body.unmatchedCount, 1);
    assert.equal(r.body.usersMatched, 0);
  });

  it('UserId thứ hai cùng tên (FNet có tên trùng): gộp số dư vào tài khoản có sẵn', async () => {
    fnet.pay(106, D, '15:00:00', 30000);
    await pollOnce(ctx, fnet);
    assert.equal(player('#106')!.balance_x100, 300);
    const r = await uploadNames([excelRow('SAOBANG', '15:00:00', 30000)]);
    assert.equal(r.body.merged, 1);
    assert.equal(player('SAOBANG')!.balance_x100, 650);
    assert.equal(player('#106')!.balance_x100, 0);
    assert.equal(player('#106')!.status, 'LOCKED');
    // Lần nạp sau của UserId 106 vào thẳng SAOBANG.
    fnet.pay(106, D, '16:00:00', 10000);
    await pollOnce(ctx, fnet);
    assert.equal(player('SAOBANG')!.balance_x100, 750);
  });

  it('UserId đã có tên mà file ghi tên khác: không đổi, báo lại', async () => {
    const r = await uploadNames([excelRow('TENKHAC', '10:00:00', 20000)]);
    assert.equal(r.body.mismatched.length, 1);
    assert.ok(player('SAOBANG'));
    assert.equal(player('TENKHAC'), undefined);
  });
});

describe('Seed tên trước khi chạy thật', () => {
  it('chỉ tạo tài khoản với số dư 0, không ghi tiền nạp hay voucher', () => {
    const rows = parseRevenueFile(
      makeFnetFile([
        ['GAUCON12', '20/12/2026', '09:00:00', 'Tiền nạp hội viên', 500000, 'Tiền mặt', 'A'],
        ['GAUCON12', '20/12/2026', '09:00:00', 'Quản lý tặng tiền', 50000, 'Tiền mặt', 'A'],
      ]),
    ).rows;
    const before = ledgerCount();
    const m = matchNames(rows, [{ voucherId: 1, fnetUserId: 100, date: '2026-12-20', time: '09:00:00', amountVnd: 500000, machineName: null }], [
      'Tiền nạp hội viên',
    ]);
    assert.equal(m.matches.length, 1);
    const r = applyNames(ctx.db, m.matches, 'SEED', SYSTEM_ACTOR);
    assert.equal(r.created, 1);
    const p = player('GAUCON12')!;
    assert.deepEqual([p.balance_x100, p.lifetime_topup_vnd, p.name_confirmed], [0, 0, 1]);
    assert.equal(ledgerCount(), before);
    const link = all<{ name_source: string }>(ctx.db, 'SELECT name_source FROM fnet_users WHERE fnet_user_id = 100');
    assert.deepEqual(link.map((l) => l.name_source), ['SEED']);
  });

  it('khách đã seed tên nạp tiền: cộng thẳng vào tài khoản có tên', async () => {
    fnet.pay(100, D, '17:00:00', 25000);
    await pollOnce(ctx, fnet);
    assert.equal(player('GAUCON12')!.balance_x100, 250);
    assert.equal(player('#100'), undefined);
  });
});
