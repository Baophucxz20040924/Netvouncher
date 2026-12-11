/**
 * Các tình huống bỏ nhầm file: cùng một file hai lần, file xuất lại từ FNet (khác byte, cùng nội dung),
 * hai bản xem trước của cùng một ngày được xác nhận cả hai, file xuất nhiều ngày chồng lên ngày đã cộng.
 * Dùng hai file mẫu ngày 09/12 và 10/12/2026 (dữ liệu giả, cùng định dạng FNet).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import type { Ctx } from '../src/context.ts';
import { all, one } from '../src/db/connection.ts';
import { buildTestApp, FILE_0912, FILE_1012, makeFnetFile, multipart, readFnetRows } from './helpers.ts';

const DAY1 = FILE_0912; // 9 dòng, 7 dòng nạp hợp lệ: 91.000đ → 9,1 voucher
const DAY2 = FILE_1012; // 32 dòng, 31 dòng nạp hợp lệ: 333.000đ → 33,3 voucher

let app: FastifyInstance;
let ctx: Ctx;
let admin = '';

async function upload(buf: Buffer, name: string) {
  const mp = await multipart(buf, name);
  const res = await app.inject({ method: 'POST', url: '/api/admin/imports', cookies: { nv_staff: admin }, ...mp });
  return { status: res.statusCode, body: res.json() };
}

async function commit(id: number) {
  const res = await app.inject({ method: 'POST', url: `/api/admin/imports/${id}/commit`, cookies: { nv_staff: admin } });
  return { status: res.statusCode, body: res.json() };
}

const totalBalance = () => one<{ t: number }>(ctx.db, 'SELECT COALESCE(SUM(balance_x100), 0) AS t FROM players')!.t;
const playerCount = () => one<{ n: number }>(ctx.db, 'SELECT COUNT(*) AS n FROM players')!.n;

/**
 * Giả lập "xuất lại từ FNet": cùng các giao dịch nhưng là một file khác (khác byte, khác mã SHA-256).
 * Thêm dòng tổng cộng ở cuối như một số bản FNet xuất ra; hệ thống tự bỏ qua dòng này.
 */
const reExport = (file: string) => {
  const rows = readFnetRows(file);
  const total = rows.reduce((sum, r) => sum + Number(r[4]), 0);
  return makeFnetFile([...rows, ['Tổng cộng', '', '', '', total, '', '']]);
};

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

describe('Bỏ nhầm file trùng', () => {
  it('tải cùng một file 2 lần rồi xác nhận cả 2 bản xem trước: chỉ bản đầu được cộng', async () => {
    const buf = fs.readFileSync(DAY1);
    const a = await upload(buf, 'ngay 1.xlsx');
    const b = await upload(buf, 'ngay 1 (1).xlsx'); // chưa xác nhận bản nào nên vẫn cho xem trước
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.equal((await commit(a.body.batch.id)).status, 200);
    assert.equal(totalBalance(), 910);

    const second = await commit(b.body.batch.id);
    assert.equal(second.status, 409);
    assert.equal(second.body.error.code, 'DUPLICATE_FILE');
    assert.equal(totalBalance(), 910, 'không cộng thêm voucher nào');
  });

  it('tải lại file đã xác nhận: bị chặn ngay khi tải lên, báo lô nào đã import', async () => {
    const r = await upload(fs.readFileSync(DAY1), 'ngay 1 - lan 3.xlsx');
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'DUPLICATE_FILE');
    assert.match(r.body.error.message, /đã được import ở lô #\d+/);
  });

  it('xuất lại cùng ngày từ FNet (file khác nhưng cùng giao dịch): 0 dòng được tính, 0 voucher', async () => {
    const before = [totalBalance(), playerCount()];
    const r = await upload(reExport(DAY1), 'xuat lai ngay 1.xlsx');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.totals.counted, 0);
    assert.equal(r.body.totals.vouchersX100, 0);
    const reasons = Object.fromEntries(r.body.byResult.map((x: { result: string; rows: number }) => [x.result, x.rows]));
    assert.deepEqual(reasons, { SKIPPED_SOURCE: 2, SKIPPED_DUPLICATE: 7 });
    assert.ok(r.body.warnings.some((w: string) => w.includes('đã có lô import')));
    assert.ok(r.body.warnings.some((w: string) => w.includes('Không có giao dịch nào được tính')));
    assert.equal((await commit(r.body.batch.id)).status, 200);
    assert.deepEqual([totalBalance(), playerCount()], before, 'số dư và số tài khoản không đổi');
  });

  it('hai bản xuất lại của cùng một ngày mới, xác nhận cả hai: chỉ cộng một lần', async () => {
    const a = await upload(fs.readFileSync(DAY2), 'ngay 2.xlsx');
    const b = await upload(reExport(DAY2), 'ngay 2 xuat lai.xlsx');
    assert.equal(a.body.totals.vouchersX100, 3330);
    assert.equal(b.body.totals.vouchersX100, 3330, 'lúc xem trước cả hai đều chưa được cộng');
    assert.equal((await commit(b.body.batch.id)).status, 200);
    const later = await commit(a.body.batch.id); // khi xác nhận, hệ thống kiểm tra lại với dữ liệu mới nhất
    assert.equal(later.status, 200);
    assert.equal(later.body.batch.totalVouchersX100, 0);
    assert.equal(totalBalance(), 910 + 3330);
  });

  it('file xuất 2 ngày (09/12 + 10/12) sau khi đã cộng cả hai: chỉ dòng mới phát sinh được tính', async () => {
    const rows = [...readFnetRows(DAY1), ...readFnetRows(DAY2)];
    rows.push(['RONGDEN07', '10/12/2026', '21:50:00', 'Tiền nạp hội viên', 20000, 'Tiền mặt', 'A']); // giao dịch phát sinh sau
    const r = await upload(makeFnetFile(rows), 'xuat 2 ngay.xlsx');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.totals.counted, 1);
    assert.equal(r.body.totals.vouchersX100, 200);
    assert.ok(r.body.warnings.some((w: string) => w.includes('File chứa 2 ngày khác nhau')));
    assert.equal((await commit(r.body.batch.id)).status, 200);
    assert.equal(totalBalance(), 910 + 3330 + 200);
  });

  it('mỗi giao dịch chỉ được tính đúng một lần; số dư = tổng nhật ký', () => {
    const dup = all(
      ctx.db,
      `SELECT fingerprint FROM import_rows WHERE result = 'COUNTED' AND is_active = 1 GROUP BY fingerprint HAVING COUNT(*) > 1`,
    );
    assert.deepEqual(dup, []);
    const bad = all(
      ctx.db,
      `SELECT p.username FROM players p LEFT JOIN voucher_ledger l ON l.player_id = p.id
       GROUP BY p.id HAVING p.balance_x100 <> COALESCE(SUM(l.delta_x100), 0)`,
    );
    assert.deepEqual(bad, []);
  });
});
