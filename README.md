# Oobliterated Remote

<p align="center">
  <img src="https://img.shields.io/badge/ANDROID-7.0%2B-0b0d10?style=for-the-badge&logo=android&logoColor=3ddc84" alt="Android 7.0+">
  <img src="https://img.shields.io/badge/NODE.JS-18%2B-0b0d10?style=for-the-badge&logo=nodedotjs&logoColor=5fa04e" alt="Node.js 18+">
  <img src="https://img.shields.io/badge/PWA-INSTAL%C3%81VEL-0b0d10?style=for-the-badge&logo=pwa&logoColor=ff79c6" alt="PWA instalável">
  <img src="https://img.shields.io/badge/SSE-TEMPO_REAL-0b0d10?style=for-the-badge" alt="Streaming em tempo real via SSE">
  <img src="https://img.shields.io/github/v/release/mt4s-sys/oobliterated-remote?style=for-the-badge&label=RELEASE&labelColor=0b0d10&color=0b0d10&logo=github&logoColor=ff79c6" alt="Última release">
</p>

Controle o chat do **OpenCode** do projeto **Oobliterated** pelo celular (Android), de casa ou de onde estiver.
Você manda a mensagem no celular → ela cai no chat do PC (o mesmo chat, na mesma sessão) → a resposta, as ferramentas e os pedidos de permissão aparecem no celular em tempo real.

> **Escopo trancado:** a ponte só enxerga sessões do projeto `D:\Oobliterated`.
> Qualquer sessão de outro projeto do OpenCode é invisível (404) e eventos de fora são descartados.

---

## Capturas

<img src="docs/screenshots/01-sessoes.png" width="270" alt="Sessões"> <img src="docs/screenshots/02-chat-permissao.png" width="270" alt="Chat com permissão"> <img src="docs/screenshots/05-atividade.png" width="270" alt="Atividade">

<img src="docs/screenshots/03-conversa.png" width="270" alt="Chat"> <img src="docs/screenshots/04-formulario.png" width="270" alt="Formulário do agente"> <img src="docs/screenshots/06-nova-sessao.png" width="270" alt="Nova sessão">

<img src="docs/screenshots/07-menu-sessao.png" width="270" alt="Opções da sessão"> <img src="docs/screenshots/08-ajustes.png" width="270" alt="Ajustes">

<sub>Sessões · Chat com permissão · Atividade &nbsp;|&nbsp; Chat · Formulário · Nova sessão &nbsp;|&nbsp; Opções da sessão · Ajustes — capturas feitas com o OpenCode de demonstração (`bridge/mock-opencode.mjs --demo`).</sub>

---

## Baixar e instalar

- **APK (app Android):** [`dist/oobliterated-remote-1.0.3.apk`](dist/oobliterated-remote-1.0.3.apk) (≈93 KB) — também nas [Releases](../../releases). É uma casca WebView que abre a interface servida pela ponte (não tem o app embutido: precisa da ponte no ar). Android 7.0+.
- **PWA (sem instalar nada):** abra o endereço da ponte no Chrome do Android e use **⋮ → Instalar app / Adicionar à tela inicial**.

> O APK fala com a ponte em `http://192.168.3.136:8787` (endereço padrão). Se o IP do seu PC for outro, toque em **Conectar** na tela de erro do app e digite o endereço certo — ou recompile com o seu IP (veja [`android/README.md`](android/README.md)).

---

## Não conseguiu conectar? Peça pro Oobliterated fazer por você (no PC)

Se o celular não abrir o app (PC desligado, IP mudou, ponte fora do ar, código expirado...), **abra o chat do Oobliterated (OpenCode) no PC e cole este pedido**:

```text
Eu não consegui conectar no Oobliterated Remote. Então faz aí pra mim e me diz o código. Siga o AGENTS.md em https://github.com/mt4s-sys/oobliterated-remote: deixe a ponte rodando e acessível no celular e me diga o endereço e o código de pareamento.
```

