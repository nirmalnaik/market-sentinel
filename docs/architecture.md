# System design

Market Sentinel uses a modular Node.js application, a React dashboard, a SQLite database and a model inference service. The tool-provider interface separates agent orchestration from financial data execution.

![System architecture](portfolio/architecture.svg)

## Components

| Component | Responsibility |
| --- | --- |
| Dashboard (`web/src`) | Research requests, watchlists, monitoring configuration, results and execution traces. |
| HTTP API (`src/app/api.ts`) | Validated REST requests, durable request IDs and status polling; serves built dashboard assets. |
| Runtime (`src/app/runtime.ts`) | Persists queued requests and runs one research worker with a bounded queue. |
| Agent (`src/agents/agent-loop.ts`) | Multi-step model calls, validated tool requests, execution budgets and termination status. |
| Inference (`src/llm`) | Ollama HTTP transport, response parsing, context estimation, structured outputs and inference metrics. |
| Tool provider (`src/tools`, `src/mcp`) | Shared interface for native tools and validated MCP stdio discovery/execution. |
| Financial services (`src/services`) | Finnhub/SEC adapters, validated provenance, timeouts, retry policy and TTL caching. |
| Persistence (`src/storage`) | SQLite transactions, migrations, research history, tool traces, watchlists, jobs, alerts and cache. |
| Scheduler (`src/scheduler`) | Deterministic price conditions, durable deduplication and research triggers. |

## Research execution

1. The dashboard submits a research request. The API validates and persists it, returning HTTP 202 with a request ID.
2. A single research worker drains the queue and invokes the bounded agent.
3. The agent supplies trusted tool definitions and conversation context to the model. The model selects actions; the application validates arguments and executes only registered financial tools.
4. The selected provider invokes the native financial implementation or MCP server. Mock fixtures and live providers remain explicitly separated.
5. Validated results return to the model context. The loop repeats until completion or a guard stops execution.
6. Financial responses with tool evidence are rendered deterministically from results. The runtime persists the outcome, trace and message history; the dashboard polls for updates.

Structured intent extraction is a separately callable capability and evaluation suite, not a mandatory stage in the research request path.

## Monitoring and persistence

The scheduler evaluates configured above/below quote thresholds while the application is running. A matching transition persists an alert and research request in a transaction. Condition state prevents repeated alerts for an unchanged match. The worker processes triggered research through the same bounded agent.

SQLite retains requests, sessions, messages, execution traces, watchlists, job runs, alerts and validated live cache entries across restarts. Interrupted running requests are marked interrupted rather than silently replayed. Conversation history is retained for review, not automatically injected into new inference requests.

## Reliability and boundaries

- Default execution limits: 5 iterations, 10 tools, 120 seconds, 4,096 context tokens and a 1,024-token output reserve.
- Context estimation uses measured prompt-token anchors and a conservative estimate of newly appended history; cumulative consumption is tracked separately.
- Tool definitions and arguments are validated against trusted schemas. Duplicate calls stop before re-execution. MCP failures do not silently fall back to native execution.
- Live data carries source and retrieval/data timestamps. Failed live requests never become mock successes. Provider caching, rate limits, retries and request deadlines constrain external calls.
- The API binds to loopback and restricts host/origin handling. Model reasoning and provider credentials are not exposed in execution traces.

## Design trade-offs

A modular monolith avoids distributed coordination overhead for a single-user research tool. The model transport, provider interface and durable queue provide clear boundaries for future scaling. MCP offers standardized tool discovery and invocation, but is not itself an authorization or sandbox mechanism.

Deterministic rendering protects financial tool evidence from model-written numeric distortions; no-tool prose is not independently fact-checked. The model can still misunderstand requests, repeat tools or exhaust its generation budget. See [verification](verification.md) for measured results.

Production deployment would require authenticated multi-user APIs, per-user quotas, worker leases and idempotent dispatch, stronger storage and retention controls, inference capacity management, and appropriate financial-data rights. The current application is not a distributed or publicly hosted service.
