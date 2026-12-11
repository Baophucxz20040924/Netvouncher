/**
 * Công cụ dòng lệnh.
 *   node src/cli.ts import-dry <file.xlsx> [...]   — xem trước kết quả import, KHÔNG ghi vào CSDL
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseRevenueFile } from './import/excel-parser.ts';
import { makeClassifier, RESULT_LABEL } from './import/row-classifier.ts';
import { planCredits } from './import/voucher-calc.ts';
import { formatVnd, formatVoucher } from './lib/text.ts';
import { DEFAULT_SETTINGS } from './modules/settings.ts';

const [command, ...args] = process.argv.slice(2);

if (command === 'import-dry' && args.length) {
  const classify = makeClassifier(DEFAULT_SETTINGS);
  for (const file of args) {
    const parsed = parseRevenueFile(fs.readFileSync(file));
    const rows = parsed.rows.map((r) => ({ ...r, c: classify(r, () => false) }));
    const counted = rows.filter((r) => r.c.result === 'COUNTED');
    const plan = planCredits(
      counted.map((r) => ({ username: r.username, usernameRaw: r.usernameRaw, date: r.date!, amountVnd: r.amountVnd! })),
      DEFAULT_SETTINGS.vndPerVoucher,
    );
    console.log(`\n=== ${path.basename(file)} (sheet "${parsed.sheetName}")`);
    console.log(`Dòng: ${rows.length} · Được tính: ${counted.length} · Bỏ qua: ${rows.length - counted.length}`);
    console.log(
      `Tiền hợp lệ: ${formatVnd(plan.reduce((s, p) => s + p.amountVnd, 0))} · Voucher: ${formatVoucher(plan.reduce((s, p) => s + p.deltaX100, 0))} · Người chơi: ${plan.length}`,
    );
    for (const r of rows.filter((x) => x.c.result !== 'COUNTED')) {
      console.log(`  Bỏ qua dòng ${r.rowNumber}: ${r.usernameRaw} ${formatVnd(r.amountVnd ?? 0)} — ${RESULT_LABEL[r.c.result]}: ${r.c.reason}`);
    }
    for (const r of counted.filter((x) => x.amountVnd! < 0)) {
      console.log(`  Trừ lại dòng ${r.rowNumber}: ${r.usernameRaw} ${formatVnd(r.amountVnd!)} lúc ${r.time ?? '?'}`);
    }
    const credited = new Set(plan.map((p) => p.username));
    const zeroed = [...new Set(counted.map((r) => r.username))].filter((u) => !credited.has(u));
    if (zeroed.length) console.log(`  Không cộng (nạp rồi bị trừ lại hết): ${zeroed.join(', ')}`);
    console.table(
      plan.map((p) => ({ 'Người dùng': p.username, 'Số lần nạp': p.topupCount, 'Tiền nạp': formatVnd(p.amountVnd), Voucher: formatVoucher(p.deltaX100) })),
    );
  }
} else {
  console.log('Cách dùng: node src/cli.ts import-dry <file.xlsx> [file2.xlsx ...]');
  process.exitCode = 1;
}
