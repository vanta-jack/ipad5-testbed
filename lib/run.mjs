// Loads pages in Safari on an iOS 16.4 "iPad (5th generation)" simulator and reports pass / killed / error per load.
// See README.md for arguments and the result-file format.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LIB = path.dirname(fileURLToPath(import.meta.url));
const VERSION = fs.readFileSync(path.join(LIB, "..", "VERSION"), "utf8").trim();
const DEVICE_NAME = "ipad5-testbed";
const DEVICE_TYPE = "iPad (5th generation)";
const RUNTIME = "com.apple.CoreSimulator.SimRuntime.iOS-16-4";
const USAGE = `usage: ipad5-test (--dir <static build> | --url <url>)... [options]
  --dir <path>             serve this directory on the testbed origin and load it (repeatable)
  --url <url>              load this URL as is (repeatable)
  --path <path>            start path for --dir targets (default /)
  --ls <key=value>         localStorage entry set before the page's first load (repeatable, --dir only)
  --first <path>           path opened once before the first load, e.g. a login or pairing link (--dir only)
  --clear-storage          empty localStorage and sessionStorage before every load (--dir only)
  --proxy <prefix=origin>  forward a path prefix, including WebSocket upgrades, to a backend (repeatable, --dir only)
  --ready <css selector>   the page counts as drawn once this matches (--dir only; default: loaded with a non-empty body)
  --reps <n>               loads per target (default 1)
  --watch <seconds>        how long each load must stay alive (default 20)
  --cpu <factor>           give the simulator's WebKit processes 1/factor of wall time
  --mem <MB>               kill a page process whose memory footprint exceeds this
  --fail-on-js-error       uncaught errors make a load "error" (--dir only)
  --out <dir>              results.json, screenshots and logs (default runs/<timestamp>)
  --port <n>               testbed origin port (default 13901)
  --bench | --speedometer  measure CPU speed instead of grading a target (see docs/RUNBOOK.md)
  --ensure-device          create and boot the simulator, print its UDID, exit
exit status: 0 every load passed, 1 a load was killed or errored, 2 the testbed itself failed`;

const argv = process.argv.slice(2);
const FLAGS = new Set(["clear-storage", "fail-on-js-error", "bench", "speedometer", "ensure-device", "help"]);
const opts = {};
for (let i = 0; i < argv.length; i++) {
  const m = argv[i].match(/^--([a-z-]+)$/);
  if (!m) fail(`unexpected argument ${argv[i]}\n${USAGE}`);
  if (FLAGS.has(m[1])) opts[m[1]] = [true];
  else {
    if (argv[i + 1] === undefined) fail(`--${m[1]} needs a value`);
    (opts[m[1]] ??= []).push(argv[++i]);
  }
}
const all = (k) => opts[k] ?? [];
const one = (k, d) => all(k)[0] ?? d;
function fail(message) {
  console.error(`ipad5-test: ${message}`);
  process.exit(2);
}
if (opts.help) { console.log(USAGE); process.exit(0); }

