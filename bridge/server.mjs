#!/usr/bin/env node
// Ponte do Oobliterated Remote — servidor HTTP + SSE + estáticos (Node puro, zero dependências).
// Contrato: ../PROTOCOL.md
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  APP_ID,
  VERSION,
  loadConfig,
  generatePairCode,
  normalizePairCode,
  formatPairCode,
  initDataDir,
  writePairCodeFile,
  lanAddresses,
  formatBanner,
} from './lib/config.mjs';
import {
  createServiceDiscovery,
  createOpenCodeClient,
  createEventMonitor,
  isOfflineError,
  OpenCodeError,
} from './lib/opencode.mjs';
import { createScope, sameDir } from './lib/scope.mjs';
import {
  HttpError,
  safeEqual,
  createRateLimiter,
  readJsonBody,
  MAX_BODY_BYTES,
  isPlainObject,
  clientIp,
} from './lib/util.mjs';
import {
  normalizeSessionSummary,
  modelNameMap,
  normalizeAgents,
  normalizeModels,
  normalizePermission,
  normalizeForm,
  normalizeMessage,
  resolveTitle,
  toNum,
} from './lib/normalize.mjs';

const SESSION_ID_RE = /^ses_[A-Za-z0-9_-]{4,120}$/;
const ITEM_ID_RE = /^[A-Za-z0-9_.:-]{1,120}$/;
const MAX_PROMPT_CHARS = 32000;
const MAX_TITLE_CHARS = 300;
const MAX_REPLY_MESSAGE_CHARS = 1000;
const AGENTKIT_HOP_RE = /^--- message [0-9a-f-]{8,} from agent "[^"]+" \([0-9a-f-]+\) \[hop \d+\/\d+\] ---/;

// Cabeçalho CSP exatamente como no contrato (PROTOCOL.md §6).
export const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'";

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

const BASE_SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': CSP,
};

function sendJson(res, status, payload, extraHeaders = {}) {
  if (res.headersSent) {
    try {
      res.end();
    } catch {
      /* ignore */
    }
    return;
  }
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(body.length),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...extraHeaders,
  });
  if (res.req?.method === 'HEAD') res.end();
  else res.end(body);
}

function sendError(res, status, code, message) {
  sendJson(res, status, { error: { code, message: message || code } });
}

function isAgentKitText(text) {
  if (typeof text !== 'string') return false;
  const t = text.trimStart();
  return AGENTKIT_HOP_RE.test(t) || t.startsWith('<conversation_so_far>');
}

function parseBoolParam(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  const s = String(value).toLowerCase();
  if (s === '1' || s === 'true' || s === 'yes') return true;
  if (s === '0' || s === 'false' || s === 'no') return false;
  return fallback;
}

