/* Oobliterated Remote — PWA do celular (JS puro, sem dependências, sem innerHTML). */
(() => {
  'use strict';

  /* ============================================================
   * Constantes e utilitários básicos
   * ============================================================ */
  const APP_VERSION = '1.0.0';
  const TOKEN_KEY = 'oob.token.v1';
  const CACHE_KEY = 'oob.cache.v1';
  const SETTINGS_KEY = 'oob.settings.v1';
  const SVG_NS = ['http', '://www.w3.org', '/2000/svg'].join('');
  const MAX_PROMPT = 32000;
  const SESSION_PAGE = 100;

  const $ = (sel, root = document) => root.querySelector(sel);

  function el(tag, cls, ...children) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    append(node, children);
    return node;
  }
  function append(parent, children) {
    for (const c of children) {
      if (c == null || c === false || c === '') continue;
      if (Array.isArray(c)) append(parent, c);
      else if (c instanceof Node) parent.appendChild(c);
      else parent.appendChild(document.createTextNode(String(c)));
    }
    return parent;
  }
  function attrs(node, map) {
    for (const [k, v] of Object.entries(map || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') node.className = node.className ? `${node.className} ${v}` : String(v);
      else if (k === 'style') Object.assign(node.style, v);
      else node.setAttribute(k, v === true ? '' : String(v));
    }
    return node;
  }
  function icon(name, cls = '') {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', ('ic ' + cls).trim());
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    const use = document.createElementNS(SVG_NS, 'use');
    use.setAttribute('href', '#i-' + name);
    svg.appendChild(use);
    return svg;
  }
  function spinner(cls = '') {
    return el('span', ('spin ' + cls).trim());
  }
  function clear(node) {
    if (node) node.replaceChildren();
    return node;
  }
  let reducedMotionQuery = null;
  try {
    reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  } catch {
    reducedMotionQuery = null;
  }
  function reducedMotion() {
    return !!(reducedMotionQuery && reducedMotionQuery.matches);
  }
  // Anima só entradas genuinamente novas; nós reaproveitados nunca reiniciam a animação.
  function animateEnter(node, delayMs = 0) {
    if (!node || reducedMotion()) return;
    node.classList.remove('enter');
    void node.offsetWidth;
    node.style.animationDelay = delayMs > 0 ? delayMs + 'ms' : '';
    node.classList.add('enter');
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      node.classList.remove('enter');
      node.style.animationDelay = '';
    };
    node.addEventListener('animationend', finish, { once: true });
    window.setTimeout(finish, delayMs + 420);
  }
  // Re-toca uma animação de expansão só quando o usuário abre o bloco; nunca em rebuild automático.
  function replayOpening(node) {
    if (!node || reducedMotion()) return;
    node.classList.remove('opening');
    void node.offsetWidth;
    node.classList.add('opening');
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      node.classList.remove('opening');
    };
    node.addEventListener('animationend', finish, { once: true });
    window.setTimeout(finish, 320);
  }
  // Reconcilia filhos por identidade: remove só o que saiu e move/insere só o que mudou de lugar.
  function reconcileChildren(parent, desired) {
    if (!parent) return;
    const keep = new Set(desired);
    for (let n = parent.firstChild; n;) {
      const next = n.nextSibling;
      if (!keep.has(n)) n.remove();
      n = next;
    }
    for (let i = 0; i < desired.length; i++) {
      const node = desired[i];
      if (node && parent.children[i] !== node) parent.insertBefore(node, parent.children[i] || null);
    }
  }
  function safeStorageGet(store, key) {
    try {
      return store.getItem(key);
    } catch {
      return null;
    }
  }
  function safeStorageSet(store, key, value) {
    try {
      store.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  }
  function safeStorageRemove(store, key) {
    try {
      store.removeItem(key);
    } catch {}
  }
  function clampText(s, max) {
    const str = typeof s === 'string' ? s : String(s ?? '');
    return str.length > max ? str.slice(0, max - 1) + '…' : str;
  }
  function clipText(s, max) {
    return clampText(s, max);
  }
  function debounce(fn, ms) {
    let timer = null;
    const wrapped = (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        fn(...args);
      }, ms);
    };
    wrapped.cancel = () => {
      clearTimeout(timer);
      timer = null;
    };
    return wrapped;
  }
  function encodeId(id) {
    return encodeURIComponent(String(id ?? ''));
  }

  /* ---------- Formatação pt-BR ---------- */
  const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  let fmtUsd = null;
  try {
    fmtUsd = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 4 });
  } catch {
    fmtUsd = null;
  }
  function relTime(ts) {
    const n = Number(ts);
    if (!Number.isFinite(n) || n <= 0) return '';
    const diff = Date.now() - n;
    if (diff < 45000) return 'agora';
    const min = Math.floor(diff / 60000);
    if (min < 60) return `há ${min} min`;
    const h = Math.floor(min / 60);
    if (h < 24) return `há ${h} h`;
    const d = Math.floor(h / 24);
    if (d < 7) return `há ${d} ${d === 1 ? 'dia' : 'dias'}`;
    const dt = new Date(n);
    const sameYear = dt.getFullYear() === new Date().getFullYear();
    return `${dt.getDate()} ${MONTHS[dt.getMonth()]}${sameYear ? '' : ' ' + dt.getFullYear()}`;
  }
  function fmtClock(ts) {
    const n = Number(ts);
    if (!Number.isFinite(n) || n <= 0) return '';
    const d = new Date(n);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  function fmtCost(cost) {
    const n = Number(cost);
    if (!Number.isFinite(n) || n <= 0) return '';
    if (fmtUsd) return fmtUsd.format(n);
    return 'US$ ' + n.toFixed(4);
  }
  function compactNumber(n) {
    const v = Number(n);
    if (!Number.isFinite(v) || v <= 0) return '0';
    if (v >= 1e6) return (v / 1e6).toFixed(1).replace('.', ',') + 'M';
    if (v >= 1e4) return (v / 1e3).toFixed(0) + 'k';
    if (v >= 1000) return (v / 1e3).toFixed(1).replace('.', ',') + 'k';
    return String(Math.round(v));
  }
  function totalTokens(t) {
    if (!t || typeof t !== 'object') return 0;
    return ['input', 'output', 'reasoning', 'cacheRead'].reduce((sum, k) => sum + (Number.isFinite(Number(t[k])) ? Math.max(0, Number(t[k])) : 0), 0);
  }
  function fmtDuration(ms) {
    const n = Number(ms);
    if (!Number.isFinite(n) || n < 0) return '';
    if (n < 1000) return `${Math.round(n)} ms`;
    if (n < 60000) return `${(n / 1000).toFixed(1).replace('.', ',')} s`;
    const m = Math.floor(n / 60000);
    const s = Math.round((n % 60000) / 1000);
    if (m < 60) return `${m} min${s ? ' ' + s + ' s' : ''}`;
    return `${Math.floor(m / 60)} h ${m % 60} min`;
  }
  function plural(n, one, many) {
    return `${n} ${n === 1 ? one : many}`;
  }
  function normSearch(s) {
    return String(s ?? '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  }
  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(String(text));
        return true;
      }
    } catch {}
    try {
      const ta = el('textarea');
      ta.value = String(text);
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
  function vibrate(pattern) {
    try {
      if (navigator.vibrate) navigator.vibrate(pattern);
    } catch {}
  }
  function isStandalone() {
    try {
      return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true || isNativeShell();
    } catch {
      return false;
    }
  }

  /* ============================================================
   * Estado global
   * ============================================================ */
  const state = {
    token: safeStorageGet(localStorage, TOKEN_KEY) || '',
    serverName: '',
    projectLabel: '',
    version: '',
    server: null,
    project: null,
    agents: [],
    models: [],
    defaults: null,
    sessions: [],
    archived: [],
    pending: { permissions: [], forms: [] },
    bootstrapLoaded: false,
    loadedFromCache: false,
    stale: false,
    syncError: '',
    lastSyncAt: 0,
    initialLoading: false,
    homeFilter: 'all',
    homeSearch: '',
    route: { name: 'pair' },
    conn: { sse: 'idle', opencode: null, netOnline: typeof navigator.onLine === 'boolean' ? navigator.onLine : true },
    sseEverOpened: false,
    settings: { notifications: false },
    // UI transitória
    ui: {
      permBusy: new Map(),
      permError: new Map(),
      formDrafts: new Map(),
      drafts: new Map(),
      resolvedIds: new Set(),
      permMsgOpen: new Set(),
      formValues: new Map(),
      formUi: new Map(),
      permDraft: new Map(),
      wasRunning: new Map(),
      knownPending: null,
      knownNotified: new Set(),
      deferredInstall: null,
      installed: isStandalone(),
      pairNotice: '',
    },
  };

  function loadSettings() {
    try {
      const raw = safeStorageGet(localStorage, SETTINGS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          state.settings.notifications = parsed.notifications === true;
        }
      }
    } catch {}
  }
  function saveSettings() {
    safeStorageSet(localStorage, SETTINGS_KEY, JSON.stringify(state.settings));
  }

  /* Cache local (para abrir rápido e mostrar dados quando offline) */
  function loadCache() {
    try {
      const raw = safeStorageGet(localStorage, CACHE_KEY);
      if (!raw) return null;
      const c = JSON.parse(raw);
      if (!c || typeof c !== 'object') return null;
      return c;
    } catch {
      return null;
    }
  }
  let cacheSaveTimer = null;
  function saveCache() {
    clearTimeout(cacheSaveTimer);
    cacheSaveTimer = setTimeout(writeCacheNow, 250);
  }
  function writeCacheNow() {
    clearTimeout(cacheSaveTimer);
    cacheSaveTimer = null;
    if (!state.token) return;
    const chat = state.chat;
    let chatCache = state.cachedChat && typeof state.cachedChat === 'object' ? state.cachedChat : null;
    if (chat && chat.sessionId && Array.isArray(chat.messages) && chat.messages.length) {
      chatCache = {
        id: chat.sessionId,
        messages: chat.messages.slice(-50),
        olderCursor: chat.olderCursor || null,
        savedAt: Date.now(),
      };
    }
    state.cachedChat = chatCache;
    const payload = {
      v: 1,
      savedAt: state.lastSyncAt || Date.now(),
      serverName: state.serverName,
      projectLabel: state.projectLabel,
      version: state.version,
      server: state.server,
      project: state.project,
      agents: state.agents,
      models: state.models,
      defaults: state.defaults,
      sessions: state.sessions,
      archived: state.archived,
      pending: state.pending,
      chat: chatCache,
    };
    try {
      safeStorageSet(localStorage, CACHE_KEY, JSON.stringify(payload));
    } catch {}
  }
  function applyCache(c) {
    if (!c) return false;
    state.serverName = typeof c.serverName === 'string' ? c.serverName : state.serverName;
    state.projectLabel = typeof c.projectLabel === 'string' ? c.projectLabel : state.projectLabel;
    state.version = typeof c.version === 'string' ? c.version : state.version;
    if (c.server && typeof c.server === 'object') state.server = c.server;
    if (c.project && typeof c.project === 'object') state.project = c.project;
    if (Array.isArray(c.agents)) state.agents = c.agents;
    if (Array.isArray(c.models)) state.models = c.models;
    if (c.defaults && typeof c.defaults === 'object') state.defaults = c.defaults;
    if (Array.isArray(c.sessions)) state.sessions = c.sessions;
    if (Array.isArray(c.archived)) state.archived = c.archived;
    if (c.pending && typeof c.pending === 'object') {
      state.pending = {
        permissions: Array.isArray(c.pending.permissions) ? c.pending.permissions : [],
        forms: Array.isArray(c.pending.forms) ? c.pending.forms : [],
      };
    }
    state.lastSyncAt = Number(c.savedAt) || 0;
    state.loadedFromCache = true;
    state.bootstrapLoaded = true;
    state.cachedChat = c.chat && typeof c.chat === 'object' ? c.chat : null;
    return true;
  }
  function clearLocalData() {
    safeStorageRemove(localStorage, TOKEN_KEY);
    safeStorageRemove(localStorage, CACHE_KEY);
    state.token = '';
    state.serverName = '';
    state.projectLabel = '';
    state.version = '';
    state.server = null;
    state.project = null;
    state.agents = [];
    state.models = [];
    state.defaults = null;
    state.sessions = [];
    state.archived = [];
    state.pending = { permissions: [], forms: [] };
    state.bootstrapLoaded = false;
    state.loadedFromCache = false;
    state.stale = false;
    state.syncError = '';
    state.lastSyncAt = 0;
    state.cachedChat = null;
    state.ui.permBusy.clear();
    state.ui.permError.clear();
    state.ui.formDrafts.clear();
    state.ui.wasRunning.clear();
    state.ui.knownPending = null;
    state.ui.knownNotified.clear();
    ensureUiMaps();
    state.ui.resolvedIds.clear();
    state.ui.permMsgOpen.clear();
    state.ui.formValues.clear();
    state.ui.formUi.clear();
    state.ui.permDraft.clear();
    state.chat = null;
  }

  /* ============================================================
   * API
   * ============================================================ */
  class ApiError extends Error {
    constructor(message, info = {}) {
      super(message || 'Erro');
      this.name = 'ApiError';
      this.status = info.status || 0;
      this.code = info.code || '';
      this.network = !!info.network;
      this.body = info.body || null;
    }
  }

  async function api(path, opts = {}) {
    const headers = { Accept: 'application/json' };
    const useAuth = opts.auth !== false;
    if (useAuth && state.token) headers.Authorization = `Bearer ${state.token}`;
    let payload;
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(opts.body);
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeout || 20000);
    let res;
    try {
      res = await fetch(path, {
        method: opts.method || 'GET',
        headers,
        body: payload,
        cache: 'no-store',
        signal: ctrl.signal,
      });
    } catch {
      clearTimeout(timer);
      throw new ApiError('Sem resposta da ponte. Verifique a conexão.', { network: true, code: 'network_error' });
    }
    clearTimeout(timer);
    let raw = '';
    try {
      raw = await res.text();
    } catch {
      raw = '';
    }
    let data = null;
    if (raw) {
      try {
        data = JSON.parse(raw);
      } catch {
        data = null;
      }
    }
    if (!res.ok) {
      const errObj = data && typeof data === 'object' && data.error && typeof data.error === 'object' ? data.error : {};
      const code = typeof errObj.code === 'string' && errObj.code ? errObj.code : `http_${res.status}`;
      let message = typeof errObj.message === 'string' && errObj.message ? errObj.message : '';
      if (!message) {
        if (res.status === 401) message = 'Não autorizado. Pareie este celular novamente.';
        else if (res.status === 404) message = 'Não encontrado.';
        else if (res.status === 429) message = 'Muitas tentativas. Aguarde um instante.';
        else if (res.status === 503) message = 'Serviço indisponível no momento.';
        else message = `Falha na ponte (HTTP ${res.status}).`;
      }
      const err = new ApiError(message, { status: res.status, code, body: data });
      if (useAuth && res.status === 401) handleUnauthorized();
      throw err;
    }
    return data;
  }

  async function apiGet(path) {
    return api(path);
  }
  async function apiPost(path, body) {
    return api(path, { method: 'POST', body: body === undefined ? {} : body });
  }
  async function apiPatch(path, body) {
    return api(path, { method: 'PATCH', body });
  }
  async function apiDelete(path) {
    return api(path, { method: 'DELETE' });
  }

  function friendlyError(err) {
    if (!(err instanceof ApiError)) return 'Algo deu errado. Tente novamente.';
    if (err.code === 'network_error') return 'Sem conexão com a ponte.';
    if (err.code === 'rate_limited') return 'Muitas tentativas. Aguarde um minuto.';
    if (err.code === 'invalid_code') return 'Código inválido. Confira no terminal do PC.';
    if (err.code === 'opencode_offline') return 'O OpenCode está indisponível no PC.';
    if (err.code === 'unauthorized') return 'Sessão expirada. Pareie novamente.';
    return err.message || 'Algo deu errado. Tente novamente.';
  }

  function handleUnauthorized() {
    if (!state.token) return;
    const hadSession = !!state.token;
    disconnectSse();
    dismissAllOverlays();
    clearLocalData();
    state.ui.pairNotice = hadSession ? 'A conexão com a ponte foi encerrada. Pareie este celular novamente com um novo código.' : '';
    state.conn = { sse: 'idle', opencode: null, netOnline: state.conn.netOnline };
    state.sseEverOpened = false;
    try {
      history.replaceState({}, '', location.pathname + location.search);
    } catch {}
    state.route = { name: 'pair' };
    renderCurrentRoute();
    toast('Sessão expirada. Pareie novamente.', 'warn', 'lock');
  }

  /* ============================================================
   * Toasts
   * ============================================================ */
  const TOAST_ICONS = { success: 'check-circle', error: 'alert', warn: 'alert', info: 'info' };
  function toast(message, kind = 'info', iconName) {
    const root = $('#toast-root');
    if (!root) return;
    const node = el('div', `toast ${kind}`);
    node.appendChild(icon(iconName || TOAST_ICONS[kind] || 'info'));
    node.appendChild(el('span', '', String(message)));
    root.appendChild(node);
    while (root.children.length > 3) root.firstElementChild.remove();
    const ttl = Math.max(2200, Math.min(5200, 1600 + String(message).length * 45));
    setTimeout(() => {
      node.classList.add('out');
      setTimeout(() => node.remove(), 260);
    }, ttl);
  }

  /* ============================================================
   * Overlays (bottom sheets, modais, confirmação) com pilha + histórico
   * ============================================================ */
  const overlays = [];
  function overlayRoot() {
    return $('#overlay-root');
  }
  function hasGuard() {
    return !!(history.state && history.state.oobGuard);
  }
  function pushGuard() {
    if (hasGuard()) return;
    try {
      history.pushState({ oobGuard: true }, '', location.href);
    } catch {}
  }
  function consumeGuard() {
    if (!hasGuard()) return;
    try {
      history.back();
    } catch {}
  }
  function syncToastLayer() {
    const root = document.getElementById('toast-root');
    if (root) root.classList.toggle('over-sheet', overlays.length > 0);
  }
  function mountOverlay(node, opts = {}, existing = null) {
    const root = overlayRoot();
    if (!root) return null;
    const entry = existing || { node, onClose: opts.onClose || null, closing: false };
    entry.node = node;
    if (!existing) entry.onClose = opts.onClose || null;
    if (overlays.includes(entry)) return entry;
    overlays.push(entry);
    root.appendChild(node);
    if (overlays.length === 1) pushGuard();
    syncToastLayer();
    return entry;
  }
  function destroyOverlay(entry, immediate = false, keepHistory = false) {
    if (!entry || entry.closing) return;
    entry.closing = true;
    const idx = overlays.indexOf(entry);
    if (idx !== -1) overlays.splice(idx, 1);
    const finish = () => {
      entry.node.remove();
      if (!keepHistory && overlays.length === 0) consumeGuard();
      syncToastLayer();
      if (entry.onClose) {
        try {
          entry.onClose();
        } catch {}
      }
    };
    if (immediate) {
      finish();
      return;
    }
    const back = entry.node.querySelector('.ov-backdrop');
    const panel = entry.node.querySelector('.sheet-panel, .modal-card');
    if (back) back.classList.add('closing');
    if (panel) panel.classList.add('closing');
    setTimeout(finish, 200);
  }
  function requestCloseOverlay(entry) {
    if (!entry || entry.closing) return;
    destroyOverlay(entry);
  }
  function dismissAllOverlays(keepHistory = false) {
    while (overlays.length) destroyOverlay(overlays[overlays.length - 1], true, keepHistory);
    if (!keepHistory && hasGuard()) {
      try {
        history.replaceState({}, '', location.href);
      } catch {}
    }
  }
  /** Fecha o overlay do topo sem animação/histórico e executa fn (ex.: abrir outro sheet no lugar). */
  function dismissTopThen(fn) {
    const entry = overlays[overlays.length - 1];
    if (entry) destroyOverlay(entry, true, true);
    try {
      fn();
    } catch (err) {
      console.error(err);
    }
  }
  function handlePopstateGuard() {
    // Usuário apertou Voltar com um overlay aberto: fecha o do topo e mantém o guard se ainda houver outros.
    if (!overlays.length) return false;
    if (hasGuard()) return false;
    destroyOverlay(overlays[overlays.length - 1], true, true);
    if (overlays.length) pushGuard();
    return true;
  }

  function openSheet(build, opts = {}) {
    const overlay = el('div', 'overlay sheet-ov');
    const backdrop = el('div', 'ov-backdrop');
    const panel = el('div', 'sheet-panel' + (opts.wide ? ' wide' : ''));
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    if (opts.label) panel.setAttribute('aria-label', opts.label);
    const grab = el('div', 'sheet-grab');
    grab.setAttribute('aria-hidden', 'true');
    panel.appendChild(grab);
    const entry = { node: overlay, onClose: opts.onClose || null, closing: false };
    backdrop.addEventListener('click', () => requestCloseOverlay(entry));
    overlay.appendChild(backdrop);
    overlay.appendChild(panel);
    const api = {
      panel,
      close: () => requestCloseOverlay(entry),
      setContent: (content) => {
        clear(panel);
        panel.appendChild(grab);
        append(panel, [content]);
      },
    };
    mountOverlay(overlay, { onClose: opts.onClose }, entry);
    // build depois de montar (para animação e foco)
    const content = build(api);
    if (content) append(panel, [content]);
    requestAnimationFrame(() => {
      const focusable = panel.querySelector('[autofocus], input:not([type=hidden]), textarea, select, button');
      if (focusable && opts.focus !== false) {
        try {
          focusable.focus({ preventScroll: true });
        } catch {}
      }
    });
    return api;
  }

  function openConfirm({ title, message, confirmLabel = 'Confirmar', cancelLabel = 'Cancelar', danger = false, iconName = 'alert', onConfirm }) {
    return new Promise((resolve) => {
      const overlay = el('div', 'overlay center-ov');
      const backdrop = el('div', 'ov-backdrop');
      const card = el('div', 'modal-card');
      card.setAttribute('role', 'alertdialog');
      card.setAttribute('aria-modal', 'true');
      const ico = el('div', 'modal-ico ' + (danger ? 'danger' : 'amber'));
      ico.appendChild(icon(iconName, 'ic-lg'));
      const titleEl = el('h2', 'modal-title', title);
      const msgEl = el('p', 'modal-msg', message);
      const actions = el('div', 'modal-actions');
      const cancelBtn = el('button', 'btn btn-ghost', cancelLabel);
      cancelBtn.type = 'button';
      const okBtn = el('button', 'btn ' + (danger ? 'btn-danger-solid' : 'btn-primary'), confirmLabel);
      okBtn.type = 'button';
      actions.append(cancelBtn, okBtn);
      card.append(ico, titleEl, msgEl, actions);
      overlay.append(backdrop, card);
      let settled = false;
      const entry = {
        node: overlay,
        closing: false,
        onClose: () => {
          if (!settled) {
            settled = true;
            resolve(false);
          }
        },
      };
      const done = (value) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      backdrop.addEventListener('click', () => {
        done(false);
        requestCloseOverlay(entry);
      });
      cancelBtn.addEventListener('click', () => {
        done(false);
        requestCloseOverlay(entry);
      });
      okBtn.addEventListener('click', () => {
        done(true);
        requestCloseOverlay(entry);
      });
      mountOverlay(overlay, {}, entry);
      requestAnimationFrame(() => {
        try {
          okBtn.focus({ preventScroll: true });
        } catch {}
      });
    });
  }

  /* ============================================================
   * Roteamento por hash
   * ============================================================ */
  function parseHash(hash) {
    const raw = String(hash || '').replace(/^#/, '');
    if (raw.startsWith('pair=')) return { name: 'pair', code: raw.slice(5) };
    const path = raw.replace(/^\/+/, '');
    if (!path) return { name: 'home' };
    const parts = path.split('/').filter(Boolean).map((p) => {
      try {
        return decodeURIComponent(p);
      } catch {
        return p;
      }
    });
    if (parts[0] === 's' && parts[1]) return { name: 'chat', id: parts[1] };
    if (parts[0] === 'activity') return { name: 'activity' };
    if (parts[0] === 'settings') return { name: 'settings' };
    return { name: 'home' };
  }
  function routeToHash(route) {
    if (route.name === 'chat') return '#/s/' + encodeId(route.id);
    if (route.name === 'activity') return '#/activity';
    if (route.name === 'settings') return '#/settings';
    return '#/';
  }
  function navigate(hash, { replace = false } = {}) {
    if (location.hash === hash) {
      handleLocationChange();
      return;
    }
    if (overlays.length) {
      const guard = hasGuard();
      while (overlays.length) destroyOverlay(overlays[overlays.length - 1], true, true);
      if (guard) {
        try {
          history.replaceState(replaceGuardReplacementState(), '', hash);
        } catch {
          location.hash = hash;
          return;
        }
        handleLocationChange();
        return;
      }
    }
    if (replace) {
      try {
        history.replaceState({}, '', hash);
      } catch {
        location.hash = hash;
        return;
      }
      handleLocationChange();
    } else {
      location.hash = hash;
    }
  }
  function replaceGuardReplacementState() {
    return {};
  }
  function routeKey(route) {
    return route.name + (route.id ? ':' + route.id : '');
  }
  function handleLocationChange() {
    if (handlePopstateGuard()) return;
    if (!state.token) {
      const parsed = parseHash(location.hash);
      const code = parsed.name === 'pair' ? parsed.code : '';
      if (views.currentKey !== 'pair' || state.route.code !== code) {
        state.route = { name: 'pair', code };
        views.currentKey = 'pair';
        renderCurrentRoute();
      }
      return;
    }
    let route = parseHash(location.hash);
    if (route.name === 'pair') {
      // já pareado: ignora link de pareamento
      route = { name: 'home' };
      try {
        history.replaceState({}, '', '#/');
      } catch {}
    }
    if (route.name === 'chat' && !route.id) route = { name: 'home' };
    const key = routeKey(route);
    if (state.route.name === route.name && state.route.id === route.id && views.currentKey === key) return;
    if (overlays.length) dismissAllOverlays();
    state.route = route;
    renderCurrentRoute();
  }
  window.addEventListener('popstate', handleLocationChange);
  window.addEventListener('hashchange', handleLocationChange);

  /* ============================================================
   * SSE (fetch + stream, com Bearer) e reconexão
   * ============================================================ */
  let sseGen = 0;
  let sseAbort = null;
  let sseRetryTimer = null;
  let sseRetryCount = 0;
  let sseLastAt = 0;
  let sseWatchdog = null;

  function setSse(status) {
    if (state.conn.sse === status) return;
    state.conn.sse = status;
    refreshConnUI();
  }
  function stopSse() {
    sseGen++;
    if (sseAbort) {
      try {
        sseAbort.abort();
      } catch {}
    }
    sseAbort = null;
    clearTimeout(sseRetryTimer);
    sseRetryTimer = null;
    if (sseWatchdog) {
      clearInterval(sseWatchdog);
      sseWatchdog = null;
    }
    state.conn.sse = 'idle';
  }
  function disconnectSse() {
    stopSse();
    sseRetryCount = 0;
    state.sseEverOpened = false;
  }
  function connectSse() {
    if (!state.token) return;
    stopSse();
    const gen = sseGen;
    sseAbort = null;
    if (!state.conn.netOnline) {
      setSse('offline');
      return;
    }
    setSse(state.sseEverOpened ? 'reconnecting' : 'connecting');
    const ctrl = new AbortController();
    sseAbort = ctrl;
    sseLastAt = Date.now();
    if (!sseWatchdog) {
      sseWatchdog = setInterval(() => {
        if (sseAbort && Date.now() - sseLastAt > 45000) {
          try {
            sseAbort.abort();
          } catch {}
        }
      }, 10000);
    }
    (async () => {
      try {
        const res = await fetch('/api/events', {
          headers: { Authorization: `Bearer ${state.token}`, Accept: 'text/event-stream' },
          cache: 'no-store',
          signal: ctrl.signal,
        });
        if (gen !== sseGen) return;
        if (res.status === 401) {
          handleUnauthorized();
          return;
        }
        if (!res.ok || !res.body) throw new Error('sse_http_' + res.status);
        sseRetryCount = 0;
        state.sseEverOpened = true;
        setSse('open');
        sseLastAt = Date.now();
        // Ao abrir (ou reabrir), ressincroniza tudo o que estiver aberto.
        scheduleFullSync(40);
        if (state.route.name === 'chat' && state.chat) {
          scheduleChatDetail(120);
          scheduleChatMessages(120);
        }
        if (state.ui.sseGotHello === false) scheduleFullSync(40);
        state.ui.sseGotHello = true;
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          if (gen !== sseGen) return;
          sseLastAt = Date.now();
          buf += dec.decode(value, { stream: true }).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
          let idx;
          while ((idx = buf.indexOf('\n\n')) !== -1) {
            const block = buf.slice(0, idx);
            buf = buf.slice(idx + 2);
            handleSseBlock(block);
          }
        }
        if (gen === sseGen) throw new Error('sse_closed');
      } catch (err) {
        if (gen !== sseGen) return;
        sseAbort = null;
        scheduleSseReconnect();
      }
    })();
  }
  function scheduleSseReconnect() {
    if (!state.token) return;
    if (!state.conn.netOnline) {
      setSse('offline');
      return;
    }
    setSse(state.sseEverOpened ? 'reconnecting' : 'connecting');
    const delay = Math.min(15000, 1000 * Math.pow(2, sseRetryCount)) + Math.floor(Math.random() * 250);
    sseRetryCount = Math.min(sseRetryCount + 1, 5);
    clearTimeout(sseRetryTimer);
    sseRetryTimer = setTimeout(() => {
      sseRetryTimer = null;
      if (state.token) connectSse();
    }, delay);
  }
  function handleSseBlock(block) {
    if (!block || !block.trim()) return;
    const lines = block.split('\n');
    const dataLines = [];
    for (const line of lines) {
      if (!line || line.startsWith(':')) continue;
      if (line.startsWith('data:')) {
        let v = line.slice(5);
        if (v.startsWith(' ')) v = v.slice(1);
        dataLines.push(v);
      }
    }
    if (!dataLines.length) return;
    const raw = dataLines.join('\n');
    if (!raw || raw === '[DONE]') return;
    let evt;
    try {
      evt = JSON.parse(raw);
    } catch {
      return;
    }
    if (!evt || typeof evt !== 'object' || typeof evt.type !== 'string') return;
    try {
      handleSseEvent(evt);
    } catch (err) {
      // Um evento problemático nunca deve derrubar o stream SSE.
      console.error('[oob] erro ao tratar evento SSE:', err);
    }
  }
  function handleSseEvent(evt) {
    sseLastAt = Date.now();
    const d = evt.data && typeof evt.data === 'object' ? evt.data : {};
    switch (evt.type) {
      case 'hello':
        if (typeof d.opencode === 'boolean') state.conn.opencode = d.opencode;
        refreshConnUI();
        break;
      case 'ping':
        break;
      case 'opencode':
        if (d.connected === false) {
          state.conn.opencode = false;
          refreshConnUI();
        } else if (d.connected === true) {
          state.conn.opencode = true;
          refreshConnUI();
          scheduleFullSync(120);
        }
        break;
      case 'sessions.changed':
        scheduleSessionsSync(280);
        break;
      case 'session.changed':
        onSessionChangedEvent(d);
        break;
      default:
        break;
    }
  }
  function onSessionChangedEvent(d) {
    const sid = typeof d.sessionID === 'string' ? d.sessionID : '';
    if (!sid) return;
    const kinds = Array.isArray(d.kinds) ? d.kinds.map(String) : [];
    const hasKind = (k) => kinds.length === 0 || kinds.includes(k);
    const summary = findSessionSummary(sid);
    const prevRunning = state.ui.wasRunning.get(sid) === true;
    if (summary) {
      if (typeof d.running === 'boolean') summary.running = d.running;
      if (typeof d.attention === 'boolean') summary.attention = d.attention;
    }
    if (typeof d.running === 'boolean') {
      if (prevRunning && d.running === false) {
        state.ui.wasRunning.set(sid, false);
        onSessionWentIdle(summary || { id: sid, title: summary?.title || 'Sessão' });
        scheduleSessionsSync(400);
      } else {
        state.ui.wasRunning.set(sid, d.running);
      }
      if (state.route.name === 'chat' && state.route.id === sid && state.chat) {
        chatView?.syncSummary?.();
      }
    }
    const chatHere = state.route.name === 'chat' && state.route.id === sid && state.chat;
    if (chatHere) {
      if (hasKind('messages')) scheduleChatMessages(180);
      if (hasKind('permissions') || hasKind('forms') || hasKind('session')) scheduleChatDetail(140);
    }
    if (hasKind('permissions') || hasKind('forms') || hasKind('session')) {
      scheduleBootstrapSync(180);
      scheduleSessionsSync(420);
    }
    if (hasKind('session') && summary) {
      scheduleSessionsSync(220);
    }
    if (state.route.name === 'home') homeView?.scheduleUpdate?.();
    if (state.route.name === 'activity' && (hasKind('permissions') || hasKind('forms'))) {
      scheduleBootstrapSync(180);
    }
  }

  /* ============================================================
   * Sincronização de dados
   * ============================================================ */
  function asArray(v) {
    return Array.isArray(v) ? v : [];
  }
  function normalizeSummaryClient(s) {
    if (!s || typeof s !== 'object' || typeof s.id !== 'string' || !s.id) return null;
    const tokens = s.tokens && typeof s.tokens === 'object' ? s.tokens : {};
    return {
      id: s.id,
      title: typeof s.title === 'string' && s.title.trim() ? s.title : 'Nova sessão',
      parentID: typeof s.parentID === 'string' && s.parentID ? s.parentID : null,
      agent: typeof s.agent === 'string' && s.agent ? s.agent : null,
      model: s.model && typeof s.model === 'object' ? s.model : null,
      running: s.running === true,
      attention: s.attention === true,
      pendingPermissions: Number.isFinite(Number(s.pendingPermissions)) ? Math.max(0, Number(s.pendingPermissions)) : 0,
      pendingForms: Number.isFinite(Number(s.pendingForms)) ? Math.max(0, Number(s.pendingForms)) : 0,
      outcome: typeof s.outcome === 'string' ? s.outcome : null,
      archived: s.archived === true,
      cost: Number.isFinite(Number(s.cost)) ? Number(s.cost) : 0,
      tokens: {
        input: Number(tokens.input) || 0,
        output: Number(tokens.output) || 0,
        reasoning: Number(tokens.reasoning) || 0,
        cacheRead: Number(tokens.cacheRead) || 0,
      },
      createdAt: Number(s.createdAt) || 0,
      updatedAt: Number(s.updatedAt) || Number(s.createdAt) || 0,
      busyAt: typeof s.busyAt === 'number' ? s.busyAt : null,
      idleAt: typeof s.idleAt === 'number' ? s.idleAt : null,
    };
  }
  function normalizeSummaryList(list) {
    return asArray(list).map(normalizeSummaryClient).filter(Boolean);
  }
  function findSessionSummary(id) {
    return state.sessions.find((s) => s.id === id) || state.archived.find((s) => s.id === id) || null;
  }
  function pendingIdsSet(pending) {
    const set = new Set();
    const p = pending && typeof pending === 'object' ? pending : state.pending;
    for (const perm of asArray(p.permissions)) if (perm && perm.id) set.add('perm:' + perm.id);
    for (const form of asArray(p.forms)) if (form && form.id) set.add('form:' + form.id);
    return set;
  }
  function pendingCountOf(pending) {
    const p = pending && typeof pending === 'object' ? pending : state.pending;
    return asArray(p.permissions).length + asArray(p.forms).length;
  }

  function applyBootstrap(boot) {
    if (!boot || typeof boot !== 'object') throw new ApiError('Resposta inválida da ponte.');
    const srv = boot.server && typeof boot.server === 'object' ? boot.server : {};
    state.server = {
      name: typeof srv.name === 'string' ? srv.name : state.serverName || '',
      version: typeof srv.version === 'string' ? srv.version : '',
      time: Number(srv.time) || 0,
      opencode: srv.opencode && typeof srv.opencode === 'object' ? { ok: srv.opencode.ok !== false, version: typeof srv.opencode.version === 'string' ? srv.opencode.version : '' } : { ok: state.conn.opencode !== false, version: '' },
    };
    state.serverName = state.server.name || state.serverName;
    state.version = state.server.version || state.version;
    state.conn.opencode = state.server.opencode.ok !== false;
    if (boot.project && typeof boot.project === 'object') {
      state.project = {
        id: typeof boot.project.id === 'string' ? boot.project.id : '',
        label: typeof boot.project.label === 'string' ? boot.project.label : state.projectLabel || 'Oobliterated',
        directory: typeof boot.project.directory === 'string' ? boot.project.directory : '',
      };
      state.projectLabel = state.project.label;
    }
    if (Array.isArray(boot.agents)) {
      state.agents = boot.agents
        .filter((a) => a && typeof a === 'object' && typeof a.id === 'string' && a.id)
        .map((a) => ({ id: a.id, name: typeof a.name === 'string' && a.name ? a.name : a.id, description: typeof a.description === 'string' ? a.description : '', mode: a.mode === 'all' ? 'all' : 'primary' }));
    }
    if (Array.isArray(boot.models)) {
      state.models = boot.models
        .filter((m) => m && typeof m === 'object' && typeof m.id === 'string' && m.id && typeof m.providerID === 'string')
        .map((m) => ({
          key: typeof m.key === 'string' && m.key ? m.key : `${m.providerID}/${m.id}`,
          id: m.id,
          providerID: m.providerID,
          name: typeof m.name === 'string' && m.name ? m.name : m.id,
          providerName: typeof m.providerName === 'string' && m.providerName ? m.providerName : m.providerID,
          variants: asArray(m.variants).filter((v) => typeof v === 'string'),
        }));
    }
    if (boot.defaults && typeof boot.defaults === 'object') state.defaults = boot.defaults;
    else if (!state.defaults) state.defaults = null;
    if (boot.pending && typeof boot.pending === 'object') {
      const rawPending = {
        permissions: asArray(boot.pending.permissions).filter((p) => p && typeof p === 'object' && p.id),
        forms: asArray(boot.pending.forms).filter((f) => f && typeof f === 'object' && f.id),
      };
      ensureUiMaps();
      const rawKeys = pendingIdsSet(rawPending);
      for (const k of [...state.ui.resolvedIds]) if (!rawKeys.has(k)) state.ui.resolvedIds.delete(k);
      state.pending = {
        permissions: rawPending.permissions.filter((p) => !state.ui.resolvedIds.has('perm:' + p.id)),
        forms: rawPending.forms.filter((f) => !state.ui.resolvedIds.has('form:' + f.id)),
      };
    }
    if (Array.isArray(boot.sessions)) state.sessions = normalizeSummaryList(boot.sessions);
    state.bootstrapLoaded = true;
    state.loadedFromCache = false;
    trackRunningList(state.sessions);
    processPendingNotifications();
  }

  function trackRunningList(list) {
    for (const s of asArray(list)) {
      if (!s || !s.id) continue;
      const prev = state.ui.wasRunning.get(s.id);
      const next = s.running === true;
      if (prev === true && next === false) onSessionWentIdle(s);
      state.ui.wasRunning.set(s.id, next);
    }
  }

  let initialSyncDone = false;
  async function refreshAll(opts = {}) {
    if (!state.token) return;
    if (!state.bootstrapLoaded && !state.initialSyncing) {
      state.initialLoading = true;
      initialSyncDone = false;
      homeView?.update?.();
    }
    state.initialSyncing = true;
    try {
      const boot = await apiGet('/api/bootstrap?archived=0');
      if (!state.token) return;
      applyBootstrap(boot);
      try {
        const arch = await apiGet('/api/sessions?archived=1');
        if (arch && Array.isArray(arch.sessions)) {
          state.archived = normalizeSummaryList(arch.sessions);
          trackRunningList(state.archived);
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return;
      }
      state.stale = false;
      state.syncError = '';
      state.lastSyncAt = Date.now();
      initialSyncDone = true;
      saveCache();
      afterDataUpdated({ sessionsChanged: true });
    } catch (err) {
      handleSyncFailure(err);
    } finally {
      state.initialSyncing = false;
      state.initialLoading = false;
      if (state.bootstrapLoaded) homeView?.update?.();
      updateNav();
    }
  }

  async function refreshBootstrapOnly() {
    if (!state.token) return;
    try {
      const boot = await apiGet('/api/bootstrap?archived=0');
      if (!state.token) return;
      applyBootstrap(boot);
      state.stale = false;
      state.syncError = '';
      state.lastSyncAt = Date.now();
      saveCache();
      afterDataUpdated({ pendingChanged: true });
    } catch (err) {
      handleSyncFailure(err);
    }
  }

  async function refreshSessions() {
    if (!state.token) return;
    try {
      const [a, b] = await Promise.all([
        apiGet('/api/sessions?archived=0'),
        apiGet('/api/sessions?archived=1').catch((err) => {
          if (err instanceof ApiError && err.status === 401) throw err;
          return null;
        }),
      ]);
      if (!state.token) return;
      if (a && Array.isArray(a.sessions)) {
        state.sessions = normalizeSummaryList(a.sessions);
        trackRunningList(state.sessions);
      }
      if (b && Array.isArray(b.sessions)) {
        state.archived = normalizeSummaryList(b.sessions);
        trackRunningList(state.archived);
      }
      state.stale = false;
      state.syncError = '';
      state.lastSyncAt = Date.now();
      saveCache();
      afterDataUpdated({ sessionsChanged: true });
    } catch (err) {
      handleSyncFailure(err);
    }
  }

  function handleSyncFailure(err) {
    if (!(err instanceof ApiError)) throw err;
    if (err.status === 401) return;
    state.stale = true;
    state.initialLoading = false;
    if (err.code === 'opencode_offline') {
      state.conn.opencode = false;
      state.syncError = 'O OpenCode está indisponível no PC. Mostrando os últimos dados salvos.';
    } else if (err.network) {
      state.syncError = 'Sem conexão com a ponte. Mostrando os últimos dados salvos.';
    } else {
      state.syncError = err.message || 'Falha ao atualizar. Mostrando os últimos dados salvos.';
    }
    refreshConnUI();
    if (state.route.name === 'home') homeView?.update?.();
    if (state.route.name === 'settings') settingsView?.update?.();
    if (state.route.name === 'activity') activityView?.update?.();
  }

  const scheduleFullSync = debounce(() => refreshAll(), 140);
  const scheduleSessionsSync = debounce(() => refreshSessions(), 220);
  const scheduleBootstrapSync = debounce(() => refreshBootstrapOnly(), 160);
  const scheduleChatMessages = debounce(() => refreshChatMessages({ live: true }), 160);
  const scheduleChatDetail = debounce(() => refreshChatDetail({ live: true }), 140);

  function afterDataUpdated() {
    updateNav();
    if (state.route.name === 'home') homeView?.update?.();
    else if (state.route.name === 'activity') activityView?.update?.();
    else if (state.route.name === 'settings') settingsView?.update?.();
    else if (state.route.name === 'chat' && chatView) {
      chatView.syncSummary();
      const stillExists = state.sessions.some((s) => s.id === state.route.id) || state.archived.some((s) => s.id === state.route.id);
      if (!stillExists && initialSyncDone) scheduleChatDetail(80);
    }
    refreshConnUI();
  }

  /* ============================================================
   * Notificações (service worker) + transições de estado
   * ============================================================ */
  function nativeNotifBridge() {
    try {
      const nb = window.OobNative;
      if (nb && typeof nb.notificationsAvailable === 'function' && nb.notificationsAvailable()) return nb;
    } catch {}
    return null;
  }
  function isNativeShell() {
    try {
      return /OobliteratedRemote\//.test(navigator.userAgent || '');
    } catch {
      return false;
    }
  }
  function notifSupported() {
    return !!nativeNotifBridge() || typeof Notification !== 'undefined';
  }
  function notifPermissionState() {
    const nb = nativeNotifBridge();
    if (nb) {
      try {
        const p = String(nb.permission());
        return p === 'granted' || p === 'denied' || p === 'default' ? p : 'default';
      } catch {
        return 'default';
      }
    }
    if (!notifSupported()) return 'unsupported';
    try {
      return Notification.permission;
    } catch {
      return 'unsupported';
    }
  }
  function notifActive() {
    return state.settings.notifications && notifPermissionState() === 'granted';
  }
  let nativeNotifWaiters = [];
  function settleNativeNotifPermission(result) {
    const kind = result === 'granted' ? 'granted' : result === 'denied' ? 'denied' : 'default';
    const list = nativeNotifWaiters.splice(0);
    for (const fn of list) {
      try {
        fn(kind);
      } catch {}
    }
  }
  window.__oobNativeNotifPermission = (result) => settleNativeNotifPermission(result);
  window.__oobNativeResume = () => {
    if (state.route.name === 'settings' && settingsView) settingsView.update();
  };
  function requestNotifPermission() {
    const nb = nativeNotifBridge();
    if (nb) {
      return new Promise((resolve) => {
        let timer = 0;
        let settled = false;
        const done = (v) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          resolve(v === 'granted' || v === 'denied' ? v : 'default');
        };
        nativeNotifWaiters.push(done);
        timer = window.setTimeout(() => {
          const i = nativeNotifWaiters.indexOf(done);
          if (i >= 0) nativeNotifWaiters.splice(i, 1);
          done(notifPermissionState());
        }, 90000);
        try {
          nb.requestPermission();
        } catch {
          const i = nativeNotifWaiters.indexOf(done);
          if (i >= 0) nativeNotifWaiters.splice(i, 1);
          done('denied');
        }
      });
    }
    if (typeof Notification === 'undefined' || typeof Notification.requestPermission !== 'function') {
      return Promise.resolve('unsupported');
    }
    try {
      return Promise.resolve(Notification.requestPermission()).catch(() => 'denied');
    } catch {
      return Promise.resolve('denied');
    }
  }
  function appHidden() {
    return document.visibilityState === 'hidden' || document.hidden;
  }
  async function pushNotification(title, body, opts = {}) {
    if (!notifActive()) return false;
    const nb = nativeNotifBridge();
    if (nb) {
      try {
        nb.notify(String(title), String(body), String(opts.tag || ''));
        return true;
      } catch {
        return false;
      }
    }
    const options = {
      body,
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
      tag: opts.tag || undefined,
      renotify: false,
      data: { url: opts.url || '#/' },
    };
    try {
      if ('serviceWorker' in navigator) {
        const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((res) => setTimeout(() => res(null), 1500))]);
        if (reg && typeof reg.showNotification === 'function') {
          await reg.showNotification(title, options);
          return true;
        }
      }
    } catch {}
    try {
      new Notification(title, options);
      return true;
    } catch {
      return false;
    }
  }
  function onSessionWentIdle(session) {
    if (!appHidden() || !notifActive() || !session) return;
    const title = session.title || 'Sessão';
    pushNotification('Sessão concluída', `${title} terminou de trabalhar.`, { tag: 'idle-' + session.id, url: '#/s/' + encodeId(session.id) });
  }
  function processPendingNotifications() {
    const ids = pendingIdsSet();
    const known = state.ui.knownPending;
    if (known === null) {
      state.ui.knownPending = ids;
      return;
    }
    const fresh = [];
    for (const perm of asArray(state.pending.permissions)) {
      if (!perm || !perm.id) continue;
      const key = 'perm:' + perm.id;
      if (!known.has(key) && !state.ui.knownNotified.has(key)) fresh.push({ key, type: 'permission', item: perm });
    }
    for (const form of asArray(state.pending.forms)) {
      if (!form || !form.id) continue;
      const key = 'form:' + form.id;
      if (!known.has(key) && !state.ui.knownNotified.has(key)) fresh.push({ key, type: 'form', item: form });
    }
    state.ui.knownPending = ids;
    for (const key of [...state.ui.knownNotified]) {
      if (!ids.has(key)) state.ui.knownNotified.delete(key);
    }
    if (!fresh.length) return;
    const hiddenNow = appHidden();
    for (const f of fresh) {
      state.ui.knownNotified.add(f.key);
      if (!hiddenNow || !notifActive()) continue;
      if (f.type === 'permission') {
        const p = f.item;
        const res = asArray(p.resources).join(' ');
        const body = `${p.sessionTitle || 'Sessão'}: ${p.action || 'ação'}${res ? ' — ' + res : ''}`;
        pushNotification('Permissão aguardando', clipText(body, 180), { tag: 'perm-' + p.id, url: '#/activity' });
      } else {
        const form = f.item;
        pushNotification('Formulário aguardando', `${form.sessionTitle || 'Sessão'}: ${form.title || 'O agente precisa de uma resposta'}`, { tag: 'form-' + form.id, url: '#/activity' });
      }
    }
  }

  /* ============================================================
   * Conexão: pílula e banners
   * ============================================================ */
  function connPillInfo() {
    if (!state.conn.netOnline) return { kind: 'off', label: 'Sem rede', icon: 'wifi-off' };
    if (state.conn.sse === 'open') {
      if (state.conn.opencode === false) return { kind: 'warn', label: 'OpenCode offline' };
      if (state.stale) return { kind: 'warn', label: 'Dados salvos' };
      return { kind: 'online', label: 'Online' };
    }
    if (state.conn.sse === 'reconnecting') return { kind: 'warn', label: 'Reconectando…' };
    if (state.conn.sse === 'connecting') return { kind: 'warn', label: 'Conectando…' };
    if (state.conn.sse === 'offline') return { kind: 'off', label: 'Sem rede' };
    return { kind: 'off', label: 'Offline' };
  }
  function renderConnPill(node) {
    if (!node) return;
    const info = connPillInfo();
    const sig = info.kind + '|' + info.label;
    if (node._pillSig === sig) return;
    node._pillSig = sig;
    clear(node);
    node.className = 'pill ' + info.kind;
    node.appendChild(el('span', 'dot'));
    node.appendChild(el('span', '', info.label));
  }
  function bannerInfo() {
    if (!state.conn.netOnline) {
      return { kind: 'error', icon: 'wifi-off', text: state.bootstrapLoaded ? 'Sem conexão de rede — mostrando dados salvos.' : 'Sem conexão de rede.', retry: true };
    }
    if (state.conn.opencode === false) {
      return { kind: 'warn', icon: 'alert', text: state.stale || state.loadedFromCache ? 'OpenCode indisponível no PC — mostrando dados salvos.' : 'OpenCode offline no PC. Os dados podem estar desatualizados.', retry: true };
    }
    if (state.conn.sse === 'reconnecting') {
      return { kind: 'warn', icon: 'refresh', text: 'Reconectando em tempo real…', retry: false, spin: true };
    }
    if (state.stale) {
      return { kind: 'warn', icon: 'wifi-off', text: state.syncError || 'Dados desatualizados — sem conexão com a ponte.', retry: true };
    }
    return null;
  }
  function buildConnBanner(infoOverride) {
    const info = infoOverride === undefined ? bannerInfo() : infoOverride;
    if (!info) return null;
    const banner = el('div', 'banner ' + info.kind);
    banner.setAttribute('role', 'status');
    if (info.spin) banner.appendChild(spinner('sm'));
    else banner.appendChild(icon(info.icon, 'ic-sm'));
    banner.appendChild(el('span', 'banner-text', info.text));
    if (info.retry) {
      const btn = el('button', 'btn');
      btn.type = 'button';
      btn.appendChild(icon('refresh', 'ic-xs'));
      btn.appendChild(el('span', '', 'Tentar de novo'));
      btn.addEventListener('click', retryNow);
      banner.appendChild(btn);
    }
    return banner;
  }
  function connBannerSig(info) {
    if (!info) return '';
    return [info.kind || '', info.icon || '', info.spin ? 1 : 0, info.retry ? 1 : 0, info.text || ''].join('|');
  }
  function syncConnBanner(parent, { prepend = false } = {}) {
    if (!parent) return null;
    const info = bannerInfo();
    const sig = connBannerSig(info);
    const prev = parent._connBanner || null;
    const attached = prev && prev.node.parentNode === parent;
    if (!sig) {
      if (attached) prev.node.remove();
      parent._connBanner = null;
      return null;
    }
    if (prev && attached && prev.sig === sig) {
      if (prepend && parent.firstChild !== prev.node) parent.insertBefore(prev.node, parent.firstChild);
      return prev.node;
    }
    if (attached) prev.node.remove();
    const node = buildConnBanner(info);
    parent._connBanner = { sig, node };
    animateEnter(node);
    if (prepend) parent.insertBefore(node, parent.firstChild);
    else parent.appendChild(node);
    return node;
  }
  function retryNow() {
    if (state.token) {
      if (state.conn.sse !== 'open') connectSse();
      refreshAll();
    }
  }
  function refreshConnUI() {
    if (views.current && typeof views.current.onConn === 'function') {
      try {
        views.current.onConn();
      } catch {}
    }
  }

  /* ============================================================
   * Navegação inferior + roteador de telas
   * ============================================================ */
  const views = { currentKey: null, current: null };
  let homeView = null;
  let activityView = null;
  let settingsView = null;
  let chatView = null;

  function updateNav() {
    const nav = $('#nav');
    if (!nav) return;
    const hidden = !state.token || state.route.name === 'chat' || state.route.name === 'pair';
    const badge = hidden ? 0 : pendingCountOf();
    const sig = [hidden ? 1 : 0, hidden ? '' : state.route.name, badge].join('|');
    if (nav._navSig === sig) return;
    nav._navSig = sig;
    nav.hidden = hidden;
    clear(nav);
    if (hidden) return;
    const items = [
      { name: 'home', hash: '#/', label: 'Sessões', icon: 'chat' },
      { name: 'activity', hash: '#/activity', label: 'Atividade', icon: 'inbox', badge },
      { name: 'settings', hash: '#/settings', label: 'Ajustes', icon: 'settings' },
    ];
    for (const it of items) {
      const active = state.route.name === it.name;
      const btn = el('button', 'nav-item' + (active ? ' active' : ''));
      btn.type = 'button';
      btn.setAttribute('aria-label', it.label + (it.badge ? `, ${it.badge} pendência(s)` : ''));
      if (active) btn.setAttribute('aria-current', 'page');
      btn.appendChild(icon(it.icon));
      btn.appendChild(el('span', 'nav-label', it.label));
      if (it.badge > 0) btn.appendChild(el('span', 'nav-badge', it.badge > 99 ? '99+' : String(it.badge)));
      btn.addEventListener('click', () => navigate(it.hash));
      nav.appendChild(btn);
    }
  }

  function renderCurrentRoute() {
    const root = $('#view');
    if (!root) return;
    dismissAllOverlays();
    if (views.current && typeof views.current.destroy === 'function') {
      try {
        views.current.destroy();
      } catch {}
    }
    views.current = null;
    homeView = null;
    activityView = null;
    settingsView = null;
    chatView = null;
    clear(root);
    if (!state.token) {
      state.route = { name: 'pair', code: parseHash(location.hash).name === 'pair' ? parseHash(location.hash).code : '' };
      views.currentKey = 'pair';
      document.title = 'Parear · Oobliterated Remote';
      renderPairing(root);
      updateNav();
      return;
    }
    let route = parseHash(location.hash);
    if (route.name === 'pair') route = { name: 'home' };
    state.route = route;
    views.currentKey = routeKey(route);
    if (route.name === 'chat') {
      document.title = 'Conversa · Oobliterated Remote';
      chatView = renderChat(root, route.id);
      views.current = chatView;
    } else if (route.name === 'activity') {
      document.title = 'Atividade · Oobliterated Remote';
      activityView = renderActivity(root);
      views.current = activityView;
    } else if (route.name === 'settings') {
      document.title = 'Ajustes · Oobliterated Remote';
      settingsView = renderSettings(root);
      views.current = settingsView;
    } else {
      document.title = 'Sessões · Oobliterated Remote';
      homeView = renderHome(root);
      views.current = homeView;
    }
    updateNav();
    refreshConnUI();
  }

  /* ============================================================
   * Tela: Pareamento
   * ============================================================ */
  function renderPairing(root) {
    const screen = el('div', 'pair-screen');
    const wm = el('div', 'pair-watermark');
    wm.setAttribute('aria-hidden', 'true');
    const wmImg = el('img');
    wmImg.src = 'icons/icon-512.png';
    wmImg.alt = '';
    wm.appendChild(wmImg);
    screen.appendChild(wm);

    const hero = el('div', 'pair-hero');
    const halo = el('div', 'pair-halo');
    const logo = el('img', 'pair-logo');
    logo.src = 'icons/icon-512.png';
    logo.alt = 'Oobliterated';
    halo.appendChild(logo);
    const title = el('h1', 'pair-title');
    title.append(el('span', 'silver-text', 'Oobliterated'), document.createTextNode(' '), el('span', 'pt-thin', 'Remote'));
    const sub = el('p', 'pair-sub', 'Seu OpenCode no celular, ao vivo. Conecte-se ao PC e continue de onde parou.');
    hero.append(halo, title, sub);
    screen.appendChild(hero);

    const card = el('form', 'pair-card');
    card.noValidate = true;
    card.setAttribute('autocomplete', 'off');
    if (state.ui.pairNotice) {
      const notice = el('div', 'pair-notice');
      notice.appendChild(icon('alert', 'ic-sm'));
      notice.appendChild(el('span', '', state.ui.pairNotice));
      card.appendChild(notice);
    }
    const label = el('label', 'label', 'Código de pareamento');
    label.setAttribute('for', 'pair-code');
    const input = el('input', 'pair-input');
    attrs(input, {
      id: 'pair-code',
      type: 'text',
      inputmode: 'text',
      autocomplete: 'one-time-code',
      autocapitalize: 'characters',
      autocorrect: 'off',
      spellcheck: 'false',
      maxlength: '9',
      placeholder: 'XXXX-XXXX',
      'aria-describedby': 'pair-hint pair-error',
      enterkeyhint: 'go',
    });
    const errBox = el('p', 'pair-error');
    errBox.id = 'pair-error';
    errBox.hidden = true;
    const btn = el('button', 'btn btn-primary btn-lg pair-btn');
    btn.type = 'submit';
    const btnLabel = el('span', '', 'Conectar');
    btn.append(btnLabel, icon('arrow-right', 'ic-md'));
    const hint = el('p', 'pair-hint');
    hint.id = 'pair-hint';
    hint.append(icon('monitor'), el('span', '', 'O código aparece no terminal do PC'));
    card.append(label, input, errBox, btn, hint);
    screen.appendChild(card);

    const feats = el('div', 'pair-feats');
    for (const [ic, txt] of [
      ['zap', 'Tempo real'],
      ['shield', 'Só o projeto Oobliterated'],
      ['lock', 'Token só neste celular'],
    ]) {
      const f = el('span', 'pair-feat');
      f.append(icon(ic), el('span', '', txt));
      feats.appendChild(f);
    }
    screen.appendChild(feats);

    const foot = el('div', 'pair-foot');
    foot.append(icon('lock'), el('span', '', `Oobliterated Remote · v${APP_VERSION}`));
    screen.appendChild(foot);
    root.appendChild(screen);

    let busy = false;
    let autoTriedFor = '';
    function rawCode() {
      return input.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    }
    function formatInput() {
      const raw = rawCode();
      const formatted = raw.length > 4 ? raw.slice(0, 4) + '-' + raw.slice(4) : raw;
      if (input.value !== formatted) input.value = formatted;
      return raw;
    }
    function showError(msg) {
      errBox.hidden = !msg;
      clear(errBox);
      if (msg) errBox.append(icon('alert'), el('span', '', msg));
      input.classList.toggle('invalid', !!msg);
      if (msg) {
        input.classList.remove('shake');
        void input.offsetWidth;
        input.classList.add('shake');
      }
    }
    function setBusy(value) {
      busy = value;
      btn.disabled = value;
      input.disabled = value;
      clear(btn);
      if (value) {
        btn.append(spinner('dark'), el('span', '', 'Conectando…'));
      } else {
        btn.append(el('span', '', 'Conectar'), icon('arrow-right', 'ic-md'));
      }
    }
    async function submitPair() {
      if (busy) return;
      const raw = formatInput();
      if (raw.length !== 8) {
        showError('Digite os 8 caracteres do código exibido no PC.');
        input.focus();
        return;
      }
      showError('');
      setBusy(true);
      try {
        const res = await api('/api/pair', { method: 'POST', body: { code: raw }, auth: false });
        if (!res || typeof res.token !== 'string' || !res.token) throw new ApiError('Resposta inválida da ponte.');
        state.token = res.token;
        safeStorageSet(localStorage, TOKEN_KEY, res.token);
        state.serverName = typeof res.serverName === 'string' ? res.serverName : '';
        state.projectLabel = typeof res.projectLabel === 'string' ? res.projectLabel : '';
        state.version = typeof res.version === 'string' ? res.version : '';
        state.ui.pairNotice = '';
        state.stale = false;
        const parsed = parseHash(location.hash);
        const dest = parsed.name === 'pair' ? '#/' : routeToHash(parsed);
        try {
          history.replaceState({}, '', dest);
        } catch {}
        toast(`Conectado a ${state.serverName || 'ponte'}`, 'success', 'check-circle');
        state.route = parseHash(location.hash);
        state.initialLoading = true;
        renderCurrentRoute();
        connectSse();
        refreshAll();
      } catch (err) {
        setBusy(false);
        let msg = friendlyError(err);
        if (err instanceof ApiError) {
          if (err.code === 'invalid_code') msg = 'Código inválido ou expirado. Confira o código atual no terminal do PC.';
          else if (err.code === 'rate_limited') msg = 'Muitas tentativas. Aguarde um minuto e tente de novo.';
          else if (err.code === 'network_error') msg = 'Não foi possível alcançar a ponte. Confira se o PC está ligado e na mesma rede.';
          else if (err.status === 429) msg = 'Muitas tentativas. Aguarde um minuto e tente de novo.';
        }
        showError(msg);
        input.focus();
        try {
          input.select();
        } catch {}
      }
    }
    input.addEventListener('input', () => {
      showError('');
      const raw = formatInput();
      if (raw.length === 8 && raw !== autoTriedFor) {
        autoTriedFor = raw;
        setTimeout(() => {
          if (!busy && rawCode() === raw) submitPair();
        }, 180);
      } else if (raw.length < 8) {
        autoTriedFor = '';
      }
    });
    input.addEventListener('paste', (e) => {
      // deixa o evento de input formatar
      void e;
    });
    card.addEventListener('submit', (e) => {
      e.preventDefault();
      submitPair();
    });

    // pré-preenchimento / auto-envio via #pair=CODIGO
    const initialCode = rawCodeFromString(state.route.code || (parseHash(location.hash).name === 'pair' ? parseHash(location.hash).code : ''));
    if (initialCode) {
      input.value = initialCode.length > 4 ? initialCode.slice(0, 4) + '-' + initialCode.slice(4) : initialCode;
      if (initialCode.length === 8) {
        autoTriedFor = initialCode;
        setTimeout(() => {
          if (!busy) submitPair();
        }, 260);
      }
    }
    setTimeout(() => {
      try {
        if (!busy && document.activeElement !== input && window.matchMedia('(pointer: fine)').matches) input.focus({ preventScroll: true });
      } catch {}
    }, 60);
  }
  function rawCodeFromString(s) {
    return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  }

  /* ============================================================
   * Tela: Sessões (home)
   * ============================================================ */
  function totalPendingOfSession(s) {
    return (Number(s.pendingPermissions) || 0) + (Number(s.pendingForms) || 0);
  }
  function sessionIsAttention(s) {
    return s.attention === true || totalPendingOfSession(s) > 0;
  }
  function statusOfSession(s) {
    if (sessionIsAttention(s)) return 'attention';
    if (s.running) return 'running';
    if (s.archived) return 'archived';
    return 'idle';
  }
  function statusLabelOf(s) {
    const st = statusOfSession(s);
    if (st === 'attention') return 'Aguardando você';
    if (st === 'running') return 'Trabalhando';
    if (st === 'archived') return 'Arquivada';
    return 'Ociosa';
  }
  function attentionPillText(s) {
    const pp = Number(s.pendingPermissions) || 0;
    const pf = Number(s.pendingForms) || 0;
    const parts = [];
    if (pp > 0) parts.push(plural(pp, 'permissão', 'permissões'));
    if (pf > 0) parts.push(plural(pf, 'formulário', 'formulários'));
    return parts.length ? parts.join(' · ') : 'Atenção';
  }
  function buildSessionCard(s) {
    const st = statusOfSession(s);
    const card = el('article', 'session-card ' + (s.running ? 'is-running ' : '') + (sessionIsAttention(s) ? 'is-attention ' : '') + (s.archived ? 'is-archived' : ''));
    card.setAttribute('role', 'button');
    card.setAttribute('tabindex', '0');
    card.setAttribute('aria-label', `${s.title} — ${statusLabelOf(s)}`);

    const top = el('div', 'card-top');
    const orb = el('span', 'orb ' + (st === 'running' ? 'running' : st === 'attention' ? 'attention' : st === 'archived' ? 'archived' : 'idle'));
    if (st === 'running' || st === 'attention') orb.appendChild(el('span', 'orb-ping'));
    const title = el('div', 'card-title', s.title || 'Nova sessão');
    const chev = icon('right', 'ic-md card-chev');
    top.append(orb, title, chev);

    const meta = el('div', 'card-meta');
    if (s.parentID) meta.appendChild(el('span', 'badge', 'sub'));
    if (s.agent) {
      const ab = el('span', 'badge b-silver');
      ab.append(icon('sparkles'), el('span', '', s.agent));
      meta.appendChild(ab);
    }
    const modelName = s.model && (s.model.name || s.model.id) ? s.model.name || s.model.id : '';
    if (modelName) meta.appendChild(el('span', 'card-model', modelName));

    const foot = el('div', 'card-foot');
    const tag = el('span', 'status-tag ' + st);
    tag.appendChild(el('span', 'st-dot'));
    tag.appendChild(el('span', '', statusLabelOf(s)));
    const when = s.updatedAt || s.createdAt;
    if (when) {
      tag.appendChild(el('span', 'st-time', '· ' + relTime(when)));
      tag.lastElementChild.setAttribute('data-rel', String(when));
    }
    foot.appendChild(tag);
    if (sessionIsAttention(s)) {
      const pill = el('span', 'card-attn');
      pill.append(icon('shield'), el('span', '', attentionPillText(s)));
      foot.appendChild(pill);
    } else {
      const tok = totalTokens(s.tokens);
      const cost = fmtCost(s.cost);
      const usageParts = [];
      if (cost) usageParts.push(cost);
      if (tok > 0) usageParts.push(compactNumber(tok) + ' tok');
      if (usageParts.length) foot.appendChild(el('span', 'card-usage', usageParts.join(' · ')));
    }

    card.append(top, meta, foot);
    const open = () => navigate('#/s/' + encodeId(s.id));
    card.addEventListener('click', open);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    });
    return card;
  }

  function homeFilteredList() {
    let list;
    if (state.homeFilter === 'archived') list = state.archived.slice();
    else {
      list = state.sessions.filter((s) => !s.archived);
      if (state.homeFilter === 'running') list = list.filter((s) => s.running);
      else if (state.homeFilter === 'attention') list = list.filter((s) => sessionIsAttention(s));
    }
    const q = normSearch(state.homeSearch.trim());
    if (q) list = list.filter((s) => normSearch([s.title, s.agent, s.model?.name, s.model?.id, s.id].join(' ')).includes(q));
    return list;
  }
  function homeFilterCounts() {
    const active = state.sessions.filter((s) => !s.archived);
    return {
      all: active.length,
      running: active.filter((s) => s.running).length,
      attention: active.filter((s) => sessionIsAttention(s)).length,
      archived: state.archived.length,
    };
  }
  function homeEmptyState() {
    const q = state.homeSearch.trim();
    const filt = state.homeFilter;
    if (q) {
      return {
        icon: 'search',
        title: 'Nada encontrado',
        desc: `Nenhuma sessão corresponde a “${clipText(q, 40)}”. Tente outro termo ou limpe a busca.`,
        action: { label: 'Limpar busca', icon: 'x', fn: () => homeView?.clearSearch?.() },
      };
    }
    if (filt === 'running') {
      return { icon: 'layers', title: 'Nada trabalhando agora', desc: 'Quando um agente estiver executando uma tarefa, a sessão aparece aqui em tempo real.', action: { label: 'Ver todas', icon: 'chat', fn: () => homeView?.setFilter?.('all') } };
    }
    if (filt === 'attention') {
      return { icon: 'shield', title: 'Nenhuma pendência', desc: 'Nenhuma sessão está aguardando permissão ou resposta sua.', action: { label: 'Ver todas', icon: 'chat', fn: () => homeView?.setFilter?.('all') } };
    }
    if (filt === 'archived') {
      return { icon: 'archive', title: 'Nenhuma sessão arquivada', desc: 'As sessões que você arquivar ficam guardadas aqui, fora da lista principal.', action: { label: 'Ver ativas', icon: 'chat', fn: () => homeView?.setFilter?.('all') } };
    }
    return { icon: 'logo', title: 'Tudo tranquilo por aqui', desc: 'Crie uma nova sessão para conversar com o OpenCode do seu PC, direto do celular.', action: { label: 'Nova sessão', icon: 'plus', primary: true, fn: () => openNewSessionSheet() } };
  }

  function renderHome(root) {
    const screen = el('div', 'screen');
    const topbar = el('header', 'topbar');
    const brand = el('div', 'brand');
    const mark = el('div', 'brand-mark');
    const markImg = el('img');
    markImg.src = 'icons/icon-192.png';
    markImg.alt = '';
    mark.appendChild(markImg);
    const brandText = el('div', 'brand-text');
    const bn = el('span', 'brand-name silver-text', 'Oobliterated');
    const bs = el('span', 'brand-sub', 'Remote');
    brandText.append(bn, bs);
    brand.append(mark, brandText);
    const pill = el('div', 'pill');
    pill.setAttribute('role', 'status');
    const gear = el('button', 'icon-btn');
    gear.type = 'button';
    gear.setAttribute('aria-label', 'Ajustes');
    gear.appendChild(icon('settings', 'ic-lg'));
    gear.addEventListener('click', () => navigate('#/settings'));
    topbar.append(brand, pill, gear);

    const scroll = el('div', 'scroll home-scroll');
    const head = el('div', 'home-head');
    const h1 = el('h1', 'h1');
    const h1Text = el('span', '', 'Sessões');
    const h1Count = el('span', 'h-count', '0');
    h1.append(h1Text, h1Count);
    const sub = el('p', 'sub', 'Acompanhe e controle o OpenCode do seu PC.');
    const search = el('div', 'search');
    search.appendChild(icon('search', 'ic-md'));
    const searchInput = el('input');
    attrs(searchInput, { type: 'search', placeholder: 'Buscar sessões…', 'aria-label': 'Buscar sessões', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'search' });
    const searchClear = el('button', 'search-clear');
    searchClear.type = 'button';
    searchClear.setAttribute('aria-label', 'Limpar busca');
    searchClear.appendChild(icon('x', 'ic-sm'));
    searchClear.hidden = true;
    search.append(searchInput, searchClear);
    head.append(h1, sub, search);

    const chips = el('div', 'chips');
    chips.setAttribute('role', 'group');
    chips.setAttribute('aria-label', 'Filtrar sessões');
    const bannerSlot = el('div', 'home-banner');
    const listSlot = el('div', 'home-list');
    scroll.append(head, chips, bannerSlot, listSlot);
    screen.append(topbar, scroll);

    const fab = el('button', 'fab');
    fab.type = 'button';
    fab.setAttribute('aria-label', 'Nova sessão');
    const fabPlus = el('span', 'fab-plus');
    fabPlus.appendChild(icon('plus'));
    fab.append(fabPlus, el('span', '', 'Nova sessão'));
    fab.addEventListener('click', () => openNewSessionSheet());
    screen.appendChild(fab);
    root.appendChild(screen);

    let listRaf = null;
    const scheduleUpdate = () => {
      if (listRaf) return;
      listRaf = requestAnimationFrame(() => {
        listRaf = null;
        if (views.current === view) update();
      });
    };

    let chipEls = null;
    const cardCache = new Map();
    let listWrap = null;
    let stateNode = null;
    function renderChips() {
      const counts = homeFilterCounts();
      if (!chipEls) {
        chipEls = [];
        const defs = [
          { id: 'all', label: 'Todas', count: 'all' },
          { id: 'running', label: 'Trabalhando', count: 'running', dot: 'green' },
          { id: 'attention', label: 'Atenção', count: 'attention', dot: 'amber' },
          { id: 'archived', label: 'Arquivadas', count: 'archived' },
        ];
        for (const d of defs) {
          const b = el('button', 'chip');
          b.type = 'button';
          if (d.dot) b.appendChild(el('span', 'chip-dot ' + d.dot));
          b.appendChild(el('span', '', d.label));
          const num = el('span', 'chip-n', '0');
          b.appendChild(num);
          b.addEventListener('click', () => {
            state.homeFilter = d.id;
            renderChips();
            renderList();
          });
          chips.appendChild(b);
          chipEls.push({ def: d, btn: b, num });
        }
      }
      for (const c of chipEls) {
        c.btn.setAttribute('aria-pressed', state.homeFilter === c.def.id ? 'true' : 'false');
        c.num.textContent = String(counts[c.def.count]);
      }
    }

    function sessionCardSig(s) {
      const modelName = s.model && (s.model.name || s.model.id) ? s.model.name || s.model.id : '';
      const when = s.updatedAt || s.createdAt;
      return [
        s.id, s.title || '', s.running ? 1 : 0, sessionIsAttention(s) ? 1 : 0,
        Number(s.pendingPermissions) || 0, Number(s.pendingForms) || 0,
        s.archived ? 1 : 0, s.parentID || '', s.agent || '', modelName,
        totalTokens(s.tokens), fmtCost(s.cost) || '', when ? relTime(when) : '',
      ].join('|');
    }

    function showStateNode(sig, build) {
      if (!stateNode || stateNode.sig !== sig) stateNode = { sig, node: build() };
      reconcileChildren(listSlot, [stateNode.node]);
    }

    function renderList() {
      syncConnBanner(bannerSlot);
      const counts = homeFilterCounts();
      h1Count.textContent = state.homeFilter === 'archived' ? String(counts.archived) : state.homeFilter === 'all' ? String(counts.all) : state.homeFilter === 'running' ? String(counts.running) : String(counts.attention);
      sub.textContent = state.projectLabel ? `Projeto ${state.projectLabel} · OpenCode no seu PC.` : 'Acompanhe e controle o OpenCode do seu PC.';

      if (state.initialLoading && !state.sessions.length && !state.archived.length) {
        showStateNode('skel', buildHomeSkeleton);
        return;
      }
      if (!state.bootstrapLoaded && state.stale) {
        showStateNode('error|' + (state.syncError || ''), () => {
          const em = el('div', 'empty error-state');
          const emIco = el('div', 'empty-ico');
          emIco.appendChild(icon('wifi-off', 'ic-xl'));
          em.append(emIco, el('h2', '', 'Não foi possível falar com a ponte'), el('p', '', state.syncError || 'Confira se o PC está ligado, na mesma rede, e se a ponte está rodando.'));
          const btn = el('button', 'btn btn-primary');
          btn.type = 'button';
          btn.append(icon('refresh', 'ic-md'), el('span', '', 'Tentar de novo'));
          btn.addEventListener('click', retryNow);
          em.appendChild(btn);
          return em;
        });
        return;
      }
      const list = homeFilteredList();
      if (!list.length) {
        const cfg = homeEmptyState();
        const sig = ['empty', cfg.icon, cfg.title, cfg.desc, state.homeFilter, state.homeSearch, state.projectLabel, cfg.action ? cfg.action.label : ''].join('|');
        showStateNode(sig, () => {
          const em = el('div', 'empty');
          em.appendChild(buildEmptyArt(cfg.icon));
          em.append(el('h2', '', cfg.title), el('p', '', cfg.desc));
          if (cfg.action) {
            const btn = el('button', 'btn ' + (cfg.action.primary ? 'btn-primary' : 'btn-ghost'));
            btn.type = 'button';
            btn.appendChild(icon(cfg.action.icon, 'ic-sm'));
            btn.appendChild(el('span', '', cfg.action.label));
            btn.addEventListener('click', cfg.action.fn);
            em.appendChild(btn);
          }
          return em;
        });
        return;
      }
      stateNode = null;
      const aliveIds = new Set();
      for (const s of [...asArray(state.sessions), ...asArray(state.archived)]) if (s && s.id) aliveIds.add(s.id);
      for (const id of [...cardCache.keys()]) if (!aliveIds.has(id)) cardCache.delete(id);
      if (!listWrap) listWrap = el('div', 'session-list');
      const desired = [];
      let i = 0;
      for (const s of list) {
        if (!s || !s.id) continue;
        const sig = sessionCardSig(s);
        const prev = cardCache.get(s.id);
        let entry = prev;
        if (!entry || entry.sig !== sig) {
          const node = buildSessionCard(s);
          entry = { sig, node };
          cardCache.set(s.id, entry);
          if (!prev) animateEnter(node, Math.min(i, 8) * 24);
        }
        desired.push(entry.node);
        i++;
      }
      reconcileChildren(listWrap, desired);
      reconcileChildren(listSlot, [listWrap]);
    }

    function update() {
      if (!state.token) return;
      renderConnPill(pill);
      renderChips();
      renderList();
      if (searchClear) searchClear.hidden = !searchInput.value;
    }
    function onConn() {
      renderConnPill(pill);
      const banner = syncConnBanner(bannerSlot);
      if (!banner) renderList();
    }
    searchInput.value = state.homeSearch;
    searchInput.addEventListener('input', () => {
      state.homeSearch = searchInput.value;
      searchClear.hidden = !searchInput.value;
      renderList();
    });
    searchClear.addEventListener('click', () => {
      state.homeSearch = '';
      searchInput.value = '';
      searchClear.hidden = true;
      renderList();
      searchInput.focus();
    });

    const view = {
      update,
      onConn,
      scheduleUpdate,
      clearSearch: () => {
        state.homeSearch = '';
        searchInput.value = '';
        searchClear.hidden = true;
        renderList();
      },
      setFilter: (f) => {
        state.homeFilter = f;
        renderChips();
        renderList();
      },
      destroy: () => {
        if (listRaf) cancelAnimationFrame(listRaf);
      },
    };
    update();
    return view;
  }
  function buildEmptyArt(iconName) {
    const art = el('div', 'empty-art');
    if (iconName === 'logo') {
      const img = el('img');
      img.src = 'icons/icon-192.png';
      img.alt = '';
      art.appendChild(img);
    } else {
      art.appendChild(el('span', 'empty-ico'));
      art.lastChild.appendChild(icon(iconName, 'ic-xl'));
    }
    return art;
  }
  function buildHomeSkeleton() {
    const wrap = el('div', 'home-skeleton');
    const row = el('div', 'skel-row');
    for (let i = 0; i < 4; i++) row.appendChild(el('span', 'skel skel-chip'));
    wrap.appendChild(row);
    const list = el('div', 'session-list');
    for (let i = 0; i < 3; i++) {
      const c = el('div', 'skel-card');
      c.append(el('div', 'skel skel-line', ''), el('div', 'skel skel-line', ''), el('div', 'skel skel-line', ''));
      c.children[0].style.width = '62%';
      c.children[1].style.width = '40%';
      c.children[2].style.width = '78%';
      c.children[2].style.height = '20px';
      list.appendChild(c);
    }
    wrap.appendChild(list);
    return wrap;
  }

  /* ============================================================
   * Tela: Chat (conversa ao vivo)
   * ============================================================ */
  let localSeq = 0;
  const chatTimers = new Set();
  function chatLater(fn, ms) {
    const t = setTimeout(() => {
      chatTimers.delete(t);
      fn();
    }, ms);
    chatTimers.add(t);
    return t;
  }
  function clearChatTimers() {
    for (const t of chatTimers) clearTimeout(t);
    chatTimers.clear();
  }
  function hashStr(s) {
    const str = String(s ?? '');
    let h = 5381;
    for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }
  function normalizeMsgClient(m) {
    if (!m || typeof m !== 'object' || typeof m.type !== 'string' || !m.id) return null;
    const createdAt = Number(m.createdAt) || 0;
    if (m.type === 'user') return { id: m.id, type: 'user', text: typeof m.text === 'string' ? m.text : '', createdAt };
    if (m.type === 'notice') return { id: m.id, type: 'notice', text: typeof m.text === 'string' ? m.text : '', createdAt };
    if (m.type === 'idle') {
      return {
        id: m.id,
        type: 'idle',
        createdAt,
        outcome: typeof m.outcome === 'string' ? m.outcome : null,
        error: m.error && typeof m.error === 'object' ? { type: typeof m.error.type === 'string' ? m.error.type : '', message: typeof m.error.message === 'string' ? m.error.message : '' } : null,
      };
    }
    if (m.type === 'assistant') {
      return {
        id: m.id,
        type: 'assistant',
        createdAt,
        completedAt: typeof m.completedAt === 'number' ? m.completedAt : null,
        parts: Array.isArray(m.parts) ? m.parts.filter((p) => p && typeof p === 'object' && typeof p.type === 'string') : [],
        agent: typeof m.agent === 'string' ? m.agent : null,
        model: m.model && typeof m.model === 'object' ? m.model : null,
        finish: typeof m.finish === 'string' ? m.finish : null,
        outcome: typeof m.outcome === 'string' ? m.outcome : null,
        error: m.error && typeof m.error === 'object' ? { type: typeof m.error.type === 'string' ? m.error.type : '', message: typeof m.error.message === 'string' ? m.error.message : '' } : null,
        streaming: m.streaming === true,
      };
    }
    return null;
  }
  function normalizeMsgList(list) {
    return asArray(list).map(normalizeMsgClient).filter(Boolean);
  }
  function messageSig(m) {
    if (m.type === 'user' || m.type === 'notice') return m.type + ':' + hashStr(m.text);
    if (m.type === 'idle') return 'idle:' + (m.outcome || '') + ':' + (m.error ? hashStr(JSON.stringify(m.error)) : '');
    if (m.type === 'assistant') {
      const parts = (m.parts || [])
        .map((p) => {
          if (p.type === 'text') return 't' + hashStr(p.text || '');
          if (p.type === 'reasoning') return 'r' + (p.done ? '1' : '0') + hashStr(p.text || '');
          if (p.type === 'tool') {
            return ['x', p.id || '', p.name || '', p.status || '', p.completedAt || 0, hashStr(String(p.input == null ? '' : JSON.stringify(p.input))), hashStr(String(p.output ?? '')), hashStr(String(p.error ?? ''))].join(',');
          }
          return p.type;
        })
        .join('|');
      return ['a', m.streaming ? 1 : 0, m.finish || '', m.outcome || '', m.agent || '', m.model ? m.model.name || m.model.id || '' : '', m.error ? hashStr(JSON.stringify(m.error)) : '', parts].join('~');
    }
    return m.id;
  }

  function sessionPendingLists(sid) {
    return {
      permissions: asArray(state.pending.permissions).filter((p) => p && (p.sessionID || '') === sid),
      forms: asArray(state.pending.forms).filter((f) => f && (f.sessionID || '') === sid),
    };
  }
  function upsertPendingFromDetail(sid, detail) {
    ensureUiMaps();
    const perms = asArray(detail.permissions).filter((p) => p && p.id && (p.sessionID || sid) === sid && !state.ui.resolvedIds.has('perm:' + p.id));
    const forms = asArray(detail.forms).filter((f) => f && f.id && (f.sessionID || sid) === sid && !state.ui.resolvedIds.has('form:' + f.id));
    state.pending.permissions = asArray(state.pending.permissions).filter((p) => p && (p.sessionID || '') !== sid).concat(perms);
    state.pending.forms = asArray(state.pending.forms).filter((f) => f && (f.sessionID || '') !== sid).concat(forms);
    // formulário que sumiu do servidor: limpa rascunhos e UI
    const validFormIds = new Set(asArray(state.pending.forms).map((f) => f.id));
    pruneFormStores(validFormIds);
    processPendingNotifications();
    updateNav();
  }
  function updateSummaryFromServer(summary) {
    if (!summary) return;
    let found = false;
    for (const list of [state.sessions, state.archived]) {
      const idx = list.findIndex((s) => s.id === summary.id);
      if (idx !== -1) {
        list[idx] = { ...list[idx], ...summary };
        found = true;
      }
    }
    if (summary.archived) {
      state.sessions = state.sessions.filter((s) => s.id !== summary.id);
      if (!state.archived.some((s) => s.id === summary.id)) state.archived.unshift(summary);
    } else if (found) {
      const inArch = state.archived.findIndex((s) => s.id === summary.id);
      if (inArch !== -1) {
        state.archived.splice(inArch, 1);
        if (!state.sessions.some((s) => s.id === summary.id)) state.sessions.unshift(summary);
      }
    }
  }

  function renderChat(root, sessionId) {
    const screen = el('div', 'screen chat-screen');

    /* ---- Barra superior ---- */
    const top = el('header', 'chat-top');
    const backBtn = el('button', 'icon-btn');
    backBtn.type = 'button';
    backBtn.setAttribute('aria-label', 'Voltar para sessões');
    backBtn.appendChild(icon('back', 'ic-lg'));
    backBtn.addEventListener('click', () => navigate('#/'));
    const head = el('div', 'chat-head-main');
    head.setAttribute('role', 'button');
    head.setAttribute('tabindex', '0');
    head.setAttribute('aria-label', 'Opções da sessão');
    const titleRow = el('div', 'chat-title-row');
    const titleEl = el('h1', 'chat-title', 'Sessão');
    titleRow.appendChild(titleEl);
    const subEl = el('div', 'chat-sub');
    const subDot = el('span', 'sub-dot');
    const subText = el('span', 'sub-text');
    const subStatus = el('span', 'sub-status');
    subEl.append(subDot, subText, subStatus);
    head.append(titleRow, subEl);
    const menuBtn = el('button', 'icon-btn');
    menuBtn.type = 'button';
    menuBtn.setAttribute('aria-label', 'Mais ações da sessão');
    menuBtn.appendChild(icon('more', 'ic-lg'));
    const progress = el('div', 'chat-progress');
    progress.hidden = true;
    top.append(backBtn, head, menuBtn, progress);

    /* ---- Corpo ---- */
    const body = el('div', 'chat-body');
    const scroll = el('div', 'chat-scroll');
    scroll.setAttribute('role', 'log');
    scroll.setAttribute('aria-label', 'Mensagens da conversa');
    const msgList = el('div', 'msg-list');
    scroll.appendChild(msgList);
    const jumpBtn = el('button', 'jump-btn');
    jumpBtn.type = 'button';
    jumpBtn.setAttribute('aria-label', 'Ir para o fim da conversa');
    jumpBtn.appendChild(icon('arrow-down', 'ic-md'));
    jumpBtn.hidden = true;
    const jumpCount = el('span');
    jumpCount.hidden = true;
    jumpBtn.classList.add('has-new');
    body.append(scroll, jumpBtn);

    /* ---- Dock ---- */
    const dock = el('div', 'dock');
    const pendingSlot = el('div', 'pending');
    pendingSlot.setAttribute('aria-label', 'Pendências desta sessão');
    const qhint = el('div', 'queue-hint');
    qhint.hidden = true;
    qhint.append(icon('zap'), el('span', '', 'Em execução — sua mensagem entra na próxima etapa'));
    const composer = el('div', 'composer');
    const ta = el('textarea');
    attrs(ta, {
      rows: '1',
      placeholder: 'Escreva para o OpenCode…',
      'aria-label': 'Mensagem para o OpenCode',
      enterkeyhint: 'send',
      autocapitalize: 'sentences',
      autocomplete: 'off',
      spellcheck: 'false',
      maxlength: String(MAX_PROMPT),
    });
    const sendBtn = el('button', 'send-btn');
    sendBtn.type = 'button';
    sendBtn.setAttribute('aria-label', 'Enviar mensagem');
    sendBtn.appendChild(icon('send'));
    const stopBtn = el('button', 'stop-btn');
    stopBtn.type = 'button';
    stopBtn.setAttribute('aria-label', 'Parar execução');
    stopBtn.appendChild(icon('stop'));
    stopBtn.hidden = true;
    composer.append(ta, stopBtn, sendBtn);
    dock.append(pendingSlot, qhint, composer);

    screen.append(top, body, dock);
    root.appendChild(screen);

    /* ---- Estado do chat ---- */
    let cached = state.cachedChat && state.cachedChat.id === sessionId ? state.cachedChat : null;
    if (!cached) {
      // Fallback: a conversa pode ter sido cacheada depois do boot (ex.: aberta online e revisitada offline).
      try {
        const disk = JSON.parse(safeStorageGet(localStorage, CACHE_KEY) || 'null');
        if (disk && disk.chat && disk.chat.id === sessionId && Array.isArray(disk.chat.messages)) {
          cached = disk.chat;
          state.cachedChat = disk.chat;
        }
      } catch {}
    }
    const draftSaved = state.ui.drafts && state.ui.drafts.has(sessionId) ? state.ui.drafts.get(sessionId) : '';
    const chat = {
      sessionId,
      session: null,
      messages: cached ? normalizeMsgList(cached.messages) : [],
      olderCursor: cached ? cached.olderCursor || null : null,
      olderPages: 0,
      running: false,
      loaded: false,
      loading: false,
      loadingOlder: false,
      error: null,
      notFound: false,
      draft: draftSaved || '',
      sending: false,
      interrupting: false,
      local: [],
      unseen: false,
      forceBottom: true,
      keepAnchor: null,
      expanded: new Set(),
      reasonOpen: new Map(),
      toolOpen: new Map(),
      nodeCache: new Map(),
      formInstances: new Map(),
      pendingCache: new Map(),
      olderRowCache: null,
      thinkingNode: null,
      els: { top, head, titleEl, subDot, subText, subStatus, progress, scroll, msgList, jumpBtn, jumpCount, dock, pendingSlot, qhint, composer, ta, sendBtn, stopBtn, backBtn, menuBtn },
    };
    state.chat = chat;

    const summary = findSessionSummary(sessionId);
    if (summary) {
      chat.session = { ...summary };
      chat.running = summary.running === true;
    }
    state.ui.wasRunning.set(sessionId, chat.running);

    function updateChatHeader() {
      const s = chat.session || summary || null;
      const title = (s && s.title) || 'Sessão';
      titleEl.textContent = title;
      document.title = `${title} · Oobliterated Remote`;
      const modelName = s && s.model ? s.model.name || s.model.id || '' : '';
      const subParts = [];
      if (modelName) subParts.push(modelName);
      if (s && s.agent) subParts.push(s.agent);
      subText.textContent = subParts.join(' · ') || 'OpenCode';
      const lists = sessionPendingLists(sessionId);
      const pendingCount = lists.permissions.length + lists.forms.length;
      let statusText = '';
      let statusClass = '';
      if (chat.notFound) statusText = '';
      else if (pendingCount > 0) {
        statusText = `Aguardando você (${pendingCount})`;
        statusClass = 'attention';
      } else if (chat.running) {
        statusText = 'Trabalhando';
        statusClass = 'running';
      } else {
        statusText = 'Ociosa';
      }
      subStatus.textContent = statusText;
      subStatus.className = 'sub-status ' + statusClass;
      subDot.className = 'sub-dot ' + (pendingCount > 0 ? 'attention' : chat.running ? 'running' : '');
      progress.hidden = !chat.running;
      menuBtn.disabled = chat.notFound;
      backBtn.setAttribute('aria-label', chat.notFound ? 'Voltar para sessões' : 'Voltar');
    }

    function autoGrow() {
      ta.style.height = 'auto';
      const h = Math.min(Math.max(ta.scrollHeight, 22), 132);
      ta.style.height = h + 'px';
    }
    let stopIconSig = '';
    let sendIconSig = '';
    function renderComposerState() {
      const running = chat.running;
      stopBtn.hidden = !running;
      stopBtn.disabled = chat.interrupting;
      const stopIcon = chat.interrupting ? 'spin' : 'stop';
      if (stopIconSig !== stopIcon) {
        stopIconSig = stopIcon;
        clear(stopBtn);
        stopBtn.appendChild(chat.interrupting ? spinner('sm') : icon('stop'));
      }
      stopBtn.setAttribute('aria-label', chat.interrupting ? 'Parando…' : 'Parar execução');
      const hasText = chat.draft.trim().length > 0;
      sendBtn.disabled = !hasText || chat.sending || chat.notFound;
      sendBtn.setAttribute('aria-label', running ? 'Enviar agora (entra na próxima etapa)' : 'Enviar mensagem');
      const sendIcon = chat.sending ? 'spin' : running ? 'clock' : 'send';
      if (sendIconSig !== sendIcon) {
        sendIconSig = sendIcon;
        clear(sendBtn);
        sendBtn.appendChild(chat.sending ? spinner('dark sm') : icon(running ? 'clock' : 'send'));
      }
      sendBtn.style.background = running && hasText ? 'linear-gradient(180deg, #fde68a, #fbbf24 55%, #e59a0c)' : '';
      qhint.hidden = !running;
      composer.classList.toggle('is-running', running);
      dock.classList.toggle('archived', chat.notFound);
    }
    function syncTaFromDraft() {
      if (ta.value !== chat.draft) ta.value = chat.draft;
      autoGrow();
    }

    function updateJumpBtn() {
      const atBottom = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 56;
      if (atBottom) chat.unseen = false;
      jumpBtn.hidden = atBottom || chat.notFound || (!chat.messages.length && !chat.local.length);
      jumpBtn.classList.toggle('has-new', chat.unseen && !atBottom);
    }

    function renderTimeline(opts = {}) {
      const prevTop = scroll.scrollTop;
      const prevHeight = scroll.scrollHeight;
      const prevBottom = prevHeight - prevTop - scroll.clientHeight < 56;
      const shouldBottom = !!opts.instantBottom || chat.forceBottom || chat.keepAnchor === null && prevBottom;
      chat.forceBottom = false;

      const desired = [];
      const hasContent = chat.messages.length > 0 || chat.local.length > 0 || chat.running;
      if (chat.notFound) {
        chat.nodeCache.clear();
        chat.olderRowCache = null;
        desired.push(buildChatNotFound());
      } else if (chat.loading && !chat.messages.length && !chat.local.length) {
        desired.push(buildChatSkeleton());
      } else if (chat.error && !chat.messages.length && !chat.local.length && !chat.running) {
        desired.push(buildChatError());
      } else if (!hasContent) {
        desired.push(buildChatEmpty());
      } else {
        const liveKeys = new Set();
        if (chat.olderCursor || chat.olderPages > 0) {
          const olderSig = `${chat.olderCursor || ''}|${chat.olderPages}|${chat.loadingOlder ? 1 : 0}`;
          if (!chat.olderRowCache || chat.olderRowCache.sig !== olderSig) {
            chat.olderRowCache = { sig: olderSig, node: buildOlderRow() };
          }
          liveKeys.add('__older__');
          desired.push(chat.olderRowCache.node);
        } else {
          chat.olderRowCache = null;
        }
        for (const m of chat.messages) {
          liveKeys.add(m.id);
          const sig = messageSig(m);
          const prevNode = chat.nodeCache.get(m.id);
          let cachedNode = prevNode;
          if (!cachedNode || cachedNode.sig !== sig) {
            const node = buildMessageNode(m);
            cachedNode = { sig, node };
            chat.nodeCache.set(m.id, cachedNode);
            if (!prevNode) animateEnter(node);
          }
          desired.push(cachedNode.node);
        }
        for (const l of chat.local) {
          const key = 'local:' + l.id;
          liveKeys.add(key);
          const sig = (l.__delivery || '') + '|' + String(l.text || '');
          const prevNode = chat.nodeCache.get(key);
          let cachedNode = prevNode;
          if (!cachedNode || cachedNode.sig !== sig) {
            const node = buildLocalUserNode(l);
            cachedNode = { sig, node };
            chat.nodeCache.set(key, cachedNode);
            if (!prevNode) animateEnter(node);
          }
          desired.push(cachedNode.node);
        }
        for (const key of [...chat.nodeCache.keys()]) if (!liveKeys.has(key)) chat.nodeCache.delete(key);
        if (chat.running && !hasVisibleLiveText()) {
          if (!chat.thinkingNode) chat.thinkingNode = buildThinkingRow();
          desired.push(chat.thinkingNode);
        }
      }
      reconcileChildren(msgList, desired);

      if (chat.keepAnchor) {
        scroll.scrollTop = chat.keepAnchor.prevTop + (scroll.scrollHeight - chat.keepAnchor.prevHeight);
        chat.keepAnchor = null;
      } else if (shouldBottom) {
        scroll.scrollTop = scroll.scrollHeight;
        chat.unseen = false;
      } else {
        scroll.scrollTop = prevTop;
        if (scroll.scrollHeight > prevHeight + 6 && !shouldBottom) chat.unseen = true;
      }
      updateJumpBtn();
    }

    function hasVisibleLiveText() {
      for (let i = chat.messages.length - 1; i >= 0; i--) {
        const m = chat.messages[i];
        if (m.type !== 'assistant') continue;
        if (!m.streaming) return false;
        return (m.parts || []).some((p) => p.type === 'text' && typeof p.text === 'string' && p.text.trim().length > 0);
      }
      return false;
    }

    function renderDockPending() {
      const lists = sessionPendingLists(sessionId);
      // limpa instâncias de formulários que não existem mais
      for (const fid of [...chat.formInstances.keys()]) {
        if (!lists.forms.some((f) => f.id === fid)) {
          chat.formInstances.delete(fid);
          state.ui.formDrafts.delete(fid);
        }
      }
      const desired = [];
      const alive = new Set();
      for (const perm of lists.permissions) {
        if (!perm || !perm.id) continue;
        const key = 'perm:' + perm.id;
        alive.add(key);
        const sig = permCardSig(perm);
        let entry = chat.pendingCache.get(key);
        const isNew = !entry;
        if (!entry || entry.sig !== sig) {
          const node = buildPermissionCard(perm, { compact: true, onChanged: onPendingChanged });
          entry = { sig, node };
          chat.pendingCache.set(key, entry);
          if (isNew) animateEnter(node);
        }
        desired.push(entry.node);
      }
      for (const form of lists.forms) {
        if (!form || !form.id) continue;
        const key = 'form:' + form.id;
        alive.add(key);
        const sig = formCardSig(form);
        let entry = chat.pendingCache.get(key);
        const isNew = !entry;
        if (!entry || entry.sig !== sig) {
          const node = buildFormCard(form, { compact: true, chat, onChanged: onPendingChanged });
          entry = { sig, node };
          chat.pendingCache.set(key, entry);
          if (isNew) animateEnter(node);
        }
        desired.push(entry.node);
      }
      for (const key of [...chat.pendingCache.keys()]) if (!alive.has(key)) chat.pendingCache.delete(key);
      reconcileChildren(pendingSlot, desired);
      updateChatHeader();
      renderComposerState();
    }

    function onPendingChanged() {
      if (state.chat !== chat) return;
      renderDockPending();
      updateNav();
      saveCacheSoon();
      scheduleBootstrapSync();
    }

    function applyDetail(detail) {
      const s = normalizeSummaryClient(detail && detail.session);
      if (s) {
        chat.session = s;
        updateSummaryFromServer(s);
      }
      upsertPendingFromDetail(sessionId, detail || {});
      if (typeof (detail && detail.running) === 'boolean') applyRunning(detail.running);
    }

    function applyRunning(running) {
      const next = running === true;
      const changed = chat.running !== next;
      chat.running = next;
      const sm = findSessionSummary(sessionId);
      if (sm) sm.running = next;
      state.ui.wasRunning.set(sessionId, next);
      if (changed) {
        updateChatHeader();
        renderComposerState();
        renderTimeline({});
      }
    }

    function applyMessagesResponse(resp) {
      const fresh = normalizeMsgList(resp && resp.messages);
      const cursor = resp && typeof resp.olderCursor === 'string' && resp.olderCursor ? resp.olderCursor : null;
      if (chat.olderPages === 0) {
        chat.messages = fresh;
        chat.olderCursor = cursor;
      } else {
        const freshIds = new Set(fresh.map((m) => m.id));
        let prefix;
        if (fresh.length) {
          const idx = chat.messages.findIndex((m) => m.id === fresh[0].id);
          if (idx !== -1) prefix = chat.messages.slice(0, idx);
          else {
            const cutoff = Number(fresh[0].createdAt) || 0;
            prefix = chat.messages.filter((m) => (Number(m.createdAt) || 0) < cutoff);
          }
          prefix = prefix.filter((m) => !freshIds.has(m.id));
        } else {
          prefix = chat.messages.slice();
        }
        chat.messages = prefix.concat(fresh);
      }
      reconcileLocals();
      if (resp && typeof resp.running === 'boolean') applyRunning(resp.running);
      else if (chat.session && typeof chat.session.running === 'boolean') applyRunning(chat.session.running);
    }

    function reconcileLocals() {
      if (!chat.local.length) return;
      const serverUser = chat.messages.filter((m) => m.type === 'user');
      chat.local = chat.local.filter((l) => {
        const key = normSearch(l.text.trim());
        return !serverUser.some((m) => normSearch(m.text.trim()) === key && (Number(m.createdAt) || 0) >= l.createdAt - 8000);
      });
    }

    async function loadChat() {
      if (chat.loading) return;
      chat.loading = true;
      chat.error = null;
      if (!chat.messages.length) renderTimeline({});
      try {
        const enc = encodeId(sessionId);
        const [detail, msgs] = await Promise.all([
          apiGet(`/api/sessions/${enc}`),
          apiGet(`/api/sessions/${enc}/messages?limit=100`),
        ]);
        if (state.chat !== chat) return;
        chat.notFound = false;
        applyDetail(detail);
        applyMessagesResponse(msgs);
        chat.loading = false;
        chat.loaded = true;
        chat.forceBottom = true;
        renderAll();
        saveCache();
      } catch (err) {
        if (state.chat !== chat) return;
        chat.loading = false;
        if (err instanceof ApiError && err.status === 401) return;
        if (err instanceof ApiError && err.status === 404) {
          markNotFound();
          return;
        }
        chat.error = friendlyError(err);
        renderAll();
      }
    }

    function markNotFound() {
      chat.notFound = true;
      chat.loading = false;
      chat.running = false;
      renderAll();
    }

    async function refreshMessagesLive() {
      if (state.chat !== chat || chat.notFound || chat.loading) return;
      try {
        const resp = await apiGet(`/api/sessions/${encodeId(sessionId)}/messages?limit=100`);
        if (state.chat !== chat) return;
        applyMessagesResponse(resp);
        renderTimeline({});
        updateChatHeader();
        saveCacheSoon();
      } catch (err) {
        if (state.chat !== chat) return;
        if (err instanceof ApiError && err.status === 404) {
          markNotFound();
        }
      }
    }
    async function refreshDetailLive() {
      if (state.chat !== chat || chat.notFound) return;
      try {
        const detail = await apiGet(`/api/sessions/${encodeId(sessionId)}`);
        if (state.chat !== chat) return;
        if (chat.session && chat.session.title !== normalizeSummaryClient(detail.session)?.title) {
          // título mudou: também atualiza a lista (o SSE de sessões cuida do resto)
        }
        applyDetail(detail);
        renderDockPending();
        saveCacheSoon();
        scheduleSessionsSync();
      } catch (err) {
        if (state.chat !== chat) return;
        if (err instanceof ApiError && err.status === 404) markNotFound();
      }
    }
    chat.refreshMessagesLive = refreshMessagesLive;
    chat.refreshDetailLive = refreshDetailLive;

    async function loadOlder() {
      if (chat.loadingOlder || !chat.olderCursor || chat.notFound) return;
      chat.loadingOlder = true;
      // Guarda a âncora original (topo/altura antes de qualquer re-render).
      const anchor = { prevTop: scroll.scrollTop, prevHeight: scroll.scrollHeight };
      renderTimeline({});
      try {
        const resp = await apiGet(`/api/sessions/${encodeId(sessionId)}/messages?limit=50&cursor=${encodeURIComponent(chat.olderCursor)}`);
        if (state.chat !== chat) return;
        const older = normalizeMsgList(resp && resp.messages);
        const existing = new Set(chat.messages.map((m) => m.id));
        const add = older.filter((m) => !existing.has(m.id));
        chat.messages = add.concat(chat.messages);
        chat.olderPages += 1;
        chat.olderCursor = resp && typeof resp.olderCursor === 'string' && resp.olderCursor ? resp.olderCursor : null;
        chat.loadingOlder = false;
        // Mantém a mensagem que estava no topo visível no mesmo lugar após o prepend.
        chat.keepAnchor = { prevTop: anchor.prevTop, prevHeight: anchor.prevHeight };
        renderTimeline({});
        chat.keepAnchor = null;
        saveCacheSoon();
      } catch (err) {
        if (state.chat !== chat) return;
        chat.loadingOlder = false;
        chat.keepAnchor = { prevTop: anchor.prevTop, prevHeight: anchor.prevHeight };
        if (err instanceof ApiError && err.status === 401) return;
        toast(friendlyError(err), 'error', 'alert');
        renderTimeline({});
        chat.keepAnchor = null;
      }
    }
    chat.loadOlder = loadOlder;

    async function sendPrompt() {
      const text = chat.draft.trim();
      if (!text || chat.sending) return;
      if (text.length > MAX_PROMPT) {
        toast(`Mensagem longa demais (máx. ${MAX_PROMPT} caracteres).`, 'error', 'alert');
        return;
      }
      const queued = chat.running;
      const prevDraft = chat.draft;
      chat.sending = true;
      const local = { id: 'local_' + ++localSeq, type: 'user', text, createdAt: Date.now(), __local: true, __delivery: 'steer' };
      chat.local.push(local);
      chat.draft = '';
      syncTaFromDraft();
      renderComposerState();
      chat.forceBottom = true;
      renderTimeline({});
      try {
        await apiPost(`/api/sessions/${encodeId(sessionId)}/prompt`, { text, delivery: queued ? 'steer' : undefined });
        if (state.chat !== chat) return;
        chat.sending = false;
        if (queued) {
          toast('Enviada — o agente recebe na próxima etapa.', 'info', 'zap');
        } else {
          // otimista: a execução começa em seguida
          applyRunning(true);
        }
        renderComposerState();
        updateChatHeader();
        saveCacheSoon();
        chatLater(() => {
          if (state.chat === chat) refreshMessagesLive();
        }, 120);
        scheduleSessionsSync();
      } catch (err) {
        if (state.chat !== chat) return;
        chat.local = chat.local.filter((l) => l !== local);
        chat.sending = false;
        chat.draft = prevDraft === chat.draft ? prevDraft : chat.draft || prevDraft;
        syncTaFromDraft();
        renderComposerState();
        renderTimeline({});
        toast(friendlyError(err), 'error', 'alert');
      }
    }

    async function interrupt() {
      if (chat.interrupting) return;
      chat.interrupting = true;
      renderComposerState();
      try {
        await apiPost(`/api/sessions/${encodeId(sessionId)}/interrupt`, {});
        if (state.chat !== chat) return;
        toast('Parada solicitada.', 'info', 'stop');
        scheduleChatMessages();
        scheduleChatDetail();
        scheduleSessionsSync();
      } catch (err) {
        if (state.chat !== chat) return;
        if (!(err instanceof ApiError && err.status === 401)) toast(friendlyError(err), 'error', 'alert');
      } finally {
        if (state.chat === chat) {
          chat.interrupting = false;
          renderComposerState();
        }
      }
    }
    chat.sendPrompt = sendPrompt;

    /* ---- Eventos de UI ---- */
    function onScroll() {
      updateJumpBtn();
    }
    scroll.addEventListener('scroll', onScroll, { passive: true });

    jumpBtn.addEventListener('click', () => {
      chat.unseen = false;
      try {
        scroll.scrollTo({ top: scroll.scrollHeight, behavior: 'smooth' });
      } catch {
        scroll.scrollTop = scroll.scrollHeight;
      }
      updateJumpBtn();
    });

    ta.addEventListener('input', () => {
      chat.draft = ta.value;
      autoGrow();
      renderComposerState();
    });
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
        let fine = false;
        try {
          fine = window.matchMedia('(pointer: fine)').matches;
        } catch {}
        if (fine) {
          e.preventDefault();
          sendPrompt();
        }
      }
    });
    sendBtn.addEventListener('click', () => sendPrompt());
    stopBtn.addEventListener('click', () => interrupt());
    menuBtn.addEventListener('click', () => openSessionMenu(chat));
    head.addEventListener('click', () => openSessionMenu(chat));
    head.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openSessionMenu(chat);
      }
    });

    function renderAll() {
      updateChatHeader();
      renderDockPending();
      renderTimeline({ instantBottom: chat.forceBottom });
      composer.hidden = chat.notFound;
      pendingSlot.hidden = chat.notFound;
      qhint.hidden = chat.notFound || !chat.running;
      syncTaFromDraft();
    }

    function syncSummary() {
      const sm = findSessionSummary(sessionId);
      if (!sm) return;
      const prevRunning = chat.running;
      chat.session = { ...(chat.session || {}), ...sm };
      if (typeof sm.running === 'boolean') chat.running = sm.running;
      state.ui.wasRunning.set(sessionId, chat.running);
      updateChatHeader();
      renderComposerState();
      if (prevRunning !== chat.running) renderTimeline({});
    }
    chat.reloadChat = () => {
      chat.error = null;
      chat.loading = true;
      chat.loaded = false;
      renderTimeline({});
      loadChat();
    };
    chat.refreshChrome = () => {
      updateChatHeader();
      renderDockPending();
    };
    chat.renderPending = () => {
      renderDockPending();
    };
    chat.onPendingResolved = () => {
      renderDockPending();
      updateChatHeader();
    };

    const view = {
      syncSummary,
      onConn: () => {},
      destroy: () => {
        if (state.ui.drafts) {
          if (chat.draft.trim()) state.ui.drafts.set(sessionId, chat.draft);
          else state.ui.drafts.delete(sessionId);
        }
        scroll.removeEventListener('scroll', onScroll);
        clearChatTimers();
        if (Array.isArray(chat.messages) && chat.messages.length) {
          state.cachedChat = { id: sessionId, messages: chat.messages.slice(-50), olderCursor: chat.olderCursor || null, savedAt: Date.now() };
          saveCache();
        }
        if (state.chat === chat) state.chat = null;
      },
    };

    updateChatHeader();
    renderComposerState();
    renderAll();
    loadChat();

    return view;
  }

  function refreshChatMessages() {
    if (state.chat && typeof state.chat.refreshMessagesLive === 'function') state.chat.refreshMessagesLive();
  }
  function refreshChatDetail() {
    if (state.chat && typeof state.chat.refreshDetailLive === 'function') state.chat.refreshDetailLive();
  }
  const saveCacheSoon = saveCache;

  /* ============================================================
   * Construção de mensagens (markdown seguro, ferramentas, raciocínio)
   * ============================================================ */
  function safeUrl(raw) {
    const url = String(raw || '').trim();
    if (!url || /[\s<>"']/.test(url)) return null;
    try {
      const u = new URL(url, location.href);
      if (u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'mailto:') return u.href;
      return null;
    } catch {
      return null;
    }
  }
  function buildAnchor(label, href) {
    const safe = safeUrl(href);
    if (!safe) return document.createTextNode(label || href || '');
    const a = el('a');
    attrs(a, { href: safe, target: '_blank', rel: 'noopener noreferrer nofollow' });
    a.textContent = label || safe;
    return a;
  }
  function bindCopy(btn, text, idleLabel, okLabel, minor = false) {
    let resetTimer = null;
    btn.type = 'button';
    if (!minor) {
      btn.append(icon('copy', 'ic'), el('span', '', idleLabel));
    } else {
      btn.append(icon('copy', 'ic'));
    }
    btn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const ok = await copyText(text);
      clearTimeout(resetTimer);
      if (!ok) {
        toast('Não foi possível copiar.', 'error', 'alert');
        return;
      }
      vibrate(8);
      btn.classList.add('copied');
      clear(btn);
      btn.append(icon('check', 'ic'), ...(minor ? [] : [el('span', '', okLabel)]));
      if (minor) btn.setAttribute('aria-label', okLabel);
      resetTimer = setTimeout(() => {
        if (!btn.isConnected) return;
        btn.classList.remove('copied');
        clear(btn);
        if (minor) {
          btn.append(icon('copy', 'ic'));
          btn.setAttribute('aria-label', idleLabel);
        } else {
          btn.append(icon('copy', 'ic'), el('span', '', idleLabel));
        }
      }, 1600);
    });
    if (minor) btn.setAttribute('aria-label', idleLabel);
  }

  /* ---------- Markdown ---------- */
  const ESCAPABLE = '\\`*_{}[]()#+-.!|~>';
  function isBlockStart(line) {
    return /^ {0,3}(#{1,4}\s|>\s?|`{3,}|~{3,}|([-*+]|\d{1,9}[.)])\s+)/.test(line) || /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line);
  }
  function findClosingBracket(s, start) {
    let depth = 0;
    for (let i = start; i < s.length; i++) {
      const c = s[i];
      if (c === '\\') {
        i++;
        continue;
      }
      if (c === '`') {
        let n = 1;
        while (s[i + n] === '`') n++;
        const fence = '`'.repeat(n);
        const end = s.indexOf(fence, i + n);
        if (end !== -1) i = end + n - 1;
        continue;
      }
      if (c === '[') depth++;
      else if (c === ']') {
        depth--;
        if (depth === 0) return i;
      }
    }
    return -1;
  }
  function findInlineClose(s, from, marker) {
    let idx = s.indexOf(marker, from);
    while (idx !== -1) {
      const prev = s[idx - 1];
      const next = s[idx + marker.length];
      const okClose = idx > from && prev && !/\s/.test(prev) && prev !== '\\';
      // fechamento simples não pode ser metade de um marcador duplo
      const halfDouble = marker.length === 1 && (prev === marker || next === marker);
      if (okClose && !halfDouble) return idx;
      idx = s.indexOf(marker, idx + marker.length);
    }
    return -1;
  }
  function appendInline(parent, text, opts = {}) {
    const s = String(text ?? '').replace(/\r/g, '');
    let buf = '';
    const flush = () => {
      if (buf) {
        parent.appendChild(document.createTextNode(buf));
        buf = '';
      }
    };
    let i = 0;
    while (i < s.length) {
      const ch = s[i];
      if (ch === '\\' && i + 1 < s.length && ESCAPABLE.includes(s[i + 1])) {
        buf += s[i + 1];
        i += 2;
        continue;
      }
      if (ch === '\n') {
        flush();
        parent.appendChild(el('br'));
        i++;
        continue;
      }
      if (ch === '`') {
        let n = 1;
        while (s[i + n] === '`') n++;
        const fence = '`'.repeat(n);
        const end = s.indexOf(fence, i + n);
        if (end !== -1 && end > i + n) {
          flush();
          let code = s.slice(i + n, end).replace(/\n/g, ' ');
          if (code.length > 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim()) code = code.slice(1, -1);
          parent.appendChild(el('code', null, code));
          i = end + n;
          continue;
        }
      }
      if (!opts.inLink) {
        if (ch === '[') {
          const close = findClosingBracket(s, i);
          if (close !== -1 && s[close + 1] === '(') {
            const endParen = s.indexOf(')', close + 2);
            if (endParen !== -1) {
              const label = s.slice(i + 1, close);
              let rawUrl = s.slice(close + 2, endParen).trim();
              if (rawUrl.startsWith('<') && rawUrl.endsWith('>')) rawUrl = rawUrl.slice(1, -1);
              const safe = safeUrl(rawUrl);
              if (safe) {
                flush();
                const a = el('a');
                attrs(a, { href: safe, target: '_blank', rel: 'noopener noreferrer nofollow' });
                appendInline(a, label || rawUrl, { inLink: true });
                parent.appendChild(a);
                i = endParen + 1;
                continue;
              }
            }
          }
        }
        if (ch === '<') {
          const m = /^<((?:https?:\/\/|mailto:)[^\s<>]+)>/i.exec(s.slice(i));
          if (m) {
            const safe = safeUrl(m[1]);
            if (safe) {
              flush();
              parent.appendChild(buildAnchor(m[1], safe));
              i += m[0].length;
              continue;
            }
          }
        }
        if ((ch === 'h' || ch === 'H') && /^https?:\/\//i.test(s.slice(i, i + 8)) && (i === 0 || /[\s(\[]/.test(s[i - 1]))) {
          const m = /^https?:\/\/[^\s<>"'`]+/i.exec(s.slice(i));
          if (m) {
            let url = m[0];
            while (/[.,;:!?]$/.test(url)) url = url.slice(0, -1);
            while (url.endsWith(')') && (url.match(/\(/g) || []).length < (url.match(/\)/g) || []).length) url = url.slice(0, -1);
            if (url.length > 8) {
              const safe = safeUrl(url);
              if (safe) {
                flush();
                parent.appendChild(buildAnchor(url, safe));
                i += url.length;
                continue;
              }
            }
          }
        }
      }
      if (ch === '*' || ch === '_' || ch === '~') {
        const double = s[i + 1] === ch;
        if (ch === '~' && !double) {
          buf += ch;
          i++;
          continue;
        }
        const marker = double ? ch + ch : ch;
        const after = s[i + marker.length];
        const before = s[i - 1];
        const boundaryOk = ch === '*' || !before || /[\s([{'"“—–]/.test(before);
        if (after && !/\s/.test(after) && boundaryOk) {
          const closeIdx = findInlineClose(s, i + marker.length, marker);
          if (closeIdx > i + marker.length) {
            flush();
            const inner = s.slice(i + marker.length, closeIdx);
            const tag = ch === '~' ? 'del' : double ? 'strong' : 'em';
            const node = el(tag);
            appendInline(node, inner, opts);
            parent.appendChild(node);
            i = closeIdx + marker.length;
            continue;
          }
        }
        if (double) {
          buf += marker;
          i += 2;
        } else {
          buf += ch;
          i++;
        }
        continue;
      }
      buf += ch;
      i++;
    }
    flush();
  }
  function buildCodeCard(lang, code) {
    const card = el('div', 'code-card');
    const head = el('div', 'code-head');
    const langEl = el('span', 'code-lang', lang || 'código');
    const btn = el('button', 'copy-btn');
    bindCopy(btn, code, 'Copiar', 'Copiado', false);
    head.append(langEl, btn);
    const pre = el('pre');
    const codeEl = el('code', null, code);
    pre.appendChild(codeEl);
    card.append(head, pre);
    return card;
  }
  function renderMarkdown(src) {
    const root = el('div', 'md');
    const text = String(src ?? '').replace(/\r\n?/g, '\n');
    const lines = text.split('\n');
    let i = 0;
    let para = [];
    const flushPara = () => {
      if (!para.length) return;
      const p = el('p');
      appendInline(p, para.join('\n'));
      root.appendChild(p);
      para = [];
    };
    while (i < lines.length) {
      const line = lines[i];
      const fence = /^ {0,3}(`{3,}|~{3,})\s*([^\s`~]*)\s*$/.exec(line);
      if (fence) {
        flushPara();
        const fx = fence[1];
        const marker = fx[0];
        const closeRe = new RegExp('^ {0,3}' + (marker === '`' ? '`' : '~') + '{' + fx.length + ',}\\s*$');
        const buf = [];
        i++;
        while (i < lines.length) {
          if (closeRe.test(lines[i])) {
            i++;
            break;
          }
          buf.push(lines[i]);
          i++;
        }
        root.appendChild(buildCodeCard(fence[2] || '', buf.join('\n')));
        continue;
      }
      if (/^\s*$/.test(line)) {
        flushPara();
        i++;
        continue;
      }
      const heading = /^ {0,3}(#{1,4})\s+(.*?)\s*#*\s*$/.exec(line);
      if (heading) {
        flushPara();
        const h = el('h' + heading[1].length);
        appendInline(h, heading[2]);
        root.appendChild(h);
        i++;
        continue;
      }
      if (/^ {0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
        flushPara();
        root.appendChild(el('hr'));
        i++;
        continue;
      }
      if (/^ {0,3}>\s?/.test(line)) {
        flushPara();
        const qLines = [];
        while (i < lines.length && /^ {0,3}>\s?/.test(lines[i])) {
          qLines.push(lines[i].replace(/^ {0,3}>\s?/, ''));
          i++;
        }
        const bq = el('blockquote');
        const inner = renderMarkdown(qLines.join('\n'));
        while (inner.firstChild) bq.appendChild(inner.firstChild);
        root.appendChild(bq);
        continue;
      }
      const listM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/.exec(line);
      if (listM) {
        flushPara();
        const ordered = /\d/.test(listM[2]);
        const listEl = el(ordered ? 'ol' : 'ul');
        if (ordered) {
          const startNum = parseInt(listM[2], 10);
          if (Number.isFinite(startNum) && startNum !== 1) listEl.setAttribute('start', String(startNum));
        }
        const itemRe = ordered ? /^(\s*)(\d{1,9}[.)])\s+(.*)$/ : /^(\s*)([-*+])\s+(.*)$/;
        while (i < lines.length) {
          const m = itemRe.exec(lines[i]);
          if (!m) break;
          const itemLines = [m[3]];
          i++;
          while (i < lines.length && !itemRe.test(lines[i]) && !isBlockStart(lines[i])) {
            itemLines.push(lines[i].replace(/^ {1,8}/, ''));
            i++;
          }
          // linhas em branco entre itens da mesma lista
          while (i < lines.length && /^\s*$/.test(lines[i]) && i + 1 < lines.length && itemRe.test(lines[i + 1])) i++;
          const li = el('li');
          const itemText = itemLines.join('\n').replace(/\s+$/, '');
          if (itemText) appendInline(li, itemText);
          listEl.appendChild(li);
          if (i < lines.length && /^\s*$/.test(lines[i])) {
            // olha à frente: se não é outro item, encerra a lista
            let j = i;
            while (j < lines.length && /^\s*$/.test(lines[j])) j++;
            if (j < lines.length && itemRe.test(lines[j])) {
              i = j;
              continue;
            }
            break;
          }
        }
        root.appendChild(listEl);
        continue;
      }
      para.push(line);
      i++;
    }
    flushPara();
    return root;
  }
  function appendCaretTo(container) {
    const caret = el('span', 'caret');
    caret.setAttribute('aria-hidden', 'true');
    let target = container;
    while (target && target.lastElementChild && !['P', 'LI', 'H1', 'H2', 'H3', 'H4', 'BLOCKQUOTE'].includes(target.lastElementChild.tagName)) {
      if (target.lastElementChild.classList && target.lastElementChild.classList.contains('code-card')) {
        target = null;
        break;
      }
      target = target.lastElementChild;
    }
    if (target && target.classList && target.classList.contains('code-card')) target = container;
    const host = target && target.lastElementChild && ['P', 'LI', 'H1', 'H2', 'H3', 'H4', 'BLOCKQUOTE'].includes(target.lastElementChild.tagName) ? target.lastElementChild : target || container;
    // evita colocar caret dentro de link/código inline
    let leaf = host;
    while (leaf && leaf.lastChild && leaf.lastChild.nodeType === 1 && leaf.lastChild.childNodes.length && !['CODE', 'PRE'].includes(leaf.lastChild.tagName) && !leaf.lastChild.classList?.contains('code-card')) {
      leaf = leaf.lastChild;
    }
    if (leaf && leaf.lastChild && leaf.lastChild.nodeType === 1 && ['CODE', 'PRE', 'A'].includes(leaf.lastChild.tagName)) {
      host.appendChild(caret);
    } else {
      leaf.appendChild(caret);
    }
  }

  /* ---------- Cartões auxiliares ---------- */
  function buildErrCard(err, title = 'Erro') {
    const e = err && typeof err === 'object' ? err : { message: String(err || '') };
    const msg = typeof e.message === 'string' && e.message ? e.message : 'Ocorreu um erro.';
    const card = el('div', 'err-card');
    card.setAttribute('role', 'alert');
    const ico = el('span', 'err-ico');
    ico.appendChild(icon('alert', 'ic-md'));
    const main = el('div', 'err-main');
    main.appendChild(el('div', 'err-title', title));
    main.appendChild(el('div', 'err-msg', msg));
    if (e.type) main.appendChild(el('div', 'err-type', e.type));
    card.append(ico, main);
    return card;
  }
  function buildNotice(m) {
    const row = el('div', 'mrow notice');
    const pill = el('div', 'notice-pill');
    pill.append(icon('info', 'ic'), el('span', '', m.text || 'Aviso'));
    row.appendChild(pill);
    return row;
  }
  function buildIdle(m) {
    if (m.error && (m.outcome === 'failed' || m.outcome === 'error')) {
      const row = el('div', 'mrow notice');
      row.appendChild(buildErrCard(m.error, 'Execução falhou'));
      return row;
    }
    const row = el('div', 'mrow idle-row');
    const pill = el('div', 'idle-pill');
    let label = 'Ocioso';
    let ic = 'clock';
    let cls = '';
    if (m.outcome === 'succeeded') {
      label = 'Concluído';
      ic = 'check';
      cls = ' ok';
    } else if (m.outcome === 'interrupted') {
      label = 'Interrompido';
      ic = 'stop';
      cls = ' warn';
    } else if (m.outcome === 'failed') {
      label = 'Falhou';
      ic = 'alert';
      cls = ' warn';
    }
    pill.className = 'idle-pill' + cls;
    pill.append(icon(ic, 'ic'), el('span', '', label));
    row.appendChild(pill);
    return row;
  }
  function buildUserMessage(m) {
    const row = el('div', 'mrow user');
    row.appendChild(el('div', 'bubble-user', m.text || ''));
    return row;
  }
  function buildLocalUserNode(l) {
    const row = el('div', 'mrow user local');
    const wrap = el('div', 'bubble-wrap');
    wrap.appendChild(el('div', 'bubble-user', l.text));
    const tag = el('div', 'bubble-tag');
    tag.append(spinner('sm'), el('span', '', 'Enviando…'));
    wrap.appendChild(tag);
    row.appendChild(wrap);
    return row;
  }

  /* ---------- Raciocínio ---------- */
  function buildReasonBlock(p, m, key) {
    const live = m.streaming === true && p.done !== true;
    const override = state.chat ? state.chat.reasonOpen.get(key) : undefined;
    let open = override === undefined ? live : override === true;
    const block = el('div', 'reason' + (open ? ' open' : ''));
    const head = el('button', 'reason-head');
    head.type = 'button';
    head.setAttribute('aria-expanded', open ? 'true' : 'false');
    const label = el('span', 'reason-label', 'Raciocínio');
    const stateEl = el('span', 'reason-state' + (live ? ' live' : ''), live ? 'pensando' : '');
    head.append(icon('bulb', 'ic'), label, stateEl, icon('down', 'ic reason-chev'));
    const body = el('div', 'reason-body');
    body.hidden = !open;
    const txt = el('div', 'reason-text');
    txt.textContent = p.text || (live ? '' : '(sem texto)');
    if (live) {
      txt.appendChild(el('span', 'caret'));
    }
    body.appendChild(txt);
    head.addEventListener('click', () => {
      open = !open;
      if (state.chat) state.chat.reasonOpen.set(key, open);
      block.classList.toggle('open', open);
      head.setAttribute('aria-expanded', open ? 'true' : 'false');
      body.hidden = !open;
      if (open) replayOpening(body);
    });
    block.append(head, body);
    return block;
  }

  /* ---------- Ferramentas ---------- */
  function toolIconName(name) {
    const n = String(name || '').toLowerCase();
    if (/bash|shell|terminal|exec|command|sh\b/.test(n)) return 'terminal';
    if (/read|view|open_file|cat\b/.test(n)) return 'file';
    if (/write|edit|patch|replace|create|apply/.test(n)) return 'pencil';
    if (/grep|glob|search|find|list|ls\b/.test(n)) return 'search';
    if (/web|fetch|http|browser|url/.test(n)) return 'globe';
    if (/task|todo|plan|agent|delegate/.test(n)) return 'list';
    if (/skill/.test(n)) return 'sparkles';
    if (/question|ask/.test(n)) return 'message';
    if (/folder|dir/.test(n)) return 'folder';
    return 'wrench';
  }
  function toolInputSummary(name, input) {
    const inp = input && typeof input === 'object' ? input : null;
    if (!inp) return typeof input === 'string' ? clipText(input.replace(/\s+/g, ' '), 140) : '';
    const keys = ['command', 'cmd', 'commandLine', 'filePath', 'file_path', 'path', 'pattern', 'query', 'url', 'description', 'prompt', 'title', 'name'];
    for (const k of keys) {
      const v = inp[k];
      if (typeof v === 'string' && v.trim()) return clipText(v.replace(/\s+/g, ' ').trim(), 140);
      if (Array.isArray(v) && v.length && v.every((x) => typeof x === 'string')) return clipText(v.join(' ').replace(/\s+/g, ' ').trim(), 140);
    }
    for (const v of Object.values(inp)) {
      if (typeof v === 'string' && v.trim()) return clipText(v.replace(/\s+/g, ' ').trim(), 140);
    }
    return '';
  }
  function toolStatus(p) {
    if (p.error) return 'error';
    const s = String(p.status || '').toLowerCase();
    if (s === 'completed' || s === 'complete' || s === 'done') return 'completed';
    if (s === 'error' || s === 'failed') return 'error';
    if (s === 'streaming' || s === 'running' || s === 'pending') return 'running';
    return 'running';
  }
  function buildToolCard(p, m, idx, mkey) {
    const key = `${mkey}:tool:${p.id || idx}`;
    const st = toolStatus(p);
    const open = state.chat ? state.chat.toolOpen.get(key) === true : false;
    const name = p.name || 'ferramenta';
    const card = el('div', 'tool st-' + st + (open ? ' open' : ''));
    const head = el('button', 'tool-head');
    head.type = 'button';
    head.setAttribute('aria-expanded', open ? 'true' : 'false');
    const icoWrap = el('span', 'tool-ico');
    icoWrap.appendChild(icon(toolIconName(name), 'ic'));
    const main = el('span', 'tool-main');
    const nameRow = el('span', 'tool-name-row');
    nameRow.appendChild(el('span', 'tool-name', name));
    let dur = '';
    if (p.completedAt && p.startedAt && p.completedAt >= p.startedAt) dur = fmtDuration(p.completedAt - p.startedAt);
    if (dur) nameRow.appendChild(el('span', 'tool-dur', dur));
    main.appendChild(nameRow);
    const preview = toolInputSummary(name, p.input);
    if (preview) main.appendChild(el('span', 'tool-arg', preview));
    const side = el('span', 'tool-side');
    if (st === 'running') side.appendChild(spinner('sm'));
    else if (st === 'completed') side.appendChild(icon('check-circle', 'ic t-ok'));
    else side.appendChild(icon('x-circle', 'ic t-err'));
    side.appendChild(icon('down', 'ic tool-chev'));
    head.append(icoWrap, main, side);

    const body = el('div', 'tool-body');
    body.hidden = !open;

    const inputStr = (() => {
      const v = p.input === undefined ? {} : p.input;
      try {
        const s = JSON.stringify(v, null, 2);
        return s.length > 12000 ? s.slice(0, 12000) + '\n… (entrada truncada)' : s;
      } catch {
        return String(v);
      }
    })();
    const secIn = el('div', 'tool-sec');
    const inHead = el('div', 'tool-sec-head');
    inHead.append(el('span', 'tool-sec-title', 'Entrada'), (() => {
      const b = el('button', 'copy-mini');
      bindCopy(b, inputStr, 'Copiar', 'Copiado', true);
      return b;
    })());
    secIn.append(inHead, el('pre', 'tool-pre wrap', inputStr));
    body.appendChild(secIn);

    const output = typeof p.output === 'string' ? p.output : p.output == null ? '' : String(p.output);
    if (output) {
      const secOut = el('div', 'tool-sec');
      const outHead = el('div', 'tool-sec-head');
      outHead.append(el('span', 'tool-sec-title', 'Saída'), (() => {
        const b = el('button', 'copy-mini');
        bindCopy(b, output, 'Copiar', 'Copiado', true);
        return b;
      })());
      secOut.append(outHead, el('pre', 'tool-pre out', clipText(output, 20000)));
      body.appendChild(secOut);
    } else if (p.error) {
      /* mostrado abaixo */
    } else if (st === 'running') {
      body.appendChild(el('div', 'tool-empty', 'Aguardando saída…'));
    } else if (st === 'completed') {
      body.appendChild(el('div', 'tool-empty', 'Sem saída em texto.'));
    }
    if (p.error) {
      const secErr = el('div', 'tool-sec');
      secErr.append(el('div', 'tool-sec-title', 'Erro'), el('div', 'tool-err', String(p.error)));
      body.appendChild(secErr);
    }

    head.addEventListener('click', () => {
      const now = !card.classList.contains('open');
      if (state.chat) state.chat.toolOpen.set(key, now);
      card.classList.toggle('open', now);
      head.setAttribute('aria-expanded', now ? 'true' : 'false');
      body.hidden = !now;
      if (now) replayOpening(body);
    });
    card.append(head, body);
    return card;
  }

  /* ---------- Assistente ---------- */
  function buildAssistantMessage(m) {
    const row = el('div', 'mrow assistant');
    const body = el('div', 'a-body');
    const parts = Array.isArray(m.parts) ? m.parts : [];
    const mkey = m.id;
    let lastTextIdx = -1;
    for (let i = parts.length - 1; i >= 0; i--) {
      if (parts[i] && parts[i].type === 'text') {
        lastTextIdx = i;
        break;
      }
    }
    let shownError = false;
    parts.forEach((p, idx) => {
      if (!p || typeof p !== 'object') return;
      if (p.type === 'reasoning') {
        body.appendChild(buildReasonBlock(p, m, `${mkey}:r:${idx}`));
      } else if (p.type === 'text') {
        const txt = typeof p.text === 'string' ? p.text : '';
        if (!txt) {
          if (m.streaming && m.parts.length === 1) {
            const md = el('div', 'md');
            appendCaretTo(md);
            body.appendChild(md);
          }
          return;
        }
        const md = renderMarkdown(txt);
        if (m.streaming && idx === lastTextIdx) appendCaretTo(md);
        body.appendChild(md);
      } else if (p.type === 'tool') {
        body.appendChild(buildToolCard(p, m, idx, mkey));
      }
    });
    if (m.error) {
      body.appendChild(buildErrCard(m.error, 'Erro na resposta'));
      shownError = true;
    } else if (m.outcome === 'failed' && !m.streaming) {
      body.appendChild(buildErrCard({ message: m.finish === 'error' ? 'A execução terminou com erro.' : 'A execução falhou.' }, 'A execução falhou'));
      shownError = true;
    }
    // rodapé discreto (modelo · agente · copiar)
    const fullText = parts.filter((p) => p && p.type === 'text' && typeof p.text === 'string').map((p) => p.text).join('\n\n').trim();
    const modelName = m.model && (m.model.name || m.model.id) ? m.model.name || m.model.id : '';
    if (modelName || m.agent || (fullText && !m.streaming)) {
      const foot = el('div', 'a-foot');
      if (modelName) foot.appendChild(el('span', 'af-model', modelName));
      if (modelName && m.agent) foot.appendChild(el('span', 'af-sep', '·'));
      if (m.agent) foot.appendChild(el('span', 'af-agent', m.agent));
      if (fullText && !m.streaming) {
        const cp = el('button', 'tap-btn af-copy');
        cp.type = 'button';
        cp.setAttribute('aria-label', 'Copiar resposta');
        let timer = null;
        cp.appendChild(icon('copy', 'ic'));
        cp.addEventListener('click', async () => {
          const ok = await copyText(fullText);
          if (!ok) {
            toast('Não foi possível copiar.', 'error', 'alert');
            return;
          }
          vibrate(8);
          clearTimeout(timer);
          clear(cp);
          cp.appendChild(icon('check', 'ic'));
          cp.style.color = 'var(--green)';
          timer = setTimeout(() => {
            clear(cp);
            cp.appendChild(icon('copy', 'ic'));
            cp.style.color = '';
          }, 1500);
        });
        foot.appendChild(cp);
      }
      body.appendChild(foot);
    }
    void shownError;
    row.appendChild(body);
    return row;
  }
  function buildMessageNode(m) {
    if (m.type === 'user') return buildUserMessage(m);
    if (m.type === 'notice') return buildNotice(m);
    if (m.type === 'idle') return buildIdle(m);
    if (m.type === 'assistant') return buildAssistantMessage(m);
    return el('div');
  }

  /* ---------- Estados do chat ---------- */
  function buildThinkingRow() {
    const row = el('div', 'mrow assistant');
    const box = el('div', 'thinking-row');
    const dots = el('span', 'dots');
    dots.append(el('i'), el('i'), el('i'));
    box.append(dots, el('span', 'thinking-text', 'Pensando…'));
    row.appendChild(box);
    row.lastChild.setAttribute('role', 'status');
    return row;
  }
  function buildOlderRow() {
    const row = el('div', 'load-older');
    const c = state.chat;
    if (c && !c.olderCursor && c.olderPages > 0) {
      row.classList.add('is-start');
      row.append(el('span', 'older-start', 'Início da conversa'));
      return row;
    }
    const btn = el('button', 'btn btn-ghost btn-sm');
    btn.type = 'button';
    btn.disabled = c ? c.loadingOlder === true : false;
    if (c && c.loadingOlder) btn.append(spinner('sm'), el('span', '', 'Carregando…'));
    else btn.append(icon('history', 'ic-sm'), el('span', '', 'Carregar mais antigas'));
    btn.addEventListener('click', () => state.chat && state.chat.loadOlder && state.chat.loadOlder());
    row.appendChild(btn);
    return row;
  }
  function buildChatSkeleton() {
    const wrap = el('div', 'chat-skeleton');
    const a = el('div', 'skel sk-bubble right');
    const b = el('div', 'skel sk-bubble left');
    const c = el('div', 'skel sk-bubble right');
    const d = el('div', 'skel sk-bubble left tall');
    const e = el('div', 'skel sk-bubble left short');
    const f = el('div', 'skel sk-bubble right');
    wrap.append(a, b, c, d, e, f);
    return wrap;
  }
  function buildChatError() {
    const em = el('div', 'empty error-state');
    const ico = el('span', 'empty-ico');
    ico.appendChild(icon('alert', 'ic-xl'));
    em.append(ico, el('h2', '', 'Não foi possível abrir a conversa'), el('p', '', (state.chat && state.chat.error) || 'Verifique a conexão com a ponte e tente novamente.'));
    const btn = el('button', 'btn btn-primary');
    btn.type = 'button';
    btn.append(icon('refresh', 'ic-md'), el('span', '', 'Tentar de novo'));
    btn.addEventListener('click', () => {
      if (state.chat) {
        state.chat.error = null;
        state.chat.loading = true;
        if (state.chat.reloadChat) state.chat.reloadChat();
      }
    });
    em.appendChild(btn);
    return em;
  }
  function buildChatNotFound() {
    const em = el('div', 'empty');
    const art = el('div', 'empty-art');
    const ico = el('span', 'empty-ico');
    ico.appendChild(icon('search', 'ic-xl'));
    art.appendChild(ico);
    em.append(art, el('h2', '', 'Sessão não encontrada'), el('p', '', 'Ela pode ter sido apagada ou está fora do projeto Oobliterado.'));
    const btn = el('button', 'btn btn-primary');
    btn.type = 'button';
    btn.append(icon('back', 'ic-md'), el('span', '', 'Voltar às sessões'));
    btn.addEventListener('click', () => navigate('#/'));
    em.appendChild(btn);
    return em;
  }
  function buildChatEmpty() {
    const wrap = el('div', 'chat-empty');
    const art = el('div', 'empty-art');
    const img = el('img');
    img.src = 'icons/icon-192.png';
    img.alt = '';
    art.appendChild(img);
    wrap.append(art, el('h2', '', 'Comece a conversa'), el('p', '', 'Envie uma mensagem para o OpenCode deste projeto. A resposta aparece aqui em tempo real.'));
    const suggests = el('div', 'suggests');
    const defs = [
      ['sparkles', 'Resuma o que está acontecendo nesta sessão'],
      ['list', 'Quais são os próximos passos do projeto?'],
      ['search', 'Revise as mudanças recentes do Oobliterated'],
    ];
    for (const [ic, text] of defs) {
      const b = el('button', 'suggest-btn');
      b.type = 'button';
      b.append(icon(ic, 'ic'), el('span', '', text));
      b.addEventListener('click', () => {
        if (!state.chat) return;
        state.chat.draft = text;
        const taEl = state.chat.els && state.chat.els.ta;
        if (taEl) {
          taEl.value = text;
          taEl.dispatchEvent(new Event('input', { bubbles: true }));
          try {
            taEl.focus();
          } catch {}
        }
      });
      suggests.appendChild(b);
    }
    wrap.appendChild(suggests);
    return wrap;
  }

  /* ============================================================
   * Permissões (cartões + respostas)
   * ============================================================ */
  function ensureUiMaps() {
    if (!state.ui.resolvedIds) state.ui.resolvedIds = new Set();
    if (!state.ui.permMsgOpen) state.ui.permMsgOpen = new Set();
    if (!state.ui.formValues) state.ui.formValues = new Map();
    if (!state.ui.formUi) state.ui.formUi = new Map();
    if (!state.ui.permDraft) state.ui.permDraft = new Map();
  }
  function isResolvedKey(key) {
    return state.ui.resolvedIds && state.ui.resolvedIds.has(key);
  }
  function markResolvedKey(key) {
    ensureUiMaps();
    state.ui.resolvedIds.add(key);
    if (state.ui.resolvedIds.size > 300) {
      const first = state.ui.resolvedIds.values().next().value;
      state.ui.resolvedIds.delete(first);
    }
  }
  function pruneResolvedAgainst(rawPending) {
    ensureUiMaps();
    const rawKeys = pendingIdsSet(rawPending);
    for (const k of [...state.ui.resolvedIds]) {
      if (!rawKeys.has(k) && !state.ui.resolvedIds.has(k + ':keep')) state.ui.resolvedIds.delete(k);
    }
    // Mantém apenas chaves que o servidor ainda reporta (evita reexibir cartão já resolvido)
    for (const k of [...state.ui.resolvedIds]) {
      if (rawKeys.has(k)) continue;
      state.ui.resolvedIds.delete(k);
    }
  }
  function filterResolvedPending(pending) {
    ensureUiMaps();
    return {
      permissions: asArray(pending.permissions).filter((p) => p && p.id && !state.ui.resolvedIds.has('perm:' + p.id)),
      forms: asArray(pending.forms).filter((f) => f && f.id && !state.ui.resolvedIds.has('form:' + f.id)),
    };
  }
  function permissionIcon(action) {
    const a = String(action || '').toLowerCase();
    if (/bash|shell|exec|command|terminal/.test(a)) return 'terminal';
    if (/read|view/.test(a)) return 'file';
    if (/write|edit|patch/.test(a)) return 'pencil';
    if (/web|fetch|http/.test(a)) return 'globe';
    if (/delete|remove/.test(a)) return 'trash';
    return 'shield';
  }
  async function replyPermission(perm, decision, message) {
    ensureUiMaps();
    if (!perm || !perm.id || state.ui.permBusy.get(perm.id)) return;
    state.ui.permBusy.set(perm.id, decision);
    state.ui.permError.delete(perm.id);
    refreshPendingHosts();
    try {
      const body = { decision };
      const msg = typeof message === 'string' ? message.trim() : message;
      if (msg) body.message = msg;
      await apiPost(`/api/sessions/${encodeId(perm.sessionID)}/permissions/${encodeId(perm.id)}/reply`, body);
      state.pending.permissions = asArray(state.pending.permissions).filter((p) => !(p && p.id === perm.id));
      markResolvedKey('perm:' + perm.id);
      state.ui.permError.delete(perm.id);
      state.ui.permMsgOpen.delete(perm.id);
      state.ui.permDraft.delete(perm.id);
      vibrate(14);
      toast(decision === 'reject' ? 'Permissão recusada.' : decision === 'always' ? 'Permissão sempre permitida.' : 'Permissão concedida.', decision === 'reject' ? 'warn' : 'success', decision === 'reject' ? 'x-circle' : 'check-circle');
      scheduleBootstrapSync();
      scheduleSessionsSync();
      afterPendingResolved(perm.sessionID);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      state.ui.permError.set(perm.id, friendlyError(err));
      vibrate([12, 40, 12]);
      if (err instanceof ApiError && (err.status === 404 || err.status === 409)) {
        // já resolvida em outro lugar
        state.pending.permissions = asArray(state.pending.permissions).filter((p) => !(p && p.id === perm.id));
        markResolvedKey('perm:' + perm.id);
        scheduleBootstrapSync();
      }
    } finally {
      state.ui.permBusy.delete(perm.id);
      refreshPendingHosts();
    }
  }
  function afterPendingResolved(sessionId) {
    if (state.chat && state.chat.sessionId === sessionId) {
      // atualiza dock e header sem refetch imediato
      if (typeof state.chat.onPendingResolved === 'function') state.chat.onPendingResolved();
      scheduleChatDetail();
    }
    updateNav();
    saveCacheSoon();
  }
  function refreshPendingHosts() {
    if (homeView) {
      try {
        homeView.update();
      } catch {}
    }
    if (activityView && typeof activityView.update === 'function') {
      try {
        activityView.update();
      } catch {}
    }
    if (state.chat && typeof state.chat.renderPending === 'function') {
      try {
        state.chat.renderPending();
      } catch {}
    }
    updateNav();
  }
  function buildPermissionCard(perm, opts = {}) {
    ensureUiMaps();
    const id = perm.id;
    const busy = state.ui.permBusy.get(id) || null;
    const error = state.ui.permError.get(id) || '';
    const resources = asArray(perm.resources).map((r) => String(r ?? '')).filter((r) => r !== '');
    const card = el('article', 'perm-card');
    card.dataset.permId = id;

    const head = el('div', 'pc-head');
    const ico = el('span', 'pc-ico');
    ico.appendChild(icon(permissionIcon(perm.action), 'ic'));
    const hm = el('div', 'pc-main');
    const eyebrow = el('div', 'pc-eyebrow');
    eyebrow.append(el('span', 'live-dot'), el('span', '', 'Permissão'));
    const title = el('div', 'pc-title', perm.action || 'Ação solicitada');
    hm.append(eyebrow, title);
    if (!opts.hideSession) {
      const sess = perm.sessionTitle || perm.sessionID || '';
      if (sess) hm.appendChild(el('div', 'pc-session', 'Sessão: ' + clipText(sess, 60)));
    }
    head.append(ico, hm);
    card.appendChild(head);

    if (typeof perm.message === 'string' && perm.message.trim()) {
      card.appendChild(el('div', 'pc-msg', perm.message.trim()));
    }
    if (resources.length) {
      const res = el('div', 'pc-resources');
      for (const r of resources) {
        const row = el('div', 'pc-res');
        row.append(icon(permissionIcon(perm.action), 'ic-xs'), el('span', '', clipText(r, 800)));
        res.appendChild(row);
      }
      card.appendChild(res);
    }

    if (busy) {
      const busyRow = el('div', 'pc-actions');
      const b = el('button', 'btn btn-ghost btn-block');
      b.type = 'button';
      b.disabled = true;
      b.append(spinner('sm'), el('span', '', busy === 'reject' ? 'Recusando…' : busy === 'always' ? 'Aplicando…' : 'Permitindo…'));
      busyRow.appendChild(b);
      card.appendChild(busyRow);
    } else {
      const actions = el('div', 'pc-actions');
      const row1 = el('div', 'pc-actions-row');
      const onceBtn = el('button', 'btn btn-allow-solid');
      onceBtn.type = 'button';
      onceBtn.append(icon('check', 'ic-sm'), el('span', '', 'Permitir uma vez'));
      onceBtn.addEventListener('click', () => replyPermission(perm, 'once'));
      const alwaysBtn = el('button', 'btn btn-allow');
      alwaysBtn.type = 'button';
      alwaysBtn.append(icon('shield', 'ic-sm'), el('span', '', 'Sempre'));
      alwaysBtn.addEventListener('click', () => replyPermission(perm, 'always'));
      row1.append(onceBtn, alwaysBtn);
      const rejectBtn = el('button', 'btn btn-danger btn-block');
      rejectBtn.type = 'button';
      rejectBtn.append(icon('x', 'ic-sm'), el('span', '', 'Recusar'));
      rejectBtn.addEventListener('click', () => replyPermission(perm, 'reject'));
      actions.append(row1, rejectBtn);
      card.appendChild(actions);

      const msgOpen = state.ui.permMsgOpen.has(id);
      if (msgOpen) {
        const box = el('div', 'perm-msgbox');
        const inp = el('input', 'inp');
        inp.type = 'text';
        inp.placeholder = 'Motivo (opcional) para o agente…';
        inp.setAttribute('aria-label', 'Motivo da recusa');
        inp.maxLength = 500;
        inp.value = state.ui.permDraft.get(id) || '';
        inp.addEventListener('input', () => state.ui.permDraft.set(id, inp.value));
        const sendReject = el('button', 'btn btn-danger');
        sendReject.type = 'button';
        sendReject.append(el('span', '', 'Recusar com motivo'));
        sendReject.addEventListener('click', () => replyPermission(perm, 'reject', inp.value));
        box.append(inp, sendReject);
        card.appendChild(box);
      }
      const foot = el('div', 'pc-foot');
      const hint = el('span', 'pc-hint');
      hint.append(icon('clock', 'ic-xs'), el('span', '', 'Aguardando sua decisão'));
      const toggle = el('button', 'link-btn');
      toggle.type = 'button';
      toggle.append(el('span', '', msgOpen ? 'Sem motivo' : 'Recusar com motivo'));
      toggle.addEventListener('click', () => {
        if (state.ui.permMsgOpen.has(id)) state.ui.permMsgOpen.delete(id);
        else state.ui.permMsgOpen.add(id);
        refreshPendingHosts();
      });
      foot.append(hint, toggle);
      card.appendChild(foot);
    }
    if (error) {
      const errEl = el('div', 'inline-err');
      errEl.setAttribute('role', 'alert');
      errEl.append(icon('alert', 'ic-xs'), el('span', '', error));
      card.appendChild(errEl);
    }
    return card;
  }

  /* ============================================================
   * Formulários (Form.*): campos dinâmicos, validação e Form.Answer
   * ============================================================ */
  function fieldTitle(field) {
    if (field && typeof field.title === 'string' && field.title.trim()) return field.title.trim();
    const key = String(field && field.key ? field.key : '');
    const spaced = key.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim();
    return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : 'Campo';
  }
  function getFormStore(form) {
    ensureUiMaps();
    let store = state.ui.formValues.get(form.id);
    if (!store) {
      const values = {};
      const customActive = {};
      const customInput = {};
      for (const f of asArray(form.fields)) {
        if (!f || typeof f !== 'object' || typeof f.key !== 'string') continue;
        if (f.type === 'boolean') values[f.key] = f.default === true;
        else if (f.type === 'multiselect') values[f.key] = Array.isArray(f.default) ? f.default.filter((x) => typeof x === 'string') : [];
        else if (f.type === 'number' || f.type === 'integer') values[f.key] = typeof f.default === 'number' && Number.isFinite(f.default) ? String(f.default) : typeof f.default === 'string' && /^-?\d+(\.\d+)?$/.test(f.default) ? f.default : '';
        else if (f.type === 'string') {
          values[f.key] = typeof f.default === 'string' ? f.default : '';
          customActive[f.key] = false;
        } else values[f.key] = '';
      }
      store = { values, customActive, customInput };
      state.ui.formValues.set(form.id, store);
    }
    return store;
  }
  function getFormUi(formId) {
    ensureUiMaps();
    let ui = state.ui.formUi.get(formId);
    if (!ui) {
      ui = { errors: {}, submitError: '', busy: false };
      state.ui.formUi.set(formId, ui);
    }
    return ui;
  }
  function pruneFormStores(validIds) {
    ensureUiMaps();
    for (const id of [...state.ui.formValues.keys()]) if (!validIds.has(id)) state.ui.formValues.delete(id);
    for (const id of [...state.ui.formUi.keys()]) if (!validIds.has(id)) state.ui.formUi.delete(id);
  }
  function boundNum(v) {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (v === 'Infinity') return Infinity;
    if (v === '-Infinity') return -Infinity;
    return null;
  }
  function condMatches(a, b) {
    if (Array.isArray(a)) return Array.isArray(b) ? JSON.stringify(a) === JSON.stringify(b) : false;
    if (typeof a === 'boolean' || typeof b === 'boolean') return Boolean(a) === Boolean(b);
    if (typeof b === 'number') {
      if (typeof a === 'number') return a === b;
      if (typeof a === 'string' && a.trim() !== '' && Number.isFinite(Number(a.replace(',', '.')))) return Number(a.replace(',', '.')) === b;
      return false;
    }
    return String(a ?? '') === String(b ?? '');
  }
  function isFieldVisible(field, store) {
    if (field.hidden === true) return false;
    const when = asArray(field.when);
    for (const cond of when) {
      if (!cond || typeof cond !== 'object' || typeof cond.key !== 'string') continue;
      const val = store.values[cond.key];
      const eq = condMatches(val, cond.value);
      if (cond.op === 'eq' && !eq) return false;
      if (cond.op === 'neq' && eq) return false;
    }
    return true;
  }
  function saveFormStore(formId, store) {
    // já vive em state.ui.formValues; nada extra
    void formId;
    void store;
  }
  function validateField(field, store) {
    const key = field.key;
    const label = fieldTitle(field);
    const v = store.values[key];
    const req = field.required === true;
    if (field.type === 'external') return '';
    if (field.type === 'boolean') return '';
    if (field.type === 'multiselect') {
      const arr = Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
      if (req && arr.length === 0) return 'Selecione ao menos uma opção.';
      if (typeof field.minItems === 'number' && arr.length > 0 && arr.length < field.minItems) return `Selecione ao menos ${plural(field.minItems, 'item', 'itens')}.`;
      if (typeof field.maxItems === 'number' && arr.length > field.maxItems) return `Selecione no máximo ${plural(field.maxItems, 'item', 'itens')}.`;
      return '';
    }
    const raw = typeof v === 'string' ? v : v == null ? '' : String(v);
    if (field.type === 'string') return validateStringField(field, raw, req, label);
    if (field.type === 'number' || field.type === 'integer') {
      const s = raw.trim();
      if (!s) return req ? 'Campo obrigatório.' : '';
      const num = Number(s.replace(',', '.'));
      if (!Number.isFinite(num)) return 'Informe um número válido.';
      if (field.type === 'integer' && !Number.isInteger(num)) return 'Informe um número inteiro.';
      const min = boundNum(field.minimum);
      const max = boundNum(field.maximum);
      if (min !== null && num < min) return `Valor mínimo: ${min}.`;
      if (max !== null && num > max) return `Valor máximo: ${max}.`;
      return '';
    }
    return '';
  }
  function validateStringField(field, raw, req, label) {
    const val = raw.trim();
    const hasOptions = Array.isArray(field.options) && field.options.length > 0;
    if (hasOptions && !store_customActive(field, raw)) {
      // select: '' = nada escolhido
    }
    if (!val) return req ? 'Campo obrigatório.' : '';
    void label;
    if (typeof field.minLength === 'number' && val.length < field.minLength) return `Use ao menos ${plural(field.minLength, 'caractere', 'caracteres')}.`;
    if (typeof field.maxLength === 'number' && val.length > field.maxLength) return `Use no máximo ${plural(field.maxLength, 'caractere', 'caracteres')}.`;
    if (typeof field.pattern === 'string' && field.pattern) {
      try {
        const re = new RegExp(field.pattern, 'u');
        if (!re.test(val)) return 'Formato inválido.';
      } catch {
        try {
          const re = new RegExp(field.pattern);
          if (!re.test(val)) return 'Formato inválido.';
        } catch {}
      }
    }
    if (field.format === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) return 'E-mail inválido.';
    if (field.format === 'uri') {
      try {
        const u = new URL(val);
        if (!u.protocol || u.protocol === ':') return 'URL inválida.';
      } catch {
        return 'URL inválida.';
      }
    }
    if (field.format === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(val) || Number.isNaN(Date.parse(val + 'T00:00:00'))) return 'Data inválida (use AAAA-MM-DD).';
    }
    if (field.format === 'date-time') {
      if (Number.isNaN(Date.parse(val))) return 'Data/hora inválida.';
    }
    return '';
  }
  function store_customActive(field, raw) {
    // usado apenas como guarda: se o campo tem opções e o texto não corresponde a
    // uma opção, então é o modo "Outro…" (custom), que também precisa ser validado.
    const hasOptions = Array.isArray(field.options) && field.options.length > 0;
    if (!hasOptions) return true;
    const opts = field.options;
    return !opts.some((o) => o && o.value === raw);
  }
  function validateVisibleFields(form, store) {
    const errors = {};
    for (const f of asArray(form.fields)) {
      if (!f || typeof f !== 'object' || typeof f.key !== 'string' || f.type === 'external') continue;
      if (!isFieldVisible(f, store)) continue;
      const msg = validateField(f, store);
      if (msg) errors[f.key] = msg;
    }
    return errors;
  }
  function buildFormAnswer(form, store) {
    const answer = {};
    for (const f of asArray(form.fields)) {
      if (!f || typeof f !== 'object' || typeof f.key !== 'string' || f.type === 'external') continue;
      if (!isFieldVisible(f, store)) continue;
      const v = store.values[f.key];
      if (f.type === 'boolean') {
        answer[f.key] = v === true;
      } else if (f.type === 'multiselect') {
        const arr = Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === 'string' && x !== ''))] : [];
        if (arr.length || f.required === true) answer[f.key] = arr;
      } else if (f.type === 'number' || f.type === 'integer') {
        const s = typeof v === 'string' ? v.trim() : '';
        if (!s) continue;
        answer[f.key] = Number(s.replace(',', '.'));
      } else {
        const raw = typeof v === 'string' ? v : '';
        const s = raw.trim();
        if (!s) continue;
        if (Array.isArray(f.options) && f.options.length && !store.customActive?.[f.key] && !f.options.some((o) => o && o.value === raw)) {
          // opção desconhecida: envia como veio
          answer[f.key] = raw;
        } else answer[f.key] = raw;
      }
    }
    return answer;
  }
  function findOption(field, value) {
    return asArray(field.options).find((o) => o && o.value === value) || null;
  }

  /* ---------- Campos de formulário (DOM) ---------- */
  function buildFormField(field, store, form, hook) {
    const key = field.key;
    const wrap = el('div', 'field');
    const errEl = el('div', 'field-err');
    errEl.hidden = true;
    const ctl = {
      field,
      wrap,
      errEl,
      setError: (msg) => {
        errEl.hidden = !msg;
        clear(errEl);
        if (msg) errEl.append(icon('alert', 'ic-xs'), el('span', '', msg));
        wrap.querySelectorAll('.inp, .ta, select').forEach((n) => n.classList.toggle('invalid', !!msg));
      },
      focus: () => {},
    };
    const onValueChange = () => {
      hook.changed(key);
    };
    const descNode = () => (typeof field.description === 'string' && field.description.trim() ? el('div', 'field-desc', field.description.trim()) : null);
    const labelText = fieldTitle(field);
    const req = field.required === true;

    if (field.type === 'boolean') {
      const row = el('label', 'switch-row');
      const txt = el('span', 'sw-text');
      const lab = el('span', 'field-label', labelText);
      if (req) lab.appendChild(el('span', 'req', ' *'));
      txt.appendChild(lab);
      const d = descNode();
      if (d) txt.appendChild(d);
      const sw = el('span', 'switch');
      const cb = el('input');
      cb.type = 'checkbox';
      cb.checked = store.values[key] === true;
      cb.setAttribute('aria-label', labelText);
      const track = el('span', 'track');
      sw.append(cb, track);
      row.append(txt, sw);
      cb.addEventListener('change', () => {
        store.values[key] = cb.checked;
        onValueChange();
      });
      wrap.appendChild(row);
      ctl.focus = () => cb.focus();
      wrap.appendChild(errEl);
      return ctl;
    }

    if (field.type === 'external') {
      const lab = el('div', 'field-label', labelText);
      wrap.appendChild(lab);
      const d = descNode();
      if (d) wrap.appendChild(d);
      const url = safeUrl(field.url);
      if (url) {
        const a = el('a', 'ext-link');
        attrs(a, { href: url, target: '_blank', rel: 'noopener noreferrer' });
        a.append(icon('external', 'ic-sm'), el('span', '', 'Abrir formulário externo'));
        wrap.appendChild(a);
      } else {
        wrap.appendChild(el('div', 'field-desc mono', String(field.url || '')));
      }
      return ctl;
    }

    const lab = el('label', 'field-label', labelText);
    if (req) lab.appendChild(el('span', 'req', ' *'));
    wrap.appendChild(lab);
    const d = descNode();
    if (d) wrap.appendChild(d);

    if (field.type === 'string') {
      const options = asArray(field.options).filter((o) => o && typeof o === 'object');
      if (options.length) {
        const sel = el('select', 'inp');
        sel.setAttribute('aria-label', labelText);
        const ph = el('option', null, req ? 'Selecione…' : '— Selecione (opcional) —');
        ph.value = '';
        sel.appendChild(ph);
        for (const o of options) {
          const opt = el('option', null, String(o.label ?? o.value ?? ''));
          opt.value = String(o.value ?? '');
          sel.appendChild(opt);
        }
        if (field.custom === true) {
          const opt = el('option', null, 'Outro…');
          opt.value = '__custom__';
          sel.appendChild(opt);
        }
        const chosen = store.values[key];
        const isCustomActive = store.customActive?.[key] === true;
        if (isCustomActive && field.custom === true) sel.value = '__custom__';
        else if (typeof chosen === 'string' && options.some((o) => String(o.value) === chosen)) sel.value = chosen;
        else sel.value = '';
        wrap.appendChild(sel);
        const customInp = el('input', 'inp custom-inp');
        customInp.type = 'text';
        customInp.placeholder = field.placeholder || 'Digite sua resposta…';
        customInp.setAttribute('aria-label', labelText + ' (outro)');
        customInp.maxLength = typeof field.maxLength === 'number' ? field.maxLength : 2000;
        customInp.value = store.values[key] && sel.value === '__custom__' ? store.values[key] : '';
        customInp.hidden = sel.value !== '__custom__';
        customInp.style.marginTop = '7px';
        wrap.appendChild(customInp);
        const optDesc = el('div', 'field-desc');
        optDesc.hidden = true;
        wrap.appendChild(optDesc);
        const syncOptDesc = () => {
          const o = findOption(field, sel.value);
          const txt = o && typeof o.description === 'string' && o.description.trim() ? o.description.trim() : '';
          optDesc.hidden = !txt;
          optDesc.textContent = txt;
        };
        syncOptDesc();
        sel.addEventListener('change', () => {
          const v = sel.value;
          if (v === '__custom__') {
            store.customActive[key] = true;
            store.values[key] = customInp.value;
            customInp.hidden = false;
          } else {
            store.customActive[key] = false;
            store.values[key] = v;
            customInp.hidden = true;
          }
          syncOptDesc();
          onValueChange();
        });
        customInp.addEventListener('input', () => {
          store.customActive[key] = true;
          store.values[key] = customInp.value;
          onValueChange();
        });
        ctl.focus = () => (sel.value === '__custom__' ? customInp : sel).focus();
      } else {
        const inp = el('input', 'inp');
        const isDate = field.format === 'date';
        const isDateTime = field.format === 'date-time';
        inp.type = isDate ? 'date' : isDateTime ? 'datetime-local' : field.format === 'email' ? 'email' : 'text';
        if (!isDate && !isDateTime) {
          inp.type = 'text';
          if (field.format === 'email') inp.inputMode = 'email';
          if (field.format === 'uri') inp.inputMode = 'url';
        }
        inp.autocomplete = 'off';
        inp.setAttribute('autocapitalize', 'sentences');
        inp.setAttribute('aria-label', labelText);
        if (field.placeholder) inp.placeholder = String(field.placeholder);
        if (typeof field.maxLength === 'number') inp.maxLength = field.maxLength;
        inp.value = typeof store.values[key] === 'string' ? store.values[key] : '';
        inp.addEventListener('input', () => {
          store.values[key] = inp.value;
          onValueChange();
        });
        wrap.appendChild(inp);
        ctl.focus = () => inp.focus();
      }
    } else if (field.type === 'number' || field.type === 'integer') {
      const inp = el('input', 'inp');
      inp.type = 'text';
      inp.inputMode = field.type === 'integer' ? 'numeric' : 'decimal';
      inp.autocomplete = 'off';
      inp.setAttribute('aria-label', labelText);
      const min = boundNum(field.minimum);
      const max = boundNum(field.maximum);
      inp.placeholder = Number.isFinite(min) && Number.isFinite(max) ? `Entre ${min} e ${max}` : Number.isFinite(min) ? `Mínimo ${min}` : Number.isFinite(max) ? `Máximo ${max}` : field.type === 'integer' ? 'Ex.: 3' : 'Ex.: 1,5';
      inp.value = typeof store.values[key] === 'string' ? store.values[key] : '';
      inp.addEventListener('input', () => {
        store.values[key] = inp.value;
        onValueChange();
      });
      wrap.appendChild(inp);
      ctl.focus = () => inp.focus();
    } else if (field.type === 'multiselect') {
      const selected = Array.isArray(store.values[key]) ? store.values[key] : [];
      store.values[key] = selected;
      const multi = el('div', 'multi');
      multi.setAttribute('role', 'group');
      multi.setAttribute('aria-label', labelText);
      const options = asArray(field.options).filter((o) => o && typeof o === 'object');
      const optButtons = new Map();
      const makeOptionBtn = (value, label, desc) => {
        const b = el('button', 'multi-opt');
        b.type = 'button';
        const on = selected.includes(value);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        const box = el('span', 'm-box');
        box.appendChild(icon('check'));
        const ml = el('span', 'm-label');
        ml.appendChild(el('span', '', label));
        if (desc) ml.appendChild(el('span', 'm-desc', desc));
        b.append(box, ml);
        b.addEventListener('click', () => {
          const cur = store.values[key];
          const idx = cur.indexOf(value);
          if (idx === -1) cur.push(value);
          else cur.splice(idx, 1);
          b.setAttribute('aria-pressed', cur.includes(value) ? 'true' : 'false');
          onValueChange();
        });
        return b;
      };
      for (const o of options) {
        const b = makeOptionBtn(String(o.value ?? ''), String(o.label ?? o.value ?? ''), typeof o.description === 'string' ? o.description.trim() : '');
        optButtons.set(String(o.value), b);
        multi.appendChild(b);
      }
      const customWrap = el('div', 'multi-custom');
      customWrap.hidden = true;
      const customOpts = el('div', 'multi');
      customOpts.style.width = '100%';
      if (field.custom === true) {
        const renderCustomChips = () => {
          clear(customOpts);
          const cur = store.values[key];
          const known = new Set(options.map((o) => String(o.value)));
          const customs = cur.filter((v) => !known.has(v));
          customWrap.hidden = customs.length === 0;
          for (const cv of customs) {
            const b = el('button', 'multi-opt');
            b.type = 'button';
            b.setAttribute('aria-pressed', 'true');
            const box = el('span', 'm-box');
            box.appendChild(icon('check'));
            b.append(box, el('span', 'm-label', cv));
            b.setAttribute('aria-label', `Remover ${cv}`);
            b.addEventListener('click', () => {
              const arr = store.values[key];
              const idx = arr.indexOf(cv);
              if (idx !== -1) arr.splice(idx, 1);
              renderCustomChips();
              onValueChange();
            });
            customOpts.appendChild(b);
          }
        };
        const cinp = el('input', 'inp');
        cinp.type = 'text';
        cinp.placeholder = 'Adicionar outra opção…';
        cinp.setAttribute('aria-label', 'Adicionar outra opção');
        cinp.value = store.customInput?.[key] || '';
        cinp.addEventListener('input', () => {
          if (!store.customInput) store.customInput = {};
          store.customInput[key] = cinp.value;
        });
        const addBtn = el('button', 'btn btn-ghost');
        addBtn.type = 'button';
        addBtn.textContent = 'Adicionar';
        const addCustom = () => {
          const v = cinp.value.trim();
          if (!v) return;
          const cur = store.values[key];
          const known = new Set(options.map((o) => String(o.value)));
          if (!known.has(v) && !cur.includes(v)) cur.push(v);
          cinp.value = '';
          if (store.customInput) store.customInput[key] = '';
          renderCustomChips();
          onValueChange();
        };
        addBtn.addEventListener('click', addCustom);
        cinp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            addCustom();
          }
        });
        customWrap.append(customOpts, cinp, addBtn);
        renderCustomChips();
      }
      wrap.append(multi);
      if (field.custom === true) wrap.appendChild(customWrap);
      ctl.focus = () => {
        const first = multi.querySelector('.multi-opt');
        if (first) first.focus();
      };
    } else {
      const inp = el('input', 'inp');
      inp.type = 'text';
      inp.value = typeof store.values[key] === 'string' ? store.values[key] : '';
      inp.addEventListener('input', () => {
        store.values[key] = inp.value;
        onValueChange();
      });
      wrap.appendChild(inp);
      ctl.focus = () => inp.focus();
    }

    if (store.values[key] === undefined && field.type !== 'boolean' && field.type !== 'multiselect') store.values[key] = '';
    const savedErr = getFormUi(form.id).errors[key];
    if (savedErr) ctl.setError(savedErr);
    wrap.appendChild(errEl);
    return ctl;
  }

  function buildFormCard(form, opts = {}) {
    ensureUiMaps();
    const store = getFormStore(form);
    const ui = getFormUi(form.id);
    const card = el('article', 'form-card');
    card.dataset.formId = form.id;

    const head = el('div', 'pc-head');
    const ico = el('span', 'pc-ico');
    ico.appendChild(icon('clipboard', 'ic'));
    const hm = el('div', 'pc-main');
    const eyebrow = el('div', 'pc-eyebrow');
    eyebrow.append(el('span', 'live-dot'), el('span', '', 'Formulário'));
    hm.append(eyebrow, el('div', 'pc-title', form.title || 'O agente precisa de uma resposta'));
    if (!opts.hideSession) {
      const sess = form.sessionTitle || form.sessionID || '';
      if (sess) hm.appendChild(el('div', 'pc-session', 'Sessão: ' + clipText(sess, 60)));
    }
    head.append(ico, hm);
    card.appendChild(head);

    const fieldsWrap = el('div', 'form-fields');
    const ctls = new Map();
    const submitErrorEl = el('div', 'inline-err');
    submitErrorEl.setAttribute('role', 'alert');
    submitErrorEl.hidden = true;
    const submitBtn = el('button', 'btn btn-primary btn-lg btn-block');
    submitBtn.type = 'button';

    const setSubmitError = (msg) => {
      ui.submitError = msg || '';
      submitErrorEl.hidden = !msg;
      clear(submitErrorEl);
      if (msg) submitErrorEl.append(icon('alert', 'ic-sm'), el('span', '', msg));
    };

    const updateVisibility = () => {
      for (const [key, ctl] of ctls) {
        const vis = isFieldVisible(ctl.field, store);
        ctl.wrap.classList.toggle('hide', !vis);
        if (!vis) {
          delete ui.errors[key];
          ctl.setError('');
          void key;
        }
      }
    };
    const hook = {
      changed(key) {
        if (key) {
          if (ui.errors[key]) {
            delete ui.errors[key];
            const ctl = ctls.get(key);
            if (ctl) ctl.setError('');
          }
        }
        if (ui.submitError) setSubmitError('');
        updateVisibility();
      },
    };

    const fields = asArray(form.fields).filter((f) => f && typeof f === 'object' && typeof f.key === 'string');
    if (!fields.length) fieldsWrap.appendChild(el('div', 'field-desc', 'Este formulário não tem campos para preencher.'));
    for (const f of fields) {
      let ctl;
      try {
        ctl = buildFormField(f, store, form, hook);
      } catch (err) {
        ctl = {
          field: f,
          wrap: el('div', 'field'),
          setError: () => {},
          focus: () => {},
        };
        ctl.wrap.append(el('div', 'field-label', fieldTitle(f)), el('div', 'field-desc', 'Campo não suportado neste aparelho.'));
      }
      ctls.set(f.key, ctl);
      fieldsWrap.appendChild(ctl.wrap);
    }
    updateVisibility();
    card.append(fieldsWrap, submitErrorEl);

    const renderSubmit = () => {
      submitBtn.disabled = ui.busy;
      clear(submitBtn);
      if (ui.busy) submitBtn.append(spinner('dark'), el('span', '', 'Enviando respostas…'));
      else submitBtn.append(icon('send', 'ic-md'), el('span', '', 'Enviar respostas'));
    };
    const actions = el('div', 'form-actions');
    actions.appendChild(submitBtn);
    card.appendChild(actions);
    renderSubmit();
    if (ui.submitError) setSubmitError(ui.submitError);
    for (const [key, ctl] of ctls) if (ui.errors[key]) ctl.setError(ui.errors[key]);

    submitBtn.addEventListener('click', async () => {
      if (ui.busy) return;
      const errs = validateVisibleFields(form, store);
      ui.errors = errs;
      const badKeys = Object.keys(errs);
      for (const [key, ctl] of ctls) ctl.setError(errs[key] || '');
      if (badKeys.length) {
        updateVisibility();
        // rola até o primeiro campo com erro visível
        const first = badKeys.map((k) => ctls.get(k)).find((c) => c && !c.wrap.classList.contains('hide'));
        if (first) {
          try {
            first.wrap.scrollIntoView({ block: 'center', behavior: 'smooth' });
          } catch {}
          setTimeout(() => {
            try {
              first.focus();
            } catch {}
          }, 60);
        }
        setSubmitError(badKeys.length === 1 ? 'Corrija o campo destacado para enviar.' : `Corrija ${badKeys.length} campos destacados para enviar.`);
        vibrate([12, 30, 12]);
        return;
      }
      const answer = buildFormAnswer(form, store);
      ui.busy = true;
      setSubmitError('');
      renderSubmit();
      card.querySelectorAll('input, textarea, select, .multi-opt').forEach((n) => {
        if (n.tagName === 'BUTTON') n.disabled = true;
        else n.readOnly = true;
      });
      const sid = form.sessionID || (opts.sessionId || '');
      try {
        await apiPost(`/api/sessions/${encodeId(sid)}/forms/${encodeId(form.id)}/reply`, { answer });
        state.pending.forms = asArray(state.pending.forms).filter((f) => !(f && f.id === form.id));
        markResolvedKey('form:' + form.id);
        state.ui.formValues.delete(form.id);
        state.ui.formUi.delete(form.id);
        state.ui.formDrafts.delete(form.id);
        vibrate(14);
        toast('Respostas enviadas.', 'success', 'check-circle');
        scheduleBootstrapSync();
        scheduleSessionsSync();
        afterPendingResolved(sid);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return;
        ui.busy = false;
        if (err instanceof ApiError && (err.status === 404 || err.status === 409)) {
          ui.submitError = 'Este formulário já foi respondido ou expirou.';
          scheduleBootstrapSync();
        } else {
          ui.submitError = friendlyError(err);
        }
        vibrate([12, 30, 12]);
        renderSubmit();
        setSubmitError(ui.submitError);
        if (opts.onChanged) opts.onChanged();
        else {
          card.querySelectorAll('input, textarea, select, .multi-opt').forEach((n) => {
            if (n.tagName === 'BUTTON') n.disabled = false;
            else n.readOnly = false;
          });
        }
      }
    });

    return card;
  }

  /* ============================================================
   * Ações da sessão (menu ⋮, sheets e confirmações)
   * ============================================================ */
  function sheetHeader(title, subtitle) {
    const head = el('div', 'sheet-head');
    const main = el('div', 'sheet-head-main');
    main.appendChild(el('h2', 'sheet-title', title));
    if (subtitle) main.appendChild(el('p', 'sheet-sub', subtitle));
    const close = el('button', 'icon-btn');
    close.type = 'button';
    close.setAttribute('aria-label', 'Fechar');
    close.appendChild(icon('x', 'ic-md'));
    close.addEventListener('click', () => {
      const entry = overlays[overlays.length - 1];
      if (entry) requestCloseOverlay(entry);
    });
    head.append(main, close);
    return head;
  }
  function modelKeyOf(m) {
    return m ? `${m.providerID || ''}/${m.id || ''}` : '';
  }
  function modelDisplay(m) {
    return m ? m.name || m.id || '' : '';
  }
  function findModel(providerID, id) {
    return state.models.find((m) => m.providerID === providerID && m.id === id) || null;
  }
  function applySessionUpdate(resp, chat) {
    const s = resp && resp.session ? normalizeSummaryClient(resp.session) : null;
    if (!s) return null;
    updateSummaryFromServer(s);
    if (chat && state.chat === chat) {
      chat.session = { ...s };
      if (typeof chat.refreshChrome === 'function') chat.refreshChrome();
    }
    saveCacheSoon();
    return s;
  }

  function openSessionMenu(chat) {
    const s = chat.session || findSessionSummary(chat.sessionId);
    if (!s) return;
    ensureUiMaps();
    const sid = chat.sessionId;
    const enc = encodeId(sid);
    let menuApi = null;
    menuApi = openSheet((api) => {
      const frag = document.createDocumentFragment();
      frag.appendChild(sheetHeader(s.title || 'Sessão', 'Opções da conversa'));
      const list = el('div', 'menu-list');
      let archived = s.archived === true;
      const addItem = (iconName, label, sub, fn, extraCls = '') => {
        const b = el('button', 'menu-item ' + extraCls);
        b.type = 'button';
        const ic = el('span', 'mi-ico');
        ic.appendChild(icon(iconName, 'ic-md'));
        const main = el('span', 'mi-main');
        main.appendChild(el('span', '', label));
        if (sub) main.appendChild(el('span', 'mi-sub', sub));
        b.append(ic, main);
        b.addEventListener('click', () => {
          dismissTopThen(() => fn(api));
        });
        list.appendChild(b);
        return b;
      };
      addItem('pencil', 'Renomear sessão', clipText(s.title || '', 48), () => openRenameSheet(chat));
      addItem('cpu', 'Trocar modelo', s.model ? `${modelDisplay(s.model)}${s.model.variant ? ' · ' + s.model.variant : ''}` : 'Escolher modelo', () => openModelSheet(chat));
      addItem('sparkles', 'Trocar agente', s.agent ? `Agente atual: ${s.agent}` : 'Escolher agente', () => openAgentSheet(chat));
      addItem('info', 'Detalhes da sessão', 'ID, tokens, custo e horários', () => openInfoSheet(chat));
      addItem('compact', 'Compactar contexto', 'Resume o histórico para liberar espaço', () => confirmCompact(chat));
      addItem('fork', 'Duplicar sessão', 'Cria uma nova sessão a partir desta', () => confirmFork(chat));
      addItem(archived ? 'restore' : 'archive', archived ? 'Desarquivar sessão' : 'Arquivar sessão', archived ? 'Voltar para a lista principal' : 'Tirar da lista principal sem apagar', () => setSessionArchived(chat, !archived));
      addItem('copy', 'Copiar ID da sessão', clipText(sid, 34), async () => {
        const ok = await copyText(sid);
        toast(ok ? 'ID copiado.' : 'Não foi possível copiar.', ok ? 'success' : 'error', ok ? 'check' : 'alert');
      });
      list.appendChild(el('div', 'menu-sep'));
      addItem('trash', 'Apagar sessão', 'Não dá para desfazer', () => confirmDeleteSession(chat), 'danger');
      frag.appendChild(list);
      const foot = el('div', 'sheet-foot');
      const cancel = el('button', 'btn btn-ghost btn-block');
      cancel.type = 'button';
      cancel.textContent = 'Fechar';
      cancel.addEventListener('click', () => api.close());
      foot.appendChild(cancel);
      frag.appendChild(foot);
      void menuApi;
      void enc;
      return frag;
    }, { label: 'Opções da sessão' });
  }

  function openRenameSheet(chat) {
    const cur = (chat.session && chat.session.title) || '';
    const sid = chat.sessionId;
    return openSheet((api) => {
      const wrap = el('div');
      wrap.appendChild(sheetHeader('Renomear sessão', 'Um nome curto para achar depois.'));
      const form = el('form', 'sheet-form');
      form.noValidate = true;
      const field = el('div', 'field');
      const lab = el('label', 'field-label', 'Título');
      lab.setAttribute('for', 'rename-title');
      const inp = el('input', 'inp');
      attrs(inp, { id: 'rename-title', type: 'text', maxlength: '120', placeholder: 'Nome da sessão', autocomplete: 'off', enterkeyhint: 'done' });
      inp.value = cur;
      const err = el('div', 'inline-err');
      err.hidden = true;
      field.append(lab, inp);
      const actions = el('div', 'sheet-actions');
      const cancel = el('button', 'btn btn-ghost', 'Cancelar');
      cancel.type = 'button';
      cancel.addEventListener('click', () => api.close());
      const save = el('button', 'btn btn-primary', 'Salvar');
      save.type = 'submit';
      actions.append(cancel, save);
      form.append(field, err, actions);
      wrap.appendChild(form);
      if (!cur.trim()) {
        setTimeout(() => {
          try {
            inp.focus();
          } catch {}
        }, 120);
      }
      const showErr = (msg) => {
        err.hidden = !msg;
        clear(err);
        if (msg) err.append(icon('alert', 'ic-sm'), el('span', '', msg));
        inp.classList.toggle('invalid', !!msg);
      };
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (save.disabled) return;
        const title = inp.value.trim();
        if (!title) {
          showErr('Digite um título para a sessão.');
          inp.focus();
          return;
        }
        if (title === cur) {
          api.close();
          return;
        }
        save.disabled = true;
        cancel.disabled = true;
        clear(save);
        save.append(spinner('dark sm'), el('span', '', 'Salvando…'));
        showErr('');
        try {
          const resp = await apiPatch(`/api/sessions/${encodeId(sid)}`, { title });
          const ns = applySessionUpdate(resp, chat);
          if (ns) document.title = `${ns.title} · Oobliterated Remote`;
          toast('Sessão renomeada.', 'success', 'check');
          api.close();
          afterDataUpdated();
        } catch (err2) {
          if (err2 instanceof ApiError && err2.status === 401) return;
          save.disabled = false;
          cancel.disabled = false;
          clear(save);
          save.textContent = 'Salvar';
          showErr(friendlyError(err2));
        }
      });
      return wrap;
    }, { label: 'Renomear sessão' });
  }

  function openInfoSheet(chat) {
    const s = chat.session || findSessionSummary(chat.sessionId) || {};
    const tokens = s.tokens || {};
    const tile = (label, value, opts = {}) => {
      const t = el('div', 'info-tile' + (opts.wide ? ' wide' : ''));
      t.appendChild(el('div', 'it-label', label));
      t.appendChild(el('div', 'it-val' + (opts.mono ? ' mono' : ''), value || '—'));
      return t;
    };
    let copyBtn = null;
    const api = openSheet((sheet) => {
      const wrap = el('div');
      const head = sheetHeader('Detalhes da sessão', 'Informações desta conversa');
      wrap.appendChild(head);
      const grid = el('div', 'info-grid');
      grid.appendChild(tile('ID', s.id || chat.sessionId, { mono: true, wide: true }));
      grid.appendChild(tile('Título', s.title || '—', { wide: true }));
      grid.appendChild(tile('Agente', s.agent || '—'));
      grid.appendChild(tile('Status', chat.running ? 'Trabalhando' : s.archived ? 'Arquivada' : 'Ociosa'));
      grid.appendChild(tile('Modelo', s.model ? modelDisplay(s.model) : '—'));
      grid.appendChild(tile('Variante', s.model && s.model.variant ? s.model.variant : 'padrão'));
      grid.appendChild(tile('Criada', s.createdAt ? `${relTime(s.createdAt)}` : '—'));
      grid.appendChild(tile('Atualizada', s.updatedAt ? `${relTime(s.updatedAt)}` : '—'));
      grid.appendChild(tile('Custo', fmtCost(s.cost) || 'US$ 0,00'));
      grid.appendChild(tile('Pendências', String(totalPendingOfSession(s))));
      grid.appendChild(tile('Tokens de entrada', compactNumber(tokens.input || 0)));
      grid.appendChild(tile('Tokens de saída', compactNumber(tokens.output || 0)));
      grid.appendChild(tile('Raciocínio', compactNumber(tokens.reasoning || 0)));
      grid.appendChild(tile('Cache lido', compactNumber(tokens.cacheRead || 0)));
      wrap.appendChild(grid);
      const actions = el('div', 'sheet-actions');
      actions.style.marginTop = '16px';
      copyBtn = el('button', 'btn btn-ghost');
      copyBtn.type = 'button';
      copyBtn.append(icon('copy', 'ic-sm'), el('span', '', 'Copiar ID'));
      copyBtn.addEventListener('click', async () => {
        const ok = await copyText(String(s.id || chat.sessionId));
        toast(ok ? 'ID copiado.' : 'Não foi possível copiar.', ok ? 'success' : 'error', ok ? 'check' : 'alert');
      });
      const close = el('button', 'btn btn-primary', 'Fechar');
      close.type = 'button';
      close.addEventListener('click', () => sheet.close());
      actions.append(copyBtn, close);
      wrap.appendChild(actions);
      return wrap;
    }, { label: 'Detalhes da sessão', wide: true });
    return api;
  }

  async function confirmCompact(chat) {
    const ok = await openConfirm({
      title: 'Compactar contexto?',
      message: 'O OpenCode vai resumir o histórico desta sessão para liberar espaço de contexto. A conversa continua normalmente.',
      confirmLabel: 'Compactar',
      iconName: 'compact',
    });
    if (!ok) return;
    try {
      await apiPost(`/api/sessions/${encodeId(chat.sessionId)}/compact`, {});
      toast('Compactação solicitada.', 'success', 'compact');
      setTimeout(() => {
        if (state.chat === chat) refreshChatDetail();
        refreshChatMessages();
      }, 700);
      scheduleSessionsSync();
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 401)) toast(friendlyError(err), 'error', 'alert');
    }
  }

  async function confirmFork(chat) {
    const ok = await openConfirm({
      title: 'Duplicar sessão?',
      message: 'Cria uma nova sessão a partir do histórico atual. A sessão original continua intacta.',
      confirmLabel: 'Duplicar',
      iconName: 'fork',
    });
    if (!ok) return;
    try {
      toast('Duplicando sessão…', 'info', 'fork');
      const resp = await apiPost(`/api/sessions/${encodeId(chat.sessionId)}/fork`, {});
      const ns = resp && resp.session ? normalizeSummaryClient(resp.session) : null;
      if (!ns) throw new ApiError('Resposta inválida da ponte.');
      state.sessions = [ns, ...state.sessions.filter((x) => x.id !== ns.id)];
      state.archived = state.archived.filter((x) => x.id !== ns.id);
      saveCacheSoon();
      toast('Nova sessão criada.', 'success', 'fork');
      scheduleSessionsSync();
      navigate('#/s/' + encodeId(ns.id));
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 401)) toast(friendlyError(err), 'error', 'alert');
    }
  }

  async function setSessionArchived(chat, archived) {
    const enc = encodeId(chat.sessionId);
    try {
      const resp = await apiPatch(`/api/sessions/${enc}`, { archived });
      const ns = resp && resp.session ? normalizeSummaryClient(resp.session) : null;
      if (ns) {
        if (archived) {
          state.sessions = state.sessions.filter((x) => x.id !== ns.id);
          state.archived = [ns, ...state.archived.filter((x) => x.id !== ns.id)];
        } else {
          state.archived = state.archived.filter((x) => x.id !== ns.id);
          state.sessions = [ns, ...state.sessions.filter((x) => x.id !== ns.id)];
        }
        updateSummaryFromServer(ns);
        if (state.chat === chat) {
          chat.session = { ...ns };
          if (typeof chat.refreshChrome === 'function') chat.refreshChrome();
        }
      }
      saveCacheSoon();
      updateNav();
      if (archived) {
        toast('Sessão arquivada.', 'success', 'archive');
        scheduleSessionsSync();
        state.homeFilter = 'archived';
        navigate('#/');
      } else {
        toast('Sessão desarquivada.', 'success', 'restore');
        scheduleSessionsSync();
      }
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 401)) toast(friendlyError(err), 'error', 'alert');
    }
  }

  async function confirmDeleteSession(chat) {
    const s = chat.session || {};
    const ok = await openConfirm({
      title: 'Apagar esta sessão?',
      message: `“${clipText(s.title || 'Sessão', 60)}” e todo o histórico dela serão apagados do OpenCode. Isso não pode ser desfeito.`,
      confirmLabel: 'Apagar',
      cancelLabel: 'Manter',
      danger: true,
      iconName: 'trash',
    });
    if (!ok) return;
    if (state.chat === chat && chat.session) {
      // nada: apaga no servidor
    }
    try {
      await apiDelete(`/api/sessions/${encodeId(chat.sessionId)}`);
      state.sessions = state.sessions.filter((x) => x.id !== chat.sessionId);
      state.archived = state.archived.filter((x) => x.id !== chat.sessionId);
      state.pending.permissions = asArray(state.pending.permissions).filter((p) => !p || p.sessionID !== chat.sessionId);
      state.pending.forms = asArray(state.pending.forms).filter((f) => !f || f.sessionID !== chat.sessionId);
      state.ui.wasRunning.delete(chat.sessionId);
      saveCacheSoon();
      toast('Sessão apagada.', 'success', 'trash');
      scheduleSessionsSync();
      navigate('#/');
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 401)) toast(friendlyError(err), 'error', 'alert');
      if (err instanceof ApiError && err.status === 404) {
        state.sessions = state.sessions.filter((x) => x.id !== chat.sessionId);
        state.archived = state.archived.filter((x) => x.id !== chat.sessionId);
        scheduleSessionsSync();
      }
    }
  }

  /* ---------- Seletor de modelo (sheet) ---------- */
  function openModelPickerSheet({ title = 'Escolher modelo', subtitle = 'Toque em um modelo e escolha a variante.', selectedKey = '', selectedVariant = '', onApply }) {
    return openSheet((api) => {
      const wrap = el('div');
      wrap.appendChild(sheetHeader(title, subtitle));
      const body = el('div', 'sheet-form');
      const searchBox = el('div', 'picker-search');
      searchBox.appendChild(icon('search', 'ic-sm'));
      const search = el('input', 'inp');
      attrs(search, { type: 'search', placeholder: 'Buscar modelo ou provedor…', 'aria-label': 'Buscar modelo', autocomplete: 'off', spellcheck: 'false' });
      searchBox.appendChild(search);
      const list = el('div', 'picker-list');
      list.setAttribute('role', 'listbox');
      list.setAttribute('aria-label', 'Modelos disponíveis');
      const cur = el('div', 'picker-current');
      cur.append(icon('cpu', 'ic'), el('span', 'pc-val', 'Nenhum modelo selecionado'));
      const variantRow = el('div', 'variant-row');
      variantRow.setAttribute('role', 'group');
      variantRow.setAttribute('aria-label', 'Variante do modelo');
      const actions = el('div', 'sheet-actions');
      const cancel = el('button', 'btn btn-ghost', 'Cancelar');
      cancel.type = 'button';
      cancel.addEventListener('click', () => api.close());
      const apply = el('button', 'btn btn-primary');
      apply.type = 'button';
      apply.append(icon('check', 'ic-md'), el('span', '', 'Aplicar'));
      actions.append(cancel, apply);
      body.append(searchBox, cur, list, variantRow, actions);
      wrap.appendChild(body);

      let selKey = selectedKey || '';
      let selVar = selectedVariant || '';
      let query = '';
      const models = state.models || [];
      const byKey = new Map(models.map((m) => [modelKeyOf(m), m]));
      if (!byKey.has(selKey)) {
        selKey = '';
        selVar = '';
      }
      const syncVariant = () => {
        const m = byKey.get(selKey);
        if (m && m.variants && m.variants.length) {
          if (selVar && !m.variants.includes(selVar)) selVar = '';
        } else selVar = '';
      };
      const renderCurrent = () => {
        const m = byKey.get(selKey);
        clear(cur);
        cur.append(icon(m ? 'cpu' : 'alert', 'ic'), el('span', 'pc-val', m ? `Selecionado: ${modelDisplay(m)}${selVar ? ' · ' + selVar : ''}` : 'Nenhum modelo selecionado'));
        apply.disabled = !m;
      };
      const renderVariants = () => {
        clear(variantRow);
        const m = byKey.get(selKey);
        const vars = m && Array.isArray(m.variants) ? m.variants : [];
        variantRow.hidden = !vars.length;
        if (!vars.length) return;
        const mk = (value, label) => {
          const b = el('button', 'variant-chip');
          b.type = 'button';
          b.textContent = label;
          b.setAttribute('aria-pressed', selVar === value ? 'true' : 'false');
          b.addEventListener('click', () => {
            selVar = value;
            renderVariants();
            renderCurrent();
          });
          return b;
        };
        variantRow.appendChild(mk('', 'Padrão'));
        for (const v of vars) variantRow.appendChild(mk(v, v));
      };
      const renderList = () => {
        clear(list);
        const q = normSearch(query.trim());
        const filtered = models.filter((m) => {
          if (!q) return true;
          return normSearch([m.name, m.id, m.providerID, m.providerName].join(' ')).includes(q);
        });
        if (!filtered.length) {
          list.appendChild(el('div', 'picker-empty', models.length ? 'Nenhum modelo encontrado.' : 'Nenhum modelo disponível no momento.'));
          return;
        }
        const groups = new Map();
        for (const m of filtered) {
          const g = m.providerName || m.providerID || 'Outros';
          if (!groups.has(g)) groups.set(g, []);
          groups.get(g).push(m);
        }
        for (const [g, arr] of groups) {
          list.appendChild(el('div', 'picker-group', g));
          for (const m of arr) {
            const k = modelKeyOf(m);
            const b = el('button', 'picker-item');
            b.type = 'button';
            b.setAttribute('role', 'option');
            b.setAttribute('aria-pressed', k === selKey ? 'true' : 'false');
            b.setAttribute('aria-selected', k === selKey ? 'true' : 'false');
            const main = el('span', 'pi-main');
            main.appendChild(el('span', 'pi-name', modelDisplay(m)));
            main.appendChild(el('span', 'pi-id', `${m.id}${m.variants && m.variants.length ? ' · ' + m.variants.join(' / ') : ''}`));
            const chk = el('span', 'picker-check');
            chk.appendChild(icon('check'));
            b.append(main, chk);
            b.addEventListener('click', () => {
              if (selKey === k) return;
              selKey = k;
              selVar = '';
              syncVariant();
              renderList();
              renderVariants();
              renderCurrent();
            });
            list.appendChild(b);
          }
        }
      };
      search.addEventListener('input', () => {
        query = search.value;
        renderList();
      });
      search.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') e.preventDefault();
      });
      apply.addEventListener('click', () => {
        const m = byKey.get(selKey);
        if (!m) return;
        const v = selVar;
        api.close();
        try {
          onApply(m, v);
        } catch (err) {
          console.error(err);
        }
      });
      syncVariant();
      renderCurrent();
      renderVariants();
      renderList();
      return wrap;
    }, { label: title, wide: true });
  }

  function modelPayload(m, variant) {
    const payload = { id: m.id, providerID: m.providerID };
    if (variant) payload.variant = variant;
    return payload;
  }

  function openModelSheet(chat) {
    const cur = chat.session && chat.session.model ? chat.session.model : null;
    return openModelPickerSheet({
      title: 'Trocar modelo',
      subtitle: 'Vale para as próximas mensagens desta sessão.',
      selectedKey: cur ? modelKeyOf(cur) : '',
      selectedVariant: cur && cur.variant ? cur.variant : '',
      onApply: async (m, variant) => {
        try {
          const resp = await apiPost(`/api/sessions/${encodeId(chat.sessionId)}/model`, { model: modelPayload(m, variant) });
          const ns = applySessionUpdate(resp, chat);
          if (!ns && state.chat === chat) {
            chat.session = { ...(chat.session || {}), model: { id: m.id, providerID: m.providerID, variant: variant || undefined, name: m.name } };
            if (typeof chat.refreshChrome === 'function') chat.refreshChrome();
          }
          toast('Modelo atualizado.', 'success', 'check');
          scheduleSessionsSync();
        } catch (err) {
          if (!(err instanceof ApiError && err.status === 401)) toast(friendlyError(err), 'error', 'alert');
        }
      },
    });
  }

  function openAgentSheet(chat) {
    const curAgent = (chat.session && chat.session.agent) || '';
    return openSheet((api) => {
      const wrap = el('div');
      wrap.appendChild(sheetHeader('Trocar agente', 'Vale para as próximas mensagens desta sessão.'));
      const body = el('div', 'sheet-form');
      const list = el('div', 'picker-list');
      list.setAttribute('role', 'listbox');
      list.setAttribute('aria-label', 'Agentes disponíveis');
      let sel = curAgent;
      const agents = state.agents || [];
      if (!agents.length) list.appendChild(el('div', 'picker-empty', 'Nenhum agente disponível.'));
      for (const a of agents) {
        const b = el('button', 'picker-item');
        b.type = 'button';
        b.setAttribute('role', 'option');
        b.setAttribute('aria-pressed', a.id === sel ? 'true' : 'false');
        b.setAttribute('aria-selected', a.id === sel ? 'true' : 'false');
        const main = el('span', 'pi-main');
        main.appendChild(el('span', 'pi-name', a.name));
        main.appendChild(el('span', 'pi-id', a.description ? clipText(a.description, 96) : a.id));
        const chk = el('span', 'picker-check');
        chk.appendChild(icon('check'));
        b.append(main, chk);
        b.addEventListener('click', () => {
          sel = a.id;
          list.querySelectorAll('.picker-item').forEach((n) => {
            const on = n === b;
            n.setAttribute('aria-pressed', on ? 'true' : 'false');
            n.setAttribute('aria-selected', on ? 'true' : 'false');
          });
          apply.disabled = !sel;
        });
        list.appendChild(b);
      }
      const actions = el('div', 'sheet-actions');
      const cancel = el('button', 'btn btn-ghost', 'Cancelar');
      cancel.type = 'button';
      cancel.addEventListener('click', () => api.close());
      const apply = el('button', 'btn btn-primary');
      apply.type = 'button';
      apply.disabled = !sel;
      apply.append(icon('check', 'ic-md'), el('span', '', 'Aplicar'));
      apply.addEventListener('click', async () => {
        if (!sel || apply.disabled) return;
        apply.disabled = true;
        clear(apply);
        apply.append(spinner('dark sm'), el('span', '', 'Aplicando…'));
        try {
          const resp = await apiPost(`/api/sessions/${encodeId(chat.sessionId)}/agent`, { agent: sel });
          const ns = applySessionUpdate(resp, chat);
          if (!ns && state.chat === chat) {
            chat.session = { ...(chat.session || {}), agent: sel };
            if (typeof chat.refreshChrome === 'function') chat.refreshChrome();
          }
          toast('Agente atualizado.', 'success', 'check');
          api.close();
          scheduleSessionsSync();
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) return;
          toast(friendlyError(err), 'error', 'alert');
          clear(apply);
          apply.append(icon('check', 'ic-md'), el('span', '', 'Aplicar'));
          apply.disabled = false;
        }
      });
      actions.append(cancel, apply);
      body.append(list, actions);
      wrap.appendChild(body);
      return wrap;
    }, { label: 'Trocar agente', wide: true });
  }

  /* ---------- Nova sessão ---------- */
  function openNewSessionSheet() {
    const agents = state.agents || [];
    const models = state.models || [];
    const defs = state.defaults || {};
    const ns = { agent: '', modelKey: '', variant: '', text: '' };
    if (defs.agent && agents.some((a) => a.id === defs.agent)) ns.agent = defs.agent;
    else if (agents.length) ns.agent = agents[0].id;
    let defModel = null;
    if (defs.model && typeof defs.model === 'object') {
      defModel = findModel(defs.model.providerID, defs.model.id);
      if (defModel) {
        ns.modelKey = modelKeyOf(defModel);
        if (defs.model.variant && defModel.variants && defModel.variants.includes(defs.model.variant)) ns.variant = defs.model.variant;
      }
    }
    if (!defModel && models.length) ns.modelKey = modelKeyOf(models[0]);

    return openSheet((api) => {
      const wrap = el('div');
      wrap.appendChild(sheetHeader('Nova sessão', 'Escolha o agente, o modelo e o que precisa.'));
      const form = el('form', 'sheet-form');
      form.noValidate = true;

      // Agente
      const secAgent = el('div', 'field');
      const labA = el('div', 'field-label', 'Agente');
      const chips = el('div', 'agent-chips');
      chips.setAttribute('role', 'group');
      chips.setAttribute('aria-label', 'Agente');
      const agentDesc = el('div', 'agent-desc');
      const updateAgentDesc = () => {
        const a = agents.find((x) => x.id === ns.agent);
        agentDesc.textContent = a && a.description ? a.description : 'O agente padrão do OpenCode.';
      };
      if (!agents.length) agentDesc.textContent = 'Nenhum agente listado — o OpenCode usará o padrão.';
      for (const a of agents) {
        const b = el('button', 'agent-chip');
        b.type = 'button';
        b.setAttribute('aria-pressed', a.id === ns.agent ? 'true' : 'false');
        b.append(icon('sparkles', 'ic'), el('span', '', a.name || a.id));
        b.addEventListener('click', () => {
          ns.agent = a.id;
          chips.querySelectorAll('.agent-chip').forEach((c) => c.setAttribute('aria-pressed', c === b ? 'true' : 'false'));
          updateAgentDesc();
        });
        chips.appendChild(b);
      }
      secAgent.append(labA, chips, agentDesc);

      // Modelo
      const secModel = el('div', 'field');
      const labM = el('label', 'field-label', 'Modelo');
      labM.id = 'ns-model-label';
      const modelBtn = el('button', 'picker-current model-btn');
      modelBtn.type = 'button';
      modelBtn.setAttribute('aria-labelledby', 'ns-model-label');
      const mIco = icon('cpu', 'ic');
      const mVal = el('span', 'pc-val', '');
      const mChev = icon('down', 'ic-sm');
      modelBtn.append(mIco, mVal, mChev);
      modelBtn.style.width = '100%';
      modelBtn.style.minHeight = '46px';
      modelBtn.style.textAlign = 'left';
      modelBtn.style.cursor = 'pointer';
      const updateModelLabel = () => {
        const m = models.find((x) => modelKeyOf(x) === ns.modelKey);
        mVal.textContent = m ? `${modelDisplay(m)}${ns.variant ? ' · ' + ns.variant : ''}` : 'Padrão do OpenCode';
      };
      modelBtn.addEventListener('click', () => {
        openModelPickerSheet({
          title: 'Escolher modelo',
          subtitle: 'Para a nova sessão.',
          selectedKey: ns.modelKey,
          selectedVariant: ns.variant,
          onApply: (m, variant) => {
            ns.modelKey = modelKeyOf(m);
            ns.variant = variant || '';
            updateModelLabel();
          },
        });
      });
      secModel.append(labM, modelBtn);

      // Mensagem inicial
      const secMsg = el('div', 'field');
      const labMsg = el('label', 'field-label', 'Mensagem inicial (opcional)');
      labMsg.setAttribute('for', 'ns-prompt');
      const ta = el('textarea', 'ta');
      attrs(ta, { id: 'ns-prompt', rows: '3', placeholder: 'Ex.: Rode os testes do projeto e me diga o que falhou…', maxlength: String(MAX_PROMPT) });
      ta.value = ns.text;
      ta.addEventListener('input', () => {
        ns.text = ta.value;
      });
      secMsg.append(labMsg, ta);

      const errEl = el('div', 'inline-err');
      errEl.hidden = true;
      errEl.setAttribute('role', 'alert');
      const showErr = (msg) => {
        errEl.hidden = !msg;
        clear(errEl);
        if (msg) errEl.append(icon('alert', 'ic-sm'), el('span', '', msg));
      };

      const actions = el('div', 'sheet-actions');
      const cancel = el('button', 'btn btn-ghost', 'Cancelar');
      cancel.type = 'button';
      cancel.addEventListener('click', () => api.close());
      const create = el('button', 'btn btn-primary');
      create.type = 'submit';
      create.append(icon('sparkles', 'ic-md'), el('span', '', 'Criar sessão'));
      actions.append(cancel, create);
      form.append(secAgent, secModel, secMsg, errEl, actions);
      wrap.appendChild(form);
      updateAgentDesc();
      updateModelLabel();

      let busy = false;
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (busy) return;
        const text = ns.text.trim();
        if (text.length > MAX_PROMPT) {
          showErr(`Mensagem longa demais (máx. ${MAX_PROMPT} caracteres).`);
          return;
        }
        const body = {};
        if (ns.agent) body.agent = ns.agent;
        const model = models.find((x) => modelKeyOf(x) === ns.modelKey);
        if (model) body.model = modelPayload(model, ns.variant);
        if (text) body.prompt = text;
        busy = true;
        showErr('');
        create.disabled = true;
        cancel.disabled = true;
        clear(create);
        create.append(spinner('dark'), el('span', '', text ? 'Criando e enviando…' : 'Criando sessão…'));
        ta.readOnly = true;
        try {
          const resp = await apiPost('/api/sessions', body);
          const s = resp && resp.session ? normalizeSummaryClient(resp.session) : null;
          if (!s) throw new ApiError('Resposta inválida da ponte.');
          state.sessions = [s, ...state.sessions.filter((x) => x.id !== s.id)];
          state.archived = state.archived.filter((x) => x.id !== s.id);
          state.ui.wasRunning.set(s.id, s.running === true);
          saveCacheSoon();
          vibrate(12);
          toast(text ? 'Sessão criada e mensagem enviada.' : 'Sessão criada.', 'success', 'sparkles');
          dismissTopThen(() => navigate('#/s/' + encodeId(s.id)));
          scheduleSessionsSync();
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) return;
          busy = false;
          create.disabled = false;
          cancel.disabled = false;
          ta.readOnly = false;
          clear(create);
          create.append(icon('sparkles', 'ic-md'), el('span', '', 'Criar sessão'));
          const msg = err instanceof ApiError && err.code === 'opencode_offline' ? 'O OpenCode está indisponível no PC agora. Tente de novo em instantes.' : friendlyError(err);
          showErr(msg);
          toast(msg, 'error', 'alert');
        }
      });
      return wrap;
    }, { label: 'Nova sessão' });
  }

  /* ============================================================
   * Tela: Atividade (permissões + formulários pendentes)
   * ============================================================ */
  function permCardSig(perm, opts = {}) {
    const id = perm && perm.id ? perm.id : '';
    const busy = state.ui.permBusy.get(id) || '';
    const error = state.ui.permError.get(id) || '';
    const msgOpen = state.ui.permMsgOpen.has(id) ? '1' : '0';
    const sess = opts.hideSession ? '' : [perm.sessionTitle || '', perm.sessionID || ''].join('~');
    return [id, perm.action || '', asArray(perm.resources).join('\u0001'), perm.message || '', sess, busy, error, msgOpen].join('\u0002');
  }
  function formCardSig(form, opts = {}) {
    let fieldsPart;
    try {
      fieldsPart = hashStr(JSON.stringify(form.fields || []));
    } catch {
      fieldsPart = 'x';
    }
    const sess = opts.hideSession ? '' : [form.sessionTitle || '', form.sessionID || ''].join('~');
    return [form.id || '', form.title || '', sess, fieldsPart].join('\u0002');
  }
  function renderActivity(root) {
    const screen = el('div', 'screen');
    const topbar = el('header', 'topbar');
    const brand = el('button', 'brand');
    brand.type = 'button';
    brand.setAttribute('aria-label', 'Voltar para sessões');
    brand.style.textAlign = 'left';
    brand.addEventListener('click', () => navigate('#/'));
    const mark = el('div', 'brand-mark');
    const markImg = el('img');
    markImg.src = 'icons/icon-192.png';
    markImg.alt = '';
    mark.appendChild(markImg);
    const brandText = el('div', 'brand-text');
    brandText.append(el('span', 'brand-name silver-text', 'Oobliterated'), el('span', 'brand-sub', 'Remote'));
    brand.append(mark, brandText);
    const pill = el('div', 'pill');
    pill.setAttribute('role', 'status');
    topbar.append(brand, pill);
    screen.appendChild(topbar);

    const scroll = el('div', 'scroll activity-scroll');
    screen.appendChild(scroll);
    root.appendChild(screen);

    const pendingFor = (perm) => {
      // anexa sessionTitle e filtra já resolvidos
      const out = [];
      for (const p of asArray(state.pending.permissions)) {
        if (!p || !p.id || isResolvedKey('perm:' + p.id)) continue;
        const sm = findSessionSummary(p.sessionID);
        out.push({ ...p, sessionTitle: sm ? sm.title : p.sessionID });
      }
      return out;
    };
    const formsFor = () => {
      const out = [];
      for (const f of asArray(state.pending.forms)) {
        if (!f || !f.id || isResolvedKey('form:' + f.id)) continue;
        const sm = findSessionSummary(f.sessionID);
        out.push({ ...f, sessionTitle: sm ? sm.title : f.sessionID });
      }
      return out;
    };
    const onChanged = () => {
      if (views.current === view) update();
    };

    let activityRenderedSig = null;
    function activityViewSig() {
      const parts = [state.initialLoading ? 1 : 0, state.bootstrapLoaded ? 1 : 0, state.stale ? 1 : 0, state.syncError || ''];
      for (const p of pendingFor()) parts.push('p:' + permCardSig(p));
      for (const f of formsFor()) parts.push('f:' + formCardSig(f));
      parts.push('r:' + state.sessions.filter((s) => !s.archived && s.running).length);
      return parts.join('\u0003');
    }
    function update() {
      renderConnPill(pill);
      const actSig = activityViewSig();
      if (actSig === activityRenderedSig) {
        syncConnBanner(scroll, { prepend: true });
        return;
      }
      activityRenderedSig = actSig;
      clear(scroll);
      syncConnBanner(scroll);
      const head = el('div', 'page-head');
      const h1 = el('h1', 'h1');
      const perms = pendingFor();
      const forms = formsFor();
      const total = perms.length + forms.length;
      const hc = el('span', 'h-count', String(total));
      h1.append(el('span', '', 'Atividade'), hc);
      head.append(h1, el('p', 'sub', 'Permissões e formulários esperando uma resposta sua.'));
      const sum = el('div', 'activity-summary');
      const running = state.sessions.filter((s) => !s.archived && s.running).length;
      if (perms.length) {
        const sp = el('span', 'sum-pill amber');
        sp.append(icon('shield', 'ic-xs'), el('span', '', plural(perms.length, 'permissão', 'permissões')));
        sum.appendChild(sp);
      }
      if (forms.length) {
        const sp = el('span', 'sum-pill blue');
        sp.append(icon('clipboard', 'ic-xs'), el('span', '', plural(forms.length, 'formulário', 'formulários')));
        sum.appendChild(sp);
      }
      if (running) {
        const sp = el('span', 'sum-pill green');
        sp.append(icon('sparkles', 'ic-xs'), el('span', '', plural(running, 'sessão trabalhando', 'sessões trabalhando')));
        sum.appendChild(sp);
      }
      head.appendChild(sum);
      scroll.appendChild(head);

      if (state.initialLoading && !state.bootstrapLoaded) {
        const sk = el('div', 'session-list');
        for (let i = 0; i < 2; i++) {
          const c = el('div', 'skel-card');
          c.append(el('div', 'skel skel-line'), el('div', 'skel skel-line'));
          c.children[0].style.width = '55%';
          c.children[1].style.width = '82%';
          c.children[1].style.height = '20px';
          sk.appendChild(c);
        }
        scroll.appendChild(sk);
        return;
      }
      if (!total) {
        const em = el('div', 'empty');
        const art = el('div', 'empty-art');
        const ico = el('span', 'empty-ico green');
        ico.appendChild(icon('check-circle', 'ic-xl'));
        art.appendChild(ico);
        em.append(art, el('h2', '', 'Tudo em dia'), el('p', '', 'Nenhuma permissão ou formulário aguardando. Quando o agente precisar de você, aparece aqui — e uma notificação avisa.'));
        const btn = el('button', 'btn btn-ghost');
        btn.type = 'button';
        btn.append(icon('chat', 'ic-md'), el('span', '', 'Ver sessões'));
        btn.addEventListener('click', () => navigate('#/'));
        em.appendChild(btn);
        scroll.appendChild(em);
        return;
      }
      if (perms.length) {
        const block = el('section', 'sec-block');
        const sh = el('div', 'sec-head');
        sh.append(el('h2', 'sec-title', null), el('span', 'sec-count amber', String(perms.length)), el('span', 'sec-line'));
        sh.firstChild.append(icon('shield', 'ic'), document.createTextNode('Permissões'));
        const stack = el('div', 'card-stack');
        for (const p of perms) stack.appendChild(buildPermissionCard(p, { onChanged, activity: true }));
        block.append(sh, stack);
        scroll.appendChild(block);
      }
      if (forms.length) {
        const block = el('section', 'sec-block');
        const sh = el('div', 'sec-head');
        sh.append(el('h2', 'sec-title', null), el('span', 'sec-count blue', String(forms.length)), el('span', 'sec-line'));
        sh.firstChild.append(icon('clipboard', 'ic'), document.createTextNode('Formulários'));
        const stack = el('div', 'card-stack');
        for (const f of forms) stack.appendChild(buildFormCard(f, { onChanged, activity: true }));
        block.append(sh, stack);
        scroll.appendChild(block);
      }
    }
    const view = {
      update,
      onConn: () => {
        renderConnPill(pill);
        update();
      },
      destroy: () => {},
    };
    update();
    return view;
  }

  /* ============================================================
   * Tela: Ajustes
   * ============================================================ */
  function notifNoteText(perm) {
    const native = !!nativeNotifBridge();
    if (perm === 'unsupported') return 'Este navegador não oferece notificações.';
    if (native) {
      if (perm === 'denied') return 'Notificações bloqueadas pelo Android. Libere nas configurações do app.';
      if (perm === 'default') return 'Toque no interruptor para permitir notificações do Android.';
      return 'Notificações nativas — os avisos chegam mesmo com o app em segundo plano.';
    }
    if (perm === 'denied') return 'Notificações bloqueadas pelo navegador. Libere nas permissões do site (cadeado ao lado do endereço).';
    if (isStandalone()) return 'App instalado — os avisos funcionam mesmo em segundo plano.';
    return 'Dica: instale o app na tela inicial para receber os avisos em segundo plano.';
  }
  async function toggleNotifications(want) {
    if (!notifSupported()) {
      toast('Este navegador não permite notificações.', 'error', 'bell-off');
      if (settingsView) settingsView.update();
      return;
    }
    if (!want) {
      state.settings.notifications = false;
      saveSettings();
      if (settingsView && settingsView.syncNotif) settingsView.syncNotif('off');
      else if (settingsView) settingsView.update();
      return;
    }
    // Mantém o interruptor na tela (sem rebuild) para a transição de ativação rodar.
    if (settingsView && settingsView.setNotifBusy) settingsView.setNotifBusy(true);
    let perm = notifPermissionState();
    if (perm === 'default') {
      perm = await requestNotifPermission();
      if (perm !== 'granted' && perm !== 'denied') perm = notifPermissionState();
    }
    const native = !!nativeNotifBridge();
    let kind = 'denied';
    if (perm === 'granted') {
      state.settings.notifications = true;
      saveSettings();
      state.ui.knownPending = pendingIdsSet();
      toast(native ? 'Notificações do Android ativadas.' : 'Notificações ativadas.', 'success', 'bell');
      kind = 'on';
    } else if (perm === 'denied') {
      state.settings.notifications = false;
      saveSettings();
      toast(
        native
          ? 'Notificações bloqueadas no Android. Libere nas configurações do app.'
          : 'Notificações bloqueadas pelo navegador. Libere nas configurações do site (cadeado na barra de endereço).',
        'warn',
        'bell-off',
      );
    } else {
      state.settings.notifications = false;
      toast('Permissão de notificações não concedida.', 'warn', 'bell-off');
    }
    if (settingsView && settingsView.syncNotif) settingsView.syncNotif(kind);
    else if (settingsView) settingsView.update();
  }
  function showInstallHelp() {
    openSheet((api) => {
      const wrap = el('div');
      wrap.appendChild(sheetHeader('Instalar no celular', 'Tenha o Oobliterated Remote como um app de verdade.'));
      const body = el('div', 'sheet-form');
      const steps = [
        ['more', 'No Chrome do Android', 'Toque no menu ⋮ (canto superior direito).'],
        ['download', 'Instalar app', 'Escolha “Instalar app” ou “Adicionar à tela inicial”.'],
        ['check-circle', 'Pronto', 'O ícone aparece na tela inicial e abre em tela cheia, sem barra do navegador.'],
      ];
      for (const [ic, t, d] of steps) {
        const row = el('div', 'menu-item mi-step');
        row.style.cursor = 'default';
        const icb = el('span', 'mi-ico');
        icb.appendChild(icon(ic, 'ic-md'));
        const main = el('span', 'mi-main');
        main.append(el('span', '', t), el('span', 'mi-sub', d));
        row.append(icb, main);
        body.appendChild(row);
      }
      const note = el('div', 'pair-hint');
      note.append(icon('info'), el('span', '', 'Em outros navegadores, procure “Adicionar à tela inicial”.'));
      const btn = el('button', 'btn btn-primary btn-lg btn-block', 'Entendi');
      btn.type = 'button';
      btn.addEventListener('click', () => api.close());
      body.append(note, btn);
      wrap.appendChild(body);
      return wrap;
    }, { label: 'Instalar no celular' });
  }
  async function doDisconnect() {
    const ok = await openConfirm({
      title: 'Desconectar este celular?',
      message: 'O token guardado neste navegador será apagado. Para voltar, você vai precisar de um novo código exibido no PC.',
      confirmLabel: 'Desconectar',
      danger: true,
      iconName: 'logout',
    });
    if (!ok) return;
    disconnectSse();
    clearLocalData();
    state.ui.pairNotice = 'Celular desconectado. Use um novo código exibido no PC para parear de novo.';
    try {
      history.replaceState({}, '', '#/');
    } catch {}
    state.route = { name: 'pair' };
    toast('Desconectado.', 'info', 'logout');
    renderCurrentRoute();
    scheduleSseReconnect();
  }

  function renderSettings(root) {
    const screen = el('div', 'screen');
    const topbar = el('header', 'topbar');
    const brand = el('button', 'brand');
    brand.type = 'button';
    brand.setAttribute('aria-label', 'Voltar para sessões');
    brand.style.textAlign = 'left';
    brand.addEventListener('click', () => navigate('#/'));
    const mark = el('div', 'brand-mark');
    const markImg = el('img');
    markImg.src = 'icons/icon-192.png';
    markImg.alt = '';
    mark.appendChild(markImg);
    const brandText = el('div', 'brand-text');
    brandText.append(el('span', 'brand-name silver-text', 'Oobliterated'), el('span', 'brand-sub', 'Remote'));
    brand.append(mark, brandText);
    const pill = el('div', 'pill');
    pill.setAttribute('role', 'status');
    topbar.append(brand, pill);
    screen.appendChild(topbar);

    const scroll = el('div', 'scroll settings-scroll');
    screen.appendChild(scroll);
    root.appendChild(screen);

    let refreshing = false;
    async function manualRefresh() {
      if (refreshing) return;
      refreshing = true;
      if (settingsView) settingsView.update();
      await refreshAll();
      await refreshSessions();
      refreshing = false;
      if (settingsView) settingsView.update();
      if (!state.stale) toast('Dados atualizados.', 'success', 'check-circle');
      else toast('Não foi possível falar com a ponte.', 'error', 'alert');
    }

    const kv = (k, vNode, cls = '') => {
      const row = el('div', 'kv');
      row.append(el('span', 'kv-k', k), vNode instanceof Node ? vNode : el('span', 'kv-v ' + cls, vNode));
      return row;
    };
    const cardHead = (iconName, title) => {
      const h = el('div', 'card-head');
      const ic = el('div', 'card-ico');
      ic.appendChild(icon(iconName, 'ic'));
      h.append(ic, el('h2', 'card-title', title));
      return h;
    };

    let notifRefs = null;
    let notifPulseTimer = 0;
    function setNotifBusy(busy) {
      if (!notifRefs) return;
      notifRefs.sw.classList.toggle('is-busy', busy);
      notifRefs.row.classList.toggle('is-busy', busy);
      notifRefs.row.setAttribute('aria-busy', busy ? 'true' : 'false');
    }
    function syncNotif(kind) {
      if (!notifRefs) {
        update();
        return;
      }
      const perm = notifPermissionState();
      const { row, sw, cb, note } = notifRefs;
      setNotifBusy(false);
      cb.checked = state.settings.notifications && perm === 'granted';
      cb.disabled = perm === 'unsupported';
      row.classList.toggle('is-on', cb.checked);
      note.textContent = notifNoteText(perm);
      note.hidden = !note.textContent;
      row.classList.remove('just-on', 'just-off', 'just-denied');
      if (kind === 'on' || kind === 'off' || kind === 'denied') {
        // Reflow para a animação CSS reiniciar mesmo em toggles seguidos.
        void row.offsetWidth;
        row.classList.add(kind === 'on' ? 'just-on' : kind === 'off' ? 'just-off' : 'just-denied');
      }
      window.clearTimeout(notifPulseTimer);
      notifPulseTimer = window.setTimeout(() => {
        row.classList.remove('just-on', 'just-off', 'just-denied');
      }, 900);
    }

    let lastSettingsSig = null;
    function settingsViewSig() {
      const perm = notifPermissionState();
      return [
        state.conn.opencode === false ? 'off' : state.conn.sse === 'open' ? 'on' : 'idle',
        state.stale ? 1 : 0, state.serverName || '', state.lastSyncAt ? relTime(state.lastSyncAt) : '',
        state.ui.installed || isStandalone() ? 1 : 0, state.ui.deferredInstall ? 1 : 0,
        state.settings.notifications ? 1 : 0, perm, refreshing ? 1 : 0,
        state.projectLabel || '', state.server && state.server.version ? state.server.version : '',
      ].join('|');
    }
    function update() {
      renderConnPill(pill);
      const setSig = settingsViewSig();
      if (setSig === lastSettingsSig) {
        syncConnBanner(scroll, { prepend: true });
        return;
      }
      lastSettingsSig = setSig;
      window.clearTimeout(notifPulseTimer);
      notifRefs = null;
      clear(scroll);
      syncConnBanner(scroll);
      const head = el('div', 'page-head');
      head.append(el('h1', 'h1', 'Ajustes'), el('p', 'sub', 'Conexão, notificações e segurança deste app.'));
      scroll.appendChild(head);

      /* Conexão */
      const cConn = el('section', 'card');
      cConn.appendChild(cardHead('wifi', 'Conexão'));
      const list = el('div', 'kv-list');
      const srvName = state.serverName || 'Ponte';
      list.appendChild(kv('Ponte', srvName));
      const op = state.conn.opencode === false ? 'Offline' : state.conn.sse === 'open' ? 'Conectado' : 'Verificando…';
      const opIc = state.conn.opencode === false ? 'x-circle' : state.conn.sse === 'open' ? 'check-circle' : 'clock';
      const opV = el('span', 'kv-v');
      const opSpan = el('span', state.conn.sse === 'open' && state.conn.opencode !== false ? 'ok' : 'warn');
      opSpan.append(icon(opIc, 'ic-xs'), el('span', '', ' ' + op));
      opSpan.style.display = 'inline-flex';
      opSpan.style.alignItems = 'center';
      opSpan.style.gap = '3px';
      opV.appendChild(opSpan);
      if (state.server && state.server.opencode && state.server.opencode.version) opV.append(el('span', 'muted', ` · OpenCode ${state.server.opencode.version}`));
      list.appendChild(kv('OpenCode', opV));
      const live = state.conn.sse === 'open' ? 'Ao vivo' : state.conn.sse === 'reconnecting' ? 'Reconectando…' : state.conn.sse === 'offline' ? 'Sem rede' : 'Desconectado';
      list.appendChild(kv('Tempo real', live));
      if (state.project) {
        const pv = el('span', 'kv-v');
        pv.appendChild(el('span', '', state.project.label || state.projectLabel || 'Oobliterated'));
        if (state.project.directory) {
          pv.appendChild(el('br'));
          const d = el('span', 'muted mono', state.project.directory);
          d.style.fontSize = '11.5px';
          pv.appendChild(d);
        }
        list.appendChild(kv('Projeto', pv));
      }
      list.appendChild(kv('Última sincronização', state.lastSyncAt ? relTime(state.lastSyncAt) : '—'));
      cConn.appendChild(list);
      const act = el('div', 'settings-actions');
      act.style.marginTop = '12px';
      const refreshBtn = el('button', 'btn btn-ghost btn-block');
      refreshBtn.type = 'button';
      refreshBtn.disabled = refreshing;
      if (refreshing) refreshBtn.append(spinner('sm'), el('span', '', 'Atualizando…'));
      else refreshBtn.append(icon('refresh', 'ic-md'), el('span', '', 'Atualizar dados agora'));
      refreshBtn.addEventListener('click', manualRefresh);
      act.appendChild(refreshBtn);
      cConn.appendChild(act);
      scroll.appendChild(cConn);

      /* Notificações */
      const cNotif = el('section', 'card');
      cNotif.appendChild(cardHead('bell', 'Notificações'));
      const perm = notifPermissionState();
      const row = el('div', 'notif-row');
      const mainN = el('div', 'nr-main');
      mainN.append(el('div', 'nr-title', 'Avisar quando precisar de mim'), el('div', 'nr-desc', 'Permissões, formulários e sessões concluídas — mesmo com o app em segundo plano.'));
      const sw = el('label', 'switch');
      const cb = el('input');
      cb.type = 'checkbox';
      cb.checked = state.settings.notifications && perm === 'granted';
      cb.disabled = perm === 'unsupported';
      cb.setAttribute('aria-label', 'Ativar notificações');
      sw.append(cb, el('span', 'track'));
      cb.addEventListener('change', () => toggleNotifications(cb.checked));
      row.append(mainN, sw);
      row.classList.toggle('is-on', cb.checked);
      cNotif.appendChild(row);
      const note = el('p', 'card-desc');
      note.style.marginTop = '11px';
      note.style.marginBottom = '0';
      note.textContent = notifNoteText(perm);
      note.hidden = !note.textContent;
      cNotif.appendChild(note);
      notifRefs = { row, sw, cb, note };
      scroll.appendChild(cNotif);

      /* Aplicativo */
      const cApp = el('section', 'card');
      cApp.appendChild(cardHead('smartphone', 'Aplicativo'));
      const installedNow = state.ui.installed || isStandalone();
      cApp.appendChild(el('p', 'card-desc', installedNow ? 'Este celular já está usando o Oobliterated Remote instalado, em tela cheia.' : 'Instale o Oobliterated Remote na tela inicial para abrir em tela cheia, com ícone próprio e acesso rápido.'));
      if (!installedNow) {
        const installBtn = el('button', 'btn btn-primary btn-block');
        installBtn.type = 'button';
        if (state.ui.deferredInstall) {
          installBtn.append(icon('download', 'ic-md'), el('span', '', 'Instalar app'));
          installBtn.addEventListener('click', async () => {
            const ev = state.ui.deferredInstall;
            state.ui.deferredInstall = null;
            try {
              ev.prompt();
              const choice = await ev.userChoice;
              if (choice && choice.outcome === 'accepted') toast('Instalando o app…', 'success', 'download');
            } catch {}
            if (settingsView) settingsView.update();
          });
        } else {
          installBtn.append(icon('info', 'ic-md'), el('span', '', 'Como instalar'));
          installBtn.addEventListener('click', showInstallHelp);
        }
        cApp.appendChild(installBtn);
      } else {
        const badge = el('div', 'sum-pill green');
        badge.append(icon('check-circle', 'ic-xs'), el('span', '', 'Instalado como app'));
        cApp.appendChild(badge);
      }
      scroll.appendChild(cApp);

      /* Segurança */
      const cSec = el('section', 'card');
      cSec.appendChild(cardHead('shield', 'Segurança e privacidade'));
      cSec.appendChild(el('p', 'card-desc', 'Este app fala apenas com a ponte do seu PC e enxerga somente o projeto Oobliterated. O token de acesso fica guardado só neste navegador.'));
      const disc = el('button', 'btn btn-danger btn-block');
      disc.type = 'button';
      disc.append(icon('logout', 'ic-md'), el('span', '', 'Desconectar este celular'));
      disc.addEventListener('click', doDisconnect);
      cSec.appendChild(disc);
      scroll.appendChild(cSec);

      /* Sobre */
      const cAbout = el('section', 'card');
      const aboutRow = el('div', 'about-card');
      const logo = el('div', 'about-logo');
      const li = el('img');
      li.src = 'icons/icon-192.png';
      li.alt = '';
      logo.appendChild(li);
      const am = el('div');
      am.append(el('div', 'about-name silver-text', 'Oobliterated Remote'), el('div', 'about-sub', `Versão ${APP_VERSION}${state.server && state.server.version ? ' · Ponte ' + state.server.version : ''} · PWA Android`));
      aboutRow.append(logo, am);
      cAbout.appendChild(aboutRow);
      cAbout.appendChild(el('div', 'about-foot', `O OpenCode roda no seu PC (${state.serverName || 'ponte local'}); este app é a janela no seu bolso. Projeto ${state.projectLabel || 'Oobliterated'}.`));
      scroll.appendChild(cAbout);
    }

    const view = {
      update,
      syncNotif,
      setNotifBusy,
      onConn: () => {
        update();
      },
      destroy: () => {},
    };
    update();
    return view;
  }

  /* ============================================================
   * Boot
   * ============================================================ */
  function setNetworkOnline(online) {
    const next = online !== false;
    const changed = state.conn.netOnline !== next;
    state.conn.netOnline = next;
    if (!next) {
      stopSse();
      state.conn.sse = 'offline';
      if (state.token) state.stale = state.bootstrapLoaded ? true : state.stale;
      refreshConnUI();
      return;
    }
    if (changed || state.conn.sse !== 'open') {
      state.conn.sse = 'idle';
      if (state.token) {
        connectSse();
        scheduleFullSync(60);
      }
    }
    refreshConnUI();
  }
  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
      try {
        navigator.serviceWorker.addEventListener('message', (ev) => {
          const data = ev.data || {};
          if (data.type === 'notification-click' && typeof data.url === 'string' && data.url.startsWith('#')) {
            navigate(data.url);
          }
        });
      } catch {}
    });
    navigator.serviceWorker.addEventListener('controllerchange', () => {});
  }
  function setupGlobalEvents() {
    window.addEventListener('online', () => setNetworkOnline(true));
    window.addEventListener('offline', () => setNetworkOnline(false));
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || !overlays.length) return;
      e.preventDefault();
      requestCloseOverlay(overlays[overlays.length - 1]);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        if (!state.token) return;
        if (state.conn.sse !== 'open' && state.conn.netOnline) connectSse();
        if (state.lastSyncAt && Date.now() - state.lastSyncAt > 20000) scheduleFullSync(40);
        if (state.chat && state.route.name === 'chat') scheduleChatDetail(120);
        if (state.route.name === 'home') homeView?.scheduleUpdate?.();
      } else {
        writeCacheNow();
      }
    });
    window.addEventListener('beforeinstallprompt', (e) => {
      try {
        e.preventDefault();
      } catch {}
      state.ui.deferredInstall = e;
      if (settingsView) settingsView.update();
    });
    window.addEventListener('appinstalled', () => {
      state.ui.deferredInstall = null;
      state.ui.installed = true;
      toast('App instalado! Abra pelo ícone na tela inicial.', 'success', 'smartphone');
      if (settingsView) settingsView.update();
    });
    window.addEventListener('pagehide', () => writeCacheNow());
  }

  function boot() {
    loadSettings();
    ensureUiMaps();
    setupGlobalEvents();
    registerServiceWorker();

    if (state.token) {
      const cache = loadCache();
      if (cache && cache.v === 1) applyCache(cache);
      let route = parseHash(location.hash);
      if (route.name === 'pair') {
        route = { name: 'home' };
        try {
          history.replaceState({}, '', '#/');
        } catch {}
      }
      if (route.name === 'chat' && !route.id) route = { name: 'home' };
      state.route = route;
      views.currentKey = null;
      renderCurrentRoute();
      connectSse();
      refreshAll();
    } else {
      const parsed = parseHash(location.hash);
      state.route = { name: 'pair', code: parsed.name === 'pair' ? parsed.code : '' };
      views.currentKey = null;
      renderCurrentRoute();
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

})();