const sim = (...a) => execFileSync("xcrun", ["simctl", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function ensureDevice() {
  const runtimes = JSON.parse(sim("list", "runtimes", "-j")).runtimes;
  if (!runtimes.some((r) => r.identifier === RUNTIME && r.isAvailable)) fail("iOS 16.4 simulator runtime is not installed; run bin/setup");
  const devices = JSON.parse(sim("list", "devices", "-j")).devices[RUNTIME] ?? [];
  let device = devices.find((d) => d.name === DEVICE_NAME && d.isAvailable);
  if (!device) {
    device = { udid: sim("create", DEVICE_NAME, DEVICE_TYPE, RUNTIME).trim(), state: "Shutdown" };
  }
  if (device.state !== "Booted") sim("bootstatus", device.udid, "-b");
  // simctl has no rotate command; backboardd takes the orientation from this notification (4 = landscape).
  try {
    sim("spawn", device.udid, "notifyutil", "-s", "com.apple.backboardd.rawOrientation", "4");
    sim("spawn", device.udid, "notifyutil", "-p", "com.apple.backboardd.rawOrientation");
    execFileSync("sleep", ["2"]);
  } catch {
    console.error("ipad5-test: warning: could not ask the simulator to rotate to landscape");
  }
  return device.udid;
}
function landscape(udid) {
  const png = path.join(os.tmpdir(), `ipad5-orientation-${process.pid}.png`);
  try {
    sim("io", udid, "screenshot", png);
    const header = fs.readFileSync(png);
    return header.readUInt32BE(16) > header.readUInt32BE(20);
  } catch { return false; } finally { fs.rmSync(png, { force: true }); }
}
if (opts["ensure-device"]) { console.log(ensureDevice()); process.exit(0); }

const special = opts.bench ? "bench" : opts.speedometer ? "speedometer" : null;
const targets = special
  ? [{ kind: special, name: special }]
  : [
      ...all("dir").map((d) => ({ kind: "dir", dir: path.resolve(d), name: path.basename(path.resolve(d)) })),
      ...all("url").map((u) => ({ kind: "url", url: u, name: new URL(u).host })),
    ];
if (targets.length === 0) fail(`nothing to load\n${USAGE}`);
for (const t of targets) if (t.kind === "dir" && !fs.existsSync(path.join(t.dir, "index.html"))) fail(`${t.dir} has no index.html`);
targets.forEach((t, i) => { if (targets.findIndex((x) => x.name === t.name) !== i) t.name += `-${i + 1}`; });
const dirOnly = ["ls", "proxy", "ready", "fail-on-js-error", "path", "first", "clear-storage"].filter((k) => opts[k]);
if (dirOnly.length && targets.some((t) => t.kind === "url"))
  fail(`--${dirOnly[0]} applies to --dir targets only: a --url page is on its own origin, which the testbed cannot write to or instrument`);

const startPath = one("path", "/");
const storage = all("ls").map((kv) => {
  const i = kv.indexOf("=");
  if (i < 1) fail(`--ls wants key=value, got ${kv}`);
  return [kv.slice(0, i), kv.slice(i + 1)];
});
const proxies = all("proxy").map((p) => {
  const i = p.indexOf("=");
  if (i < 1) fail(`--proxy wants /prefix=http://host:port, got ${p}`);
  return { prefix: p.slice(0, i).replace(/\/$/, ""), backend: new URL(p.slice(i + 1)) };
});
const reps = Number(one("reps", "1"));
const watchSec = Number(one("watch", special === "speedometer" ? "300" : "20"));
const port = Number(one("port", "13901"));
const origin = `http://127.0.0.1:${port}`;
const out = path.resolve(one("out", `runs/${new Date().toISOString().replace(/[:.]/g, "-")}`));
fs.mkdirSync(out, { recursive: true });
const udid = ensureDevice();

// ---- testbed origin: static files with the probe injected, storage preset, proxies ----
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png", ".jpg": "image/jpeg",
  ".svg": "image/svg+xml", ".ico": "image/x-icon", ".wasm": "application/wasm", ".woff2": "font/woff2",
  ".woff": "font/woff", ".ttf": "font/ttf", ".map": "application/json", ".txt": "text/plain",
};
const probe = `<script>window.__ipad5=${JSON.stringify({ ready: one("ready", "") })};${fs.readFileSync(path.join(LIB, "probe.js"), "utf8")}</script>`;
let current = null; // { target, next, beats }
let goRequests = 0;
const readBody = (req) => new Promise((resolve) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
});
const proxyFor = (p) => proxies.find((x) => p === x.prefix || p.startsWith(x.prefix + "/"));
const server = http.createServer(async (req, res) => {
  const p = new URL(req.url, origin).pathname;
  const html = (body) => res.writeHead(200, { "content-type": TYPES[".html"], "cache-control": "no-store" }).end(body);
  if (p === "/__t/beat") {
    try { current?.beats.push({ at: Date.now(), ...JSON.parse(await readBody(req)) }); } catch {}
    return void res.writeHead(204).end();
  }
  if (p === "/__t/go") {
    goRequests++;
    // Storage is set on this origin before the first byte of the page loads; then navigate.
    return void html(`<!doctype html><script>
      ${opts["clear-storage"] && !current?.setup ? "try{localStorage.clear();sessionStorage.clear();}catch(e){}" : ""}
      ${JSON.stringify(current?.target.kind === "dir" && !current.setup ? storage : [])}.forEach(function(kv){localStorage.setItem(kv[0],kv[1]);});
      setTimeout(function(){location.replace(${JSON.stringify(current?.next ?? "/")});},300);
    </script>`);
  }
  if (p === "/__t/bench") return void html(fs.readFileSync(path.join(LIB, "bench.html")));
  if (p.startsWith("/Speedometer2.1/")) {
    // Same-origin copy of Speedometer 2.1 so the score can be reported back.
    try {
      const body = Buffer.from(await (await fetch("https://browserbench.org" + req.url)).arrayBuffer());
      const reporter = `<script>setInterval(function(){var m=document.body.innerText.match(/Score : ([\\d.]+) rpm/);if(m&&!window.__sent){window.__sent=1;navigator.sendBeacon("/__t/beat",JSON.stringify({phase:"speedometer",score:+m[1]}));}},1000)</script>`;
      res.writeHead(200, { "content-type": TYPES[path.extname(p)] ?? "application/octet-stream" });
      res.end(p.endsWith("InteractiveRunner.html") ? Buffer.concat([body, Buffer.from(reporter)]) : body);
    } catch { res.writeHead(502).end(); }
    return;
  }
  const via = proxyFor(p);
  if (via) {
    const up = http.request({ host: via.backend.hostname, port: via.backend.port, method: req.method, path: req.url, headers: req.headers },
      (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on("error", () => res.writeHead(502).end());
    return void req.pipe(up);
  }
  const dir = current?.target.dir;
  if (!dir) return void res.writeHead(404).end();
  let file = path.join(dir, decodeURIComponent(p));
  if (!file.startsWith(dir)) return void res.writeHead(403).end();
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
  if (!fs.existsSync(file)) {
    // Single-page-app fallback for routes; a missing asset stays a 404.
    if (path.extname(p)) return void res.writeHead(404).end();
    file = path.join(dir, "index.html");
  }
  const ext = path.extname(file);
  if (ext === ".html") {
    const text = fs.readFileSync(file, "utf8");
    return void html(/<head[^>]*>/i.test(text) ? text.replace(/<head[^>]*>/i, (h) => h + probe) : probe + text);
  }
  res.writeHead(200, { "content-type": TYPES[ext] ?? "application/octet-stream", "cache-control": "no-store" });
  fs.createReadStream(file).pipe(res);
});
server.on("upgrade", (req, socket, head) => {
  const via = proxyFor(new URL(req.url, origin).pathname);
  if (!via) return socket.destroy();
  const up = net.connect(Number(via.backend.port), via.backend.hostname, () => {
    up.write(`${req.method} ${req.url} HTTP/1.1\r\n` + Object.entries(req.headers).map(([k, v]) => `${k}: ${v}`).join("\r\n") + "\r\n\r\n");
    up.write(head);
    socket.pipe(up).pipe(socket);
  });
  up.on("error", () => socket.destroy());
  socket.on("error", () => up.destroy());
});
await new Promise((resolve) => {
  server.once("error", (e) => fail(`cannot listen on ${origin}: ${e.message}`));
  server.listen(port, "127.0.0.1", resolve);
});

// ---- CPU / memory limits for the whole run ----
const constrainJs = path.join(LIB, "constrain.mjs");
const limits = ["cpu", "mem"].flatMap((k) => (one(k) ? [`--${k}`, one(k)] : []));
const limiter = limits.length
  ? spawn(process.execPath, [constrainJs, "--udid", udid, ...limits, "--log", path.join(out, "constrain.jsonl")], { stdio: "ignore" })
  : null;
let released = false;
const release = () => {
  if (released) return;
  released = true;
  limiter?.kill("SIGTERM");
  // A throttle that dies mid-cycle would leave WebKit stopped; always continue the device's processes.
  try { execFileSync(process.execPath, [constrainJs, "--udid", udid, "--release"], { stdio: "ignore" }); } catch {}
};
process.on("exit", release);
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => process.exit(2));

// ---- one load ----
const safariData = path.join(process.env.HOME, "Library/Developer/CoreSimulator/Devices", udid, "data/Library/Safari");
const freshSafari = async () => {
  try { sim("terminate", udid, "com.apple.mobilesafari"); } catch {}
  await sleep(1000);
  // Restored tabs would compete with the page under test.
  if (fs.existsSync(safariData))
    for (const f of fs.readdirSync(safariData)) if (/^(SafariTabs|BrowserState)\.db/.test(f)) fs.rmSync(path.join(safariData, f), { force: true });
};
const crashDir = path.join(process.env.HOME, "Library/Logs/DiagnosticReports");
const crashReports = () => new Set(fs.existsSync(crashDir) ? fs.readdirSync(crashDir) : []);
const cpuSec = (t) => t.split(/[:.]/).map(Number).reduce((a, n, i, arr) => (i === arr.length - 1 ? a + n / 100 : a * 60 + n), 0);
// Simulator WebKit processes are host processes, so their memory and CPU are visible from here.
const sampleWebKit = () => {
  const rows = execFileSync("ps", ["-axo", "pid=,ppid=,rss=,cputime=,command="], { encoding: "utf8" }).split("\n")
    .map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/)).filter(Boolean);
  // launchd_sim for this device is the parent of every process inside it.
  const root = rows.find((m) => m[5].includes("launchd_sim") && m[5].includes(udid));
  return rows.filter((m) => root && m[2] === root[1] && /com\.apple\.WebKit\.(WebContent|GPU|Networking)/.test(m[5]))
    .map((m) => ({ pid: Number(m[1]), kind: m[5].match(/WebKit\.(WebContent|GPU|Networking)/)[1], rssMb: Math.round(Number(m[3]) / 1024), cpu: cpuSec(m[4]) }));
};
const watch = async (seconds, done) => {
  const peak = {};
  const until = Date.now() + seconds * 1000;
  while (Date.now() < until && !done()) {
    for (const p of sampleWebKit()) {
      const k = `${p.kind}:${p.pid}`;
      peak[k] = { kind: p.kind, pid: p.pid, peakRssMb: Math.max(peak[k]?.peakRssMb ?? 0, p.rssMb), cpuSec: p.cpu, lastSeen: Date.now() };
    }
    await sleep(500);
  }
  const end = Date.now();
  return Object.values(peak).map(({ lastSeen, ...p }) => ({ ...p, goneBeforeEnd: end - lastSeen > 2000 }));
};
const TERMINATION = /processDidTerminate|WebProcessProxy::didClose|jetsam/i;
const terminationLines = (seconds) => {
  let text = "";
  try {
    text = sim("spawn", udid, "log", "show", "--last", `${Math.ceil(seconds) + 5}s`, "--style", "compact", "--predicate",
      '(process == "MobileSafari" OR process == "com.apple.WebKit.WebContent" OR process == "com.apple.WebKit.GPU") AND (eventMessage CONTAINS[c] "didTerminate" OR eventMessage CONTAINS[c] "didClose" OR eventMessage CONTAINS[c] "jetsam")');
  } catch (e) { text = String(e.stderr ?? e); }
  return text.split("\n").filter((l) => TERMINATION.test(l));
};

