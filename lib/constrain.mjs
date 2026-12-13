#!/usr/bin/env node
// Applies iPad-class limits to the simulator's WebKit processes (they are ordinary host processes).
//   --cpu <factor>      duty-cycle SIGSTOP/SIGCONT so WebContent/GPU/Networking get 1/factor of wall time
//   --mem <MB>          SIGKILL any WebContent whose phys_footprint exceeds this, as jetsam does
//   --period <ms>       throttle period (default 50)
//   --release        only SIGCONT every WebKit process in the device and exit (run after stopping a throttle)
// usage: constrain.mjs --udid <UDID> [--cpu 4] [--mem 650] [--log constrain.jsonl]
import { execFileSync } from "node:child_process";
import fs from "node:fs";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : fallback;
};
const udid = arg("udid");
if (!udid) { console.error("constrain.mjs: --udid is required"); process.exit(2); }
const factor = Number(arg("cpu", "1"));
const memLimitMb = Number(arg("mem", "0"));
const period = Number(arg("period", "50"));
const logFile = arg("log", "");
const log = (entry) => {
  const line = JSON.stringify({ at: Date.now(), ...entry });
  console.log(line);
  if (logFile) fs.appendFileSync(logFile, line + "\n");
};

// launchd_sim for this device is the ancestor of every process inside it.
const simPids = () => {
  const rows = execFileSync("ps", ["-axo", "pid=,ppid=,command="], { encoding: "utf8" }).split("\n")
    .map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), command: m[3] }));
  const root = rows.find((r) => r.command.includes("launchd_sim") && r.command.includes(udid));
  if (!root) return [];
  return rows.filter((r) => r.ppid === root.pid && /com\.apple\.WebKit\.(WebContent|GPU|Networking)/.test(r.command))
    .map((r) => ({ pid: r.pid, kind: r.command.match(/WebKit\.(WebContent|GPU|Networking)/)[1] }));
};
const footprintMb = (pid) => {
  try {
    const out = execFileSync("footprint", ["-p", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const m = out.match(/Footprint:\s*([\d.]+)\s*(KB|MB|GB)/i);
    if (!m) return 0;
    return Number(m[1]) * { KB: 1 / 1024, MB: 1, GB: 1024 }[m[2].toUpperCase()];
  } catch {
    return 0;
  }
};
const signal = (pids, sig) => {
  for (const p of pids) try { process.kill(p.pid, sig); } catch {}
};
// Must yield to the event loop, or SIGTERM is never delivered and the throttle outlives its caller.
const nap = (ms) => new Promise((r) => setTimeout(r, ms));

let pids = simPids();
let stopped = [];
const resume = () => signal(stopped, "SIGCONT");
// On the way out, continue every WebKit process in the device, not only the last set we stopped.
const release = () => { resume(); try { signal(simPids(), "SIGCONT"); } catch {} };
for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(s, () => { release(); process.exit(0); });
process.on("exit", resume);
release();
if (process.argv.includes("--release")) process.exit(0);
log({ event: "start", udid, factor, memLimitMb, pids });

let lastScan = 0, lastMem = 0, lastReport = Date.now(), ranMs = 0, heldMs = 0;
for (;;) {
  const now = Date.now();
  if (memLimitMb > 0 && now - lastMem > 500) {
    lastMem = now;
    for (const p of pids.filter((x) => x.kind === "WebContent")) {
      const mb = footprintMb(p.pid);
      if (mb > memLimitMb) {
        log({ event: "jetsam", pid: p.pid, footprintMb: Math.round(mb), limitMb: memLimitMb });
        try { process.kill(p.pid, "SIGKILL"); } catch {}
      }
    }
  }
  if (factor <= 1) {
    pids = simPids();
    await nap(250);
    continue;
  }
  // Run slice, then hold; the process scan happens while held so it never adds run time.
  const a = performance.now();
  await nap(period / factor);
  stopped = pids;
  signal(stopped, "SIGSTOP");
  const b = performance.now();
  if (now - lastScan > 500) { pids = simPids(); lastScan = now; signal(pids, "SIGSTOP"); stopped = pids; }
  const left = period - period / factor - (performance.now() - b);
  if (left > 0) await nap(left);
  resume();
  stopped = [];
  ranMs += b - a;
  heldMs += performance.now() - b;
  if (now - lastReport > 5000) {
    log({ event: "duty", achievedFactor: +((ranMs + heldMs) / ranMs).toFixed(2), targets: pids.length });
    lastReport = now; ranMs = 0; heldMs = 0;
  }
}
