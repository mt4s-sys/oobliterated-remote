# App Android (casca WebView)

O app de verdade é o PWA servido pela ponte (`../app/`). Esta pasta contém um app Android nativo mínimo — uma `Activity` com `WebView` em tela cheia — para quem prefere instalar um **APK** em vez de usar o "Instalar app" do Chrome.

O que a casca faz:

- Abre a ponte (padrão `http://192.168.3.136:8787`, endereço guardado nas preferências do app).
- Tela nativa **"Não consegui falar com o PC"** quando a ponte não responde, com campo para digitar outro endereço (ex.: se o IP do PC mudou).
- Links externos (outro site) abrem no navegador padrão; só a origem da ponte fica dentro do app.
- Tema escuro `#09090B`, ícone do "O" pontilhado, vibração nas notificações e botão Voltar navegando no histórico do WebView.
- **Notificações nativas do Android**: o WebView não tem Web Notifications, então a casca expõe `window.OobNative` (permissão `POST_NOTIFICATIONS` no Android 13+, canal de notificação, `notify` com título/texto/tag). O PWA usa essa bridge quando existe; o interruptor de Notificações em Ajustes abre o pedido de permissão do Android e mostra o estado real.
- Nenhum código do app ou token embutido: tudo vem da ponte.

## Baixar pronto

O APK assinado fica em [`../dist/oobliterated-remote-1.0.3.apk`](../dist/oobliterated-remote-1.0.3.apk) e também nas [Releases](../../releases).

No celular: abra o APK, permita "instalar de fontes desconhecidas" se o Android pedir, instale e abra com o celular na mesma rede Wi-Fi (ou Tailscale) do PC com a ponte no ar.

## Compilar

Requisitos (sem Android Studio/Gradle):

- **JDK 21** (ex.: Temurin)
- **Android SDK** com `build-tools;36.0.0` (o `d8` das build-tools 34 quebra com o `javac` do JDK 21) e `platforms;android-34`
- Windows com PowerShell (o script usa `aapt2`, `javac`, `d8`, `zipalign` e `apksigner` na mão)

```powershell
# na raiz do repositório
powershell -ExecutionPolicy Bypass -File android\build-apk.ps1 `
  -JavaHome "C:\caminho\jdk-21" -AndroidHome "C:\caminho\Android\Sdk" `
  -Version 1.0.3 -VersionCode 4
```

O script também aceita `JAVA_HOME`/`ANDROID_HOME` do ambiente. Saída em `dist/oobliterated-remote-<versão>.apk`.

### Assinatura

Na primeira vez o script gera `android/keystore/oob-release.jks` (senha padrão `oobremote`, alias `oob`) e assina com ela. Essa pasta está no `.gitignore`:

- **Guarde a chave.** Atualizações do APK precisam ser assinadas com a mesma chave para instalar por cima da versão anterior.
- Para usar outra chave/senha, edite `-StorePass` e o alias no script.
- `apksigner verify` e `zipalign -c` rodam no fim do script; o APK usa assinatura v2/v3.

## Mudar o endereço padrão da ponte

Edite `DEFAULT_URL` em `src/com/oobliterated/remote/MainActivity.java` e recompile. No app já instalado dá para trocar o endereço sem recompilar: na tela de erro, digite o novo endereço e toque em **Conectar**.

## Estrutura

```
android/
├─ AndroidManifest.xml            manifesto (minSdk 24, targetSdk 34, cleartext para a rede local)
├─ src/com/oobliterated/remote/MainActivity.java
├─ res/values/{strings,colors,styles}.xml
├─ res/mipmap-*/ic_launcher.png   ícones gerados a partir de app/icons/icon-512.png
├─ build-apk.ps1                  build completo (sem Gradle)
├─ build/                         temporário (ignorado no git)
└─ keystore/                      chave de assinatura (ignorado no git)
```
