# Gera o APK do Oobliterated Remote SEM Gradle/Android Studio:
# usa apenas JDK (javac/keytool) + Android build-tools (aapt2/d8/zipalign/apksigner) + platform android.jar.
#
# Uso:
#   powershell -ExecutionPolicy Bypass -File android\build-apk.ps1
#   powershell -ExecutionPolicy Bypass -File android\build-apk.ps1 -JavaHome "C:\...\jdk-21" -AndroidHome "C:\...\Android\Sdk"
#
# Requisitos (uma vez):
#   - JDK 21 (Temurin: https://adoptium.net)
#   - Android SDK "build-tools;34.0.0" e "platforms;android-34"
#     (via Android Studio ou cmdline-tools: sdkmanager "build-tools;34.0.0" "platforms;android-34")
#
# A chave de assinatura fica em android\keystore\oob-release.jks (gerada na primeira vez, NÃO versionada).
# Guarde essa pasta: atualizações do APK precisam ser assinadas com a mesma chave para instalar por cima.

param(
  [string]$JavaHome = $env:JAVA_HOME,
  [string]$AndroidHome = $env:ANDROID_HOME,
  [string]$OutDir = (Join-Path $PSScriptRoot '..\dist'),
  [string]$Version = '1.0.3',
  [int]$VersionCode = 4,
  [string]$StorePass = 'oobremote'
)

# 'Continue': ferramentas nativas (javac/keytool/apksigner) escrevem progresso em stderr e,
# no PowerShell 5.1, isso viraria erro terminativo com 'Stop'. Cada passo checa $LASTEXITCODE.
$ErrorActionPreference = 'Continue'
$here = $PSScriptRoot

function Find-JavaHome([string]$given) {
  $cands = @()
  if ($given) { $cands += $given }
  if ($env:JAVA_HOME) { $cands += $env:JAVA_HOME }
  $cands += @(
    'C:\Program Files\Android\Android Studio\jbr',
    'C:\Program Files\Eclipse Adoptium\jdk-21*',
    'C:\Program Files\Java\jdk-21*'
  )
  foreach ($c in $cands) {
    foreach ($h in (Get-Item $c -ErrorAction SilentlyContinue)) {
      if (Test-Path (Join-Path $h.FullName 'bin\javac.exe')) { return $h.FullName }
    }
  }
  throw 'JDK 21 nao encontrado. Passe -JavaHome <pasta do JDK> ou defina JAVA_HOME.'
}

function Find-AndroidHome([string]$given) {
  $cands = @()
  if ($given) { $cands += $given }
  if ($env:ANDROID_HOME) { $cands += $env:ANDROID_HOME }
  if ($env:ANDROID_SDK_ROOT) { $cands += $env:ANDROID_SDK_ROOT }
  $cands += (Join-Path $env:LOCALAPPDATA 'Android\Sdk')
  foreach ($c in $cands) {
    if ($c -and (Test-Path (Join-Path $c 'build-tools'))) { return $c }
  }
  throw 'Android SDK nao encontrado. Passe -AndroidHome <pasta do SDK> ou defina ANDROID_HOME.'
}

$JavaHome = Find-JavaHome $JavaHome
$AndroidHome = Find-AndroidHome $AndroidHome

$btDir = Get-ChildItem (Join-Path $AndroidHome 'build-tools') -Directory -ErrorAction SilentlyContinue |
  Where-Object { (Test-Path (Join-Path $_.FullName 'aapt2.exe')) -and (Test-Path (Join-Path $_.FullName 'd8.bat')) -and (Test-Path (Join-Path $_.FullName 'apksigner.bat')) } |
  Sort-Object { [int]($_.Name -replace '\..*$', '') } -Descending | Select-Object -First 1
if (-not $btDir) { throw 'build-tools (aapt2/d8/apksigner) nao encontrado no Android SDK. Instale "build-tools;34.0.0".' }

$androidJar = Get-ChildItem (Join-Path $AndroidHome 'platforms') -Directory -ErrorAction SilentlyContinue |
  Where-Object { Test-Path (Join-Path $_.FullName 'android.jar') } |
  Sort-Object { [int]($_.Name -replace '^android-', '') } -Descending | Select-Object -First 1
if (-not $androidJar) { throw 'platforms/android-XX (android.jar) nao encontrado no Android SDK. Instale "platforms;android-34".' }
$androidJar = Join-Path $androidJar.FullName 'android.jar'

# Ferramentas .bat (d8/apksigner) precisam de JAVA_HOME e do java no PATH.
$env:JAVA_HOME = $JavaHome
$env:Path = (Join-Path $JavaHome 'bin') + ';' + (Join-Path $btDir.FullName '') + ';' + $env:Path

$aapt2 = Join-Path $btDir.FullName 'aapt2.exe'
$d8 = Join-Path $btDir.FullName 'd8.bat'
$zipalign = Join-Path $btDir.FullName 'zipalign.exe'
$apksigner = Join-Path $btDir.FullName 'apksigner.bat'
$javac = Join-Path $JavaHome 'bin\javac.exe'
$keytool = Join-Path $JavaHome 'bin\keytool.exe'

