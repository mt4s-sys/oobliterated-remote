#!/usr/bin/env node
// Mock do servidor OpenCode local para testes e demonstração (QA visual do app).
// Zero dependências. Uso:
//   node mock-opencode.mjs [--port 31999] [--host 127.0.0.1] [--password mock-secret]
//                          [--project-dir "D:\Oobliterated"] [--fast] [--demo]
// Imprime uma linha `MOCK_READY {"url":"http://127.0.0.1:PORT","password":"..."}` ao subir.
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const MOCK_VERSION = '2027.2.21.43-mock';
export const DEFAULT_MOCK_PASSWORD = 'mock-secret';
export const ALLOWED_PROJECT_ID = 'ad42e01171c5931863d28cf11f630c23b55fd6f1';
export const OTHER_PROJECT_ID = 'de46d0732a41b07791352cb8619af8bbfc6d20e9';
export const OTHER_PROJECT_DIR = 'C:\\Users\\SnyX';

const ALPHANUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
function randomStr(n) {
  const bytes = crypto.randomBytes(n);
  let out = '';
  for (let i = 0; i < n; i++) out += ALPHANUM[bytes[i] % ALPHANUM.length];
  return out;
}
let idCounter = 0;
function newId(prefix) {
  idCounter += 1;
  return `${prefix}${Date.now().toString(36)}${idCounter.toString(36)}${randomStr(8)}`;
}

function normDir(p) {
  if (typeof p !== 'string' || !p.trim()) return '';
  let s = p.trim().replace(/\\/g, '/');
  s = path.posix.normalize(s).replace(/\/+$/, '');
  if (/^[a-zA-Z]:$/.test(s)) s += '/';
  return s.toLowerCase();
}
function sameDir(a, b) {
  const na = normDir(a);
  const nb = normDir(b);
  return na !== '' && na === nb;
}
function isInsideDir(parent, child) {
  const p = normDir(parent);
  const c = normDir(child);
  if (!p || !c) return false;
  if (c === p) return true;
  return c.startsWith(p.endsWith('/') ? p : p + '/');
}
function deepClone(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}
function sleep(ms) {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    if (t.unref) t.unref();
  });
}
function chunkText(text, size) {
  const out = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out.length ? out : [''];
}
function nowMs() {
  return Date.now();
}

const AGENTS = [
  { id: 'build', name: 'Build', mode: 'primary', hidden: false, description: 'The default agent. Executes tools based on configured permissions.' },
  { id: 'plan', name: 'Plan', mode: 'primary', hidden: false, description: 'Read-only agent for exploring the codebase and planning work.' },
  { id: 'general', name: 'General', mode: 'subagent', hidden: false, description: 'General-purpose agent for researching complex questions.' },
  { id: 'explore', name: 'Explore', mode: 'subagent', hidden: false, description: 'Fast agent specialized for exploring codebases.' },
  { id: 'compaction', name: 'Compaction', mode: 'primary', hidden: true, description: '' },
  { id: 'title', name: 'Title', mode: 'primary', hidden: true, description: '' },
  { id: 'summary', name: 'Summary', mode: 'primary', hidden: true, description: '' },
];

function modelInfo({ id, providerID, name, variants = [], type = 'chat', enabled = true }) {
  return {
    id,
    modelID: id,
    providerID,
    type,
    family: id,
    name,
    compatibility: { reasoningField: 'reasoning_content' },
    package: '@opencode/ai/providers/openai-compatible',
    settings: {},
    capabilities: { tools: true, input: ['text'], output: ['text'], temperature: true },
    variants: variants.map((vid) => ({ id: vid })),
    time: { released: 1760659200000 },
    cost: [{ input: 0, output: 0, cache: { read: 0, write: 0 } }],
    status: 'active',
    enabled,
    limit: { context: 200000, input: 160000, output: 32000 },
  };
}

const MODELS = [
  modelInfo({ id: 'deepseek-v4.1-flash-free', providerID: 'opencode', name: 'DeepSeek V4.1 Flash 1214 Free', variants: ['low', 'high', 'max'] }),
  modelInfo({ id: 'big-pickle', providerID: 'opencode', name: 'Big Pickle' }),
  modelInfo({ id: 'muse-ember-1.1-free', providerID: 'opencode', name: 'Muse Ember 1.1 Free', variants: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] }),
  modelInfo({ id: 'claude-sonnet-4-5', providerID: 'anthropic', name: 'Claude Sonnet 4.5', variants: ['low', 'medium', 'high'] }),
  modelInfo({ id: 'text-embedding-3', providerID: 'opencode', name: 'Embedding 3', type: 'embedding' }),
];
const DEFAULT_MODEL = MODELS[0];
function defaultModelRef() {
  return { id: DEFAULT_MODEL.id, providerID: DEFAULT_MODEL.providerID, variant: 'max' };
}

/**
 * Cria o mock (sem escutar ainda). Retorna { server, listen(), close(), url, port, state }.
 */
