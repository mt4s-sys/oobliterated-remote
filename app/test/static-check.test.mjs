// Verificações estáticas do app PWA (sem dependências; node --test app/test/static-check.test.mjs)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(here, '..');
const read = (rel) => fs.readFileSync(path.join(APP_DIR, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(APP_DIR, rel));

const html = read('index.html');
const css = read('styles.css');
const js = read('app.js');
const sw = read('sw.js');
const manifestRaw = read('manifest.webmanifest');
const manifest = JSON.parse(manifestRaw);

function pngSize(file) {
  const buf = fs.readFileSync(path.join(APP_DIR, file));
  assert.equal(buf.toString('hex', 0, 8), '89504e470d0a1a0a', `${file} não é PNG`);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), length: buf.length };
}

test('arquivos essenciais do PWA existem e não estão vazios', () => {
  for (const f of ['index.html', 'styles.css', 'app.js', 'sw.js', 'manifest.webmanifest']) {
    assert.ok(exists(f), `falta ${f}`);
    assert.ok(read(f).trim().length > 100, `${f} suspeito de estar vazio`);
  }
});

test('index.html: CSP-friendly (sem script/style inline, sem handlers on*)', () => {
  assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), 'script inline encontrado');
  assert.ok(!/<script[^>]*>[\s\S]*?<\/script\s*>/i.test(html.replace(/<script src="app\.js" defer><\/script>/g, '')), 'script com corpo inline');
  assert.ok(!/\son[a-z]+\s*=\s*["']/i.test(html), 'handler inline on* encontrado');
  assert.ok(!/javascript:/i.test(html), 'URL javascript: encontrada');
  assert.ok(!/<style[\s>]/i.test(html), 'tag <style> inline encontrada');
  assert.ok(!/\sstyle\s*=\s*["']/i.test(html), 'style inline encontrado no HTML');
  assert.ok(html.includes('<script src="app.js" defer></script>'), 'script do app ausente');
  assert.ok(html.includes('rel="stylesheet" href="styles.css"'), 'stylesheet ausente');
});

test('index.html: meta tags de PWA/Android e vínculo com o manifest', () => {
  assert.match(html, /<meta\s+name="viewport"[^>]*width=device-width/);
  assert.match(html, /rel="manifest"\s+href="manifest\.webmanifest"/);
  assert.match(html, /name="theme-color"\s+content="#09090B"/i);
  assert.match(html, /name="mobile-web-app-capable"\s+content="yes"/);
  assert.match(html, /rel="apple-touch-icon"\s+href="icons\/apple-touch-icon\.png"/);
  assert.match(html, /<html lang="pt-BR">/);
});

test('manifest: instalável, pt-BR, ícones existem e têm o tamanho declarado', () => {
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.background_color.toUpperCase(), '#09090B');
  assert.equal(manifest.theme_color.toUpperCase(), '#09090B');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  assert.ok(manifest.name && manifest.short_name);
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3);
  let has192 = false;
  let has512 = false;
  let hasMaskable = false;
  for (const icon of manifest.icons) {
    assert.ok(exists(icon.src), `ícone ausente: ${icon.src}`);
    const dims = pngSize(icon.src);
    const [w, h] = icon.sizes.split('x').map(Number);
    assert.equal(dims.width, w, `${icon.src} largura`);
    assert.equal(dims.height, h, `${icon.src} altura`);
    if (icon.sizes === '192x192') has192 = true;
    if (icon.sizes === '512x512' && (icon.purpose || 'any').includes('any')) has512 = true;
    if ((icon.purpose || '').includes('maskable') && Math.max(w, h) >= 512) hasMaskable = true;
  }
  assert.ok(has192, 'falta ícone 192');
  assert.ok(has512, 'falta ícone 512');
  assert.ok(hasMaskable, 'falta ícone maskable 512');
  for (const extra of ['icons/apple-touch-icon.png', 'icons/badge-96.png']) {
    assert.ok(exists(extra), `falta ${extra}`);
    const d = pngSize(extra);
    assert.ok(d.width === d.height && d.width >= 96);
  }
});

