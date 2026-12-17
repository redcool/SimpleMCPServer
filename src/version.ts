// ── Version / identity ──
// 单一版本来源：package.json。serverInfo、/rpc initialize、brain 上下文和
// 外部 MCP client 名称统一从这里读取，避免多处写死版本号。

import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const PACKAGE_JSON_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json');

let cachedVersion: string | null = null;

export function getServerVersion(): string {
  if (cachedVersion === null) {
    try {
      const pkg = JSON.parse(readFileSync(PACKAGE_JSON_PATH, 'utf8')) as { version?: unknown };
      cachedVersion = typeof pkg.version === 'string' && pkg.version ? pkg.version : '0.0.0';
    } catch {
      cachedVersion = '0.0.0';
    }
  }
  return cachedVersion;
}

export const SERVER_NAME = 'simple-mcp-server';