export function createMockOpenCode(options = {}) {
  const projectDir = options.projectDir ?? 'D:\\Oobliterated';
  const password = options.password ?? DEFAULT_MOCK_PASSWORD;
  const host = options.host ?? '127.0.0.1';
  const demo = !!options.demo;
  const timing = options.timing ?? (options.fast ? { delta: 2, step: 5 } : demo ? { delta: 70, step: 150 } : { delta: 15, step: 25 });

  const state = {
    projects: [],
    sessions: new Map(),
    messages: new Map(),
    permissions: new Map(),
    forms: new Map(),
    running: new Set(),
    runs: new Map(),
    queues: new Map(),
    steers: new Map(),
    sseClients: new Set(),
    demoTimers: new Set(),
    eventCount: 0,
    lastPermissionReply: null,
    lastFormAnswer: null,
  };

  function whenMatches(when, answer) {
    if (!Array.isArray(when)) return true;
    for (const c of when) {
      if (!c || typeof c !== 'object') continue;
      const v = answer[c.key];
      const eq = v === c.value;
      if (c.op === 'eq' && !eq) return false;
      if (c.op === 'neq' && eq) return false;
    }
    return true;
  }

  /** Validação básica de Form.Answer contra os campos (tipos, obrigatórios, limites, opções). */
  function validateFormAnswer(fields, answer) {
    for (const f of Array.isArray(fields) ? fields : []) {
      if (!f || typeof f.key !== 'string' || f.hidden === true) continue;
      if (f.when && !whenMatches(f.when, answer)) continue;
      const v = answer[f.key];
      if (v === undefined || v === null) {
        if (f.required === true) return `Campo obrigatório: ${f.key}`;
        continue;
      }
      switch (f.type) {
        case 'string':
          if (typeof v !== 'string') return `Campo ${f.key} deve ser texto`;
          if (typeof f.minLength === 'number' && v.length < f.minLength) return `Campo ${f.key} curto demais`;
          if (typeof f.maxLength === 'number' && v.length > f.maxLength) return `Campo ${f.key} longo demais`;
          if (f.format === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return `Campo ${f.key} não é um e-mail válido`;
          if (f.format === 'uri' && !/^https?:\/\//i.test(v)) return `Campo ${f.key} não é uma URI válida`;
          break;
        case 'number':
        case 'integer':
          if (typeof v !== 'number' || !Number.isFinite(v)) return `Campo ${f.key} deve ser número`;
          if (f.type === 'integer' && !Number.isInteger(v)) return `Campo ${f.key} deve ser inteiro`;
          if (typeof f.minimum === 'number' && v < f.minimum) return `Campo ${f.key} abaixo do mínimo`;
          if (typeof f.maximum === 'number' && v > f.maximum) return `Campo ${f.key} acima do máximo`;
          break;
        case 'boolean':
          if (typeof v !== 'boolean') return `Campo ${f.key} deve ser booleano`;
          break;
        case 'select': {
          const opts = (Array.isArray(f.options) ? f.options : []).map((o) => (o && typeof o === 'object' ? o.value : o));
          if (opts.length > 0 && !opts.includes(v)) return `Campo ${f.key} tem valor fora das opções`;
          break;
        }
        case 'multiselect': {
          if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) return `Campo ${f.key} deve ser lista de opções`;
          const opts = (Array.isArray(f.options) ? f.options : []).map((o) => (o && typeof o === 'object' ? o.value : o));
          if (opts.length > 0 && v.some((x) => !opts.includes(x))) return `Campo ${f.key} tem valor fora das opções`;
          break;
        }
        default:
          break;
      }
    }
    return null;
  }
  const allowedProjectId = ALLOWED_PROJECT_ID;
  const t0 = nowMs();
  state.projects.push({ id: allowedProjectId, canonical: projectDir, time: { created: t0, updated: t0, active: t0 }, sandboxes: [] });
  state.projects.push({ id: OTHER_PROJECT_ID, canonical: OTHER_PROJECT_DIR, time: { created: t0, updated: t0, active: t0 }, sandboxes: [] });

  // ------------------------------------------------------------------ eventos
  function broadcast(type, data, location) {
    const evt = { id: newId('evt_'), created: nowMs(), type, data: data ?? {} };
    if (location !== null && location !== undefined) evt.location = { directory: location };
    state.eventCount += 1;
    const payload = `data: ${JSON.stringify(evt)}\n\n`;
    for (const res of state.sseClients) {
      try {
        res.write(payload);
      } catch {
        /* ignore */
      }
    }
    return evt;
  }
  function emitSession(type, session, data) {
    return broadcast(type, data, session?.location?.directory ?? projectDir);
  }
  function loc(session) {
    return session?.location?.directory ?? projectDir;
  }

  // ------------------------------------------------------------------ dados
  function getList(map, sid) {
    let l = map.get(sid);
    if (!l) {
      l = [];
      map.set(sid, l);
    }
    return l;
  }
  function addMessage(session, msg) {
    getList(state.messages, session.id).push(msg);
    session.time = { ...session.time, updated: nowMs() };
    return msg;
  }
  function publicSession(s) {
    return deepClone(s);
  }
  function getOrCreateProject(directory) {
    const existing = state.projects.find((p) => sameDir(p.canonical, directory));
    if (existing) return existing;
    if (isInsideDir(projectDir, directory)) return state.projects[0];
    const id = crypto.createHash('sha1').update(normDir(directory)).digest('hex');
    const p = { id, canonical: directory, time: { created: nowMs(), updated: nowMs(), active: nowMs() }, sandboxes: [] };
    state.projects.push(p);
    return p;
  }
  function buildSession({ projectID, directory, title, agent, model, parentID, createdAt, updatedAt, busyAt, idleAt, archivedAt, outcome, cost, tokens }) {
    const created = createdAt ?? nowMs();
    const session = {
      id: newId('ses_'),
      projectID,
      location: { directory },
      cost: cost ?? 0,
      tokens: tokens ?? { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      time: { created, updated: updatedAt ?? created },
      model: model ? { ...model } : defaultModelRef(),
    };
    if (typeof title === 'string' && title) session.title = title;
    if (typeof agent === 'string' && agent) session.agent = agent;
    if (typeof parentID === 'string' && parentID) session.parentID = parentID;
    if (typeof busyAt === 'number') session.time.busy = busyAt;
    if (typeof idleAt === 'number') session.time.idle = idleAt;
    if (typeof archivedAt === 'number') session.time.archived = archivedAt;
    if (typeof outcome === 'string') session.outcome = outcome;
    state.sessions.set(session.id, session);
    state.messages.set(session.id, []);
    state.permissions.set(session.id, []);
    state.forms.set(session.id, []);
    return session;
  }

  // ------------------------------------------------------------------ simulação de execução
  function beginAssistant(session, run) {
    const sid = session.id;
    const model = session.model ? { ...session.model } : defaultModelRef();
    const msg = {
      id: newId('msg_'),
      time: { created: nowMs() },
      type: 'assistant',
      agent: session.agent ?? 'build',
      model,
      content: [],
    };
    addMessage(session, msg);
    emitSession('session.step.started', session, { sessionID: sid, assistantMessageID: msg.id });
    return msg;
  }
  function endAssistant(session, msg, finish, extra = {}) {
    msg.time = { ...msg.time, streamed: nowMs(), completed: nowMs() };
    msg.finish = finish;
    msg.tokens = { input: 120 + Math.floor(Math.random() * 50), output: 30 + Math.floor(Math.random() * 40), reasoning: 10, cache: { read: 1024, write: 0 } };
    msg.cost = 0;
    if (extra.error) msg.error = extra.error;
    session.tokens = {
      input: (session.tokens?.input ?? 0) + msg.tokens.input,
      output: (session.tokens?.output ?? 0) + msg.tokens.output,
      reasoning: (session.tokens?.reasoning ?? 0) + msg.tokens.reasoning,
      cache: { read: (session.tokens?.cache?.read ?? 0) + msg.tokens.cache.read, write: 0 },
    };
    emitSession('session.step.ended', session, { sessionID: session.id, assistantMessageID: msg.id, finish, tokens: msg.tokens, cost: 0 });
  }

  async function streamReasoning(session, run, msg, text, chunkSize = 24) {
    const sid = session.id;
    const part = { type: 'reasoning', text: '', time: { created: nowMs() } };
    msg.content.push(part);
    const ordinal = msg.content.length - 1;
    emitSession('session.reasoning.started', session, { sessionID: sid, assistantMessageID: msg.id, ordinal });
    for (const chunk of chunkText(text, chunkSize)) {
      if (run.cancelled) return false;
      await sleep(timing.delta);
      if (run.cancelled) return false;
      part.text += chunk;
      emitSession('session.reasoning.delta', session, { sessionID: sid, assistantMessageID: msg.id, ordinal, delta: chunk });
    }
    part.time.completed = nowMs();
    emitSession('session.reasoning.ended', session, { sessionID: sid, assistantMessageID: msg.id, ordinal, text: part.text });
    return true;
  }

  async function streamText(session, run, msg, text, chunkSize = 10) {
    const sid = session.id;
    const part = { type: 'text', text: '' };
    msg.content.push(part);
    const ordinal = msg.content.length - 1;
    emitSession('session.text.started', session, { sessionID: sid, assistantMessageID: msg.id, ordinal });
    for (const chunk of chunkText(text, chunkSize)) {
      if (run.cancelled) return false;
      await sleep(timing.delta);
      if (run.cancelled) return false;
      part.text += chunk;
      emitSession('session.text.delta', session, { sessionID: sid, assistantMessageID: msg.id, ordinal, delta: chunk });
    }
    emitSession('session.text.ended', session, { sessionID: sid, assistantMessageID: msg.id, ordinal, text: part.text });
    return true;
  }

  async function runTool(session, run, msg, { name, input, output, error }) {
    const sid = session.id;
    const tool = {
      type: 'tool',
      id: newId('call_'),
      name,
      executed: false,
      state: { status: 'running', input, metadata: {} },
      time: { created: nowMs() },
    };
    msg.content.push(tool);
    const ordinal = msg.content.length - 1;
    emitSession('session.tool.input.started', session, { sessionID: sid, assistantMessageID: msg.id, ordinal, id: tool.id, name });
    emitSession('session.tool.called', session, { sessionID: sid, assistantMessageID: msg.id, id: tool.id, name, input });
    await sleep(timing.step);
    if (run.cancelled) return false;
    tool.time = { ...tool.time, ran: nowMs(), completed: nowMs() };
    if (error) {
      tool.state = { status: 'error', input, error: { type: 'ToolError', message: error }, content: [] };
      emitSession('session.tool.failed', session, { sessionID: sid, assistantMessageID: msg.id, id: tool.id, name, error: tool.state.error, content: [] });
    } else {
      const content = [{ type: 'text', text: output ?? '' }];
      tool.state = { status: 'completed', input, content, metadata: {} };
      emitSession('session.tool.success', session, { sessionID: sid, assistantMessageID: msg.id, id: tool.id, name, content, metadata: {}, executed: false });
    }
    return true;
  }

  function addPendingPermission(session, perm) {
    getList(state.permissions, session.id).push(perm);
    emitSession('permission.asked', session, { ...perm });
    return perm;
  }
  function askPermission(session, run, { action = 'bash', resources, message }) {
    const perm = {
      id: newId('per_'),
      sessionID: session.id,
      action,
      resources: [...resources],
      save: [...resources],
      metadata: {},
      ...(message ? { message } : {}),
    };
    addPendingPermission(session, perm);
    return new Promise((resolve) => {
      run.pendingPermission = { id: perm.id, resolve };
    });
  }
  function askForm(session, run, formDef) {
    const form = { id: newId('frm_'), sessionID: session.id, title: formDef.title, metadata: {}, fields: formDef.fields };
    getList(state.forms, session.id).push(form);
    emitSession('form.created', session, { form });
    return new Promise((resolve) => {
      run.pendingForm = { id: form.id, resolve };
    });
  }

  function finishRun(session, run, { outcome = 'succeeded', error = null } = {}) {
    const sid = session.id;
    if (state.runs.get(sid) !== run) return;
    state.runs.delete(sid);
    state.running.delete(sid);
    for (const m of state.messages.get(sid) ?? []) {
      if (m.type === 'assistant' && typeof m.time?.completed !== 'number') {
        m.time = { ...m.time, streamed: nowMs(), completed: nowMs() };
      }
    }
    const idle = { id: newId('msg_'), time: { created: nowMs() }, type: 'idle', outcome };
    if (error) idle.error = error;
    addMessage(session, idle);
    session.outcome = outcome;
    const t = nowMs();
    session.time = { ...session.time, idle: t, updated: t };
    delete session.time.busy;
    if (outcome === 'succeeded') emitSession('session.execution.succeeded', session, { sessionID: sid });
    else if (outcome === 'interrupted') emitSession('session.execution.interrupted', session, { sessionID: sid });
    else emitSession('session.execution.failed', session, { sessionID: sid, error });
    emitSession('session.idle', session, { sessionID: sid });
    const st = state.steers.get(sid);
    if (st && st.length) {
      const next = st.shift();
      if (next) {
        startRun(session, next.text, { userMessageAdded: true });
        return;
      }
    }
    const q = state.queues.get(sid);
    if (q && q.length) {
      const next = q.shift();
      if (next) startRun(session, next.text, { userMessageAdded: true });
    }
  }

  function startRun(session, text, { userMessageAdded = false } = {}) {
    const sid = session.id;
    if (state.running.has(sid)) return;
    state.running.add(sid);
    const run = { cancelled: false, pendingPermission: null, pendingForm: null, demoWaiting: null };
    state.runs.set(sid, run);
    const t = nowMs();
    // busy precisa ficar estritamente à frente do idle anterior (heurística time.busy > time.idle).
    const prevIdle = typeof session.time.idle === 'number' ? session.time.idle : 0;
    session.time = { ...session.time, busy: Math.max(t, prevIdle + 1), updated: t };
    let userMsg = null;
    if (!userMessageAdded) {
      userMsg = { id: newId('msg_'), time: { created: t }, text, type: 'user' };
      addMessage(session, userMsg);
    }
    emitSession('session.execution.started', session, { sessionID: sid });
    emitSession('session.inbox.delivered', session, { sessionID: sid, id: userMsg?.id ?? newId('msg_') });
    Promise.resolve()
      .then(() => conversation(session, run, text))
      .then(
        (result) => {
          if (run.cancelled || !result) return;
          finishRun(session, run, result);
        },
        (err) => {
          if (run.cancelled) return;
          finishRun(session, run, { outcome: 'failed', error: { type: 'MockError', message: String(err?.message || err) } });
        },
      );
  }

  function interruptSession(session) {
    const sid = session.id;
    const run = state.runs.get(sid);
    if (!run) return false;
    run.cancelled = true;
    for (const p of state.permissions.get(sid) ?? []) {
      emitSession('permission.replied', session, { sessionID: sid, requestID: p.id, reply: 'reject' });
    }
    state.permissions.set(sid, []);
    for (const f of state.forms.get(sid) ?? []) {
      emitSession('form.cancelled', session, { id: f.id, sessionID: sid });
    }
    state.forms.set(sid, []);
    const pp = run.pendingPermission;
    const pf = run.pendingForm;
    run.pendingPermission = null;
    run.pendingForm = null;
    try {
      pp?.resolve('interrupted');
    } catch {
      /* ignore */
    }
    try {
      pf?.resolve(null);
    } catch {
      /* ignore */
    }
    state.queues.delete(sid);
    state.steers.delete(sid);
    finishRun(session, run, { outcome: 'interrupted' });
    return true;
  }

  // ------------------------------------------------------------------ cenários
  async function conversation(session, run, text) {
    const lower = String(text).toLowerCase();
    const trimmed = String(text).trim();
    if (/^responda\s+apenas:\s*ok/i.test(trimmed)) return conversationShortOk(session, run);
    if (/\[perm\]|permiss|deploy|terminal/.test(lower)) return conversationPermission(session, run, lower);
    if (/\[form\]|formul/.test(lower)) return conversationForm(session, run);
    if (/\[err|erro simulado|falha simulada|simulate error/.test(lower)) return conversationError(session, run);
    if (/\[long|longo|detalhad/.test(lower)) return conversationLong(session, run);
    return conversationDefault(session, run, trimmed);
  }

  async function conversationShortOk(session, run) {
    const msg = beginAssistant(session, run);
    if (!(await streamReasoning(session, run, msg, 'Pedido simples: responder apenas "ok".', 16))) return null;
    if (!(await streamText(session, run, msg, 'ok', 4))) return null;
    endAssistant(session, msg, 'stop');
    return { outcome: 'succeeded' };
  }

  async function conversationDefault(session, run, trimmed) {
    const msg = beginAssistant(session, run);
    if (!(await streamReasoning(session, run, msg, 'Mensagem recebida pelo mock. Vou responder de forma direta e curta.'))) return null;
    const snippet = trimmed.replace(/\s+/g, ' ').slice(0, 80);
    const reply =
      `Entendido! Recebi sua mensagem: **"${snippet}"**.\n\n` +
      'Este é o **mock** do OpenCode. Envie mensagens com `[perm]`, `[form]`, `[erro]` ou `[longo]` para ver outros cenários.';
    if (!(await streamText(session, run, msg, reply, 12))) return null;
    endAssistant(session, msg, 'stop');
    return { outcome: 'succeeded' };
  }

  async function conversationPermission(session, run, lower) {
    const sid = session.id;
    const cmd = lower.includes('deploy') ? 'npm run deploy' : 'npm run build:android';
    const msg = beginAssistant(session, run);
    if (!(await streamReasoning(session, run, msg, 'O pedido envolve executar um comando no terminal. Vou pedir permissão antes.'))) return null;
    if (!(await streamText(session, run, msg, 'Vou executar um comando no terminal. Preciso da sua permissão para continuar:', 12))) return null;
    const tool = {
      type: 'tool',
      id: newId('call_'),
      name: 'bash',
      executed: false,
      state: { status: 'running', input: { command: cmd, description: 'Executa o comando no terminal do PC' }, metadata: {} },
      time: { created: nowMs() },
    };
    msg.content.push(tool);
    emitSession('session.tool.input.started', session, { sessionID: sid, assistantMessageID: msg.id, id: tool.id, name: 'bash' });
    emitSession('session.tool.called', session, { sessionID: sid, assistantMessageID: msg.id, id: tool.id, name: 'bash', input: tool.state.input });
    const decision = await askPermission(session, run, { action: 'bash', resources: [cmd], message: `Permitir executar "${cmd}"?` });
    if (run.cancelled || decision == null) return null;
    await sleep(timing.step);
    if (run.cancelled) return null;
    tool.time = { ...tool.time, ran: nowMs(), completed: nowMs() };
    if (decision === 'reject') {
      tool.state = { status: 'error', input: tool.state.input, error: { type: 'PermissionRejected', message: 'Permissão recusada pelo usuário.' }, content: [] };
      emitSession('session.tool.failed', session, { sessionID: sid, assistantMessageID: msg.id, id: tool.id, name: 'bash', error: tool.state.error, content: [] });
      endAssistant(session, msg, 'tool-calls');
      const msg2 = beginAssistant(session, run);
      if (!(await streamText(session, run, msg2, 'Sem problemas — **não executei** o comando. Se quiser, posso tentar outra abordagem.', 10))) return null;
      endAssistant(session, msg2, 'stop');
      return { outcome: 'succeeded' };
    }
    const output = `$ ${cmd}\n> app@1.0.0 build:android\n> ./gradlew assembleDebug\n\nBUILD SUCCESSFUL in 42s\n12 actionable tasks: 12 executed`;
    tool.state = { status: 'completed', input: tool.state.input, content: [{ type: 'text', text: output }], metadata: { exit: 0 } };
    emitSession('session.tool.success', session, { sessionID: sid, assistantMessageID: msg.id, id: tool.id, name: 'bash', content: tool.state.content, metadata: { exit: 0 }, executed: false });
    endAssistant(session, msg, 'tool-calls');
    const msg2 = beginAssistant(session, run);
    if (!(await streamText(session, run, msg2, `Comando executado com sucesso (permissão: \`${decision}\`). O build terminou sem erros.`, 10))) return null;
    endAssistant(session, msg2, 'stop');
    return { outcome: 'succeeded' };
  }

  async function conversationForm(session, run) {
    const msg = beginAssistant(session, run);
    if (!(await streamText(session, run, msg, 'Antes de continuar, preciso de algumas informações:', 12))) return null;
    endAssistant(session, msg, 'stop');
    const answer = await askForm(session, run, {
      title: 'Configuração do deploy',
      fields: [
        { key: 'nome', type: 'string', title: 'Seu nome', description: 'Como devo te chamar?', required: true, placeholder: 'Ex.: SnyX' },
        { key: 'porta', type: 'integer', title: 'Porta do servidor', description: 'Entre 1024 e 65535', required: true, default: 8787, minimum: 1024, maximum: 65535 },
        { key: 'tailscale', type: 'boolean', title: 'Usar Tailscale?', description: 'Acesso remoto fora de casa', default: true },
        {
          key: 'recursos',
          type: 'multiselect',
          title: 'Recursos extras',
          options: [
            { value: 'notif', label: 'Notificações' },
            { value: 'voz', label: 'Voz' },
            { value: 'logs', label: 'Logs' },
          ],
          default: ['notif'],
        },
      ],
    });
    if (run.cancelled || answer == null) return null;
    const msg2 = beginAssistant(session, run);
    let summary = '';
    try {
      summary = JSON.stringify(answer);
    } catch {
      summary = String(answer);
    }
    const reply = `Obrigado! Respostas recebidas:\n\n\`\`\`json\n${summary}\n\`\`\`\n\nCom isso, sigo com a configuração.`;
    if (!(await streamText(session, run, msg2, reply, 12))) return null;
    endAssistant(session, msg2, 'stop');
    return { outcome: 'succeeded' };
  }

  async function conversationError(session, run) {
    const sid = session.id;
    const msg = beginAssistant(session, run);
    if (!(await streamReasoning(session, run, msg, 'Vou tentar responder, mas o provedor pode falhar (cenário de erro).', 20))) return null;
    if (!(await streamText(session, run, msg, 'Vou tentar responder…', 10))) return null;
    const error = { type: 'ProviderError', message: 'Falha simulada do provedor (HTTP 503).' };
    endAssistant(session, msg, 'error', { error });
    emitSession('session.step.failed', session, { sessionID: sid, assistantMessageID: msg.id, error });
    return { outcome: 'failed', error };
  }

  async function conversationLong(session, run) {
    const sid = session.id;
    const msg = beginAssistant(session, run);
    if (!(await streamReasoning(session, run, msg, 'O usuário quer uma resposta detalhada. Vou ler o protocolo primeiro e depois resumir os pontos principais em markdown.'))) return null;
    if (
      !(await streamText(
        session,
        run,
        msg,
        '## Plano de verificação\n\nVou **inspecionar** os arquivos principais e rodar os testes. Depois resumo os resultados.\n\n- Ler o protocolo\n- Conferir a ponte\n- Rodar `node --test`\n',
        14,
      ))
    )
      return null;
    if (
      !(await runTool(session, run, msg, {
        name: 'read',
        input: { path: 'mobile-remote/PROTOCOL.md', limit: 40 },
        output: '# Oobliterated Remote — Protocolo v1\n\nContrato entre a ponte e o app PWA...\n(conteúdo simulado pelo mock)',
      }))
    )
      return null;
    endAssistant(session, msg, 'tool-calls');
    const msg2 = beginAssistant(session, run);
    if (!(await streamReasoning(session, run, msg2, 'Leitura concluída. Agora vou escrever o resumo final com os pontos de atenção.'))) return null;
    const finalText =
      '### Resumo\n\nTudo certo por aqui. Os pontos principais são:\n\n' +
      '1. **Escopo trancado** no projeto `Oobliterated`.\n' +
      '2. *Streaming* ao vivo via SSE com throttle por sessão.\n' +
      '3. Permissões e formulários pendentes aparecem em destaque.\n\n' +
      '> Dica: use o botão de parar se a execução demorar.\n\n' +
      '```js\nconst ok = await fetch("/api/health").then((r) => r.json());\nconsole.log(ok.app); // "oob-remote"\n```\n\n' +
      'Mais detalhes em [documentação](https://example.com/docs).';
    if (!(await streamText(session, run, msg2, finalText, 16))) return null;
    endAssistant(session, msg2, 'stop');
    return { outcome: 'succeeded' };
  }

  // ------------------------------------------------------------------ demo
  let demoContinuePermission = null;
  let demoContinueForm = null;

  function seedDemo() {
    const now = nowMs();
    const min = 60000;
    const modelMax = { id: DEFAULT_MODEL.id, providerID: 'opencode', variant: 'max' };
    const modelLow = { id: DEFAULT_MODEL.id, providerID: 'opencode', variant: 'low' };

    // A) Orchestrator — sessão rica, ociosa, com histórico variado
    const orch = buildSession({
      projectID: allowedProjectId,
      directory: projectDir,
      title: 'Orchestrator',
      agent: 'build',
      model: modelMax,
      createdAt: now - 240 * min,
      updatedAt: now - 12 * min,
      busyAt: now - 231 * min,
      idleAt: now - 12 * min,
      outcome: 'succeeded',
      cost: 0.0142,
      tokens: { input: 48210, output: 5120, reasoning: 1380, cache: { read: 312400, write: 0 } },
    });
    const om = state.messages.get(orch.id);
    om.push({ id: 'msg_demo_o1', time: { created: now - 239 * min }, type: 'user', text: 'Organize o plano do app mobile e da ponte do PC.' });
    om.push({
      id: 'msg_demo_o2',
      time: { created: now - 238 * min, firstToken: now - 238 * min + 900, streamed: now - 237 * min, completed: now - 237 * min },
      type: 'assistant',
      agent: 'build',
      model: modelMax,
      content: [
        { type: 'reasoning', text: 'Vou dividir o trabalho em duas frentes: o app PWA (Designer) e a ponte Node (Builder), seguindo o PROTOCOL.md.', time: { created: now - 238 * min, completed: now - 238 * min + 800 } },
        {
          type: 'text',
          text: '## Plano\n\nVou dividir o trabalho em duas frentes:\n\n1. **App PWA** — interface mobile-first, escura e instalável.\n2. **Ponte do PC** — Node puro, escopo trancado no projeto `Oobliterated`.\n\n> As duas seguem o mesmo contrato: `PROTOCOL.md`.',
        },
      ],
      finish: 'stop',
      tokens: { input: 4200, output: 380, reasoning: 120, cache: { read: 20480, write: 0 } },
      cost: 0.0021,
    });
    om.push({ id: 'msg_demo_o3', time: { created: now - 236 * min }, type: 'user', text: 'Pode revisar o protocolo e apontar riscos?' });
    om.push({
      id: 'msg_demo_o4',
      time: { created: now - 235 * min, completed: now - 235 * min + 300 },
      type: 'shell',
      shellID: 'sh_demo_1',
      command: 'git status --short',
      status: 'exited',
      exit: 0,
      output: { output: ' M mobile-remote/PROTOCOL.md\n?? mobile-remote/bridge/\n', cursor: 0, size: 48, truncated: false },
    });
    om.push({
      id: 'msg_demo_o5',
      time: { created: now - 234 * min, firstToken: now - 234 * min + 700, streamed: now - 233 * min, completed: now - 233 * min },
      type: 'assistant',
      agent: 'build',
      model: modelMax,
      content: [
        { type: 'reasoning', text: 'Preciso ler o protocolo e registrar os riscos principais. Vou usar a ferramenta de leitura.', time: { created: now - 234 * min, completed: now - 234 * min + 650 } },
        {
          type: 'tool',
          id: 'call_demo_read1',
          name: 'read',
          executed: false,
          state: {
            status: 'completed',
            input: { path: 'mobile-remote/PROTOCOL.md' },
            content: [{ type: 'text', text: '# Oobliterated Remote — Protocolo v1\n\n(conteúdo simulado pelo mock para demonstração)' }],
            metadata: {},
          },
          time: { created: now - 234 * min + 800, ran: now - 234 * min + 900, completed: now - 233 * min - 500 },
        },
        {
          type: 'tool',
          id: 'call_demo_search1',
          name: 'grep',
          executed: false,
          state: {
            status: 'error',
            input: { pattern: 'TODO', path: 'mobile-remote' },
            error: { type: 'ToolError', message: 'Nenhum arquivo encontrado (simulado).' },
            content: [],
          },
          time: { created: now - 233 * min - 400, ran: now - 233 * min - 350, completed: now - 233 * min - 300 },
        },
      ],
      finish: 'tool-calls',
      tokens: { input: 5100, output: 210, reasoning: 140, cache: { read: 31200, write: 0 } },
      cost: 0.0028,
    });
    om.push({
      id: 'msg_demo_o6',
      time: { created: now - 232 * min, firstToken: now - 232 * min + 800, streamed: now - 231 * min, completed: now - 231 * min },
      type: 'assistant',
      agent: 'build',
      model: modelMax,
      content: [
        { type: 'reasoning', text: 'Já li o protocolo. Vou resumir os riscos: vazamento de escopo, SSE sem throttle e body grande.', time: { created: now - 232 * min, completed: now - 232 * min + 700 } },
        {
          type: 'text',
          text: '### Riscos apontados\n\n- **Vazamento de escopo**: sessões de outros projetos precisam responder `404` em *todas* as rotas.\n- **SSE sem controle**: aplicar throttle de ~200 ms por sessão com trailing edge.\n- **Upload grande**: limite de 256 KB no corpo JSON.\n\n```js\nif (!scope.sessionAllowed(session, projectID)) throw notFound();\n```\n\nReferência: [PROTOCOL.md](https://example.com/protocol) — seção 3.',
        },
      ],
      finish: 'stop',
      tokens: { input: 5400, output: 420, reasoning: 180, cache: { read: 42800, write: 0 } },
      cost: 0.0031,
    });
    om.push({ id: 'msg_demo_o7', time: { created: now - 231 * min }, type: 'synthetic', text: 'Resumo automático (deve ser omitido pela ponte).' });
    om.push({ id: 'msg_demo_o8', time: { created: now - 12 * min }, type: 'idle', outcome: 'succeeded' });

    // B) App PWA Android — rodando agora (streaming ao vivo pelo ticker do demo)
    const app = buildSession({
      projectID: allowedProjectId,
      directory: projectDir,
      title: 'App PWA Android',
      agent: 'build',
      model: modelMax,
      createdAt: now - 3 * min,
      updatedAt: now - 2 * 1000,
      busyAt: now - 3 * min,
      cost: 0.0031,
      tokens: { input: 11200, output: 940, reasoning: 410, cache: { read: 84200, write: 0 } },
    });
    const am = state.messages.get(app.id);
    am.push({ id: 'msg_demo_a1', time: { created: now - 3 * min + 200 }, type: 'user', text: 'Implemente a tela de chat do app com streaming ao vivo.' });
    am.push({
      id: 'msg_demo_a2',
      time: { created: now - 2 * min + 800, firstToken: now - 2 * min + 1500 },
      type: 'assistant',
      agent: 'build',
      model: modelMax,
      content: [
        { type: 'reasoning', text: 'Vou montar a tela de chat: primeiro o layout do composer, depois os cartões de permissão e por fim o streaming das mensagens.', time: { created: now - 2 * min + 800, completed: now - 2 * min + 1400 } },
        { type: 'text', text: 'Estou montando a tela de chat agora: primeiro o layout do composer, depois os cartões de permissão e' },
      ],
    });
    const appRun = { cancelled: false, pendingPermission: null, pendingForm: null, demoWaiting: null };
    state.running.add(app.id);
    state.runs.set(app.id, appRun);
    const tickerRemainder = ' por fim o streaming das mensagens em tempo real. Tudo isso atualiza sozinho pelo SSE.';
    let tickerPos = 0;
    const tick = () => {
      if (!state.sessions.has(app.id) || state.runs.get(app.id) !== appRun) return;
      const msg = am[am.length - 1];
      const part = msg?.content?.[1];
      if (!part) return;
      if (tickerPos < tickerRemainder.length) {
        const delta = tickerRemainder.slice(tickerPos, tickerPos + 6);
        tickerPos += 6;
        part.text += delta;
        emitSession('session.text.delta', app, { sessionID: app.id, assistantMessageID: msg.id, ordinal: 1, delta });
        const timer = setTimeout(tick, 1400);
        if (timer.unref) timer.unref();
        state.demoTimers.add(timer);
      } else {
        msg.finish = 'stop';
        msg.time = { ...msg.time, streamed: nowMs(), completed: nowMs() };
        emitSession('session.step.ended', app, { sessionID: app.id, assistantMessageID: msg.id, finish: 'stop' });
        finishRun(app, appRun, { outcome: 'succeeded' });
      }
    };
    {
      const timer = setTimeout(tick, 1400);
      if (timer.unref) timer.unref();
      state.demoTimers.add(timer);
    }

    // C) Corrigir login mobile — aguardando permissão
    const login = buildSession({
      projectID: allowedProjectId,
      directory: projectDir,
      title: 'Corrigir login mobile',
      agent: 'build',
      model: modelMax,
      createdAt: now - 18 * min,
      updatedAt: now - 35 * 1000,
      busyAt: now - 2 * min,
      cost: 0.0009,
      tokens: { input: 2300, output: 310, reasoning: 95, cache: { read: 18400, write: 0 } },
    });
    const lm = state.messages.get(login.id);
    lm.push({ id: 'msg_demo_l1', time: { created: now - 17 * min }, type: 'user', text: 'Rode o build do app Android e me diga se passou.' });
    const loginAssistant = {
      id: 'msg_demo_l2',
      time: { created: now - 90 * 1000, firstToken: now - 88 * 1000 },
      type: 'assistant',
      agent: 'build',
      model: modelMax,
      content: [
        { type: 'reasoning', text: 'Para validar a correção do login preciso compilar o app Android com Gradle.', time: { created: now - 90 * 1000, completed: now - 89 * 1000 } },
        { type: 'text', text: 'Vou rodar o build do app para validar a correção do login.' },
        {
          type: 'tool',
          id: 'call_demo_build1',
          name: 'bash',
          executed: false,
          state: { status: 'running', input: { command: 'npm run build:android' }, metadata: {} },
          time: { created: now - 60 * 1000, ran: now - 59 * 1000 },
        },
      ],
    };
    lm.push(loginAssistant);
    const loginRun = { cancelled: false, pendingPermission: null, pendingForm: null, demoWaiting: 'permission' };
    state.running.add(login.id);
    state.runs.set(login.id, loginRun);
    addPendingPermission(login, {
      id: 'per_demo_build',
      sessionID: login.id,
      action: 'bash',
      resources: ['npm run build:android'],
      save: ['npm run build:android'],
      metadata: {},
      message: 'Executar o build do app Android?',
    });

    async function continueDemoPermission(session, run, perm, decision) {
      const msgs = state.messages.get(session.id) ?? [];
      const assistant = msgs.find((m) => m.type === 'assistant' && typeof m.time?.completed !== 'number');
      const tool = assistant?.content?.find((p) => p.type === 'tool');
      if (tool) {
        tool.time = { ...tool.time, completed: nowMs() };
        if (decision === 'reject') {
          tool.state = { status: 'error', input: tool.state.input, error: { type: 'PermissionRejected', message: 'Permissão recusada pelo usuário.' }, content: [] };
          emitSession('session.tool.failed', session, { sessionID: session.id, assistantMessageID: assistant.id, id: tool.id, name: tool.name, error: tool.state.error, content: [] });
        } else {
          tool.state = {
            status: 'completed',
            input: tool.state.input,
            content: [{ type: 'text', text: '$ npm run build:android\n> gradlew assembleDebug\n\nBUILD SUCCESSFUL in 42s\n12 actionable tasks: 12 executed' }],
            metadata: { exit: 0 },
          };
          emitSession('session.tool.success', session, { sessionID: session.id, assistantMessageID: assistant.id, id: tool.id, name: tool.name, content: tool.state.content, metadata: { exit: 0 }, executed: false });
        }
        endAssistant(session, assistant, 'tool-calls');
      }
      const msg = beginAssistant(session, run);
      const text =
        decision === 'reject'
          ? `Tudo bem, **não executei** \`${perm.resources?.[0] ?? 'o comando'}\`. O login continua sem validação do build — me avise se quiser tentar de outro jeito.`
          : `Build concluído com sucesso! ✅\n\n- Comando: \`${perm.resources?.[0] ?? ''}\`\n- Permissão: \`${decision}\`\n- Resultado: **BUILD SUCCESSFUL** em 42s\n\nO login mobile está pronto para testar.`;
      if (!(await streamText(session, run, msg, text, 10))) return null;
      endAssistant(session, msg, 'stop');
      return { outcome: 'succeeded' };
    }
    demoContinuePermission = continueDemoPermission;

    // D) Revisar README — aguardando formulário
    const readme = buildSession({
      projectID: allowedProjectId,
      directory: projectDir,
      title: 'Revisar README',
      agent: 'plan',
      model: modelMax,
      createdAt: now - 45 * min,
      updatedAt: now - 50 * 1000,
      busyAt: now - 80 * 1000,
      cost: 0.0006,
      tokens: { input: 1800, output: 180, reasoning: 60, cache: { read: 9200, write: 0 } },
    });
    const rm = state.messages.get(readme.id);
    rm.push({ id: 'msg_demo_r1', time: { created: now - 44 * min }, type: 'user', text: 'Revise o README do projeto e me pergunte o que precisar.' });
    rm.push({
      id: 'msg_demo_r2',
      time: { created: now - 43 * min, firstToken: now - 43 * min + 500, streamed: now - 42 * min, completed: now - 42 * min },
      type: 'assistant',
      agent: 'plan',
      model: modelMax,
      content: [
        { type: 'reasoning', text: 'Antes de reescrever o README preciso confirmar algumas preferências com o usuário.', time: { created: now - 43 * min, completed: now - 43 * min + 300 } },
        {
          type: 'text',
          text: 'Antes de reescrever o README, preciso confirmar algumas preferências:\n\n- Qual nome/crédito usar?\n- Qual porta documentar como padrão?\n- O guia deve incluir Tailscale?',
        },
      ],
      finish: 'stop',
      tokens: { input: 1800, output: 180, reasoning: 60, cache: { read: 9200, write: 0 } },
      cost: 0.0006,
    });
    const readmeRun = { cancelled: false, pendingPermission: null, pendingForm: null, demoWaiting: 'form' };
    state.running.add(readme.id);
    state.runs.set(readme.id, readmeRun);
    const readmeForm = {
      id: 'frm_demo_readme',
      sessionID: readme.id,
      title: 'Preferências do README',
      metadata: {},
      fields: [
        { key: 'autor', type: 'string', title: 'Crédito / autor', description: 'Nome que aparece no topo do README', required: true, placeholder: 'Ex.: SnyX' },
        { key: 'porta', type: 'integer', title: 'Porta padrão documentada', description: 'Entre 1024 e 65535', required: true, default: 8787, minimum: 1024, maximum: 65535 },
        { key: 'tailscale', type: 'boolean', title: 'Incluir seção de Tailscale?', description: 'Acesso remoto fora de casa', default: true },
        {
          key: 'secoes',
          type: 'multiselect',
          title: 'Seções extras',
          options: [
            { value: 'seguranca', label: 'Segurança' },
            { value: 'firewall', label: 'Firewall' },
            { value: 'autostart', label: 'Iniciar com o Windows' },
            { value: 'testes', label: 'Testes' },
          ],
          default: ['seguranca', 'testes'],
        },
      ],
    };
    getList(state.forms, readme.id).push(readmeForm);
    function continueDemoForm(session, run, form, answer) {
      const msg = beginAssistant(session, run);
      let summary = '';
      try {
        summary = JSON.stringify(answer);
      } catch {
        summary = String(answer);
      }
      const text = `Perfeito, obrigado! Vou atualizar o README com suas preferências:\n\n\`\`\`json\n${summary}\n\`\`\`\n\nAssim que terminar, aviso por aqui.`;
      return (async () => {
        if (!(await streamText(session, run, msg, text, 10))) return null;
        endAssistant(session, msg, 'stop');
        return { outcome: 'succeeded' };
      })();
    }
    demoContinueForm = continueDemoForm;

    // E) Sub-sessão (parentID) — badge "sub"
    const sub = buildSession({
      projectID: allowedProjectId,
      directory: projectDir,
      title: 'explore: mapa de arquivos',
      agent: 'explore',
      model: modelLow,
      parentID: orch.id,
      createdAt: now - 230 * min,
      updatedAt: now - 226 * min,
      busyAt: now - 230 * min,
      idleAt: now - 226 * min,
      outcome: 'succeeded',
    });
    const sm = state.messages.get(sub.id);
    sm.push({ id: 'msg_demo_s1', time: { created: now - 229 * min }, type: 'user', text: 'Mapeie os arquivos de mobile-remote.' });
    sm.push({
      id: 'msg_demo_s2',
      time: { created: now - 228 * min, firstToken: now - 228 * min + 300, streamed: now - 228 * min + 900, completed: now - 228 * min + 900 },
      type: 'assistant',
      agent: 'explore',
      model: modelLow,
      content: [{ type: 'text', text: 'Arquivos encontrados:\n\n- `mobile-remote/PROTOCOL.md`\n- `mobile-remote/app/` (PWA)\n- `mobile-remote/bridge/` (ponte Node)' }],
      finish: 'stop',
      tokens: { input: 900, output: 90, reasoning: 0, cache: { read: 3200, write: 0 } },
      cost: 0.0002,
    });
    sm.push({ id: 'msg_demo_s3', time: { created: now - 226 * min }, type: 'idle', outcome: 'succeeded' });

    // F) Sessão arquivada
    const arch = buildSession({
      projectID: allowedProjectId,
      directory: projectDir,
      title: 'Experimento antigo (arquivado)',
      agent: 'build',
      model: modelMax,
      createdAt: now - 3 * 24 * 60 * min,
      updatedAt: now - 24 * 60 * min,
      busyAt: now - 3 * 24 * 60 * min + 500,
      idleAt: now - 24 * 60 * min,
      archivedAt: now - 24 * 60 * min,
      outcome: 'succeeded',
    });
    const arm = state.messages.get(arch.id);
    arm.push({ id: 'msg_demo_x1', time: { created: now - 3 * 24 * 60 * min + 200 }, type: 'user', text: 'Teste antigo de integração contínua.' });
    arm.push({
      id: 'msg_demo_x2',
      time: { created: now - 3 * 24 * 60 * min + 800, completed: now - 24 * 60 * min },
      type: 'assistant',
      agent: 'build',
      model: modelMax,
      content: [{ type: 'text', text: 'Experimento concluído e arquivado. Nada para fazer aqui.' }],
      finish: 'stop',
    });
    arm.push({ id: 'msg_demo_x3', time: { created: now - 24 * 60 * min }, type: 'idle', outcome: 'succeeded' });

    // G) Sem título — a ponte deriva o título da primeira mensagem do usuário
    const untitled = buildSession({
      projectID: allowedProjectId,
      directory: projectDir,
      agent: 'build',
      model: modelMax,
      createdAt: now - 6 * min,
      updatedAt: now - 5 * min,
      busyAt: now - 6 * min,
      idleAt: now - 5 * min,
      outcome: 'succeeded',
    });
    const um = state.messages.get(untitled.id);
    um.push({ id: 'msg_demo_u1', time: { created: now - 6 * min + 100 }, type: 'user', text: 'verifica o build do projeto por favor, quero saber se está tudo certo com os testes' });
    um.push({
      id: 'msg_demo_u2',
      time: { created: now - 6 * min + 500, completed: now - 5 * min },
      type: 'assistant',
      agent: 'build',
      model: modelMax,
      content: [{ type: 'text', text: 'Build verificado: **42 testes passaram** e nenhum erro encontrado.' }],
      finish: 'stop',
    });
    um.push({ id: 'msg_demo_u3', time: { created: now - 5 * min }, type: 'idle', outcome: 'succeeded' });

    // Sessões de OUTRO projeto (devem ser invisíveis pela ponte)
    const foreign = buildSession({
      projectID: OTHER_PROJECT_ID,
      directory: OTHER_PROJECT_DIR,
      title: 'Sessão de outro projeto (não deve aparecer)',
      agent: 'build',
      model: modelMax,
      createdAt: now - 30 * min,
      updatedAt: now - 20 * min,
      idleAt: now - 20 * min,
      busyAt: now - 30 * min,
      outcome: 'succeeded',
    });
    state.messages.get(foreign.id).push({ id: 'msg_demo_f1', time: { created: now - 29 * min }, type: 'user', text: 'Mensagem privada de outro projeto.' });
    const foreign2 = buildSession({
      projectID: OTHER_PROJECT_ID,
      directory: OTHER_PROJECT_DIR,
      title: 'Outro projeto com permissão pendente',
      agent: 'build',
      model: modelMax,
      createdAt: now - 10 * min,
      updatedAt: now - 1 * min,
      busyAt: now - 1 * min,
    });
    state.running.add(foreign2.id);
    state.runs.set(foreign2.id, { cancelled: false, pendingPermission: null, pendingForm: null, demoWaiting: null });
    addPendingPermission(foreign2, {
      id: 'per_foreign_demo',
      sessionID: foreign2.id,
      action: 'bash',
      resources: ['rm -rf /tmp/outro-projeto'],
      save: [],
      metadata: {},
      message: 'Permissão de outro projeto (deve ser ignorada).',
    });
  }

  if (demo) seedDemo();

  // ------------------------------------------------------------------ HTTP helpers
  function sendJson(res, status, obj) {
    const body = JSON.stringify(obj);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
    res.end(body);
  }
  function sendError(res, status, tag, message) {
    sendJson(res, status, { _tag: tag, message });
  }
  function readJson(req, maxBytes = 4 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      let done = false;
      req.on('data', (c) => {
        if (done) return;
        size += c.length;
        if (size > maxBytes) {
          done = true;
          reject(Object.assign(new Error('payload too large'), { status: 413 }));
          req.resume();
          return;
        }
        chunks.push(c);
      });
      req.on('end', () => {
        if (done) return;
        done = true;
        const text = Buffer.concat(chunks).toString('utf8').trim();
        if (!text) return resolve(undefined);
        try {
          resolve(JSON.parse(text));
        } catch {
          reject(Object.assign(new Error('invalid json'), { status: 400 }));
        }
      });
      req.on('error', (e) => {
        if (!done) {
          done = true;
          reject(e);
        }
      });
    });
  }
  function authed(req) {
    const h = req.headers.authorization || '';
    const m = /^Basic\s+(.+)$/i.exec(h);
    if (!m) return false;
    const decoded = Buffer.from(m[1], 'base64').toString('utf8');
    return decoded === `opencode:${password}`;
  }

  // ------------------------------------------------------------------ rotas
  async function handle(req, res) {
    const url = new URL(req.url, 'http://mock.local');
    const pathname = url.pathname;
    const method = req.method || 'GET';

    if (!authed(req)) {
      sendError(res, 401, 'UnauthorizedError', 'Unauthorized');
      return;
    }

    // ---------- admin (testes)
    if (pathname.startsWith('/__mock/')) {
      if (method === 'GET' && pathname === '/__mock/state') {
        sendJson(res, 200, { sessions: [...state.sessions.keys()], running: [...state.running], sseClients: state.sseClients.size, eventCount: state.eventCount });
        return;
      }
      if (method === 'POST' && pathname === '/__mock/emit') {
        const body = (await readJson(req)) ?? {};
        let location = body.location;
        if (location === undefined) {
          const sid = body.data?.sessionID ?? body.data?.session?.id ?? body.data?.form?.sessionID;
          location = state.sessions.get(sid)?.location?.directory ?? projectDir;
        }
        if (location && typeof location === 'object') location = location.directory;
        const evt = broadcast(String(body.type ?? 'mock.event'), body.data ?? {}, location === null ? null : location);
        sendJson(res, 200, { ok: true, event: evt });
        return;
      }
      if (method === 'POST' && pathname === '/__mock/sessions') {
        const body = (await readJson(req)) ?? {};
        const directory = body.location?.directory ?? body.directory ?? projectDir;
        const project = state.projects.find((p) => p.id === body.projectID) ?? getOrCreateProject(directory);
        const session = buildSession({
          projectID: body.projectID ?? project.id,
          directory,
          title: body.title,
          agent: body.agent,
          model: body.model,
          parentID: body.parentID,
          createdAt: body.time?.created,
          updatedAt: body.time?.updated,
          busyAt: body.time?.busy,
          idleAt: body.time?.idle,
          archivedAt: body.time?.archived,
          outcome: body.outcome,
          cost: body.cost,
          tokens: body.tokens,
        });
        if (Array.isArray(body.messages)) for (const m of body.messages) addMessage(session, deepClone(m));
        if (Array.isArray(body.permissions)) for (const p of body.permissions) getList(state.permissions, session.id).push({ ...p, sessionID: session.id });
        if (Array.isArray(body.forms)) for (const f of body.forms) getList(state.forms, session.id).push({ ...f, sessionID: session.id });
        if (body.running === true) {
          state.running.add(session.id);
          // busy coerente com "rodando" (heurística time.busy > time.idle do contrato)
          session.time = { ...session.time, busy: nowMs(), idle: undefined };
          delete session.time.idle;
          state.runs.set(session.id, { cancelled: false, pendingPermission: null, pendingForm: null, demoWaiting: null });
        }
        if (body.emit === true) emitSession('session.created', session, { sessionID: session.id, projectID: session.projectID, location: session.location, title: session.title });
        sendJson(res, 200, { data: publicSession(session) });
        return;
      }
      if (method === 'POST' && pathname === '/__mock/sse/close') {
        let closed = 0;
        for (const r of [...state.sseClients]) {
          try {
            r.destroy();
            closed += 1;
          } catch {
            /* ignore */
          }
        }
        state.sseClients.clear();
        sendJson(res, 200, { ok: true, closed });
        return;
      }
      sendError(res, 404, 'NotFoundError', 'Admin route not found');
      return;
    }

    // ---------- info / projetos / catálogo
    if (method === 'GET' && pathname === '/api/info') {
      sendJson(res, 200, {
        version: MOCK_VERSION,
        pid: process.pid,
        hostname: 'MOCK-PC',
        urls: [actualUrl],
        paths: { tmp: path.join(process.cwd(), '.mock-tmp') },
        capabilities: { persistentPty: false },
      });
      return;
    }
    if (method === 'GET' && pathname === '/api/location') {
      const directory = url.searchParams.get('location[directory]') || projectDir;
      const project = getOrCreateProject(directory);
      sendJson(res, 200, { directory, project: { id: project.id, directory, canonical: project.canonical } });
      return;
    }
    if (method === 'GET' && pathname === '/api/project') {
      sendJson(res, 200, deepClone(state.projects));
      return;
    }
    if (method === 'GET' && pathname === '/api/agent') {
      const directory = url.searchParams.get('location[directory]') || projectDir;
      sendJson(res, 200, { location: { directory }, data: deepClone(AGENTS) });
      return;
    }
    if (method === 'GET' && pathname === '/api/model') {
      const directory = url.searchParams.get('location[directory]') || projectDir;
      sendJson(res, 200, { location: { directory }, data: deepClone(MODELS) });
      return;
    }
    if (method === 'GET' && pathname === '/api/model/default') {
      const directory = url.searchParams.get('location[directory]') || projectDir;
      sendJson(res, 200, { location: { directory }, data: deepClone(DEFAULT_MODEL) });
      return;
    }

    // ---------- SSE
    if (method === 'GET' && pathname === '/api/event') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write(`data: ${JSON.stringify({ id: newId('evt_'), type: 'server.connected', data: {} })}\n\n`);
      state.sseClients.add(res);
      res.on('close', () => {
        state.sseClients.delete(res);
      });
      return;
    }

    // ---------- sessões: coleções
    if (pathname === '/api/session/active' && method === 'GET') {
      const data = {};
      for (const sid of state.running) data[sid] = { type: 'running' };
      sendJson(res, 200, { data });
      return;
    }

    if (pathname === '/api/session' && method === 'GET') {
      const project = url.searchParams.get('project');
      const archivedParam = url.searchParams.get('archived');
      const limit = Math.max(1, Math.min(200, Number.parseInt(url.searchParams.get('limit') ?? '50', 10) || 50));
      let offset = 0;
      const cursor = url.searchParams.get('cursor');
      if (cursor) {
        try {
          const c = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
          if (Number.isInteger(c?.o) && c.o >= 0) offset = c.o;
        } catch {
          sendError(res, 400, 'InvalidCursorError', 'Invalid cursor');
          return;
        }
      }
      let list = [...state.sessions.values()];
      if (project) list = list.filter((s) => s.projectID === project);
      if (archivedParam === 'true') list = list.filter((s) => (s.time?.archived ?? 0) > 0);
      else if (archivedParam === 'false' || archivedParam === null) list = list.filter((s) => !((s.time?.archived ?? 0) > 0));
      list.sort((a, b) => (b.time?.created ?? 0) - (a.time?.created ?? 0));
      const page = list.slice(offset, offset + limit);
      const next = offset + limit < list.length ? Buffer.from(JSON.stringify({ o: offset + limit })).toString('base64url') : null;
      const previous = offset > 0 ? Buffer.from(JSON.stringify({ o: Math.max(0, offset - limit) })).toString('base64url') : null;
      sendJson(res, 200, { data: page.map(publicSession), cursor: { previous, next } });
      return;
    }

    if (pathname === '/api/session' && method === 'POST') {
      const body = (await readJson(req)) ?? {};
      const directory = body.location?.directory ?? projectDir;
      const project = getOrCreateProject(directory);
      const session = buildSession({
        projectID: project.id,
        directory,
        title: typeof body.title === 'string' ? body.title : undefined,
        agent: typeof body.agent === 'string' ? body.agent : undefined,
        model: body.model && typeof body.model === 'object' ? body.model : undefined,
        parentID: typeof body.parentID === 'string' ? body.parentID : undefined,
      });
      emitSession('session.created', session, {
        sessionID: session.id,
        projectID: session.projectID,
        location: session.location,
        ...(session.title ? { title: session.title } : {}),
        ...(session.agent ? { agent: session.agent } : {}),
      });
      sendJson(res, 200, { data: publicSession(session) });
      return;
    }

    // ---------- sessões: item
    const sm = /^\/api\/session\/([^/]+)(?:\/(.*))?$/.exec(pathname);
    if (sm) {
      const sid = decodeURIComponent(sm[1]);
      const rest = sm[2] ?? '';
      const session = state.sessions.get(sid);
      if (!session) {
        sendError(res, 404, 'SessionNotFoundError', 'Session not found');
        return;
      }
      if (rest === '' && method === 'GET') {
        sendJson(res, 200, { data: publicSession(session) });
        return;
      }
      if (rest === '' && method === 'PATCH') {
        const body = (await readJson(req)) ?? {};
        let renamed = null;
        if (body.title !== undefined && body.title !== null && typeof body.title === 'string') {
          session.title = body.title;
          renamed = body.title;
        }
        if (body.archived === true) {
          session.time = { ...session.time, archived: nowMs(), updated: nowMs() };
          emitSession('session.archived', session, { sessionID: sid });
        } else if (body.archived === false) {
          if (session.time.archived !== undefined) delete session.time.archived;
          session.time = { ...session.time, updated: nowMs() };
          emitSession('session.unarchived', session, { sessionID: sid });
        }
        if (renamed !== null) {
          session.time = { ...session.time, updated: nowMs() };
          emitSession('session.renamed', session, { sessionID: sid, title: renamed });
        }
        res.writeHead(204);
        res.end();
        return;
      }
      if (rest === '' && method === 'DELETE') {
        const directory = loc(session);
        const run = state.runs.get(sid);
        if (run) run.cancelled = true;
        state.runs.delete(sid);
        state.running.delete(sid);
        state.queues.delete(sid);
        state.sessions.delete(sid);
        state.messages.delete(sid);
        state.permissions.delete(sid);
        state.forms.delete(sid);
        broadcast('session.deleted', { sessionID: sid }, directory);
        res.writeHead(204);
        res.end();
        return;
      }
      if (rest === 'prompt' && method === 'POST') {
        const body = (await readJson(req)) ?? {};
        const text = body.text;
        if (typeof text !== 'string' || !text.trim()) {
          sendError(res, 400, 'InvalidRequestError', 'text is required');
          return;
        }
        const delivery = body.delivery;
        if (delivery !== undefined && delivery !== null && delivery !== 'steer' && delivery !== 'queue') {
          sendError(res, 400, 'InvalidRequestError', 'Invalid delivery');
          return;
        }
        const inbox = {
          id: newId('msg_'),
          sessionID: sid,
          time: { created: nowMs() },
          type: 'user',
          payload: { text },
          delivery: delivery ?? 'steer',
        };
        if (state.running.has(sid)) {
          if (delivery === 'queue') {
            addMessage(session, { id: inbox.id, time: { created: nowMs() }, text, type: 'user' });
            const q = state.queues.get(sid) ?? [];
            q.push({ text });
            state.queues.set(sid, q);
            emitSession('session.inbox.enqueued', session, { sessionID: sid, id: inbox.id, delivery: 'queue' });
            sendJson(res, 200, { data: inbox });
            return;
          }
          // steer (ou padrão) com a sessão rodando: entra na próxima etapa, sem interromper a atual.
          addMessage(session, { id: inbox.id, time: { created: nowMs() }, text, type: 'user' });
          const st = state.steers.get(sid) ?? [];
          st.push({ text });
          state.steers.set(sid, st);
          emitSession('session.inbox.enqueued', session, { sessionID: sid, id: inbox.id, delivery: 'steer' });
          sendJson(res, 200, { data: inbox });
          return;
        }
        startRun(session, text);
        sendJson(res, 200, { data: inbox });
        return;
      }
      if (rest === 'interrupt' && method === 'POST') {
        const interrupted = interruptSession(session);
        sendJson(res, 200, { interrupted });
        return;
      }
      if (rest === 'compact' && method === 'POST') {
        const body = (await readJson(req)) ?? {};
        const comp = { id: newId('msg_'), time: { created: nowMs() }, type: 'compaction', status: 'completed', reason: 'manual', summary: 'Contexto compactado (mock).' };
        addMessage(session, comp);
        emitSession('session.compaction.started', session, { sessionID: sid, id: comp.id });
        emitSession('session.compaction.ended', session, { sessionID: sid, id: comp.id });
        sendJson(res, 200, { data: { id: comp.id, sessionID: sid, time: { created: comp.time.created }, type: 'compaction', payload: {}, delivery: body.delivery ?? 'steer' } });
        return;
      }
      if (rest === 'model' && method === 'POST') {
        const body = (await readJson(req)) ?? {};
        const m = body.model;
        if (!m || typeof m !== 'object' || typeof m.id !== 'string' || typeof m.providerID !== 'string') {
          sendError(res, 400, 'InvalidRequestError', 'model is required');
          return;
        }
        session.model = { id: m.id, providerID: m.providerID, ...(typeof m.variant === 'string' && m.variant ? { variant: m.variant } : {}) };
        session.time = { ...session.time, updated: nowMs() };
        emitSession('session.model.selected', session, { sessionID: sid, model: session.model });
        res.writeHead(204);
        res.end();
        return;
      }
      if (rest === 'agent' && method === 'POST') {
        const body = (await readJson(req)) ?? {};
        if (typeof body.agent !== 'string' || !body.agent) {
          sendError(res, 400, 'InvalidRequestError', 'agent is required');
          return;
        }
        session.agent = body.agent;
        session.time = { ...session.time, updated: nowMs() };
        emitSession('session.agent.selected', session, { sessionID: sid, agent: body.agent });
        res.writeHead(204);
        res.end();
        return;
      }
      if (rest === 'fork' && method === 'POST') {
        const body = (await readJson(req)) ?? {};
        const before = typeof body.before === 'string' ? body.before : null;
        const src = state.messages.get(sid) ?? [];
        let cut = src.length;
        if (before) {
          const idx = src.findIndex((m) => m.id === before);
          if (idx < 0) {
            sendError(res, 400, 'InvalidRequestError', 'Message not found for fork');
            return;
          }
          cut = idx;
        }
        const forked = buildSession({
          projectID: session.projectID,
          directory: loc(session),
          title: session.title ? `${session.title} (fork)` : undefined,
          agent: session.agent,
          model: session.model,
        });
        const copied = deepClone(src.slice(0, cut));
        state.messages.set(forked.id, copied);
        forked.fork = { sessionID: sid, boundary: { type: before ? 'before' : 'through', messageID: before ?? copied[copied.length - 1]?.id ?? '' } };
        emitSession('session.forked', forked, { sessionID: forked.id, parentID: sid, boundary: forked.fork.boundary });
        sendJson(res, 200, { data: publicSession(forked) });
        return;
      }
      if (rest === 'message' && method === 'GET') {
        const orderParam = url.searchParams.get('order');
        const limit = Math.max(1, Math.min(1000, Number.parseInt(url.searchParams.get('limit') ?? '50', 10) || 50));
        let offset = 0;
        const cursor = url.searchParams.get('cursor');
        if (cursor && orderParam !== null) {
          // Igual ao OpenCode real: o cursor já embute a ordenação e não aceita `order` junto.
          sendError(res, 400, 'InvalidCursorError', 'Cursor cannot be combined with order');
          return;
        }
        // Sem `order`: asc por padrão; com cursor (gerado por uma consulta desc), desc.
        const order = orderParam === 'asc' ? 'asc' : orderParam === 'desc' ? 'desc' : cursor ? 'desc' : 'asc';
        if (cursor) {
          try {
            const c = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
            if (!Number.isInteger(c?.o) || c.o < 0) throw new Error('bad');
            offset = c.o;
          } catch {
            sendError(res, 400, 'InvalidCursorError', 'Invalid cursor');
            return;
          }
        }
        const all = state.messages.get(sid) ?? [];
        const ordered = order === 'desc' ? [...all].reverse() : [...all];
        const page = ordered.slice(offset, offset + limit);
        const next = offset + limit < ordered.length ? Buffer.from(JSON.stringify({ v: 1, o: offset + limit })).toString('base64url') : null;
        const previous = offset > 0 ? Buffer.from(JSON.stringify({ v: 1, o: Math.max(0, offset - limit) })).toString('base64url') : null;
        sendJson(res, 200, { data: deepClone(page), cursor: { previous, next } });
        return;
      }
      if (rest === 'permission' && method === 'GET') {
        sendJson(res, 200, { data: deepClone(state.permissions.get(sid) ?? []) });
        return;
      }
      const pm = /^permission\/([^/]+)\/reply$/.exec(rest);
      if (pm && method === 'POST') {
        const rid = decodeURIComponent(pm[1]);
        const body = (await readJson(req)) ?? {};
        if (!['once', 'always', 'reject'].includes(body.decision)) {
          sendError(res, 400, 'InvalidRequestError', 'Invalid decision');
          return;
        }
        let found = null;
        let ownerSid = null;
        for (const [s, list] of state.permissions) {
          const idx = list.findIndex((p) => p.id === rid);
          if (idx >= 0) {
            found = list.splice(idx, 1)[0];
            ownerSid = s;
            break;
          }
        }
        if (!found) {
          sendError(res, 404, 'PermissionNotFoundError', 'Permission request not found');
          return;
        }
        const owner = state.sessions.get(ownerSid);
        state.lastPermissionReply = { sessionID: ownerSid, requestID: rid, decision: body.decision, ...(typeof body.message === 'string' ? { message: body.message } : {}) };
        emitSession('permission.replied', owner, { sessionID: ownerSid, requestID: rid, reply: body.decision });
        const run = state.runs.get(ownerSid);
        if (run) {
          if (run.pendingPermission?.id === rid) {
            const resolve = run.pendingPermission.resolve;
            run.pendingPermission = null;
            resolve(body.decision);
          } else if (run.demoWaiting === 'permission' && owner && demoContinuePermission) {
            run.demoWaiting = null;
            demoContinuePermission(owner, run, found, body.decision)
              .then((result) => {
                if (result && !run.cancelled) finishRun(owner, run, result);
              })
              .catch(() => {});
          }
        }
        res.writeHead(204);
        res.end();
        return;
      }
      if (rest === 'form' && method === 'GET') {
        sendJson(res, 200, { data: deepClone(state.forms.get(sid) ?? []) });
        return;
      }
      const fm = /^form\/([^/]+)\/reply$/.exec(rest);
      if (fm && method === 'POST') {
        const fid = decodeURIComponent(fm[1]);
        const body = (await readJson(req)) ?? {};
        const answer = body.answer;
        if (!answer || typeof answer !== 'object' || Array.isArray(answer)) {
          sendError(res, 400, 'FormInvalidAnswerError', 'answer must be an object');
          return;
        }
        // localiza sem remover (valida antes)
        let found = null;
        let ownerSid = null;
        for (const [s, list] of state.forms) {
          const hit = list.find((f) => f.id === fid);
          if (hit) {
            found = hit;
            ownerSid = s;
            break;
          }
        }
        if (!found) {
          sendError(res, 404, 'FormNotFoundError', 'Form not found');
          return;
        }
        const invalid = validateFormAnswer(found.fields, answer);
        if (invalid) {
          sendError(res, 400, 'FormInvalidAnswerError', invalid);
          return;
        }
        state.forms.get(ownerSid).splice(state.forms.get(ownerSid).indexOf(found), 1);
        state.lastFormAnswer = { id: fid, answer: deepClone(answer) };
        const owner = state.sessions.get(ownerSid);
        emitSession('form.replied', owner, { id: fid, sessionID: ownerSid, answer });
        const run = state.runs.get(ownerSid);
        if (run) {
          if (run.pendingForm?.id === fid) {
            const resolve = run.pendingForm.resolve;
            run.pendingForm = null;
            resolve(answer);
          } else if (run.demoWaiting === 'form' && owner && demoContinueForm) {
            run.demoWaiting = null;
            demoContinueForm(owner, run, found, answer)
              .then((result) => {
                if (result && !run.cancelled) finishRun(owner, run, result);
              })
              .catch(() => {});
          }
        }
        res.writeHead(204);
        res.end();
        return;
      }
      sendError(res, 404, 'NotFoundError', 'Not found');
      return;
    }

    sendError(res, 404, 'NotFoundError', 'Not found');
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      const status = err?.status && Number.isInteger(err.status) ? err.status : 500;
      if (!res.headersSent) {
        if (err?.status === 400) sendError(res, 400, 'InvalidRequestError', err.message);
        else if (err?.status === 413) sendError(res, 413, 'PayloadTooLargeError', err.message);
        else sendError(res, 500, 'InternalError', String(err?.message || err));
      } else {
        try {
          res.end();
        } catch {
          /* ignore */
        }
      }
      if (status === 500) console.error('[mock] erro:', err);
    });
  });

  let actualUrl = `http://${host === '0.0.0.0' ? '127.0.0.1' : host}`;
  let port = 0;
  const heartbeat = setInterval(() => {
    for (const r of state.sseClients) {
      try {
        r.write(': heartbeat\n\n');
      } catch {
        /* ignore */
      }
    }
  }, 15000);
  if (heartbeat.unref) heartbeat.unref();

  function listen(p = options.port ?? 0, h = host) {
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(p, h, () => {
        port = server.address().port;
        const shownHost = h === '0.0.0.0' || h === '::' ? '127.0.0.1' : h;
        actualUrl = `http://${shownHost}:${port}`;
        resolve({ port, url: actualUrl });
      });
    });
  }

  function close() {
    return new Promise((resolve) => {
      clearInterval(heartbeat);
      for (const t of state.demoTimers) clearTimeout(t);
      state.demoTimers.clear();
      for (const run of state.runs.values()) run.cancelled = true;
      for (const r of [...state.sseClients]) {
        try {
          r.destroy();
        } catch {
          /* ignore */
        }
      }
      state.sseClients.clear();
      server.close(() => resolve());
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    });
  }

  return {
    server,
    listen,
    close,
    state,
    get url() {
      return actualUrl;
    },
    get port() {
      return port;
    },
    password,
    demo,
    timing,
  };
}

