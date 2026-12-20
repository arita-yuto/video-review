# Runs the Unity plugin's EditMode tests in batch mode against a running server, through this checkout's CLI.
# Usage: powershell -ExecutionPolicy Bypass -File integrations\test-unity.ps1 [-Unity <Unity.exe>] [-Cli <video-review-cli.exe>]
# The server comes from VIDEO_REVIEW_SERVER_URL and VIDEO_REVIEW_API_TOKEN; from WSL, pass them with
#   WSLENV=VIDEO_REVIEW_SERVER_URL:VIDEO_REVIEW_API_TOKEN powershell.exe -ExecutionPolicy Bypass -File "$(wslpath -w integrations/test-unity.ps1)"
# Without -Cli, the CLI is built from maintenance/ with the Windows go.
# The tests upload a video to that server and delete it again.
param(
    [string]$Unity,
    [string]$Cli
)

$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Work = Join-Path $env:TEMP "videoreview-test-unity"

if (-not $env:VIDEO_REVIEW_SERVER_URL -or -not $env:VIDEO_REVIEW_API_TOKEN) {
    Write-Host "Set VIDEO_REVIEW_SERVER_URL and VIDEO_REVIEW_API_TOKEN to the server to test against."
    exit 1
}

# The newest editor installed through Unity Hub, unless one is given.
if (-not $Unity) {
    $editor = Get-ChildItem "C:\Program Files\Unity\Hub\Editor" -Directory | Sort-Object { [version]($_.Name -replace "[a-z].*$", "") } | Select-Object -Last 1
    $Unity = Join-Path $editor.FullName "Editor\Unity.exe"
}

# Unity cannot open a project on a network path (a WSL checkout is one), and opening it writes Library/.
# The copy keeps the checkout's layout, since the tests find tests/fixtures from the project.
Remove-Item $Work -Recurse -Force -ErrorAction SilentlyContinue
$project = Join-Path $Work "integrations\unity\VideoReviewUnity"
New-Item $project -ItemType Directory | Out-Null
foreach ($dir in "Assets", "Packages", "ProjectSettings") {
    Copy-Item (Join-Path $Root "unity\VideoReviewUnity\$dir") $project -Recurse
}

$fixtures = Join-Path $Work "tests\fixtures"
New-Item $fixtures -ItemType Directory | Out-Null
Copy-Item (Join-Path (Split-Path -Parent $Root) "tests\fixtures\preview.mp4") $fixtures

$binDir = Join-Path $project "Assets\VideoReview\Editor\API\bin\Windows"
New-Item $binDir -ItemType Directory -Force | Out-Null
$cliTarget = Join-Path $binDir "video-review-cli-windows-amd64.exe"

if ($Cli) {
    Copy-Item $Cli $cliTarget
}
else {
    # go cannot lock go.mod on a network path, so it builds from a local copy.
    Copy-Item (Join-Path (Split-Path -Parent $Root) "maintenance") $Work -Recurse
    $env:GOOS = "windows"
    $env:GOARCH = "amd64"
    go -C (Join-Path $Work "maintenance") build -buildvcs=false -o $cliTarget .
    if ($LASTEXITCODE -ne 0) {
        Write-Host "FAILED to build the CLI"
        exit 1
    }
}

Write-Host "== Unity: $Unity =="
$log = Join-Path $Work "unity.log"
$results = Join-Path $Work "results.xml"
$proc = Start-Process $Unity -ArgumentList "-batchmode", "-nographics", "-projectPath", "`"$project`"", "-runTests", "-testPlatform", "EditMode", "-testResults", "`"$results`"", "-logFile", "`"$log`"" -Wait -PassThru

if (-not (Test-Path $results)) {
    Write-Host "FAILED: no test results (exit $($proc.ExitCode), see $log)"
    $errors = Select-String -Path $log -Pattern "error CS" | Select-Object -First 20 | ForEach-Object { $_.Line }

    if ($errors) {
        $errors
    }
    else {
        Get-Content $log -Tail 3
    }

    exit 1
}

[xml]$xml = Get-Content $results
foreach ($case in $xml.SelectNodes("//test-case")) {
    Write-Host "$($case.result.PadRight(12)) $($case.name)"
    if ($case.result -ne "Passed") {
        $message = $case.SelectSingleNode("failure/message|reason/message")
        if ($message) {
            Write-Host "             $($message.InnerText.Trim())"
        }
    }
}

$run = $xml.'test-run'
Write-Host "total $($run.total), passed $($run.passed), failed $($run.failed), skipped $($run.skipped)"

if ($proc.ExitCode -ne 0 -or $run.result -notlike "Passed*") {
    Write-Host "FAILED (see $log)"
    exit 1
}
Write-Host "OK"
