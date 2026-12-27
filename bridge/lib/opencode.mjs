// Cliente do OpenCode local: descoberta do serviço, HTTP com Basic auth, SSE e monitor.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export class OpenCodeError extends Error {
  constructor(kind, { status = 0, body = null, message = '' } = {}) {
    super(message || kind);
    this.name = 'OpenCodeError';
    this.kind = kind; // 'offline' | 'timeout' | 'http'
    this.status = status;
    this.body = body;
  }
}

export function isOfflineError(err) {
  return err instanceof OpenCodeError && (err.kind === 'offline' || err.kind === 'timeout');
}

export function defaultServiceFile(env = process.env) {
  if (env.OOB_OPENCODE_SERVICE_FILE) return env.OOB_OPENCODE_SERVICE_FILE;
  return path.join(os.homedir(), '.local', 'state', 'opencode', 'service-stable.json');
}

function normalizeUrl(url) {
  const s = String(url ?? '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(s)) return '';
  return s;
}

function basicAuth(password) {
  return 'Basic ' + Buffer.from(`opencode:${password}`, 'utf8').toString('base64');
}

/**
 * Descobre o serviço OpenCode: lê o service file (re-lendo quando muda e em falha)
 * e cai para OOB_OPENCODE_URL/OOB_OPENCODE_PASSWORD se o arquivo não existir.
 */
export function createServiceDiscovery({ serviceFile, envUrl, envPassword, env = process.env } = {}) {
  const file = serviceFile || defaultServiceFile(env);
  const fallbackUrl = envUrl ?? env.OOB_OPENCODE_URL;
  const fallbackPassword = envPassword ?? env.OOB_OPENCODE_PASSWORD;
  let cached = null;
  let cachedMtime = -1;
  let lastCheck = 0;
  let cachedAt = 0;

  function readServiceFile(force) {
    let st = null;
    try {
      st = fs.statSync(file);
    } catch {
      st = null;
    }
    if (st) {
      const t = Date.now();
      if (!force && cached && cached.source === 'file' && cachedMtime === st.mtimeMs && t - lastCheck < 5000) {
        return cached;
      }
      lastCheck = t;
      try {
        const j = JSON.parse(fs.readFileSync(file, 'utf8'));
        const url = normalizeUrl(j?.url);
        if (url && typeof j?.password === 'string' && j.password) {
          cached = { url, password: j.password, source: 'file', file, id: j.id ?? null, version: j.version ?? null, pid: j.pid ?? null };
          cachedMtime = st.mtimeMs;
          cachedAt = t;
          return cached;
        }
      } catch {
        // arquivo inválido → tenta fallback
      }
      cachedMtime = st.mtimeMs;
    } else {
      cachedMtime = -1;
    }
    const fUrl = normalizeUrl(fallbackUrl);
    if (fUrl && fallbackPassword) {
      if (!cached || cached.source !== 'env' || cached.url !== fUrl || cached.password !== fallbackPassword) {
        cached = { url: fUrl, password: fallbackPassword, source: 'env', file: null, id: null, version: null, pid: null };
        cachedAt = Date.now();
      }
      return cached;
    }
    cached = null;
    return null;
  }

  return {
    file,
    /** Retorna { url, password, source, ... } ou null. */
    get(force = false) {
      return readServiceFile(force);
    },
    forceReload() {
      return readServiceFile(true);
    },
    ageMs() {
      return cached ? Date.now() - cachedAt : Infinity;
    },
  };
}

function extractHttpMessage(body, fallback = '') {
  if (!body) return fallback;
  if (typeof body === 'string') return body.slice(0, 300) || fallback;
  if (typeof body === 'object') {
    if (typeof body.message === 'string' && body.message) return body.message;
    if (typeof body.error === 'string') return body.error;
    if (body.error && typeof body.error.message === 'string') return body.error.message;
  }
  return fallback;
}

export function createOpenCodeClient({ service, fetchImpl = fetch, defaultTimeoutMs = 10000 } = {}) {
  const svc = service ?? createServiceDiscovery();

  function buildQuery(query) {
    if (!query) return '';
    const usp = new URLSearchParams();
    if (Array.isArray(query)) {
      for (const [k, v] of query) if (v !== undefined && v !== null) usp.append(k, String(v));
    } else {
      for (const [k, v] of Object.entries(query)) {
        if (v === undefined || v === null) continue;
        usp.append(k, String(v));
      }
    }
    const s = usp.toString();
    return s ? `?${s}` : '';
  }

  /** Requisição HTTP ao OpenCode. Retorna { status, data, text }. */
  async function request(method, apiPath, { query, body, timeoutMs = defaultTimeoutMs } = {}) {
    const qs = buildQuery(query);
    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const s = svc.get(attempt > 0);
      if (!s) throw new OpenCodeError('offline', { message: 'Serviço do OpenCode não encontrado.' });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      if (timer.unref) timer.unref();
      const headers = { Authorization: basicAuth(s.password), Accept: 'application/json' };
      let payload;
      if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
        payload = JSON.stringify(body);
      }
      let res;
      try {
        res = await fetchImpl(s.url + apiPath + qs, { method, headers, body: payload, signal: controller.signal });
      } catch (err) {
        clearTimeout(timer);
        lastErr = controller.signal.aborted
          ? new OpenCodeError('timeout', { message: 'Tempo esgotado falando com o OpenCode.' })
          : new OpenCodeError('offline', { message: 'OpenCode indisponível.' });
        const next = svc.forceReload();
        if (next && (next.url !== s.url || next.password !== s.password)) continue;
        throw lastErr;
      }
      clearTimeout(timer);
      let text = '';
      let data = null;
      try {
        text = await res.text();
        if (text) {
          try {
            data = JSON.parse(text);
          } catch {
            data = null;
          }
        }
      } catch {
        data = null;
      }
      if (res.status === 401 && attempt === 0) {
        const next = svc.forceReload();
        if (next && (next.url !== s.url || next.password !== s.password)) continue;
      }
      if (res.status === 401 || res.status === 403) {
        throw new OpenCodeError('http', { status: res.status, body: data ?? text, message: 'Autenticação recusada pelo OpenCode.' });
      }
      if (res.status < 200 || res.status >= 300) {
        throw new OpenCodeError('http', { status: res.status, body: data ?? text, message: extractHttpMessage(data ?? text, `HTTP ${res.status}`) });
      }
      return { status: res.status, data, text };
    }
    throw lastErr ?? new OpenCodeError('offline', { message: 'OpenCode indisponível.' });
  }

  /** Abre o stream SSE do OpenCode. `signal` cancela a conexão/leitura. */
  async function openEventStream(signal) {
    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const s = svc.get(attempt > 0);
      if (!s) throw new OpenCodeError('offline', { message: 'Serviço do OpenCode não encontrado.' });
      const connect = new AbortController();
      const onOuterAbort = () => connect.abort();
      if (signal) {
        if (signal.aborted) connect.abort();
        else signal.addEventListener('abort', onOuterAbort, { once: true });
      }
      const timer = setTimeout(() => connect.abort(), 8000);
      if (timer.unref) timer.unref();
      try {
        const res = await fetchImpl(s.url + '/api/event', {
          headers: { Authorization: basicAuth(s.password), Accept: 'text/event-stream' },
          signal: connect.signal,
        });
        clearTimeout(timer);
        if (res.status === 401 && attempt === 0) {
          try {
            await res.body?.cancel();
          } catch {
            /* ignore */
          }
          const next = svc.forceReload();
          if (next && (next.url !== s.url || next.password !== s.password)) continue;
        }
        if (res.status !== 200 || !res.body) {
          try {
            await res.body?.cancel();
          } catch {
            /* ignore */
          }
          lastErr = new OpenCodeError(res.status === 401 ? 'http' : 'offline', { status: res.status, message: 'Stream de eventos indisponível.' });
          const next = svc.forceReload();
          if (next && (next.url !== s.url || next.password !== s.password)) continue;
          throw lastErr;
        }
        return res;
      } catch (err) {
        clearTimeout(timer);
        if (err instanceof OpenCodeError) throw err;
        lastErr = new OpenCodeError('offline', { message: 'Não foi possível conectar ao stream de eventos.' });
        const next = svc.forceReload();
        if (next && (next.url !== s.url || next.password !== s.password)) continue;
        throw lastErr;
      }
    }
    throw lastErr ?? new OpenCodeError('offline');
  }

  return { request, openEventStream, service: svc };
}

