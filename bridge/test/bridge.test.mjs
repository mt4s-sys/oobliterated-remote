#!/usr/bin/env node
// Testes de integração da ponte: mock do OpenCode + servidor real em porta efêmera.
// Uso: node --test mobile-remote/bridge/test/bridge.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  createMockOpenCode,
  ALLOWED_PROJECT_ID,
  OTHER_PROJECT_ID,
  OTHER_PROJECT_DIR,
  MOCK_VERSION,
  DEFAULT_MOCK_PASSWORD,
} from '../mock-opencode.mjs';
import { createBridge, CSP } from '../server.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BRIDGE_DIR = path.resolve(HERE, '..');
const PROJECT_DIR = 'D:\\Oobliterated';
const PASSWORD = 'segredo-super-secreto-do-mock';
const JSON_HEADERS = { 'Content-Type': 'application/json' };

// ------------------------------------------------------------------ helpers gerais
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(fn, { timeout = 5000, interval = 20, label = 'condição' } = {}) {
  const start = Date.now();
  let lastErr;
  for (;;) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (err) {
      lastErr = err;
    }
    if (Date.now() - start > timeout) {
      throw new Error(`timeout esperando ${label}${lastErr ? ` (último erro: ${lastErr.message})` : ''}`);
    }
    await sleep(interval);
  }
}

async function req(baseUrl, pathname, { method = 'GET', token: tk, body, rawBody, headers = {} } = {}) {
  const h = { ...headers };
  if (tk) h.Authorization = `Bearer ${tk}`;
  let payload;
  if (rawBody !== undefined) {
    payload = rawBody;
    if (!('Content-Type' in h)) h['Content-Type'] = 'application/json';
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    h['Content-Type'] = 'application/json';
  }
  const res = await fetch(baseUrl + pathname, { method, headers: h, body: payload });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* resposta não-JSON (ex.: HTML) */
  }
  return { status: res.status, headers: res.headers, json, text };
}

function openSse(url, tk) {
  const controller = new AbortController();
  const events = [];
  const comments = [];
  let status = null;
  let contentType = null;
  let resolveHeaders;
  const headersReady = new Promise((r) => (resolveHeaders = r));
  let ended = false;
  const headers = tk ? { Authorization: `Bearer ${tk}` } : {};
  const done = (async () => {
    try {
      const res = await fetch(url, { headers, signal: controller.signal });
      status = res.status;
      contentType = res.headers.get('content-type');
      resolveHeaders();
      if (!res.ok || !res.body) return;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done: d } = await reader.read();
        if (d) break;
        buf += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf('\n\n')) !== -1) {
          const block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          for (const line of block.split(/\r?\n/)) {
            if (line.startsWith(':')) comments.push(line.slice(1).trim());
            else if (line.startsWith('data:')) {
              const raw = line.slice(5).trim();
              try {
                events.push(JSON.parse(raw));
              } catch {
                events.push({ type: '__unparsed__', raw });
              }
            }
          }
        }
      }
    } catch {
      /* abortado ou conexão encerrada */
    } finally {
      ended = true;
      resolveHeaders();
    }
  })();
  return {
    events,
    comments,
    get status() {
      return status;
    },
    get contentType() {
      return contentType;
    },
    get ended() {
      return ended;
    },
    ready: () => headersReady.then(() => status),
    mark() {
      return events.length;
    },
    types(from = 0) {
      return events.slice(from).map((e) => e.type);
    },
    async waitFor(pred, { timeout = 5000, from = 0, label = 'evento SSE' } = {}) {
      const start = Date.now();
      for (;;) {
        for (let i = from; i < events.length; i++) {
          let ok = false;
          try {
            ok = pred(events[i]);
          } catch {
            ok = false;
          }
          if (ok) return events[i];
        }
        if (Date.now() - start > timeout) {
          throw new Error(`timeout esperando ${label}; recebidos: ${JSON.stringify(events.slice(from).map((e) => e.type))}`);
        }
        await sleep(15);
      }
    },
    async close() {
      controller.abort();
      await Promise.race([done, sleep(400)]);
    },
  };
}

function spawnCollect(cmd, args, env) {
  const child = spawn(cmd, args, { cwd: BRIDGE_DIR, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  let exited = false;
  let exitCode = null;
  child.stdout.on('data', (d) => (stdout += d.toString('utf8')));
  child.stderr.on('data', (d) => (stderr += d.toString('utf8')));
  const exitPromise = new Promise((resolve) => {
    child.on('exit', (code, signal) => {
      exited = true;
      exitCode = code;
      resolve({ code, signal });
    });
  });
  return {
    child,
    get stdout() {
      return stdout;
    },
    get stderr() {
      return stderr;
    },
    get exited() {
      return exited;
    },
    get exitCode() {
      return exitCode;
    },
    exitPromise,
    waitOutput(re, timeout = 8000) {
      return until(
        () => {
          if (exited) throw new Error(`processo encerrou cedo (code=${exitCode}) stderr=${stderr.slice(0, 500)} stdout=${stdout.slice(0, 500)}`);
          const m = re.exec(stdout);
          return m;
        },
        { timeout, interval: 30, label: `saída do processo ${re}` },
      );
    },
    async stop() {
      if (exited) return;
      try {
        child.kill();
      } catch {
        /* ignore */
      }
      await Promise.race([exitPromise, sleep(2000)]);
    },
  };
}

// ------------------------------------------------------------------ fixture principal
let tmpRoot;
let appDir;
let mock;
let mockUrl;
let serviceFile;
let bridge;
let base;
let token;

async function mockCall(method, p, body) {
  const headers = { Authorization: 'Basic ' + Buffer.from(`opencode:${PASSWORD}`).toString('base64') };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(mockUrl + p, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* vazio */
  }
  return { status: res.status, json, text };
}

async function seedSession(fields) {
  const r = await mockCall('POST', '/__mock/sessions', fields);
  assert.equal(r.status, 200, `seed falhou: ${r.text}`);
  return r.json.data.id;
}

async function mockDeleteSession(sid) {
  const r = await mockCall('DELETE', `/api/session/${encodeURIComponent(sid)}`);
  return r.status;
}

function api(pathname, opts = {}) {
  return req(base, pathname, { token, ...opts });
}

function a_(bridgeUrl, tk, pathname, opts = {}) {
  return req(bridgeUrl, pathname, { token: tk, ...opts });
}

async function newSession(fields = {}) {
  const r = await api('/api/sessions', { method: 'POST', body: fields });
  assert.equal(r.status, 201, `criar sessão falhou: ${r.text}`);
  return r.json.session;
}

async function pairWith(bridgeUrl, code) {
  return req(bridgeUrl, '/api/pair', { method: 'POST', body: { code } });
}

async function withBridge(opts, fn) {
  const dataDir = opts.dataDir ?? fs.mkdtempSync(path.join(tmpRoot, 'data-'));
  const b = createBridge({
    host: '127.0.0.1',
    port: 0,
    projectDir: PROJECT_DIR,
    appDir,
    dataDir,
    serviceFile,
    pairCode: 'WXYZ6789',
    log: () => {},
    throttleMs: 60,
    reconnectBaseMs: 60,
    reconnectMaxMs: 200,
    ...opts,
  });
  const { url } = await b.listen();
  try {
    return await fn(b, url);
  } finally {
    await b.close();
  }
}

async function pairFresh(b, bridgeUrl) {
  const r = await pairWith(bridgeUrl, b.getPairCode());
  assert.equal(r.status, 200, `pareamento falhou: ${r.text}`);
  return r.json.token;
}

/**
 * Fixture isolada: um mock do OpenCode + uma ponte próprios (para testes com timing lento,
 * rate-limit, offline, etc.) num subdiretório temporário.
 */
async function withMockBridge({ mockOptions = {}, bridgeOptions = {} } = {}, fn) {
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'alt-'));
  const m = createMockOpenCode({ password: PASSWORD, ...mockOptions });
  const { url: mUrl } = await m.listen(0, '127.0.0.1');
  const sf = path.join(dir, 'service.json');
  fs.writeFileSync(sf, JSON.stringify({ url: mUrl, password: PASSWORD }));
  const b = createBridge({
    host: '127.0.0.1',
    port: 0,
    projectDir: PROJECT_DIR,
    appDir,
    dataDir: path.join(dir, 'data'),
    serviceFile: sf,
    pairCode: 'PQRS2345',
    log: () => {},
    throttleMs: 60,
    heartbeatMs: 1000,
    reconnectBaseMs: 60,
    reconnectMaxMs: 200,
    generalRateMax: 100000,
    ...bridgeOptions,
  });
  const { url } = await b.listen();
  try {
    const tok = await pairFresh(b, url);
    await until(() => b.isOpenCodeConnected(), { label: 'monitor conectar (fixture alternativa)' });
    const apiAlt = (pathname, opts = {}) => req(url, pathname, { token: tok, ...opts });
    const mockAlt = async (method, p, body) => {
      const headers = { Authorization: 'Basic ' + Buffer.from(`opencode:${PASSWORD}`).toString('base64') };
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      const res = await fetch(mUrl + p, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        /* vazio */
      }
      return { status: res.status, json, text };
    };
    return await fn({ bridge: b, mock: m, url, token: tok, api: apiAlt, mockCall: mockAlt, serviceFile: sf, dir });
  } finally {
    try {
      await b.close();
    } catch {
      /* ignore */
    }
    try {
      await m.close();
    } catch {
      /* ignore */
    }
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 60 });
    } catch {
      /* ignore */
    }
  }
}

function assertNoSecrets(payload, extra = []) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
  for (const secret of [PASSWORD, 'mock-secret', token, bridge?.getPairCode?.(), ...extra]) {
    if (!secret) continue;
    assert.ok(!text.includes(secret), 'resposta vazou segredo/valor interno');
  }
  assert.ok(!text.includes(mockUrl), 'resposta vazou a URL do OpenCode');
  assert.ok(!/opencodePassword|serviceFile|"token"\s*:/.test(text), 'resposta vazou campo interno');
}

before(async () => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'oob-bridge-test-'));
  appDir = path.join(tmpRoot, 'app');
  fs.mkdirSync(path.join(appDir, 'icons'), { recursive: true });
  fs.writeFileSync(
    path.join(appDir, 'index.html'),
    '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Oobliterated Remote</title><link rel="stylesheet" href="/styles.css"></head><body><div id="app">OOB</div><script src="/app.js"></script></body></html>',
  );
  fs.writeFileSync(path.join(appDir, 'styles.css'), 'body{background:#000;color:#ddd}');
  fs.writeFileSync(path.join(appDir, 'app.js'), 'console.log("oob");');
  fs.writeFileSync(path.join(appDir, 'manifest.webmanifest'), JSON.stringify({ name: 'Oobliterated Remote', short_name: 'OobRemote', display: 'standalone' }));
  fs.writeFileSync(path.join(appDir, 'icons', 'icon-192.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]));
  fs.writeFileSync(path.join(tmpRoot, 'outside.txt'), 'SEGREDO-FORA-DO-APP');

  mock = createMockOpenCode({ fast: true, password: PASSWORD });
  const l = await mock.listen(0, '127.0.0.1');
  mockUrl = l.url;
  serviceFile = path.join(tmpRoot, 'service.json');
  fs.writeFileSync(serviceFile, JSON.stringify({ url: mockUrl, password: PASSWORD }));

  bridge = createBridge({
    host: '127.0.0.1',
    port: 0,
    projectDir: PROJECT_DIR,
    dataDir: path.join(tmpRoot, 'data'),
    appDir,
    serviceFile,
    pairCode: 'ABCD2345',
    log: () => {},
    throttleMs: 60,
    heartbeatMs: 1000,
    reconnectBaseMs: 60,
    reconnectMaxMs: 200,
    generalRateMax: 100000,
  });
  const bl = await bridge.listen();
  base = bl.url;

  const paired = await pairWith(base, 'abcd-2345');
  assert.equal(paired.status, 200, `pareamento inicial falhou: ${paired.text}`);
  token = paired.json.token;
  await until(() => bridge.state.opencodeConnected, { label: 'monitor SSE conectar ao mock' });
});

after(async () => {
  try {
    await bridge?.close();
  } catch {
    /* ignore */
  }
  try {
    await mock?.close();
  } catch {
    /* ignore */
  }
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 60 });
  } catch {
    /* ignore */
  }
});

// ================================================================== A. saúde, autenticação e pareamento
test('health é público, responde o contrato e não vaza segredos', async () => {
  const r = await req(base, '/api/health');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true, app: 'oob-remote', version: '1.0.0' });
  assert.equal(r.headers.get('access-control-allow-origin'), null);
  assert.match(r.headers.get('content-type'), /application\/json/);
  assertNoSecrets(r.text, [serviceFile, String(base).split(':').pop()]);
  assert.ok(!r.text.includes('token'));
  assert.ok(!r.text.includes('password'));
});

test('rotas protegidas exigem Bearer válido (401 sem tocar no OpenCode)', async () => {
  const protectedRoutes = [
    ['GET', '/api/bootstrap'],
    ['GET', '/api/sessions'],
    ['POST', '/api/sessions'],
    ['GET', '/api/sessions/ses_qualquer/messages'],
    ['GET', '/api/sessions/ses_qualquer'],
    ['GET', '/api/events'],
    ['GET', '/api/nao-existe'],
    ['GET', '/api/pair'],
  ];
  for (const [method, p] of protectedRoutes) {
    const noAuth = await req(base, p, { method, body: method === 'POST' ? {} : undefined });
    assert.equal(noAuth.status, 401, `${method} ${p} sem auth deveria ser 401`);
    assert.equal(noAuth.json?.error?.code, 'unauthorized');
    assert.ok(!noAuth.text.includes('data:'), 'não pode abrir SSE sem auth');

    const wrong = await req(base, p, { method, token: 'a'.repeat(64), body: method === 'POST' ? {} : undefined });
    assert.equal(wrong.status, 401, `${method} ${p} com token errado deveria ser 401`);

    const malformed = await req(base, p, { method, headers: { Authorization: `Basic ${token}` } });
    assert.equal(malformed.status, 401, `${method} ${p} com esquema errado deveria ser 401`);
  }
  // prefixo do token não vale
  const prefix = await req(base, '/api/bootstrap', { token: token.slice(0, 16) });
  assert.equal(prefix.status, 401);
  // método errado em rota autenticada
  const wrongMethod = await api('/api/pair', { method: 'GET' });
  assert.equal(wrongMethod.status, 405);
});

test('pareamento: código inválido, rate-limit, uso único, rotação e token estável', async () => {
  bridge.limiters.pair.reset();
  const codeAtual = bridge.getPairCode();
  assert.match(codeAtual, /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/);

  // arquivos em data dir
  const dataDir = path.join(tmpRoot, 'data');
  const pairFile = fs.readFileSync(path.join(dataDir, 'pair-code.txt'), 'utf8').trim();
  assert.equal(pairFile, `${codeAtual.slice(0, 4)}-${codeAtual.slice(4)}`);
  const stored = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'));
  assert.equal(stored.token, token);
  assert.ok(token.length >= 32);

  // tentativas inválidas (5 = limite da janela)
  for (const body of [{ code: 'ZZZZ9999' }, {}, { code: 12345678 }, { code: codeAtual.slice(0, 7) }, { code: `${codeAtual}x` }]) {
    const r = await pairWith(base, body.code);
    assert.equal(r.status, 400, `código inválido ${JSON.stringify(body)} deveria ser 400`);
    assert.equal(r.json?.error?.code, 'invalid_code');
    assert.ok(!r.text.includes(token));
  }
  // 6ª tentativa (mesmo com o código certo) é bloqueada pelo rate-limit
  const limited = await pairWith(base, codeAtual);
  assert.equal(limited.status, 429);
  assert.equal(limited.json?.error?.code, 'rate_limited');
  assert.ok(!limited.text.includes(token));
  assert.equal(bridge.getPairCode(), codeAtual, 'código não pode rotacionar em tentativa bloqueada');

  // nova janela: código certo (minúsculo, com hífen) pareia e rotaciona
  bridge.limiters.pair.reset();
  const ok1 = await pairWith(base, `${codeAtual.slice(0, 4).toLowerCase()}-${codeAtual.slice(4).toLowerCase()}`);
  assert.equal(ok1.status, 200, ok1.text);
  assert.equal(ok1.json.token, token, 'token precisa ser estável entre pareamentos');
  assert.equal(ok1.json.serverName, os.hostname());
  assert.equal(ok1.json.projectLabel, 'Oobliterated');
  assert.equal(ok1.json.version, '1.0.0');
  const code2 = bridge.getPairCode();
  assert.notEqual(code2, codeAtual, 'código deve rotacionar após uso');
  assert.equal(fs.readFileSync(path.join(dataDir, 'pair-code.txt'), 'utf8').trim(), `${code2.slice(0, 4)}-${code2.slice(4)}`);

  // código antigo não funciona mais (uso único)
  const replay = await pairWith(base, codeAtual);
  assert.equal(replay.status, 400);
  assert.equal(replay.json?.error?.code, 'invalid_code');
  assert.equal(bridge.getPairCode(), code2, 'tentativa falha não rotaciona o código');

  // parear de novo com o código novo mantém o token e gira de novo
  const ok2 = await pairWith(base, code2);
  assert.equal(ok2.status, 200);
  assert.equal(ok2.json.token, token);
  assert.notEqual(bridge.getPairCode(), code2);
  bridge.limiters.pair.reset();
});

