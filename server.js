// Health check service: monitors 3 real public APIs and exposes status at /health
// Plain Node.js (v18+), no dependencies. Run: node server.js

const http = require("http");

const PORT = process.env.PORT || 3000;
const CHECK_INTERVAL_MS = Number(process.env.CHECK_INTERVAL_MS) || 30_000; // how often each endpoint is checked
const TIMEOUT_MS = Number(process.env.TIMEOUT_MS) || 5_000; // an endpoint slower than this counts as down
const SLOW_MS = Number(process.env.SLOW_MS) || 1_500; // slower than this counts as degraded

// ENDPOINTS_JSON lets the tests point the service at local fake APIs
const ENDPOINTS = process.env.ENDPOINTS_JSON ? JSON.parse(process.env.ENDPOINTS_JSON) : [
  { name: "coingecko-crypto", url: "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd" },
  { name: "exchange-rates", url: "https://open.er-api.com/v6/latest/USD" },
  { name: "open-library-books", url: "https://openlibrary.org/search.json?q=things+fall+apart&limit=1" },
];

const startedAt = Date.now();

// In-memory state per endpoint
const state = {};
for (const e of ENDPOINTS) {
  state[e.name] = {
    name: e.name,
    url: e.url,
    status: "unknown", // up | degraded | down | unknown
    httpStatus: null,
    latencyMs: null,
    lastChecked: null,
    lastError: null,
    consecutiveFailures: 0,
    totalChecks: 0,
    totalFailures: 0,
  };
}

async function checkEndpoint(e) {
  const s = state[e.name];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const t0 = Date.now();

  try {
    const res = await fetch(e.url, {
      signal: controller.signal,
      headers: { "User-Agent": "health-check-service" },
    });
    const latency = Date.now() - t0;
    s.httpStatus = res.status;
    s.latencyMs = latency;

    if (res.ok) {
      s.status = latency > SLOW_MS ? "degraded" : "up";
      s.lastError = latency > SLOW_MS ? `slow response (${latency}ms)` : null;
      s.consecutiveFailures = 0;
    } else {
      throw new Error(`HTTP ${res.status}`);
    }
  } catch (err) {
    s.status = "down";
    s.latencyMs = Date.now() - t0;
    s.lastError = err.name === "AbortError" ? `timeout after ${TIMEOUT_MS}ms` : err.message;
    s.consecutiveFailures += 1;
    s.totalFailures += 1;
  } finally {
    clearTimeout(timer);
    s.totalChecks += 1;
    s.lastChecked = new Date().toISOString();
  }
}

// Check all endpoints in parallel so one slow service never delays the others
function runChecks() {
  return Promise.all(ENDPOINTS.map(checkEndpoint));
}

function buildReport() {
  const services = Object.values(state).map((s) => ({
    ...s,
    uptimePercent:
      s.totalChecks === 0
        ? null
        : Number((((s.totalChecks - s.totalFailures) / s.totalChecks) * 100).toFixed(2)),
  }));

  const down = services.filter((s) => s.status === "down").length;
  const degraded = services.filter((s) => s.status === "degraded").length;
  const unknown = services.filter((s) => s.status === "unknown").length;

  let overall = "healthy";
  if (down === services.length) overall = "unhealthy";
  else if (down > 0 || degraded > 0) overall = "degraded";
  else if (unknown > 0) overall = "starting";

  return {
    status: overall,
    uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    timestamp: new Date().toISOString(),
    summary: { total: services.length, down, degraded },
    services,
  };
}

const server = http.createServer((req, res) => {
  if (req.method === "GET" && req.url.split("?")[0] === "/health") {
    const report = buildReport();
    // 503 when any dependency is down so load balancers / uptime monitors can alert on it
    const code = report.summary.down > 0 ? 503 : 200;
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(JSON.stringify(report, null, 2));
    return;
  }
  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "not found", try: "/health" }));
});

server.listen(PORT, () => {
  console.log(`Health check service on http://localhost:${PORT}/health`);
  runChecks(); // first check immediately
  setInterval(runChecks, CHECK_INTERVAL_MS);
});