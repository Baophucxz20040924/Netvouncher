import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { startupBackup } from './jobs/backup.ts';

const config = loadConfig();
const { app, ctx } = await buildApp(config);

await startupBackup(ctx);
await app.listen({ port: config.port, host: config.host });
app.log.info(`Net Voucher đang chạy: http://localhost:${config.port} (dữ liệu: ${config.dataDir})`);

// Tắt máy cuối ngày / dừng service: đóng CSDL gọn gàng.
let closing = false;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK'] as const) {
  process.on(signal, () => {
    if (closing) return;
    closing = true;
    app.log.info(`Nhận ${signal}, đang dừng...`);
    app
      .close()
      .then(() => process.exit(0))
      .catch(() => process.exit(1));
  });
}