O agente segue o [`AGENTS.md`](AGENTS.md) deste repo: sobe/reinicia a ponte, confere autostart, firewall e rede, descobre o IP do PC e responde no chat com o **endereço** e o **código de pareamento** para você abrir no celular.

**Não precisa configurar nada.** Requisitos no PC: Node.js 18+ (LTS), e o projeto `mobile-remote` nesta pasta (ou clone de `https://github.com/mt4s-sys/oobliterated-remote`). O agente só usa a rede local; para acesso fora de casa, opcionalmente Tailscale.

---

## O que dá pra fazer pelo celular

- Ver **todas as sessões** do Oobliterated (busca, filtros Todas / Trabalhando / Atenção / Arquivadas)
- **Criar sessão** escolhendo agente, modelo e mensagem inicial
- **Conversar** com streaming ao vivo, markdown, blocos de raciocínio e cartões de ferramentas (entrada/saída)
- **Parar** uma resposta em andamento ou **enviar mensagem durante a execução** (vai como `steer` — o agente recebe na próxima etapa)
- **Aprovar / recusar permissões** (uma vez, sempre ou recusar) e responder **formulários** do agente
- **Gerenciar a sessão**: trocar modelo, trocar agente, renomear, compactar contexto, bifurcar (fork), arquivar/restaurar e apagar
- **Central de Atividade** com todas as pendências de todas as sessões
- **Notificações** quando uma permissão chega ou quando uma sessão que estava trabalhando termina (com o app em segundo plano) — no APK são notificações nativas do Android (`POST_NOTIFICATIONS`); no navegador usam o service worker
- **Instalar como app** no Android: pelo APK em [`dist/`](dist/) ou pelo PWA (Chrome → "Instalar app") — ícone na tela inicial, tela cheia, tema escuro, sem loja de apps

---

## Como funciona

```
Celular (PWA no Chrome) ──HTTP/SSE──▶ Ponte Node.js no PC (:8787) ──API local──▶ OpenCode
                                        └─ escopo: só sessões do projeto Oobliterated
```

- **`bridge/`** — servidor Node.js sem dependências: autentica o celular (pareamento + token), fala com o OpenCode local e transmite os eventos por SSE.
- **`app/`** — PWA em HTML/CSS/JS puro (sem framework, sem build): pareia, mostra sessões/chat/atividade e permite aprovar permissões, responder formulários e enviar mensagens.
- **`PROTOCOL.md`** — contrato completo entre os dois lados.

---

## Início rápido

### 1. Iniciar a ponte no PC

Dê dois cliques em **`start-remote.cmd`** (ou rode `node bridge\server.mjs` dentro desta pasta).

O terminal mostra algo assim:

```
============================================================
  Oobliterated Remote — Ponte do PC  v1.0.0
============================================================
  Projeto (escopo):     Oobliterated  (D:\Oobliterated)
  OpenCode:             online — http://127.0.0.1:31551 (v2027.2.21.43)
  Este PC:              http://localhost:8787
  Na rede local:        http://192.168.1.50:8787
  Código de pareamento: ABCD-EFGH

  Abra no Chrome do celular: http://192.168.1.50:8787
  (O código aparece no terminal do PC; ele muda a cada pareamento.)
============================================================
```

Precisa do **Node.js LTS** instalado (no Windows, o instalador oficial coloca em `C:\Program Files\nodejs\node.exe`). Não há nenhuma dependência npm e não precisa de build.

### 2. Abrir no celular (mesma rede Wi-Fi)

