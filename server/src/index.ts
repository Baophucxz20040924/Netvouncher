import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { startPolling } from './fnet/sync.ts';
import { startupBackup } from './jobs/backup.ts';

const config = loadConfig();
const { app, ctx } = await buildApp(config);

await startupBackup(ctx);
await app.listen({ port: config.port, host: config.host });
let stopPolling = () => {};
if (ctx.fnet && config.fnet) {
  stopPolling = startPolling(ctx, ctx.fnet, config.fnet.pollSeconds);
  app.log.info(`Đọc tiền nạp trực tiếp từ FNet mỗi ${config.fnet.pollSeconds} giây`);
}
app.log.info(`Net Voucher đang chạy: http://localhost:${config.port} (dữ liệu: ${config.dataDir})`);

// Tắt máy cuối ngày / dừng service: đóng CSDL gọn gàng.
let closing = false;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK'] as const) {
  process.on(signal, () => {
    if (closing) return;
    closing = true;
    app.log.info(`Nhận ${signal}, đang dừng...`);
    stopPolling();
    app
      .close()
      .then(() => process.exit(0))
      .catch(() => process.exit(1));
  });
}
