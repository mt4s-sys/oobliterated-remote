// Utilidades HTTP/segurança sem dependências externas.
import crypto from 'node:crypto';

export class HttpError extends Error {
  constructor(status, code, message) {
    super(message || code);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}

/** Comparação de strings em tempo constante (hash + timingSafeEqual). */
export function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a), 'utf8').digest();
  const hb = crypto.createHash('sha256').update(String(b), 'utf8').digest();
  return crypto.timingSafeEqual(ha, hb);
}

/** Rate-limit simples por chave (IP) em janela fixa. */
export function createRateLimiter({ windowMs, max, now = Date.now }) {
  const buckets = new Map();
  let lastPrune = now();
  function prune(t) {
    for (const [k, b] of buckets) {
      if (t - b.start >= windowMs) buckets.delete(k);
    }
    lastPrune = t;
  }
  return {
    /** Consome 1 tentativa. Retorna false se o limite da janela foi atingido. */
    consume(key) {
      const t = now();
      if (t - lastPrune >= windowMs) prune(t);
      let b = buckets.get(key);
      if (!b || t - b.start >= windowMs) {
        b = { start: t, count: 0 };
        buckets.set(key, b);
      }
      if (b.count >= max) return false;
      b.count += 1;
      return true;
    },
    reset() {
      buckets.clear();
    },
    size() {
      return buckets.size;
    },
  };
}

export const MAX_BODY_BYTES = 256 * 1024;

/** Lê o corpo da requisição com limite de tamanho; lança HttpError(413) se exceder. */
export function readBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const cl = req.headers['content-length'];
    if (cl !== undefined) {
      const n = Number(cl);
      if (Number.isFinite(n) && n > maxBytes) {
        reject(new HttpError(413, 'payload_too_large', 'Corpo da requisição grande demais (máx. 256 KB).'));
        req.resume();
        return;
      }
    }
    const chunks = [];
    let size = 0;
    let done = false;
    const fail = (err) => {
      if (done) return;
      done = true;
      reject(err);
    };
    req.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > maxBytes) {
        chunks.length = 0;
        fail(new HttpError(413, 'payload_too_large', 'Corpo da requisição grande demais (máx. 256 KB).'));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', (err) => fail(err));
    req.on('aborted', () => fail(new HttpError(400, 'invalid_request', 'Requisição interrompida.')));
  });
}

/** Lê e faz parse de um corpo JSON. Retorna undefined se o corpo estiver vazio. */
export async function readJsonBody(req, { maxBytes = MAX_BODY_BYTES } = {}) {
  const buf = await readBody(req, maxBytes);
  if (!buf || buf.length === 0) return undefined;
  const text = buf.toString('utf8').trim();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'invalid_json', 'JSON inválido.');
  }
}

export function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** Normaliza o IP do socket (remove prefixo IPv4-mapped). */
export function clientIp(req) {
  const a = req.socket?.remoteAddress || 'unknown';
  return a.startsWith('::ffff:') ? a.slice(7) : a;
}

export function delay(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (t.unref) t.unref();
    function onAbort() {
      clearTimeout(t);
      resolve();
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