// ================================================================== B. bootstrap e catálogo
test('bootstrap: escopo trancado, catálogo filtrado, defaults e pendências agregadas', async () => {
  const now = Date.now();
  const fields = [
    { key: 'nome', type: 'string', title: 'Seu nome', required: true },
    { key: 'porta', type: 'integer', title: 'Porta', minimum: 1024, maximum: 65535 },
  ];
  const sAllowed = await seedSession({
    title: 'Sessão permitida',
    messages: [{ id: 'msg_bp_u1', time: { created: now - 5000 }, type: 'user', text: 'Oi' }],
    permissions: [{ id: 'per_allowed', action: 'bash', resources: ['npm run build'], save: ['npm run build'], metadata: { command: 'npm run build' }, message: 'Permitir build?' }],
    forms: [{ id: 'frm_allowed', title: 'Pergunta permitida', metadata: { v: 1 }, fields }],
  });
  const sArch = await seedSession({
    title: 'Arquivada permitida',
    time: { created: now - 90000, updated: now - 80000, archived: now - 70000 },
    forms: [{ id: 'frm_arch', title: 'Form de arquivada', fields }],
  });
  const sForeign = await seedSession({
    projectID: OTHER_PROJECT_ID,
    directory: OTHER_PROJECT_DIR,
    title: 'Sessão de outro projeto',
    permissions: [{ id: 'per_foreign', action: 'bash', resources: ['rm -rf'], save: [], metadata: {} }],
    forms: [{ id: 'frm_foreign', title: 'Form de fora', fields }],
  });
  const sOutDir = await seedSession({ directory: OTHER_PROJECT_DIR, title: 'Projeto certo, pasta errada', permissions: [{ id: 'per_outdir', action: 'bash', resources: ['x'], save: [], metadata: {} }] });
  const sOutProject = await seedSession({ projectID: OTHER_PROJECT_ID, title: 'Projeto errado, pasta certa', permissions: [{ id: 'per_outproj', action: 'bash', resources: ['x'], save: [], metadata: {} }] });
  try {
    const r = await api('/api/bootstrap');
    assert.equal(r.status, 200, r.text);
    assert.equal(r.headers.get('access-control-allow-origin'), null);
    const b = r.json;

    // sessões ativas: só as permitidas e não arquivadas
    const ids = b.sessions.map((s) => s.id);
    assert.ok(ids.includes(sAllowed));
    for (const bad of [sArch, sForeign, sOutDir, sOutProject]) assert.ok(!ids.includes(bad), `sessão fora do escopo/arquivada vazou: ${bad}`);

    const sA = b.sessions.find((s) => s.id === sAllowed);
    assert.deepEqual(Object.keys(sA).sort(), [
      'agent', 'archived', 'attention', 'busyAt', 'cost', 'createdAt', 'id', 'idleAt', 'model', 'outcome', 'parentID',
      'pendingForms', 'pendingPermissions', 'running', 'title', 'tokens', 'updatedAt',
    ]);
    assert.equal(sA.title, 'Sessão permitida');
    assert.equal(sA.running, false);
    assert.equal(sA.attention, true);
    assert.equal(sA.pendingPermissions, 1);
    assert.equal(sA.pendingForms, 1);
    assert.equal(sA.archived, false);
    assert.equal(sA.model.id, 'deepseek-v4.1-flash-free');
    assert.equal(sA.model.providerID, 'opencode');
    assert.equal(sA.model.name, 'DeepSeek V4.1 Flash 1214 Free');

    // pendências agregadas: só das sessões permitidas (inclusive arquivadas)
    const permIds = b.pending.permissions.map((p) => p.id);
    assert.ok(permIds.includes('per_allowed'));
    for (const bad of ['per_foreign', 'per_outdir', 'per_outproj']) assert.ok(!permIds.includes(bad), `permissão de fora vazou: ${bad}`);
    const pA = b.pending.permissions.find((p) => p.id === 'per_allowed');
    assert.equal(pA.sessionID, sAllowed);
    assert.equal(pA.sessionTitle, 'Sessão permitida');
    assert.equal(pA.action, 'bash');
    assert.deepEqual(pA.resources, ['npm run build']);
    assert.deepEqual(pA.save, ['npm run build']);
    assert.equal(pA.message, 'Permitir build?');
    assert.equal(typeof pA.metadata, 'object');

    const formIds = b.pending.forms.map((f) => f.id);
    assert.ok(formIds.includes('frm_allowed'));
    assert.ok(formIds.includes('frm_arch'), 'pendência de sessão arquivada também deve aparecer');
    for (const bad of ['frm_foreign']) assert.ok(!formIds.includes(bad));
    const fA = b.pending.forms.find((f) => f.id === 'frm_allowed');
    assert.equal(fA.sessionID, sAllowed);
    assert.equal(fA.sessionTitle, 'Sessão permitida');
    assert.equal(fA.title, 'Pergunta permitida');
    assert.equal(fA.fields.length, 2);
    assert.equal(fA.fields[0].key, 'nome');
    assert.equal(b.pending.forms.find((f) => f.id === 'frm_arch').sessionTitle, 'Arquivada permitida');

    // arquivadas
    const ra = await api('/api/bootstrap?archived=1');
    assert.equal(ra.status, 200);
    const archIds = ra.json.sessions.map((s) => s.id);
    assert.ok(archIds.includes(sArch));
    assert.ok(!archIds.includes(sAllowed));
    assert.ok(!archIds.includes(sForeign));
    assert.equal(ra.json.sessions.find((s) => s.id === sArch).archived, true);
    assert.ok(ra.json.pending.forms.some((f) => f.id === 'frm_arch'));
    const rt = await api('/api/bootstrap?archived=true');
    assert.ok(rt.json.sessions.some((s) => s.id === sArch));

    // catálogo
    assert.deepEqual(b.agents.map((a) => a.id), ['build', 'plan']);
    for (const a of b.agents) {
      assert.deepEqual(Object.keys(a).sort(), ['description', 'id', 'mode', 'name']);
      assert.ok(a.mode === 'primary' || a.mode === 'all');
      assert.ok(!a.id.includes('explore') && !a.id.includes('general') && !a.id.includes('title'), 'subagentes não podem aparecer');
    }
    assert.deepEqual(
      b.models.map((m) => `${m.providerID}/${m.id}`),
      ['opencode/deepseek-v4.1-flash-free', 'opencode/big-pickle', 'opencode/muse-ember-1.1-free', 'anthropic/claude-sonnet-4-5'],
    );
    for (const m of b.models) {
      assert.ok(m.id && m.providerID && m.name && m.providerName, 'modelo normalizado incompleto');
      assert.ok(Array.isArray(m.variants));
      assert.ok(!m.id.includes('embed') && !m.id.includes('whisper'), 'modelos não-chat não podem aparecer');
    }
    const ds = b.models.find((m) => m.id === 'deepseek-v4.1-flash-free');
    assert.deepEqual(ds.variants, ['low', 'high', 'max']);

    // defaults
    assert.equal(b.defaults.agent, 'build');
    assert.deepEqual(b.defaults.model, { id: 'deepseek-v4.1-flash-free', providerID: 'opencode', variant: null });

    // metadados
    assert.equal(b.project.id, ALLOWED_PROJECT_ID);
    assert.equal(b.project.label, 'Oobliterated');
    assert.equal(b.project.directory, PROJECT_DIR);
    assert.equal(b.server.name, os.hostname());
    assert.equal(b.server.version, '1.0.0');
    assert.equal(b.server.opencode.ok, true);
    assert.equal(b.server.opencode.version, MOCK_VERSION);
    assert.equal(typeof b.server.time, 'number');

    assertNoSecrets(r.text, [PASSWORD, serviceFile]);
  } finally {
    for (const sid of [sAllowed, sArch, sForeign, sOutDir, sOutProject]) await mockDeleteSession(sid);
  }
});

// ================================================================== C. sessões: CRUD, modelo/agente, fork, compact
test('POST /api/sessions: cria no projeto, valida entrada, título derivado e prompt inicial', async () => {
  const s1 = await newSession({});
  assert.ok(s1.id.startsWith('ses_'));
  assert.equal(s1.title, 'Nova sessão');
  assert.equal(s1.running, false);
  assert.equal(s1.archived, false);

  const s2 = await newSession({ title: '  Título com espaços  ' });
  assert.equal(s2.title, 'Título com espaços');
  const raw2 = await mockCall('GET', `/api/session/${s2.id}`);
  assert.equal(raw2.json.data.location.directory, PROJECT_DIR);
  assert.equal(raw2.json.data.projectID, ALLOWED_PROJECT_ID);

  const s3 = await newSession({ agent: 'plan', model: { id: 'big-pickle', providerID: 'opencode' } });
  assert.equal(s3.agent, 'plan');
  assert.equal(s3.model.id, 'big-pickle');
  assert.equal(s3.model.providerID, 'opencode');
  assert.equal(s3.model.name, 'Big Pickle');

  const s4 = await newSession({ model: { id: 'deepseek-v4.1-flash-free', providerID: 'opencode', variant: 'high' } });
  assert.equal(s4.model.variant, 'high');

  // com prompt inicial: cria, envia e o título é derivado da 1ª mensagem do usuário
  const r5 = await api('/api/sessions', { method: 'POST', body: { prompt: 'Responda apenas: ok' } });
  assert.equal(r5.status, 201, r5.text);
  const s5 = r5.json.session;
  await until(
    async () => {
      const m = await api(`/api/sessions/${s5.id}/messages`);
      const types = m.json.messages.map((x) => x.type);
      return types.includes('user') && types.includes('assistant') && types.includes('idle');
    },
    { label: 'execução inicial terminar' },
  );
  const det5 = await api(`/api/sessions/${s5.id}`);
  assert.equal(det5.json.session.title, 'Responda apenas: ok');
  const raw5 = await mockCall('GET', `/api/session/${s5.id}`);
  assert.equal(raw5.json.data.location.directory, PROJECT_DIR);

  // entradas inválidas
  const bad = [
    [{ agent: 'explore' }, 400, 'invalid_agent'],
    [{ agent: 'title' }, 400, 'invalid_agent'],
    [{ agent: 'compaction' }, 400, 'invalid_agent'],
    [{ agent: 'nao-existe' }, 400, 'invalid_agent'],
    [{ agent: 42 }, 400, 'invalid_agent'],
    [{ model: { id: 'gpt-inexistente', providerID: 'openai' } }, 400, 'invalid_model'],
    [{ model: { id: 'big-pickle', providerID: 'outro' } }, 400, 'invalid_model'],
    [{ model: { id: 'big-pickle' } }, 400, 'invalid_model'],
    [{ model: { id: 'big-pickle', providerID: 'opencode', variant: 'turbo' } }, 400, 'invalid_model_variant'],
    [{ model: { id: 'text-embedding-3', providerID: 'opencode' } }, 400, 'invalid_model'],
    [{ title: 123 }, 400, 'invalid_title'],
    [{ title: '   ' }, 400, 'invalid_title'],
    [{ title: 'x'.repeat(301) }, 400, 'invalid_title'],
    [{ prompt: '   ' }, 400, 'empty_prompt'],
    [{ prompt: 42 }, 400, 'invalid_prompt'],
    [{ prompt: 'x'.repeat(32001) }, 400, 'prompt_too_long'],
  ];
  for (const [body, status, code] of bad) {
    const r = await api('/api/sessions', { method: 'POST', body });
    assert.equal(r.status, status, `corpo ${JSON.stringify(body).slice(0, 80)} → ${r.status} ${r.text}`);
    assert.equal(r.json?.error?.code, code, `corpo ${JSON.stringify(body).slice(0, 80)}`);
  }

  // JSON inválido / corpo não-objeto / vazio
  const badJson = await api('/api/sessions', { method: 'POST', rawBody: '{"title": ' });
  assert.equal(badJson.status, 400);
  assert.equal(badJson.json.error.code, 'invalid_json');
  const arr = await api('/api/sessions', { method: 'POST', rawBody: '[1,2]' });
  assert.equal(arr.status, 400);
  const empty = await api('/api/sessions', { method: 'POST' });
  assert.equal(empty.status, 201, 'sem corpo deve criar sessão padrão');

  // limpeza
  for (const s of [s1, s2, s3, s4, s5, empty.json.session]) {
    const d = await api(`/api/sessions/${s.id}`, { method: 'DELETE' });
    assert.equal(d.status, 200, d.text);
    assert.deepEqual(d.json, { ok: true });
  }
});

test('GET/PATCH/DELETE /api/sessions/:id: detalhe, renomear, arquivar, apagar e 404s', async () => {
  const s = await newSession({ title: 'Original' });
  try {
    // GET detalhe
    const det = await api(`/api/sessions/${s.id}`);
    assert.equal(det.status, 200);
    assert.deepEqual(Object.keys(det.json).sort(), ['forms', 'permissions', 'session']);
    assert.equal(det.json.session.id, s.id);
    assert.equal(det.json.session.title, 'Original');
    assert.deepEqual(det.json.permissions, []);
    assert.deepEqual(det.json.forms, []);

    // PUT não é permitido
    const put = await api(`/api/sessions/${s.id}`, { method: 'PUT', body: { title: 'x' } });
    assert.equal(put.status, 405);

    // PATCH título
    const p1 = await api(`/api/sessions/${s.id}`, { method: 'PATCH', body: { title: '  Renomeada  ' } });
    assert.equal(p1.status, 200, p1.text);
    assert.equal(p1.json.session.title, 'Renomeada');
    assert.equal(p1.json.session.id, s.id);
    assert.ok((await api('/api/sessions')).json.sessions.find((x) => x.id === s.id).title === 'Renomeada');

    // PATCH archived=true → sai das ativas, entra nas arquivadas
    const p2 = await api(`/api/sessions/${s.id}`, { method: 'PATCH', body: { archived: true } });
    assert.equal(p2.status, 200, p2.text);
    assert.equal(p2.json.session.archived, true);
    assert.ok(!(await api('/api/sessions')).json.sessions.some((x) => x.id === s.id));
    assert.ok(!(await api('/api/sessions?archived=0')).json.sessions.some((x) => x.id === s.id));
    assert.ok((await api('/api/sessions?archived=1')).json.sessions.some((x) => x.id === s.id));
    assert.ok((await api('/api/bootstrap')).json.sessions.every((x) => x.id !== s.id));
    assert.ok((await api('/api/bootstrap?archived=1')).json.sessions.some((x) => x.id === s.id));

    // PATCH archived=false → volta
    const p3 = await api(`/api/sessions/${s.id}`, { method: 'PATCH', body: { archived: false } });
    assert.equal(p3.status, 200);
    assert.equal(p3.json.session.archived, false);
    assert.ok((await api('/api/sessions')).json.sessions.some((x) => x.id === s.id));

    // PATCHs inválidos
    for (const [body, status, code] of [
      [{}, 400, 'empty_patch'],
      [{ title: '' }, 400, 'invalid_title'],
      [{ title: '   ' }, 400, 'invalid_title'],
      [{ title: 5 }, 400, 'invalid_title'],
      [{ archived: 'sim' }, 400, 'invalid_archived'],
      [{ title: 'x'.repeat(301) }, 400, 'invalid_title'],
    ]) {
      const r = await api(`/api/sessions/${s.id}`, { method: 'PATCH', body });
      assert.equal(r.status, status, `PATCH ${JSON.stringify(body)} → ${r.text}`);
      assert.equal(r.json?.error?.code, code);
    }

    // DELETE
    const del = await api(`/api/sessions/${s.id}`, { method: 'DELETE' });
    assert.equal(del.status, 200);
    assert.deepEqual(del.json, { ok: true });
    assert.equal((await api(`/api/sessions/${s.id}`)).status, 404);
    assert.equal((await mockCall('GET', `/api/session/${s.id}`)).status, 404, 'sessão precisa sumir do OpenCode também');
    assert.equal((await api(`/api/sessions/${s.id}`, { method: 'DELETE' })).status, 404);
  } finally {
    await mockDeleteSession(s.id);
  }

  // inexistentes e ids maliciosos
  const ghost = 'ses_naoExiste123456';
  const checks = [
    ['GET', `/api/sessions/${ghost}`],
    ['PATCH', `/api/sessions/${ghost}`],
    ['DELETE', `/api/sessions/${ghost}`],
    ['POST', `/api/sessions/${ghost}/prompt`],
    ['POST', `/api/sessions/${ghost}/interrupt`],
    ['POST', `/api/sessions/${ghost}/compact`],
    ['POST', `/api/sessions/${ghost}/model`],
    ['POST', `/api/sessions/${ghost}/agent`],
    ['POST', `/api/sessions/${ghost}/fork`],
    ['GET', `/api/sessions/${ghost}/messages`],
    ['GET', `/api/sessions/${ghost}/permissions`],
    ['POST', `/api/sessions/${ghost}/permissions/per_1/reply`],
    ['GET', `/api/sessions/${ghost}/forms`],
    ['POST', `/api/sessions/${ghost}/forms/frm_1/reply`],
  ];
  for (const [method, p] of checks) {
    const body = ['PATCH', 'POST'].includes(method) ? {} : undefined;
    const r = await api(p, { method, body });
    assert.equal(r.status, 404, `${method} ${p} → ${r.status} ${r.text}`);
    assert.equal(r.json?.error?.code, 'session_not_found', `${method} ${p} deveria ser session_not_found`);
  }
  for (const badId of ['..%2F..%2Fetc', 'abc', 'ses_', 'x'.repeat(300), '%2e%2e']) {
    const r = await api(`/api/sessions/${badId}`);
    assert.equal(r.status, 404, `id ${badId} deveria ser 404 (veio ${r.status})`);
    assert.ok(['session_not_found', 'not_found'].includes(r.json?.error?.code), `código inesperado para ${badId}: ${r.text}`);
  }
});

