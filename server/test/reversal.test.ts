/**
 * Dòng trừ lại tiền nạp nằm ở một lô import SAU lô đã cộng voucher (admin import giữa ngày rồi import lại cuối ngày).
 * Trường hợp này chưa gặp trong dữ liệu thật nhưng phải xử lý đúng: trừ voucher, không để số dư âm, hoàn tác được.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import type { Ctx } from '../src/context.ts';
import { all, one } from '../src/db/connection.ts';
import { buildTestApp, makeFnetFile, multipart } from './helpers.ts';

let app: FastifyInstance;
let ctx: Ctx;
let admin = '';

const row = (u: string, t: string, a: number) => [u, '11/12/2026', t, 'Tiền nạp hội viên', a, 'Tiền mặt', 'A'];
const MIDDAY = [row('NEGA', '10:00:00', 20000), row('NEGB', '10:05:00', 10000)];
const END_OF_DAY = [...MIDDAY, row('NEGA', '11:00:00', -20000), row('NEWNEG', '11:10:00', -10000), row('NEGB', '12:00:00', 5000)];

async function api(method: 'GET' | 'POST', url: string, payload?: object) {
  const res = await app.inject({ method, url, cookies: { nv_staff: admin }, payload });
  return { status: res.statusCode, body: res.json() };
}

async function upload(rows: Array<Array<string | number>>, name: string) {
  const mp = await multipart(makeFnetFile(rows), name);
  const res = await app.inject({ method: 'POST', url: '/api/admin/imports', cookies: { nv_staff: admin }, ...mp });
  assert.equal(res.statusCode, 200, res.body);
  return res.json();
}

const balance = (u: string) =>
  one<{ balance_x100: number }>(ctx.db, 'SELECT balance_x100 FROM players WHERE username = :u', { u })?.balance_x100;

before(async () => {
  ({ app, ctx } = await buildTestApp());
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

describe('Trừ lại tiền nạp ở lô import sau', () => {
  let secondBatch = 0;

  it('lô giữa ngày cộng voucher bình thường; NEGA đổi quà còn 0,5 voucher', async () => {
    const s = await upload(MIDDAY, 'giua-ngay.xlsx');
    assert.equal((await api('POST', `/api/admin/imports/${s.batch.id}/commit`)).status, 200);
    assert.deepEqual([balance('NEGA'), balance('NEGB')], [200, 100]);
    const id = one<{ id: number }>(ctx.db, `SELECT id FROM players WHERE username = 'NEGA'`)!.id;
    const adj = await api('POST', `/api/admin/players/${id}/adjust`, { deltaX100: -150, note: 'Giả lập đã đổi quà' });
    assert.equal(adj.status, 200, JSON.stringify(adj.body));
    assert.equal(balance('NEGA'), 50);
  });

  it('xem trước lô cuối ngày: chỉ tính dòng mới, trừ về 0 và cảnh báo phần thiếu', async () => {
    const s = await upload(END_OF_DAY, 'cuoi-ngay.xlsx');
    secondBatch = s.batch.id;
    assert.equal(s.byResult.find((x: { result: string }) => x.result === 'SKIPPED_DUPLICATE').rows, 2);
    assert.deepEqual(
      s.players.map((p: { username: string; deltaX100: number; balanceAfterX100: number; uncollectedX100: number }) => [
        p.username,
        p.deltaX100,
        p.balanceAfterX100,
        p.uncollectedX100,
      ]),
      [
        ['NEGA', -50, 0, 150],
        ['NEGB', 50, 150, 0],
      ],
    );
    assert.equal(s.totals.vouchersX100, 0);
    assert.ok(s.warnings.some((w: string) => w.startsWith('Có 2 dòng trừ lại tiền nạp')));
    assert.ok(s.warnings.some((w: string) => w.includes('Không cộng voucher cho NEWNEG')));
    assert.ok(s.warnings.some((w: string) => w.includes('Số dư của NEGA không đủ để trừ lại 1,5 voucher')));
  });

  it('xác nhận: NEGA về 0 (không âm), NEGB +0,5, không tạo tài khoản cho người chỉ bị trừ tiền', async () => {
    const r = await api('POST', `/api/admin/imports/${secondBatch}/commit`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([balance('NEGA'), balance('NEGB'), balance('NEWNEG')], [0, 150, undefined]);
    const note = one<{ note: string }>(
      ctx.db,
      `SELECT l.note FROM voucher_ledger l JOIN players p ON p.id = l.player_id WHERE p.username = 'NEGA' AND l.batch_id = :b`,
      { b: secondBatch },
    )!.note;
    assert.match(note, /Trừ lại tiền nạp; số dư không đủ nên còn 1,5 voucher chưa trừ/);
  });

  it('hoàn tác lô cuối ngày trả lại đúng số dư trước đó', async () => {
    const r = await api('POST', `/api/admin/imports/${secondBatch}/rollback`, { reason: 'Thử hoàn tác' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([balance('NEGA'), balance('NEGB')], [50, 100]);
    const bad = all(
      ctx.db,
      `SELECT p.username FROM players p LEFT JOIN voucher_ledger l ON l.player_id = p.id
       GROUP BY p.id HAVING p.balance_x100 <> COALESCE(SUM(l.delta_x100), 0) OR p.balance_x100 < 0`,
    );
    assert.deepEqual(bad, []);
  });
});
