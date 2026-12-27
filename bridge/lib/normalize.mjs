// Funções puras de normalização (OpenCode → protocolo da ponte).

export function toNum(v, d = 0) {
  return typeof v === 'number' && Number.isFinite(v) ? v : d;
}

export function normalizeTokens(t) {
  const tk = t && typeof t === 'object' ? t : {};
  return {
    input: toNum(tk.input),
    output: toNum(tk.output),
    reasoning: toNum(tk.reasoning),
    cacheRead: toNum(tk.cache?.read),
  };
}

export function truncateWithMarker(text, max = 20000, marker = '… (saída truncada)') {
  const s = typeof text === 'string' ? text : String(text ?? '');
  if (s.length <= max) return s;
  return s.slice(0, max) + marker;
}

export function clipNotice(text, max = 300) {
  const s = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
  return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
}

/** Título derivado da primeira mensagem do usuário (1ª linha, até 48 chars, reticências). */
export function titleFromUserText(text) {
  if (typeof text !== 'string') return 'Nova sessão';
  const line = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (!line) return 'Nova sessão';
  return line.length > 48 ? line.slice(0, 47).trimEnd() + '…' : line;
}

export function resolveTitle(explicitTitle, firstUserText) {
  const t = typeof explicitTitle === 'string' ? explicitTitle.trim() : '';
  if (t) return t;
  if (typeof firstUserText === 'string' && firstUserText.trim()) return titleFromUserText(firstUserText);
  return 'Nova sessão';
}

/** Referência de modelo normalizada { id, providerID, variant, name }. */
export function normalizeModelRef(model, modelNames) {
  if (!model || typeof model !== 'object' || typeof model.id !== 'string') return null;
  const providerID = typeof model.providerID === 'string' ? model.providerID : null;
  const variant = typeof model.variant === 'string' && model.variant ? model.variant : null;
  const key = `${providerID ?? ''}/${model.id}`;
  const name = modelNames instanceof Map ? modelNames.get(key) ?? null : null;
  return { id: model.id, providerID, variant, name };
}

/** Índice de nomes de modelos a partir da lista normalizada de modelos. */
export function modelNameMap(models) {
  const map = new Map();
  for (const m of Array.isArray(models) ? models : []) {
    if (m && m.id && m.providerID) map.set(`${m.providerID}/${m.id}`, m.name || m.id);
  }
  return map;
}

export function normalizeSessionSummary(session, { title, running = false, pendingPermissions = 0, pendingForms = 0, modelNames = null } = {}) {
  const time = session?.time && typeof session.time === 'object' ? session.time : {};
  const pp = Math.max(0, toNum(pendingPermissions));
  const pf = Math.max(0, toNum(pendingForms));
  return {
    id: String(session?.id ?? ''),
    title: title || resolveTitle(session?.title, null),
    parentID: typeof session?.parentID === 'string' ? session.parentID : null,
    agent: typeof session?.agent === 'string' ? session.agent : null,
    model: normalizeModelRef(session?.model, modelNames),
    running: !!running,
    attention: pp + pf > 0,
    pendingPermissions: pp,
    pendingForms: pf,
    outcome: typeof session?.outcome === 'string' ? session.outcome : null,
    archived: toNum(time.archived) > 0,
    cost: toNum(session?.cost),
    tokens: normalizeTokens(session?.tokens),
    createdAt: toNum(time.created),
    updatedAt: toNum(time.updated, toNum(time.created)),
    busyAt: typeof time.busy === 'number' ? time.busy : null,
    idleAt: typeof time.idle === 'number' ? time.idle : null,
  };
}

export function normalizeAgents(list) {
  const seen = new Set();
  const out = [];
  for (const a of Array.isArray(list) ? list : []) {
    if (!a || typeof a !== 'object') continue;
    if (typeof a.id !== 'string' || !a.id) continue;
    if (a.hidden === true) continue;
    if (a.mode === 'subagent') continue;
    if (seen.has(a.id)) continue;
    seen.add(a.id);
    out.push({
      id: a.id,
      name: typeof a.name === 'string' && a.name ? a.name : a.id,
      description: typeof a.description === 'string' ? a.description : '',
      mode: a.mode === 'all' ? 'all' : 'primary',
    });
  }
  return out;
}