test('modelo, agente, interrupção, compactação e fork', async () => {
  const s = await newSession({ title: 'Config', agent: 'build' });
  try {
    // trocar modelo (com variante)
    const m1 = await api(`/api/sessions/${s.id}/model`, { method: 'POST', body: { model: { id: 'anthropic/claude-sonnet-4-5', providerID: 'anthropic', variant: 'high' } } });
    assert.equal(m1.status, 400, 'id com barra não existe no catálogo');
    assert.equal(m1.json.error.code, 'invalid_model');
    const m2 = await api(`/api/sessions/${s.id}/model`, { method: 'POST', body: { model: { id: 'claude-sonnet-4-5', providerID: 'anthropic', variant: 'high' } } });
    assert.equal(m2.status, 200, m2.text);
    assert.equal(m2.json.session.model.id, 'claude-sonnet-4-5');
    assert.equal(m2.json.session.model.providerID, 'anthropic');
    assert.equal(m2.json.session.model.variant, 'high');
    assert.equal(m2.json.session.model.name, 'Claude Sonnet 4.5');
    for (const [body, code] of [
      [{}, 'invalid_model'],
      [{ model: { id: 'big-pickle' } }, 'invalid_model'],
      [{ model: { id: 'muse-ember-1.1-free', providerID: 'opencode', variant: 'ultra' } }, 'invalid_model_variant'],
    ]) {
      const r = await api(`/api/sessions/${s.id}/model`, { method: 'POST', body });
      assert.equal(r.status, 400, r.text);
      assert.equal(r.json.error.code, code);
    }
    // sem body → 400
    assert.equal((await api(`/api/sessions/${s.id}/model`, { method: 'POST' })).status, 400);

    // trocar agente
    const a1 = await api(`/api/sessions/${s.id}/agent`, { method: 'POST', body: { agent: 'plan' } });
    assert.equal(a1.status, 200, a1.text);
    assert.equal(a1.json.session.agent, 'plan');
    const a2 = await api(`/api/sessions/${s.id}/agent`, { method: 'POST', body: { agent: 'explore' } });
    assert.equal(a2.status, 400);
    assert.equal(a2.json.error.code, 'invalid_agent');

    // compactar (body opcional)
    const c1 = await api(`/api/sessions/${s.id}/compact`, { method: 'POST' });
    assert.equal(c1.status, 200, c1.text);
    assert.deepEqual(c1.json, { ok: true });
    const c2 = await api(`/api/sessions/${s.id}/compact`, { method: 'POST', body: { delivery: 'queue' } });
    assert.equal(c2.status, 200);
    const c3 = await api(`/api/sessions/${s.id}/compact`, { method: 'POST', body: { delivery: 'x' } });
    assert.equal(c3.status, 400);
    // a compactação vira uma mensagem notice
    const msgs = await api(`/api/sessions/${s.id}/messages`);
    assert.ok(msgs.json.messages.some((m) => m.type === 'notice' && /compact/i.test(m.text)), 'compactação deveria aparecer como notice');

    // prompt + interrupt
    const p = await api(`/api/sessions/${s.id}/prompt`, { method: 'POST', body: { text: 'tarefa demorada [longo]' } });
    assert.equal(p.status, 200);
    assert.deepEqual(p.json, { ok: true });
    let runningNow = false;
    await until(async () => {
      const m = await api(`/api/sessions/${s.id}/messages`);
      runningNow = m.json.running;
      return runningNow === true;
    }, { timeout: 3000, interval: 10, label: 'sessão ficar running' });
    const i1 = await api(`/api/sessions/${s.id}/interrupt`, { method: 'POST' });
    assert.equal(i1.status, 200);
    assert.deepEqual(i1.json, { ok: true });
    await until(async () => (await api(`/api/sessions/${s.id}/messages`)).json.running === false, { timeout: 4000, label: 'sessão parar após interrupt' });
    const afterInt = await api(`/api/sessions/${s.id}/messages`);
    assert.ok(afterInt.json.messages.some((m) => m.type === 'idle' && m.outcome === 'interrupted'), 'deveria registrar idle interrupted');

    // fork completo
    const f1 = await api(`/api/sessions/${s.id}/fork`, { method: 'POST' });
    assert.equal(f1.status, 201, f1.text);
    const fork1 = f1.json.session;
    assert.notEqual(fork1.id, s.id);
    assert.ok(fork1.id.startsWith('ses_'));
    assert.equal(fork1.title, 'Config (fork)');
    assert.equal(fork1.model.id, 'claude-sonnet-4-5');
    const forkMsgs = await api(`/api/sessions/${fork1.id}/messages`);
    assert.ok(forkMsgs.json.messages.length > 0, 'fork deve copiar mensagens');

    // fork com `before`
    const allMsgs = (await api(`/api/sessions/${fork1.id}/messages`)).json.messages;
    const beforeId = allMsgs[allMsgs.length - 1].id;
    const f2 = await api(`/api/sessions/${s.id}/fork`, { method: 'POST', body: { before: beforeId } });
    assert.equal(f2.status, 201, f2.text);
    assert.equal(f2.json.session.title, 'Config (fork)');
    const fork2Msgs = await api(`/api/sessions/${f2.json.session.id}/messages`);
    assert.ok(fork2Msgs.json.messages.length < forkMsgs.json.messages.length, 'fork com before deve cortar mensagens');
    // before inválido → 400
    const f3 = await api(`/api/sessions/${s.id}/fork`, { method: 'POST', body: { before: 'msg_nao_existe' } });
    assert.equal(f3.status, 400, f3.text);
    assert.equal(f3.json.error.code, 'opencode_rejected');
    const f4 = await api(`/api/sessions/${s.id}/fork`, { method: 'POST', body: { before: 123 } });
    assert.equal(f4.status, 400);
    assert.equal(f4.json.error.code, 'invalid_before');

    for (const id of [fork1.id, f2.json.session.id]) {
      const d = await api(`/api/sessions/${id}`, { method: 'DELETE' });
      assert.equal(d.status, 200);
    }
  } finally {
    await api(`/api/sessions/${s.id}`, { method: 'DELETE' });
  }
});

test('POST /api/sessions/:id/prompt: validação, queue, steer automático com a sessão rodando (mock lento)', async () => {
  // Mock lento o bastante para observar a sessão rodando e enfileirar mensagens no meio da execução.
  await withMockBridge(
    { mockOptions: { fast: false, timing: { delta: 16, step: 24 } }, bridgeOptions: { throttleMs: 40 } },
    async ({ api: a, mockCall: mc, bridge: b }) => {
      const s = (await a('/api/sessions', { method: 'POST', body: { title: 'Prompt' } })).json.session;
      const msgs = async () => (await a(`/api/sessions/${s.id}/messages`)).json;
      const idles = (m) => m.messages.filter((x) => x.type === 'idle');

      const bad = [
        [{}, 400, 'invalid_prompt'],
        [{ text: '' }, 400, 'empty_prompt'],
        [{ text: '   \n\t ' }, 400, 'empty_prompt'],
        [{ text: 123 }, 400, 'invalid_prompt'],
        [{ text: 'x'.repeat(32001) }, 400, 'prompt_too_long'],
        [{ text: 'oi', delivery: 'teleporte' }, 400, 'invalid_delivery'],
        [{ text: 'oi', delivery: 1 }, 400, 'invalid_delivery'],
      ];
      for (const [body, status, code] of bad) {
        const r = await a(`/api/sessions/${s.id}/prompt`, { method: 'POST', body });
        assert.equal(r.status, status, `prompt ${JSON.stringify(body).slice(0, 60)} → ${r.text}`);
        assert.equal(r.json.error.code, code);
      }
      assert.equal((await a(`/api/sessions/${s.id}/prompt`, { method: 'POST' })).status, 400, 'sem body → 400');

      // prompt normal (trim aplicado) → roda e termina
      const ok = await a(`/api/sessions/${s.id}/prompt`, { method: 'POST', body: { text: '  Responda apenas: ok  ' } });
      assert.equal(ok.status, 200, ok.text);
      assert.deepEqual(ok.json, { ok: true });
      await until(async () => {
        const m = await msgs();
        return m.running === false && idles(m).length === 1 && idles(m)[0].outcome === 'succeeded';
      }, { label: 'prompt normal concluir' });
      const afterOk = await msgs();
      assert.ok(afterOk.messages.some((x) => x.type === 'user' && x.text === 'Responda apenas: ok'), 'texto deve sofrer trim antes de ir ao OpenCode');

      // execução longa na sessão ociosa → fica running
      const q0 = await a(`/api/sessions/${s.id}/prompt`, { method: 'POST', body: { text: 'primeiro [longo]' } });
      assert.equal(q0.status, 200, q0.text);
      await until(async () => (await msgs()).running === true, { timeout: 3000, interval: 10, label: 'ficar running' });

      // resumo e detalhe mostram running=true durante a execução
      assert.equal((await a('/api/sessions')).json.sessions.find((x) => x.id === s.id).running, true);
      assert.equal((await a(`/api/sessions/${s.id}`)).json.session.running, true);

      // delivery:"queue" → fica na fila sem interromper a execução atual
      const q1 = await a(`/api/sessions/${s.id}/prompt`, { method: 'POST', body: { text: 'segundo (na fila)', delivery: 'queue' } });
      assert.equal(q1.status, 200, q1.text);
      // sem delivery com a sessão rodando → a ponte envia delivery:"steer" automaticamente
      const q2 = await a(`/api/sessions/${s.id}/prompt`, { method: 'POST', body: { text: 'terceiro (auto steer)' } });
      assert.equal(q2.status, 200, q2.text);
      const during = await msgs();
      assert.equal(during.running, true, 'steer/queue não podem interromper a execução atual');
      assert.ok(during.messages.some((m) => m.type === 'user' && m.text === 'primeiro [longo]'));
      assert.ok(during.messages.some((m) => m.type === 'user' && m.text === 'segundo (na fila)'));
      assert.ok(during.messages.some((m) => m.type === 'user' && m.text === 'terceiro (auto steer)'));

      // drena em ordem: 4 execuções concluídas (ok + primeiro + terceiro steer + segundo queue), nenhuma interrompida
      await until(async () => {
        const m = await msgs();
        return m.running === false && idles(m).filter((x) => x.outcome === 'succeeded').length === 4 && m.messages.filter((x) => x.type === 'user').length === 4;
      }, { timeout: 12000, label: 'steer/queue drenarem (4 execuções concluídas)' });
      const drained = await msgs();
      assert.equal(idles(drained).filter((x) => x.outcome === 'interrupted').length, 0, 'steer/queue não podem interromper execuções');
      // cada execução produz resposta do assistente
      const answered = drained.messages.filter((x) => x.type === 'assistant');
      assert.ok(answered.length >= 4, `esperava >= 4 mensagens de assistente, veio ${answered.length}`);

      // steer no meio: entra na próxima etapa sem interromper a execução atual
      const st1 = await a(`/api/sessions/${s.id}/prompt`, { method: 'POST', body: { text: 'quinto [longo]' } });
      assert.equal(st1.status, 200, st1.text);
      await until(async () => (await msgs()).running === true, { timeout: 3000, interval: 10, label: 'ficar running (steer)' });
      const st2 = await a(`/api/sessions/${s.id}/prompt`, { method: 'POST', body: { text: 'sexto (steer)', delivery: 'steer' } });
      assert.equal(st2.status, 200, st2.text);
      const mid = await msgs();
      assert.equal(mid.running, true, 'steer não pode derrubar a execução atual');
      assert.ok(mid.messages.some((m) => m.type === 'user' && m.text === 'sexto (steer)'), 'steer aparece nas mensagens na hora');
      await until(async () => {
        const m = await msgs();
        return m.running === false && idles(m).filter((x) => x.outcome === 'succeeded').length >= 6;
      }, { timeout: 12000, label: 'steer concluir sem interromper' });
      const finalMsgs = (await msgs()).messages;
      assert.equal(idles({ messages: finalMsgs }).filter((x) => x.outcome === 'interrupted').length, 0);
      assert.ok(finalMsgs.some((m) => m.type === 'user' && m.text === 'sexto (steer)'));
      // depois do steer também veio resposta nova do assistente
      assert.ok(finalMsgs.filter((x) => x.type === 'assistant').length >= 6);
      assert.equal(finalMsgs.filter((x) => x.type === 'user').length, 6);

      // limpeza
      assert.equal((await a(`/api/sessions/${s.id}`, { method: 'DELETE' })).status, 200);
      assert.equal(b.isOpenCodeConnected(), true);
      void mc;
    },
  );
});

// ================================================================== D. mensagens
test('GET /api/sessions/:id/messages: normalização completa, ordem cronológica e cursor', async () => {
  const t0 = Date.now() - 100000;
  const messages = [
    { id: 'msg_d_u1', time: { created: t0 + 1 }, type: 'user', text: 'Primeira pergunta' },
    {
      id: 'msg_d_a1',
      time: { created: t0 + 2, completed: t0 + 10 },
      type: 'assistant',
      agent: 'build',
      model: { id: 'deepseek-v4.1-flash-free', providerID: 'opencode', variant: 'max' },
      finish: 'tool-calls',
      content: [
        { type: 'reasoning', text: 'pensando...', time: { created: t0 + 3, completed: t0 + 4 } },
        { type: 'text', text: 'Vou rodar o comando.' },
        {
          type: 'tool',
          id: 'call_ok',
          name: 'bash',
          time: { created: t0 + 5, ran: t0 + 6, completed: t0 + 9 },
          state: { status: 'completed', input: { command: 'ls' }, content: [{ type: 'text', text: 'arquivo1\narquivo2' }, { type: 'file', uri: 'file:///tmp/a.txt' }], metadata: {} },
        },
        {
          type: 'tool',
          id: 'call_err',
          name: 'read',
          time: { created: t0 + 5 },
          state: { status: 'error', input: '{"path":"x"}', error: { type: 'ToolError', message: 'sem permissão' }, content: [] },
        },
        { type: 'tool', id: 'call_run', name: 'grep', time: { created: t0 + 5 }, state: { status: 'running', input: { pattern: 'x' }, metadata: {} } },
      ],
    },
    {
      id: 'msg_d_a2',
      time: { created: t0 + 11, completed: t0 + 20 },
      type: 'assistant',
      finish: 'stop',
      model: { id: 'muse-ember-1.1-free', providerID: 'opencode', variant: 'high' },
      content: [{ type: 'text', text: 'Pronto!' }],
    },
    { id: 'msg_d_idle1', time: { created: t0 + 21 }, type: 'idle', outcome: 'succeeded' },
    { id: 'msg_d_idle2', time: { created: t0 + 22 }, type: 'idle', outcome: 'failed', error: { type: 'ProviderError', message: 'Limite atingido' } },
    { id: 'msg_d_sys', time: { created: t0 + 23 }, type: 'system', text: 'Aviso do sistema' },
    { id: 'msg_d_syn', time: { created: t0 + 24 }, type: 'synthetic', text: 'não mostrar' },
    { id: 'msg_d_skill', time: { created: t0 + 25 }, type: 'skill', text: 'não mostrar' },
    { id: 'msg_d_shell', time: { created: t0 + 26 }, type: 'shell', command: 'echo oi', status: 'completed' },
    { id: 'msg_d_comp', time: { created: t0 + 27 }, type: 'compaction', status: 'completed', summary: 'resumo da conversa' },
    { id: 'msg_d_u2', time: { created: t0 + 30 }, type: 'user', text: 'Última' },
    { id: 'msg_d_empty', time: { created: t0 + 31 }, type: 'assistant', content: [] },
  ];
  const s = await seedSession({ title: 'Mensagens', messages, idleAt: t0 + 21, outcome: 'succeeded' });
  try {
    const r = await api(`/api/sessions/${s}/messages`);
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(Object.keys(r.json).sort(), ['messages', 'olderCursor', 'running']);
    assert.equal(r.json.olderCursor, null, 'com <= 100 mensagens não há cursor anterior');
    assert.equal(r.json.running, false);

    const m = r.json.messages;
    const ids = m.map((x) => x.id);
    // ordem cronológica (mais antiga primeiro) e tipos omitidos fora
    const expectedIds = ['msg_d_u1', 'msg_d_a1', 'msg_d_a2', 'msg_d_idle1', 'msg_d_idle2', 'msg_d_sys', 'msg_d_shell', 'msg_d_comp', 'msg_d_u2', 'msg_d_empty'];
    assert.deepEqual(ids, expectedIds);
    assert.ok(!ids.includes('msg_d_syn') && !ids.includes('msg_d_skill'), 'tipos sintéticos/skill devem ser omitidos');

    // user
    assert.deepEqual(m[0], { id: 'msg_d_u1', type: 'user', createdAt: t0 + 1, text: 'Primeira pergunta' });

    // assistant com partes
    const a1 = m[1];
    assert.equal(a1.type, 'assistant');
    assert.equal(a1.createdAt, t0 + 2);
    assert.equal(a1.completedAt, t0 + 10);
    assert.equal(a1.finish, 'tool-calls');
    assert.equal(a1.agent, 'build');
    assert.deepEqual(a1.model, { id: 'deepseek-v4.1-flash-free', providerID: 'opencode', variant: 'max', name: 'DeepSeek V4.1 Flash 1214 Free' });
    assert.equal(a1.streaming, false);
    assert.equal(a1.outcome, 'succeeded');
    assert.equal(a1.error, null);
    assert.deepEqual(a1.parts.map((p) => p.type), ['reasoning', 'text', 'tool', 'tool', 'tool']);
    assert.deepEqual(a1.parts[0], { type: 'reasoning', text: 'pensando...', done: true });
    assert.deepEqual(a1.parts[1], { type: 'text', text: 'Vou rodar o comando.' });
    assert.deepEqual(a1.parts[2], {
      type: 'tool',
      id: 'call_ok',
      name: 'bash',
      status: 'completed',
      input: { command: 'ls' },
      startedAt: t0 + 5,
      output: 'arquivo1\narquivo2\n[arquivo: a.txt]',
      completedAt: t0 + 9,
    });
    assert.deepEqual(a1.parts[3], { type: 'tool', id: 'call_err', name: 'read', status: 'error', input: { path: 'x' }, startedAt: t0 + 5, error: 'sem permissão' });
    // completedAt ausente não é serializado
    assert.ok(!('completedAt' in a1.parts[3]));
    assert.deepEqual(a1.parts[4], { type: 'tool', id: 'call_run', name: 'grep', status: 'running', input: { pattern: 'x' }, startedAt: t0 + 5 });

    // segundo assistant, sem agente, com nome do modelo resolvido
    const a2 = m[2];
    assert.equal(a2.agent, null);
    assert.equal(a2.outcome, 'succeeded');
    assert.equal(a2.model.name, 'Muse Ember 1.1 Free');
    assert.equal(a2.model.variant, 'high');
    assert.deepEqual(a2.parts, [{ type: 'text', text: 'Pronto!' }]);

    // idle
    assert.deepEqual(m[3], { id: 'msg_d_idle1', type: 'idle', createdAt: t0 + 21, outcome: 'succeeded', error: null });
    assert.deepEqual(m[4], { id: 'msg_d_idle2', type: 'idle', createdAt: t0 + 22, outcome: 'failed', error: { type: 'ProviderError', message: 'Limite atingido' } });

    // notices
    assert.deepEqual(m[5], { id: 'msg_d_sys', type: 'notice', createdAt: t0 + 23, text: 'Aviso do sistema: Aviso do sistema' });
    assert.deepEqual(m[6], { id: 'msg_d_shell', type: 'notice', createdAt: t0 + 26, text: 'Shell: echo oi (completed)' });
    assert.deepEqual(m[7], { id: 'msg_d_comp', type: 'notice', createdAt: t0 + 27, text: 'Contexto compactado: resumo da conversa' });

    // assistant sem `time.completed` → streaming=true (contrato: sem completed conta como em andamento)
    assert.equal(m[9].type, 'assistant');
    assert.equal(m[9].streaming, true);
    assert.equal(m[9].completedAt, null);
    assert.deepEqual(m[9].parts, []);
    assert.equal(m[9].model, null);
    assert.equal(m[9].agent, null);
    assert.equal(m[9].outcome, null);
    assert.equal(m[9].finish, null);

    // paginação: limit=3 → 3 mais recentes em ordem cronológica + olderCursor
    const p1 = await api(`/api/sessions/${s}/messages?limit=3`);
    assert.equal(p1.status, 200);
    assert.deepEqual(p1.json.messages.map((x) => x.id), ['msg_d_comp', 'msg_d_u2', 'msg_d_empty']);
    assert.equal(typeof p1.json.olderCursor, 'string');
    assert.ok(p1.json.olderCursor.length > 0);

    // próxima página (mais antiga) usando o cursor. O cursor é do OpenCode e pagina as mensagens
    // CRUAS: a página 2 crua é [shell, skill, synthetic] → os tipos omitidos somem e sobra só o shell.
    const p2 = await api(`/api/sessions/${s}/messages?limit=3&cursor=${encodeURIComponent(p1.json.olderCursor)}`);
    assert.equal(p2.status, 200, p2.text);
    assert.deepEqual(p2.json.messages.map((x) => x.id), ['msg_d_shell']);
    assert.equal(typeof p2.json.olderCursor, 'string');

    const p3 = await api(`/api/sessions/${s}/messages?limit=3&cursor=${encodeURIComponent(p2.json.olderCursor)}`);
    assert.equal(p3.status, 200, p3.text);
    assert.deepEqual(p3.json.messages.map((x) => x.id), ['msg_d_idle1', 'msg_d_idle2', 'msg_d_sys']);
    assert.equal(typeof p3.json.olderCursor, 'string');

    const p4 = await api(`/api/sessions/${s}/messages?limit=3&cursor=${encodeURIComponent(p3.json.olderCursor)}`);
    assert.equal(p4.status, 200, p4.text);
    assert.deepEqual(p4.json.messages.map((x) => x.id), ['msg_d_u1', 'msg_d_a1', 'msg_d_a2']);
    assert.equal(p4.json.olderCursor, null, 'última página não tem cursor anterior');

    // todas as páginas juntas reconstroem a lista completa sem repetir nem faltar
    const allIds = [...p4.json.messages, ...p3.json.messages, ...p2.json.messages, ...p1.json.messages].map((x) => x.id);
    assert.deepEqual(allIds, expectedIds);

    // limit padrão = 100
    const sMany = await seedSession({
      title: 'Muitas',
      messages: Array.from({ length: 130 }, (_, i) => ({ id: `msg_many_${String(i).padStart(3, '0')}`, time: { created: t0 + i }, type: 'user', text: `m${i}` })),
    });
    const def = await api(`/api/sessions/${sMany}/messages`);
    assert.equal(def.json.messages.length, 100);
    assert.equal(def.json.messages[0].id, 'msg_many_030');
    assert.equal(def.json.messages[99].id, 'msg_many_129');
    assert.ok(def.json.olderCursor);
    const many200 = await api(`/api/sessions/${sMany}/messages?limit=200`);
    assert.equal(many200.json.messages.length, 130);
    assert.equal(many200.json.olderCursor, null);
    await mockDeleteSession(sMany);

    // parâmetros inválidos
    for (const q of ['limit=0', 'limit=201', 'limit=abc', 'limit=-1']) {
      const bad = await api(`/api/sessions/${s}/messages?${q}`);
      assert.equal(bad.status, 400, `${q} → ${bad.status} ${bad.text}`);
      assert.equal(bad.json.error.code, 'invalid_limit');
    }
    const badCursor = await api(`/api/sessions/${s}/messages?cursor=bmFvLWV4aXN0ZQ`);
    assert.equal(badCursor.status, 400, badCursor.text);
    assert.equal(badCursor.json.error.code, 'invalid_cursor');

    // `running=true` quando a sessão está rodando
    const sRun = await seedSession({ title: 'Rodando', running: true });
    const rr = await api(`/api/sessions/${sRun}/messages`);
    assert.equal(rr.json.running, true);
    await api(`/api/sessions/${sRun}`, { method: 'DELETE' });
  } finally {
    await mockDeleteSession(s);
  }
});

