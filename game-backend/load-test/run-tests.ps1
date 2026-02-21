# PowerShell script to run k6 load tests
# Usage: .\run-tests.ps1 [test-name]

param(
    [Parameter(Position=0)]
    [ValidateSet('light', 'medium', 'heavy', 'stress', 'spike', 'realistic', 'all')]
    [string]$TestName = 'light',
    
    [Parameter()]
    [string]$BackendUrl = 'http://localhost:3001',
    
    [Parameter()]
    [string]$WebSocketUrl = 'ws://localhost:3001',
    
    [Parameter()]
    [string]$OutputFormat = 'console'
)

# Colors for output
$Green = 'Green'
$Yellow = 'Yellow'
$Red = 'Red'
$Cyan = 'Cyan'

function Write-Header {
    param([string]$Message)
    Write-Host "`n$('=' * 60)" -ForegroundColor $Cyan
    Write-Host $Message -ForegroundColor $Cyan
    Write-Host "$('=' * 60)`n" -ForegroundColor $Cyan
}

function Run-K6Test {
    param(
        [string]$ScenarioFile,
        [string]$TestDescription
    )
    
    Write-Header "Running: $TestDescription"
    
    $env:BACKEND_URL = $BackendUrl
    $env:WEBSOCKET_URL = $WebSocketUrl
    
    $outputArgs = @()
    if ($OutputFormat -eq 'json') {
        $timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
        $outputFile = "results\$($TestName)-$timestamp.json"
        New-Item -ItemType Directory -Force -Path "results" | Out-Null
        $outputArgs = @('--out', "json=$outputFile")
        Write-Host "Results will be saved to: $outputFile" -ForegroundColor $Yellow
    }
    
    Write-Host "Backend URL: $BackendUrl" -ForegroundColor $Yellow
    Write-Host "WebSocket URL: $WebSocketUrl`n" -ForegroundColor $Yellow
    
    $k6Args = @('run') + $outputArgs + @($ScenarioFile)
    
    & k6 $k6Args
    
    if ($LASTEXITCODE -eq 0) {
        Write-Host "`n✓ Test completed successfully" -ForegroundColor $Green
    } else {
        Write-Host "`n✗ Test failed with exit code: $LASTEXITCODE" -ForegroundColor $Red
    }
}

# Check if k6 is installed
Write-Host "Checking k6 installation..." -ForegroundColor $Yellow
$k6Version = & k6 version 2>&1
if ($LASTEXITCODE -ne 0) {
    Write-Host "✗ k6 is not installed!" -ForegroundColor $Red
    Write-Host "Please install k6 from: https://k6.io/docs/get-started/installation/" -ForegroundColor $Yellow
    exit 1
}
Write-Host "✓ k6 is installed: $k6Version`n" -ForegroundColor $Green

# Change to load-test directory
$scriptPath = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $scriptPath

# Run tests
switch ($TestName) {
    'light' {
        Run-K6Test -ScenarioFile 'scenarios\light-load.js' -TestDescription 'Light Load Test (100 users)'
    }
    'medium' {
        Run-K6Test -ScenarioFile 'scenarios\medium-load.js' -TestDescription 'Medium Load Test (250 users)'
    }
    'heavy' {
        Run-K6Test -ScenarioFile 'scenarios\heavy-load.js' -TestDescription 'Heavy Load Test (500 users)'
    }
    'stress' {
        Run-K6Test -ScenarioFile 'scenarios\stress-test.js' -TestDescription 'Stress Test (Progressive Load)'
    }
    'spike' {
        Run-K6Test -ScenarioFile 'scenarios\spike-test.js' -TestDescription 'Spike Test (Sudden Traffic)'
    }
    'realistic' {
        Run-K6Test -ScenarioFile 'scenarios\realistic-gameplay.js' -TestDescription 'Realistic Gameplay Test'
    }
    'all' {
        Write-Header "Running All Load Tests"
        Run-K6Test -ScenarioFile 'scenarios\light-load.js' -TestDescription 'Light Load Test (100 users)'
        Start-Sleep -Seconds 30
        Run-K6Test -ScenarioFile 'scenarios\medium-load.js' -TestDescription 'Medium Load Test (250 users)'
        Start-Sleep -Seconds 30
        Run-K6Test -ScenarioFile 'scenarios\heavy-load.js' -TestDescription 'Heavy Load Test (500 users)'
    }
}

Write-Header "Load Testing Complete"
