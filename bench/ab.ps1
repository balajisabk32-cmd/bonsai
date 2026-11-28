# A/B benchmark: the same read-only task with Bonsai off and on, N runs each, headless Claude Code.
# Off = all hooks disabled and the global Bonsai rules (~/.claude/CLAUDE.md) moved aside for the run.
param(
  [string]$Claude = 'C:\Users\dell\AppData\Local\Claude-Data\claude_pzs8sxrjxfjjc\claude-code\2.1.330\9424831ad51c\claude.exe',
  [string]$Project = 'C:\Users\dell\Balaji\Kalpavriksha\kalpavriksha\frontend',
  [int]$Runs = 3
)
$ErrorActionPreference = 'Stop'
$out = Join-Path $PSScriptRoot 'results'; New-Item -ItemType Directory -Force $out | Out-Null
$rules = Join-Path $env:USERPROFILE '.claude\CLAUDE.md'
$task = @'
Read-only review of this Next.js app. Do not edit or create any files.
1. In src/modules/learn/learn-screen.tsx, find handleAnswerSelect in the lesson dialogs and list real bugs in it, if any.
2. Run `npx tsc --noEmit` and summarise any type errors.
3. Run `npm ls --all` and report invalid, missing or extraneous packages.
Answer in under 200 words.
'@
$common = @('-p', $task, '--model', 'claude-opus-5-5', '--output-format', 'json', '--max-budget-usd', '5',
  # Any shell command on both sides: chained commands (cd && npx tsc) must not be blocked on one side only.
  '--allowedTools', 'Read', 'Grep', 'Glob', 'Bash', 'PowerShell',
  '--disallowedTools', 'Edit', 'Write', 'NotebookEdit')

function Run-One($label, $extra) {
  Push-Location $Project
  try { $json = & $Claude @common @extra 2>$null | Out-String } finally { Pop-Location }
  $file = Join-Path $out "$label.json"; Set-Content -Path $file -Value $json -Encoding utf8
  "$label done"
}

# Bonsai OFF
if (Test-Path $rules) { Move-Item $rules "$rules.bench-off" -Force }
try { 1..$Runs | ForEach-Object { Run-One "off-$_" @('--settings', (Join-Path $PSScriptRoot 'off-settings.json')) } }
finally { if (Test-Path "$rules.bench-off") { Move-Item "$rules.bench-off" $rules -Force } }

# Bonsai ON
1..$Runs | ForEach-Object { Run-One "on-$_" @() }