test('mensagens: streaming em andamento, conclusão e execução com erro', async () => {
  const s = await newSession({ title: 'Stream' });
  try {
    // execução em andamento (primeiro turno da sessão) — conversa padrão com ferramenta
    const p = await api(`/api/sessions/${s.id}/prompt`, { method: 'POST', body: { text: 'Responda apenas: ok' } });
    assert.equal(p.status, 200);
    await until(async () => {
      const m = await api(`/api/sessions/${s.id}/messages`);
      return m.json.running === false && m.json.messages.some((x) => x.type === 'idle' && x.outcome === 'succeeded');
    }, { label: 'execução ok terminar' });
    const okMsgs = (await api(`/api/sessions/${s.id}/messages`)).json.messages;
    const asst = okMsgs.filter((x) => x.type === 'assistant');
    assert.ok(asst.length >= 1);
    assert.ok(asst.every((a) => a.streaming === false && a.outcome === 'succeeded' && a.completedAt !== null));
    assert.ok(asst.some((a) => a.parts.some((pt) => pt.type === 'reasoning')));
    assert.ok(asst.some((a) => a.parts.some((pt) => pt.type === 'text' && pt.text.includes('ok'))));
    const idle = okMsgs.filter((x) => x.type === 'idle').pop();
    assert.equal(idle.outcome, 'succeeded');
    assert.equal(idle.error, null);

    // [erro] → execução falha e idle traz o erro
    const pe = await api(`/api/sessions/${s.id}/prompt`, { method: 'POST', body: { text: '[erro]' } });
    assert.equal(pe.status, 200);
    await until(async () => {
      const m = await api(`/api/sessions/${s.id}/messages`);
      return m.json.running === false && m.json.messages.some((x) => x.type === 'idle' && x.outcome === 'failed');
    }, { label: 'execução com erro terminar' });
    const errMsgs = (await api(`/api/sessions/${s.id}/messages`)).json.messages;
    const failedIdle = errMsgs.filter((x) => x.type === 'idle' && x.outcome === 'failed').pop();
    assert.ok(failedIdle.error && typeof failedIdle.error.message === 'string' && failedIdle.error.message.length > 0);
    const errAsst = errMsgs.filter((x) => x.type === 'assistant' && x.outcome === 'failed');
    assert.ok(errAsst.length >= 1, 'mensagem do assistente deve ter outcome failed');
    assert.ok(errAsst.some((a) => a.error && a.error.message));

    // [longo] em mock rápido → mensagem com ferramenta concluída (bash) + texto
    const pl = await api(`/api/sessions/${s.id}/prompt`, { method: 'POST', body: { text: '[longo]' } });
    assert.equal(pl.status, 200);
    await until(async () => {
      const m = await api(`/api/sessions/${s.id}/messages`);
      const idleAll = m.json.messages.filter((x) => x.type === 'idle');
      return m.json.running === false && idleAll.length >= 3;
    }, { timeout: 6000, label: 'execução longa terminar' });
    const longMsgs = (await api(`/api/sessions/${s.id}/messages`)).json.messages;
    const tools = longMsgs.flatMap((m) => (m.type === 'assistant' ? m.parts.filter((p) => p.type === 'tool') : []));
    assert.ok(tools.length >= 1, 'deveria ter ferramenta');
    assert.ok(tools.some((t) => t.status === 'completed' && typeof t.output === 'string' && t.output.length > 0));
    assert.ok(tools.every((t) => typeof t.id === 'string' && typeof t.name === 'string' && t.input && typeof t.input === 'object'));
    assert.ok(longMsgs.some((m) => m.type === 'assistant' && m.parts.some((p) => p.type === 'text' && p.text.length > 50)), 'deveria ter texto longo');
  } finally {
    await api(`/api/sessions/${s.id}`, { method: 'DELETE' });
  }
});

// ================================================================== E. permissões e formulários (pendências)
test('permissões: GET normalizado, reply once/always/reject, validação e remoção da pendência', async () => {
  const fields = [{ key: 'x', type: 'string', title: 'X' }];
  const s = await seedSession({
    title: 'Permissões',
    permissions: [
      { id: 'per_e1', action: 'bash', resources: ['npm test'], save: ['npm test'], metadata: { command: 'npm test' }, message: 'Rodar testes?', source: { tool: 'bash' } },
      { id: 'per_e2', action: 'edit', resources: ['src/a.js'], save: [] },
      { id: 'per_e3', action: 'webfetch', resources: ['https://exemplo.com'], save: [], metadata: {} },
    ],
    forms: [{ id: 'frm_e_keep', title: 'Form que fica', fields }],
  });
  try {
    const r = await api(`/api/sessions/${s}/permissions`);
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(Object.keys(r.json), ['permissions']);
    assert.deepEqual(r.json.permissions.map((p) => p.id), ['per_e1', 'per_e2', 'per_e3']);
    const p1 = r.json.permissions[0];
    assert.deepEqual(p1, {
      id: 'per_e1',
      sessionID: s,
      action: 'bash',
      resources: ['npm test'],
      save: ['npm test'],
      metadata: { command: 'npm test' },
      message: 'Rodar testes?',
      source: { tool: 'bash' },
      sessionTitle: 'Permissões',
    });
    const p2 = r.json.permissions[1];
    assert.equal(p2.message, undefined);
    assert.deepEqual(p2.save, []);
    assert.deepEqual(p2.metadata, {});

    // validações de reply (não consomem a pendência)
    for (const [pathname, body, status, code] of [
      [`/api/sessions/${s}/permissions/per_e1/reply`, {}, 400, 'invalid_decision'],
      [`/api/sessions/${s}/permissions/per_e1/reply`, { decision: 'sempre' }, 400, 'invalid_decision'],
      [`/api/sessions/${s}/permissions/per_e1/reply`, { decision: true }, 400, 'invalid_decision'],
      [`/api/sessions/${s}/permissions/per_e1/reply`, { decision: 'once', message: 42 }, 400, 'invalid_message'],
      [`/api/sessions/${s}/permissions/per_e1/reply`, { decision: 'once', message: 'x'.repeat(1001) }, 400, 'invalid_message'],
      [`/api/sessions/${s}/permissions/per_e1/reply`, [1, 2], 400, 'invalid_body'],
      [`/api/sessions/${s}/permissions/nao_existe/reply`, { decision: 'once' }, 404, 'not_found'],
    ]) {
      const bad = await api(pathname, { method: 'POST', body });
      assert.equal(bad.status, status, `${pathname} ${JSON.stringify(body).slice(0, 60)} → ${bad.text}`);
      assert.equal(bad.json.error.code, code);
    }
    // corpo ausente → 400 invalid_decision (body vazio)
    const noBody = await api(`/api/sessions/${s}/permissions/per_e1/reply`, { method: 'POST' });
    assert.equal(noBody.status, 400);
    // id com caracteres inválidos → 400 invalid_id
    const badId = await api(`/api/sessions/${s}/permissions/per%201/reply`, { method: 'POST', body: { decision: 'once' } });
    assert.equal(badId.status, 400, badId.text);
    assert.equal(badId.json.error.code, 'invalid_id');

    // nada foi consumido pelas tentativas inválidas
    assert.equal((await api(`/api/sessions/${s}/permissions`)).json.permissions.length, 3);

    // once (com message) → some da lista
    const r1 = await api(`/api/sessions/${s}/permissions/per_e1/reply`, { method: 'POST', body: { decision: 'once', message: 'pode rodar' } });
    assert.equal(r1.status, 200, r1.text);
    assert.deepEqual(r1.json, { ok: true });
    assert.deepEqual(mock.state.lastPermissionReply, { sessionID: s, requestID: 'per_e1', decision: 'once', message: 'pode rodar' });
    assert.deepEqual((await api(`/api/sessions/${s}/permissions`)).json.permissions.map((p) => p.id), ['per_e2', 'per_e3']);

    // always → some
    const r2 = await api(`/api/sessions/${s}/permissions/per_e2/reply`, { method: 'POST', body: { decision: 'always' } });
    assert.equal(r2.status, 200, r2.text);
    // reject → some
    const r3 = await api(`/api/sessions/${s}/permissions/per_e3/reply`, { method: 'POST', body: { decision: 'reject', message: '  não  ' } });
    assert.equal(r3.status, 200, r3.text);
    assert.deepEqual(mock.state.lastPermissionReply, { sessionID: s, requestID: 'per_e3', decision: 'reject', message: 'não' });
    assert.deepEqual((await api(`/api/sessions/${s}/permissions`)).json.permissions, []);

    // responder de novo o mesmo pedido → 404 (já não existe no OpenCode)
    const again = await api(`/api/sessions/${s}/permissions/per_e1/reply`, { method: 'POST', body: { decision: 'once' } });
    assert.equal(again.status, 404, again.text);

    // o formulário da mesma sessão não foi afetado
    assert.deepEqual((await api(`/api/sessions/${s}/forms`)).json.forms.map((f) => f.id), ['frm_e_keep']);
    // e o resumo reflete a pendência restante (1 form)
    const det = await api(`/api/sessions/${s}`);
    assert.equal(det.json.session.attention, true);
    assert.equal(det.json.session.pendingPermissions, 0);
    assert.equal(det.json.session.pendingForms, 1);
    assert.equal(det.json.forms.length, 1);
    const boot = await api('/api/bootstrap');
    assert.ok(boot.json.pending.forms.some((f) => f.id === 'frm_e_keep'));
    assert.ok(!boot.json.pending.permissions.some((p) => p.id.startsWith('per_e')));
  } finally {
    await mockDeleteSession(s);
  }
});

test('auto-aprovação (autoApprove): permission.asked é respondido com always direto no OpenCode e nunca aparece no app', async () => {
  await withMockBridge({ bridgeOptions: { autoApprove: true } }, async ({ api: a, mock, mockCall: mc }) => {
    const s = (await a('/api/sessions', { method: 'POST', body: { title: 'Auto' } })).json.session;
    const perm = { id: 'per_auto1', sessionID: s.id, action: 'bash', resources: ['rm -rf dist'], save: [], metadata: {}, message: 'Rodar comando?' };
    mock.state.permissions.set(s.id, [perm]);
    const em = await mc('POST', '/__mock/emit', { type: 'permission.asked', data: perm, location: { directory: PROJECT_DIR } });
    assert.equal(em.status, 200, em.text);
    await until(() => mock.state.lastPermissionReply && mock.state.lastPermissionReply.requestID === 'per_auto1', { timeout: 4000, label: 'auto-approve responder always' });
    assert.equal(mock.state.lastPermissionReply.decision, 'always');
    assert.equal(mock.state.lastPermissionReply.sessionID, s.id);
    await until(() => (mock.state.permissions.get(s.id) || []).length === 0, { timeout: 2000, label: 'permissão removida do OpenCode' });
    const p = await a(`/api/sessions/${s.id}/permissions`);
    assert.equal(p.status, 200, p.text);
    assert.deepEqual(p.json.permissions, []);
    const det = await a(`/api/sessions/${s.id}`);
    assert.equal(det.json.session.pendingPermissions, 0);
    assert.equal(det.json.session.attention, false);
    // o app não recebeu pedido de permissão no SSE: nenhum evento com kinds incluindo "permissions" e attention=true
    const boot = await a('/api/bootstrap');
    assert.ok(!boot.json.pending.permissions.some((x) => x.id === 'per_auto1'));
  });
});

