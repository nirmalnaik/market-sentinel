# Market Sentinel

**An autonomous financial research and market intelligence agent.**

Market Sentinel combines bounded agentic AI, MCP financial tools, persistent research history and automated market monitoring in a TypeScript application with a React dashboard. It runs with local Ollama inference and supports deterministic mock data or read-only Finnhub/SEC retrieval. It never executes trades.

![Market Sentinel architecture](docs/portfolio/architecture.svg)

## Engineering highlights

- **Agent orchestration:** dynamic tool selection across multiple turns, with deadlines, tool/iteration budgets, repeated-call detection and explicit termination.
- **MCP:** validated discovery and invocation over stdio, shared financial handlers, cleanup on failure, no silent native fallback.
- **Context engineering:** measured prompt-token anchors, compact evidence, separate cumulative usage and per-request occupancy, 4096-token default context and 1024-token output reserve.
- **Financial grounding:** validated source metadata, retrieval/data timestamps and deterministic evidence rendering. Live failures never become mock successes.
- **Monitoring and memory:** SQLite-backed research queue, conversations, watchlists, caches, traces and alerts; deterministic price thresholds with restart-safe condition state.
- **Dashboard and observability:** research/status polling, watchlists, editable jobs, evidence, iteration timelines, tool outcomes, token use and latency.

## Run

Use Node.js 24+ (verified on 26.13.1), npm and [Ollama](https://ollama.com/). SQLite is built into Node; no database server is required.

```sh
npm ci
ollama pull qwen3:4b
# Copy .env.example to .env only if you do not already have local configuration.
npm run build
npm start
```

Open **http://127.0.0.1:3000**. Ollama must be running at the configured endpoint, normally `http://localhost:11434`. The application defaults to mock financial data and MCP execution. Try “Get AAPL price” or “Compare AAPL and MSFT prices.” Model behavior depends on the actual installed template behind the tag.

For development, run `npm run dev` and `npm run dev:web` in separate terminals. Vite proxies `/api` to port 3000. The built application serves UI and API from one origin. `.env` is loaded natively by Node; never commit it. Do not overwrite an existing configuration to follow setup instructions.

| Configuration | Default / meaning |
| --- | --- |
| FINANCIAL_DATA_MODE | `mock`; set `live` only for configured provider retrieval |
| TOOL_PROVIDER | `mcp`; `native` explicitly selects in-process tools |
| DATABASE_PATH | `./data/market-sentinel.sqlite` |
| PORT | `3000`; backend binds to loopback |
| OLLAMA_MODEL / OLLAMA_BASE_URL | `qwen3:4b` / `http://localhost:11434` |
| LLM_CONTEXT_WINDOW / AGENT_OUTPUT_RESERVE | `4096` / `1024` |
| AGENT_MAX_ITERATIONS / AGENT_MAX_TOOLS | `5` / `10` |
| AGENT_TIMEOUT_MS | `120000` |
| FINNHUB_API_KEY | Set only in private `.env` for live Finnhub access |
| SEC_USER_AGENT | Your actual application/contact identity for SEC fair access |

Live mode supports AAPL, MSFT and NVDA quotes, company profiles, company news, recent SEC filing metadata and reported total assets. Finnhub account entitlements and personal-use/redistribution restrictions apply. Results are dated evidence, not guaranteed real-time data. No paid service is required. Run only one application process per database/account limiter.

## Verification

Final software verification: **105 tests passed**, backend/frontend type checks and production builds passed, and the assembled application smoke passed all three research/monitoring/restart checks.

```sh
npm run typecheck
npm run build
npm test
npm run smoke:app       # Local Ollama + MCP + isolated mock financial workflows
npm run smoke:financial # Credentialed provider responses; explicit skips if missing
npm run eval:structured
npm run eval:tools
npm run eval:agent
npm run eval:mcp
```

Final application live-model runs on December 3, 2026 used mock financial tools and unchanged assertions:

| Evaluation | Actual result | Mean latency |
| --- | --- | ---: |
| Structured extraction | 12/12 JSON/schema; **6/12 complete records** | 1135 ms |
| Native tool workflow | **13/13** | 9237 ms |
| Native bounded agent | **12/12**, zero context stops | 8432 ms |
| MCP bounded agent | **11/12**, one repeated-call stop | 6864 ms |

These fixed cases are engineering checks, not a production accuracy benchmark. Structured and MCP suites correctly exit nonzero on failed assertions. The final financial smoke run passed actual Finnhub profile/quote/news and SEC filings/assets checks; earlier credential-skipped runs remain separately documented. See [verification](docs/verification.md) for final software test counts, application smoke results and inspection limitations.

## Boundaries and limitations

Only three explicit symbols are supported. Monitoring implements absolute above/below quote thresholds and runs while the application is active. One inference worker accepts up to 20 pending requests. Sessions persist history for review; prior conversations are not automatically injected into a new model context. Large inputs can stop conservatively. Qwen can still repeat tools or exhaust output tokens; guardrails report failures rather than fabricating completion.

The dashboard/API are for one local user. Remote deployment needs authentication, authorization, TLS, quotas, retention controls and appropriate financial-data licensing. The database stores prompts/evidence unencrypted under local OS permissions. No trading, recommendations engine, full valuation system or autonomous shell execution is provided.

## Explore the implementation

- [Engineering learning handbook](docs/learning-handbook.md): component walkthroughs, debugging history, diagrams, design alternatives and three revision/interview guides.
- [API contracts and examples](docs/api.md).
- [Architecture](docs/architecture.md) and [trade-offs](docs/trade-offs.md).
- [Context investigation](docs/06-context-engineering.md), [agent loop](docs/09-agentic-loop.md), [MCP](docs/10-mcp-integration.md), [financial adapters](docs/11-financial-data-integration.md).

Built with Node.js, TypeScript, Ollama, MCP, Zod, SQLite, React, Vite and Vitest. No LangChain, LangGraph or paid inference API.
