#!/usr/bin/env node
// Smoke ao vivo da ponte contra o OpenCode REAL (script standalone).
// Uso: node mobile-remote/bridge/test/live-smoke.mjs [--verbose]
//
// - Sobe a ponte em porta efêmera + data dir temporário, apontando para o serviço real do OpenCode
//   (descoberto sozinho em %USERPROFILE%\.local\state\opencode\service-stable.json, ou OOB_OPENCODE_SERVICE_FILE /
//   OOB_OPENCODE_URL+OOB_OPENCODE_PASSWORD).
// - NUNCA manda prompt para sessões existentes: cria uma sessão scratch no projeto, conversa só nela,
//   testa rename, archive/unarchive, interrupt, fork, model/agent, e apaga TUDO o que criou no final.
// - Se o OpenCode estiver offline, imprime SKIP e sai com código 0.
// - Timeout total ~150s.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createBridge } from '../server.mjs';
import {
  createServiceDiscovery,
  createOpenCodeClient,
  defaultServiceFile,
  isOfflineError,
} from '../lib/opencode.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BRIDGE_DIR = path.resolve(HERE, '..');
const MOBILE_REMOTE_DIR = path.resolve(BRIDGE_DIR, '..');
const PROJECT_DIR = path.resolve(BRIDGE_DIR, '..', '..'); // D:\Oobliterated
const APP_DIR = path.join(MOBILE_REMOTE_DIR, 'app');
const VERBOSE = process.argv.includes('--verbose') || process.argv.includes('-v');
const TOTAL_TIMEOUT_MS = 150000;
const PROMPT_TEXT = 'Responda apenas: ok';
const PREFIX = `[smoke ${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}]`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const startedAt = Date.now();
const elapsed = () => `${((Date.now() - startedAt) / 1000).toFixed(1)}s`;

function log(msg) {
  console.log(`[live-smoke +${elapsed()}] ${msg}`);
}
function debug(msg) {
  if (VERBOSE) console.log(`[live-smoke +${elapsed()}]   ${msg}`);
}

let deadline = Date.now() + TOTAL_TIMEOUT_MS;
function remaining() {
  return Math.max(0, deadline - Date.now());
}

async function waitUntil(fn, { timeout = 10000, interval = 150, label = 'condição' } = {}) {
  const limit = Math.min(timeout, remaining());
  const start = Date.now();
  let lastErr = null;
  for (;;) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (err) {
      lastErr = err;
    }
    if (Date.now() - start >= limit) {
      throw new Error(`timeout esperando ${label}${lastErr ? ` (último erro: ${lastErr?.message || lastErr})` : ''}`);
    }
    await sleep(interval);
  }
}

function assert(cond, message) {
  if (!cond) throw new Error(`assertiva falhou: ${message}`);
}

