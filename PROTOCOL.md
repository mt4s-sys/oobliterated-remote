# Oobliterated Remote — Protocolo v1 (Ponte ↔ App)

Contrato entre a **ponte** (`mobile-remote/bridge/`, Node.js) e o **app PWA** (`mobile-remote/app/`, HTML/CSS/JS puro).
Quem implementa a ponte e quem implementa o app seguem ESTE documento. Se algo precisar mudar, avise o Orquestrador antes.

## 1. Visão geral

- **Ponte**: servidor Node.js (zero dependências npm) rodando no PC. Conversa com o servidor local do OpenCode (HTTP + SSE), descobre o serviço sozinho, aplica o escopo do projeto **Oobliterated** e serve o PWA + API própria para o celular.
- **App**: PWA instalável no Android (Chrome → "Instalar app"), mobile-first, escuro, caprichado, marca Oobliterated (O pontilhado prata sobre preto). Fala só com a ponte (mesma origem).
- **Rede**: celular → `http://<IP-do-PC>:8787` (Wi-Fi de casa; Tailscale funciona igual, sem mudança de código).
- **Porta padrão**: `8787`. Host padrão: `0.0.0.0`.

Pastas (cada worker só mexe na sua):
- `mobile-remote/PROTOCOL.md` (este arquivo — não editar)
- `mobile-remote/docs/opencode-openapi.json` (spec real do OpenCode — referência)
- `mobile-remote/bridge/**` → **Builder**
- `mobile-remote/app/**` → **Designer**

Runtime: Node v26 em `C:\Program Files\nodejs\node.exe` (o PATH do shell pode não ter `node`; use o caminho completo ou `$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')`). **Não usar npm** (dependências zero; só módulos nativos do Node: `node:http`, `node:fs`, `node:crypto`, `node:test`, `fetch`, etc.).

## 2. OpenCode no PC (fonte da verdade)

- Serviço em segundo plano: ler `%USERPROFILE%\.local\state\opencode\service-stable.json`:
  ```json
  { "id": "...", "version": "2027.2.21.43", "url": "http://127.0.0.1:31551", "pid": 8508, "password": "..." }
  ```
  (Fallback: env `OOB_OPENCODE_URL` + `OOB_OPENCODE_PASSWORD`, ou `OOB_OPENCODE_SERVICE_FILE`; re-ler o arquivo periodicamente e em falha — o serviço pode reiniciar e trocar de porta.)
- Autenticação: **HTTP Basic** `opencode:<password>` → `Authorization: Basic base64("opencode:"+password)`.
- **NUNCA** enviar a senha do OpenCode, a URL interna ou o service file para o cliente. Só a ponte fala com o OpenCode.
- Endpoints OpenCode usados (todos com Basic auth; ver `docs/opencode-openapi.json`):
  - `GET /api/info` — health (`version`, `pid`, `hostname`).
  - `GET /api/project` — lista projetos `[{ id, canonical, ... }]`.
  - `GET /api/session?project=<projectID>&limit=100[&cursor=...]` — sessões do projeto. `archived=true` filtra arquivadas (testar: sem o param = ativas; `archived=true` = arquivadas).
  - `POST /api/session` — cria: `{ title?, agent?, model?: {id,providerID,variant?}, location: { directory: "<pasta do projeto>" } }` → `{ data: Session }`.
  - `GET /api/session/:id`, `PATCH /api/session/:id` (`{ title?, archived? }`), `DELETE /api/session/:id` (204).
  - `POST /api/session/:id/prompt` — `{ text, delivery?: "steer"|"queue" }` → `{ data: Inbox }`. (`steer` entra na próxima etapa sem esperar o turno acabar; `queue` fica parado até a sessão ociosa. Com a sessão rodando, usar `steer` — é o padrão.)
  - `POST /api/session/:id/interrupt` — para a execução.
  - `POST /api/session/:id/compact` — `{ delivery? }`.
  - `POST /api/session/:id/model` — `{ model: {id, providerID, variant?} }`.
  - `POST /api/session/:id/agent` — `{ agent: "build" }`.
  - `POST /api/session/:id/fork` — `{ before? }` → `{ data: Session }` (nova sessão).
  - `GET /api/session/:id/message?order=desc&limit=N[&cursor=...]` → `{ data: [Message...], cursor: { previous, next } }`.
  - `GET /api/session/:id/permission` → `{ data: [Permission.Request...] }`; `POST /api/session/:id/permission/:requestID/reply` `{ decision: "once"|"always"|"reject", message? }` → 204.
  - `GET /api/session/:id/form` → `{ data: [Form.Info...] }`; `POST /api/session/:id/form/:formID/reply` body `{ answer: <Form.Answer> }` → 204. (Ver schemas `Form.*` na spec.)
  - `GET /api/session/active` → `{ data: { "<sessionID>": { type: "running" } } }`.
  - `GET /api/agent?location[directory]=<pasta>` → `{ data: [Agent.Info...] }` (usar agentes `mode: "primary"` ou `"all"`, não `hidden`).
  - `GET /api/model?location[directory]=<pasta>` → `{ data: [Model.Info...] }` (usar `type === "chat"`; cada item tem `id`, `modelID`, `providerID`, `name`, `variants` etc.; ver spec).
  - `GET /api/event` — SSE: linhas `data: {json}` com `{ id, created, type, location: { directory }, data: {...} }`. Ex.: `session.text.delta`, `session.tool.success`, `permission.asked`, `permission.replied`, `form.created`, `session.idle`, `session.created`, `session.deleted`, `session.renamed`. Também `: heartbeat`.
