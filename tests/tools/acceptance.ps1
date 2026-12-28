[CmdletBinding()]
param([switch]$SdkOnly)

$ErrorActionPreference = "Stop"
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$python = Join-Path $repoRoot ".venv\Scripts\python.exe"
$config = Join-Path $repoRoot "config\config.example.json"

if (-not (Test-Path -LiteralPath $python -PathType Leaf)) {
    throw "Python virtual environment was not found: $python"
}
if (-not (Test-Path -LiteralPath $config -PathType Leaf)) {
    throw "Acceptance config was not found: $config"
}

function Invoke-Checked {
    param(
        [Parameter(Mandatory = $true)][string]$Name,
        [Parameter(Mandatory = $true)][string[]]$Arguments
    )

    Write-Host "`n=== $Name ===" -ForegroundColor Cyan
    & $python @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "$Name failed with exit code $LASTEXITCODE"
    }
}

function Invoke-Node-Checked {
    param(
        [Parameter(Mandatory = $true)][string]$Name,
        [Parameter(Mandatory = $true)][string]$WorkingDirectory,
        [Parameter(Mandatory = $true)][string[]]$Arguments
    )

    Write-Host "`n=== $Name ===" -ForegroundColor Cyan
    Push-Location $WorkingDirectory
    try {
        & npm @Arguments
        if ($LASTEXITCODE -ne 0) {
            throw "$Name failed with exit code $LASTEXITCODE"
        }
    }
    finally {
        Pop-Location
    }
}

Push-Location $repoRoot
try {
    $checkSdk = @'
from importlib.metadata import distribution
from pathlib import Path
import sys

try:
    dist = distribution('autoflow-device-sdk')
    import autoflow
except ImportError as exc:
    raise SystemExit(f'AutoFlow unavailable: {exc}. Run tests/tools/install_autoflow.py') from exc
pin = Path('config/requirements/autoflow.txt').read_text(encoding='utf8').splitlines()
if f'autoflow-device-sdk=={dist.version}' not in pin:
    raise SystemExit('AutoFlow version mismatch. Run tests/tools/install_autoflow.py')
sys.path.insert(0, str(Path('tests/tools').resolve()))
from verify_host_autoflow import check_provider
check_provider(Path.cwd(), dist, Path(autoflow.__file__).resolve())
print('Installed AutoFlow:', dist.version)
'@
    Invoke-Checked "AutoFlow installation" @("-I", "-c", $checkSdk)
    Invoke-Checked "AutoFlow host compatibility" @("-I", "tests/tools/verify_host_autoflow.py")
    if ($SdkOnly) {
        Write-Host "SDK checks passed; no live checks requested."
        return
    }

    Invoke-Checked "default pytest" @("-m", "pytest", "-q")
    Invoke-Checked "mypy" @("-m", "mypy", "src")
    Invoke-Checked "Python script catalog" @("-m", "src.oooonmyoji", "list-scripts")
    Invoke-Checked "Python SDK and replay" @("-m", "pytest", "tests/test_native_scripts.py", "tests/test_sdk_replay.py", "-q")

    Invoke-Node-Checked "desktop TypeScript and renderer build" (Join-Path $repoRoot "desktop") @("run", "build")

    $oldRealOcr = $env:OOOONMYOJI_RUN_REAL_OCR
    $oldRealDevices = $env:OOOONMYOJI_RUN_REAL_DEVICES
    try {
        $env:OOOONMYOJI_RUN_REAL_OCR = "1"
        Invoke-Checked "live MuMu OCR" @("-m", "pytest", "tests\test_vision_ocr.py", "-q")

        $env:OOOONMYOJI_RUN_REAL_DEVICES = "1"
        Invoke-Checked "two real ADB instances" @(
            "-m", "pytest", "tests\test_supervisor_integration.py::test_supervisor_runs_two_real_adb_instances", "-q"
        )
    }
    finally {
        if ($null -eq $oldRealOcr) { Remove-Item Env:OOOONMYOJI_RUN_REAL_OCR -ErrorAction SilentlyContinue } else { $env:OOOONMYOJI_RUN_REAL_OCR = $oldRealOcr }
        if ($null -eq $oldRealDevices) { Remove-Item Env:OOOONMYOJI_RUN_REAL_DEVICES -ErrorAction SilentlyContinue } else { $env:OOOONMYOJI_RUN_REAL_DEVICES = $oldRealDevices }
    }

    Invoke-Checked "native capture performance" @(
        "tests\tools\mumu_fast_benchmark.py", "--batches", "3", "--rounds", "30", "--warmup", "5"
    )

    Write-Host "`nACCEPTANCE PASS: all checks completed" -ForegroundColor Green
}
finally {
    Pop-Location
}