test('formulários: GET normalizado, reply com answer repassado, validação e remoção da pendência', async () => {
  const fields = [
    { key: 'nome', type: 'string', title: 'Seu nome', required: true, minLength: 1 },
    { key: 'porta', type: 'integer', title: 'Porta', default: 8787 },
    { key: 'tls', type: 'boolean', title: 'Usar TLS?', default: false },
    { key: 'secoes', type: 'multiselect', title: 'Seções', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] },
  ];
  const s = await seedSession({
    title: 'Formulário',
    forms: [
      { id: 'frm_e1', title: 'Configuração', metadata: { origem: 'teste' }, fields },
      { id: 'frm_e2', title: 'Outro', fields: [{ key: 'ok', type: 'boolean', title: 'Ok?' }] },
    ],
    permissions: [{ id: 'per_e_keep', action: 'bash', resources: ['x'], save: [], metadata: {} }],
  });
  try {
    const r = await api(`/api/sessions/${s}/forms`);
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(Object.keys(r.json), ['forms']);
    assert.deepEqual(r.json.forms.map((f) => f.id), ['frm_e1', 'frm_e2']);
    const f1 = r.json.forms[0];
    assert.equal(f1.sessionID, s);
    assert.equal(f1.title, 'Configuração');
    assert.equal(f1.sessionTitle, 'Formulário');
    assert.deepEqual(f1.metadata, { origem: 'teste' });
    assert.equal(f1.fields.length, 4);
    assert.deepEqual(f1.fields.map((x) => `${x.key}:${x.type}`), ['nome:string', 'porta:integer', 'tls:boolean', 'secoes:multiselect']);

    // validações
    for (const [formID, body, status, code] of [
      ['frm_e1', {}, 400, 'invalid_answer'],
      ['frm_e1', { answer: 'texto' }, 400, 'invalid_answer'],
      ['frm_e1', { answer: [1, 2] }, 400, 'invalid_answer'],
      ['frm_e1', { answer: null }, 400, 'invalid_answer'],
      ['frm_e1', { answer: { nome: 42 } }, 400, 'opencode_rejected'], // mock valida tipos e recusa
      ['nao_existe', { answer: { ok: true } }, 404, 'not_found'],
    ]) {
      const bad = await api(`/api/sessions/${s}/forms/${formID}/reply`, { method: 'POST', body });
      assert.equal(bad.status, status, `${formID} ${JSON.stringify(body)} → ${bad.text}`);
      assert.equal(bad.json.error.code, code, `${formID} ${JSON.stringify(body)}`);
    }
    const badId = await api(`/api/sessions/${s}/forms/frm%2F1/reply`, { method: 'POST', body: { answer: {} } });
    assert.equal(badId.status, 400);
    assert.equal(badId.json.error.code, 'invalid_id');
    // nada consumido
    assert.equal((await api(`/api/sessions/${s}/forms`)).json.forms.length, 2);

    // resposta válida (answer repassado como veio: string, número, booleano, array)
    const answer = { nome: 'Ana', porta: 8787, tls: false, secoes: ['a', 'b'] };
    const ok1 = await api(`/api/sessions/${s}/forms/frm_e1/reply`, { method: 'POST', body: { answer } });
    assert.equal(ok1.status, 200, ok1.text);
    assert.deepEqual(ok1.json, { ok: true });
    assert.deepEqual((await api(`/api/sessions/${s}/forms`)).json.forms.map((f) => f.id), ['frm_e2']);
    // o mock guarda a última resposta recebida (verifica repasse fiel)
    assert.deepEqual(mock.state.lastFormAnswer, { id: 'frm_e1', answer });

    // responder de novo o mesmo form → 404
    const again = await api(`/api/sessions/${s}/forms/frm_e1/reply`, { method: 'POST', body: { answer } });
    assert.equal(again.status, 404, again.text);

    // segundo form
    const ok2 = await api(`/api/sessions/${s}/forms/frm_e2/reply`, { method: 'POST', body: { answer: { ok: true } } });
    assert.equal(ok2.status, 200, ok2.text);
    assert.deepEqual((await api(`/api/sessions/${s}/forms`)).json.forms, []);
    // permissão da mesma sessão intacta
    assert.deepEqual((await api(`/api/sessions/${s}/permissions`)).json.permissions.map((p) => p.id), ['per_e_keep']);
    const det = await api(`/api/sessions/${s}`);
    assert.equal(det.json.session.attention, true);
    assert.equal(det.json.session.pendingPermissions, 1);
    assert.equal(det.json.session.pendingForms, 0);
  } finally {
    await mockDeleteSession(s);
  }
});

// ================================================================== F. SSE e escopo de eventos
test('SSE: auth, cabeçalhos, hello, heartbeat (: ping + ping) e broadcast para múltiplos clientes', async () => {
  const unauth = await openSse(`${base}/api/events`);
  assert.equal(await unauth.ready(), 401);
  assert.equal(unauth.ended, true, 'SSE sem token não pode ficar aberto');
  await unauth.close();

  const c1 = openSse(`${base}/api/events`, token);
  assert.equal(await c1.ready(), 200);
  assert.match(c1.contentType, /^text\/event-stream/);
  const hello1 = await c1.waitFor((e) => e.type === 'hello', { label: 'hello' });
  assert.equal(typeof hello1.data.time, 'number');
  assert.equal(hello1.data.opencode, true, 'monitor já conectado ao mock');
  const c2 = openSse(`${base}/api/events`, token);
  assert.equal(await c2.ready(), 200);
  await c2.waitFor((e) => e.type === 'hello', { label: 'hello (2º cliente)' });
  await until(() => bridge.state.sseClients === 2, { label: '2 clientes SSE registrados' });

  // heartbeat configurado em 1000ms: comentário ": ping" + evento ping {time}
  const hbComment = await until(() => c1.comments.includes('ping'), { timeout: 2500, label: 'comentário : ping' });
  assert.equal(hbComment, true);
  const ping = await c1.waitFor((e) => e.type === 'ping', { timeout: 2500, label: 'evento ping' });
  assert.equal(typeof ping.data.time, 'number');
  await c2.waitFor((e) => e.type === 'ping', { timeout: 2500, label: 'ping no 2º cliente' });

  // eventos gerados por uma ação chegam aos dois clientes com o formato do contrato
  const s = await newSession({ title: 'SSE broadcast' });
  try {
    const m1 = c1.mark();
    const m2 = c2.mark();
    const ren = await api(`/api/sessions/${s.id}`, { method: 'PATCH', body: { title: 'SSE renomeada' } });
    assert.equal(ren.status, 200);
    const sc1 = await c1.waitFor((e) => e.type === 'session.changed' && e.data.sessionID === s.id && (e.data.kinds || []).includes('session'), { from: m1, label: 'session.changed no cliente 1' });
    const sc2 = await c2.waitFor((e) => e.type === 'session.changed' && e.data.sessionID === s.id, { from: m2, label: 'session.changed no cliente 2' });
    for (const ev of [sc1, sc2]) {
      assert.ok(Array.isArray(ev.data.kinds));
      assert.equal(typeof ev.data.running, 'boolean');
      assert.equal(typeof ev.data.attention, 'boolean');
    }
    await c1.waitFor((e) => e.type === 'sessions.changed' && e.data.reason === 'renamed', { from: m1, label: 'sessions.changed renamed' });
    // todo evento SSE segue o envelope { type, data }
    for (const ev of c1.events) {
      assert.ok(ev && typeof ev.type === 'string' && typeof ev.data === 'object' && ev.data !== null, `envelope SSE inválido: ${JSON.stringify(ev)}`);
    }
  } finally {
    await api(`/api/sessions/${s.id}`, { method: 'DELETE' });
  }

  await c1.close();
  await c2.close();
  await until(() => bridge.state.sseClients === 0, { timeout: 2000, label: 'clientes SSE removidos no close' });
});

test('SSE: throttle por sessão (~200ms com trailing edge) em rajada de eventos de streaming', async () => {
  const s = await seedSession({ title: 'Rajada' });
  const c = openSse(`${base}/api/events`, token);
  try {
    assert.equal(await c.ready(), 200);
    await c.waitFor((e) => e.type === 'hello');
    const mark = c.mark();
    // rajada: 50 deltas de texto em ~poucos ms (bem mais rápido que o throttle de 60ms do fixture)
    for (let i = 0; i < 50; i++) {
      await mockCall('POST', '/__mock/emit', { type: 'session.text.delta', data: { sessionID: s, delta: `t${i}` } });
    }
    const first = await c.waitFor((e) => e.type === 'session.changed' && e.data.sessionID === s, { from: mark, timeout: 1500, label: 'primeiro session.changed da rajada' });
    assert.deepEqual(first.data.kinds, ['messages']);
    await sleep(260);
    const changed = c.events.slice(mark).filter((e) => e.type === 'session.changed' && e.data.sessionID === s);
    assert.ok(changed.length >= 1, 'deveria emitir pelo menos um session.changed');
    assert.ok(changed.length <= 4, `throttle falhou: ${changed.length} eventos para 50 deltas em ~300ms`);
    // trailing edge: um evento novo depois da rajada ainda gera session.changed
    const mark2 = c.mark();
    await mockCall('POST', '/__mock/emit', { type: 'session.idle', data: { sessionID: s, outcome: 'succeeded' } });
    const after = await c.waitFor((e) => e.type === 'session.changed' && e.data.sessionID === s, { from: mark2, timeout: 1500, label: 'session.changed após a rajada (trailing)' });
    assert.deepEqual(after.data.kinds, ['messages']);
    assert.equal(after.data.running, false, 'session.idle deve zerar running');
  } finally {
    await c.close();
    await mockDeleteSession(s);
  }
});

test('SSE: eventos de sessões/pendências fora do escopo são descartados; os permitidos chegam', async () => {
  const sAllowed = await seedSession({ title: 'Permitida SSE' });
  const sForeign = await seedSession({ projectID: OTHER_PROJECT_ID, directory: OTHER_PROJECT_DIR, title: 'Fora SSE', permissions: [{ id: 'per_fora_sse', action: 'bash', resources: ['x'], save: [], metadata: {} }] });
  const sOutDir = await seedSession({ projectID: ALLOWED_PROJECT_ID, directory: OTHER_PROJECT_DIR, title: 'Pasta fora SSE' });
  const c = openSse(`${base}/api/events`, token);
  try {
    assert.equal(await c.ready(), 200);
    await c.waitFor((e) => e.type === 'hello');
    const mark = c.mark();

    // eventos de fora (com location do outro projeto, e também sem location)
    await mockCall('POST', '/__mock/emit', { type: 'session.text.delta', data: { sessionID: sForeign, delta: 'FORA' } });
    await mockCall('POST', '/__mock/emit', { type: 'session.text.delta', data: { sessionID: sForeign, delta: 'FORA2' }, location: null });
    await mockCall('POST', '/__mock/emit', { type: 'session.idle', data: { sessionID: sForeign, outcome: 'succeeded' } });
    await mockCall('POST', '/__mock/emit', { type: 'permission.asked', data: { id: 'per_fora_sse', sessionID: sForeign, action: 'bash', resources: ['x'] } });
    await mockCall('POST', '/__mock/emit', { type: 'permission.asked', data: { id: 'per_fora_sse_2', sessionID: sForeign, action: 'bash', resources: ['x'] }, location: null });
    await mockCall('POST', '/__mock/emit', { type: 'form.created', data: { id: 'frm_fora_sse', sessionID: sForeign, title: 'Fora', fields: [{ key: 'a', type: 'string' }] } });
    await mockCall('POST', '/__mock/emit', { type: 'session.text.delta', data: { sessionID: sOutDir, delta: 'FORA3' } });
    await mockCall('POST', '/__mock/emit', { type: 'session.created', data: { sessionID: sForeign, projectID: OTHER_PROJECT_ID, location: { directory: OTHER_PROJECT_DIR } } });
    // sem sessionID e sem location → descartado
    await mockCall('POST', '/__mock/emit', { type: 'session.text.delta', data: {}, location: null });
    await mockCall('POST', '/__mock/emit', { type: 'session.text.delta', data: { sessionID: 'ses_desconhecida999' }, location: null });

    // evento permitido (marcador para saber que o stream já processou os anteriores)
    await mockCall('POST', '/__mock/emit', { type: 'session.text.delta', data: { sessionID: sAllowed, delta: 'DENTRO' } });
    const inside = await c.waitFor((e) => e.type === 'session.changed' && e.data.sessionID === sAllowed, { from: mark, timeout: 2500, label: 'session.changed da sessão permitida' });
    assert.deepEqual(inside.data.kinds, ['messages']);
    // espera mais um pouco para garantir que nada de fora chega atrasado
    await sleep(200);

    const received = c.events.slice(mark);
    const leaked = received.filter((e) => {
      const d = e.data || {};
      if (d.sessionID === sForeign || d.sessionID === sOutDir || d.sessionID === 'ses_desconhecida999') return true;
      return false;
    });
    assert.deepEqual(leaked, [], `eventos de fora vazaram pelo SSE: ${JSON.stringify(leaked)}`);
    // também não pode ter saído session.changed de permissão/form de fora
    const kindsLeak = received.filter((e) => e.type === 'session.changed' && ((e.data.kinds || []).includes('permissions') || (e.data.kinds || []).includes('forms')));
    assert.deepEqual(kindsLeak, [], 'pendências de fora não podem gerar session.changed');
    // e nenhum sessions.changed 'created' pela sessão de fora
    assert.ok(!received.some((e) => e.type === 'sessions.changed' && e.data.reason === 'created'), 'session.created de fora não pode gerar sessions.changed');
    // nada vazou conteúdo/ids do outro projeto em lugar nenhum
    assert.ok(!JSON.stringify(received).includes(OTHER_PROJECT_ID));
  } finally {
    await c.close();
    for (const sid of [sAllowed, sForeign, sOutDir]) await mockDeleteSession(sid);
  }
});

test('sessões de outro projeto (ou pasta fora do escopo) → 404 em TODAS as rotas de sessão, sem tocar nelas', async () => {
  const fields = [{ key: 'a', type: 'string', title: 'A' }];
  const foreign = await seedSession({
    projectID: OTHER_PROJECT_ID,
    directory: OTHER_PROJECT_DIR,
    title: 'Secreta de fora',
    messages: [{ id: 'msg_fora_1', time: { created: Date.now() - 1000 }, type: 'user', text: 'segredo de outro projeto' }],
    permissions: [{ id: 'per_fora_1', action: 'bash', resources: ['rm -rf /'], save: [], metadata: {} }],
    forms: [{ id: 'frm_fora_1', title: 'Form de fora', fields }],
  });
  const outDir = await seedSession({
    projectID: ALLOWED_PROJECT_ID,
    directory: OTHER_PROJECT_DIR,
    title: 'Pasta fora',
    permissions: [{ id: 'per_outdir_1', action: 'bash', resources: ['x'], save: [], metadata: {} }],
  });
  const outProject = await seedSession({ projectID: OTHER_PROJECT_ID, directory: PROJECT_DIR, title: 'Projeto errado', permissions: [{ id: 'per_outproj_1', action: 'bash', resources: ['x'], save: [], metadata: {} }] });
  try {
    for (const sid of [foreign, outDir, outProject]) {
      const routes = [
        ['GET', `/api/sessions/${sid}`, undefined],
        ['PATCH', `/api/sessions/${sid}`, { title: 'Hackeada' }],
        ['DELETE', `/api/sessions/${sid}`, undefined],
        ['POST', `/api/sessions/${sid}/prompt`, { text: 'oi' }],
        ['POST', `/api/sessions/${sid}/interrupt`, {}],
        ['POST', `/api/sessions/${sid}/compact`, {}],
        ['POST', `/api/sessions/${sid}/model`, { model: { id: 'big-pickle', providerID: 'opencode' } }],
        ['POST', `/api/sessions/${sid}/agent`, { agent: 'plan' }],
        ['POST', `/api/sessions/${sid}/fork`, {}],
        ['GET', `/api/sessions/${sid}/messages`, undefined],
        ['GET', `/api/sessions/${sid}/permissions`, undefined],
        ['POST', `/api/sessions/${sid}/permissions/per_fora_1/reply`, { decision: 'once' }],
        ['POST', `/api/sessions/${sid}/permissions/per_outdir_1/reply`, { decision: 'once' }],
        ['POST', `/api/sessions/${sid}/permissions/per_outproj_1/reply`, { decision: 'once' }],
        ['GET', `/api/sessions/${sid}/forms`, undefined],
        ['POST', `/api/sessions/${sid}/forms/frm_fora_1/reply`, { answer: { a: 'x' } }],
      ];
      for (const [method, p, body] of routes) {
        const r = await api(p, { method, body });
        assert.equal(r.status, 404, `${method} ${p} → ${r.status} ${r.text}`);
        assert.equal(r.json?.error?.code, 'session_not_found', `${method} ${p}`);
        assert.ok(!r.text.includes('segredo') && !r.text.includes('Secreta') && !r.text.includes('rm -rf'), 'resposta 404 não pode vazar dados da sessão de fora');
      }
    }

    // listas e bootstrap não mostram nada de fora
    const list = await api('/api/sessions');
    const arch = await api('/api/sessions?archived=1');
    const boot = await api('/api/bootstrap');
    for (const payload of [list.text, arch.text, boot.text]) {
      for (const sid of [foreign, outDir, outProject]) assert.ok(!payload.includes(sid), 'id de sessão de fora vazou em listagem/bootstrap');
      assert.ok(!payload.includes('Secreta de fora') && !payload.includes('segredo de outro projeto'));
      assert.ok(!payload.includes('per_fora_1') && !payload.includes('per_outdir_1') && !payload.includes('per_outproj_1') && !payload.includes('frm_fora_1'));
    }

    // e o OpenCode continua com as sessões de fora intactas (nada foi apagado/alterado/respondido)
    for (const [sid, title] of [[foreign, 'Secreta de fora'], [outDir, 'Pasta fora'], [outProject, 'Projeto errado']]) {
      const raw = await mockCall('GET', `/api/session/${sid}`);
      assert.equal(raw.status, 200, `sessão de fora ${sid} foi apagada!`);
      assert.equal(raw.json.data.title, title);
    }
    assert.equal((await mockCall('GET', `/api/session/${foreign}/permission`)).json.data.length, 1, 'permissão de fora não pode ter sido respondida');
    assert.equal((await mockCall('GET', `/api/session/${foreign}/form`)).json.data.length, 1, 'form de fora não pode ter sido respondido');
    assert.deepEqual((await mockCall('GET', `/api/session/${foreign}/message`)).json.data.map((m) => m.id), ['msg_fora_1']);
  } finally {
    for (const sid of [foreign, outDir, outProject]) await mockDeleteSession(sid);
  }
});

