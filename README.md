# Queue & Capacity Calc (`queue-calc`)

A Cloudflare Worker web utility for backend and SRE engineers to model **M/M/c queuing**, **Erlang C** queue probability, **Little's Law** concurrency, and **SLO-driven fleet sizing**.

## Endpoints
- `GET /` — Responsive dark/light interactive calculator UI.
- `GET /health` — Health check returning `{"ok":true}`.
- `POST /api/calc` — Computes utilization (`rho`), Erlang C probability, mean queue wait (`Wq`), estimated p95/p99 latency, Little's Law in-flight concurrency (`L`), recommended worker count for peak burst headroom, and a scaling curve.