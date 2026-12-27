# AGENTS.md — instruções para o Oobliterated (OpenCode) e outros agentes

Se o usuário disser que **não conseguiu conectar** no Oobliterated Remote ou colar o pedido abaixo, ele quer o app funcionando no celular sem precisar configurar nada. Faça o setup de ponta a ponta neste PC e termine com uma resposta curta contendo **o endereço e o código de pareamento**.

> Eu não consegui conectar no Oobliterated Remote. Então faz aí pra mim e me diz o código. Siga o AGENTS.md em https://github.com/mt4s-sys/oobliterated-remote: deixe a ponte rodando e acessível no celular e me diga o endereço e o código de pareamento.

## O que fazer

### 1. Tenha o projeto no PC

- Se a pasta `mobile-remote` já existir neste projeto (por exemplo, `D:\Oobliterated\mobile-remote`), use-a.
- Senão clone (o repositório é público, não pede login):

```powershell
git clone https://github.com/mt4s-sys/oobliterated-remote.git mobile-remote
```

- Sem `git` no PC? Baixe `https://github.com/mt4s-sys/oobliterated-remote/archive/refs/heads/main.zip` e extraia como `mobile-remote`.

### 2. Confira o Node.js

- `node --version` — precisa de Node 18+ (recomendado LTS). O projeto não tem dependências npm nem build no PWA.
- Se faltar, instale o Node.js LTS (no Windows: `winget install OpenJS.NodeJS.LTS`; ou baixe em https://nodejs.org e reabra o terminal). Avise o usuário em uma linha antes de instalar.

### 3. Suba a ponte

Dentro de `mobile-remote`:

```powershell
# Reinicia a ponte se já houver uma antiga na porta 8787 (o código de pareamento muda a cada reinício).
Get-NetTCPConnection -LocalPort 8787 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
Start-Process -FilePath 'node' -ArgumentList 'bridge\server.mjs' -WorkingDirectory (Get-Location).Path -WindowStyle Hidden
Start-Sleep -Seconds 2
Invoke-RestMethod 'http://127.0.0.1:8787/api/health'
```

- Espere `{"ok":true,...}`. O OpenCode pode estar rodando ou não: se estiver, a ponte o encontra sozinha pelo `service-stable.json`; se não, a ponte fica no ar e reconecta quando ele subir.
- **Não** mate nem reinicie o OpenCode do usuário.
- Para diagnóstico, rode `node bridge\server.mjs` em primeiro plano (ou abra `start-remote.cmd`) e veja o terminal.

### 4. Autostart, firewall e rede

```powershell
powershell -ExecutionPolicy Bypass -File .\install-autostart.ps1
if (-not (Get-NetFirewallRule -DisplayName 'Oobliterated Remote' -ErrorAction SilentlyContinue)) {
  New-NetFirewallRule -DisplayName 'Oobliterated Remote' -Direction Inbound -Protocol TCP -LocalPort 8787 -Action Allow -Profile Private,Domain
}
Get-NetConnectionProfile | Select-Object Name, InterfaceAlias, NetworkCategory, IPv4Connectivity
```

- A rede ativa precisa estar como **Private** (ou Domain). Se estiver como `Public`, mude (exige PowerShell como administrador):
  `Set-NetConnectionProfile -InterfaceAlias '<InterfaceAlias>' -NetworkCategory Private`
- `New-NetFirewallRule` também exige administrador. Se a regra `Oobliterated Remote` já existir, não duplique.
- Se não conseguir privilégio de administrador, faça o resto e diga ao usuário exatamente qual comando falta rodar como admin.

### 5. Descubra o IP do PC na rede local e teste

```powershell
$ip = (Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1).IPv4Address.IPAddress
$ip
Invoke-RestMethod "http://${ip}:8787/api/health"
```

- O endereço para o celular é `http://<ip>:8787` (ex.: `http://192.168.0.10:8787`).
- Se o teste pelo IP falhar, revise firewall e categoria da rede. Se a porta 8787 estiver ocupada por outro programa, use `OOB_PORT` (ex.: `$env:OOB_PORT = '8790'`; ajuste firewall e endereço).

### 6. Pegue o código de pareamento

```powershell
(Get-Content 'bridge\data\pair-code.txt' -Raw).Trim()
```

- Formato `XXXX-XXXX`. Ele muda a cada pareamento e a cada reinício da ponte — **leia de novo imediatamente antes de responder ao usuário**.
- Alternativas: `node show-pair.mjs` ou `mostrar-codigo.cmd`.

### 7. Fora de casa (opcional — Tailscale)

- Só se o celular não estiver na mesma rede do PC ou o usuário pedir: instale o Tailscale nos dois aparelhos e use `http://<IP-100.x.y.z-do-PC>:8787`. Não instale sem o usuário concordar.
- **Nunca** exponha a porta 8787 na internet (port forwarding).

## Resposta final ao usuário (curta)

Responda com:

- **Endereço:** `http://<ip>:8787`
- **Código de pareamento:** `XXXX-XXXX`
- **Como abrir:** celular na mesma rede Wi-Fi do PC → Chrome em `http://<ip>:8787` → menu **⋮ → Instalar app**. Alternativa: instalar o APK mais recente em https://github.com/mt4s-sys/oobliterated-remote/releases/latest
- **Lembrete:** o PC precisa estar ligado com a ponte rodando (ela já sobe com o Windows).
- O APK vem apontando para um endereço padrão; se o IP deste PC for outro, diga para trocar o endereço na tela de erro do app e tocar em **Conectar**.
- Diga o que falta, se algo não pôde ser feito (ex.: regra de firewall sem admin), com o comando exato.

## Segurança

- Nunca versione `bridge/data/` (contém o token e o código de pareamento), `android/keystore/` nem segredos.
- Não mostre a senha do OpenCode nem o token da ponte no chat; o código de pareamento pode ser entregue ao usuário.
- Nada de expor a ponte na internet pública.
