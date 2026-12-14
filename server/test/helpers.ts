import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as XLSX from 'xlsx';
import { buildApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import type { FnetGift, FnetPayment, FnetSource } from '../src/fnet/source.ts';

export const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
export const FILE_0912 = path.join(FIXTURES, 'fnet-2026-12-09.xlsx');
export const FILE_1012 = path.join(FIXTURES, 'fnet-2026-12-10.xlsx');

export async function buildTestApp(opts: { fnet?: FnetSource } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'netvoucher-test-'));
  const config = loadConfig({
    dataDir,
    dbFile: ':memory:',
    backups: false,
    logger: false,
    webDist: path.join(dataDir, 'no-web'),
    fnet: undefined,
  });
  return buildApp(config, { fnet: opts.fnet });
}

/** FNet giả trong bộ nhớ: paymenttb (chỉ tiền nạp hội viên) và phiên chơi theo IP máy trạm. */
export class FakeFnet implements FnetSource {
  payments: FnetPayment[] = [];
  sessions = new Map<string, number>();
  private nextId = 1000;
  failing = false;

  pay(fnetUserId: number, date: string, time: string, amountVnd: number, machineName: string | null = null): FnetPayment {
    const p = { voucherId: this.nextId++, fnetUserId, date, time, amountVnd, machineName };
    this.payments.push(p);
    return p;
  }

  /** Giao dịch loại khác (tiền giờ vãng lai, tặng tiền): chỉ làm tăng VoucherId. */
  otherPayment(): void {
    this.nextId++;
  }

  private check() {
    if (this.failing) throw new Error('ECONNREFUSED giả lập');
  }

  async maxVoucherId() {
    this.check();
    return this.nextId - 1;
  }
  async topupsAfter(afterId: number, limit: number) {
    this.check();
    return this.payments.filter((p) => p.voucherId > afterId).slice(0, limit);
  }
  async topupsBetween(from: string, to: string) {
    this.check();
    return this.payments.filter((p) => p.date >= from && p.date <= to);
  }
  gifts: FnetGift[] = [];

  /** "Quản lý tặng tiền" có ghi chú (UserNote). */
  gift(fnetUserId: number, amountVnd: number, userNote: string, date = '2026-12-22', time = '12:00:00'): FnetGift {
    const g = { voucherId: this.nextId++, fnetUserId, date, time, amountVnd, userNote };
    this.gifts.push(g);
    return g;
  }
  async giftsAfter(afterId: number, limit: number) {
    this.check();
    return this.gifts.filter((g) => g.voucherId > afterId && g.userNote !== '').slice(0, limit);
  }
  async userAtIp(ip: string) {
    this.check();
    return this.sessions.get(ip) ?? null;
  }
  async close() {}
}

export async function multipart(buf: Buffer, filename: string) {
  const fd = new FormData();
  fd.append('file', new Blob([new Uint8Array(buf)]), filename);
  const req = new Request('http://localhost/', { method: 'POST', body: fd });
  return {
    payload: Buffer.from(await req.arrayBuffer()),
    headers: { 'content-type': req.headers.get('content-type')! },
  };
}

/** Tạo file Excel giống định dạng FNet từ các dòng dữ liệu. */
export function makeFnetFile(rows: Array<Array<string | number>>): Buffer {
  const aoa = [['Người dùng', 'Ngày', 'Thời điểm', 'Nguồn thu', 'Số tiền', 'Phương thức', 'Nhân viên'], ...rows];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Revenue');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

/** Đọc lại toàn bộ dòng dữ liệu (dạng chuỗi, như FNet xuất) của một file mẫu. */
export function readFnetRows(file: string): Array<Array<string | number>> {
  const wb = XLSX.read(fs.readFileSync(file), { type: 'buffer' });
  const aoa = XLSX.utils.sheet_to_json<Array<string | number>>(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true });
  return aoa.slice(1);
}
