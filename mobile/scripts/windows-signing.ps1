[CmdletBinding()]
param(
  [Parameter(Mandatory)] [ValidateSet('New','Sign','ConfigureGitHub')] [string] $Action,
  [Parameter(Mandatory)] [string] $SigningDirectory,
  [string] $JdkHome,
  [string] $BuildToolsDirectory,
  [string] $UnsignedApk,
  [string] $OutputDirectory
)

$ErrorActionPreference = 'Stop'
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$privatePath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($SigningDirectory)
$repoPrefix = $repo.TrimEnd('\') + '\'
if ($privatePath -eq $repo -or $privatePath.StartsWith($repoPrefix, [StringComparison]::OrdinalIgnoreCase)) {
  throw 'The MoveAU signing directory must be outside the Git checkout.'
}

$keystore = Join-Path $privatePath 'moveau-release.p12'
$protectedPassword = Join-Path $privatePath 'password.dpapi'
$publicCertificate = Join-Path $privatePath 'certificate.der'
$publicPin = Join-Path $repo 'mobile\release-signer.sha256'
$alias = 'moveau-release'
$repository = 'quantari-solutions/MoveAu-Travel'

function Require-Pin {
  $expected = (Get-Content -Raw -LiteralPath $publicPin).Trim()
  $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $publicCertificate).Hash.ToLowerInvariant()
  if ($expected -notmatch '^[0-9a-f]{64}$' -or $actual -ne $expected) { throw 'The signing directory does not match the MoveAU certificate pin.' }
  return $expected
}

function Read-LocalPassword {
  $encrypted = [IO.File]::ReadAllText($protectedPassword)
  return ConvertFrom-SecureString -SecureString (ConvertTo-SecureString $encrypted) -AsPlainText
}

function Send-GitHubSecret([string] $GhPath, [string] $Name, [string] $Value) {
  $command = [Diagnostics.ProcessStartInfo]::new($GhPath)
  $command.UseShellExecute = $false
  $command.RedirectStandardInput = $true
  foreach ($argument in @('secret', 'set', $Name, '--repo', $repository)) { $command.ArgumentList.Add($argument) }
  $process = [Diagnostics.Process]::Start($command)
  try {
    $process.StandardInput.Write($Value)
    $process.StandardInput.Close()
    $process.WaitForExit()
    if ($process.ExitCode -ne 0) { throw "GitHub did not accept $Name." }
  } finally {
    $process.Dispose()
  }
}

