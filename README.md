# Market Sentinel

**An autonomous financial research and market intelligence agent.**

Market Sentinel combines multi-step AI research with financial data retrieval, scheduled monitoring and execution observability. A React dashboard provides a single workspace for research requests, watchlists, alerts and evidence-backed results.

`TypeScript` · `Node.js` · `MCP` · `Ollama` · `Qwen3` · `SQLite` · `React` · `Zod` · `Vitest`

## Architecture

[![Market Sentinel system architecture](docs/portfolio/architecture.svg)](docs/portfolio/architecture.svg)

## Key capabilities

- **Agentic orchestration:** bounded multi-turn tool selection, execution and observation through a native or MCP tool provider.
- **Financial research:** Finnhub quotes, profiles and news, plus SEC EDGAR filings and reported total assets, with source and timestamp metadata.
- **Reliability:** schema validation, context budgeting, duplicate-call protection, execution deadlines, rate limiting and caching.
- **Autonomous monitoring:** configurable price thresholds, durable research queue, watchlists, alerts and restart-safe condition tracking.
- **Observability:** iteration timelines, tool outcomes, token consumption, inference latency and explicit termination reasons.

## Run locally

Prerequisites: Node.js 24+, npm and [Ollama](https://ollama.com/).

```bash
npm ci
ollama pull qwen3:4b
npm run build
npm start
```

Open **http://127.0.0.1:3000**. Ensure Ollama is running. By default, the application uses deterministic mock financial data and the MCP provider; no financial API key is required.

To enable live financial retrieval, copy `.env.example` to a private `.env` file (preserve any existing configuration), set `FINANCIAL_DATA_MODE=live`, and configure `FINNHUB_API_KEY` and `SEC_USER_AGENT`. For development, run `npm run dev` and `npm run dev:web` in separate terminals.

Try “Get AAPL price” or “Compare AAPL and MSFT prices.”

## Verification

| Check | Reported result |
| --- | ---: |
| Automated software tests | **105 passed** |
| Application smoke checks (Ollama + MCP + mock financial data) | **3/3** |
| Live financial provider checks | **4/4** |
| Native bounded-agent evaluation | **12/12** |
| MCP bounded-agent evaluation | **11/12** |

The final native tool-call suite passed 13/13. Structured extraction passed 12/12 schema checks but only 6/12 complete semantic records. Both agent suites had zero context-exhaustion stops; one MCP scenario stopped on a repeated call. These are fixed-scenario results, not production accuracy claims.

```bash
npm test
npm run typecheck
npm run smoke:app
npm run eval:mcp
```

See [verification](docs/verification.md) for the full results and commands.

## Documentation

[System design](docs/architecture.md) · [REST API reference](docs/api.md) · [Verification](docs/verification.md)

Market Sentinel is a read-only, single-user research application supporting AAPL, MSFT and NVDA. Financial data may be delayed; live access depends on provider entitlements. Monitoring runs while the application is active. Public or multi-user deployment requires additional authentication, authorization, infrastructure and data-licensing controls. No trading or investment advisory service is provided.
