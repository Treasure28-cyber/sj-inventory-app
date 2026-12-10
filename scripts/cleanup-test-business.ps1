[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [Guid] $WorkspaceId,

  [Parameter(Mandatory = $true)]
  [string] $BackupRoot,

  [switch] $Apply
)

$ErrorActionPreference = "Stop"

if (-not $Apply) {
  Write-Output "Review only. No database connection was opened and no files were written."
  Write-Output "After review, set PGSERVICE to a privileged PostgreSQL service, choose a secure backup directory, and rerun with -Apply."
  exit 0
}

if (-not $env:PGSERVICE) {
  throw "Set PGSERVICE to a PostgreSQL service configured outside this script (prefer a pgpass file)."
}
if ($BackupRoot.Contains("'")) {
  throw "BackupRoot must not contain a single quote."
}

$confirm = Read-Host "Type the workspace UUID $WorkspaceId to back up and delete its test business data"
if ($confirm -ne $WorkspaceId.ToString()) {
  throw "Workspace confirmation did not match. Nothing was backed up or deleted."
}
$paused = Read-Host "Pause the app and device syncs for this workspace, then type WRITES PAUSED"
if ($paused -ne "WRITES PAUSED") {
  throw "Write-pause confirmation did not match. Nothing was backed up or deleted."
}

$psql = Get-Command psql -ErrorAction Stop
$backupFolder = Join-Path ([System.IO.Path]::GetFullPath($BackupRoot)) ("sj-inventory-cleanup-{0}-{1}" -f $WorkspaceId, (Get-Date -Format "yyyyMMdd-HHmmss"))
New-Item -ItemType Directory -Path $backupFolder -Force | Out-Null
$tables = @("dispatch_delivery_events", "dispatch_run_lines", "dispatch_runs", "movements", "riders", "items", "clients")

$backupCommands = @(
  "\set ON_ERROR_STOP on",
  "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;"
)
Write-Output "Exporting a consistent workspace-scoped CSV backup to $backupFolder"
foreach ($table in $tables) {
  $file = (Join-Path $backupFolder "$table.csv").Replace("'", "''").Replace("\", "/")
  $backupCommands += "\copy (SELECT * FROM public.$table WHERE workspace_id = '$WorkspaceId') TO '$file' WITH (FORMAT csv, HEADER true)"
}
$backupCommands += "COMMIT;"
$backupScript = Join-Path $backupFolder "backup-workspace.psql"
[System.IO.File]::WriteAllLines($backupScript, $backupCommands, [System.Text.UTF8Encoding]::new($false))
& $psql.Source --no-psqlrc --set ON_ERROR_STOP=1 --file $backupScript
if ($LASTEXITCODE -ne 0) { throw "Consistent backup failed. No database deletion was started." }

Write-Output "CSV backup complete. Keep writes paused until the cleanup transaction finishes. It prints per-table before/after counts and preserves the workspace and every membership row."
& $psql.Source --no-psqlrc --set ON_ERROR_STOP=1 --set "target_workspace=$WorkspaceId" --file (Join-Path $PSScriptRoot "cleanup-test-business.sql")
if ($LASTEXITCODE -ne 0) {
  throw "Cleanup transaction failed and should have rolled back. Review psql output and the backup files at $backupFolder."
}
Write-Output "Cleanup transaction completed. Backup files: $backupFolder"
