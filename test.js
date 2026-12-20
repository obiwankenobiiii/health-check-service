// Tests for the health check service. No dependencies. Run: node test.js
// It starts 3 fake local APIs, starts server.js pointed at them, then checks /health
// while the fake APIs are healthy, broken, slow and recovered.

const http = require("http");
const assert = require("assert");
const { spawn } = require("child_process");

const HEALTH_PORT = 3999;
const FAKE_PORTS = { a: 4001, b: 4002, c: 4003 };

// Mode of each fake API: "ok" | "error" | "slow"
const mode = { a: "ok", b: "ok", c: "ok" };

function startFakeApi(key, port) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      if (mode[key] === "error") {
        res.writeHead(500);
        return res.end("boom");
      }
      const delay = mode[key] === "slow" ? 600 : 0;
      setTimeout(() => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end('{"ok":true}');
      }, delay);
    });
    srv.listen(port, () => resolve(srv));
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getHealth() {
  const res = await fetch(`http://localhost:${HEALTH_PORT}/health`);
  return { code: res.status, body: await res.json() };
}

// Poll until the condition holds (checks run on an interval, so give them time)
async function waitFor(condition, label, tries = 30) {
  for (let i = 0; i < tries; i++) {
    const h = await getHealth();
    if (condition(h)) return h;
    await sleep(200);
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  PASS  ${name}`);
  } catch (err) {
    results.push({ name, ok: false });
    console.log(`  FAIL  ${name}\n        ${err.message}`);
  }
}

async function main() {
  const fakes = await Promise.all(
    Object.entries(FAKE_PORTS).map(([k, p]) => startFakeApi(k, p))
  );

  const endpoints = [
    { name: "fake-crypto", url: `http://localhost:${FAKE_PORTS.a}/` },
    { name: "fake-exchange", url: `http://localhost:${FAKE_PORTS.b}/` },
    { name: "fake-books", url: `http://localhost:${FAKE_PORTS.c}/` },
  ];

  const child = spawn(process.execPath, ["server.js"], {
    cwd: __dirname,
    env: {
      ...process.env,
      PORT: String(HEALTH_PORT),
      CHECK_INTERVAL_MS: "300",
      TIMEOUT_MS: "2000",
      SLOW_MS: "300", // the "slow" fake takes 600ms, so it counts as degraded
      ENDPOINTS_JSON: JSON.stringify(endpoints),
    },
    stdio: "ignore",
  });

  console.log("\nHealth check service tests\n");
  await sleep(800); // let the server start and run its first checks

  await test("all services up -> 200 and status healthy", async () => {
    const h = await waitFor((x) => x.body.status === "healthy", "healthy");
    assert.strictEqual(h.code, 200);
    assert.strictEqual(h.body.services.length, 3);
    assert.ok(h.body.services.every((s) => s.status === "up"));
  });

  await test("response includes metrics for each service", async () => {
    const { body } = await getHealth();
    const s = body.services[0];
    for (const field of ["name", "url", "status", "latencyMs", "lastChecked", "uptimePercent"]) {
      assert.ok(field in s, `missing field: ${field}`);
    }
    assert.ok(typeof body.uptimeSeconds === "number");
  });

  await test("one service returns 500 -> that service down, overall degraded, HTTP 503", async () => {
    mode.b = "error";
    const h = await waitFor((x) => x.code === 503, "503 after failure");
    const bad = h.body.services.find((s) => s.name === "fake-exchange");
    assert.strictEqual(bad.status, "down");
    assert.ok(bad.consecutiveFailures >= 1);
    assert.strictEqual(h.body.status, "degraded");
    assert.strictEqual(h.body.summary.down, 1);
  });

  await test("the other services stay up while one is down", async () => {
    const { body } = await getHealth();
    const others = body.services.filter((s) => s.name !== "fake-exchange");
    assert.ok(others.every((s) => s.status === "up"));
  });

  await test("service recovers -> back to up, failures reset, HTTP 200", async () => {
    mode.b = "ok";
    const h = await waitFor((x) => x.code === 200 && x.body.status === "healthy", "recovery");
    const s = h.body.services.find((x) => x.name === "fake-exchange");
    assert.strictEqual(s.consecutiveFailures, 0);
  });

  await test("slow service -> marked degraded but still HTTP 200", async () => {
    mode.c = "slow";
    const h = await waitFor((x) => x.body.status === "degraded", "degraded");
    assert.strictEqual(h.code, 200);
    const s = h.body.services.find((x) => x.name === "fake-books");
    assert.strictEqual(s.status, "degraded");
    mode.c = "ok";
  });

  await test("unknown route -> 404", async () => {
    const res = await fetch(`http://localhost:${HEALTH_PORT}/nope`);
    assert.strictEqual(res.status, 404);
  });

  child.kill();
  fakes.forEach((f) => f.close());

  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} tests passed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});