/** Lê linhas de um stream de texto (SSE). */
export async function* readLines(body) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        let line = buf.slice(0, idx);
        buf = buf.slice(idx + 1);
        if (line.endsWith('\r')) line = line.slice(0, -1);
        yield line;
      }
    }
    if (buf) {
      if (buf.endsWith('\r')) buf = buf.slice(0, -1);
      yield buf;
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* ignore */
    }
  }
}

/** Itera mensagens SSE { event, data } de um corpo text/event-stream. */
export async function* parseSse(body) {
  let eventName = '';
  let dataLines = [];
  for await (const line of readLines(body)) {
    if (line === '') {
      if (dataLines.length > 0) {
        yield { event: eventName || 'message', data: dataLines.join('\n') };
      }
      eventName = '';
      dataLines = [];
      continue;
    }
    if (line.startsWith(':')) continue; // comentário/heartbeat
    const idx = line.indexOf(':');
    const field = idx >= 0 ? line.slice(0, idx) : line;
    let value = idx >= 0 ? line.slice(idx + 1) : '';
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'data') dataLines.push(value);
    else if (field === 'event') eventName = value;
  }
  if (dataLines.length > 0) yield { event: eventName || 'message', data: dataLines.join('\n') };
}

/**
 * Monitor do SSE do OpenCode: mantém UMA conexão, reconecta com backoff
 * (1s, 2s, 4s... máx. reconnectMaxMs) e avisa nas transições de conexão.
 */
