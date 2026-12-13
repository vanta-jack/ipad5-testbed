// Injected into HTML served from --dir. Reports liveness and main-thread stalls; never page content.
(function () {
  var cfg = window.__ipad5 || {};
  var loadId = Math.random().toString(36).slice(2, 8);
  var t0 = Date.now(), errors = [], longest = 0, busy = 0, last = performance.now();
  function ready() {
    try {
      if (cfg.ready) return !!document.querySelector(cfg.ready);
      return document.readyState === "complete" && !!document.body && document.body.childElementCount > 0;
    } catch (e) { return false; }
  }
  function send(phase) {
    var json = JSON.stringify({
      phase: phase, loadId: loadId, ms: Date.now() - t0, path: location.pathname, ready: ready(),
      nodes: document.getElementsByTagName("*").length,
      vw: innerWidth, vh: innerHeight, dpr: devicePixelRatio, hc: navigator.hardwareConcurrency,
      standalone: navigator.standalone === true, ua: phase === "start" ? navigator.userAgent : undefined,
      errors: errors.splice(0), longestStallMs: Math.round(longest), busyMs: Math.round(busy),
    });
    if (phase === "pagehide" && navigator.sendBeacon) navigator.sendBeacon("/__t/beat", json);
    else { var x = new XMLHttpRequest(); x.open("POST", "/__t/beat", true); x.send(json); }
  }
  addEventListener("error", function (e) { errors.push(String(e.message || e.type).slice(0, 200)); }, true);
  addEventListener("unhandledrejection", function (e) { errors.push(("rejection: " + String(e.reason)).slice(0, 200)); });
  addEventListener("pagehide", function () { send("pagehide"); });
  // Timer drift measures main-thread stalls; PerformanceObserver longtask is absent in Safari 16.
  setInterval(function () {
    var now = performance.now(), gap = now - last - 50;
    if (gap > 50) { busy += gap; if (gap > longest) longest = gap; }
    last = now;
  }, 50);
  send("start");
  setInterval(function () { send("beat"); }, 500);
})();