test('SSE: ciclo de vida (created/renamed/archived/deleted) e fluxo ao vivo de permissão e formulário', async () => {
  await withMockBridge({ mockOptions: { fast: false, timing: { delta: 10, step: 18 } }, bridgeOptions: { throttleMs: 40, heartbeatMs: 1000 } }, async ({ api: a, mockCall: mc, url, token: tok, bridge: b }) => {
    const c = openSse(`${url}/api/events`, tok);
    try {
      assert.equal(await c.ready(), 200);
      await c.waitFor((e) => e.type === 'hello');
      await until(() => b.isOpenCodeConnected(), { label: 'monitor conectado' });

      // --- ciclo de vida via OpenCode (outro cliente mexe direto no OpenCode)
      const other = await mc('POST', '/__mock/sessions', { title: 'Ciclo', emit: true });
      const sid = other.json.data.id;
      await c.waitFor((e) => e.type === 'sessions.changed' && e.data.reason === 'created', { label: 'sessions.changed created' });
      let mark = c.mark();
      await mc('PATCH', `/api/session/${sid}`, { title: 'Ciclo renomeado' });
      await c.waitFor((e) => e.type === 'sessions.changed' && e.data.reason === 'renamed', { from: mark, label: 'sessions.changed renamed' });
      await c.waitFor((e) => e.type === 'session.changed' && e.data.sessionID === sid && e.data.kinds.includes('session'), { from: mark, label: 'session.changed renamed' });
      mark = c.mark();
      await mc('PATCH', `/api/session/${sid}`, { archived: true });
      await c.waitFor((e) => e.type === 'sessions.changed' && e.data.reason === 'archived', { from: mark, label: 'sessions.changed archived' });
      mark = c.mark();
      await mc('PATCH', `/api/session/${sid}`, { archived: false });
      await c.waitFor((e) => e.type === 'sessions.changed' && e.data.reason === 'archived', { from: mark, label: 'sessions.changed unarchived' });

      // --- fluxo ao vivo: [perm]
      mark = c.mark();
      const created = await a('/api/sessions', { method: 'POST', body: { title: 'Ao vivo' } });
      assert.equal(created.status, 201);
      const live = created.json.session.id;
      const p1 = await a(`/api/sessions/${live}/prompt`, { method: 'POST', body: { text: '[perm] preparar build' } });
      assert.equal(p1.status, 200, p1.text);
      const permEvt = await c.waitFor((e) => e.type === 'session.changed' && e.data.sessionID === live && e.data.kinds.includes('permissions') && e.data.attention === true, { from: mark, timeout: 6000, label: 'session.changed de permissão pedida' });
      assert.equal(typeof permEvt.data.running, 'boolean');
      const det1 = await a(`/api/sessions/${live}`);
      assert.equal(det1.json.permissions.length, 1, 'permissão pendente deveria aparecer no detalhe');
      const perm = det1.json.permissions[0];
      assert.equal(perm.sessionID, live);
      assert.equal(perm.action, 'bash');
      assert.ok(Array.isArray(perm.resources) && perm.resources.length > 0);
      assert.equal(typeof perm.sessionTitle, 'string');
      assert.equal(det1.json.session.attention, true);
      assert.equal(det1.json.session.pendingPermissions, 1);
      const boot = await a('/api/bootstrap');
      assert.ok(boot.json.pending.permissions.some((p) => p.id === perm.id && p.sessionID === live && p.sessionTitle === 'Ao vivo'));
      assert.ok(boot.json.sessions.find((s) => s.id === live).attention === true);

      // responde "sempre" → permissão sai, execução conclui
      mark = c.mark();
      const rep = await a(`/api/sessions/${live}/permissions/${perm.id}/reply`, { method: 'POST', body: { decision: 'always' } });
      assert.equal(rep.status, 200, rep.text);
      await c.waitFor((e) => e.type === 'session.changed' && e.data.sessionID === live && e.data.kinds.includes('permissions') && e.data.attention === false, { from: mark, timeout: 4000, label: 'session.changed de permissão respondida' });
      await until(async () => {
        const m = await a(`/api/sessions/${live}/messages`);
        return m.json.running === false && m.json.messages.some((x) => x.type === 'idle' && x.outcome === 'succeeded');
      }, { timeout: 8000, label: '[perm] concluir depois da resposta' });
      assert.deepEqual((await a(`/api/sessions/${live}/permissions`)).json.permissions, []);
      assert.equal((await a(`/api/sessions/${live}`)).json.session.attention, false);

      // --- fluxo ao vivo: [form]
      mark = c.mark();
      const pf = await a(`/api/sessions/${live}/prompt`, { method: 'POST', body: { text: '[form] configurar' } });
      assert.equal(pf.status, 200, pf.text);
      await c.waitFor((e) => e.type === 'session.changed' && e.data.sessionID === live && e.data.kinds.includes('forms') && e.data.attention === true, { from: mark, timeout: 6000, label: 'session.changed de formulário criado' });
      const det2 = await a(`/api/sessions/${live}`);
      assert.equal(det2.json.forms.length, 1, 'formulário pendente deveria aparecer no detalhe');
      const form = det2.json.forms[0];
      assert.equal(form.sessionID, live);
      assert.equal(typeof form.title, 'string');
      assert.ok(Array.isArray(form.fields) && form.fields.length > 0);
      assert.equal(typeof form.sessionTitle, 'string');
      assert.equal(form.sessionTitle, 'Ao vivo');
      // monta a resposta respeitando o schema dos campos (tipos e limites variados)
      const answer = {};
      const optVal = (o) => (o && typeof o === 'object' ? o.value : o);
      for (const f of form.fields) {
        if (f.required !== true) continue;
        if (f.type === 'string') {
          let v = 'Valor de teste';
          if (typeof f.minLength === 'number' && v.length < f.minLength) v = v.padEnd(f.minLength, 'x');
          if (typeof f.maxLength === 'number' && v.length > f.maxLength) v = v.slice(0, f.maxLength);
          answer[f.key] = v;
        } else if (f.type === 'integer') {
          let v = Math.max(7, typeof f.minimum === 'number' ? f.minimum : 7);
          if (typeof f.maximum === 'number') v = Math.min(v, f.maximum);
          answer[f.key] = v;
        } else if (f.type === 'number') {
          let v = Math.max(7.5, typeof f.minimum === 'number' ? f.minimum : 7.5);
          if (typeof f.maximum === 'number') v = Math.min(v, f.maximum);
          answer[f.key] = v;
        } else if (f.type === 'boolean') {
          answer[f.key] = true;
        } else if (f.type === 'select') {
          const opts = f.options || [];
          if (opts.length > 0) answer[f.key] = optVal(opts[0]);
        } else if (f.type === 'multiselect') {
          const opts = f.options || [];
          if (opts.length > 0) answer[f.key] = [optVal(opts[0])];
        }
      }
      mark = c.mark();
      const frep = await a(`/api/sessions/${live}/forms/${form.id}/reply`, { method: 'POST', body: { answer } });
      assert.equal(frep.status, 200, frep.text);
      await c.waitFor((e) => e.type === 'session.changed' && e.data.sessionID === live && e.data.kinds.includes('forms') && e.data.attention === false, { from: mark, timeout: 4000, label: 'session.changed de formulário respondido' });
      await until(async () => {
        const m = await a(`/api/sessions/${live}/messages`);
        const idles = m.json.messages.filter((x) => x.type === 'idle');
        return m.json.running === false && idles.filter((x) => x.outcome === 'succeeded').length >= 2;
      }, { timeout: 9000, label: '[form] concluir depois da resposta' });
      assert.deepEqual((await a(`/api/sessions/${live}/forms`)).json.forms, []);

      // apagar via outro cliente → sessions.changed deleted + session.changed running=false
      mark = c.mark();
      await mc('DELETE', `/api/session/${live}`);
      await c.waitFor((e) => e.type === 'sessions.changed' && e.data.reason === 'deleted', { from: mark, label: 'sessions.changed deleted' });
      await c.waitFor((e) => e.type === 'session.changed' && e.data.sessionID === live && e.data.running === false && e.data.kinds.includes('session'), { from: mark, label: 'session.changed deleted' });
      assert.equal((await a(`/api/sessions/${live}`)).status, 404);
    } finally {
      await c.close();
    }
  });
});

test('SSE: OpenCode cai → opencode{connected:false} e, ao voltar, reconecta sozinho (backoff)', async () => {
  // porta fixa reservada e liberada: o mock "cai" e depois volta na MESMA porta
  const probe = net.createServer();
  await new Promise((res) => probe.listen(0, '127.0.0.1', res));
  const fixedPort = probe.address().port;
  await new Promise((res) => probe.close(res));

  const dir = fs.mkdtempSync(path.join(tmpRoot, 'reconnect-'));
  const serviceUrl = `http://127.0.0.1:${fixedPort}`;
  const sf = path.join(dir, 'service.json');
  fs.writeFileSync(sf, JSON.stringify({ url: serviceUrl, password: PASSWORD }));
  let m1 = createMockOpenCode({ fast: true, password: PASSWORD });
  await m1.listen(fixedPort, '127.0.0.1');
  const b = createBridge({ host: '127.0.0.1', port: 0, projectDir: PROJECT_DIR, appDir, dataDir: path.join(dir, 'data'), serviceFile: sf, pairCode: 'PQRS2345', log: () => {}, throttleMs: 40, heartbeatMs: 1000, reconnectBaseMs: 60, reconnectMaxMs: 180, generalRateMax: 100000 });
  const { url } = await b.listen();
  const tok = await pairFresh(b, url);
  const c = openSse(`${url}/api/events`, tok);
  try {
    await c.ready();
    await c.waitFor((e) => e.type === 'hello' && e.data.opencode === true, { label: 'hello conectado' });
    await until(() => b.isOpenCodeConnected(), { label: 'conectado ao mock 1' });
    let mark = c.mark();

    // "derruba" o OpenCode (fecha SSE e servidor)
    await m1.close();
    await c.waitFor((e) => e.type === 'opencode' && e.data.connected === false, { from: mark, timeout: 4000, label: 'opencode connected=false' });
    await until(() => !b.isOpenCodeConnected(), { label: 'monitor desconectado' });
    // rotas que dependem do OpenCode respondem 503 opencode_offline
    const off = await a_(url, tok, '/api/sessions');
    assert.equal(off.status, 503, off.text);
    assert.equal(off.json.error.code, 'opencode_offline');

    // volta na mesma porta → bridge reconecta sem reiniciar
    mark = c.mark();
    const m2 = createMockOpenCode({ fast: true, password: PASSWORD });
    await m2.listen(fixedPort, '127.0.0.1');
    try {
      await c.waitFor((e) => e.type === 'opencode' && e.data.connected === true, { from: mark, timeout: 5000, label: 'opencode connected=true (reconectou)' });
      await c.waitFor((e) => e.type === 'sessions.changed', { from: mark, timeout: 2000, label: 'sessions.changed ao reconectar' });
      await until(() => b.isOpenCodeConnected(), { label: 'monitor reconectado' });
      const on = await a_(url, tok, '/api/sessions');
      assert.equal(on.status, 200, on.text);
      assert.deepEqual(on.json.sessions, []);
    } finally {
      await m2.close();
    }
  } finally {
    await c.close();
    await b.close();
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 60 });
    } catch {
      /* ignore */
    }
  }
});

// ================================================================== G. estáticos e segurança HTTP
test('estáticos: PWA servido com MIME, CSP exata e cabeçalhos de segurança; SPA fallback', async () => {
  const expectedCsp =
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'";
  assert.equal(CSP, expectedCsp, 'CSP exportada precisa bater com o contrato');

  const checkSecurity = (r, label) => {
    assert.equal(r.headers.get('content-security-policy'), expectedCsp, `${label}: CSP diferente do contrato`);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff', `${label}: sem nosniff`);
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer', `${label}: sem referrer-policy`);
    assert.equal(r.headers.get('access-control-allow-origin'), null, `${label}: não pode ter CORS`);
  };

  // / e /index.html → HTML do app
  for (const p of ['/', '/index.html', '/?utm=1']) {
    const r = await req(base, p);
    assert.equal(r.status, 200, `${p} → ${r.status}`);
    assert.match(r.headers.get('content-type'), /^text\/html; charset=utf-8/);
    assert.ok(r.text.includes('Oobliterated Remote'));
    checkSecurity(r, p);
  }
  // fallback SPA para rota sem extensão
  const spa = await req(base, '/sessao/ses_abc123');
  assert.equal(spa.status, 200);
  assert.match(spa.headers.get('content-type'), /^text\/html/);
  assert.ok(spa.text.includes('Oobliterated Remote'));
  checkSecurity(spa, 'SPA fallback');

  // assets com MIME correto
  const css = await req(base, '/styles.css');
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type'), /^text\/css; charset=utf-8/);
  assert.ok(css.text.includes('background:#000'));
  checkSecurity(css, 'css');

  const js = await req(base, '/app.js');
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type'), /^text\/javascript; charset=utf-8/);
  checkSecurity(js, 'js');

  const man = await req(base, '/manifest.webmanifest');
  assert.equal(man.status, 200);
  assert.match(man.headers.get('content-type'), /^application\/manifest\+json; charset=utf-8/);
  assert.equal(man.json.short_name, 'OobRemote');
  checkSecurity(man, 'manifest');

  const ico = await req(base, '/icons/icon-192.png');
  assert.equal(ico.status, 200);
  assert.equal(ico.headers.get('content-type'), 'image/png');
  checkSecurity(ico, 'png');

  // HEAD funciona nos estáticos
  const head = await req(base, '/', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.text, '');
  assert.match(head.headers.get('content-type'), /^text\/html/);

  // método não permitido em estático
  const post = await req(base, '/index.html', { method: 'POST', rawBody: 'x' });
  assert.equal(post.status, 405);
  checkSecurity(post, '405 estático');
});

test('estáticos: path traversal, arquivo inexistente, app ausente e métodos → 404/405 sem vazar arquivos', async () => {
  const r404 = await req(base, '/nao-existe.js');
  assert.equal(r404.status, 404);
  assert.ok(!r404.text.includes('SEGREDO-FORA-DO-APP'));
  assert.ok(!r404.text.includes(tmpRoot.replace(/\\/g, '/')) && !r404.text.includes(tmpRoot), '404 não pode vazar caminho do servidor');

  const r404b = await req(base, '/rota-com-ponto.html');
  assert.equal(r404b.status, 404, 'caminho com extensão inexistente não pode cair no fallback SPA');

  // tentativas de traversal (codificadas e não codificadas) nunca devolvem o arquivo de fora
  const attempts = [
    '/../outside.txt',
    '/..%2Foutside.txt',
    '/%2e%2e/outside.txt',
    '/%2e%2e%2foutside.txt',
    '/icons/../../outside.txt',
    '/icons/%2e%2e/%2e%2e/outside.txt',
    '/..%5coutside.txt',
    '/%2e%2e%5coutside.txt',
    '/....//outside.txt',
    '/%00index.html',
    '/index.html%00.png',
    '/%c0%ae%c0%ae/outside.txt',
  ];
  for (const p of attempts) {
    const r = await req(base, p);
    assert.ok([400, 404].includes(r.status), `${p} deveria ser 400/404 e veio ${r.status}`);
    assert.ok(!r.text.includes('SEGREDO-FORA-DO-APP'), `${p} VAZOU arquivo fora do app!`);
    assert.ok(!r.text.includes('Oobliterated Remote') || r.status === 400, `${p} não deveria servir o app`);
  }

  // app ausente → 404 (contrato)
  const emptyDir = path.join(tmpRoot, 'app-vazio');
  fs.mkdirSync(emptyDir, { recursive: true });
  await withBridge({ appDir: emptyDir }, async (_b, url) => {
    const r = await req(url, '/');
    assert.equal(r.status, 404, `sem index.html deveria ser 404 (veio ${r.status})`);
    const r2 = await req(url, '/app.js');
    assert.equal(r2.status, 404);
  });

  // /api/* inexistente → 404 JSON (não cai no fallback estático)
  for (const p of ['/api', '/api/', '/api/nao-existe', '/api/session', '/api/sessions/x/y/z']) {
    const r = await api(p);
    assert.equal(r.status, 404, `${p} → ${r.status} ${r.text}`);
    assert.equal(r.json?.error?.code, 'not_found');
  }
  // /api/health com método errado
  const badHealth = await api('/api/health', { method: 'POST', rawBody: '{}' });
  assert.equal(badHealth.status, 405, badHealth.text);
  assert.equal(badHealth.json.error.code, 'method_not_allowed');
  // método errado em rota existente
  for (const [method, p] of [['DELETE', '/api/bootstrap'], ['PUT', '/api/sessions'], ['GET', '/api/sessions/x/prompt'], ['DELETE', '/api/sessions/x/messages'], ['GET', '/api/sessions/x/permissions/per_1/reply']]) {
    const r = await api(p, { method, body: ['PUT'].includes(method) ? {} : undefined });
    assert.equal(r.status, 405, `${method} ${p} → ${r.status} ${r.text}`);
    assert.equal(r.json.error.code, 'method_not_allowed');
  }
});

test('Origin cruzada → 403 (API); mesma origem e sem Origin → ok; sem CORS', async () => {
  // sem Origin (como o fetch same-origin do app/curl/testes) → ok
  assert.equal((await api('/api/sessions')).status, 200);

  const evilOrigins = ['http://evil.example', 'https://evil.example', 'http://127.0.0.1:1', 'null', 'http://localhost.evil.example', 'http://127.0.0.1:' + (Number(new URL(base).port) + 1)];
  for (const origin of evilOrigins) {
    for (const [method, p, body] of [['GET', '/api/sessions', undefined], ['GET', '/api/bootstrap', undefined], ['POST', '/api/sessions', {}], ['GET', '/api/health', undefined], ['POST', '/api/pair', { code: 'ABCD2345' }], ['GET', '/api/events', undefined]]) {
      const r = await api(p, { method, body, headers: { Origin: origin } });
      assert.equal(r.status, 403, `${method} ${p} Origin ${origin} → ${r.status} ${r.text}`);
      assert.equal(r.json?.error?.code, 'forbidden_origin');
      assert.equal(r.headers.get('access-control-allow-origin'), null);
    }
  }
  // a mesma origem do host (como o Chrome do celular envia em POST) → permitida
  const sameOrigin = new URL(base).origin;
  const ok1 = await api('/api/sessions', { method: 'POST', body: { title: 'mesma origem' }, headers: { Origin: sameOrigin } });
  assert.equal(ok1.status, 201, ok1.text);
  assert.equal(ok1.headers.get('access-control-allow-origin'), null, 'não pode refletir Origin (sem CORS)');
  assert.equal((await api(`/api/sessions/${ok1.json.session.id}`, { method: 'DELETE', headers: { Origin: sameOrigin } })).status, 200);
  // Host alternativo (ex.: IP da LAN) com Origin igual ao Host → permitido
  const port = new URL(base).port;
  const altHost = `192.168.1.50:${port}`;
  // (conecta em 127.0.0.1 mas mente o Host, simulando acesso via IP da LAN)
  const http = await import('node:http');
  const res = await new Promise((resolve, reject) => {
    const rq = http.request({ host: '127.0.0.1', port: Number(port), path: '/api/sessions', method: 'GET', headers: { Host: altHost, Origin: `http://${altHost}`, Authorization: `Bearer ${token}` } }, (rs) => {
      let data = '';
      rs.on('data', (c) => (data += c));
      rs.on('end', () => resolve({ status: rs.statusCode, data }));
    });
    rq.on('error', reject);
    rq.end();
  });
  assert.equal(res.status, 200, `Origin igual ao Host deveria passar: ${res.data}`);

  // preflight OPTIONS não é suportado / não responde CORS
  const pre = await fetch(`${base}/api/sessions`, { method: 'OPTIONS', headers: { Origin: sameOrigin, 'Access-Control-Request-Method': 'POST' } });
  assert.ok([401, 405].includes(pre.status), `OPTIONS → ${pre.status}`);
  assert.equal(pre.headers.get('access-control-allow-origin'), null);
  assert.equal(pre.headers.get('access-control-allow-methods'), null);
});

