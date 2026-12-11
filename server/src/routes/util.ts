import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { badRequest } from '../lib/errors.ts';

export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data ?? {});
  if (!r.success) {
    const issue = r.error.issues[0];
    const where = issue?.path.length ? ` (${issue.path.join('.')})` : '';
    throw badRequest(`Dữ liệu không hợp lệ${where}: ${issue?.message ?? ''}`.trim(), 'VALIDATION_ERROR');
  }
  return r.data;
}

export function idParam(req: FastifyRequest, name = 'id'): number {
  const v = Number((req.params as Record<string, string>)[name]);
  if (!Number.isInteger(v) || v <= 0) throw badRequest('Mã không hợp lệ.');
  return v;
}

export function pageQuery(req: FastifyRequest): number {
  const v = Number((req.query as Record<string, string>).page ?? 1);
  return Number.isInteger(v) && v > 0 ? v : 1;
}

export function strQuery(req: FastifyRequest, name: string): string | undefined {
  const v = (req.query as Record<string, unknown>)[name];
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

export const newPlayerPassword = z
  .string()
  .min(4, 'Mật khẩu cần ít nhất 4 ký tự')
  .max(64, 'Mật khẩu tối đa 64 ký tự');

export const newStaffPassword = z
  .string()
  .min(6, 'Mật khẩu nhân viên cần ít nhất 6 ký tự')
  .max(64, 'Mật khẩu tối đa 64 ký tự');