- Localização: `GET /api/location` mostra o default, mas **não dependa dele**. Em rotas "location-scoped" (agent, model), passar `?location[directory]=<encoded>`.
- Respostas de erro do OpenCode: `{ "_tag": "UnauthorizedError", "message": "..." }` etc.

## 3. Escopo obrigatório (segurança)

- Projeto permitido: pasta canônica `D:\Oobliterated` (padrão = 2 níveis acima da pasta `bridge`; override `OOB_PROJECT_DIR`).
- A ponte resolve o `projectID` permitido consultando `GET /api/project` e comparando `canonical` com a pasta do projeto (case-insensitive, normalizar `\`/`/` e barra final). Se não achar, tenta de novo; **falha fechada** (não libera nada).
- **Toda** sessão retornada ou acessada precisa pertencer a esse `projectID` E, se tiver `location.directory`, esse diretório precisa estar dentro da pasta do projeto. Sessões de outros projetos → **404** (não 403, para não vazar existência). Idem para sessões de outros projetos que apareçam em eventos SSE: **descartar**.
- Nunca aceitar caminhos, comandos, ids de projetos, URLs do OpenCode ou parâmetros arbitrários do cliente. O cliente só manda `sessionID` (validado), texto e escolhas de modelo/agente (validados contra a lista do OpenCode).
- Operações permitidas no OpenCode são só as listadas na seção 5. Nada de shell/FS/pty/config/plugins.

## 4. Autenticação e pareamento (ponte ↔ app)

- Arquivo de dados: `bridge/data/` (override `OOB_DATA_DIR`). `config.json`: `{ "token": "<64 hex>", "autoApprove"?: true, ... }` gerado se não existir.
- Auto-aprovação (`autoApprove: true` no `config.json` ou `OOB_AUTO_APPROVE=1`): a ponte responde `always` (fallback `once`) para cada `permission.asked` das sessões do projeto direto no OpenCode, sem cartão nem notificação no app. Formulários e o botão Recusar continuam vindo do app; varredura em `/api/permission/request` ao reconectar cobre eventos perdidos.
- `pairCode`: 8 caracteres do alfabeto sem ambíguos (`ABCDEFGHJKMNPQRSTUVWXYZ23456789`, formato exibido `XXXX-XXXX`), gerado a cada boot (ou `OOB_PAIR_CODE` para testes). Gravado em `data/pair-code.txt` e impresso no banner do console. Regenerado após cada pareamento bem-sucedido.
- Rotas públicas (sem token): `GET /api/health`, `POST /api/pair`, e os arquivos estáticos do app.
- Rotas `/api/*` (fora as públicas): exigem `Authorization: Bearer <token>`; senão `401 { "error": { "code": "unauthorized", "message": "..." } }`. Comparação em tempo constante.
- `POST /api/pair` body `{ "code": "ABCD-EFGH" }` (aceitar sem hífen/minúsculo): sucesso `{ token, serverName, projectLabel, version }`; código errado `400 { error: { code: "invalid_code" } }`; rate-limit por IP: 5 tentativas/min → `429 { error: { code: "rate_limited" } }`. Token não muda ao parear outro aparelho (mesmo token do PC; pareamento só entrega o token). Código é de uso único: após sucesso, gera novo código (o anterior não vale mais).
- CORS: não emitir cabeçalhos CORS; se requisição tiver `Origin` e ele não bater com o host da requisição (`http://<host-header>`), responder 403. Body JSON máx. 256 KB → 413. Rate-limit geral: 600 req/min/IP → 429.
- Erros sempre JSON: `{ "error": { "code": "...", "message": "..." } }` (mensagens em PT-BR curtas; `code` em inglês snake_case).
- OpenCode indisponível → `503 { error: { code: "opencode_offline", message: "..." } }` nas rotas que dependem dele (a ponte continua de pé, SSE avisa quando voltar).

## 5. API da ponte (consumida pelo app)

Tudo JSON UTF-8; tempos em **epoch ms** (números). Todas as rotas abaixo (exceto health/pair) exigem Bearer.

### 5.1 Health / pareamento
- `GET /api/health` → `{ ok: true, app: "oob-remote", version }` (público, sem dados sensíveis).
- `POST /api/pair` (acima).

### 5.2 Bootstrap
- `GET /api/bootstrap?archived=0|1` →
  ```json
  {
    "server": { "name": "SnyX-PC", "version": "1.0.0", "time": 1798335000000,
                "opencode": { "ok": true, "version": "2027.2.21.43" } },
    "project": { "id": "ad42e0...", "label": "Oobliterated", "directory": "D:\\Oobliterated" },
    "sessions": [ SessionSummary... ],
    "agents": [ { "id": "build", "name": "Build", "description": "...", "mode": "primary" } ],
    "models": [ { "key": "opencode/deepseek-v4.1-flash-free", "id": "deepseek-v4.1-flash-free",
                  "providerID": "opencode", "name": "DeepSeek V4.1 Flash Free",
                  "providerName": "opencode", "variants": ["max", "high", "low"] } ],
    "defaults": { "agent": "build", "model": { "id": "...", "providerID": "...", "variant": "..." } },
    "pending": { "permissions": [ PermissionRequest... ], "forms": [ FormInfo... ] }
  }
  ```
  - `defaults` = agente/modelo padrão (do OpenCode: `GET /api/model/default` ou primeira sessão/agente; se não der, `null`).
  - `pending` agrega pendências de TODAS as sessões permitidas (não só das ativas).
  - `agents`: só primários/all visíveis (`hidden !== true`, `mode !== "subagent"`).
  - `models`: só `type === "chat"`; `key` = `providerID + "/" + id + (variant? ...)` — na dúvida `providerID/id`; `variants` = lista de ids de variantes do modelo (pode ser `[]`).
  - Se o OpenCode estiver offline → 503 `opencode_offline`.

### 5.3 Sessões
`SessionSummary` (normalizado pela ponte):
```json
{
  "id": "ses_...",
  "title": "Orchestrator",
  "parentID": null,
  "agent": "build",
  "model": { "id": "deepseek-v4.1-flash-free", "providerID": "opencode", "variant": "max", "name": "DeepSeek V4.1 Flash Free" },
  "running": false,
  "attention": false,
  "pendingPermissions": 0,
  "pendingForms": 0,
  "outcome": "succeeded",
  "archived": false,
  "cost": 0,
  "tokens": { "input": 0, "output": 0, "reasoning": 0, "cacheRead": 0 },
  "createdAt": 1798333073880,
  "updatedAt": 1798333742606,
  "busyAt": 1798333608389,
  "idleAt": 1798333100723
}
```
- `title`: `session.title` se não vazio; senão primeira mensagem `user` (primeira linha, até 48 chars, reticências); senão `"Nova sessão"`.
- `running`: `true` se `GET /api/session/active` lista a sessão ou heurística `time.busy > time.idle`. `attention` = `pendingPermissions + pendingForms > 0` (atualizar também via eventos `permission.*`/`form.*`).
- `archived`: `time.archived` presente/`> 0`.

Rotas:
- `GET /api/sessions?archived=0|1` → `{ "sessions": [SessionSummary...] }`.
- `POST /api/sessions` body `{ title?, agent?, model?: {id, providerID, variant?}, prompt?: string }` → `201 { "session": SessionSummary }`. Cria sempre com `location: { directory: "<pasta do projeto>" }`; se `prompt` vier, envia em seguida (`delivery` padrão). Validar `agent`/`model` contra a lista permitida.
- `GET /api/sessions/:id` → `{ "session": SessionSummary, "permissions": [...], "forms": [...] }`.
- `PATCH /api/sessions/:id` body `{ title?, archived? }` → `{ "session": SessionSummary }`.
- `DELETE /api/sessions/:id` → `{ "ok": true }`.
- `POST /api/sessions/:id/prompt` body `{ text: string, delivery?: "steer"|"queue" }` → `200 { "ok": true }`. Validar `text` não vazio (trim), máx. 32.000 chars → 400. Sem `delivery` e com a sessão rodando, a ponte envia `delivery:"steer"` (a mensagem entra na próxima etapa; `queue` fica na fila e só aparece no app no turno seguinte).
- `POST /api/sessions/:id/interrupt` → `{ "ok": true }`.
- `POST /api/sessions/:id/compact` body `{ delivery? }` (opcional) → `{ "ok": true }`.
- `POST /api/sessions/:id/model` body `{ model: { id, providerID, variant? } }` → `{ "session": SessionSummary }`.
- `POST /api/sessions/:id/agent` body `{ agent: string }` → `{ "session": SessionSummary }`.
- `POST /api/sessions/:id/fork` body `{ before?: string }` → `201 { "session": SessionSummary }` (a nova sessão; validar que ela também é do projeto).
- `GET /api/sessions/:id/messages?limit=100&cursor=<opaco>` → 
  ```json
  { "messages": [ NormalizedMessage... ], "olderCursor": "opaco|null", "running": false }
  ```
  A ponte busca no OpenCode `order=desc&limit=limit(+cursor)`, **inverte** para ordem cronológica e devolve `olderCursor = cursor.next` da resposta do OpenCode (ou `null`). `limit` padrão 100, máx. 200. Mensagens antigas vêm antes das novas (app faz prepend quando pede `olderCursor`).
- Permissões:
  - `GET /api/sessions/:id/permissions` → `{ "permissions": [PermissionRequest...] }`.
  - `POST /api/sessions/:id/permissions/:requestID/reply` body `{ decision: "once"|"always"|"reject", message?: string }` → `{ "ok": true }`.
- Formulários:
  - `GET /api/sessions/:id/forms` → `{ "forms": [FormInfo...] }`.
  - `POST /api/sessions/:id/forms/:formID/reply` body `{ answer: <Form.Answer> }` → `{ "ok": true }` (repassar `answer` como veio; validar objeto).

`PermissionRequest` (repassar do OpenCode, garantindo campos):
```json
{ "id": "per_...", "sessionID": "ses_...", "action": "shell", "resources": ["git status"],
  "save": ["git status"], "message": "opcional", "metadata": {}, "sessionTitle": "..." }
```
`FormInfo` = objeto `Form.Info` do OpenCode + `sessionTitle` (opcional). Shapes exatos em `docs/opencode-openapi.json` (`Form.*`, `Permission.*`).

### 5.4 Normalização de mensagens (`NormalizedMessage`)

Mensagens do OpenCode (`GET /api/session/:id/message`) têm `type`: `user`, `assistant`, `idle`, e outros (`system`, `shell`, `compaction`, `synthetic`, `skill`, `agent-selected`, `model-selected`, `location-switched`).

```json
{
  "id": "msg_...",
  "type": "user" | "assistant" | "idle" | "notice",
  "createdAt": 1798333655877,
  "completedAt": 1798333668194,
  "text": "só para user/notice",
  "parts": [
    { "type": "reasoning", "text": "...", "done": true },
    { "type": "text", "text": "..." },
    { "type": "tool", "id": "call_...", "name": "bash", "status": "running" | "completed" | "error" | "streaming",
      "input": { }, "output": "texto agregado", "error": "mensagem", "startedAt": 0, "completedAt": 0 }
  ],
  "agent": "build", "model": { "id": "...", "providerID": "...", "variant": "...", "name": "..." },
  "finish": "stop|null", "outcome": "succeeded|failed|interrupted|null",
  "error": { "type": "...", "message": "..." } | null,
  "streaming": false
}
```
Regras:
- `user`: `{ type:"user", text, createdAt }`.
- `assistant`: `parts` na ordem original (`content[]`): `reasoning` → `{type:"reasoning", text}`; `text` → `{type:"text", text}`; `tool` → `{type:"tool", id, name, status, input, output?, error?, startedAt, completedAt?}`. `status` vem de `state.status` (`streaming|running|completed|error`). `output` = concatenar itens `content` do tipo `text` (itens `file` viram `[arquivo: nome]`); truncar em 20.000 chars (`… (saída truncada)`). `error` = `state.error.message` (ou JSON). `streaming` = `true` se a mensagem assistant ainda não tem `time.completed` OU `finish` ausente e a sessão está rodando.
- `idle`: `{ type:"idle", outcome, error, createdAt }`.
- Outros: `system`/`shell`/`compaction` → `{ type:"notice", text: <resumo curto>, createdAt }` (ex.: `type` + texto se houver; não inventar). `synthetic`, `skill`, `agent-selected`, `model-selected`, `location-switched` → **omitir**.

### 5.5 Eventos em tempo real (SSE da ponte)

`GET /api/events` (Bearer; `text/event-stream`; `Cache-Control: no-cache`, `X-Accel-Buffering: no`). Cada evento:
```
data: {"type":"...","data":{...}}

```
Heartbeat `: ping` a cada 15s. A ponte mantém **uma** conexão com `GET /api/event` do OpenCode (reconecta com backoff) e distribui para os clientes do app.

Eventos emitidos pela ponte (o app só precisa destes):
- `{ "type": "hello", "data": { "time": 1798..., "opencode": true|false } }` — ao conectar no SSE.
- `{ "type": "sessions.changed", "data": { "reason": "created|deleted|renamed|archived|updated" } }` — lista de sessões mudou; app refaz `GET /api/sessions` (ou bootstrap) com debounce.
- `{ "type": "session.changed", "data": { "sessionID": "ses_...", "kinds": ["messages","permissions","forms","session"], "running": true, "attention": false } }` — algo mudou nessa sessão; app recarrega o que estiver aberto. Throttle ~200 ms por sessão com trailing edge (streaming gera muitos eventos; não inundar).
- `{ "type": "opencode", "data": { "connected": true|false } }` — link com OpenCode caiu/voltou.
- `{ "type": "ping", "data": { "time": 1798... } }` — a cada 15s.

Mapeamento dos eventos brutos do OpenCode (defensivo — campos podem variar):
- Filtrar por escopo: `location.directory` dentro da pasta do projeto OU `data.sessionID`/`data.session.id`/`data.info.sessionID` de sessão permitida. Eventos de outros projetos: descartar sempre.
- `permission.*` / `form.*` → `session.changed` com `kinds: ["permissions"]` ou `["forms"]`, atualizar contadores/atenção.
- `session.created|deleted|renamed|archived|unarchived|moved|forked` → `sessions.changed` (+ `session.changed` p/ a sessão).
- `session.execution.*`, `session.idle`, `session.step.*`, `session.text.*`, `session.reasoning.*`, `session.tool.*`, `session.inbox.*`, `session.usage.*`, `session.compaction.*`, `session.synthetic`, `session.shell.*` → `session.changed` `kinds:["messages"]` + `running` atualizado.
- Qualquer outro evento com sessionID permitido → `session.changed` `kinds:["session"]` (seguro).
- `server.connected` do OpenCode → `opencode { connected: true }` + `sessions.changed`.
- Se o stream do OpenCode cair → `opencode { connected:false }` e reconectar (1s, 2s, 4s… máx. 15s); ao voltar, `opencode { connected:true }` + `sessions.changed` + `session.changed` para sessões abertas? (basta `sessions.changed`; o app também recarrega mensagens ao reconectar o SSE).

## 6. Estáticos e PWA

- A ponte serve `mobile-remote/app/` na raiz `/` (index.html, app.js, styles.css, manifest.webmanifest, sw.js, icons/*), com MIME corretos e fallback SPA para GET que não seja `/api/*` e não tenha extensão. `sw.js` com `Cache-Control: no-cache`.
- Cabeçalhos: `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, CSP `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'`.
- Manifest: `name: "Oobliterated Remote"`, `short_name: "Oob Remote"`, `display: "standalone"`, `orientation: "portrait"`, `start_url: "/"`, `scope: "/"`, `background_color: "#09090B"`, `theme_color: "#09090B"`, ícones 192 e 512 (`any`) + 512 `maskable` (fundo escuro, O centralizado com margem de segurança).
- Ícones: derivar de `D:\Oobliterated\assets\icon-app.png` (512x512) e `icon-app-1024.png`; gerar `app/icons/icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png` (180). Pode usar PowerShell + `System.Drawing` para redimensionar.
- App funciona offline para o shell (service worker cacheia estáticos versionados; nunca cacheia `/api/*`).

## 7. Requisitos do app (Designer)

**Marca/visual**: preto profundo (#09090B/#0B0B0E), superfícies #131317/#17171C, bordas `rgba(255,255,255,.08)`, texto #F5F5F7 / #9A9AA5, brilho prata (gradiente #FFF→#9EA2AC), logo = "O" pontilhado (usar `icons/icon-512.png`). Verde #34D399 (trabalhando), âmbar #FBBF24 (atenção), vermelho #F87171 (erro), azul #60A5FA (detalhes). Fonte system-ui/Segoe UI/Roboto; mono para código/tools. Celular primeiro (360–430 px), no desktop centralizar um "canvas" de celular (max-width ~480px) com fundo ambiente escuro. Áreas de toque ≥ 44px, safe-area, sem scroll horizontal. Animações sutis (pulso no status, skeleton, entrada de mensagens, bolha "digitando") e respeitar `prefers-reduced-motion`.

**Telas/estados** (todos funcionais contra a API acima):
1. **Pareamento** (sem token): logo com halo animado, nome "Oobliterated Remote", input do código (máscara XXXX-XXXX, maiúsculo), botão Conectar com loading/erro (shake/toast), pré-preenchimento/auto-envio via `#pair=CODIGO` na URL. Dica: "O código aparece no terminal do PC". Se 401 no meio do uso → volta pro pareamento com aviso.
2. **Sessões** (home): app bar com logo, nome, pílula de conexão (online/offline), engrenagem; busca; chips de filtro (Todas / Trabalhando / Atenção / Arquivadas); cartões de sessão com status (pulsando quando rodando; âmbar quando atenção com contagem de permissões/formulários; cinza ociosa; selo "sub" se `parentID`), título, modelo/agente, tempo relativo, custo/tokens discretos; estado vazio bonito; botão "+ Nova sessão"; atualização automática via SSE e ao voltar pro app; erro/offline com "Tentar de novo" e dados em cache (localStorage) com aviso "dados desatualizados".
3. **Nova sessão** (bottom sheet): título opcional, escolha de agente (chips/cartões), escolha de modelo (lista com busca, agrupada por provider, marca o atual), mensagem inicial opcional, botão Criar → cria e abre o chat (se tinha mensagem, envia).
4. **Chat**: topo com voltar, título, subtítulo (modelo • status), menu ⋮ (Trocar modelo, Trocar agente, Renomear, Compactar contexto, Bifurcar, Arquivar/Restaurar, Apagar com confirmação, info de custo/tokens). Lista de mensagens: usuário à direita (bolha clara prata com texto escuro), assistente à esquerda com markdown seguro (parágrafos, **negrito**, *itálico*, `código`, blocos ``` com copiar, listas, títulos, citações, links http/https com target _blank rel noopener; escapar todo HTML); bloco "Raciocínio" recolhível; cartões de ferramenta recolhíveis (ícone por tipo, nome, spinner/check/erro, duração, entrada JSON e saída em mono com rolagem); avisos discretos; mensagens idle com erro; streaming ao vivo (re-fetch debounced em `session.changed` + cursor/digitação), "Pensando…" quando rodando sem texto, botão "Carregar mais antigas" (olderCursor), botão "ir para o fim" quando rolou pra cima; auto-scroll só se perto do fim. Composer fixo: textarea auto-crescente, enviar (quando rodando, envia com `delivery:"steer"`), botão Parar (chama interrupt) visível quando rodando. Cartões de **permissão** pendentes acima do composer: ação + recursos, botões "Permitir uma vez" / "Sempre" / "Recusar" (com loading e erro). Cartões de **formulário** pendentes: renderizar campos string/number/integer/boolean/multiselect/external e enviar `Form.Answer` conforme schema (ver `Form.*` na spec; testar o mapeamento). Vibração curta (`navigator.vibrate`) ao chegar permissão.
5. **Atividade**: central com todas as pendências (permissões e formulários de todas as sessões) com ações diretas e link pro chat; badge numérico na navegação.
6. **Ajustes**: cartão do PC (nome, projeto Oobliterated, caminho, versão, status OpenCode), botão "Instalar app" (beforeinstallprompt quando disponível) com instrução manual (Chrome ⋮ → "Adicionar à tela inicial"), alternar notificações (pede permissão; notifica via service worker quando `document.hidden` e chegar permissão ou uma sessão que estava rodando ficar ociosa — usar `registration.showNotification`), "Desconectar este celular" (limpa token), informações.
7. **Navegação**: barra inferior (Sessões, Atividade com badge, Ajustes) nas telas raiz; no chat a barra some e fica o composer. Roteamento por hash (`#/`, `#/s/<id>`, `#/activity`, `#/settings`) com botão voltar do Android funcionando. SSE com reconexão e backoff; banner "Reconectando…" quando cair; refetch completo ao reconectar/voltar para o app.

**Proibições**: sem frameworks/CDN/fontes externas (tem que funcionar offline na LAN); sem `innerHTML` com dados da API sem escapar (usar DOM/escape); sem dependências npm/build step; JS puro (ES2022+) em `app/app.js`, CSS em `app/styles.css`, `index.html` mínimo. `node --check` precisa passar em `app.js` e `sw.js`.

## 8. Critérios de aceite / testes

Builder:
- `bridge/test/bridge.test.mjs` (rodar com `node --test`): usa `mock-opencode.mjs` (mock com sessões do projeto e de fora, permissões, formulário, SSE). Cobrir: health público; 401 sem token; pareamento (código errado/rate-limit/sucesso/uso único); bootstrap (escopo, agents, models, defaults, pending); sessão de fora → 404 em TODAS as rotas de sessão; criar/listar/renomear/arquivar/apagar; prompt (validação, delivery); interrupt/compact/model/agent/fork; normalização de mensagens (user/assistant/tools/reasoning/idle/streaming/truncamento); permissions/forms; SSE (eventos permitidos chegam, de fora não; throttle; hello/ping); estáticos + CSP; Origin cruzada → 403; body grande → 413.
- `bridge/test/live-smoke.mjs` (script standalone): sobe a ponte numa porta efêmera + data dir temporário contra o OpenCode **real**; cria sessão scratch no projeto, manda prompt curto ("Responda apenas: ok") e espera ficar ociosa via SSE/mensagens, confere que a resposta normalizada apareceu; testa rename, archive/unarchive, interrupt (se ainda estiver rodando), fork, apagar; valida que sessão de outro projeto (se existir) dá 404; limpa tudo (apaga sessões scratch) e sai com código 0. Se o OpenCode estiver offline, sai com código 0 avisando SKIP. Timeout total ~150s.
- `bridge/test/verify.mjs` (opcional, orquestra: testes unit + auditoria estática do app).

Designer:
- `app/test/static-check.test.mjs` (rodar com `node --test`): manifest válido e ícones existem/dimensões corretas; index referencia manifest/sw/styles/app.js/icons; nenhuma URL externa em html/css/js; `node --check` em app.js e sw.js; presença das telas/strings-chave e dos endpoints do protocolo; CSP não quebra o app.

## 9. Scripts/entrega (Orquestrador + Builder)
- `mobile-remote/start-remote.cmd` (abre a ponte com `node`), `mobile-remote/bridge/start-remote.ps1` (idem, com banner), `mobile-remote/install-autostart.ps1` (atalho na pasta Startup do usuário), `mobile-remote/README.md` (guia PT-BR: como iniciar, parear, instalar no Android, firewall, autostart, Tailscale opcional, segurança, testes).
- Ao subir, a ponte imprime banner com: projeto/escopo, status do OpenCode, URLs (localhost + IPs de LAN), **código de pareamento** e instrução "Abra no Chrome do celular: http://<ip>:8787".
