# Health Check Service

A small Node.js service that monitors three real public APIs and reports their status at `GET /health`. Built for the Npontu Technologies Platforms Developer Officer Intern assignment.

No dependencies. Requires Node.js 18 or newer.

## What it monitors

| Service | Type | Endpoint |
|---|---|---|
| CoinGecko | Cryptocurrency | `https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd` |
| Open Exchange Rates | Currency exchange | `https://open.er-api.com/v6/latest/USD` |
| Open Library | Books | `https://openlibrary.org/search.json?q=things+fall+apart&limit=1` |

All three are free, need no API key, and come from different providers, so each one stands in for an independent service.

## Run it

```bash
node server.js
```

Then open `http://localhost:3000/health`. Wait a few seconds after starting, since the first checks run on startup.

If port 3000 is busy, pick another:

```bash
# macOS / Linux
PORT=3001 node server.js

# Windows (Command Prompt), on two separate lines
set PORT=3001
node server.js
```

## How it works

- Every 30 seconds each endpoint is checked, all in parallel, so one slow service never delays the others.
- A request that fails, times out (5 seconds) or returns a non-2xx status marks the service `down`.
- A successful response slower than 1.5 seconds marks the service `degraded`.
- `/health` returns, per service: status, HTTP status, latency, last checked time, last error, consecutive failures and uptime percentage, plus an overall status.

| Overall status | Meaning | HTTP code |
|---|---|---|
| `healthy` | All services up | 200 |
| `degraded` | At least one service slow or down | 200 if none are down, 503 if any are down |
| `unhealthy` | All services down | 503 |
| `starting` | First checks not finished yet | 200 |

The 503 on failure lets a load balancer or uptime monitor alert on the status code alone.

## Settings

Optional environment variables:

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Port for `/health` |
| `CHECK_INTERVAL_MS` | `30000` | Time between checks |
| `TIMEOUT_MS` | `5000` | Time before a request counts as down |
| `SLOW_MS` | `1500` | Latency above this counts as degraded |
| `ENDPOINTS_JSON` | the three APIs above | Replace the monitored endpoints (used by the tests) |

## Tests

```bash
node test.js
```

The tests start three fake local APIs and run the service against them, so they work offline. They check the healthy state, the metrics returned, a service going down (503), the other services staying up, recovery, a slow service, and the 404 route.

## Written analysis

See [ANALYSIS.md](ANALYSIS.md) for what happens when a service goes down and how to detect it in production.

## Limitations

State is kept in memory and is lost on restart. A production version would persist history, protect `/health`, and validate response bodies instead of only checking the status code.
