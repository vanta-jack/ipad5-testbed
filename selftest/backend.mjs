#!/usr/bin/env node
// Tiny backend for the self-test: POST /api/login with the fixed token sets a session cookie, GET /api/me needs it.
import http from "node:http";
const TOKEN = "selftest-token"; // not a secret
// New on every start, so a cookie left in the simulator by an earlier run is not a session.
const SESSION = Math.random().toString(36).slice(2);
http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    if (req.method === "POST" && req.url === "/api/login") {
      if (body !== TOKEN) return void res.writeHead(401).end();
      return void res.writeHead(204, { "set-cookie": `selftest=${SESSION}; Path=/; Max-Age=600` }).end();
    }
    if (req.url === "/api/me") return void res.writeHead((req.headers.cookie ?? "").split("; ").includes(`selftest=${SESSION}`) ? 200 : 401).end();
    res.writeHead(404).end();
  });
}).listen(Number(process.argv[2] ?? 13902), "127.0.0.1");
