# Final application verification

Results recorded December 3–4, 2026. No evaluation assertions were weakened and no commits or pushes were made.

## Software and builds

- TypeScript backend and frontend type checks: passed.
- Production backend and Vite frontend builds: passed.
- Vitest: **105 tests passed across 13 files** in the final December 4 rerun, including all 92 tests present before application work. New coverage: SQLite transactions/restart/cache expiry/process ownership, scheduler overlap/deduplication/failure/pause, REST validation/origin boundary, frontend submission/disconnection/escaped content/job editing, completed mock research, persisted scheduled alerts, durable cache and inference queue admission/shutdown.
- `npm run smoke:app`: **3/3 checks passed** using actual local Ollama, real MCP stdio, mock financial fixtures and a disposable SQLite database: HTTP research completed with validated AAPL evidence; scheduler produced an alert and completed profile/news research; database reopening retained results, alerts and deduplication state.
- Existing unit regressions cover unavailable models/providers, rate limits, malformed responses, timeouts, invalid tools/arguments, repeated calls, output caps, cumulative-token/context separation and genuinely oversized contexts.
- `git diff --check`: passed (Git emitted line-ending normalization notices).
- Portfolio SVG unchanged: SHA-256 `A8A9C031977ACB043CEEA9D062663139AA7D0E2797BE4E1913A54F2A1F42E7A3`.

## Actual local-model evaluation runs

The four suites ran sequentially on December 3, with financial mock fixtures. Retained local `.log` outputs are ignored by Git and are not portfolio data.

| Suite | Result | Input tokens | Output tokens | Mean scenario latency |
| --- | --- | ---: | ---: | ---: |
| Structured | 12/12 JSON and schema; 12/12 intent; 10/12 symbols; **6/12 complete** | 2752 | 442 | 1135.41 ms |
| Native tools | **13/13**; 22 model calls | 7929 | 7153 | 9237.34 ms |
| Native agent | **12/12**; all completed | 8612 | 5998 | 8432.47 ms |
| MCP agent | **11/12**; one repeated-call termination | 8111 | 4913 | 6864.14 ms |

Both agent suites had zero context-exhausted stops and no unknown token usage. MCP reported zero connection failures, 870.93 ms startup and 20.01 ms discovery. The sequential NVDA price/profile case still repeated its price request; the guard stopped it before executing the duplicate. This is a failed model scenario, not a passing safety-completion scenario or transport error. Structured semantic failures also remain failures; valid JSON alone is insufficient. Single runs do not establish statistically robust accuracy or a transport speed advantage.

The general finish-briefly/reuse-results instruction does not change tools, expected symbols/facts, required sequential rounds, deadlines or budgets. Output cap remains 1024, context 4096. Earlier failures and user-reported baselines are preserved with provenance in the handbook and phase documents.

## Live financial verification

`npm run smoke:financial` actually passed Finnhub profile, quote and company-news checks and SEC filings/Assets checks on December 3 with available private local configuration. The checks validate returned schemas/provenance, not hardcoded market prices. There were no credential-related skips in this final financial run. The earlier Phase 6 skipped checks remain labeled as historical skips. Successful live retrieval does not prove universal free-tier entitlement, market accuracy or uptime.

## Inspection and infrastructure limitations

Visual browser inspection was **not completed**: the in-app browser host was unavailable, and Windows computer use stopped because it could not verify Chrome's current URL confidently. DOM tests and a production build are not a visual or full accessibility audit. No screenshots or visual-pass claim were fabricated.

The first sandboxed Vitest attempt could not spawn workers (`EPERM`); approved worker-enabled runs passed. A later test request was interrupted by an automatic approval-review usage-limit error, not a finding that the test was unsafe. After the user resumed, the full software suite completed successfully. Those infrastructure interruptions are distinct from model evaluation failures.

The application is single-process/single-user. Distributed claims, authentication, encryption at rest, retention automation, notification delivery, automatic cross-session LLM memory and public deployment are not implemented. All user prompts and evidence stay in the local database unless the configured model/provider endpoints send them elsewhere. Finnhub/SEC keys and identifying contact settings are not included in tool results or this report.