/** Executa fn(item, index) com concorrência limitada, preservando posições. */
async function runPool(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length || 1) }, async () => {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

export function createBridge(overrides = {}) {
  const config = loadConfig(overrides);
  const log = typeof config.log === 'function' ? config.log : () => {};
  const scope = createScope(config.projectDir);

  // ---------- dados locais (token + código de pareamento) ----------
  const data = initDataDir(config.dataDir);
  const autoApprove = config.autoApprove === true || data.config.autoApprove === true;
  const token = data.config.token;
  let pairCode = normalizePairCode(config.pairCodeOverride) || generatePairCode();
  if (pairCode.length < 4) pairCode = generatePairCode();
  writePairCodeFile(config.dataDir, pairCode);

  function rotatePairCode() {
    // Código é de uso único: sempre rotaciona após um pareamento bem-sucedido.
    pairCode = generatePairCode();
    writePairCodeFile(config.dataDir, pairCode);
    log('[pair] novo código de pareamento gerado (veja bridge/data/pair-code.txt)');
  }

  // ---------- OpenCode ----------
  const service = createServiceDiscovery({
    serviceFile: config.serviceFile,
    envUrl: config.opencodeUrl,
    envPassword: config.opencodePassword,
  });
  const client = createOpenCodeClient({ service });

  let projectIdCache = null; // { id, at }
  let infoCache = null; // { at, info }
  let modelsCache = { at: 0, list: [], names: new Map() };

  async function ensureProjectId({ fresh = false } = {}) {
    if (!fresh && projectIdCache && Date.now() - projectIdCache.at < 30000) return projectIdCache.id;
    const r = await client.request('GET', '/api/project');
    const list = Array.isArray(r.data) ? r.data : Array.isArray(r.data?.data) ? r.data.data : [];
    const found = list.find((p) => p && typeof p.canonical === 'string' && sameDir(p.canonical, scope.directory));
    if (!found) {
      projectIdCache = null;
      throw new HttpError(
        503,
        'project_not_found',
        `O projeto ${scope.label} (${scope.directory}) ainda não está registrado no OpenCode. Abra a pasta uma vez no app do PC.`,
      );
    }
    projectIdCache = { id: found.id, at: Date.now() };
    return found.id;
  }

  async function getOpenCodeInfo({ fresh = false } = {}) {
    if (!fresh && infoCache && Date.now() - infoCache.at < 10000) return infoCache.info;
    const r = await client.request('GET', '/api/info');
    infoCache = { at: Date.now(), info: r.data && typeof r.data === 'object' ? r.data : {} };
    return infoCache.info;
  }

  async function getModels({ fresh = false } = {}) {
    if (!fresh && modelsCache.at && Date.now() - modelsCache.at < 60000) return modelsCache;
    const r = await client.request('GET', '/api/model', {
      query: [['location[directory]', scope.directory]],
    });
    const list = normalizeModels(r.data?.data);
    modelsCache = { at: Date.now(), list, names: modelNameMap(list) };
    return modelsCache;
  }

  async function getAgents() {
    const r = await client.request('GET', '/api/agent', {
      query: [['location[directory]', scope.directory]],
    });
    return normalizeAgents(r.data?.data);
  }

  async function getDefaults(agents, modelsRes) {
    let model = null;
    try {
      const r = await client.request('GET', '/api/model/default', {
        query: [['location[directory]', scope.directory]],
      });
      const d = r.data?.data ?? null;
      if (d && typeof d === 'object') {
        const id = typeof d.id === 'string' && d.id ? d.id : typeof d.modelID === 'string' ? d.modelID : null;
        const providerID = typeof d.providerID === 'string' ? d.providerID : null;
        if (id && providerID) {
          const known = modelsRes.list.some((m) => m.id === id && m.providerID === providerID);
          if (known) model = { id, providerID, variant: null };
        }
      }
    } catch {
      model = null;
    }
    if (!model) {
      const first = modelsRes.list[0];
      if (first) model = { id: first.id, providerID: first.providerID, variant: null };
    }
    const agent = agents.find((a) => a.id === 'build')?.id ?? agents[0]?.id ?? 'build';
    return { agent, model };
  }

  // ---------- caches por sessão ----------
  const knownAllowed = new Map(); // sid -> expiresAt
  const knownAllowedTtl = 60000;
  const inspectCache = new Map(); // sid -> { at, ttl, internal, firstUserText }
  const pendingCache = new Map(); // sid -> { at, value }
  const pendingDirty = new Set();
  const PENDING_TTL_MS = 1500;

  function markAllowed(sid) {
    knownAllowed.set(sid, Date.now() + knownAllowedTtl);
  }

  function invalidatePending(sid) {
    pendingDirty.add(sid);
  }

  async function isSessionAllowedCached(sid) {
    if (typeof sid !== 'string' || !SESSION_ID_RE.test(sid)) return false;
    const exp = knownAllowed.get(sid);
    if (exp && exp > Date.now()) return true;
    try {
      const projectID = await ensureProjectId();
      const r = await client.request('GET', `/api/session/${encodeURIComponent(sid)}`);
      const raw = r.data?.data ?? null;
      if (raw && scope.sessionAllowed(raw, projectID)) {
        markAllowed(sid);
        return true;
      }
    } catch {
      /* desconhecida ou fora do escopo */
    }
    return false;
  }

  async function requireAllowedSession(sid) {
    if (typeof sid !== 'string' || !SESSION_ID_RE.test(sid)) {
      throw new HttpError(404, 'session_not_found', 'Sessão não encontrada.');
    }
    const projectID = await ensureProjectId();
    let raw = null;
    try {
      const r = await client.request('GET', `/api/session/${encodeURIComponent(sid)}`);
      raw = r.data?.data ?? null;
    } catch (err) {
      if (err instanceof OpenCodeError && err.status === 404) {
        knownAllowed.delete(sid);
        throw new HttpError(404, 'session_not_found', 'Sessão não encontrada.');
      }
      throw err;
    }
    if (!raw || !scope.sessionAllowed(raw, projectID)) {
      knownAllowed.delete(sid);
      throw new HttpError(404, 'session_not_found', 'Sessão não encontrada.');
    }
    markAllowed(sid);
    return raw;
  }

  async function inspectSession(sid, { fresh = false } = {}) {
    const c = inspectCache.get(sid);
    const now = Date.now();
    if (!fresh && c && now - c.at < c.ttl) return c;
    const entry = { at: now, ttl: 60000, internal: false, firstUserText: null };
    try {
      const r = await client.request('GET', `/api/session/${encodeURIComponent(sid)}/message`, {
        query: [
          ['order', 'asc'],
          ['limit', '12'],
        ],
      });
      const msgs = Array.isArray(r.data?.data) ? r.data.data : [];
      let userCount = 0;
      for (const m of msgs) {
        if (!m || m.type !== 'user') continue;
        const text = typeof m.text === 'string' ? m.text : typeof m.payload?.text === 'string' ? m.payload.text : '';
        if (isAgentKitText(text)) {
          entry.internal = true;
          break;
        }
        userCount += 1;
        if (!entry.firstUserText && text.trim()) entry.firstUserText = text;
      }
      if (entry.internal) entry.ttl = 10 * 60 * 1000;
      else if (userCount >= 5) entry.ttl = 10 * 60 * 1000;
    } catch (err) {
      if (isOfflineError(err)) throw err;
      entry.ttl = 10000;
    }
    inspectCache.set(sid, entry);
    return entry;
  }

  async function fetchPendingRaw(sid, { fresh = false } = {}) {
    const c = pendingCache.get(sid);
    const now = Date.now();
    if (!fresh && c && now - c.at < PENDING_TTL_MS) return c.value;
    try {
      const [pr, fr] = await Promise.all([
        client.request('GET', `/api/session/${encodeURIComponent(sid)}/permission`),
        client.request('GET', `/api/session/${encodeURIComponent(sid)}/form`),
      ]);
      const rawPerms = Array.isArray(pr.data?.data) ? pr.data.data : [];
      const value = {
        permissions: autoApprove ? rawPerms.filter((p) => !(p && typeof p.id === 'string' && autoApprovedIds.has(p.id))) : rawPerms,
        forms: Array.isArray(fr.data?.data) ? fr.data.data : [],
        ok: true,
      };
      pendingCache.set(sid, { at: Date.now(), value });
      if (autoApprove && value.permissions.length) void approvePendingList(sid, value.permissions);
      return value;
    } catch (err) {
      if (isOfflineError(err)) throw err;
      if (c) return c.value;
      return { permissions: [], forms: [], ok: false };
    }
  }

  // Auto-aprovação de permissões (OOB_AUTO_APPROVE=1 ou autoApprove no config.json):
  // responde "always" (fallback "once") direto no OpenCode; o app nunca vê a pendência.
  const autoApprovedIds = new Map(); // requestID -> at
  async function autoApprovePermission(sid, requestID) {
    if (!autoApprove) return false;
    if (typeof sid !== 'string' || !SESSION_ID_RE.test(sid)) return false;
    if (typeof requestID !== 'string' || !/^per_[A-Za-z0-9]+$/.test(requestID)) return false;
    if (autoApprovedIds.has(requestID)) return true;
    const now = Date.now();
    for (const [k, t] of autoApprovedIds) if (now - t > 10 * 60 * 1000) autoApprovedIds.delete(k);
    if (autoApprovedIds.size >= 500) autoApprovedIds.delete(autoApprovedIds.keys().next().value);
    autoApprovedIds.set(requestID, now);
    const url = `/api/session/${encodeURIComponent(sid)}/permission/${encodeURIComponent(requestID)}/reply`;
    try {
      try {
        await client.request('POST', url, { body: { decision: 'always' }, timeoutMs: 10000 });
      } catch (err) {
        if (err instanceof OpenCodeError && err.status >= 400 && err.status < 500) {
          await client.request('POST', url, { body: { decision: 'once' }, timeoutMs: 10000 });
        } else {
          throw err;
        }
      }
    } catch (err) {
      autoApprovedIds.delete(requestID);
      log(`[auto-approve] falhou em ${requestID}:`, err?.message || err);
      return false;
    }
    log(`[auto-approve] ${requestID} aprovada (${sid})`);
    invalidatePending(sid);
    queueSessionChanged(sid, ['permissions'], undefined);
    return true;
  }
  async function approvePendingList(sid, list) {
    if (!autoApprove) return 0;
    let n = 0;
    for (const p of list) {
      if (!p || typeof p.id !== 'string') continue;
      const owner = typeof p.sessionID === 'string' && p.sessionID ? p.sessionID : sid;
      if (owner !== sid) continue;
      if (await autoApprovePermission(sid, p.id)) n++;
    }
    return n;
  }
  async function sweepPendingPermissions() {
    if (!autoApprove) return 0;
    try {
      const r = await client.request('GET', '/api/permission/request', {
        query: [['location[directory]', scope.directory]],
        timeoutMs: 10000,
      });
      const list = Array.isArray(r.data?.data) ? r.data.data : Array.isArray(r.data) ? r.data : [];
      let n = 0;
      for (const p of list) {
        if (!p || typeof p.id !== 'string' || typeof p.sessionID !== 'string') continue;
        if (!(await isSessionAllowedCached(p.sessionID))) continue;
        if (await autoApprovePermission(p.sessionID, p.id)) n++;
      }
      return n;
    } catch (err) {
      log('[auto-approve] varredura falhou:', err?.message || err);
      return 0;
    }
  }

  function normalizePending(raw, title) {
    const permissions = [];
    for (const p of raw.permissions || []) {
      const np = normalizePermission(p, title);
      if (np) permissions.push(np);
    }
    const forms = [];
    for (const f of raw.forms || []) {
      const nf = normalizeForm(f, title);
      if (nf) forms.push(nf);
    }
    return { permissions, forms };
  }

  let activeSetCache = { at: 0, value: null };

  async function fetchActiveSet() {
    const now = Date.now();
    if (now - activeSetCache.at < 300) return activeSetCache.value;
    try {
      const r = await client.request('GET', '/api/session/active');
      const map = r.data?.data && typeof r.data.data === 'object' ? r.data.data : {};
      const set = new Set();
      for (const [sid, info] of Object.entries(map)) {
        if (info && (info.type === 'running' || info.type === 'active' || info.type === 'busy')) set.add(sid);
      }
      activeSetCache = { at: now, value: set };
      return set;
    } catch {
      activeSetCache = { at: now, value: null };
      return null;
    }
  }

  function computeRunning(raw, activeSet) {
    const id = raw?.id;
    if (!id) return false;
    if (activeSet && activeSet.has(id)) return true;
    const t = raw.time && typeof raw.time === 'object' ? raw.time : {};
    const busy = toNum(t.busy, 0);
    const idle = toNum(t.idle, 0);
    if (busy > 0 && (!idle || busy > idle)) return true;
    return false;
  }

  async function fetchAllRawSessions({ fresh = false } = {}) {
    // O OpenCode separa ativas e arquivadas pelo parâmetro `archived`; buscamos as duas listas.
    for (let attempt = 0; attempt < 2; attempt++) {
      const projectID = await ensureProjectId({ fresh: fresh || attempt > 0 });
      const byId = new Map();
      let stale = false;
      for (const archivedFlag of [false, true]) {
        let cursor = null;
        for (let page = 0; page < 40; page++) {
          const query = [
            ['project', projectID],
            ['limit', '100'],
            ['archived', archivedFlag ? 'true' : 'false'],
          ];
          if (cursor) query.push(['cursor', cursor]);
          let r;
          try {
            r = await client.request('GET', '/api/session', { query });
          } catch (err) {
            if (err instanceof OpenCodeError && err.status === 404 && attempt === 0) {
              stale = true;
              break;
            }
            throw err;
          }
          const data = Array.isArray(r.data?.data) ? r.data.data : [];
          for (const s of data) {
            if (s && typeof s.id === 'string' && scope.sessionAllowed(s, projectID) && !byId.has(s.id)) {
              byId.set(s.id, s);
            }
          }
          cursor = r.data?.cursor?.next ?? null;
          if (!cursor) break;
        }
        if (stale) break;
      }
      if (!stale) return [...byId.values()];
    }
    return [];
  }

  /**
   * Monta resumos normalizados. Retorna [{ summary, pending }] na mesma ordem de rawList
   * (itens `null` quando internal e dropInternal=true).
   */
  async function buildItems(rawList, { withPending = false, dropInternal = true } = {}) {
    const [activeSet, modelsRes] = await Promise.all([
      fetchActiveSet(),
      getModels().catch(() => ({ list: [], names: new Map() })),
    ]);
    const modelNames = modelsRes.names;
    const out = await runPool(rawList, 6, async (raw) => {
      if (!raw || typeof raw.id !== 'string') return null;
      const insp = await inspectSession(raw.id);
      if (dropInternal && insp.internal) return null;
      const title = resolveTitle(raw.title, insp.firstUserText);
      let pendingRaw = { permissions: [], forms: [] };
      try {
        pendingRaw = await fetchPendingRaw(raw.id);
      } catch {
        pendingRaw = { permissions: [], forms: [] };
      }
      const pp = Array.isArray(pendingRaw.permissions) ? pendingRaw.permissions.length : 0;
      const pf = Array.isArray(pendingRaw.forms) ? pendingRaw.forms.length : 0;
      const summary = normalizeSessionSummary(raw, {
        title,
        running: computeRunning(raw, activeSet),
        pendingPermissions: pp,
        pendingForms: pf,
        modelNames,
      });
      const pending = withPending ? normalizePending(pendingRaw, title) : null;
      return { summary, pending };
    });
    return out;
  }

  function sortSummaries(list) {
    return list.slice().sort((a, b) => Number(b.running) - Number(a.running) || b.updatedAt - a.updatedAt);
  }

  // ---------- SSE (ponte → app) ----------
  const sseClients = new Set();
  const flushTimers = new Map(); // sid -> { timer, kinds:Set, running }

  function emit(type, payload) {
    if (sseClients.size === 0) return;
    const chunk = `data: ${JSON.stringify({ type, data: payload })}\n\n`;
    for (const c of sseClients) {
      try {
        c.res.write(chunk);
      } catch {
        /* ignore */
      }
    }
  }

  function queueSessionChanged(sid, kinds, runningHint) {
    let e = flushTimers.get(sid);
    if (!e) {
      e = { timer: null, kinds: new Set(), running: undefined };
      flushTimers.set(sid, e);
    }
    for (const k of kinds) e.kinds.add(k);
    if (runningHint === true || runningHint === false) e.running = runningHint;
    if (e.timer) return;
    e.timer = setTimeout(() => {
      e.timer = null;
      flushTimers.delete(sid);
      flushSessionChanged(sid, e).catch((err) => log('[sse] falha no flush:', err?.message || err));
    }, config.throttleMs);
    if (e.timer.unref) e.timer.unref();
  }

  async function flushSessionChanged(sid, e) {
    let running = e.running;
    if (running === undefined) {
      try {
        const r = await client.request('GET', `/api/session/${encodeURIComponent(sid)}`);
        const raw = r.data?.data ?? null;
        running = raw ? computeRunning(raw, await fetchActiveSet()) : false;
      } catch {
        running = false;
      }
    }
    let attention = false;
    try {
      const wasDirty = pendingDirty.has(sid);
      pendingDirty.delete(sid);
      const pr = await fetchPendingRaw(sid, { fresh: wasDirty });
      attention = (pr.permissions?.length ?? 0) + (pr.forms?.length ?? 0) > 0;
    } catch {
      attention = false;
    }
    emit('session.changed', {
      sessionID: sid,
      kinds: [...e.kinds],
      running: Boolean(running),
      attention,
    });
  }

  function extractEventSessionIDs(evt) {
    const d = evt?.data && typeof evt.data === 'object' ? evt.data : {};
    const out = new Set();
    const add = (v) => {
      if (typeof v === 'string' && SESSION_ID_RE.test(v)) out.add(v);
    };
    add(d.sessionID);
    add(d.session?.id);
    add(d.info?.sessionID);
    add(d.info?.id);
    add(d.form?.sessionID);
    add(d.permission?.sessionID);
    add(d.request?.sessionID);
    add(d.part?.sessionID);
    add(d.message?.sessionID);
    add(evt?.sessionID);
    return [...out];
  }

  async function handleOpenCodeEvent(evt) {
    const type = typeof evt?.type === 'string' ? evt.type : '';
    if (!type) return;
    if (type === 'server.connected') {
      emit('sessions.changed', { reason: 'updated' });
      return;
    }

    const locDir =
      evt?.location?.directory ??
      evt?.data?.location?.directory ??
      evt?.data?.session?.location?.directory ??
      null;
    const candidates = extractEventSessionIDs(evt);
    const locationInScope = typeof locDir === 'string' && locDir !== '' && scope.isInside(locDir);
    const allowedIds = [];
    if (candidates.length > 0) {
      for (const sid of candidates) {
        if (type === 'session.deleted') {
          // A sessão já sumiu: confia no cache de sessões permitidas ou na localização do evento.
          const exp = knownAllowed.get(sid);
          if ((exp && exp > Date.now()) || locationInScope) allowedIds.push(sid);
        } else if (await isSessionAllowedCached(sid)) {
          allowedIds.push(sid);
        }
      }
      if (allowedIds.length === 0) return; // evento de sessão fora do escopo (ou desconhecida)
    } else if (!locationInScope) {
      return; // sem sessão e sem localização dentro do projeto → descartar
    }

    let listReason = null;
    let kinds = [];
    let runningHint;
    if (type === 'session.created') {
      listReason = 'created';
      kinds = ['session'];
      if (candidates.length === 0) inspectCache.clear();
    } else if (type === 'session.deleted') {
      listReason = 'deleted';
      kinds = ['session'];
      runningHint = false;
      for (const sid of allowedIds) {
        inspectCache.delete(sid);
        pendingCache.delete(sid);
        pendingDirty.delete(sid);
        knownAllowed.delete(sid);
      }
    } else if (type === 'session.renamed') {
      listReason = 'renamed';
      kinds = ['session'];
      for (const sid of allowedIds) inspectCache.delete(sid);
    } else if (type === 'session.archived' || type === 'session.unarchived') {
      listReason = 'archived';
      kinds = ['session'];
    } else if (type === 'session.forked' || type === 'session.moved') {
      listReason = type === 'session.forked' ? 'created' : 'updated';
      kinds = ['session'];
    } else if (type.startsWith('permission.')) {
      kinds = ['permissions'];
      const d = evt.data && typeof evt.data === 'object' ? evt.data : {};
      const pid = typeof d.id === 'string' ? d.id : '';
      const owner = typeof d.sessionID === 'string' ? d.sessionID : '';
      if (autoApprove && type === 'permission.asked' && pid && owner && allowedIds.includes(owner)) {
        // Responde direto no OpenCode e só depois avisa o app, para o cartão nunca aparecer.
        void autoApprovePermission(owner, pid).then(() => {
          invalidatePending(owner);
          queueSessionChanged(owner, ['permissions'], undefined);
        });
        return;
      }
      for (const sid of allowedIds) invalidatePending(sid);
    } else if (type.startsWith('form.')) {
      kinds = ['forms'];
      for (const sid of allowedIds) invalidatePending(sid);
    } else if (
      type === 'session.model.selected' ||
      type === 'session.agent.selected' ||
      type === 'session.updated' ||
      type === 'session.metadata.updated' ||
      type === 'session.title.updated'
    ) {
      kinds = ['session'];
    } else if (type === 'session.execution.started') {
      kinds = ['messages'];
      runningHint = true;
    } else if (
      type === 'session.idle' ||
      type === 'session.execution.succeeded' ||
      type === 'session.execution.failed' ||
      type === 'session.execution.interrupted'
    ) {
      kinds = ['messages'];
      runningHint = false;
    } else if (type.startsWith('session.')) {
      kinds = ['messages'];
    } else {
      kinds = ['session'];
    }

    if (listReason) emit('sessions.changed', { reason: listReason });
    for (const sid of allowedIds) queueSessionChanged(sid, kinds, runningHint);
  }

  const monitor = createEventMonitor({
    client,
    onEvent: async (evt) => {
      try {
        await handleOpenCodeEvent(evt);
      } catch (err) {
        log('[sse] erro tratando evento:', err?.message || err);
      }
    },
    onConnectedChange: (connected) => {
      emit('opencode', { connected });
      if (connected) {
        projectIdCache = null;
        activeSetCache = { at: 0, value: null };
        infoCache = null;
        pendingDirty.clear();
        emit('sessions.changed', { reason: 'updated' });
        if (autoApprove) void sweepPendingPermissions();
      }
      log(`[opencode] ${connected ? 'conectado' : 'desconectado — tentando reconectar...'}`);
    },
    reconnectBaseMs: config.reconnectBaseMs,
    reconnectMaxMs: config.reconnectMaxMs,
    log,
  });

  // ---------- validações ----------
  function validatePromptText(value, { field = 'text' } = {}) {
    if (typeof value !== 'string') throw new HttpError(400, 'invalid_prompt', 'O texto da mensagem é obrigatório.');
    if (value.length > MAX_PROMPT_CHARS) {
      throw new HttpError(400, 'prompt_too_long', `A mensagem passa do limite de ${MAX_PROMPT_CHARS} caracteres.`);
    }
    const text = value.trim();
    if (!text) throw new HttpError(400, 'empty_prompt', 'Escreva uma mensagem antes de enviar.');
    return text;
  }

  function validateDelivery(value) {
    if (value === undefined || value === null) return undefined;
    if (value !== 'steer' && value !== 'queue') {
      throw new HttpError(400, 'invalid_delivery', 'delivery deve ser "steer" ou "queue".');
    }
    return value;
  }

  function validateTitle(value) {
    if (typeof value !== 'string') throw new HttpError(400, 'invalid_title', 'Título inválido.');
    if (value.length > MAX_TITLE_CHARS) throw new HttpError(400, 'invalid_title', 'Título longo demais.');
    const title = value.trim();
    if (!title) throw new HttpError(400, 'invalid_title', 'O título não pode ficar vazio.');
    return title;
  }

  async function validateModelRef(input) {
    if (!isPlainObject(input) || typeof input.id !== 'string' || typeof input.providerID !== 'string') {
      throw new HttpError(400, 'invalid_model', 'Modelo inválido.');
    }
    const modelsRes = await getModels({ fresh: true }).catch(() => getModels().catch(() => ({ list: [] })));
    const known = modelsRes.list.find((m) => m.id === input.id && m.providerID === input.providerID);
    if (!known) throw new HttpError(400, 'invalid_model', 'Modelo não disponível no OpenCode.');
    const ref = { id: known.id, providerID: known.providerID };
    if (input.variant !== undefined && input.variant !== null && input.variant !== '') {
      // Allowlist estrita: a variante precisa existir na lista do modelo (modelo sem variantes não aceita nenhuma).
      if (typeof input.variant !== 'string' || !known.variants.includes(input.variant)) {
        throw new HttpError(400, 'invalid_model_variant', 'Variante de modelo inválida.');
      }
      ref.variant = input.variant;
    }
    return ref;
  }

  async function validateAgentId(value) {
    if (typeof value !== 'string' || !value) throw new HttpError(400, 'invalid_agent', 'Agente inválido.');
    const agents = await getAgents();
    if (!agents.some((a) => a.id === value)) throw new HttpError(400, 'invalid_agent', 'Agente não disponível no OpenCode.');
    return value;
  }

  function validateItemId(id, label) {
    if (typeof id !== 'string' || !ITEM_ID_RE.test(id)) {
      throw new HttpError(400, 'invalid_id', `${label} inválido.`);
    }
    return id;
  }

  // ---------- handlers ----------
  const handlers = {
    async health(req, res) {
      sendJson(res, 200, { ok: true, app: APP_ID, version: VERSION });
    },

    async pair(req, res) {
      const ip = clientIp(req);
      const body = await readJsonBody(req);
      const given = normalizePairCode(isPlainObject(body) && typeof body.code === 'string' ? body.code : '');
      if (!pairLimiter.consume(ip)) {
        throw new HttpError(429, 'rate_limited', 'Muitas tentativas de pareamento. Aguarde um minuto.');
      }
      if (!given || !safeEqual(given, normalizePairCode(pairCode))) {
        throw new HttpError(400, 'invalid_code', 'Código inválido ou expirado. Veja o código atual no PC.');
      }
      rotatePairCode();
      sendJson(res, 200, {
        token,
        serverName: config.serverName,
        projectLabel: scope.label,
        version: VERSION,
      });
    },

    async bootstrap(req, res, params, url) {
      const wantArchived = parseBoolParam(url.searchParams.get('archived'), false);
      const [raws, agents, modelsRes, ocInfo] = await Promise.all([
        fetchAllRawSessions(),
        getAgents(),
        getModels().catch(() => ({ list: [], names: new Map() })),
        getOpenCodeInfo().catch(() => ({})),
      ]);
      const items = await buildItems(raws, { withPending: true, dropInternal: true });
      const pending = { permissions: [], forms: [] };
      const sessions = [];
      for (const item of items) {
        if (!item) continue;
        // Pendências agregadas de TODAS as sessões permitidas (inclusive arquivadas).
        if (item.pending?.permissions?.length) pending.permissions.push(...item.pending.permissions);
        if (item.pending?.forms?.length) pending.forms.push(...item.pending.forms);
        if (Boolean(item.summary.archived) === Boolean(wantArchived)) sessions.push(item.summary);
      }
      const defaults = await getDefaults(agents, modelsRes);
      sendJson(res, 200, {
        server: {
          name: config.serverName,
          version: VERSION,
          time: Date.now(),
          opencode: { ok: true, version: typeof ocInfo.version === 'string' ? ocInfo.version : null },
        },
        project: { id: await ensureProjectId(), label: scope.label, directory: scope.directory },
        sessions: sortSummaries(sessions),
        agents,
        models: modelsRes.list,
        defaults,
        pending,
      });
    },

    async listSessions(req, res, params, url) {
      const wantArchived = parseBoolParam(url.searchParams.get('archived'), false);
      const raws = await fetchAllRawSessions();
      const items = await buildItems(raws, { withPending: false, dropInternal: true });
      const sessions = [];
      for (const item of items) {
        if (!item) continue;
        if (item.summary.archived === Boolean(wantArchived)) sessions.push(item.summary);
      }
      sendJson(res, 200, { sessions: sortSummaries(sessions) });
    },

    async createSession(req, res) {
      // Corpo vazio é permitido (cria sessão padrão); `null`/array/primitivo não.
      const rawBody = await readJsonBody(req);
      const body = rawBody === undefined ? {} : rawBody;
      if (!isPlainObject(body)) throw new HttpError(400, 'invalid_body', 'Corpo inválido.');
      const payload = { location: { directory: scope.directory } };
      if (body.title !== undefined && body.title !== null) payload.title = validateTitle(body.title);
      if (body.agent !== undefined && body.agent !== null) payload.agent = await validateAgentId(body.agent);
      if (body.model !== undefined && body.model !== null) payload.model = await validateModelRef(body.model);
      let promptText = null;
      if (body.prompt !== undefined && body.prompt !== null && body.prompt !== '') {
        promptText = validatePromptText(body.prompt);
      }
      const projectID = await ensureProjectId();
      const r = await client.request('POST', '/api/session', { body: payload, timeoutMs: 15000 });
      const created = r.data?.data ?? null;
      if (!created || typeof created.id !== 'string') {
        throw new OpenCodeError('http', { status: 502, message: 'O OpenCode não devolveu a sessão criada.' });
      }
      const sid = created.id;
      if (!scope.sessionAllowed(created, projectID)) {
        log('[scope] sessão criada fora do escopo — apagando:', sid);
        try {
          await client.request('DELETE', `/api/session/${encodeURIComponent(sid)}`);
        } catch {
          /* ignore */
        }
        throw new HttpError(502, 'scope_violation', 'A sessão criada ficou fora do projeto permitido e foi descartada.');
      }
      markAllowed(sid);
      inspectCache.set(sid, {
        at: Date.now(),
        ttl: 60000,
        internal: false,
        firstUserText: payload.title ? null : promptText || null,
      });
      if (promptText) {
        await client.request('POST', `/api/session/${encodeURIComponent(sid)}/prompt`, {
          body: { text: promptText },
          timeoutMs: 15000,
        });
      }
      let raw = created;
      try {
        const r2 = await client.request('GET', `/api/session/${encodeURIComponent(sid)}`);
        raw = r2.data?.data ?? created;
      } catch {
        /* usa o objeto criado */
      }
      const [item] = await buildItems([raw], { withPending: true, dropInternal: false });
      sendJson(res, 201, { session: item.summary });
    },

    async getSession(req, res, params) {
      const raw = await requireAllowedSession(params[0]);
      const [item] = await buildItems([raw], { withPending: true, dropInternal: false });
      sendJson(res, 200, {
        session: item.summary,
        permissions: item.pending?.permissions ?? [],
        forms: item.pending?.forms ?? [],
      });
    },

    async patchSession(req, res, params) {
      const sid = params[0];
      await requireAllowedSession(sid);
      const body = (await readJsonBody(req)) ?? {};
      if (!isPlainObject(body)) throw new HttpError(400, 'invalid_body', 'Corpo inválido.');
      const payload = {};
      if (body.title !== undefined) payload.title = validateTitle(body.title);
      if (body.archived !== undefined) {
        if (typeof body.archived !== 'boolean') throw new HttpError(400, 'invalid_archived', 'archived deve ser booleano.');
        payload.archived = body.archived;
      }
      if (Object.keys(payload).length === 0) throw new HttpError(400, 'empty_patch', 'Nada para alterar.');
      await client.request('PATCH', `/api/session/${encodeURIComponent(sid)}`, { body: payload });
      if (payload.title !== undefined) inspectCache.delete(sid);
      activeSetCache = { at: 0, value: null };
      const r = await client.request('GET', `/api/session/${encodeURIComponent(sid)}`);
      const raw = r.data?.data ?? null;
      if (!raw) throw new HttpError(404, 'session_not_found', 'Sessão não encontrada.');
      const [item] = await buildItems([raw], { withPending: true, dropInternal: false });
      sendJson(res, 200, { session: item.summary });
    },

    async deleteSession(req, res, params) {
      const sid = params[0];
      await requireAllowedSession(sid);
      await client.request('DELETE', `/api/session/${encodeURIComponent(sid)}`);
      knownAllowed.delete(sid);
      inspectCache.delete(sid);
      pendingCache.delete(sid);
      pendingDirty.delete(sid);
      activeSetCache = { at: 0, value: null };
      emit('sessions.changed', { reason: 'deleted' });
      emit('session.changed', { sessionID: sid, kinds: ['session'], running: false, attention: false });
      sendJson(res, 200, { ok: true });
    },

    async prompt(req, res, params) {
      const sid = params[0];
      const raw = await requireAllowedSession(sid);
      const body = (await readJsonBody(req)) ?? {};
      if (!isPlainObject(body)) throw new HttpError(400, 'invalid_body', 'Corpo inválido.');
      const text = validatePromptText(body.text);
      let delivery = validateDelivery(body.delivery);
      if (delivery === undefined) {
        // Com a sessão rodando, steer entra na próxima etapa sem ficar parado na fila.
        const running = computeRunning(raw, await fetchActiveSet());
        if (running) delivery = 'steer';
      }
      const payload = { text };
      if (delivery) payload.delivery = delivery;
      await client.request('POST', `/api/session/${encodeURIComponent(sid)}/prompt`, {
        body: payload,
        timeoutMs: 15000,
      });
      sendJson(res, 200, { ok: true });
    },

    async interrupt(req, res, params) {
      const sid = params[0];
      await requireAllowedSession(sid);
      await client.request('POST', `/api/session/${encodeURIComponent(sid)}/interrupt`, { timeoutMs: 15000 });
      activeSetCache = { at: 0, value: null };
      sendJson(res, 200, { ok: true });
    },

    async compact(req, res, params) {
      const sid = params[0];
      await requireAllowedSession(sid);
      const body = (await readJsonBody(req)) ?? {};
      if (body !== undefined && !isPlainObject(body)) throw new HttpError(400, 'invalid_body', 'Corpo inválido.');
      const payload = {};
      if (isPlainObject(body)) {
        const delivery = validateDelivery(body.delivery);
        if (delivery) payload.delivery = delivery;
      }
      await client.request('POST', `/api/session/${encodeURIComponent(sid)}/compact`, { body: payload, timeoutMs: 15000 });
      sendJson(res, 200, { ok: true });
    },

    async setModel(req, res, params) {
      const sid = params[0];
      await requireAllowedSession(sid);
      const body = (await readJsonBody(req)) ?? {};
      if (!isPlainObject(body) || !body.model) throw new HttpError(400, 'invalid_model', 'Informe o modelo.');
      const modelRef = await validateModelRef(body.model);
      await client.request('POST', `/api/session/${encodeURIComponent(sid)}/model`, { body: { model: modelRef } });
      const r = await client.request('GET', `/api/session/${encodeURIComponent(sid)}`);
      const raw = r.data?.data ?? null;
      if (!raw) throw new HttpError(404, 'session_not_found', 'Sessão não encontrada.');
      const [item] = await buildItems([raw], { withPending: true, dropInternal: false });
      sendJson(res, 200, { session: item.summary });
    },

    async setAgent(req, res, params) {
      const sid = params[0];
      await requireAllowedSession(sid);
      const body = (await readJsonBody(req)) ?? {};
      if (!isPlainObject(body)) throw new HttpError(400, 'invalid_body', 'Corpo inválido.');
      const agent = await validateAgentId(body.agent);
      await client.request('POST', `/api/session/${encodeURIComponent(sid)}/agent`, { body: { agent } });
      const r = await client.request('GET', `/api/session/${encodeURIComponent(sid)}`);
      const raw = r.data?.data ?? null;
      if (!raw) throw new HttpError(404, 'session_not_found', 'Sessão não encontrada.');
      const [item] = await buildItems([raw], { withPending: true, dropInternal: false });
      sendJson(res, 200, { session: item.summary });
    },

    async fork(req, res, params) {
      const sid = params[0];
      await requireAllowedSession(sid);
      const body = (await readJsonBody(req)) ?? {};
      if (body !== undefined && !isPlainObject(body)) throw new HttpError(400, 'invalid_body', 'Corpo inválido.');
      const payload = {};
      if (isPlainObject(body) && body.before !== undefined && body.before !== null) {
        if (typeof body.before !== 'string' || body.before.length > 120) {
          throw new HttpError(400, 'invalid_before', '"before" inválido.');
        }
        payload.before = body.before;
      }
      const projectID = await ensureProjectId();
      const r = await client.request('POST', `/api/session/${encodeURIComponent(sid)}/fork`, { body: payload, timeoutMs: 15000 });
      const forked = r.data?.data ?? null;
      if (!forked || typeof forked.id !== 'string') {
        throw new OpenCodeError('http', { status: 502, message: 'O OpenCode não devolveu a sessão bifurcada.' });
      }
      if (!scope.sessionAllowed(forked, projectID)) {
        try {
          await client.request('DELETE', `/api/session/${encodeURIComponent(forked.id)}`);
        } catch {
          /* ignore */
        }
        throw new HttpError(502, 'scope_violation', 'A sessão bifurcada ficou fora do projeto permitido e foi descartada.');
      }
      markAllowed(forked.id);
      inspectCache.delete(forked.id);
      emit('sessions.changed', { reason: 'created' });
      const [item] = await buildItems([forked], { withPending: false, dropInternal: false });
      sendJson(res, 201, { session: item.summary });
    },

    async messages(req, res, params, url) {
      const sid = params[0];
      const raw = await requireAllowedSession(sid);
      let limit = 100;
      const limitRaw = url.searchParams.get('limit');
      if (limitRaw !== null && limitRaw !== '') {
        const n = /^\d+$/.test(limitRaw) ? Number(limitRaw) : NaN;
        if (!Number.isSafeInteger(n) || n < 1 || n > 200) {
          throw new HttpError(400, 'invalid_limit', 'limit deve ser um inteiro entre 1 e 200.');
        }
        limit = n;
      }
      const cursor = url.searchParams.get('cursor') || undefined;
      // O OpenCode real recusa `order` junto com `cursor` ("Cursor cannot be combined with order"):
      // o cursor já carrega a ordenação. Com cursor, mandamos só limit+cursor; sem cursor, os mais recentes (desc).
      const query = [['limit', String(limit)]];
      if (cursor) query.push(['cursor', cursor]);
      else query.push(['order', 'desc']);
      const [r, activeSet, modelsRes] = await Promise.all([
        client.request('GET', `/api/session/${encodeURIComponent(sid)}/message`, { query }).catch((err) => {
          if (err instanceof OpenCodeError && err.status === 400) {
            throw new HttpError(400, 'invalid_cursor', 'Cursor inválido.');
          }
          throw err;
        }),
        fetchActiveSet(),
        getModels().catch(() => ({ names: new Map() })),
      ]);
      const running = computeRunning(raw, activeSet);
      const data = Array.isArray(r.data?.data) ? r.data.data : [];
      const messages = [];
      for (const m of data.slice().reverse()) {
        const nm = normalizeMessage(m, { sessionRunning: running, modelNames: modelsRes.names });
        if (nm) messages.push(nm);
      }
      sendJson(res, 200, {
        messages,
        olderCursor: r.data?.cursor?.next ?? null,
        running,
      });
    },

    async permissions(req, res, params) {
      const sid = params[0];
      const raw = await requireAllowedSession(sid);
      const insp = await inspectSession(sid);
      const title = resolveTitle(raw.title, insp.firstUserText);
      const pendingRaw = await fetchPendingRaw(sid, { fresh: true });
      const pending = normalizePending(pendingRaw, title);
      sendJson(res, 200, { permissions: pending.permissions });
    },

    async permissionReply(req, res, params) {
      const sid = params[0];
      const requestID = validateItemId(params[1], 'Pedido de permissão');
      await requireAllowedSession(sid);
      const body = (await readJsonBody(req)) ?? {};
      if (!isPlainObject(body)) throw new HttpError(400, 'invalid_body', 'Corpo inválido.');
      if (body.decision !== 'once' && body.decision !== 'always' && body.decision !== 'reject') {
        throw new HttpError(400, 'invalid_decision', 'decision deve ser "once", "always" ou "reject".');
      }
      const payload = { decision: body.decision };
      if (body.message !== undefined && body.message !== null) {
        if (typeof body.message !== 'string' || body.message.length > MAX_REPLY_MESSAGE_CHARS) {
          throw new HttpError(400, 'invalid_message', 'Mensagem inválida.');
        }
        if (body.message.trim()) payload.message = body.message.trim();
      }
      await client.request(
        'POST',
        `/api/session/${encodeURIComponent(sid)}/permission/${encodeURIComponent(requestID)}/reply`,
        { body: payload },
      );
      invalidatePending(sid);
      queueSessionChanged(sid, ['permissions'], undefined);
      sendJson(res, 200, { ok: true });
    },

    async forms(req, res, params) {
      const sid = params[0];
      const raw = await requireAllowedSession(sid);
      const insp = await inspectSession(sid);
      const title = resolveTitle(raw.title, insp.firstUserText);
      const pendingRaw = await fetchPendingRaw(sid, { fresh: true });
      const pending = normalizePending(pendingRaw, title);
      sendJson(res, 200, { forms: pending.forms });
    },

    async formReply(req, res, params) {
      const sid = params[0];
      const formID = validateItemId(params[1], 'Formulário');
      await requireAllowedSession(sid);
      const body = (await readJsonBody(req)) ?? {};
      if (!isPlainObject(body) || !isPlainObject(body.answer)) {
        throw new HttpError(400, 'invalid_answer', 'Informe as respostas do formulário em "answer".');
      }
      await client.request(
        'POST',
        `/api/session/${encodeURIComponent(sid)}/form/${encodeURIComponent(formID)}/reply`,
        { body: { answer: body.answer } },
      );
      invalidatePending(sid);
      queueSessionChanged(sid, ['forms'], undefined);
      sendJson(res, 200, { ok: true });
    },

    async events(req, res) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      });
      try {
        req.socket.setTimeout(0);
        req.socket.setNoDelay(true);
        req.socket.setKeepAlive(true);
      } catch {
        /* ignore */
      }
      res.write('retry: 2000\n\n');
      const clientRef = { res };
      sseClients.add(clientRef);
      const hello = `data: ${JSON.stringify({
        type: 'hello',
        data: { time: Date.now(), opencode: monitor.isConnected(), version: VERSION },
      })}\n\n`;
      res.write(hello);
      const cleanup = () => sseClients.delete(clientRef);
      // res 'close' = conexão encerrada (req 'close' pode disparar ao fim do corpo do GET)
      res.on('close', cleanup);
      req.on('aborted', cleanup);
    },
  };

  // ---------- roteamento da API ----------
  const routes = [
    ['GET', /^\/api\/bootstrap$/, handlers.bootstrap],
    ['GET', /^\/api\/sessions$/, handlers.listSessions],
    ['POST', /^\/api\/sessions$/, handlers.createSession],
    ['GET', /^\/api\/sessions\/([^/]+)$/, handlers.getSession],
    ['PATCH', /^\/api\/sessions\/([^/]+)$/, handlers.patchSession],
    ['DELETE', /^\/api\/sessions\/([^/]+)$/, handlers.deleteSession],
    ['POST', /^\/api\/sessions\/([^/]+)\/prompt$/, handlers.prompt],
    ['POST', /^\/api\/sessions\/([^/]+)\/interrupt$/, handlers.interrupt],
    ['POST', /^\/api\/sessions\/([^/]+)\/compact$/, handlers.compact],
    ['POST', /^\/api\/sessions\/([^/]+)\/model$/, handlers.setModel],
    ['POST', /^\/api\/sessions\/([^/]+)\/agent$/, handlers.setAgent],
    ['POST', /^\/api\/sessions\/([^/]+)\/fork$/, handlers.fork],
    ['GET', /^\/api\/sessions\/([^/]+)\/messages$/, handlers.messages],
    ['GET', /^\/api\/sessions\/([^/]+)\/permissions$/, handlers.permissions],
    ['POST', /^\/api\/sessions\/([^/]+)\/permissions\/([^/]+)\/reply$/, handlers.permissionReply],
    ['GET', /^\/api\/sessions\/([^/]+)\/forms$/, handlers.forms],
    ['POST', /^\/api\/sessions\/([^/]+)\/forms\/([^/]+)\/reply$/, handlers.formReply],
  ];

  const pairLimiter = createRateLimiter({ windowMs: config.rateWindowMs, max: config.pairRateMax });
  const generalLimiter = createRateLimiter({ windowMs: config.rateWindowMs, max: config.generalRateMax });

  function originAllowed(req) {
    const origin = req.headers.origin;
    if (!origin) return true;
    const host = req.headers.host;
    if (!host) return false;
    let originHost;
    try {
      originHost = new URL(origin).host;
    } catch {
      return false;
    }
    // Atrás de proxy reverso (ex.: Tailscale Serve) o Host pode ser reescrito;
    // aceitamos se a origem aponta para o mesmo host do encaminhamento ou é localhost.
    const fwdHost = req.headers['x-forwarded-host'];
    return originHost === host || (fwdHost && originHost === String(fwdHost).split(',')[0].trim());
  }

  function bearerOk(req) {
    const h = req.headers.authorization;
    if (typeof h !== 'string') return false;
    const m = /^Bearer\s+(.+)$/i.exec(h.trim());
    if (!m) return false;
    return safeEqual(m[1].trim(), token);
  }

  async function handleApi(req, res, method, pathname, url) {
    if (!originAllowed(req)) {
      throw new HttpError(403, 'forbidden_origin', 'Origem não permitida.');
    }
    if (pathname === '/api/health' && method === 'GET') return handlers.health(req, res);
    if (pathname === '/api/pair' && method === 'POST') return handlers.pair(req, res, [], url);

    if (!bearerOk(req)) {
      throw new HttpError(401, 'unauthorized', 'Pareie este aparelho para continuar.');
    }
    if (!generalLimiter.consume(clientIp(req))) {
      throw new HttpError(429, 'rate_limited', 'Muitas requisições. Aguarde um pouco.');
    }
    if (pathname === '/api/events' && method === 'GET') return handlers.events(req, res);
    if (pathname === '/api/health' || pathname === '/api/pair' || pathname === '/api/events') {
      throw new HttpError(405, 'method_not_allowed', 'Método não permitido nesta rota.');
    }
    // Corpo claramente grande demais é barrado antes de qualquer validação de rota/sessão.
    const declaredLength = Number(req.headers['content-length']);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
      req.resume();
      throw new HttpError(413, 'payload_too_large', 'Corpo da requisição grande demais (máx. 256 KB).');
    }

    let pathMatched = false;
    for (const [m, re, fn] of routes) {
      const match = re.exec(pathname);
      if (!match) continue;
      pathMatched = true;
      if (m !== method) continue;
      const params = [];
      for (const g of match.slice(1)) {
        try {
          params.push(decodeURIComponent(g));
        } catch {
          throw new HttpError(400, 'invalid_id', 'Identificador inválido.');
        }
      }
      return fn(req, res, params, url);
    }
    if (pathMatched) throw new HttpError(405, 'method_not_allowed', 'Método não permitido nesta rota.');
    throw new HttpError(404, 'not_found', 'Rota não encontrada.');
  }

  // ---------- estáticos (PWA) ----------
  function securityHeaders(extra = {}) {
    return { ...BASE_SECURITY_HEADERS, ...extra };
  }

  function serveStatic(req, res, method, pathname) {
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD', ...securityHeaders(), 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Método não permitido.');
      return;
    }
    let rel;
    try {
      rel = decodeURIComponent(pathname);
    } catch {
      res.writeHead(400, { ...securityHeaders(), 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('URL inválida.');
      return;
    }
    if (rel.includes('\0') || rel.includes('\\') || rel.split('/').some((seg) => seg === '..')) {
      res.writeHead(400, { ...securityHeaders(), 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('URL inválida.');
      return;
    }
    const appDir = config.appDir;
    const requested = rel === '/' ? 'index.html' : rel.replace(/^\/+/, '');
    const tryFiles = [requested];
    if (!path.extname(requested)) tryFiles.push('index.html');

    let filePath = null;
    for (const candidate of tryFiles) {
      const abs = path.resolve(appDir, candidate);
      if (!(abs === appDir || abs.startsWith(appDir + path.sep))) continue;
      try {
        const st = fs.statSync(abs);
        if (st.isFile()) {
          filePath = abs;
          break;
        }
      } catch {
        /* tenta próximo */
      }
    }

    if (!filePath) {
      // Estático inexistente (ou app ausente) → 404; nada de vazar caminhos do servidor.
      res.writeHead(404, { ...securityHeaders(), 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Arquivo não encontrado.');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME[ext] || 'application/octet-stream';
    let content;
    try {
      content = fs.readFileSync(filePath);
    } catch {
      res.writeHead(500, { ...securityHeaders(), 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Erro lendo arquivo.');
      return;
    }
    const headers = securityHeaders({
      'Content-Type': contentType,
      'Content-Length': String(content.length),
      'Cache-Control': 'no-cache',
    });
    res.writeHead(200, headers);
    if (method === 'HEAD') res.end();
    else res.end(content);
  }

  // ---------- HTTP server ----------
  function handleError(res, err) {
    if (res.headersSent) {
      try {
        res.end();
      } catch {
        /* ignore */
      }
      return;
    }
    if (err instanceof HttpError) {
      sendError(res, err.status, err.code, err.message);
      return;
    }
    if (err instanceof OpenCodeError) {
      if (isOfflineError(err)) {
        sendError(res, 503, 'opencode_offline', 'O OpenCode está offline no PC. Abra o app do OpenCode e tente de novo.');
        return;
      }
      if (err.status === 404) {
        sendError(res, 404, 'not_found', 'Não encontrado no OpenCode.');
        return;
      }
      if (err.status === 401 || err.status === 403) {
        sendError(res, 502, 'opencode_auth', 'O OpenCode recusou a autenticação da ponte. Reinicie a ponte.');
        return;
      }
      if (err.status === 400 || err.status === 409) {
        sendError(res, err.status === 409 ? 409 : 400, 'opencode_rejected', err.message || 'O OpenCode recusou o pedido.');
        return;
      }
      sendError(res, 502, 'opencode_error', err.message || 'Erro ao falar com o OpenCode.');
      return;
    }
    log('[bridge] erro interno:', err?.stack || err);
    sendError(res, 500, 'internal_error', 'Erro interno da ponte.');
  }

  async function onRequest(req, res) {
    const method = (req.method || 'GET').toUpperCase();
    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch {
      throw new HttpError(400, 'bad_request', 'URL inválida.');
    }
    const pathname = url.pathname;
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      return handleApi(req, res, method, pathname, url);
    }
    return serveStatic(req, res, method, pathname);
  }

  const server = http.createServer((req, res) => {
    Promise.resolve(onRequest(req, res)).catch((err) => handleError(res, err));
  });
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 70000;

  // ---------- ciclo de vida ----------
  let stopped = false;
  let heartbeatTimer = null;
  let actualPort = config.port;

  function heartbeat() {
    const t = Date.now();
    for (const c of sseClients) {
      try {
        c.res.write(`: ping\n\n`);
      } catch {
        /* ignore */
      }
    }
    emit('ping', { time: t });
  }

  async function start() {
    await new Promise((resolve, reject) => {
      const onErr = (err) => {
        server.removeListener('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.removeListener('error', onErr);
        resolve();
      };
      server.once('error', onErr);
      server.once('listening', onListening);
      server.listen(config.port, config.host);
    });
    const addr = server.address();
    actualPort = addr && typeof addr === 'object' ? addr.port : config.port;
    try {
      await ensureProjectId({ fresh: true });
    } catch (err) {
      log('[bridge] aviso: projeto ainda não localizado no OpenCode:', err?.message || err);
    }
    monitor.start();
    heartbeatTimer = setInterval(heartbeat, config.heartbeatMs);
    if (heartbeatTimer.unref) heartbeatTimer.unref();
    return { port: actualPort };
  }

  async function close() {
    if (stopped) return;
    stopped = true;
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    for (const e of flushTimers.values()) if (e.timer) clearTimeout(e.timer);
    flushTimers.clear();
    try {
      monitor.stop();
    } catch {
      /* ignore */
    }
    for (const c of sseClients) {
      try {
        c.res.end();
      } catch {
        /* ignore */
      }
    }
    sseClients.clear();
    await new Promise((resolve) => {
      server.close(() => resolve());
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      else if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
    });
  }

  function banner() {
    const ocInfo = infoCache?.info;
    const svc = (() => {
      try {
        return service.get && service.get(false);
      } catch {
        return null;
      }
    })();
    return formatBanner({
      serverName: config.serverName,
      scope,
      opencode: svc
        ? {
            url: svc.url.replace(/\/\/([^:@/]+):[^@/]*@/, '//$1:***@'),
            connected: monitor.isConnected(),
            version: typeof ocInfo?.version === 'string' ? ocInfo.version : null,
          }
        : null,
      port: actualPort,
      lanIps: lanAddresses(),
      pairCode,
    });
  }

  const limiters = { pair: pairLimiter, general: generalLimiter };
  const state = {};
  Object.defineProperties(state, {
    opencodeConnected: { enumerable: true, get: () => monitor.isConnected() },
    listening: { enumerable: true, get: () => server.listening },
    port: { enumerable: true, get: () => actualPort },
    sseClients: { enumerable: true, get: () => sseClients.size },
  });

  async function listen() {
    const { port } = await start();
    const shownHost = config.host === '0.0.0.0' || config.host === '::' ? '127.0.0.1' : config.host;
    return { port, url: `http://${shownHost}:${port}` };
  }

  return {
    server,
    config,
    scope,
    token,
    state,
    limiters,
    getPairCode: () => pairCode,
    getPairCodeFormatted: () => formatPairCode(pairCode),
    getPort: () => actualPort,
    isOpenCodeConnected: () => monitor.isConnected(),
    listen,
    start,
    close,
    banner,
    // expostos para testes/diagnóstico
    _internal: { client, monitor, handlers, emit },
  };
}

// ---------- entrypoint ----------
const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const bridge = createBridge({});
  let shuttingDown = false;
  const shutdown = async (code = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      await bridge.close();
    } catch {
      /* ignore */
    }
    process.exit(code);
  };
  bridge
    .start()
    .then(() => {
      console.log(bridge.banner());
    })
    .catch((err) => {
      if (err?.code === 'EADDRINUSE') {
        console.error(`\nA porta ${bridge.config.port} já está em uso. Feche o outro programa ou use outra porta (set OOB_PORT=8790).\n`);
      } else {
        console.error('\nFalha ao iniciar a ponte:', err?.stack || err);
      }
      process.exit(1);
    });
  process.on('SIGINT', () => shutdown(0));
  process.on('SIGTERM', () => shutdown(0));
  process.on('uncaughtException', (err) => {
    console.error('[bridge] exceção não tratada:', err?.stack || err);
  });
  process.on('unhandledRejection', (err) => {
    console.error('[bridge] promise rejeitada sem tratamento:', err?.stack || err);
  });
}