function createClient() {
  let baseUrl;
  let token;
  let sse = null;

  async function api(method, p, { body, headers = {} } = {}) {
    const h = { ...headers };
    if (token) h.Authorization = `Bearer ${token}`;
    if (body !== undefined) h['Content-Type'] = 'application/json';
    const res = await fetch(baseUrl + p, {
      method,
      headers: h,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(Math.max(5000, Math.min(30000, remaining() || 5000))),
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* não-JSON */
    }
    return { status: res.status, headers: res.headers, text, json };
  }

  function openSse(tk) {
    const controller = new AbortController();
    const events = [];
    let state = 'connecting';
    const done = (async () => {
      try {
        const res = await fetch(`${baseUrl}/api/events`, {
          headers: { Authorization: `Bearer ${tk}` },
          signal: controller.signal,
        });
        if (res.status !== 200) {
          state = 'error';
          return;
        }
        state = 'open';
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = '';
        for (;;) {
          const { value, done: end } = await reader.read();
          if (end) break;
          buf += dec.decode(value, { stream: true });
          let idx;
          while ((idx = buf.indexOf('\n\n')) >= 0) {
            const chunk = buf.slice(0, idx);
            buf = buf.slice(idx + 2);
            for (const line of chunk.split('\n')) {
              if (line.startsWith('data: ')) {
                try {
                  events.push(JSON.parse(line.slice(6)));
                } catch {
                  /* ignore */
                }
              }
            }
          }
        }
      } catch {
        /* abortado */
      } finally {
        if (state !== 'error') state = 'closed';
      }
    })();
    return {
      events,
      get state() {
        return state;
      },
      mark: () => events.length,
      async waitFor(pred, { timeout = 10000, label = 'evento SSE' } = {}) {
        return waitUntil(() => events.find(pred), { timeout, interval: 60, label });
      },
      async close() {
        controller.abort();
        await Promise.race([done, sleep(500)]);
      },
    };
  }

  return {
    setBase(u) {
      baseUrl = u;
    },
    setToken(t) {
      token = t;
    },
    api,
    openSse,
    async closeSse() {
      if (sse) {
        await sse.close();
        sse = null;
      }
    },
    get sse() {
      return sse;
    },
    set sse(v) {
      sse = v;
    },
  };
}

function patchSessionPath(sid) {
  return `/api/sessions/${encodeURIComponent(sid)}`;
}

async function main() {
  log(`projeto=${PROJECT_DIR}`);
  log(`app=${APP_DIR}`);
  const serviceFile = defaultServiceFile();

  // ---------- 0. Pré-voo: o OpenCode real está de pé?
  const discovery = createServiceDiscovery();
  const svc = discovery.get(true);
  if (!svc) {
    console.log(`SKIP: serviço do OpenCode não encontrado (${serviceFile} ausente e sem OOB_OPENCODE_URL). Nada foi feito.`);
    process.exitCode = 0;
    return;
  }
  log(`serviço do OpenCode: ${svc.url.replace(/\/\/([^:@/]+):[^@/]*@/, '//$1:***@')} (fonte: ${svc.source})`);
  const direct = createOpenCodeClient({ service: discovery, defaultTimeoutMs: 8000 });
  let info;
  try {
    const r = await direct.request('GET', '/api/info', { timeoutMs: 6000 });
    info = r.data && typeof r.data === 'object' ? r.data : {};
  } catch (err) {
    if (isOfflineError(err)) {
      console.log(`SKIP: OpenCode offline em ${svc.url} (${err.message || err.kind}). Nada foi feito.`);
      process.exitCode = 0;
      return;
    }
    throw new Error(`OpenCode respondeu com erro no pré-voo: ${err.message || err}`);
  }
  log(`OpenCode online: versão ${info.version ?? '?'}`);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oob-live-smoke-'));
  const dataDir = path.join(tmpDir, 'data');
  const pairCode = 'SMOK2345';
  const tracked = new Set(); // TODAS as sessões que criamos (scratch + forks) — apagadas no finally
  let bridge = null;
  let sse = null;
  const client = createClient();
  const api = client.api;
  let scratchId = null;

  const rawDelete = async (sid) => {
    try {
      await direct.request('DELETE', `/api/session/${encodeURIComponent(sid)}`, { timeoutMs: 8000 });
    } catch (err) {
      debug(`delete direto de ${sid} falhou (${err?.message || err})`);
    }
  };

  const cleanup = async () => {
    const problems = [];
    // 1) apaga sessões rastreadas via ponte (e, se sobrar, direto no OpenCode)
    for (const sid of [...tracked]) {
      let gone = false;
      if (bridge) {
        try {
          const r = await api('DELETE', patchSessionPath(sid));
          if (r.status === 200 || r.status === 404) gone = true;
        } catch {
          /* tenta direto */
        }
      }
      if (!gone) {
        await rawDelete(sid);
      }
    }
    // 2) confirma que sumiram
    for (const sid of [...tracked]) {
      let stillThere = false;
      try {
        const r = await direct.request('GET', `/api/session/${encodeURIComponent(sid)}`, { timeoutMs: 6000 });
        stillThere = r.status === 200;
      } catch (err) {
        // 404 do OpenCode vira OpenCodeError http 404; offline é problema
        if (!(err && err.status === 404)) problems.push(`${sid}: não consegui confirmar a remoção (${err?.message || err})`);
      }
      if (stillThere) {
        // última tentativa
        await rawDelete(sid);
        try {
          await direct.request('GET', `/api/session/${encodeURIComponent(sid)}`, { timeoutMs: 6000 });
          problems.push(`${sid} ainda existe no OpenCode depois do cleanup`);
        } catch (err) {
          if (err && err.status !== 404) problems.push(`${sid}: ${err?.message || err}`);
        }
      }
    }
    // 3) fecha SSE, ponte e remove temp
    try {
      await client.closeSse();
    } catch {
      /* ignore */
    }
    if (bridge) {
      try {
        await bridge.close();
      } catch {
        /* ignore */
      }
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 120 });
    } catch {
      /* ignore */
    }
    return { deleted: tracked.size, problems };
  };

  // Watchdog: garante saída em ~150s mesmo se algo travar.
  const watchdog = setTimeout(async () => {
    console.error(`[live-smoke] TIMEOUT total de ${TOTAL_TIMEOUT_MS / 1000}s atingido — encerrando e limpando...`);
    try {
      const res = await Promise.race([cleanup(), sleep(8000).then(() => ({ problems: ['cleanup lento'] }))]);
      console.error(`[live-smoke] cleanup de emergência: ${res.deleted} sessão(ões), problemas=${JSON.stringify(res.problems)}`);
    } catch {
      /* ignore */
    }
    process.exit(1);
  }, TOTAL_TIMEOUT_MS);

  let failure = null;
  try {
    // ---------- 1. Sobe a ponte
    bridge = createBridge({
      host: '127.0.0.1',
      port: 0,
      projectDir: PROJECT_DIR,
      appDir: APP_DIR,
      dataDir,
      serviceFile,
      pairCode,
      log: VERBOSE ? (...a) => console.log('   [bridge]', ...a) : () => {},
      heartbeatMs: 15000,
      throttleMs: 120,
      reconnectBaseMs: 500,
      reconnectMaxMs: 3000,
      generalRateMax: 100000,
      pairRateMax: 100,
    });
    const { url, port } = await bridge.listen();
    client.setBase(url);
    log(`ponte no ar em ${url} (porta efêmera ${port}, dados em ${dataDir})`);
    assert(port !== 8787, `a ponte deveria usar porta efêmera, não 8787 (veio ${port})`);

    // ---------- 2. Health, pareamento, hello SSE
    const health = await api('GET', '/api/health');
    assert(health.status === 200 && health.json?.ok === true && health.json?.app === 'oob-remote', `health inesperado: ${health.status} ${health.text}`);
    const unauth = await api('GET', '/api/sessions');
    assert(unauth.status === 401, `sem token deveria ser 401 (veio ${unauth.status})`);

    const pair = await api('POST', '/api/pair', { body: { code: pairCode } });
    assert(pair.status === 200 && typeof pair.json?.token === 'string' && pair.json.token.length >= 32, `pareamento falhou: ${pair.status} ${pair.text}`);
    client.setToken(pair.json.token);
    assert(pair.json.projectLabel && typeof pair.json.projectLabel === 'string', 'pareamento sem projectLabel');
    debug(`pareado com o servidor "${pair.json.serverName}" (projeto "${pair.json.projectLabel}")`);

    await waitUntil(() => bridge.isOpenCodeConnected(), { timeout: 8000, label: 'monitor SSE conectar ao OpenCode real' });
    sse = client.openSse(pair.json.token);
    client.sse = sse;
    const hello = await sse.waitFor((e) => e.type === 'hello', { timeout: 6000, label: 'hello do SSE' });
    assert(hello.data?.opencode === true, `hello deveria dizer opencode=true: ${JSON.stringify(hello.data)}`);
    log('health, pareamento e SSE (hello) ok');

    // ---------- 3. Bootstrap: escopo trancado + catálogo real
    const bootRes = await api('GET', '/api/bootstrap');
    assert(bootRes.status === 200, `bootstrap → ${bootRes.status} ${bootRes.text.slice(0, 300)}`);
    const boot = bootRes.json;
    assert(boot.project && boot.project.id, 'bootstrap sem project.id');
    // projectID resolvido dinamicamente pelo canonical do projeto
    const projList = (await direct.request('GET', '/api/project', { timeoutMs: 8000 })).data;
    const norm = (s) => String(s ?? '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    const liveProject = (Array.isArray(projList) ? projList : []).find((p) => norm(p.canonical) === norm(PROJECT_DIR));
    assert(liveProject, 'projeto não encontrado em /api/project do OpenCode real');
    assert(boot.project.id === liveProject.id, `projectID errado: ${boot.project.id} ≠ ${liveProject.id}`);
    assert(Array.isArray(boot.agents) && boot.agents.length > 0, 'bootstrap sem agentes');
    assert(boot.defaults && boot.defaults.agent && boot.defaults.model && boot.defaults.model.id, 'bootstrap sem defaults');
    assert(Array.isArray(boot.sessions), 'bootstrap sem lista de sessões');
    assert(boot.pending && Array.isArray(boot.pending.permissions) && Array.isArray(boot.pending.forms), 'bootstrap sem pending');
    debug(`catálogo: ${boot.agents.length} agentes, ${boot.models?.length ?? 0} modelos; ${boot.sessions.length} sessões no projeto`);
    log(`bootstrap ok: projeto "${boot.project.label}" (${boot.project.id.slice(0, 12)}…), ${boot.agents.length} agentes, ${boot.models?.length ?? 0} modelos, ${boot.sessions.length} sessões visíveis`);

    // Estáticos: o PWA é servido pela mesma porta
    const index = await fetch(`${url}/`);
    assert(index.status === 200, `GET / → ${index.status}`);
    assert(/text\/html/.test(index.headers.get('content-type') || ''), 'GET / sem content-type text/html');
    const csp = index.headers.get('content-security-policy') || '';
    assert(csp.includes("default-src 'self'") && csp.includes("frame-ancestors 'none'"), 'CSP ausente/errada em GET /');
    await index.body?.cancel().catch(() => {});

    // ---------- 4. Sessão scratch
    const create = await api('POST', '/api/sessions', { body: { title: `${PREFIX} scratch`, agent: boot.defaults.agent } });
    assert(create.status === 201 && create.json?.session?.id, `criar sessão → ${create.status} ${create.text.slice(0, 400)}`);
    scratchId = create.json.session.id;
    tracked.add(scratchId);
    assert(create.json.session.title === `${PREFIX} scratch`, `título inesperado: ${create.json.session.title}`);
    // confere no OpenCode real que a sessão nasceu no projeto certo e dentro da pasta do projeto
    const rawScratch = (await direct.request('GET', `/api/session/${encodeURIComponent(scratchId)}`, { timeoutMs: 8000 })).data?.data;
    assert(rawScratch && rawScratch.projectID === liveProject.id, `sessão criada fora do projectID do projeto: ${rawScratch?.projectID}`);
    const rawDir = rawScratch.location?.directory ?? rawScratch.directory ?? '';
    const nd = norm(rawDir);
    assert(nd === norm(PROJECT_DIR) || nd.startsWith(norm(PROJECT_DIR) + '/'), `sessão criada fora da pasta do projeto: ${rawDir}`);
    debug(`OpenCode: sessão scratch em ${rawDir} (projectID ${rawScratch.projectID.slice(0, 12)}…)`);
    log(`sessão scratch criada: ${scratchId}`);
    assert(boot.sessions.every((s) => s.id !== scratchId), 'sessão scratch não deveria existir antes de ser criada');

    // ---------- 5. Prompt curto → streaming via SSE + idle + resposta normalizada
    const markPrompt = sse.mark();
    const prompt = await api('POST', `/api/sessions/${encodeURIComponent(scratchId)}/prompt`, { body: { text: PROMPT_TEXT } });
    assert(prompt.status === 200 && prompt.json?.ok === true, `prompt → ${prompt.status} ${prompt.text.slice(0, 400)}`);
    log(`prompt enviado ("${PROMPT_TEXT}"); aguardando streaming e ociosidade...`);

    const msgsOf = async () => {
      const r = await api('GET', `/api/sessions/${encodeURIComponent(scratchId)}/messages?limit=100`);
      assert(r.status === 200, `GET messages → ${r.status} ${r.text.slice(0, 300)}`);
      return r.json;
    };

    // 5a) eventos SSE da nossa sessão chegam (streaming / mensagens) — prova que o monitor do OpenCode real está filtrado e ativo
    const evStream = await sse.waitFor((e) => e.type === 'session.changed' && e.data?.sessionID === scratchId && Array.isArray(e.data?.kinds), {
      timeout: 20000,
      label: 'session.changed da sessão scratch via SSE',
    });
    debug(`primeiro session.changed da scratch: kinds=${JSON.stringify(evStream.data.kinds)} running=${evStream.data.running} attention=${evStream.data.attention}`);

    // 5b) fica ociosa (via SSE running=false OU via polling de messages.running)
    let finalMsgs = null;
    let idleViaMessagesAt = null;
    const waitIdle = await waitUntil(async () => {
      // o SSE deve ter emitido running=false (session.idle) para a nossa sessão
      const idleEvt = sse.events.slice(markPrompt).find((e) => e.type === 'session.changed' && e.data?.sessionID === scratchId && e.data?.running === false && (e.data?.kinds || []).includes('messages'));
      const m = await msgsOf();
      const hasAssistant = m.messages.some((x) => x.type === 'assistant' && x.streaming === false && x.parts.some((p) => p.type === 'text' && p.text.trim().length > 0));
      const hasIdle = m.messages.some((x) => x.type === 'idle');
      if (m.running === false && hasAssistant && hasIdle) {
        finalMsgs = m;
        if (idleViaMessagesAt === null) idleViaMessagesAt = Date.now();
        // depois que /messages confirma a ociosidade, dá até 6s para o SSE entregar running=false
        return idleEvt || Date.now() - idleViaMessagesAt > 6000 ? { viaSse: Boolean(idleEvt) } : false;
      }
      return false;
    }, { timeout: 90000, interval: 200, label: 'resposta da IA e sessão ficar ociosa' });
    if (waitIdle.viaSse) log(`sessão ociosa após ${elapsed()} (confirmada por /messages e pelo SSE session.changed running=false)`);
    else debug('AVISO: session.changed com running=false não chegou pelo SSE em 6s após a ociosidade (seguindo com a confirmação de /messages)');

    const final = finalMsgs ?? (await msgsOf());
    assert(final.running === false, `messages.running deveria ser false, veio ${final.running}`);
    assert(Array.isArray(final.messages) && final.messages.length > 0, 'messages vazio');

    // valida o formato NormalizedMessage de todas as mensagens
    const normalizedTypes = new Set();
    for (const m of final.messages) {
      assert(typeof m.id === 'string' && m.id.length > 0, 'mensagem sem id');
      assert(['user', 'assistant', 'idle', 'notice'].includes(m.type), `tipo de mensagem não normalizado: ${m.type}`);
      assert(typeof m.createdAt === 'number', `mensagem ${m.id} sem createdAt numérico`);
      normalizedTypes.add(m.type);
      if (m.type === 'user' || m.type === 'notice') assert(typeof m.text === 'string', `mensagem ${m.id} (${m.type}) sem text`);
      if (m.type === 'assistant') {
        assert(Array.isArray(m.parts), `assistant ${m.id} sem parts[]`);
        assert(typeof m.streaming === 'boolean', `assistant ${m.id} sem streaming booleano`);
        for (const p of m.parts) {
          assert(['reasoning', 'text', 'tool'].includes(p.type), `part type inesperado: ${p.type}`);
          if (p.type === 'text' || p.type === 'reasoning') assert(typeof p.text === 'string', 'part de texto sem text');
          if (p.type === 'tool') {
            assert(typeof p.id === 'string' && typeof p.name === 'string', 'tool part sem id/name');
            assert(['streaming', 'running', 'completed', 'error'].includes(p.status), `tool status inesperado: ${p.status}`);
            assert(typeof p.input === 'object' && p.input !== null, 'tool part sem input');
            assert(typeof p.startedAt === 'number', 'tool part sem startedAt');
          }
        }
      }
      if (m.type === 'idle') assert(m.outcome === null || typeof m.outcome === 'string', 'idle.outcome inválido');
    }
    assert(normalizedTypes.has('user'), 'faltou mensagem user normalizada');
    assert(normalizedTypes.has('assistant'), 'faltou mensagem assistant normalizada');
    assert(normalizedTypes.has('idle'), 'faltou mensagem idle normalizada');

    const userMsg = final.messages.find((m) => m.type === 'user' && typeof m.text === 'string' && m.text.includes('Responda apenas: ok'));
    assert(userMsg, 'mensagem do usuário com o prompt não apareceu normalizada');
    const assistants = final.messages.filter((m) => m.type === 'assistant');
    const answerText = assistants
      .map((a) => a.parts.filter((p) => p.type === 'text').map((p) => p.text).join('\n'))
      .join('\n')
      .trim();
    assert(answerText.length > 0, 'resposta do assistente veio vazia');
    assert(/ok/i.test(answerText), `resposta do assistente não contém "ok": ${JSON.stringify(answerText.slice(0, 200))}`);
    const idleMsg = [...final.messages].reverse().find((m) => m.type === 'idle');
    assert(idleMsg.outcome !== 'failed', `execução terminou com falha: ${JSON.stringify(idleMsg)}`);
    const finalAssistant = assistants[assistants.length - 1];
    assert(finalAssistant.streaming === false, 'assistant final ainda está streaming');
    assert(typeof finalAssistant.completedAt === 'number', 'assistant final sem completedAt');
    log(`resposta normalizada ok: ${JSON.stringify(answerText.slice(0, 80))} (idle.outcome=${idleMsg.outcome ?? 'null'}, ${final.messages.length} mensagens)`);

    // paginação com cursor (limit=1)
    const p1 = await api('GET', `/api/sessions/${encodeURIComponent(scratchId)}/messages?limit=1`);
    assert(p1.status === 200 && p1.json.messages.length === 1, `messages?limit=1 → ${p1.status}`);
    assert(p1.json.olderCursor === null || typeof p1.json.olderCursor === 'string', 'olderCursor inválido');
    // detalhe da sessão
    const detail = await api('GET', patchSessionPath(scratchId));
    assert(detail.status === 200 && detail.json.session.id === scratchId, `detalhe → ${detail.status}`);
    assert(detail.json.session.running === false, 'detalhe deveria estar ocioso');
    assert(detail.json.session.attention === false, 'sessão scratch não deveria ter atenção/pendências');
    assert(Array.isArray(detail.json.permissions) && detail.json.permissions.length === 0, 'sessão scratch com permissões pendentes');
    assert(Array.isArray(detail.json.forms) && detail.json.forms.length === 0, 'sessão scratch com formulários pendentes');

    // ---------- 6. Rename
    const newTitle = `${PREFIX} renomeada`;
    const ren = await api('PATCH', patchSessionPath(scratchId), { body: { title: newTitle } });
    assert(ren.status === 200 && ren.json?.session?.title === newTitle, `rename → ${ren.status} ${ren.text.slice(0, 300)}`);
    const afterRen = await api('GET', patchSessionPath(scratchId));
    assert(afterRen.status === 200 && afterRen.json.session.title === newTitle, 'rename não persistiu no OpenCode');
    // validação de entrada continua valendo no real
    const badTitle = await api('PATCH', patchSessionPath(scratchId), { body: { title: '   ' } });
    assert(badTitle.status === 400 && badTitle.json?.error?.code === 'invalid_title', `título vazio → ${badTitle.status}`);
    log('rename ok');

    // ---------- 7. Archive / unarchive
    const arch = await api('PATCH', patchSessionPath(scratchId), { body: { archived: true } });
    assert(arch.status === 200 && arch.json?.session?.archived === true, `arquivar → ${arch.status} ${arch.text.slice(0, 300)}`);
    const listActive = await api('GET', '/api/sessions');
    assert(listActive.status === 200 && !listActive.json.sessions.some((s) => s.id === scratchId), 'sessão arquivada não deveria estar na lista ativa');
    const listArch = await api('GET', '/api/sessions?archived=1');
    assert(listArch.status === 200 && listArch.json.sessions.some((s) => s.id === scratchId), 'sessão arquivada deveria estar em ?archived=1');
    const unarch = await api('PATCH', patchSessionPath(scratchId), { body: { archived: false } });
    assert(unarch.status === 200 && unarch.json?.session?.archived === false, `desarquivar → ${unarch.status} ${unarch.text.slice(0, 300)}`);
    const listActive2 = await api('GET', '/api/sessions');
    assert(listActive2.json.sessions.some((s) => s.id === scratchId), 'sessão desarquivada deveria voltar para a lista ativa');
    const listArch2 = await api('GET', '/api/sessions?archived=1');
    assert(!listArch2.json.sessions.some((s) => s.id === scratchId), 'sessão desarquivada não deveria continuar em ?archived=1');
    log('archive/unarchive ok');

    // ---------- 8. Interrupt (só se ainda estiver rodando; em sessão ociosa valida que o endpoint responde 200)
    const beforeInt = await msgsOf();
    if (beforeInt.running === true) {
      log('sessão ainda rodando — interrompendo...');
      const it = await api('POST', `/api/sessions/${encodeURIComponent(scratchId)}/interrupt`);
      assert(it.status === 200 && it.json?.ok === true, `interrupt → ${it.status} ${it.text.slice(0, 300)}`);
      await waitUntil(async () => (await msgsOf()).running === false, { timeout: 20000, label: 'sessão parar após interrupt' });
      log('interrupt (em execução) ok');
    } else {
      const it = await api('POST', `/api/sessions/${encodeURIComponent(scratchId)}/interrupt`);
      assert(it.status === 200 && it.json?.ok === true, `interrupt (ociosa) → ${it.status} ${it.text.slice(0, 300)}`);
      log('interrupt (ociosa) respondeu 200 ok');
    }

    // ---------- 9. Modelo e agente (reaplica os defaults do bootstrap na própria sessão scratch)
    const defModel = boot.defaults.model;
    const modelInfo = (boot.models || []).find((m) => m.id === defModel.id && m.providerID === defModel.providerID);
    const modelBody = { id: defModel.id, providerID: defModel.providerID };
    if (defModel.variant) modelBody.variant = defModel.variant;
    else if (modelInfo && Array.isArray(modelInfo.variants) && modelInfo.variants.length > 0 && modelBody.variant === undefined) {
      // mantém a variante atual da sessão, se houver e for válida
      const curVariant = create.json.session.model?.variant;
      if (curVariant && modelInfo.variants.includes(curVariant)) modelBody.variant = curVariant;
    }
    const setModel = await api('POST', `/api/sessions/${encodeURIComponent(scratchId)}/model`, { body: { model: modelBody } });
    assert(setModel.status === 200 && setModel.json?.session?.model?.id === defModel.id && setModel.json.session.model.providerID === defModel.providerID, `trocar modelo → ${setModel.status} ${setModel.text.slice(0, 300)}`);
    const badModel = await api('POST', `/api/sessions/${encodeURIComponent(scratchId)}/model`, { body: { model: { id: 'modelo-que-nao-existe', providerID: 'opencode' } } });
    assert(badModel.status === 400 && badModel.json?.error?.code === 'invalid_model', `modelo inválido → ${badModel.status}`);
    const setAgent = await api('POST', `/api/sessions/${encodeURIComponent(scratchId)}/agent`, { body: { agent: boot.defaults.agent } });
    assert(setAgent.status === 200 && setAgent.json?.session?.agent === boot.defaults.agent, `trocar agente → ${setAgent.status} ${setAgent.text.slice(0, 300)}`);
    const badAgent = await api('POST', `/api/sessions/${encodeURIComponent(scratchId)}/agent`, { body: { agent: 'agente-que-nao-existe' } });
    assert(badAgent.status === 400 && badAgent.json?.error?.code === 'invalid_agent', `agente inválido → ${badAgent.status}`);
    log(`modelo/agente ok (${defModel.providerID}/${defModel.id}${modelBody.variant ? `#${modelBody.variant}` : ''}, agente ${boot.defaults.agent})`);

    // ---------- 10. Fork
    const fork = await api('POST', `/api/sessions/${encodeURIComponent(scratchId)}/fork`, { body: {} });
    assert(fork.status === 201 && fork.json?.session?.id, `fork → ${fork.status} ${fork.text.slice(0, 400)}`);
    const forkId = fork.json.session.id;
    tracked.add(forkId);
    assert(forkId !== scratchId && forkId.startsWith('ses_'), `id de fork inesperado: ${forkId}`);
    const rawFork = (await direct.request('GET', `/api/session/${encodeURIComponent(forkId)}`, { timeoutMs: 8000 })).data?.data;
    assert(rawFork && rawFork.projectID === liveProject.id, `fork criado fora do projectID do projeto: ${rawFork?.projectID}`);
    const nf = norm(rawFork.location?.directory ?? rawFork.directory ?? '');
    assert(nf === norm(PROJECT_DIR) || nf.startsWith(norm(PROJECT_DIR) + '/'), `fork criado fora da pasta do projeto: ${rawFork.location?.directory}`);
    const forkMsgs = await api('GET', `/api/sessions/${encodeURIComponent(forkId)}/messages?limit=100`);
    assert(forkMsgs.status === 200 && forkMsgs.json.messages.length > 0, `fork sem mensagens → ${forkMsgs.status}`);
    assert(forkMsgs.json.messages.some((m) => m.type === 'user'), 'fork deveria conter a mensagem do usuário');
    log(`fork ok: ${forkId} (${forkMsgs.json.messages.length} mensagens)`);

    // ---------- 11. Isolamento: sessão de outro projeto → 404 (se existir alguma)
    let foreignId = null;
    try {
      const projects = Array.isArray(projList) ? projList : [];
      for (const p of projects) {
        if (p.id === liveProject.id) continue;
        const r = await direct.request('GET', '/api/session', { query: [['project', p.id], ['limit', '5']], timeoutMs: 8000 });
        const list = Array.isArray(r.data?.data) ? r.data.data : [];
        const cand = list.find((s) => s && typeof s.id === 'string' && s.id.startsWith('ses_'));
        if (cand) {
          foreignId = cand.id;
          debug(`sessão de outro projeto encontrada para o teste de escopo: ${foreignId} (projeto ${p.canonical ?? p.id})`);
          break;
        }
      }
    } catch (err) {
      debug(`não consegui listar sessões de outros projetos: ${err?.message || err}`);
    }
    const listAll = await api('GET', '/api/sessions');
    if (foreignId) {
      for (const [method, p, body] of [
        ['GET', patchSessionPath(foreignId), undefined],
        ['GET', `/api/sessions/${encodeURIComponent(foreignId)}/messages`, undefined],
        ['PATCH', patchSessionPath(foreignId), { title: 'hackeada pelo smoke' }],
        ['POST', `/api/sessions/${encodeURIComponent(foreignId)}/prompt`, { text: 'oi' }],
        ['POST', `/api/sessions/${encodeURIComponent(foreignId)}/fork`, {}],
        ['DELETE', patchSessionPath(foreignId), undefined],
      ]) {
        const r = await api(method, p, body !== undefined ? { body } : {});
        assert(r.status === 404 && r.json?.error?.code === 'session_not_found', `sessão de outro projeto deveria dar 404 em ${method} ${p} (veio ${r.status})`);
      }
      assert(!listAll.json.sessions.some((s) => s.id === foreignId), 'sessão de outro projeto apareceu na lista!');
      const bootNow = await api('GET', '/api/bootstrap');
      assert(!bootNow.json.sessions.some((s) => s.id === foreignId), 'sessão de outro projeto apareceu no bootstrap!');
      assert(!bootNow.json.pending.permissions.some((x) => x.sessionID === foreignId), 'pendência de outro projeto apareceu no bootstrap!');
      assert(!bootNow.json.pending.forms.some((x) => x.sessionID === foreignId), 'formulário de outro projeto apareceu no bootstrap!');
      log(`isolamento ok: sessão de outro projeto (${foreignId}) → 404 em todas as rotas e ausente das listas`);
    } else {
      log('isolamento: nenhuma sessão de outro projeto disponível para testar 404 agora (ok, pulado)');
    }
    // e a scratch aparece normalmente
    assert(listAll.status === 200 && listAll.json.sessions.some((s) => s.id === scratchId), 'sessão scratch deveria aparecer na lista');

    // ---------- 12. Cleanup explícito (apaga scratch + fork via ponte e confirma 404)
    const toDelete = [...tracked];
    for (const sid of toDelete) {
      const del = await api('DELETE', patchSessionPath(sid));
      assert(del.status === 200 && del.json?.ok === true, `DELETE ${sid} → ${del.status} ${del.text.slice(0, 300)}`);
    }
    for (const sid of toDelete) {
      const gone = await api('GET', patchSessionPath(sid));
      assert(gone.status === 404 && gone.json?.error?.code === 'session_not_found', `sessão ${sid} deveria ter sumido (veio ${gone.status})`);
      const goneMsgs = await api('GET', `/api/sessions/${encodeURIComponent(sid)}/messages`);
      assert(goneMsgs.status === 404, `mensagens de ${sid} deveriam dar 404 após apagar (veio ${goneMsgs.status})`);
    }
    const listAfter = await api('GET', '/api/sessions');
    assert(!listAfter.json.sessions.some((s) => toDelete.includes(s.id)), 'sessões apagadas ainda aparecem na lista');
    tracked.clear(); // já apagadas e confirmadas
    log(`cleanup ok: ${toDelete.length} sessão(ões) apagada(s) e confirmada(s) como 404`);
  } catch (err) {
    failure = err;
  } finally {
    clearTimeout(watchdog);
    let clean = { deleted: 0, problems: [] };
    try {
      clean = await cleanup();
    } catch (err) {
      clean = { deleted: 0, problems: [`cleanup lançou erro: ${err?.message || err}`] };
    }
    if (clean.problems.length > 0) {
      console.error(`[live-smoke] problemas no cleanup: ${clean.problems.join('; ')}`);
      if (!failure) failure = new Error(`cleanup incompleto: ${clean.problems.join('; ')}`);
    } else if (clean.deleted > 0) {
      log(`cleanup de segurança: ${clean.deleted} sessão(ões) restante(s) removida(s)`);
    }
  }

  if (failure) {
    console.error(`\n[live-smoke] FALHOU após ${elapsed()}: ${failure.message || failure}`);
    if (VERBOSE && failure.stack) console.error(failure.stack);
    process.exitCode = 1;
  } else {
    log(`PASSOU (${elapsed()}) — smoke ao vivo concluído e sessões scratch removidas.`);
    process.exitCode = 0;
  }
}

main().catch((err) => {
  console.error('[live-smoke] erro inesperado:', err?.stack || err);
  process.exit(1);
});
