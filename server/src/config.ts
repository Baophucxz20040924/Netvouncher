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
  /** Kết nối CHỈ ĐỌC tới MySQL của FNet (tạo bằng deploy/fnet-create-readonly-user.ps1). Không có = không đọc FNet. */
  fnet?: FnetConfig;
}

export interface FnetConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  /** Bao lâu đọc giao dịch mới một lần (giây). Mặc định 30. */
  pollSeconds: number;
}

interface FileConfig {
  port?: number;
  host?: string;
  dataDir?: string;
  webDist?: string;
  fnet?: Partial<FnetConfig> & { enabled?: boolean };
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
    fnet: fnetConfig(file.fnet),
    ...overrides,
  };
}

function fnetConfig(f: FileConfig['fnet']): FnetConfig | undefined {
  if (!f || f.enabled === false || !f.user || !f.password) return undefined;
  return {
    host: f.host ?? '127.0.0.1',
    port: Number(f.port ?? 3306),
    user: f.user,
    password: f.password,
    database: f.database ?? 'fnet',
    pollSeconds: Math.max(5, Number(f.pollSeconds ?? 30)),
  };
}