Write-Host "JDK:         $JavaHome"
Write-Host "Build-tools: $($btDir.Name)"
Write-Host "Platform:    $([IO.Path]::GetFileName($androidJar))"
Write-Host ''

$build = Join-Path $here 'build'
if (Test-Path $build) { Remove-Item $build -Recurse -Force }
foreach ($d in 'res-compiled', 'gen', 'classes', 'dex', 'apk') { New-Item -ItemType Directory -Force -Path (Join-Path $build $d) | Out-Null }

$manifest = Join-Path $here 'AndroidManifest.xml'
$resDir = Join-Path $here 'res'
$srcDir = Join-Path $here 'src'

Write-Host '[1/7] aapt2 compile (recursos)'
& $aapt2 compile --dir $resDir -o (Join-Path $build 'res-compiled\res.zip')
if ($LASTEXITCODE -ne 0) { throw 'aapt2 compile falhou' }

Write-Host '[2/7] aapt2 link (manifest + recursos + R.java)'
$baseApk = Join-Path $build 'apk\base.apk'
$genDir = Join-Path $build 'gen'
& $aapt2 link -o $baseApk -I $androidJar --manifest $manifest -R (Join-Path $build 'res-compiled\res.zip') --java $genDir --min-sdk-version 24 --target-sdk-version 34 --version-code $VersionCode --version-name $Version --auto-add-overlay
if ($LASTEXITCODE -ne 0) { throw 'aapt2 link falhou' }

Write-Host '[3/7] javac (Java -> .class)'
$classesDir = Join-Path $build 'classes'
$javaFiles = @(Get-ChildItem $srcDir -Recurse -Filter *.java | ForEach-Object { $_.FullName }) + @(Get-ChildItem $genDir -Recurse -Filter *.java | ForEach-Object { $_.FullName })
& $javac -source 8 -target 8 -Xlint:-options -encoding UTF-8 -bootclasspath $androidJar -classpath $androidJar -d $classesDir @javaFiles
if ($LASTEXITCODE -ne 0) { throw 'javac falhou' }

Write-Host '[4/7] d8 (classes -> classes.dex)'
$dexDir = Join-Path $build 'dex'
$classFiles = @(Get-ChildItem $classesDir -Recurse -Filter *.class | ForEach-Object { $_.FullName })
& $d8 --release --min-api 24 --lib $androidJar --output $dexDir @classFiles
if ($LASTEXITCODE -ne 0) { throw 'd8 falhou' }
$dexFile = Join-Path $dexDir 'classes.dex'
if (-not (Test-Path $dexFile)) { throw 'classes.dex nao foi gerado' }

Write-Host '[5/7] empacotando classes.dex no APK'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::Open($baseApk, [System.IO.Compression.ZipArchiveMode]::Update)
try {
  $old = $zip.GetEntry('classes.dex')
  if ($old) { $old.Delete() }
  [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $dexFile, 'classes.dex', [System.IO.Compression.CompressionLevel]::Optimal)
} finally {
  $zip.Dispose()
}

Write-Host '[6/7] zipalign'
$unaligned = Join-Path $build 'apk\unaligned.apk'
Copy-Item $baseApk $unaligned -Force
$aligned = Join-Path $build 'apk\aligned.apk'
& $zipalign -f -p 4 $unaligned $aligned
if ($LASTEXITCODE -ne 0) { throw 'zipalign falhou' }

Write-Host '[7/7] assinando (apksigner)'
$ksDir = Join-Path $here 'keystore'
New-Item -ItemType Directory -Force -Path $ksDir | Out-Null
$ks = Join-Path $ksDir 'oob-release.jks'
if (-not (Test-Path $ks)) {
  Write-Host '      gerando chave de assinatura (primeira vez)...'
  & $keytool -genkeypair -keystore $ks -storetype PKCS12 -alias oob -keyalg RSA -keysize 2048 -validity 10000 -storepass $StorePass -keypass $StorePass -dname 'CN=Oobliterated Remote, O=Oobliterated, C=BR' 2>&1 | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'keytool falhou ao gerar a chave' }
}
if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory -Force -Path $OutDir | Out-Null }
$outApk = Join-Path $OutDir ("oobliterated-remote-{0}.apk" -f $Version)
& $apksigner sign --ks $ks --ks-key-alias oob --ks-pass "pass:$StorePass" --key-pass "pass:$StorePass" --out $outApk $aligned
if ($LASTEXITCODE -ne 0) { throw 'apksigner sign falhou' }

# conferencias finais
& $zipalign -c -v 4 $outApk | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'zipalign -c falhou (APK desalinhado)' }
$verify = & $apksigner verify --print-certs $outApk 2>&1
if ($LASTEXITCODE -ne 0) { throw "apksigner verify falhou: $verify" }
$size = (Get-Item $outApk).Length
Write-Host ''
Write-Host ("APK gerado: {0} ({1:N0} KB)" -f (Resolve-Path $outApk).Path, ($size / 1KB))
$verify | Select-Object -First 3 | ForEach-Object { Write-Host "  $_" }
