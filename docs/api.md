# Application API

The application binds to `127.0.0.1:3000`. Built dashboard assets and the API share an origin. JSON requests require `Content-Type: application/json`; bodies are limited to 16 KiB. Mutations use strict Zod validation. Unknown routes return 404, invalid JSON/schema 400, oversized bodies 413, non-JSON bodies 415, full research queue 429, failed quote retrieval 502, and unexpected failures a sanitized 500. Errors have shape `{"error":{"code":"VALIDATION_ERROR"}}`. There is no arbitrary tool-execution endpoint.

| Method and path | Contract |
| --- | --- |
| GET /api/health | Application status, selected mode/model, actual Ollama model availability, pending count, provider credential configuration status. Configuration does not prove entitlement. |
| POST /api/research | `{prompt: string, sessionId?: UUID}`; prompt 1–2000 characters. Returns 202 and persisted request with `id`, `sessionId`, `status`. |
| GET /api/research | Latest 100 requests, including results when available. |
| GET /api/research/:id | Poll durable request status and result. |
| POST /api/sessions | `{title: string}`; 1–80 characters; returns 201 and ID. |
| GET /api/sessions | Latest 100 conversation sessions. |
| GET /api/sessions/:id | Session and latest 50 user/assistant messages in chronological order. |
| GET /api/watchlists | Watchlists with symbols. |
| POST /api/watchlists | `{name: string, symbols: ["AAPL", "MSFT", "NVDA"]}`; selected subset, deduplicated. Returns 201 and ID. |
| PUT /api/watchlists/:id | Same complete body; replaces tracked symbols and name. |
| DELETE /api/watchlists/:id | Deletes watchlist, symbols and associated jobs. Existing audit history remains. |
| GET /api/jobs | Monitoring settings, next execution and last status. |
| POST /api/jobs | `{watchlistId: UUID, intervalMs: integer, direction: "above" or "below", threshold: positive number, paused: boolean}`. Interval 60,000–86,400,000 ms. |
| PUT /api/jobs/:id | Replace settings or toggle pause using the same complete body. Changing threshold/direction/watchlist resets condition state; pause/resume preserves it. |
| DELETE /api/jobs/:id | Stops future runs and removes configuration; audit records remain. |
| GET /api/job-runs | Latest 100 monitoring runs with status and observations. |
| GET /api/alerts | Latest 100 alerts with condition, observation evidence and linked research ID. |
| GET /api/executions/:executionId | Completed agent trace, iterations, tool outcomes, token metrics and termination. |
| GET /api/quotes/:symbol | Validated read-only quote for an allowlisted symbol, with mode and provenance. |

Example with curl (PowerShell users can use `curl.exe` or `Invoke-RestMethod`):

```sh
curl -H 'Content-Type: application/json' -d '{"prompt":"Get AAPL price"}' http://127.0.0.1:3000/api/research
curl http://127.0.0.1:3000/api/research/RETURNED_REQUEST_ID
```

The request ID exists before inference; `result.executionId` identifies the actual agent trace after execution. `queued → running → completed` is the success path; safe agent stops become `stopped`, unexpected runner exceptions `failed`, crash-interrupted work `interrupted`, and queued work from another data mode `mode_changed`. Interrupted inference is not silently replayed. The dashboard polls every four seconds; no streaming/private reasoning is exposed.

Host checking rejects non-loopback hostnames, reducing DNS-rebinding exposure. Requests with an Origin must match the request host or the single configured `WEB_ORIGIN`. No wildcard CORS, public binding or remote tool transport is enabled. This is a single-user local application, not an authenticated multi-user service. Before remote deployment add authentication, authorization, TLS, CSRF policy, quotas, private-data retention and licensed data-distribution rights. CORS alone is not authentication. Local processes can access the API and database.