if ($Action -eq 'New') {
  if (Test-Path -LiteralPath $privatePath) { throw 'The signing directory exists. Keep the existing MoveAU key for app updates.' }
  $keytool = Join-Path $JdkHome 'bin\keytool.exe'
  if (-not (Test-Path -LiteralPath $keytool -PathType Leaf)) { throw 'Point -JdkHome at the verified OpenJDK directory.' }
  New-Item -ItemType Directory -Path $privatePath | Out-Null
  try {
    $env:MOVEAU_APK_PASSPHRASE = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
    $encrypted = ConvertTo-SecureString -String $env:MOVEAU_APK_PASSPHRASE -AsPlainText -Force | ConvertFrom-SecureString
    [IO.File]::WriteAllText($protectedPassword, $encrypted)
    & $keytool -genkeypair -keystore $keystore -storetype PKCS12 -alias $alias -keyalg RSA -keysize 3072 -validity 10000 `
      -dname 'CN=MoveAU Android Release' -storepass:env MOVEAU_APK_PASSPHRASE -keypass:env MOVEAU_APK_PASSPHRASE -noprompt
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the moveau-release signing key.' }
    & $keytool -exportcert -alias $alias -keystore $keystore -storepass:env MOVEAU_APK_PASSPHRASE -file $publicCertificate
    if ($LASTEXITCODE -ne 0) { throw 'Could not export the public signing certificate.' }
    $fingerprint = (Get-FileHash -Algorithm SHA256 -LiteralPath $publicCertificate).Hash.ToLowerInvariant()
    Write-Output "Public signing certificate SHA-256: $fingerprint"
  } finally {
    Remove-Item Env:MOVEAU_APK_PASSPHRASE -ErrorAction SilentlyContinue
  }
  return
}

$pin = Require-Pin
if (-not (Test-Path -LiteralPath $keystore -PathType Leaf)) { throw 'The original MoveAU release key is required.' }

if ($Action -eq 'ConfigureGitHub') {
  $gh = (Get-Command gh -ErrorAction Stop).Source
  & $gh auth status --hostname github.com
  if ($LASTEXITCODE -ne 0) { throw 'Sign in to GitHub CLI as a repository administrator first.' }
  $passphrase = Read-LocalPassword
  try {
    Send-GitHubSecret $gh 'MOVEAU_ANDROID_KEYSTORE_BASE64' ([Convert]::ToBase64String([IO.File]::ReadAllBytes($keystore)))
    Send-GitHubSecret $gh 'MOVEAU_ANDROID_KEYSTORE_PASSWORD' $passphrase
    Write-Output "Configured the two Actions secrets in $repository."
  } finally {
    $passphrase = $null
  }
  return
}

$env:JAVA_HOME = $JdkHome
$apksigner = Join-Path $BuildToolsDirectory 'apksigner.bat'
$zipalign = Join-Path $BuildToolsDirectory 'zipalign.exe'
if (-not (Test-Path -LiteralPath $UnsignedApk -PathType Leaf) -or -not (Test-Path -LiteralPath $apksigner -PathType Leaf) `
    -or -not (Test-Path -LiteralPath $zipalign -PathType Leaf)) { throw 'Provide the unsigned APK and Android Build Tools directory.' }
$unsigned = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($UnsignedApk)
$config = Get-Content -Raw -LiteralPath (Join-Path $repo 'mobile\app.json') | ConvertFrom-Json
$version = $config.expo.version
if ($version -notmatch '^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$') { throw 'Invalid version for the Android release.' }
$output = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDirectory)
New-Item -ItemType Directory -Force -Path $output | Out-Null
$apk = Join-Path $output "MoveAU-Android-$version.apk"
$manifest = Join-Path $output 'moveau-update.json'
if ((Test-Path -LiteralPath $apk) -or (Test-Path -LiteralPath $manifest)) { throw 'This Android version already has a release artifact in that directory.' }
$temp = Join-Path $output ('aligned-' + [Guid]::NewGuid().ToString('N') + '.tmp')
try {
  & $zipalign -P 16 4 $unsigned $temp
  if ($LASTEXITCODE -ne 0) { throw 'APK alignment failed.' }
  $env:MOVEAU_APK_PASSPHRASE = Read-LocalPassword
  & $apksigner sign --ks $keystore --ks-key-alias $alias --ks-pass env:MOVEAU_APK_PASSPHRASE `
    --key-pass env:MOVEAU_APK_PASSPHRASE --v4-signing-enabled false --out $apk $temp
  if ($LASTEXITCODE -ne 0) { throw 'APK signing failed.' }
  $verification = & $apksigner verify --verbose --print-certs $apk
  if ($LASTEXITCODE -ne 0 -or -not ($verification -match '^Number of signers: 1$')) { throw 'The release APK did not verify with a single signer.' }
  $certificates = @($verification | ForEach-Object {
    if ($_ -match '^(?:Signer #[0-9]+|V[0-9]+\.[0-9]+ Signer:) certificate SHA-256 digest: ([0-9a-f]{64})\s*$') {
      $Matches[1].ToLowerInvariant()
    }
  } | Sort-Object -Unique)
  if ($certificates.Count -ne 1 -or $certificates[0] -ne $pin) {
    throw 'The APK signature failed verification against the original MoveAU signing certificate.'
  }
  $verification
  & $zipalign -c -P 16 4 $apk
  if ($LASTEXITCODE -ne 0) { throw 'Signed APK alignment verification failed.' }
  node (Join-Path $PSScriptRoot 'android-release.mjs') manifest $apk
  if ($LASTEXITCODE -ne 0) { throw 'Could not create the APK update manifest.' }
  Get-Item -LiteralPath $apk,$manifest | Select-Object Name,Length
} finally {
  Remove-Item Env:MOVEAU_APK_PASSPHRASE -ErrorAction SilentlyContinue
  if (Test-Path -LiteralPath $temp -PathType Leaf) { Remove-Item -LiteralPath $temp }
}
