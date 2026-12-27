// Configuração, arquivos de dados (token/código de pareamento), rede e banner.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const APP_ID = 'oob-remote';
export const VERSION = '1.0.0';
export const PAIR_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const DEFAULT_PORT = 8787;
export const DEFAULT_HOST = '0.0.0.0';

const libDir = path.dirname(fileURLToPath(import.meta.url));
export const bridgeDir = path.resolve(libDir, '..');
export const mobileRemoteDir = path.resolve(bridgeDir, '..');
export const defaultProjectDir = path.resolve(bridgeDir, '..', '..');
export const defaultAppDir = path.join(mobileRemoteDir, 'app');
export const defaultDataDir = path.join(bridgeDir, 'data');

function boolOr(v, fallback) {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    if (s === '1' || s === 'true' || s === 'yes' || s === 'on') return true;
    if (s === '0' || s === 'false' || s === 'no' || s === 'off') return false;
  }
  if (typeof v === 'number') return v !== 0;
  return fallback;
}

function intOr(v, fallback) {
  const n = typeof v === 'number' ? v : Number.parseInt(String(v ?? ''), 10);
  return Number.isFinite(n) ? n : fallback;
}

export function loadConfig(overrides = {}) {
  const env = process.env;
  const port = intOr(overrides.port ?? env.OOB_PORT, DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Porta inválida: ${overrides.port ?? env.OOB_PORT}`);
  }
  return {
    host: overrides.host ?? env.OOB_HOST ?? DEFAULT_HOST,
    port,
    projectDir: path.resolve(overrides.projectDir ?? env.OOB_PROJECT_DIR ?? defaultProjectDir),
    appDir: path.resolve(overrides.appDir ?? env.OOB_APP_DIR ?? defaultAppDir),
    dataDir: path.resolve(overrides.dataDir ?? env.OOB_DATA_DIR ?? defaultDataDir),
    serverName: overrides.serverName ?? env.OOB_SERVER_NAME ?? os.hostname(),
    serviceFile: overrides.serviceFile ?? (env.OOB_OPENCODE_SERVICE_FILE || undefined),
    opencodeUrl: overrides.opencodeUrl ?? env.OOB_OPENCODE_URL,
    opencodePassword: overrides.opencodePassword ?? env.OOB_OPENCODE_PASSWORD,
    pairCodeOverride: overrides.pairCode ?? env.OOB_PAIR_CODE,
    heartbeatMs: Math.max(1000, intOr(overrides.heartbeatMs ?? env.OOB_HEARTBEAT_MS, 15000)),
    throttleMs: Math.max(0, intOr(overrides.throttleMs ?? env.OOB_THROTTLE_MS, 200)),
    generalRateMax: Math.max(1, intOr(overrides.generalRateMax ?? env.OOB_RATE_MAX, 600)),
    pairRateMax: Math.max(1, intOr(overrides.pairRateMax ?? env.OOB_PAIR_RATE_MAX, 5)),
    rateWindowMs: Math.max(1000, intOr(overrides.rateWindowMs ?? env.OOB_RATE_WINDOW_MS, 60000)),
    reconnectBaseMs: Math.max(50, intOr(overrides.reconnectBaseMs ?? env.OOB_RECONNECT_BASE_MS, 1000)),
    reconnectMaxMs: Math.max(100, intOr(overrides.reconnectMaxMs ?? env.OOB_RECONNECT_MAX_MS, 15000)),
    autoApprove: boolOr(overrides.autoApprove ?? env.OOB_AUTO_APPROVE, false),
    log: overrides.log ?? ((...a) => console.log(...a)),
  };
}

/** Gera um código de pareamento (8 chars do alfabeto sem ambíguos). */
export function generatePairCode() {
  const bytes = crypto.randomBytes(8);
  let out = '';
  for (let i = 0; i < 8; i++) out += PAIR_ALPHABET[bytes[i] % PAIR_ALPHABET.length];
  return out;
}

export function formatPairCode(code) {
  const c = normalizePairCode(code);
  return c.length === 8 ? `${c.slice(0, 4)}-${c.slice(4)}` : c;
}

/** Normaliza código digitado: maiúsculo, só A-Z0-9 (aceita sem hífen/minúsculo). */
export function normalizePairCode(input) {
  return String(input ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Garante data dir + config.json com token. Retorna { config, configPath }. */
export function initDataDir(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const configPath = path.join(dataDir, 'config.json');
  let config = null;
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) config = parsed;
  } catch {
    config = null;
  }
  let changed = false;
  if (!config) {
    config = { token: crypto.randomBytes(32).toString('hex'), createdAt: Date.now(), version: 1 };
    changed = true;
  } else if (typeof config.token !== 'string' || !config.token.trim()) {
    config.token = crypto.randomBytes(32).toString('hex');
    config.createdAt = config.createdAt ?? Date.now();
    config.version = config.version ?? 1;
    changed = true;
  }
  if (changed) {
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
  }
  return { config, configPath };
}

export function writePairCodeFile(dataDir, code) {
  const file = path.join(dataDir, 'pair-code.txt');
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file, formatPairCode(code) + '\n', 'utf8');
  } catch {
    // não-fatal
  }
  return file;
}

/** IPs IPv4 não-internos, ordenados (LAN primeiro). */
export function lanAddresses() {
  const ifaces = os.networkInterfaces();
  const out = [];
  for (const list of Object.values(ifaces)) {
    for (const addr of list || []) {
      if (!addr || addr.internal) continue;
      const fam = typeof addr.family === 'string' ? addr.family : addr.family === 4 ? 'IPv4' : 'IPv6';
      if (fam !== 'IPv4') continue;
      if (addr.address.startsWith('169.254.')) continue;
      out.push(addr.address);
    }
  }
  const score = (ip) => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 3);
  return [...new Set(out)].sort((a, b) => score(a) - score(b) || a.localeCompare(b));
}

export function formatBanner({ serverName, scope, opencode, port, lanIps, pairCode }) {
  const lines = [];
  lines.push('============================================================');
  lines.push(`  Oobliterated Remote — Ponte do PC  v${VERSION}`);
  lines.push('============================================================');
  lines.push(`  Projeto (escopo):     ${scope.label}  (${scope.directory})`);
  if (opencode?.url) {
    lines.push(`  OpenCode:             ${opencode.connected ? 'online' : 'offline (aguardando...)'} — ${opencode.url}${opencode.version ? ` (v${opencode.version})` : ''}`);
  } else {
    lines.push('  OpenCode:             offline (serviço não encontrado — aguardando...)');
  }
  lines.push(`  Este PC:              http://localhost:${port}`);
  if (lanIps.length > 0) {
    lines.push(`  Na rede local:        ${lanIps.map((ip) => `http://${ip}:${port}`).join('  ')}`);
  }
  lines.push(`  Código de pareamento: ${formatPairCode(pairCode)}`);
  lines.push('');
  if (lanIps.length > 0) {
    lines.push(`  Abra no Chrome do celular: http://${lanIps[0]}:${port}`);
  } else {
    lines.push(`  Abra no Chrome do celular: http://<IP-do-PC>:${port}`);
  }
  lines.push('  (O código aparece no terminal do PC; ele muda a cada pareamento.)');
  lines.push('============================================================');
  return lines.join('\n');
}
