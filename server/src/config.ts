import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const projectRoot = path.resolve(serverRoot, '..');
export const APP_VERSION = '0.1.0';

export interface AppConfig {
  port: number;
  host: string;
  /** Thư mục chứa CSDL, file upload, bản sao lưu. */
  dataDir: string;
  /** Thư mục giao diện đã build (web/dist). */
  webDist: string;
  /** Đường dẫn file CSDL; ':memory:' dùng cho kiểm thử. */
  dbFile: string;
  backups: boolean;
  logger: boolean;
}

interface FileConfig {
  port?: number;
  host?: string;
  dataDir?: string;
  webDist?: string;
}

/**
 * Thứ tự ưu tiên: biến môi trường > config.json > mặc định.
 * config.json nằm ở thư mục gốc dự án (hoặc đường dẫn trong NV_CONFIG);
 * đường dẫn tương đối trong file được tính từ vị trí của file.
 */
export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const configPath = process.env.NV_CONFIG ?? path.join(projectRoot, 'config.json');
  let file: FileConfig = {};
  if (fs.existsSync(configPath)) {
    // Bỏ BOM nếu file được lưu bằng Notepad / PowerShell 5.1.
    file = JSON.parse(fs.readFileSync(configPath, 'utf8').replace(/^﻿/, '')) as FileConfig;
  }
  const base = path.dirname(configPath);
  const dataDir = path.resolve(base, process.env.DATA_DIR ?? file.dataDir ?? 'data');
  return {
    port: Number(process.env.PORT ?? file.port ?? 8080),
    host: process.env.HOST ?? file.host ?? '0.0.0.0',
    dataDir,
    webDist: file.webDist ? path.resolve(base, file.webDist) : path.join(projectRoot, 'web', 'dist'),
    dbFile: path.join(dataDir, 'netvoucher.db'),
    backups: true,
    logger: true,
    ...overrides,
  };
}