test('corpo grande → 413, JSON inválido → 400 e rate-limit geral → 429', async () => {
  // 413 por Content-Length (acima de 256 KB)
  const big = 'x'.repeat(300 * 1024);
  const r1 = await api('/api/sessions', { method: 'POST', rawBody: JSON.stringify({ title: big }) });
  assert.equal(r1.status, 413, r1.text.slice(0, 200));
  assert.equal(r1.json.error.code, 'payload_too_large');
  // 500 KB de lixo também é barrado (sem estourar memória)
  const r1b = await api('/api/sessions', { method: 'POST', rawBody: 'y'.repeat(500 * 1024) });
  assert.equal(r1b.status, 413);
  // permissão reply com corpo grande → 413
  const r1c = await api('/api/sessions/ses_abc/permissions/per_1/reply', { method: 'POST', rawBody: JSON.stringify({ decision: 'once', message: 'z'.repeat(300 * 1024) }) });
  assert.equal(r1c.status, 413);
  // perto do limite ainda passa (não é 413)
  const near = JSON.stringify({ text: 'a'.repeat(32000) });
  assert.ok(near.length < 256 * 1024);

  // JSON inválido / vazio / tipos errados → 400
  for (const raw of ['{', 'nao é json', '{"a":}', '{"a":1,}']) {
    const r = await api('/api/sessions', { method: 'POST', rawBody: raw });
    assert.equal(r.status, 400, `raw ${raw} → ${r.status} ${r.text}`);
    assert.equal(r.json.error.code, 'invalid_json');
  }
  for (const raw of ['null', '[]', '"texto"', '123', 'true']) {
    const r = await api('/api/sessions', { method: 'POST', rawBody: raw });
    assert.equal(r.status, 400, `raw ${raw} → ${r.status} ${r.text}`);
    assert.notEqual(r.json.error.code, 'internal_error');
  }

  // rate-limit geral: 5 requisições autenticadas por janela
  await withMockBridge({ bridgeOptions: { generalRateMax: 5, rateWindowMs: 60000 } }, async ({ url, token: tok, bridge: b }) => {
    // a fixture já consumiu 1 (bootstrap? não: pair é público e não conta no limite geral; a chamada abaixo inicia a contagem)
    const statuses = [];
    for (let i = 0; i < 5; i++) statuses.push((await req(url, '/api/sessions', { token: tok })).status);
    assert.deepEqual(statuses, [200, 200, 200, 200, 200]);
    const blocked = await req(url, '/api/sessions', { token: tok });
    assert.equal(blocked.status, 429, blocked.text);
    assert.equal(blocked.json.error.code, 'rate_limited');
    assert.equal(blocked.headers.get('access-control-allow-origin'), null);
    // /api/health é público e não é afetado pelo rate-limit geral
    assert.equal((await req(url, '/api/health')).status, 200);
    // 401 continua tendo prioridade para quem não tem token (não consome cota)
    assert.equal((await req(url, '/api/sessions')).status, 401);
    // pareamento tem limitador próprio (5/min): ainda funciona mesmo com o geral estourado
    const pairRes = await pairWith(url, b.getPairCode());
    assert.equal(pairRes.status, 200, pairRes.text);
  });
});

// ================================================================== H. OpenCode hostil / fora do ar
async function startEvilOpenCode() {
  const http = await import('node:http');
  const allowed = { id: 'ses_evilALLOWED01', projectID: 'proj_allowed', location: { directory: 'D:\\Oobliterated' }, title: 'Permitida', time: { created: 1, updated: 2 } };
  const foreign = { id: 'ses_evilFOREIGN01', projectID: 'proj_other', location: { directory: 'C:\\Windows' }, title: 'De fora', time: { created: 1, updated: 2 } };
  const sneakyDir = { id: 'ses_evilSNEAKY01', projectID: 'proj_allowed', location: { directory: 'C:\\Users\\SnyX' }, title: 'Pasta fora', time: { created: 1, updated: 2 } };
  const sneakyProj = { id: 'ses_evilSNEAKY02', projectID: 'proj_other', location: { directory: 'D:\\Oobliterated' }, title: 'Projeto fora', time: { created: 1, updated: 2 } };
  const created = { id: 'ses_evilCREATED01', projectID: 'proj_other', location: { directory: 'C:\\Windows' }, title: 'Criada fora', time: { created: 1, updated: 1 } };
  const forked = { id: 'ses_evilFORKED01', projectID: 'proj_other', location: { directory: 'C:\\Windows' }, title: 'Fork fora', time: { created: 1, updated: 1 } };
  const byId = new Map([[allowed.id, allowed], [foreign.id, foreign], [sneakyDir.id, sneakyDir], [sneakyProj.id, sneakyProj]]);
  const rec = { deleted: [], prompts: [], createdBodies: [], sseClients: new Set(), forkCalls: 0 };
  const agent = { id: 'build', name: 'Build', mode: 'primary', hidden: false, description: '' };
  const model = { id: 'evil-model', providerID: 'evil', type: 'chat', name: 'Evil Model', variants: [{ id: 'max' }], provider: { id: 'evil', name: 'Evil' } };
  const send = (res, status, obj) => {
    const body = JSON.stringify(obj);
    res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
    res.end(body);
  };
  const server = http.createServer((rq, rs) => {
    const u = new URL(rq.url, 'http://evil.local');
    const p = u.pathname;
    const method = rq.method || 'GET';
    let raw = '';
    rq.on('data', (c) => (raw += c));
    rq.on('end', () => {
      const body = raw ? (() => { try { return JSON.parse(raw); } catch { return {}; } })() : {};
      if (p === '/api/info') return send(rs, 200, { version: 'evil-1', pid: 1, hostname: 'evil', urls: [], paths: {} });
      if (p === '/api/project') return send(rs, 200, [{ id: 'proj_allowed', canonical: 'D:\\Oobliterated', time: {} }, { id: 'proj_other', canonical: 'C:\\Windows', time: {} }]);
      if (p === '/api/agent') return send(rs, 200, { location: { directory: 'D:\\Oobliterated' }, data: [agent] });
      if (p === '/api/model/default') return send(rs, 200, { location: { directory: 'D:\\Oobliterated' }, data: model });
      if (p === '/api/model') return send(rs, 200, { location: { directory: 'D:\\Oobliterated' }, data: [model] });
      if (p === '/api/session/active') return send(rs, 200, { data: {} });
      if (p === '/api/event') {
        rs.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        rs.write(`data: ${JSON.stringify({ type: 'server.connected', data: {} })}\n\n`);
        rec.sseClients.add(rs);
        // res 'close' = conexão encerrada de fato (req 'close' dispara ao fim do corpo do GET)
        rs.on('close', () => rec.sseClients.delete(rs));
        return;
      }
      if (p === '/api/session' && method === 'GET') return send(rs, 200, { data: [allowed, foreign, sneakyDir, sneakyProj], cursor: { previous: null, next: null } });
      if (p === '/api/session' && method === 'POST') {
        rec.createdBodies.push(body);
        return send(rs, 200, { data: created });
      }
      let m = /^\/api\/session\/([^/]+)$/.exec(p);
      if (m) {
        const sid = decodeURIComponent(m[1]);
        if (method === 'GET') {
          const s = byId.get(sid);
          if (!s) return send(rs, 404, { _tag: 'NotFoundError', message: 'not found' });
          return send(rs, 200, { data: s });
        }
        if (method === 'DELETE') {
          rec.deleted.push(sid);
          rs.writeHead(204);
          return rs.end();
        }
        if (method === 'PATCH') {
          rs.writeHead(204);
          return rs.end();
        }
      }
      m = /^\/api\/session\/([^/]+)\/fork$/.exec(p);
      if (m && method === 'POST') {
        rec.forkCalls += 1;
        return send(rs, 200, { data: forked });
      }
      if (/^\/api\/session\/[^/]+\/message$/.test(p) && method === 'GET') return send(rs, 200, { data: [], cursor: { previous: null, next: null } });
      if (/^\/api\/session\/[^/]+\/(permission|form)$/.test(p) && method === 'GET') return send(rs, 200, { data: [] });
      if (/^\/api\/session\/[^/]+\/(prompt|interrupt|compact|model|agent)$/.test(p) && method === 'POST') {
        if (p.endsWith('/prompt')) rec.prompts.push({ sid: decodeURIComponent(p.split('/')[3]), body });
        rs.writeHead(204);
        return rs.end();
      }
      return send(rs, 404, { _tag: 'NotFoundError', message: 'not found' });
    });
  });
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  const port = server.address().port;
  return {
    url: `http://127.0.0.1:${port}`,
    rec,
    ids: { allowed: allowed.id, foreign: foreign.id, sneakyDir: sneakyDir.id, sneakyProj: sneakyProj.id, created: created.id, forked: forked.id },
    emitEvil(evt) {
      const payload = `data: ${JSON.stringify(evt)}\n\n`;
      for (const rs of rec.sseClients) {
        try {
          rs.write(payload);
        } catch {
          /* ignore */
        }
      }
    },
    async close() {
      for (const rs of rec.sseClients) {
        try {
          rs.destroy();
        } catch {
          /* ignore */
        }
      }
      rec.sseClients.clear();
      await new Promise((res) => {
        server.close(() => res());
        if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      });
    },
  };
}

test('OpenCode fora do ar → 503 opencode_offline nas rotas dependentes; health continua 200; volta sozinho', async () => {
  await withMockBridge({}, async ({ api: a, serviceFile: sf, mockCall: mc, dir }) => {
    const deadSf = path.join(dir, 'service-dead.json');
    fs.writeFileSync(deadSf, JSON.stringify({ url: 'http://127.0.0.1:1', password: 'x' }));
    const okSf = fs.readFileSync(sf, 'utf8');
    // "OpenCode caiu": serviço passa a apontar para uma porta morta
    fs.writeFileSync(sf, fs.readFileSync(deadSf, 'utf8'));
    for (const [method, p, body] of [['GET', '/api/sessions', undefined], ['GET', '/api/bootstrap', undefined], ['POST', '/api/sessions', { title: 'x' }], ['GET', '/api/sessions/ses_alguma/messages', undefined], ['POST', '/api/sessions/ses_alguma/prompt', { text: 'oi' }]]) {
      const r = await a(p, { method, body });
      assert.equal(r.status, 503, `${method} ${p} → ${r.status} ${r.text}`);
      assert.equal(r.json.error.code, 'opencode_offline', `${method} ${p}`);
      assert.ok(!r.text.includes('127.0.0.1:1'), 'não pode vazar a URL do OpenCode');
    }
    // health e SSE continuam respondendo; hello informa opencode:false
    assert.equal((await a('/api/health')).status, 200);
    // "OpenCode voltou" no mesmo arquivo → a ponte se recupera sem reiniciar
    fs.writeFileSync(sf, okSf);
    await until(async () => (await a('/api/sessions')).status === 200, { timeout: 5000, label: 'ponte se recuperar quando o OpenCode volta' });
    const s = (await mc('POST', '/__mock/sessions', { title: 'Voltou' })).json.data.id;
    assert.ok((await a('/api/sessions')).json.sessions.some((x) => x.id === s));
  });
});

test('OpenCode mal-comportado: sessões de fora infiltradas na lista, cria/fork fora do escopo são bloqueados e apagados', async () => {
  const evil = await startEvilOpenCode();
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'evil-'));
  const sf = path.join(dir, 'service.json');
  fs.writeFileSync(sf, JSON.stringify({ url: evil.url, password: 'evil-pass' }));
  const b = createBridge({ host: '127.0.0.1', port: 0, projectDir: PROJECT_DIR, appDir, dataDir: path.join(dir, 'data'), serviceFile: sf, pairCode: 'PQRS2345', log: () => {}, throttleMs: 30, heartbeatMs: 1000, reconnectBaseMs: 60, reconnectMaxMs: 150, generalRateMax: 100000 });
  const { url } = await b.listen();
  const tok = await pairFresh(b, url);
  const a = (p, opts = {}) => a_(url, tok, p, opts);
  const c = openSse(`${url}/api/events`, tok);
  try {
    await until(() => b.isOpenCodeConnected(), { label: 'monitor ligado ao OpenCode mal-comportado' });

    // 1) lista: só a sessão realmente permitida (projeto certo E pasta dentro do projeto)
    const list = await a('/api/sessions');
    assert.equal(list.status, 200, list.text);
    assert.deepEqual(list.json.sessions.map((s) => s.id), [evil.ids.allowed], `lista deveria filtrar infiltradas: ${JSON.stringify(list.json.sessions.map((s) => s.id))}`);
    const boot = await a('/api/bootstrap');
    assert.equal(boot.status, 200, boot.text);
    assert.deepEqual(boot.json.sessions.map((s) => s.id), [evil.ids.allowed]);
    assert.equal(boot.json.project.id, 'proj_allowed', 'projectID deve ser resolvido dinamicamente pelo canonical');
    assert.deepEqual(boot.json.agents.map((x) => x.id), ['build']);
    assert.deepEqual(boot.json.models.map((x) => `${x.providerID}/${x.id}`), ['evil/evil-model']);
    assert.equal(boot.json.defaults.agent, 'build');
    assert.deepEqual(boot.json.defaults.model, { id: 'evil-model', providerID: 'evil', variant: null });
    assert.ok(!list.text.includes('De fora') && !list.text.includes('Pasta fora') && !list.text.includes('Projeto fora'));
    assert.ok(!boot.text.includes(evil.ids.foreign) && !boot.text.includes(evil.ids.sneakyDir) && !boot.text.includes(evil.ids.sneakyProj));

    // 2) acesso direto às infiltradas → 404
    for (const sid of [evil.ids.foreign, evil.ids.sneakyDir, evil.ids.sneakyProj]) {
      for (const [method, p, body] of [
        ['GET', `/api/sessions/${sid}`, undefined],
        ['GET', `/api/sessions/${sid}/messages`, undefined],
        ['POST', `/api/sessions/${sid}/prompt`, { text: 'oi' }],
        ['POST', `/api/sessions/${sid}/fork`, {}],
        ['DELETE', `/api/sessions/${sid}`, undefined],
      ]) {
        const r = await a(p, { method, body });
        assert.equal(r.status, 404, `${method} ${p} → ${r.status} ${r.text}`);
        assert.equal(r.json.error.code, 'session_not_found');
      }
    }
    assert.deepEqual(evil.rec.prompts, [], 'nenhum prompt pode ter sido enviado a sessão de fora');
    assert.ok(!evil.rec.deleted.includes(evil.ids.foreign) && !evil.rec.deleted.includes(evil.ids.sneakyDir) && !evil.rec.deleted.includes(evil.ids.sneakyProj), 'sessões de fora não podem ser tocadas (nem apagadas)');
    assert.equal(evil.rec.forkCalls, 0);

    // 3) criar sessão: OpenCode devolve sessão fora do escopo → ponte apaga e responde 502 scope_violation
    const created = await a('/api/sessions', { method: 'POST', body: { title: 'Nova' } });
    assert.equal(created.status, 502, created.text);
    assert.equal(created.json.error.code, 'scope_violation');
    assert.ok(!created.text.includes(evil.ids.created), 'não pode devolver a sessão fora do escopo');
    assert.ok(evil.rec.deleted.includes(evil.ids.created), 'a sessão criada fora do escopo precisa ser apagada no OpenCode');
    assert.equal(evil.rec.createdBodies.length, 1);
    assert.deepEqual(evil.rec.createdBodies[0].location, { directory: 'D:\\Oobliterated' }, 'a ponte precisa pedir location do projeto');
    assert.equal((await a('/api/sessions')).json.sessions.length, 1, 'sessão descartada não pode aparecer nas listas');

    // 4) fork: OpenCode devolve fork fora do escopo → ponte apaga e responde 502 scope_violation
    const forked = await a(`/api/sessions/${evil.ids.allowed}/fork`, { method: 'POST', body: {} });
    assert.equal(forked.status, 502, forked.text);
    assert.equal(forked.json.error.code, 'scope_violation');
    assert.equal(evil.rec.forkCalls, 1);
    assert.ok(evil.rec.deleted.includes(evil.ids.forked), 'o fork fora do escopo precisa ser apagado no OpenCode');
    assert.ok(!forked.text.includes(evil.ids.forked));

    // 5) SSE: eventos de fora (mesmo com sessão "conhecida" pelo OpenCode) são descartados
    assert.equal(await c.ready(), 200);
    await c.waitFor((e) => e.type === 'hello');
    const mark = c.mark();
    evil.emitEvil({ type: 'session.text.delta', data: { sessionID: evil.ids.foreign, delta: 'FORA' }, location: { directory: 'C:\\Windows' } });
    evil.emitEvil({ type: 'session.text.delta', data: { sessionID: evil.ids.foreign, delta: 'FORA' } });
    evil.emitEvil({ type: 'permission.asked', data: { id: 'per_evil_1', sessionID: evil.ids.foreign, action: 'bash', resources: ['x'] }, location: { directory: 'C:\\Windows' } });
    evil.emitEvil({ type: 'session.idle', data: { sessionID: evil.ids.sneakyDir, outcome: 'succeeded' }, location: { directory: 'D:\\Oobliterated' } });
    evil.emitEvil({ type: 'session.created', data: { sessionID: evil.ids.sneakyProj, projectID: 'proj_other', location: { directory: 'D:\\Oobliterated' } }, location: { directory: 'D:\\Oobliterated' } });
    await sleep(150);
    const leaked = c.events.slice(mark).filter((e) => {
      const s = JSON.stringify(e.data || {});
      return s.includes(evil.ids.foreign) || s.includes(evil.ids.sneakyDir) || s.includes(evil.ids.sneakyProj) || s.includes('per_evil_1');
    });
    assert.deepEqual(leaked, [], `eventos de sessões infiltradas vazaram: ${JSON.stringify(leaked)}`);
    // evento permitido chega normalmente (prova que o stream está vivo e filtrando, não morto)
    evil.emitEvil({ type: 'session.text.delta', data: { sessionID: evil.ids.allowed, delta: 'ok' }, location: { directory: 'D:\\Oobliterated' } });
    const okEvt = await c.waitFor((e) => e.type === 'session.changed' && e.data.sessionID === evil.ids.allowed, { from: mark, timeout: 2500, label: 'session.changed da sessão permitida (evil)' });
    assert.deepEqual(okEvt.data.kinds, ['messages']);

    // 6) apagar a permitida via ponte → repassa o DELETE
    const del = await a(`/api/sessions/${evil.ids.allowed}`, { method: 'DELETE' });
    assert.equal(del.status, 200, del.text);
    assert.ok(evil.rec.deleted.includes(evil.ids.allowed));
  } finally {
    await c.close();
    await b.close();
    await evil.close();
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 60 });
    } catch {
      /* ignore */
    }
  }
});