export function normalizeModels(list) {
  const seen = new Set();
  const out = [];
  for (const m of Array.isArray(list) ? list : []) {
    if (!m || typeof m !== 'object') continue;
    if (m.type !== 'chat') continue;
    if (m.enabled === false) continue;
    const id = typeof m.id === 'string' && m.id ? m.id : typeof m.modelID === 'string' ? m.modelID : null;
    if (!id || typeof m.providerID !== 'string' || !m.providerID) continue;
    const key = `${m.providerID}/${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const variants = [];
    for (const v of Array.isArray(m.variants) ? m.variants : []) {
      const vid = typeof v === 'string' ? v : v && typeof v.id === 'string' ? v.id : null;
      if (vid && !variants.includes(vid)) variants.push(vid);
    }
    out.push({
      key,
      id,
      providerID: m.providerID,
      name: typeof m.name === 'string' && m.name ? m.name : id,
      providerName: typeof m.provider === 'string' && m.provider ? m.provider : m.providerID,
      variants,
    });
  }
  return out;
}

export function normalizePermission(p, sessionTitle) {
  if (!p || typeof p !== 'object') return null;
  const out = {
    id: String(p.id ?? ''),
    sessionID: String(p.sessionID ?? ''),
    action: typeof p.action === 'string' ? p.action : 'unknown',
    resources: Array.isArray(p.resources) ? p.resources.map((r) => String(r)) : [],
    save: Array.isArray(p.save) ? p.save.map((r) => String(r)) : [],
    metadata: p.metadata && typeof p.metadata === 'object' && !Array.isArray(p.metadata) ? p.metadata : {},
  };
  if (typeof p.message === 'string' && p.message) out.message = p.message;
  if (p.source !== undefined) out.source = p.source;
  if (typeof sessionTitle === 'string' && sessionTitle) out.sessionTitle = sessionTitle;
  return out;
}

export function normalizeForm(f, sessionTitle) {
  if (!f || typeof f !== 'object' || typeof f.id !== 'string') return null;
  const out = {
    id: f.id,
    sessionID: typeof f.sessionID === 'string' ? f.sessionID : '',
    title: typeof f.title === 'string' ? f.title : '',
    metadata: f.metadata && typeof f.metadata === 'object' ? f.metadata : {},
    fields: Array.isArray(f.fields) ? f.fields : [],
  };
  if (typeof sessionTitle === 'string' && sessionTitle) out.sessionTitle = sessionTitle;
  return out;
}

function normalizeError(err) {
  if (err == null) return null;
  if (typeof err === 'string') return { type: 'error', message: err };
  if (typeof err === 'object') {
    let message = typeof err.message === 'string' ? err.message : '';
    if (!message) {
      try {
        message = JSON.stringify(err);
      } catch {
        message = 'Erro';
      }
    }
    return { type: typeof err.type === 'string' && err.type ? err.type : 'error', message };
  }
  return { type: 'error', message: String(err) };
}

function aggregateToolOutput(content) {
  if (!Array.isArray(content) || content.length === 0) return undefined;
  const parts = [];
  for (const item of content) {
    if (!item || typeof item !== 'object') continue;
    if (item.type === 'text' && typeof item.text === 'string') {
      parts.push(item.text);
    } else if (item.type === 'file') {
      const uri = typeof item.uri === 'string' ? item.uri : '';
      const name = (typeof item.name === 'string' && item.name) || uri.split(/[\\/]/).filter(Boolean).pop() || 'arquivo';
      parts.push(`[arquivo: ${name}]`);
    }
  }
  if (parts.length === 0) return undefined;
  return truncateWithMarker(parts.join('\n'), 20000);
}

function normalizeToolInput(input) {
  if (input && typeof input === 'object' && !Array.isArray(input)) return input;
  if (typeof input === 'string') {
    const s = input.trim();
    if (!s) return {};
    try {
      const parsed = JSON.parse(s);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

const TOOL_STATUSES = new Set(['streaming', 'running', 'completed', 'error']);

function normalizeToolPart(p) {
  const state = p?.state && typeof p.state === 'object' ? p.state : {};
  const status = TOOL_STATUSES.has(state.status) ? state.status : 'running';
  const part = {
    type: 'tool',
    id: typeof p.id === 'string' ? p.id : '',
    name: typeof p.name === 'string' ? p.name : 'tool',
    status,
    input: normalizeToolInput(state.input),
    startedAt: toNum(p.time?.created, toNum(p.time?.ran)),
  };
  if (state.content !== undefined) {
    const output = aggregateToolOutput(state.content);
    if (output !== undefined) part.output = output;
  }
  if (state.error !== undefined) {
    const e = normalizeError(state.error);
    if (e) part.error = e.message;
  } else if (typeof state.error === 'string') {
    part.error = state.error;
  }
  if (typeof p.time?.completed === 'number') part.completedAt = p.time.completed;
  return part;
}

function noticeFor(m) {
  if (m.type === 'system') {
    const text = clipNotice(typeof m.text === 'string' ? m.text : typeof m.description === 'string' ? m.description : '');
    return text ? `Aviso do sistema: ${text}` : 'Aviso do sistema';
  }
  if (m.type === 'shell') {
    const cmd = clipNotice(typeof m.command === 'string' ? m.command : '', 200);
    const st = typeof m.status === 'string' && m.status ? ` (${m.status})` : '';
    return cmd ? `Shell: ${cmd}${st}` : `Shell${st}`;
  }
  if (m.type === 'compaction') {
    if (m.status === 'completed') {
      const sum = clipNotice(typeof m.summary === 'string' ? m.summary : '', 180);
      return sum ? `Contexto compactado: ${sum}` : 'Contexto compactado';
    }
    if (m.status === 'failed') {
      const e = normalizeError(m.error);
      return e ? `Falha ao compactar contexto: ${clipNotice(e.message, 180)}` : 'Falha ao compactar contexto';
    }
    return 'Compactando contexto…';
  }
  return m.type;
}

const OMIT_TYPES = new Set([
  'synthetic',
  'skill',
  'agent-selected',
  'agent-switched',
  'model-selected',
  'model-switched',
  'location-switched',
]);

/**
 * Normaliza uma mensagem crua do OpenCode para `NormalizedMessage`.
 * Retorna null para tipos que devem ser omitidos.
 */
export function normalizeMessage(m, { sessionRunning = false, modelNames = null } = {}) {
  if (!m || typeof m !== 'object') return null;
  const type = m.type;
  const createdAt = toNum(m.time?.created);

  if (type === 'user') {
    return { id: m.id, type: 'user', createdAt, text: typeof m.text === 'string' ? m.text : '' };
  }

  if (type === 'assistant') {
    const completedAt = typeof m.time?.completed === 'number' ? m.time.completed : null;
    const finish = typeof m.finish === 'string' ? m.finish : null;
    const streaming = completedAt === null || (!finish && sessionRunning);
    const parts = [];
    for (const p of Array.isArray(m.content) ? m.content : []) {
      if (!p || typeof p !== 'object') continue;
      if (p.type === 'reasoning') {
        parts.push({ type: 'reasoning', text: typeof p.text === 'string' ? p.text : '', done: !streaming || typeof p.time?.completed === 'number' });
      } else if (p.type === 'text') {
        parts.push({ type: 'text', text: typeof p.text === 'string' ? p.text : '' });
      } else if (p.type === 'tool') {
        parts.push(normalizeToolPart(p));
      }
    }
    const error = normalizeError(m.error);
    let outcome = null;
    if (error || finish === 'error') outcome = 'failed';
    else if (finish === 'stop' || finish === 'length' || finish === 'tool-calls') outcome = 'succeeded';
    return {
      id: m.id,
      type: 'assistant',
      createdAt,
      completedAt,
      parts,
      agent: typeof m.agent === 'string' ? m.agent : null,
      model: normalizeModelRef(m.model, modelNames),
      finish,
      outcome,
      error,
      streaming,
    };
  }

  if (type === 'idle') {
    return {
      id: m.id,
      type: 'idle',
      createdAt,
      outcome: typeof m.outcome === 'string' ? m.outcome : null,
      error: normalizeError(m.error),
    };
  }

  if (type === 'system' || type === 'shell' || type === 'compaction') {
    return { id: m.id, type: 'notice', createdAt, text: noticeFor(m) };
  }

  if (OMIT_TYPES.has(type)) return null;
  return null;
}
