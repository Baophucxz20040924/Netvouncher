import fs from 'node:fs';
import path from 'node:path';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { APP_VERSION, type AppConfig } from './config.ts';
import type { Ctx } from './context.ts';
import { openDb, schemaVersion, type DB } from './db/connection.ts';
import { createMysqlSource, type FnetSource } from './fnet/source.ts';
import { AppError, forbidden } from './lib/errors.ts';
import { nowVN } from './lib/time.ts';
import { registerAdminFnetRoutes } from './routes/admin-fnet.ts';
import { registerAdminImportRoutes } from './routes/admin-imports.ts';
import { registerAdminOpsRoutes } from './routes/admin-ops.ts';
import { registerAdminPlayerRoutes } from './routes/admin-players.ts';
import { registerAdminShopRoutes } from './routes/admin-shop.ts';
import { registerAdminSystemRoutes } from './routes/admin-system.ts';
import { registerPlayerRoutes } from './routes/player.ts';
import { registerWheelRoutes } from './routes/wheel.ts';

export interface BuiltApp {
  app: FastifyInstance;
  ctx: Ctx;
}

export async function buildApp(config: AppConfig, opts: { db?: DB; fnet?: FnetSource } = {}): Promise<BuiltApp> {
  fs.mkdirSync(config.dataDir, { recursive: true });
  const db = opts.db ?? openDb(config.dbFile);

  const app = Fastify({
    logger: config.logger ? { level: 'info' } : false,
    bodyLimit: 1024 * 1024,
    trustProxy: false,
  });
  const fnet = opts.fnet ?? (config.fnet ? createMysqlSource(config.fnet) : undefined);
  const ctx: Ctx = { db, config, log: app.log, fnet };

  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 10 } });

  // Chống CSRF: ngoài cookie SameSite=Strict, request thay đổi dữ liệu phải đến từ chính trang này.
  app.addHook('onRequest', async (req) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return;
    const origin = req.headers.origin;
    if (origin) {
      let host = '';
      try {
        host = new URL(origin).host;
      } catch {
        /* origin hỏng */
      }
      if (host !== req.headers.host) {
        req.log.warn({ origin, host: req.headers.host, url: req.url }, 'Chặn request khác nguồn gốc (Origin không khớp Host)');
        throw forbidden(
          `Yêu cầu không hợp lệ (sai nguồn gốc): trang đang mở ở "${host || origin}" nhưng gửi tới "${req.headers.host ?? '?'}". Hãy mở trang bằng đúng địa chỉ của server rồi thử lại.`,
          'BAD_ORIGIN',
        );
      }
    }
  });

  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'same-origin');
    reply.header(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; object-src 'none'; frame-ancestors 'none'",
    );
    return payload;
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) {
      return reply.code(err.status).send({ error: { code: err.code, message: err.message, details: err.details } });
    }
    const e = err as { code?: string; statusCode?: number; message?: string };
    if (e.code === 'FST_REQ_FILE_TOO_LARGE') {
      return reply.code(413).send({ error: { code: 'FILE_TOO_LARGE', message: 'File quá lớn.' } });
    }
    if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500) {
      return reply.code(e.statusCode).send({ error: { code: e.code ?? 'BAD_REQUEST', message: 'Yêu cầu không hợp lệ.' } });
    }
    req.log.error({ err }, 'Lỗi không mong muốn');
    return reply.code(500).send({ error: { code: 'INTERNAL', message: 'Có lỗi xảy ra trên máy chủ. Vui lòng thử lại.' } });
  });

  app.get('/api/health', async () => ({ ok: true, version: APP_VERSION, schema: schemaVersion(db), time: nowVN() }));

  registerPlayerRoutes(app, ctx);
  registerAdminSystemRoutes(app, ctx);
  registerAdminImportRoutes(app, ctx);
  registerAdminFnetRoutes(app, ctx);
  registerAdminPlayerRoutes(app, ctx);
  registerAdminShopRoutes(app, ctx);
  registerAdminOpsRoutes(app, ctx);
  registerWheelRoutes(app, ctx);

  // Ảnh vật phẩm do admin tải lên.
  const itemsDir = path.join(config.dataDir, 'uploads', 'items');
  fs.mkdirSync(itemsDir, { recursive: true });
  await app.register(fastifyStatic, { root: itemsDir, prefix: '/uploads/items/', decorateReply: false, index: false });

  // Giao diện React đã build; mọi đường dẫn không phải /api trả về index.html (SPA).
  const hasWeb = fs.existsSync(path.join(config.webDist, 'index.html'));
  if (hasWeb) await app.register(fastifyStatic, { root: config.webDist, prefix: '/', wildcard: false });

  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/') || req.url.startsWith('/uploads/') || req.method !== 'GET') {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Không tìm thấy.' } });
    }
    if (!hasWeb) return reply.code(404).type('text/plain; charset=utf-8').send('Chưa build giao diện: chạy "npm run build".');
    return reply.type('text/html; charset=utf-8').sendFile('index.html');
  });

  app.addHook('onClose', async () => {
    if (!opts.db) db.close();
    if (fnet && !opts.fnet) await fnet.close();
  });

  return { app, ctx };
}