test('service worker: cacheia o shell, nunca a API, e trata notificationclick', () => {
  const assetList = sw.slice(sw.indexOf('const ASSETS'), sw.indexOf('];', sw.indexOf('const ASSETS')));
  for (const f of ['/', '/index.html', '/styles.css', '/app.js', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png']) {
    assert.ok(assetList.includes(`'${f}'`), `sw não cacheia ${f}`);
  }
  assert.match(sw, /url\.pathname\.startsWith\('\/api\/'\)/, 'sw deve ignorar /api/');
  assert.ok(!/cache\.put\([^)]*\/api/i.test(sw), 'sw não pode cachear /api');
  assert.match(sw, /addEventListener\('notificationclick'/, 'sw deve tratar clique em notificação');
  assert.match(sw, /addEventListener\('push'|showNotification|notificationclick/);
  assert.ok(!/\bimportScripts\b/.test(sw));
});

test('app.js: só fala com a própria origem e cobre todas as rotas do protocolo', () => {
  const endpoints = [
    '/api/pair',
    '/api/bootstrap?archived=0',
    '/api/sessions?archived=0',
    '/api/sessions?archived=1',
    '/messages?limit=100',
    '/permissions/${encodeId(perm.id)}/reply',
    '/forms/${encodeId(form.id)}/reply',
    "'/api/sessions'",
    '/api/events',
  ];
  for (const ep of endpoints) assert.ok(js.includes(ep), `endpoint não usado: ${ep}`);
  assert.ok(js.includes('/api/sessions/${encodeId(sid)}') || js.includes('/api/sessions/${encodeId(sessionId)}'), 'faltam rotas de sessão');
  assert.ok(js.includes('/prompt`') || js.includes('/prompt\''), 'prompt ausente');
  assert.ok(js.includes('/interrupt`'), 'interrupt ausente');
  assert.ok(js.includes('/compact`'), 'compact ausente');
  assert.ok(js.includes('/fork`'), 'fork ausente');
  assert.ok(js.includes('/model`'), 'model ausente');
  assert.ok(js.includes('/agent`'), 'agent ausente');
  // Nenhuma URL externa hardcoded em fetch/EventSource
  assert.ok(!/fetch\(\s*['"]https?:/i.test(js), 'fetch externo encontrado');
  assert.ok(!/\bEventSource\b/.test(js), 'usar fetch+SSE com Bearer, não EventSource');
  assert.ok(js.includes('Authorization'), 'faltou header Authorization');
  assert.ok(js.includes('text/event-stream'), 'faltou Accept do SSE');
  assert.ok(js.includes('delivery'), 'faltou delivery (steer)');
  assert.ok(js.includes("'steer'"), 'faltou delivery steer');
  assert.ok(!js.includes("'queue'"), 'não usar delivery queue: mensagens com a sessão rodando vão como steer');
});

test('segurança: sem innerHTML/eval/document.write no app', () => {
  const code = js + '\n' + sw;
  assert.ok(!/\.innerHTML\b/.test(code), 'innerHTML proibido (XSS)');
  assert.ok(!/\.outerHTML\b/.test(code), 'outerHTML proibido');
  assert.ok(!/insertAdjacentHTML/.test(code), 'insertAdjacentHTML proibido');
  assert.ok(!/\beval\s*\(/.test(code), 'eval proibido');
  assert.ok(!/new Function\s*\(/.test(code), 'new Function proibido');
  assert.ok(!/document\.write\s*\(/.test(code), 'document.write proibido');
  // URLs de links do markdown passam por filtro de esquema
  assert.ok(js.includes("'http:'") && js.includes("'https:'") && js.includes("'mailto:'"), 'filtro de URL do markdown ausente');
  assert.ok(js.includes("target', '_blank'") || js.includes("target: '_blank'"), 'links externos devem abrir com noopener');
  assert.ok(js.includes('noopener'));
});

test('marca Oobliterated: preto #09090B e prata, canvas de celular no desktop', () => {
  assert.match(css, /--bg:\s*#09090b/i);
  assert.match(css, /--silver:/i);
  assert.match(css, /max-width:\s*480px/);
  assert.match(css, /border-radius:\s*46px/);
  assert.match(css, /prefers-reduced-motion/);
  assert.ok(!/https?:\/\//i.test(css), 'CSS não deve depender de recursos externos');
  assert.ok(!/@import\b/.test(css));
  assert.ok(!/url\(\s*['"]?https?:/i.test(css));
  assert.ok(html.includes('i-send') && html.includes('i-stop') && html.includes('i-shield'));
});

test('CSS balanceado (chaves) e classes essenciais presentes', () => {
  const opens = (css.match(/{/g) || []).length;
  const closes = (css.match(/}/g) || []).length;
  assert.equal(opens, closes, 'chaves desbalanceadas no CSS');
  for (const cls of ['.session-card', '.perm-card', '.form-card', '.tool', '.reason', '.code-card', '.pair-card', '.sheet-panel', '.toast', '.nav-item', '.switch']) {
    assert.ok(css.includes(cls), `classe ${cls} ausente no CSS`);
  }
});

test('JS: elementos obrigatórios do contrato visual existem no código', () => {
  for (const s of ['Permitir uma vez', 'Sempre', 'Recusar', 'Enviar respostas', 'Tempo real', 'OpenCode', 'Parear', 'Conectar', 'Nova sessão', 'Notificações']) {
    assert.ok(js.includes(s), `texto essencial ausente: ${s}`);
  }
  // chaves de storage próprias e versão
  assert.ok(js.includes("'oob.token.v1'"));
  assert.ok(js.includes('Notification'));
});

test('o pedido pro Oobliterated fica no PC (README/AGENTS.md), não dentro do app', () => {
  const promptHead = 'Eu não consegui conectar no Oobliterated Remote.';
  assert.ok(!js.includes(promptHead) && !js.includes('buildAgentHelpCard'), 'app.js não deve embutir o pedido');
  assert.ok(!sw.includes(promptHead), 'sw.js não deve embutir o pedido');
  assert.ok(!css.includes('.agent-help') && !css.includes('.pair-help'), 'styles.css não deve ter estilos do cartão');
  const repoRoot = path.resolve(APP_DIR, '..');
  const agentsMd = fs.readFileSync(path.join(repoRoot, 'AGENTS.md'), 'utf8');
  const readme = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');
  assert.ok(agentsMd.includes(promptHead) && agentsMd.includes('## Resposta final ao usuário'), 'AGENTS.md sem o roteiro/resposta final');
  assert.ok(readme.includes(promptHead) && readme.includes('## Não conseguiu conectar?'), 'README sem a seção do pedido');
});

test('notificações: ativação animada sem reconstruir a tela (switch + pulso/brilho)', () => {
  for (const token of ['syncNotif', 'setNotifBusy', 'just-on', 'just-off', 'just-denied']) {
    assert.ok(js.includes(token), `app.js sem o estado de animação: ${token}`);
  }
  for (const token of ['switchOnPulse', 'switchOffSettle', 'switchBusy', 'knobSettle', 'notifTitleGlow', 'notifDenyShake', '.notif-row.is-on']) {
    assert.ok(css.includes(token), `styles.css sem a animação: ${token}`);
  }
  assert.ok(js.includes('settingsView.syncNotif(kind)') && js.includes('settingsView.setNotifBusy(true)'), 'toggleNotifications deve atualizar o switch no lugar');
});

test('APK: notificações nativas via bridge JS (WebView não tem Notification)', () => {
  const root = path.resolve(APP_DIR, '..', 'android');
  const java = fs.readFileSync(path.join(root, 'src', 'com', 'oobliterated', 'remote', 'MainActivity.java'), 'utf8');
  const manifest = fs.readFileSync(path.join(root, 'AndroidManifest.xml'), 'utf8');
  for (const t of ['addJavascriptInterface(new NativeBridge(), "OobNative")', 'notificationsAvailable', 'POST_NOTIFICATIONS', 'deliverNativeNotifPermission', 'postNativeNotification', 'onRequestPermissionsResult']) {
    assert.ok(java.includes(t), 'MainActivity sem a bridge de notificações: ' + t);
  }
  assert.ok(manifest.includes('android.permission.POST_NOTIFICATIONS'), 'manifesto sem POST_NOTIFICATIONS');
  for (const t of ['nativeNotifBridge', '__oobNativeNotifPermission', '__oobNativeResume', 'requestNotifPermission']) {
    assert.ok(js.includes(t), 'app.js sem suporte à bridge nativa: ' + t);
  }
  assert.ok(!/notifPermissionState\(\)[\s\S]{0,80}Notification\.permission/.test(js.replace(/try \{\s*return Notification\.permission;[\s\S]{0,40}\}/, '')), 'permissão não pode depender só de Notification');
});

test('sprite SVG: todos os ícones usados no JS existem no HTML', () => {
  const symbols = new Set([...html.matchAll(/<symbol\s+id="i-([a-z0-9-]+)"/g)].map((m) => m[1]));
  const used = new Set();
  for (const m of js.matchAll(/\bicon\('([a-z0-9-]+)'/g)) used.add(m[1]);
  for (const m of js.matchAll(/append\(icon\('([a-z0-9-]+)'|icon\('([a-z0-9-]+)'/g)) {
    if (m[1]) used.add(m[1]);
    if (m[2]) used.add(m[2]);
  }
  for (const m of js.matchAll(/\[\s*'([a-z0-9-]+)',\s*'[^']*'\s*\]/g)) {
    // pares de features/sugestões
  }
  const extraUsed = ['zap', 'shield', 'lock', 'search', 'sparkles', 'list', 'info', 'clock', 'download', 'smartphone', 'bell', 'log-out', 'terminal', 'file', 'pencil', 'globe', 'trash', 'wrench', 'folder', 'message'];
  for (const e of extraUsed) used.add(e.replace('-', ''));
  // remove falsos positivos: nomes que são só ícones existentes
  const missing = [...used].filter((n) => !symbols.has(n) && !n.startsWith('ic'));
  // ícones citados em listas de features ('zap' etc.) precisam existir
  assert.deepEqual(missing, [], `ícones sem símbolo: ${missing.join(', ')}`);
});