export function createEventMonitor({ client, onEvent, onConnectedChange, onRawHeartbeat, reconnectBaseMs = 1000, reconnectMaxMs = 15000, log = () => {} }) {
  let stopped = false;
  let connected = false;
  let controller = null;
  let wake = null;
  let loopPromise = null;

  function sleep(ms) {
    return new Promise((resolve) => {
      const t = setTimeout(() => {
        wake = null;
        resolve();
      }, ms);
      if (t.unref) t.unref();
      wake = () => {
        clearTimeout(t);
        wake = null;
        resolve();
      };
    });
  }

  async function loop() {
    let backoff = reconnectBaseMs;
    while (!stopped) {
      let res = null;
      controller = new AbortController();
      try {
        res = await client.openEventStream(controller.signal);
        if (stopped) break;
        backoff = reconnectBaseMs;
        if (!connected) {
          connected = true;
          onConnectedChange(true);
        }
        for await (const msg of parseSse(res.body)) {
          if (stopped) break;
          if (msg.event !== 'message' && msg.event !== 'data') {
            // OpenCode manda só `data:`; outros nomes de evento são ignorados.
          }
          let evt;
          try {
            evt = JSON.parse(msg.data);
          } catch {
            continue;
          }
          if (!evt || typeof evt !== 'object' || typeof evt.type !== 'string') continue;
          try {
            await onEvent(evt);
          } catch (err) {
            log('[opencode] erro processando evento:', err?.message || err);
          }
        }
        if (stopped) break;
        throw new Error('stream encerrado');
      } catch (err) {
        if (stopped) break;
        if (connected) {
          connected = false;
          onConnectedChange(false);
        }
        await sleep(backoff);
        backoff = Math.min(Math.max(backoff * 2, reconnectBaseMs), reconnectMaxMs);
      }
    }
  }

  return {
    start() {
      if (!loopPromise) loopPromise = loop();
      return loopPromise;
    },
    stop() {
      stopped = true;
      try {
        controller?.abort();
      } catch {
        /* ignore */
      }
      if (wake) wake();
    },
    isConnected() {
      return connected;
    },
  };
}
