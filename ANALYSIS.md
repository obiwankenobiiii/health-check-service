# Health Check Service: Outage Analysis

**Name:** Otioda Joseph Appiah
**Role:** Platforms Developer Officer Intern

## 1. What the service does

A small Node.js service checks three real public APIs every 30 seconds: CoinGecko (cryptocurrency prices), Open Exchange Rates (currency exchange) and Open Library (books). They come from three independent providers, so each stands in for a separate internal service. It records each one's HTTP status, response time, last error and uptime percentage, and exposes them at `GET /health`.

- All services up: `200` with status `healthy`.
- One or more slow: `200` with status `degraded`.
- One or more down: `503`, so a load balancer or uptime monitor can alert on the status code alone.

Checks run in parallel with a 5-second timeout, so a hanging service cannot delay or block the checks on the others.

## 2. What happens when one service goes down

**Inside the health service**
1. The next check fails (timeout, connection error, or a non-2xx response).
2. That service is marked `down`, its `consecutiveFailures` count goes up, and the error is stored.
3. The overall status changes to `degraded` and `/health` returns `503`.
4. The other two services keep being checked normally.
5. When the service recovers, the next successful check resets it to `up` and clears the failure count.

**For the systems that depend on it**
- Features that call the failed service return errors or time out, so users see slow pages or broken features.
- Without timeouts and fallbacks, requests pile up waiting on the dead service, which can exhaust connections and slow down healthy parts of the system. This is a cascading failure.
- Retries make it worse if everyone retries at once, so retries need backoff and a limit.

## 3. How I would detect it in production

1. **Alert on failure, not on one blip.** Page only after N consecutive failures (for example 3 in a row). The `consecutiveFailures` field supports this. A single failed check is usually network noise.
2. **External monitoring.** Run the check from outside the system (UptimeRobot, Better Stack, CloudWatch Synthetics) against `/health`. If the monitored system dies, it cannot report its own death.
3. **Metrics and dashboards.** Export latency, error rate and uptime to Prometheus/Grafana or Datadog. Alert on rising latency (the degraded state) before a full outage.
4. **Readiness vs liveness.** In Kubernetes, a failing dependency should usually fail the readiness probe, which stops traffic, rather than the liveness probe, which restarts the container. Restarting our service would not fix someone else's outage.
5. **Alert routing.** Send alerts to on-call by Slack, SMS or PagerDuty with the service name and last error, so the responder knows where to look.
6. **Structured logs and tracing.** Log every failed check with a timestamp and error so the timeline can be reconstructed afterwards.

## 4. How I would reduce the impact

- **Timeouts** on every outbound call.
- **Circuit breaker:** stop calling a failing service for a short period and fail fast.
- **Retries with exponential backoff and jitter.**
- **Fallbacks:** serve cached data or degrade the feature gracefully.
- **Runbook** for each dependency, listing who to contact and what to check first.

## 5. Limitations of this version

State is held in memory and is lost on restart. A production version would persist history, protect `/health` if it exposes internal details, and check deeper than a single GET (for example, validating the response body).