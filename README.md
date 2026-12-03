# Market Sentinel

## MCP evaluation

Run `npm run eval:mcp` to launch the financial stdio MCP server, validate discovery, and run the existing 12 agent scenarios through MCP. `npm run eval:agent` continues using native execution. Both keep the same limits and assertions. `npm run build` also builds the server; `node dist/mcp/server/main.js` is its standalone stdio entry point (stdout is protocol-only). See `docs/10-mcp-integration.md` for architecture, SDK version, boundaries and measured results.

## Bounded agent evaluation

Context budgeting uses measured Ollama prompt counts for retained history and conservative estimates for new messages. See `docs/06-context-engineering.md` for the failure investigation and comparison metrics.

Run `npm run eval:agent` for 12 live local-model scenarios. `src/agents/agent-loop.ts` provides bounded multi-turn execution with configurable iteration, tool, time and context limits. See `.env.example` and `docs/09-agentic-loop.md`. Financial answers are rendered from deterministic mock evidence; the script reports actual guardrail stops and exits nonzero for unmet scenarios.

## Native tool evaluation

Run `npm run eval:tools` with local Ollama available. Thirteen scenarios cover prices, profiles, news, multiple calls, unsupported symbols, missing symbols and unauthorized actions. The script prints tool traces, LLM usage, final answers and aggregate checks, exiting nonzero for failures. All tool data is deterministic MOCK data. See `docs/08-tool-calling.md` for the bounded execution lifecycle and limitations.

**Local-first agentic AI for autonomous stock research and market monitoring.**

Market Sentinel explores how financial research can be automated through an LLM that selects tools, retrieves financial evidence and produces grounded answers — without relying on paid inference APIs or cloud hosting.

`TypeScript` · `Node.js` · `Ollama` · `Qwen3` · `MCP` · `Zod` · `SQLite` · `React` · `Vitest`

## Objective

Build a reliable, observable financial research agent that can answer natural-language questions about stocks, company profiles and market news, and periodically monitor a watchlist for relevant developments. The emphasis is on **agent architecture, context engineering and reliable tool execution**, not stock prediction or automated trading.

Example requests:

- Compare AAPL and MSFT using their stock prices and company profiles.
- Research NVDA and summarize relevant market developments.
- Monitor a watchlist and surface significant changes with supporting sources.

## System architecture

[![Market Sentinel system architecture](docs/market-sentinel-architecture.svg)](docs/market-sentinel-architecture.svg)

[Full-resolution architecture](docs/market-sentinel-architecture.svg) · [Architecture decisions](docs/architecture.md) · [Engineering trade-offs](docs/trade-offs.md)

The end-state design uses a modular Node.js runtime, local LLM inference and a separate MCP tool layer. The model chooses actions; the application validates and executes them. Financial data and calculations stay outside the model.

## Engineering highlights

| Component | Design |
| --- | --- |
| Local inference | Qwen3 4B served by Ollama over HTTP, with configurable model, context size and timeouts. |
| Structured output | JSON Schema-constrained generation, Zod validation and a bounded corrective retry. |
| Agentic execution | Dynamic tool selection, conversation state and a decide–execute–observe loop with explicit termination conditions. |
| MCP integration | Financial tool discovery and invocation through a local MCP client/server boundary, independent of the LLM transport. |
| Financial data | Read-only adapters for prices, company information, filings and news, with source and freshness metadata. |
| Monitoring and memory | Local scheduling, watchlist persistence, cached results and execution history using SQLite. |
| Reliability | Tool allowlisting, argument validation, context budgeting, iteration limits and controlled failure handling. |
| Observability | Execution traces, token usage, inference throughput, latency and live-model evaluations. |

The dashboard, scheduling, persistence, MCP and live financial data describe the end-state design. The published code is being synchronized with the locally tested implementation; see the evaluation baseline below for demonstrated results.

## How it works

1. Accept a research request or a scheduled watchlist trigger.
2. Provide relevant tool schemas and context to the local LLM.
3. Validate the model's requested action and execute an allowlisted financial tool.
4. Return tool results to the model and repeat within a bounded execution budget.
5. Produce a research response with supporting evidence, or report an explicit failure when sufficient evidence is unavailable.

No LangChain or LangGraph is required for the core agent loop. The orchestration is implemented at the application layer to make its control flow and trade-offs inspectable.

## Evaluation & observability

Initial local evaluation baseline (reported development runs, using mock financial data):

| Evaluation | Passed |
| --- | ---: |
| Structured intent extraction | 12 / 12 |
| Native tool calling | 13 / 13 |
| Bounded agentic loop | 10 / 12 |

The agent-loop baseline exposed two premature context-exhaustion failures during multi-tool requests. These are useful regression cases for refining context estimation and distinguishing cumulative token consumption from per-request context usage. These fixed scenarios are not a production accuracy benchmark.

The local inference smoke test measured approximately **61 generated tokens/sec** on an NVIDIA RTX 4050 (6 GB VRAM), with a configured 4,096-token context window. Performance varies with prompt length, model configuration and hardware.

## Run locally

Prerequisites: Node.js 24+, [Ollama](https://ollama.com/) and Git. A supported GPU is helpful but not required.

```bash
git clone https://github.com/nirmalnaik/market-sentinel.git
cd market-sentinel
npm ci
ollama pull qwen3:4b
```

Ensure Ollama is running at `http://localhost:11434` (run `ollama serve` if the service is not already active).

```bash
npm run smoke:llm
npm run eval:structured
npm test
npm run typecheck
```

Copy `.env.example` to `.env` to customize the model, endpoint, context budget, temperature and timeout. The commands above are supported by the published baseline; see `package.json` for additional commands as subsequent modules are synchronized.

## Design decisions

- **Local-first:** no paid inference API; model and application state stay on the workstation by design.
- **Modular monolith:** simpler local development while keeping model transport, agent orchestration, tools and persistence independently testable.
- **Bounded autonomy:** the LLM proposes actions, but deterministic application code controls permissions, execution and budgets.
- **Evidence over speculation:** missing or stale financial data must be surfaced, not replaced with invented values.

## Documentation

- [System architecture](docs/architecture.md) — components, interfaces and design decisions.
- [Trade-offs and limitations](docs/trade-offs.md) — reliability, local hardware constraints and scaling considerations.

---

Market Sentinel is an independent engineering project for financial research and education. It is read-only by design, does not execute trades and is not an investment advisory system.