const summarise = (beats, end) => {
  const loads = [];
  for (const b of beats) {
    if (!b.loadId) continue;
    let l = loads.find((x) => x.id === b.loadId);
    if (!l) loads.push((l = { id: b.loadId, first: b.at, last: b.at, ready: false, pagehide: false, errors: [], stall: 0, busy: 0 }));
    l.last = b.at;
    l.ready ||= b.ready === true;
    l.pagehide ||= b.phase === "pagehide";
    l.errors.push(...(b.errors ?? []));
    l.stall = Math.max(l.stall, b.longestStallMs ?? 0);
    l.busy = Math.max(l.busy, b.busyMs ?? 0);
    if (b.vw) l.viewport = { width: b.vw, height: b.vh, dpr: b.dpr, hardwareConcurrency: b.hc, standalone: b.standalone };
    if (b.ua) l.userAgent = b.ua;
  }
  // A page that went silent without pagehide was killed; so was one that was loaded again without navigating away.
  const silent = loads.filter((l) => !l.pagehide && end - l.last > 3000);
  const reloaded = loads.slice(0, -1).filter((l) => !l.pagehide);
  return { loads, diedAfterMs: silent[0] ? silent[0].last - silent[0].first : reloaded[0] ? reloaded[0].last - reloaded[0].first : null };
};