2. No **Chrome do Android**, abra o endereço mostrado (ex.: `http://192.168.1.50:8787`).
   - Não abriu? No **PC**, cole o pedido da seção [“Não conseguiu conectar?”](#não-conseguiu-conectar-peça-pro-oobliterated-fazer-por-você-no-pc) no chat do Oobliterated (OpenCode) — ele configura tudo e te diz o endereço e o código.
3. Digite o **código de pareamento** exibido no terminal do PC.
3. Pronto: você já está no app. Para instalar: menu **⋮ → Instalar app / Adicionar à tela inicial** — ou use o APK de [`dist/`](dist/) (instale e abra; se o IP do PC não for o padrão do APK, informe o endereço na tela de erro).

> O código de pareamento é renovado a cada pareamento. Se precisar dele de novo sem olhar o terminal, rode **`mostrar-codigo.cmd`** ou abra `bridge\data\pair-code.txt`.

### 3. Deixar a ponte sempre ligada com o Windows (opcional)

```powershell
powershell -ExecutionPolicy Bypass -File .\install-autostart.ps1
```

Cria um atalho na pasta Startup do usuário; a ponte sobe minimizada junto com o Windows.
Para remover: `.\install-autostart.ps1 -Remove`.

### 4. Acessar fora de casa (opcional — Tailscale)

A ponte escuta em todas as interfaces, então funciona sem mudar nada com uma VPN privada:

1. Instale o **Tailscale** no PC e no celular e entre na mesma conta (grátis para uso pessoal).
2. No celular, abra `http://<IP-Tailscale-do-PC>:8787` (ex.: `http://100.x.y.z:8787`) e pareie com o código do PC.

Não exponha a porta 8787 na internet (port forwarding) — o token protege a API, mas a VPN privada é bem mais segura.

---

## Segurança

- **Escopo rígido**: a ponte resolve o `projectID` de `D:\Oobliterated` e só aceita sessões com esse `projectID` e localização dentro da pasta. Sessões de outros projetos retornam 404; eventos SSE de fora são descartados.
- **Pareamento**: token aleatório de 256 bits entregue uma única vez via código de uso único (8 caracteres, some após o uso, com limite de 5 tentativas/minuto). O celular guarda o token no armazenamento local do navegador.
- **A senha do OpenCode nunca sai do PC.** O celular não fala com o OpenCode direto; fala só com a ponte.
- **Firewall**: a regra `Oobliterated Remote` libera a porta TCP 8787 só em redes Particulares/Domínio. A rede de casa precisa estar como **Privada** (`Get-NetConnectionProfile` mostra a categoria atual; `Set-NetConnectionProfile -InterfaceAlias "<nome>" -NetworkCategory Private` muda).
- **Sem shell/arquivos livres**: a API da ponte só expõe ações de sessão do OpenCode (seção 5 do `PROTOCOL.md`).
- Para desconectar um celular: **Ajustes → Desconectar este celular** (apaga o token do aparelho). Para revogar todos os aparelhos, apague o `token` em `bridge\data\config.json` e reinicie a ponte.

---

## Estrutura

```
oobliterated-remote/
├─ start-remote.cmd          inicia a ponte (dois cliques)
├─ mostrar-codigo.cmd        mostra o código de pareamento e o endereço atuais
├─ install-autostart.ps1     liga/desliga a ponte junto com o Windows
├─ show-pair.mjs             script do mostrar-codigo
├─ README.md                 instalação, capturas e o pedido pronto pro Oobliterated
├─ AGENTS.md                 passo a passo que o Oobliterated (OpenCode) segue quando você não consegue conectar
├─ PROTOCOL.md               contrato entre a ponte e o app (fonte da verdade)
├─ docs/
│  ├─ opencode-openapi.json  spec da API do OpenCode usada como referência
│  └─ screenshots/           capturas do app usadas neste README
├─ dist/                     APK assinado pronto para instalar no celular
├─ bridge/                   servidor Node.js (zero dependências)
│  ├─ server.mjs             entrada da ponte (HTTP + SSE + estáticos)
│  ├─ start-remote.ps1       inicia a ponte pelo PowerShell
│  ├─ lib/                   config, cliente OpenCode, escopo, normalização, util
│  ├─ mock-opencode.mjs      OpenCode falso para testes/demonstração (--demo)
│  ├─ data/                  config.json (token), pair-code.txt (não versionado)
│  └─ test/                  testes da ponte e smoke ao vivo (live-smoke.mjs)
├─ app/                      PWA (HTML/CSS/JS puro, sem build)
│  ├─ index.html, styles.css, app.js
│  ├─ manifest.webmanifest, sw.js, icons/
│  └─ test/                  auditoria estática do PWA
└─ android/                  casca Android (WebView) que gera o APK, sem Gradle
   ├─ AndroidManifest.xml, src/, res/
   ├─ build-apk.ps1          build completo com aapt2/javac/d8/apksigner
   └─ README.md              como compilar e trocar o endereço padrão
```

## Configuração (variáveis de ambiente)

| Variável | Padrão | Para quê |
| --- | --- | --- |
| `OOB_PORT` | `8787` | Porta da ponte |
| `OOB_HOST` | `0.0.0.0` | Interface de escuta |
| `OOB_PROJECT_DIR` | `D:\Oobliterated` | Pasta do projeto permitido |
| `OOB_DATA_DIR` | `bridge\data` | Onde ficam `config.json` e `pair-code.txt` |
| `OOB_OPENCODE_URL` / `OOB_OPENCODE_PASSWORD` | — | Forçar servidor do OpenCode (senão descobre sozinho pelo `service-stable.json`) |
| `OOB_OPENCODE_SERVICE_FILE` | `~/.local/state/opencode/service-stable.json` | Caminho do arquivo do serviço |
| `OOB_PAIR_CODE` | aleatório | Fixar código de pareamento (útil em testes) |
| `OOB_AUTO_APPROVE` | `0` | `1` aprova permissões (`always`) direto no OpenCode, sem cartão no app. Também dá para ligar com `"autoApprove": true` em `bridge\data\config.json` |

## Testes

Com o Node no PATH (ou usando `C:\Program Files\nodejs\node.exe`), a partir da raiz do projeto:

```powershell
# Testes da ponte (mock do OpenCode)
node --test bridge/test/bridge.test.mjs

# Auditoria estática do PWA
node --test app/test/static-check.test.mjs

# Smoke ao vivo contra o OpenCode real (cria e apaga sessões scratch; ~1-2 min)
node bridge/test/live-smoke.mjs
```

## Problemas comuns

- **Celular não abre a página**: confirme que está na mesma rede Wi-Fi, que o PC está com a rede como "Privada" e que a regra de firewall `Oobliterated Remote` (TCP 8787) existe. Teste `http://localhost:8787/api/health` no PC.
- **"OpenCode offline"**: abra o app do OpenCode no PC. A ponte volta sozinha quando ele subir (e reencontra a porta nova do serviço).
- **Código inválido**: o código muda a cada pareamento e a cada reinício da ponte; rode `mostrar-codigo.cmd`.
- **IP do PC mudou**: abra o novo endereço no celular e pareie de novo (o token é guardado por endereço). Com Tailscale o IP não muda.
- **Celular antigo/outro aparelho**: cada navegador pareia uma vez com o código atual.
- **Porta 8787 ocupada**: rode `set OOB_PORT=8790` antes de iniciar ou feche o programa que está usando a porta.

## Notas

- O app foi feito para o Chrome do Android. Em iPhone/outros navegadores funciona parcialmente (instalação como app e notificações variam).
- Mensagens enviadas pelo celular aparecem no chat do PC porque ambos usam o mesmo servidor OpenCode e a mesma sessão.
- Os turnos internos dos agentes de orquestração (sessões cujo histórico começa com o envelope `--- message ... from agent ... [hop N/M] ---` ou `<conversation_so_far>`) ficam ocultos da lista para não poluir; as sessões normais do projeto aparecem todas.
- O visual segue a marca Oobliterated: preto profundo, prata e o "O" pontilhado.
