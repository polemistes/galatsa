# SPDX-License-Identifier: GPL-3.0-or-later
#
# Makes the portable Galatsa for Windows: a folder "Galatsa" with the
# program, the galatsa-data folder that makes it portable (the program keeps
# its library and its web view's data there), the fine map data, a README and
# the licences;
# packed as a zip.
#
# Usage: make-portable.ps1 <program (galatsa.exe)> <output folder>
param(
  [Parameter(Mandatory = $true)][string]$Program,
  [Parameter(Mandatory = $true)][string]$Out
)
$ErrorActionPreference = "Stop"
$repo = Resolve-Path "$PSScriptRoot/../../../.."
$work = Join-Path ([System.IO.Path]::GetTempPath()) ("galatsa-portable-" + [guid]::NewGuid())
$folder = Join-Path $work "Galatsa"
New-Item -ItemType Directory -Force "$folder/galatsa-data", "$folder/licenses/fonts" | Out-Null
Copy-Item $Program "$folder/galatsa.exe"
Copy-Item "$PSScriptRoot/README.txt" "$folder/README.txt"
# A zip keeps no empty folder, so galatsa-data holds a note of what it is.
Copy-Item "$PSScriptRoot/../portable-data-README.txt" "$folder/galatsa-data/README.txt"
Copy-Item "$repo/LICENSE" "$folder/LICENSE.txt"
foreach ($font in "noto-sans", "noto-serif", "noto-sans-mono") {
  Copy-Item "$repo/apps/web/dist/licenses/fonts/$font.txt" "$folder/licenses/fonts/$font.txt"
}
Copy-Item "$repo/apps/web/dist/licenses/map-data.txt" "$folder/licenses/map-data.txt"
# The fine map data beside the program, where it looks for it
# (docs/adr/0081-map-data-in-the-editions.md).
Copy-Item -Recurse "$repo/apps/desktop/dist/maps" "$folder/maps"
New-Item -ItemType Directory -Force $Out | Out-Null
Compress-Archive -Path $folder -DestinationPath (Join-Path $Out "galatsa-portable-windows-x86_64.zip") -Force
Remove-Item -Recurse -Force $work
