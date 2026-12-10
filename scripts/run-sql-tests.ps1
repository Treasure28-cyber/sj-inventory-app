[CmdletBinding()]
param()

# Windows PowerShell 5 can turn native stderr output into a terminating
# PowerShell error when this is Stop. Native commands are checked by exit code
# below so leave their stderr capturable for a useful failure summary.
$ErrorActionPreference = "Continue"
$repoRoot = Split-Path -Parent $PSScriptRoot
$supabaseDir = Join-Path $repoRoot "supabase"
$testDir = Join-Path $supabaseDir "tests"
$tests = @(Get-ChildItem $testDir -Filter "*.test.sql" | Sort-Object Name)
$results = [System.Collections.Generic.List[object]]::new()
$npx = Get-Command npx.cmd -ErrorAction SilentlyContinue
$docker = Get-Command docker.exe -ErrorAction SilentlyContinue

function Write-FinalResults {
  foreach ($result in $results) {
    $color = if ($result.Result -eq "PASS") { "Green" } else { "Red" }
    Write-Host "$($result.Result) $($result.Name) - $($result.Detail)" -ForegroundColor $color
  }
  $passed = @($results | Where-Object Result -eq "PASS").Count
  $notRun = @($results | Where-Object { $_.Detail -like "not run:*" }).Count
  $failed = @($results | Where-Object { $_.Result -eq "FAIL" -and $_.Detail -notlike "not run:*" }).Count
  if ($failed -eq 0 -and $notRun -eq 0 -and $results.Count -eq $tests.Count -and $tests.Count -gt 0) {
    Write-Host "OVERALL PASS ($passed/$($tests.Count) SQL test files passed)" -ForegroundColor Green
  } else {
    Write-Host "OVERALL FAIL ($passed passed, $failed failed, $notRun not run)" -ForegroundColor Red
  }
}

function Mark-SetupFailure([string]$reason) {
  foreach ($test in $tests) {
    $results.Add([pscustomobject]@{ Name = $test.Name; Result = "FAIL"; Detail = "not run: $reason" })
  }
  Write-FinalResults
  exit 1
}

if (-not $tests) { Write-Host "OVERALL FAIL: no SQL test files found under supabase/tests." -ForegroundColor Red; exit 1 }
if (-not $npx) { Mark-SetupFailure "npx.cmd is not available; install Node.js/npm or add it to PATH." }
if (-not $docker) { Mark-SetupFailure "docker.exe is not available; install Docker Desktop or add it to PATH." }

Push-Location $repoRoot
try {
  Write-Host "STEP 1/5: Checking Docker Desktop is running..."
  $dockerInfo = @(& $docker.Source info --format '{{.ServerVersion}}' 2>&1)
  if ($LASTEXITCODE -ne 0) {
    Mark-SetupFailure "Docker is not running or this session cannot connect to Docker Desktop. Start Docker Desktop, wait until it is ready, and rerun."
  }
  Write-Host "Docker is running (server $($dockerInfo[-1]))." -ForegroundColor Green

  Write-Host "STEP 2/5: Starting local Supabase through npx.cmd..."
  & $npx.Source --yes supabase@latest start
  if ($LASTEXITCODE -ne 0) { Mark-SetupFailure "Supabase start failed (exit $LASTEXITCODE)." }

  Write-Host "STEP 3/5: Resetting local database and applying all migrations from scratch..."
  & $npx.Source --yes supabase@latest db reset --local --no-seed
  if ($LASTEXITCODE -ne 0) { Mark-SetupFailure "Supabase db reset failed (exit $LASTEXITCODE); migrations were not all applied." }
  Write-Host "Database reset completed; all migrations in supabase/migrations were applied." -ForegroundColor Green

  Write-Host "STEP 4/5: Locating the local Supabase database container..."
  $containerNames = @(& $docker.Source ps --format '{{.Names}}' 2>&1 | Where-Object { $_ -match '^supabase_db_' })
  $dbContainer = $containerNames | Where-Object { $_ -match '(?i)sj_inventory' } | Select-Object -First 1
  if (-not $dbContainer -and $containerNames.Count -eq 1) { $dbContainer = $containerNames[0] }
  if (-not $dbContainer) { Mark-SetupFailure "could not uniquely identify the local Supabase database container. Found: $($containerNames -join ', ')" }
  Write-Host "Using Docker database container: $dbContainer"

  Write-Host "STEP 5/5: Running every supabase/tests/*.test.sql through psql inside Docker..."
  foreach ($test in $tests) {
    Write-Host "RUN  $($test.Name)"
    $containerFile = "/tmp/$($test.Name)"
    & $docker.Source cp $test.FullName "${dbContainer}:$containerFile"
    if ($LASTEXITCODE -ne 0) {
      $results.Add([pscustomobject]@{ Name = $test.Name; Result = "FAIL"; Detail = "docker cp could not copy SQL file into database container" })
      continue
    }
    $psqlOutput = @(& $docker.Source exec -e PGPASSWORD=postgres $dbContainer psql -h 127.0.0.1 -U postgres -d postgres --no-psqlrc -v ON_ERROR_STOP=1 -f $containerFile 2>&1)
    if ($LASTEXITCODE -eq 0) {
      $results.Add([pscustomobject]@{ Name = $test.Name; Result = "PASS"; Detail = "executed by container psql" })
    } else {
      $errorExcerpt = @($psqlOutput | Select-Object -First 8) -join "`n"
      if (-not $errorExcerpt) { $errorExcerpt = "No psql error output was captured." }
      $results.Add([pscustomobject]@{ Name = $test.Name; Result = "FAIL"; Detail = "container psql exited with code $LASTEXITCODE. First error lines:`n$errorExcerpt" })
    }
  }

  Write-Host "`nSQL TEST RESULTS"
  Write-FinalResults
  if (@($results | Where-Object Result -eq "FAIL").Count -gt 0 -or $results.Count -ne $tests.Count) { exit 1 }
} finally {
  Pop-Location
}
