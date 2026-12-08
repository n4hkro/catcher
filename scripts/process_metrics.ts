import { execFile } from "node:child_process";
import { promisify } from "node:util";
const exec = promisify(execFile);
export async function browserProcesses(profile: string) {
  if (process.platform !== "win32") return { supported: false, reason: "Windows process sampler; Linux CI runs functional checks" };
  const literal = profile.replace(/'/g, "''");
  const script = `$all=Get-CimInstance Win32_Process; $ids=[System.Collections.Generic.HashSet[int]]::new();
foreach($p in $all){if($p.Name -eq 'chrome.exe' -and $p.CommandLine.Contains('${literal}')){[void]$ids.Add($p.ProcessId)}}
for($n=0;$n -lt 6;$n++){foreach($p in $all){if($ids.Contains([int]$p.ParentProcessId)){[void]$ids.Add($p.ProcessId)}}}
$rss=0;$cpu=0;foreach($id in $ids){$p=Get-Process -Id $id -ErrorAction SilentlyContinue;if($p){$rss+=$p.WorkingSet64;$cpu+=$p.CPU}}
@{supported=$true;processes=$ids.Count;workingSetBytes=$rss;cpuSeconds=$cpu}|ConvertTo-Json -Compress`;
  const { stdout } = await exec("powershell.exe", ["-NoProfile", "-Command", script], { timeout: 20_000, windowsHide: true });
  return JSON.parse(stdout) as { supported: boolean; processes: number; workingSetBytes: number; cpuSeconds: number };
}
