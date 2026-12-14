import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Ctx } from '../context.ts';
import { all, one, run, tx } from '../db/connection.ts';
import { badRequest, notFound } from '../lib/errors.ts';
import { nowVN } from '../lib/time.ts';
import { audit } from '../modules/audit.ts';
import { requireStaff, staffActor } from '../modules/auth.ts';
import { idParam, parse } from './util.ts';

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

const itemSchema = z.object({
  name: z.string().trim().min(1, 'Vui lòng nhập tên').max(100),
  description: z.string().trim().max(500).default(''),
  category: z.string().trim().max(50).default(''),
  /** Giá theo đơn vị 0,01 voucher; tối thiểu 0,1 voucher. */
  priceX100: z.number().int().min(10, 'Giá tối thiểu 0,1 voucher').max(1_000_000),
  stock: z.number().int().min(0).max(100_000).nullable().default(null),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().min(-10_000).max(10_000).default(0),
  /** > 0: quà giờ chơi, mỗi phần nạp bao nhiêu đồng vào tài khoản FNet (tự xác nhận qua ghi chú mã DV). */
  creditVnd: z.number().int().min(0).max(10_000_000).default(0),
});

const ITEM_ADMIN_SELECT = `
  SELECT i.id, i.name, i.description, i.image_path AS imagePath, i.category, i.price_x100 AS priceX100, i.stock,
         i.is_active AS isActive, i.sort_order AS sortOrder, i.updated_at AS updatedAt, i.credit_vnd AS creditVnd,
         (SELECT COUNT(*) FROM redemptions r WHERE r.item_id = i.id AND r.status IN ('PENDING','FULFILLED')) AS redeemedCount
  FROM shop_items i`;

/** Nhận diện ảnh theo nội dung file, không tin phần mở rộng hay mimetype do trình duyệt gửi. */
function detectImage(buf: Buffer): 'jpg' | 'png' | 'webp' | null {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

export function registerAdminShopRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db } = ctx;
  const adminOnly = requireStaff(ctx, ['ADMIN']);
  const itemsDir = path.join(ctx.config.dataDir, 'uploads', 'items');

  const getItem = (id: number) => {
    const item = one<Record<string, unknown>>(db, `${ITEM_ADMIN_SELECT} WHERE i.id = :id`, { id });
    if (!item) throw notFound('Không tìm thấy vật phẩm.');
    return item;
  };

  app.get('/api/admin/shop/items', { preHandler: adminOnly }, async () =>
    all(db, `${ITEM_ADMIN_SELECT} ORDER BY i.is_active DESC, i.sort_order, i.price_x100, i.id`),
  );

  app.post('/api/admin/shop/items', { preHandler: adminOnly }, async (req) => {
    const b = parse(itemSchema, req.body);
    const id = tx(db, () => {
      const newId = run(
        db,
        `INSERT INTO shop_items(name, description, category, price_x100, stock, is_active, sort_order, created_at, updated_at, credit_vnd)
         VALUES (:name, :description, :category, :price, :stock, :active, :sort, :at, :at, :credit)`,
        {
          name: b.name,
          description: b.description,
          category: b.category,
          price: b.priceX100,
          stock: b.stock,
          active: b.isActive ? 1 : 0,
          sort: b.sortOrder,
          credit: b.creditVnd,
          at: nowVN(),
        },
      ).lastInsertRowid;
      audit(db, staffActor(req), 'ITEM_CREATE', { type: 'shop_item', id: newId }, b);
      return newId;
    });
    return getItem(id);
  });

  app.put('/api/admin/shop/items/:id', { preHandler: adminOnly }, async (req) => {
    const id = idParam(req);
    const b = parse(itemSchema, req.body);
    tx(db, () => {
      getItem(id);
      run(
        db,
        `UPDATE shop_items SET name = :name, description = :description, category = :category, price_x100 = :price,
                stock = :stock, is_active = :active, sort_order = :sort, credit_vnd = :credit, updated_at = :at WHERE id = :id`,
        {
          name: b.name,
          description: b.description,
          category: b.category,
          price: b.priceX100,
          stock: b.stock,
          active: b.isActive ? 1 : 0,
          sort: b.sortOrder,
          credit: b.creditVnd,
          at: nowVN(),
          id,
        },
      );
      audit(db, staffActor(req), 'ITEM_UPDATE', { type: 'shop_item', id }, b);
    });
    return getItem(id);
  });

  app.post('/api/admin/shop/items/:id/image', { preHandler: adminOnly }, async (req) => {
    const id = idParam(req);
    const current = getItem(id);
    const file = await req.file({ limits: { fileSize: MAX_IMAGE_BYTES, files: 1 } });
    if (!file) throw badRequest('Chưa chọn ảnh.');
    const buf = await file.toBuffer();
    const ext = detectImage(buf);
    if (!ext) throw badRequest('Chỉ nhận ảnh JPG, PNG hoặc WEBP.', 'BAD_IMAGE');
    fs.mkdirSync(itemsDir, { recursive: true });
    const name = `item-${id}-${randomBytes(4).toString('hex')}.${ext}`;
    fs.writeFileSync(path.join(itemsDir, name), buf);
    const imagePath = `/uploads/items/${name}`;
    tx(db, () => {
      run(db, 'UPDATE shop_items SET image_path = :p, updated_at = :at WHERE id = :id', { p: imagePath, at: nowVN(), id });
      audit(db, staffActor(req), 'ITEM_IMAGE', { type: 'shop_item', id }, { imagePath });
    });
    const old = current.imagePath as string | null;
    if (old?.startsWith('/uploads/items/')) fs.rmSync(path.join(itemsDir, path.basename(old)), { force: true });
    return getItem(id);
  });
}
