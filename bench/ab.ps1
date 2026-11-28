# A/B benchmark: the same read-only tasks with Bonsai off and on, N runs each, headless Claude Code.
# Off = all hooks disabled and the global Bonsai rules (~/.claude/CLAUDE.md) moved aside for the run.
param(
  [string]$Claude = 'C:\Users\dell\AppData\Local\Claude-Data\claude_pzs8sxrjxfjjc\claude-code\2.1.330\9424831ad51c\claude.exe',
  [string]$Project = 'C:\Users\dell\Balaji\Kalpavriksha\kalpavriksha\frontend',
  [int]$Runs = 2
)
$ErrorActionPreference = 'Stop'
$out = Join-Path $PSScriptRoot 'results'; New-Item -ItemType Directory -Force $out | Out-Null
$rules = Join-Path $env:USERPROFILE '.claude\CLAUDE.md'
$readOnly = 'Read-only task: do not edit, create or delete any files, and do not run commands that write files.'
$tasks = [ordered]@{
  review = @"
$readOnly
1. In src/modules/learn/learn-screen.tsx, find handleAnswerSelect in the lesson dialogs and list real bugs in it, if any.
2. Run ``npx tsc --noEmit`` and summarise any type errors.
3. Run ``npm ls --all`` and report invalid, missing or extraneous packages.
Answer in under 200 words.
"@
  lint = @"
$readOnly
Run ``npm run lint``. Report the 5 most important problems with file, line and the rule each breaks, and say how many
problems there are in total. Answer in under 200 words.
"@
  trace = @"
$readOnly
1. In src/app/api/practice/set/[id]/route.ts, check how the id parameter and the request are validated, and list missing
   checks (authentication, input validation, error handling).
2. Find which files import src/lib/curriculum-data.ts and describe the shape of its main export.
Answer in under 200 words.
"@
}
$common = @('--model', 'claude-opus-5-5', '--output-format', 'json', '--max-budget-usd', '5', '--strict-mcp-config',
  '--allowedTools', 'Read', 'Grep', 'Glob', 'Bash', 'PowerShell',
  '--disallowedTools', 'Edit', 'Write', 'NotebookEdit')

function Run-One($label, $prompt, $extra) {
  Push-Location $Project
  try { $json = & $Claude -p $prompt @common @extra 2>$null | Out-String } finally { Pop-Location }
  Set-Content -Path (Join-Path $out "$label.json") -Value $json -Encoding utf8
  "$label done"
}

# Bonsai OFF
if (Test-Path $rules) { Move-Item $rules "$rules.bench-off" -Force }
try {
  foreach ($t in $tasks.Keys) { 1..$Runs | ForEach-Object { Run-One "$t-off-$_" $tasks[$t] @('--settings', (Join-Path $PSScriptRoot 'off-settings.json')) } }
} finally { if (Test-Path "$rules.bench-off") { Move-Item "$rules.bench-off" $rules -Force } }

# Bonsai ON
foreach ($t in $tasks.Keys) { 1..$Runs | ForEach-Object { Run-One "$t-on-$_" $tasks[$t] @() } }