// ------------------------------------------------------------------ CLI
function parseArgs(argv) {
  const out = { host: '127.0.0.1', port: 31999, password: DEFAULT_MOCK_PASSWORD, projectDir: 'D:\\Oobliterated', fast: false, demo: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--port') out.port = Number.parseInt(next(), 10);
    else if (a === '--host') out.host = next();
    else if (a === '--password') out.password = next();
    else if (a === '--project-dir') out.projectDir = next();
    else if (a === '--fast') out.fast = true;
    else if (a === '--demo') out.demo = true;
    else if (a === '--help' || a === '-h') out.help = true;
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('Uso: node mock-opencode.mjs [--port 31999] [--host 127.0.0.1] [--password mock-secret] [--project-dir <pasta>] [--fast] [--demo]');
    return;
  }
  const mock = createMockOpenCode(args);
  const { url, port } = await mock.listen(args.port, args.host);
  console.log(`MOCK_READY ${JSON.stringify({ url, password: args.password, port, demo: args.demo })}`);
  if (args.demo) {
    console.log('Mock em modo DEMO: sessões, mensagens, permissão e formulário de exemplo carregados.');
    console.log('Dicas de prompt: [perm] (permissão), [form] (formulário), [erro] (falha), [longo] (resposta longa), "Responda apenas: ok".');
  }
  const shutdown = () => {
    mock.close().then(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  main().catch((err) => {
    console.error('[mock] falha ao iniciar:', err);
    process.exit(1);
  });
}
