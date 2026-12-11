import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as XLSX from 'xlsx';
import { buildApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';

export const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
export const FILE_0912 = path.join(FIXTURES, 'fnet-2026-12-09.xlsx');
export const FILE_1012 = path.join(FIXTURES, 'fnet-2026-12-10.xlsx');

export async function buildTestApp() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'netvoucher-test-'));
  const config = loadConfig({
    dataDir,
    dbFile: ':memory:',
    backups: false,
    logger: false,
    webDist: path.join(dataDir, 'no-web'),
  });
  return buildApp(config);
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
