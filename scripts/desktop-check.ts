// SPDX-License-Identifier: GPL-3.0-or-later

// Runs the desktop app's checks (apps/desktop/src/check.ts) against a built
// app, each in a fresh data folder: the store's contract, the main flow
// (make, save as a file, change, save in place, open again), and a program
// killed in the middle of its work whose next start offers that work, and
// the page's settings kept from one start to the next.
//
// Usage: node scripts/desktop-check.ts <path to the built app's program>
//          [--portable] [--coarse-maps]
//
// --portable: the program is the portable edition's start script; its own
// galatsa-data folder is used, not a fresh data folder per check.
//
// --coarse-maps: the fine map data is not there (a Linux package without
// galatsa-map-data, docs/adr/0081): the check "map" expects a coarser map, and
// that the user is told.
//
// On Linux it needs a display: run it under xvfb-run, with
// `env -u WAYLAND_DISPLAY GDK_BACKEND=x11` on a machine with a Wayland
// session (else the window shows on the user's screen).

import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const program = process.argv[2];
const portable = process.argv.includes("--portable");
const coarseMaps = process.argv.includes("--coarse-maps");
if (program === undefined || !existsSync(program)) {
  console.error("Usage: node scripts/desktop-check.ts <path to the built app>");
  process.exit(2);
}

/** How long one check may take: a cold start of the web view in CI is slow. */
const CHECK_MS = 180_000;

interface Run {
  readonly child: ChildProcess;
  readonly out: string;
  readonly log: string[];
}