const reachable = async (url) => {
  try { await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(15000) }); return true; } catch { return false; }
};

// Opens the testbed's /__t/go page in a fresh Safari and confirms Safari actually requested it. On a slow machine
// Safari can come up on its start page and drop the URL, so the open is repeated, and every attempt is recorded.
const navLog = path.join(out, "navigation.log");
const note = (line, loud) => {
  fs.appendFileSync(navLog, `${new Date().toISOString()} ${line}\n`);
  // Anything other than a first-time success also goes to the console, where a CI log shows it.
  if (loud) console.error(`ipad5-test: ${line}`);
};
const openUrl = (url) => new Promise((resolve) => {
  // Not synchronous: the testbed server must keep answering while simctl waits for Safari.
  const child = spawn("xcrun", ["simctl", "openurl", udid, url], { stdio: ["ignore", "ignore", "pipe"] });
  let err = "";
  child.stderr.on("data", (d) => (err += d));
  const timer = setTimeout(() => child.kill("SIGKILL"), 60000);
  child.on("close", (status, signal) => { clearTimeout(timer); resolve({ status: status ?? `killed by ${signal}`, error: err.trim().split("\n")[0] || null }); });
  child.on("error", (e) => { clearTimeout(timer); resolve({ status: null, error: e.message }); });
});
const safariRunning = () => { try { return /com\.apple\.mobilesafari/.test(sim("spawn", udid, "launchctl", "list")); } catch { return null; } };
// A cold Safari on a busy machine (a CI runner just after the simulator booted) can take over 20 s to open a URL.
const GO_WAIT_MS = 45000;
const PAGE_WAIT_MS = 60000;
// The page's first telemetry beat: the moment the watch window starts.
const firstBeat = async () => {
  const t0 = Date.now();
  while (Date.now() - t0 < PAGE_WAIT_MS && !current.beats.some((b) => b.loadId)) await sleep(100);
  return current.beats.some((b) => b.loadId) ? Date.now() - t0 : null;
};
const navigate = async (label, url, expectGo, arm) => {
  const nav = { attempts: [], goRequested: expectGo ? false : null };
  const started = Date.now();
  for (let attempt = 1; attempt <= 4 && !nav.goRequested; attempt++) {
    // Attempts 1 and 4 start Safari from nothing; 2 and 3 ask the Safari that is already up again.
    if (attempt === 1 || attempt === 4) await freshSafari();
    // Beats count for this load only once the previous page is gone.
    if (attempt === 1) arm();
    const before = goRequests;
    // Self-test hook: reproduce Safari coming up on its start page without the URL, as seen on loaded CI runners.
    const dropped = attempt === 1 && process.env.IPAD5_SELFTEST_DROP_FIRST_OPEN === "1";
    if (dropped) { try { sim("launch", udid, "com.apple.mobilesafari"); } catch {} }
    const opened = dropped ? { status: "dropped for self-test", error: null } : await openUrl(url);
    const a = { attempt, freshSafari: attempt === 1 || attempt === 4, openurlStatus: opened.status, openurlError: opened.error, goRequestedAfterMs: null };
    nav.attempts.push(a);
    if (!expectGo) { note(`${label} attempt ${attempt}: openurl status ${opened.status}${opened.error ? ` (${opened.error})` : ""}`, opened.status !== 0); if (opened.status === 0) break; continue; }
    const t0 = Date.now();
    while (Date.now() - t0 < (dropped ? 5000 : GO_WAIT_MS) && goRequests === before) await sleep(200);
    if (goRequests > before) { a.goRequestedAfterMs = Date.now() - t0; nav.goRequested = true; }
    note(`${label} attempt ${attempt}: openurl status ${opened.status}${opened.error ? ` (${opened.error})` : ""}; ` +
      (nav.goRequested ? `/__t/go requested after ${a.goRequestedAfterMs} ms` : `/__t/go not requested within ${Math.round((Date.now() - t0) / 1000)} s; Safari running: ${safariRunning()}`), attempt > 1 || !nav.goRequested);
  }
  nav.tookMs = Date.now() - started;
  return nav;
};

