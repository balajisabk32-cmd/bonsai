# Edit benchmark: 3 multi-turn edit tasks, Bonsai off vs on, N runs each, scored by hidden checks.
# Each run gets a fresh fixture in a temp dir. Cheap by default: Sonnet, 3 runs, $1 cap per run (18 sessions).
param(
  [string]$Claude = 'C:\Users\dell\AppData\Local\Claude-Data\claude_pzs8sxrjxfjjc\claude-code\2.1.330\9424831ad51c\claude.exe',
  [string]$Model = 'claude-sonnet-5-5',
  [int]$Runs = 3
)
$ErrorActionPreference = 'Stop'
$out = Join-Path $PSScriptRoot 'results'; New-Item -ItemType Directory -Force $out | Out-Null
$rules = Join-Path $env:USERPROFILE '.claude\CLAUDE.md'
$tasks = [ordered]@{
  fix      = 'The test suite fails. Run npm test, then fix the bugs in src/ so every test passes. Do not change the tests.'
  refactor = 'Rename the function calcTotal to orderTotal everywhere: its definition, every caller and the tests. Behaviour must not change. Run the tests when done.'
  trace    = 'logs/app.log shows a production error from the restock endpoint. Find the root cause in src/ and fix it so it cannot happen again. Keep the existing tests passing.'
}
$common = @('--model', $Model, '--output-format', 'json', '--max-budget-usd', '1', '--permission-mode', 'acceptEdits', '--strict-mcp-config', # no MCP servers in either arm: they loaded unevenly

  '--allowedTools', 'Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash', 'PowerShell')

function Run-One($label, $task, $extra) {
  $dir = Join-Path ([IO.Path]::GetTempPath()) "bonsai-edit-$label-$([guid]::NewGuid().ToString('N').Substring(0,6))"
  node (Join-Path $PSScriptRoot 'make-fixture.mjs') $dir
  Push-Location $dir
  try { $json = & $Claude -p $tasks[$task] @common @extra 2>$null | Out-String } finally { Pop-Location }
  $check = node (Join-Path $PSScriptRoot 'checks.mjs') $task $dir
  $r = $json | ConvertFrom-Json
  $r | Add-Member -NotePropertyName pass -NotePropertyValue ($check -eq 'PASS') -Force
  $r | Add-Member -NotePropertyName check -NotePropertyValue "$check" -Force
  Set-Content -Path (Join-Path $out "$label.json") -Value ($r | ConvertTo-Json -Depth 20) -Encoding utf8
  "$label $check"
}

# Bonsai OFF: hooks disabled, global Bonsai rules moved aside.
if (Test-Path $rules) { Move-Item $rules "$rules.bench-off" -Force }
try {
  foreach ($t in $tasks.Keys) { 1..$Runs | ForEach-Object { Run-One "$t-off-$_" $t @('--settings', (Join-Path $PSScriptRoot '..\off-settings.json')) } }
} finally { if (Test-Path "$rules.bench-off") { Move-Item "$rules.bench-off" $rules -Force } }

# Bonsai ON
foreach ($t in $tasks.Keys) { 1..$Runs | ForEach-Object { Run-One "$t-on-$_" $t @() } }
node (Join-Path $PSScriptRoot '..\compare.js') $out