function start(
  check: string,
  data: string,
  extra: Record<string, string> = {},
  args: string[] = [],
): Run {
  mkdirSync(data, { recursive: true });
  const out = join(data, `${check}.json`);
  const log: string[] = [];
  const child = spawn(program!, args, {
    env: {
      ...process.env,
      ...(portable ? {} : { GALATSA_DATA_DIR: join(data, "app") }),
      GALATSA_CHECK: check,
      GALATSA_CHECK_OUT: out,
      ...extra,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout?.on("data", (b: Buffer) => log.push(b.toString()));
  child.stderr?.on("data", (b: Buffer) => log.push(b.toString()));
  return { child, out, log };
}

/** Waits for the check's result file; the result, or a failure with the app's output. */
async function result(run: Run, ms = CHECK_MS): Promise<Record<string, unknown>> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (existsSync(run.out)) {
      try {
        return JSON.parse(readFileSync(run.out, "utf8")) as Record<string, unknown>;
      } catch {
        // Written atomically, so a parse error is not a half file; try again.
      }
    }
    if (run.child.exitCode !== null && !existsSync(run.out))
      return {
        ok: false,
        error: `the app ended (${run.child.exitCode}) without a result`,
      };
    await new Promise((done) => setTimeout(done, 200));
  }
  return { ok: false, error: "no result in time" };
}

async function ended(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((done) => child.once("exit", () => done()));
}

const failures: string[] = [];

/**
 * GALATSA_DESKTOP_CHECKS, a list of names separated by commas, runs only
 * those checks (the measurement in the desktop workflow); without it, or
 * empty, every check runs.
 */
const listed = process.env["GALATSA_DESKTOP_CHECKS"] ?? "";
const only = listed === "" ? undefined : listed.split(",").map((n) => n.trim());

async function check(
  name: string,
  body: (data: string) => Promise<Record<string, unknown>>,
) {
  if (only !== undefined && !only.includes(name)) return;
  const data = mkdtempSync(join(tmpdir(), `galatsa-desktop-${name}-`));
  const began = Date.now();
  let outcome: Record<string, unknown>;
  try {
    outcome = await body(data);
  } catch (error) {
    outcome = { ok: false, error: String(error) };
  }
  const seconds = ((Date.now() - began) / 1000).toFixed(1);
  console.log(
    `${outcome["ok"] === true ? "ok  " : "FAIL"} ${name} (${seconds} s) ${JSON.stringify(outcome)}`,
  );
  if (outcome["ok"] !== true) failures.push(name);
  // On Windows the web view's processes can hold the folder for a moment
  // after the app has ended: try for a while, and leave it to the system's
  // temporary folder if it is still held (the check's result stands).
  try {
    rmSync(data, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  } catch (error) {
    console.warn(`Could not remove ${data}: ${String(error)}`);
  }
}

async function plain(
  check: string,
  data: string,
  extra?: Record<string, string>,
  args?: string[],
  ms?: number,
) {
  const run = start(check, data, extra, args);
  const outcome = await result(run, ms);
  if (run.child.exitCode === null) run.child.kill();
  await ended(run.child);
  if (outcome["ok"] !== true) outcome["log"] = run.log.join("").slice(-2000);
  return outcome;
}

await check("contract", (data) => plain("contract", data));
await check("flow", (data) =>
  plain("flow", data, { GALATSA_CHECK_FILE: join(data, "Blåbær talk.galatsa") }),
);
await check("given", async (data) => {
  // A file made by the flow, then given on the command line of a new start.
  const file = join(data, "Given talk.galatsa");
  const made = await plain("flow", data, { GALATSA_CHECK_FILE: file });
  if (made["ok"] !== true) return made;
  const opened = await plain("given", join(data, "second"), {}, [file]);
  return {
    ...opened,
    ok: opened["ok"] === true && opened["file"] === "Given talk.galatsa",
  };
});
// A presentation started with one screen: full screen and back, on every
// system (the Present button; a freeze shows as no result).
await check("present", (data) => plain("present", data));
// The same from a maximised window, as the app remembers it (window.json).
await check("present-maximised", (data) => {
  if (portable) return plain("present", data);
  mkdirSync(join(data, "app"), { recursive: true });
  writeFileSync(
    join(data, "app", "window.json"),
    JSON.stringify({ width: 900, height: 600, x: 40, y: 40, maximized: true }),
  );
  return plain("present", data);
});
/** How long the notes may take once the app is up (a freeze is not waited out in full). */
const NOTES_MS = 90_000;

/** The result that follows the waiting one in the same file. */
async function afterWaiting(run: Run, end: number): Promise<Record<string, unknown>> {
  while (
    Date.now() < end &&
    (!existsSync(run.out) || readFileSync(run.out, "utf8").includes('"waiting":true'))
  ) {
    if (run.child.exitCode !== null) break;
    await new Promise((done) => setTimeout(done, 200));
  }
  let outcome: Record<string, unknown>;
  try {
    outcome = JSON.parse(readFileSync(run.out, "utf8")) as Record<string, unknown>;
  } catch {
    outcome = { ok: false, error: "no result" };
  }
  if (run.child.exitCode === null) run.child.kill();
  await ended(run.child);
  if (outcome["ok"] !== true) outcome["log"] = run.log.join("").slice(-1500);
  return outcome;
}

// The notes window: a real key press (S) opens it; xdotool sends one, so
// this runs where xdotool is (Linux, under Xvfb).
const xdotool = spawnSync("xdotool", ["--version"]).status === 0;
if (xdotool)
  await check("notes", async (data) => {
    const run = start("notes", data);
    const end = Date.now() + CHECK_MS;
    while (Date.now() < end) {
      const now = existsSync(run.out) ? readFileSync(run.out, "utf8") : "";
      if (now.includes('"waiting":true')) break;
      await new Promise((done) => setTimeout(done, 200));
    }
    // Without a window manager the key reaches the page only after a
    // click in it (which is "next" in the presentation; it shows nothing,
    // since the presentation has one slide).
    spawnSync("sh", [
      "-c",
      'w=$(xdotool search --sync --name Galatsa | tail -1); xdotool windowfocus --sync "$w" mousemove --window "$w" 200 200 click 1 sleep 0.3 key s',
    ]);
    return afterWaiting(run, end);
  });
// On Windows and macOS "Present with notes window" is run as a command. A
// program that stops when the window is made leaves the waiting result.
// Not on Linux without xdotool (the packages' clean machines): WebKitGTK
// opens a window only from a real key press.
else if (process.platform !== "linux")
  await check("notes", (data) =>
    afterWaiting(start("notes-direct", data), Date.now() + NOTES_MS),
  );

/** The waiting result of a check that waits for the script, or null. */
async function waitingFor(
  run: Run,
  end: number,
): Promise<Record<string, unknown> | null> {
  while (Date.now() < end && run.child.exitCode === null) {
    const now = existsSync(run.out) ? readFileSync(run.out, "utf8") : "";
    if (now.includes('"waiting":true'))
      try {
        return JSON.parse(now) as Record<string, unknown>;
      } catch {
        // Read while it was being written: read it again.
      }
    await new Promise((done) => setTimeout(done, 200));
  }
  return null;
}

// Clicks a point of the app's page (in the page's pixels) and presses
// Ctrl+Z, as the user would (findings from the users, F3-19: undo from the
// keyboard in the app on Windows). PowerShell moves the mouse and presses the
// keys through the system (user32), so the web view gets them as from a user.
const PRESS_WINDOWS = `
param([int]$procId, [int]$x, [int]$y)
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class Press {
  [StructLayout(LayoutKind.Sequential)] public struct P { public int X; public int Y; }
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr w);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr w, ref P p);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);
}
"@
$w = (Get-Process -Id $procId).MainWindowHandle
if ($w -eq [IntPtr]::Zero) { Write-Output "no window"; exit 1 }
[Press]::SetForegroundWindow($w) | Out-Null
Start-Sleep -Milliseconds 300
$p = New-Object Press+P
$p.X = $x; $p.Y = $y
[Press]::ClientToScreen($w, [ref]$p) | Out-Null
[Press]::SetCursorPos($p.X, $p.Y) | Out-Null
[Press]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
[Press]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
Start-Sleep -Milliseconds 300
[Press]::keybd_event(0x11, 0, 0, [UIntPtr]::Zero)
[Press]::keybd_event(0x5A, 0, 0, [UIntPtr]::Zero)
[Press]::keybd_event(0x5A, 0, 2, [UIntPtr]::Zero)
[Press]::keybd_event(0x11, 0, 2, [UIntPtr]::Zero)
Write-Output "pressed at $($p.X),$($p.Y)"
`;

// Not on macOS: GitHub's machines do not let a program press keys there
// (it needs the accessibility permission).
if (xdotool || process.platform === "win32")
  await check("undo-key", async (data) => {
    const run = start("undo-key", data);
    const end = Date.now() + CHECK_MS;
    const waiting = await waitingFor(run, end);
    let pressed = "";
    if (waiting !== null) {
      const [x, y] = (waiting["at"] as [number, number]).map((v) =>
        Math.round(v * ((waiting["ratio"] as number) || 1)),
      ) as [number, number];
      // A press can be lost while the window is still settling (seen once
      // with xdotool in GitHub): press again while the page still waits. A
      // second Ctrl+Z that did arrive would take back two steps, which fails.
      for (let attempt = 0; attempt < 3; attempt++) {
        if (process.platform === "win32") {
          const script = join(data, "press.ps1");
          writeFileSync(script, PRESS_WINDOWS);
          const done = spawnSync("powershell", [
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            script,
            String(run.child.pid),
            String(x),
            String(y),
          ]);
          pressed =
            `${done.stdout?.toString() ?? ""}${done.stderr?.toString() ?? ""}`.trim();
        } else {
          spawnSync("sh", [
            "-c",
            `w=$(xdotool search --sync --name Galatsa | tail -1); xdotool windowfocus --sync "$w" mousemove --window "$w" ${x} ${y} click 1 sleep 0.3 key ctrl+z`,
          ]);
          pressed = `attempt ${attempt + 1}`;
        }
        const wait = Date.now() + 2000;
        while (Date.now() < wait && run.child.exitCode === null) {
          if (!readFileSync(run.out, "utf8").includes('"waiting":true')) break;
          await new Promise((done) => setTimeout(done, 100));
        }
        if (!readFileSync(run.out, "utf8").includes('"waiting":true')) break;
      }
    }
    const outcome = await afterWaiting(run, end);
    return pressed === "" ? outcome : { ...outcome, pressed };
  });
await check("measure", (data) => plain("measure", data));
await check("library", (data) => plain("library", data));
await check("killed", async (data) => {
  const work = start("work", data);
  const made = await result(work);
  // Killed, not closed: no chance to tidy up (SIGKILL; TerminateProcess on Windows).
  work.child.kill("SIGKILL");
  await ended(work.child);
  if (made["ok"] !== true) return { ...made, log: work.log.join("").slice(-2000) };
  const recovered = await plain("recover", data);
  const offers = (recovered["offers"] as { slot: string }[] | undefined) ?? [];
  return {
    ok: recovered["ok"] === true && offers.some((o) => o.slot === made["slot"]),
    made,
    recovered,
  };
});

await check("kept", async (data) => {
  // The page's settings outlast the program (the web view's storage, or the
  // app's own in the portable edition on macOS).
  const value = `kept ${Date.now()}`;
  const kept = await plain("keep", data, { GALATSA_CHECK_VALUE: value });
  if (kept["ok"] !== true) return kept;
  const read = await plain("kept", data);
  return { ...read, ok: read["ok"] === true && read["value"] === value };
});

await check("mode", async (data) => {
  // Advanced mode, and the menu on macOS (docs/adr/0047); the next start
  // is in it too.
  const switched = await plain("mode", data);
  if (switched["ok"] !== true) return switched;
  const read = await plain("mode-kept", data);
  return { ...read, ok: read["ok"] === true, switched };
});

await check("adjust", (data) =>
  // An image's colour matrix in the app's web view (docs/adr/0051).
  plain("adjust", data),
);

await check("pdf", (data) =>
  // A PDF's pages drawn by pdf.js in the app's web view (docs/adr/0054).
  plain("pdf", data),
);

await check("map", (data) =>
  // A map from the map data that comes with the app (docs/adr/0074), and lies
  // beside it (docs/adr/0081).
  plain("map", data, coarseMaps ? { GALATSA_CHECK_VALUE: "coarse" } : {}),
);

await check("pptx", (data) =>
  // A PowerPoint file's slides read in the app's web view (docs/adr/0055).
  plain("pptx", data),
);

await check("media", (data) =>
  // Videos in the app's web view (docs/adr/0064): which formats play is told.
  plain("media", data),
);

await check("pieces", (data) =>
  // How fast an asset's pieces go to the store and back (docs/adr/0065).
  plain("pieces", data),
);

/**
 * The sizes of the large files, in GiB (GALATSA_LARGE_GIB, separated by
 * commas): by default one small file (64 MiB), which tries the way a large
 * one goes in a few seconds; the measurement in the desktop workflow asks
 * for 1 and 4 GiB.
 */
const largeSizes = (process.env["GALATSA_LARGE_GIB"] || "0.0625")
  .split(",")
  .map((n) => Number(n.trim()))
  .filter((n) => n > 0);

/**
 * Runs bench/src/large-file.ts; its JSON. Where the workspace's packages are
 * not installed (the clean containers of the Linux packages), the script
 * built into one file (scripts/bundle-large-file.ts) named by
 * GALATSA_LARGE_FILE_SCRIPT.
 */
function largeFile(args: string[]): Record<string, unknown> {
  const bundled = process.env["GALATSA_LARGE_FILE_SCRIPT"] ?? "";
  const run = spawnSync(
    process.execPath,
    bundled !== ""
      ? [bundled, ...args]
      : ["--conditions=@galatsa/source", join("bench", "src", "large-file.ts"), ...args],
    { encoding: "utf8" },
  );
  if (run.status !== 0) throw new Error(`large-file.ts ${args[0]}: ${run.stderr}`);
  return JSON.parse(run.stdout) as Record<string, unknown>;
}

await check("large", async (data) => {
  // Saving and opening a large file (docs/adr/0067): a file with one large
  // asset opened, saved over itself and opened again in the app, timed and
  // with its memory; then the saved file read and its asset checked.
  const results: Record<string, unknown>[] = [];
  let ok = true;
  for (const gib of largeSizes) {
    const file = join(data, `Large ${gib} GiB.galatsa`);
    const made = largeFile(["make", file, String(Math.round(gib * 2 ** 30))]);
    const outcome = await plain("large", join(data, `app-${gib}`), {
      GALATSA_CHECK_FILE: file,
    });
    const checked =
      outcome["ok"] === true ? largeFile(["check", file, String(made["id"])]) : {};
    ok &&= outcome["ok"] === true && checked["ok"] === true;
    results.push({ gib, fileSize: made["fileSize"], ...outcome, checked: checked["ok"] });
    rmSync(file, { force: true });
  }
  return { ok, results };
});

/**
 * A long video to play to its end in the check "play" (GALATSA_PLAY_VIDEO,
 * its media type in GALATSA_PLAY_TYPE): the measurement in the desktop
 * workflow; without it, only the test videos' ways to play.
 */
const playVideo = process.env["GALATSA_PLAY_VIDEO"] ?? "";

await check("play", async (data) => {
  // Playing from the disk (docs/adr/0068): the ways a video plays, and a
  // long one played to its end with the program's memory.
  if (playVideo === "") return plain("play", data);
  const file = join(data, "Long video.galatsa");
  const made = largeFile([
    "make-video",
    file,
    playVideo,
    process.env["GALATSA_PLAY_TYPE"] || "video/webm",
  ]);
  const outcome = await plain(
    "play",
    join(data, "app"),
    { GALATSA_CHECK_FILE: file },
    [],
    // The video's length, and the time to open it.
    30 * 60_000,
  );
  rmSync(file, { force: true });
  return { ...outcome, videoBytes: made["size"] };
});

await check("beside", async (data) => {
  // Media beside the file (docs/adr/0069): saved with the choice on; the
  // file and its folder moved together, opened without reading the video,
  // played from the folder, saved without writing the video again; the
  // folder hidden, the file opened and saved, every reference kept.
  // It needs a fresh store for each run ("as on another machine"), which the
  // portable edition, with its one store beside the program, cannot give;
  // the packages' jobs run it with the same program.
  if (portable) return { ok: true, skipped: "the portable edition has one store" };
  const first = join(data, "first");
  const moved = join(data, "moved");
  mkdirSync(first, { recursive: true });
  const env = (dir: string) => ({ GALATSA_CHECK_FILE: join(dir, "Talk.galatsa") });
  const made = await plain("beside", join(data, "app"), env(first));
  if (made["ok"] !== true) return { ok: false, made };
  const mediaFile = join("Talk media", `${String(made["id"])}.webm`);
  const before = statSync(join(first, mediaFile));
  const fileBytes = readFileSync(join(first, "Talk.galatsa"));
  const inFile = fileBytes.includes(Buffer.from(`assets/${String(made["id"])}`));
  renameSync(first, moved);
  // A fresh store each time: as on another machine, nothing of it is there.
  const again = await plain("beside-again", join(data, "app2"), env(moved));
  const after = statSync(join(moved, mediaFile));
  const untouched =
    after.mtimeMs === before.mtimeMs &&
    after.ino === before.ino &&
    after.size === before.size;
  renameSync(join(moved, "Talk media"), join(moved, "Hidden"));
  const missing = await plain("beside-missing", join(data, "app3"), env(moved));
  const saved = readFileSync(join(moved, "Talk.galatsa"));
  const keptName = saved.includes(Buffer.from('"folder":"Talk media"'));
  return {
    ok:
      !inFile && again["ok"] === true && untouched && missing["ok"] === true && keptName,
    made,
    inFile,
    again,
    untouched,
    missing,
    keptName,
  };
});

if (failures.length > 0) {
  console.error(`Failed: ${failures.join(", ")}`);
  process.exit(1);
}
console.log("All desktop checks passed.");