let setup = null;
if (opts.first) {
  current = null;
  const nav = await navigate("setup", `${origin}/__t/go`, true, () => { current = { target: targets[0], next: one("first"), beats: [], setup: true }; });
  setup = { path: one("first").split(/[?#]/)[0], ...nav, pageLoaded: false, ready: null };
  setup.pageLoaded = nav.goRequested && (await firstBeat()) !== null;
  if (setup.pageLoaded) {
    // The setup page (a login or pairing link) is done once the app it leads to draws; a fixed pause is too short
    // on a slow runner. Safari is terminated before the first load, so the session also needs time to reach disk.
    if (one("ready")) {
      const t0 = Date.now();
      const drew = () => current.beats.some((b) => b.ready === true);
      while (Date.now() - t0 < PAGE_WAIT_MS && !drew()) await sleep(200);
      setup.ready = drew();
    }
    await sleep(setup.ready ? 5000 : 8000);
  }
  note(`setup: the --first page ${!setup.pageLoaded ? "never loaded" : setup.ready === false ? `loaded, but nothing matched ${one("ready")} within ${PAGE_WAIT_MS / 1000} s` : setup.ready ? "loaded and led to a drawn page" : "loaded"}`, !setup.pageLoaded || setup.ready === false);
}
const results = [];
let n = 0;
for (let rep = 1; rep <= reps; rep++) {
  for (const target of targets) {
    const id = `${String(++n).padStart(2, "0")}-${target.name.replace(/[^\w.-]+/g, "_")}-rep${rep}`;
    const next = { dir: startPath, url: target.url, bench: "/__t/bench", speedometer: "/Speedometer2.1/InteractiveRunner.html?startAutomatically=true" }[target.kind];
    current = null;
    const r = { id, target: target.kind === "dir" ? target.dir : (target.url ?? target.kind), kind: target.kind, rep };
    try {
      if (target.kind === "url" && !(await reachable(target.url))) throw new Error("URL is not reachable from this machine");
      const before = crashReports();
      r.navigation = await navigate(id, target.kind === "url" ? target.url : `${origin}/__t/go`, target.kind !== "url", () => { current = { target, next, beats: [] }; });
      // The watch window starts when the page starts, not when Safari was asked to open it.
      const instrumented = target.kind === "dir" && r.navigation.goRequested;
      if (instrumented) r.navigation.pageStartedAfterMs = await firstBeat();
      const loaded = !instrumented || r.navigation.pageStartedAfterMs !== null;
      if (instrumented && !loaded) note(`${id}: /__t/go was served but the page sent nothing within ${PAGE_WAIT_MS / 1000} s`, true);
      const started = Date.now();
      const scored = () => special && current.beats.some((b) => b.phase === special);
      const processes = r.navigation.goRequested === false || !loaded ? [] : await watch(watchSec, scored);
      await sleep(1000);
      const ended = Date.now();
      const shot = `${id}.png`;
      try { sim("io", udid, "screenshot", path.join(out, shot)); r.screenshot = shot; } catch {}
      const lines = terminationLines((ended - started) / 1000);
      if (lines.length) fs.writeFileSync(path.join(out, `${id}.webkit-log.txt`), lines.join("\n") + "\n");
      const { loads, diedAfterMs } = summarise(current.beats, ended);
      const first = loads[0];
      const jsErrors = loads.flatMap((l) => l.errors);
      Object.assign(r, {
        pageLoads: target.kind === "url" ? null : loads.length,
        drawn: target.kind === "url" ? null : loads.some((l) => l.ready),
        diedAfterMs,
        startupBusyMs: first?.busy ?? null,
        longestStallMs: first ? Math.max(...loads.map((l) => l.stall)) : null,
        jsErrors,
        viewport: first?.viewport ?? null,
        userAgent: first?.userAgent ?? null,
        webkitTerminations: lines.length,
        crashReports: [...crashReports()].filter((f) => !before.has(f)),
        processes,
        durationMs: ended - started,
      });
      const score = current.beats.find((b) => b.phase === special);
      if (special) {
        const { at, phase, ...measured } = score ?? {};
        r.measured = score ? measured : null;
        [r.verdict, r.reason] = score ? ["pass", "measured"] : ["error", "no result within the watch window"];
      } else if (lines.length > 0) [r.verdict, r.reason] = ["killed", "WebKit reported a page process termination"];
      else if (diedAfterMs !== null) [r.verdict, r.reason] = ["killed", loads.length > 1 ? "the page was reloaded without navigating away" : "the page stopped responding without a pagehide"];
      else if (target.kind === "url") [r.verdict, r.reason] = ["pass", "no page process termination (the page itself is not instrumented)"];
      else if (r.navigation.goRequested === false) [r.verdict, r.reason] = ["error", `Safari never requested the testbed page after ${r.navigation.attempts.length} attempts (see navigation.log)`];
      else if (!first) [r.verdict, r.reason] = ["error", "the page never loaded"];
      else if (!r.drawn) [r.verdict, r.reason] = ["error", one("ready") ? `nothing matched ${one("ready")}` : "the page never finished loading with content"];
      else if (opts["fail-on-js-error"] && jsErrors.length) [r.verdict, r.reason] = ["error", "uncaught JavaScript error"];
      else [r.verdict, r.reason] = ["pass", "drawn and alive for the whole watch window"];
    } catch (e) {
      [r.verdict, r.reason] = ["error", `testbed failure: ${String(e.stderr || e.message || e).trim().split("\n")[0]}`];
      r.testbedFailure = true;
    }
    results.push(r);
    const web = (r.processes ?? []).filter((p) => p.kind === "WebContent").map((p) => `${p.peakRssMb}MB${p.goneBeforeEnd ? "(gone)" : ""}`).join(",");
    console.log(`${r.verdict.toUpperCase().padEnd(7)} ${id}  ${r.reason}` + (r.measured ? `  ${JSON.stringify(r.measured)}` : "") +
      (r.processes ? `  [stall ${r.longestStallMs ?? "-"}ms, page RSS ${web || "-"}]` : ""));
  }
}
release();
try { sim("terminate", udid, "com.apple.mobilesafari"); } catch {}

const xcode = (() => { try { return execFileSync("xcodebuild", ["-version"], { encoding: "utf8" }).split("\n")[0]; } catch { return null; } })();
// The page's own viewport when a load reported one; older simctl screenshots stay portrait-shaped after rotation.
const seen = results.map((r) => r.viewport).find((v) => v && v.width);
const orientation = (seen ? seen.width > seen.height : landscape(udid)) ? "landscape" : "portrait";
if (orientation === "portrait") console.error("ipad5-test: warning: the simulator was in portrait (768 px wide), not landscape");
const ok = results.every((r) => r.verdict === "pass");
fs.writeFileSync(path.join(out, "results.json"), JSON.stringify({
  schema: 1,
  testbed: { version: VERSION, device: DEVICE_TYPE, runtime: "iOS 16.4", xcode, orientation, limits: { cpuFactor: one("cpu") ? Number(one("cpu")) : null, memMb: one("mem") ? Number(one("mem")) : null }, watchSeconds: watchSec },
  ok,
  ...(setup ? { setup } : {}),
  loads: results,
}, null, 2) + "\n");
console.log(`${ok ? "ok" : "FAILED"}: ${results.filter((r) => r.verdict === "pass").length}/${results.length} passed; ${path.join(out, "results.json")}`);
process.exit(results.some((r) => r.testbedFailure) ? 2 : ok ? 0 : 1);