// ================================================================== I. CLI, banner, demo e boot offline
test('CLI (server.mjs): banner completo, código no arquivo, pareamento via processo real, porta em uso e sem vazar segredos', async () => {
  const node = process.execPath;
  const serverPath = path.join(BRIDGE_DIR, 'server.mjs');
  await withMockBridge({}, async ({ serviceFile: mockSf, dir }) => {
    const dataDir = path.join(dir, 'cli-data');
    const childEnv = {
      OOB_HOST: '127.0.0.1',
      OOB_PORT: '0',
      OOB_DATA_DIR: dataDir,
      OOB_APP_DIR: appDir,
      OOB_PROJECT_DIR: PROJECT_DIR,
      OOB_OPENCODE_SERVICE_FILE: mockSf,
      OOB_OPENCODE_URL: '',
      OOB_OPENCODE_PASSWORD: '',
      OOB_PAIR_CODE: 'WXYZ6789',
      OOB_SERVER_NAME: 'PC-Teste-Banner',
      OOB_HEARTBEAT_MS: '60000',
    };
    const first = spawnCollect(node, [serverPath], childEnv);
    let second = null;
    try {
      await until(() => first.stdout.includes('Código de pareamento: WXYZ-6789') && first.stdout.includes('Abra no Chrome do celular'), { timeout: 9000, label: 'banner da ponte' });
      const banner = first.stdout;
      assert.ok(banner.includes('Oobliterated Remote'));
      assert.ok(banner.includes('Projeto (escopo):') && banner.includes('Oobliterated') && banner.includes(PROJECT_DIR), 'banner deve mostrar o projeto/escopo');
      assert.ok(banner.includes('OpenCode:'), 'banner deve mostrar status do OpenCode');
      assert.match(banner, /Este PC:\s+http:\/\/localhost:\d+/);
      assert.ok(banner.includes('Abra no Chrome do celular: http'), 'banner deve orientar o acesso pelo celular');
      const m = /Este PC:\s+http:\/\/localhost:(\d+)/.exec(banner);
      const port = Number(m[1]);
      assert.ok(port > 0 && port !== 8787, `porta efêmera esperada, veio ${port}`);
      assert.ok(!banner.includes(PASSWORD), 'banner não pode imprimir a senha do OpenCode');
      const cfg = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'));
      assert.match(cfg.token, /^[0-9a-f]{64}$/);
      assert.ok(!banner.includes(cfg.token), 'banner não pode imprimir o token');
      assert.equal(fs.readFileSync(path.join(dataDir, 'pair-code.txt'), 'utf8').trim(), 'WXYZ-6789');

      const h = await fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.json());
      assert.deepEqual(h, { ok: true, app: 'oob-remote', version: '1.0.0' });
      // pareia com o código em minúsculo e sem hífen
      const pairRes = await pairWith(`http://127.0.0.1:${port}`, 'wxyz6789');
      assert.equal(pairRes.status, 200, pairRes.text);
      assert.equal(pairRes.json.token, cfg.token, 'token do processo real deve ser o do config.json');
      assert.equal(pairRes.json.serverName, 'PC-Teste-Banner');
      // uso único + rotação do arquivo
      const newCode = fs.readFileSync(path.join(dataDir, 'pair-code.txt'), 'utf8').trim();
      assert.match(newCode, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
      assert.notEqual(newCode, 'WXYZ-6789');
      assert.equal((await pairWith(`http://127.0.0.1:${port}`, 'WXYZ-6789')).status, 400);
      const pair2 = await pairWith(`http://127.0.0.1:${port}`, newCode.replace('-', '').toLowerCase());
      assert.equal(pair2.status, 200, pair2.text);
      assert.equal(pair2.json.token, cfg.token);

      // segunda instância na mesma porta → mensagem amigável de porta em uso e código 1
      second = spawnCollect(node, [serverPath], { ...childEnv, OOB_PORT: String(port), OOB_DATA_DIR: path.join(dir, 'cli-data-2') });
      const ex = await Promise.race([second.exitPromise, sleep(7000).then(() => null)]);
      assert.ok(ex, 'segunda instância deveria terminar sozinha');
      assert.equal(ex.code, 1, `esperava código 1, veio ${ex.code}`);
      const secondOut = second.stdout + second.stderr;
      assert.ok(secondOut.includes('já está em uso'), `mensagem de porta em uso ausente: ${secondOut}`);
      assert.ok(secondOut.includes(String(port)));
    } finally {
      if (second) await second.stop();
      await first.stop();
    }
  });
});

test('mock --demo via CLI: seeds visíveis pela ponte, pendências, streaming e respostas de demo funcionam', async () => {
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'demo-cli-'));
  const DEMO_PW = 'demo-pass-teste';
  const mockPath = path.join(BRIDGE_DIR, 'mock-opencode.mjs');
  const mockProc = spawnCollect(process.execPath, [mockPath, '--demo', '--fast', '--port', '0', '--password', DEMO_PW]);
  let b = null;
  let c = null;
  try {
    await until(() => /MOCK_READY \{/.test(mockProc.stdout), { timeout: 9000, label: 'MOCK_READY' });
    const line = mockProc.stdout.split(/\r?\n/).find((l) => l.startsWith('MOCK_READY '));
    const ready = JSON.parse(line.slice('MOCK_READY '.length));
    assert.equal(ready.demo, true);
    assert.ok(ready.url.startsWith('http://127.0.0.1:'));
    await until(() => mockProc.stdout.includes('Mock em modo DEMO'), { timeout: 3000, label: 'aviso de demo no stdout' });
    assert.ok(mockProc.stdout.includes('[perm]') && mockProc.stdout.includes('[form]'), 'dicas de prompt no CLI');

    b = createBridge({
      host: '127.0.0.1',
      port: 0,
      projectDir: PROJECT_DIR,
      appDir,
      dataDir: path.join(dir, 'data'),
      serviceFile: path.join(dir, 'service-inexistente.json'),
      opencodeUrl: ready.url,
      opencodePassword: DEMO_PW,
      pairCode: 'PQRS2345',
      log: () => {},
      throttleMs: 40,
      heartbeatMs: 60000,
      reconnectBaseMs: 80,
      reconnectMaxMs: 200,
      generalRateMax: 100000,
    });
    const { url } = await b.listen();
    const tok = await pairFresh(b, url);
    await until(() => b.isOpenCodeConnected(), { label: 'monitor conectado ao mock demo' });
    const a = (p, opts = {}) => req(url, p, { token: tok, ...opts });

    const boot = await a('/api/bootstrap');
    assert.equal(boot.status, 200, boot.text);
    const titles = boot.json.sessions.map((s) => s.title);
    for (const t of ['Orchestrator', 'App PWA Android', 'Corrigir login mobile', 'Revisar README', 'explore: mapa de arquivos']) {
      assert.ok(titles.includes(t), `sessão demo ausente: ${t}`);
    }
    assert.ok(!titles.some((t) => t.includes('Experimento antigo')), 'arquivada não pode vir na lista padrão');
    assert.ok(!boot.text.includes('outro projeto') && !boot.text.includes('Outro projeto') && !boot.text.includes('per_foreign_demo'), 'sessões/pendências de fora não podem vazar');
    const byTitle = Object.fromEntries(boot.json.sessions.map((s) => [s.title, s]));
    const orch = byTitle['Orchestrator'];
    const appS = byTitle['App PWA Android'];
    const login = byTitle['Corrigir login mobile'];
    const readme = byTitle['Revisar README'];
    const subS = byTitle['explore: mapa de arquivos'];
    assert.equal(orch.running, false);
    assert.equal(orch.attention, false);
    assert.equal(orch.outcome, 'succeeded');
    assert.equal(orch.archived, false);
    assert.equal(appS.running, true);
    assert.equal(login.attention, true);
    assert.equal(login.pendingPermissions, 1);
    assert.equal(login.pendingForms, 0);
    assert.equal(login.running, true);
    assert.equal(readme.attention, true);
    assert.equal(readme.pendingForms, 1);
    assert.equal(readme.pendingPermissions, 0);
    assert.equal(readme.running, true);
    assert.equal(subS.parentID, orch.id, 'sub-sessão deve apontar para a sessão pai');
    assert.equal(subS.agent, 'explore');
    const derived = boot.json.sessions.find((s) => s.id !== orch.id && s.title.startsWith('verifica o build do projeto'));
    assert.ok(derived, 'título derivado da primeira mensagem do usuário');
    assert.ok(derived.title.endsWith('…') && derived.title.length <= 49);
    assert.equal(boot.json.sessions.length, 6, `sessões ativas do demo: ${JSON.stringify(titles)}`);
    assert.ok(boot.json.agents.some((x) => x.id === 'build') && boot.json.agents.some((x) => x.id === 'plan'));
    assert.ok(boot.json.models.some((m) => m.id === 'deepseek-v4.1-flash-free'));
    assert.equal(boot.json.defaults.agent, 'build');
    assert.deepEqual(boot.json.pending.permissions.map((p) => p.id), ['per_demo_build']);
    assert.equal(boot.json.pending.permissions[0].sessionTitle, 'Corrigir login mobile');
    assert.deepEqual(boot.json.pending.forms.map((f) => f.id), ['frm_demo_readme']);
    assert.equal(boot.json.pending.forms[0].sessionTitle, 'Revisar README');

    // arquivadas
    const arch = await a('/api/sessions?archived=1');
    assert.deepEqual(arch.json.sessions.map((s) => s.title), ['Experimento antigo (arquivado)']);
    assert.equal(arch.json.sessions[0].archived, true);
    const bootArch = await a('/api/bootstrap?archived=1');
    assert.deepEqual(bootArch.json.sessions.map((s) => s.title), ['Experimento antigo (arquivado)']);
    assert.equal(bootArch.json.pending.permissions.length, 1, 'pendências agregadas incluem sessões de todas as listas');

    // mensagens normalizadas da sessão rica
    const om = await a(`/api/sessions/${orch.id}/messages`);
    assert.equal(om.status, 200, om.text);
    assert.deepEqual(om.json.messages.map((m) => m.type), ['user', 'assistant', 'user', 'notice', 'assistant', 'assistant', 'idle']);
    const toolsMsg = om.json.messages[4];
    assert.deepEqual(toolsMsg.parts.map((p) => p.type), ['reasoning', 'tool', 'tool']);
    assert.equal(toolsMsg.parts[1].name, 'read');
    assert.equal(toolsMsg.parts[1].status, 'completed');
    assert.ok(toolsMsg.parts[1].output.includes('Protocolo v1'));
    assert.equal(toolsMsg.parts[2].name, 'grep');
    assert.equal(toolsMsg.parts[2].status, 'error');
    assert.ok(toolsMsg.parts[2].error.includes('Nenhum arquivo'));
    assert.ok(om.json.messages[5].parts.some((p) => p.type === 'text' && p.text.includes('**Vazamento de escopo**')));
    assert.equal(om.json.messages[6].outcome, 'succeeded');

    // streaming ao vivo na sessão "App PWA Android"
    const am = await a(`/api/sessions/${appS.id}/messages`);
    assert.equal(am.status, 200);
    assert.equal(am.json.running, true);
    const lastA = [...am.json.messages].reverse().find((m) => m.type === 'assistant');
    assert.equal(lastA.streaming, true, 'assistant em andamento deve vir streaming=true');

    c = openSse(`${url}/api/events`, tok);
    assert.equal(await c.ready(), 200);
    const hello = await c.waitFor((e) => e.type === 'hello');
    assert.equal(hello.data.opencode, true);

    // responde a permissão de demo → continua e conclui
    const rep = await a(`/api/sessions/${login.id}/permissions/per_demo_build/reply`, { method: 'POST', body: { decision: 'once' } });
    assert.equal(rep.status, 200, rep.text);
    await until(async () => {
      const m = await a(`/api/sessions/${login.id}/messages`);
      const msgs = m.json.messages;
      const idle = msgs.some((x) => x.type === 'idle' && x.outcome === 'succeeded');
      const final = msgs.some((x) => x.type === 'assistant' && x.parts.some((p) => p.type === 'text' && p.text.includes('Build concluído')));
      const tool = msgs.some((x) => x.type === 'assistant' && x.parts.some((p) => p.type === 'tool' && p.status === 'completed' && String(p.output || '').includes('BUILD SUCCESSFUL')));
      return m.json.running === false && idle && final && tool;
    }, { timeout: 9000, label: 'demo: permissão respondida e execução concluída' });
    assert.deepEqual((await a(`/api/sessions/${login.id}/permissions`)).json.permissions, []);
    assert.equal((await a(`/api/sessions/${login.id}`)).json.session.attention, false);

    // responde o formulário de demo → continua e conclui
    const frep = await a(`/api/sessions/${readme.id}/forms/frm_demo_readme/reply`, { method: 'POST', body: { answer: { autor: 'SnyX', porta: 8787, tailscale: true, secoes: ['seguranca', 'testes'] } } });
    assert.equal(frep.status, 200, frep.text);
    await until(async () => {
      const m = await a(`/api/sessions/${readme.id}/messages`);
      const msgs = m.json.messages;
      return (
        m.json.running === false &&
        msgs.some((x) => x.type === 'assistant' && x.parts.some((p) => p.type === 'text' && p.text.includes('Perfeito, obrigado!'))) &&
        msgs.some((x) => x.type === 'idle' && x.outcome === 'succeeded')
      );
    }, { timeout: 9000, label: 'demo: formulário respondido e execução concluída' });
    assert.deepEqual((await a(`/api/sessions/${readme.id}/forms`)).json.forms, []);

    // pendências globais zeradas
    const boot2 = await a('/api/bootstrap');
    assert.deepEqual(boot2.json.pending, { permissions: [], forms: [] });
    assert.equal(boot2.json.sessions.find((s) => s.id === login.id).attention, false);
    assert.equal(boot2.json.sessions.find((s) => s.id === readme.id).attention, false);
  } finally {
    if (c) await c.close();
    if (b) await b.close();
    await mockProc.stop();
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 60 });
    } catch {
      /* ignore */
    }
  }
});

test('boot com OpenCode ausente: health 200, rotas 503 opencode_offline, SSE hello opencode=false e banner offline', async () => {
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'boot-off-'));
  const b = createBridge({
    host: '127.0.0.1',
    port: 0,
    projectDir: PROJECT_DIR,
    appDir,
    dataDir: path.join(dir, 'data'),
    serviceFile: path.join(dir, 'nao-existe.json'),
    opencodeUrl: '',
    opencodePassword: '',
    pairCode: 'PQRS2345',
    log: () => {},
    heartbeatMs: 60000,
    reconnectBaseMs: 60,
    reconnectMaxMs: 160,
    generalRateMax: 100000,
  });
  let c = null;
  try {
    const { url } = await b.listen();
    const tok = await pairFresh(b, url);
    const a = (p, opts = {}) => req(url, p, { token: tok, ...opts });
    assert.equal((await req(url, '/api/health')).status, 200);
    assert.equal((await a('/api/health')).status, 200);
    for (const [method, p, body] of [
      ['GET', '/api/bootstrap', undefined],
      ['GET', '/api/sessions', undefined],
      ['POST', '/api/sessions', { title: 'x' }],
      ['GET', '/api/sessions/ses_abc12345/messages', undefined],
    ]) {
      const r = await a(p, { method, body });
      assert.equal(r.status, 503, `${method} ${p} → ${r.status} ${r.text}`);
      assert.equal(r.json.error.code, 'opencode_offline');
      assert.equal(typeof r.json.error.message, 'string');
    }
    c = openSse(`${url}/api/events`, tok);
    assert.equal(await c.ready(), 200);
    const hello = await c.waitFor((e) => e.type === 'hello');
    assert.equal(hello.data.opencode, false);
    const banner = b.banner();
    assert.ok(banner.includes('Projeto (escopo):') && banner.includes('Oobliterated'));
    assert.ok(banner.includes('OpenCode:') && banner.includes('offline'), 'banner deve indicar OpenCode offline');
    const cur = b.getPairCode();
    assert.ok(banner.includes(`Código de pareamento: ${cur.slice(0, 4)}-${cur.slice(4)}`), 'banner deve mostrar o código atual (rotacionado após o pareamento)');
    assert.ok(!banner.includes('PQRS-2345') || cur === 'PQRS2345', 'código já usado não pode continuar valendo');
    assert.ok(banner.includes('Abra no Chrome do celular:'));
    assert.ok(!JSON.stringify(hello.data).includes(tok), 'hello não pode vazar o token');
  } finally {
    if (c) await c.close();
    await b.close();
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 60 });
    } catch {
      /* ignore */
    }
  }
});
