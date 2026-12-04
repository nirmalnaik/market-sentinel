# Architecture

## Complete application

`src/app/main.ts` composes a loopback Node HTTP API, SQLite repositories, one durable research worker, the threshold scheduler and a native or MCP provider. A validated persistent cache wraps live tools without changing mock evaluations. React/Vite assets are served by the same HTTP process. Request IDs support polling; completed traces retain inference metrics and explicit termination. Saved sessions organize history and are not automatically replayed into model context.

See [API contracts](api.md), [engineering handbook](learning-handbook.md) and [verification](verification.md). The phase sections below are historical milestones, not current scope limitations. The portfolio diagram remains unchanged.

## Phase 6: financial adapters

Independent Finnhub/SEC services share a native HTTP policy component. Mode selection preserves the original mock registry or supplies an async live provider; MCP exposes the matching allowlist. The live-only filings tool combines compact submissions metadata and a reported assets fact. Provenance and result schemas cross the MCP boundary; mock evaluation definitions and all agent limits remain unchanged. See `11-financial-data-integration.md`.

## Phase 5: MCP provider boundary

The bounded loop consumes `ToolProvider`, implemented directly by the native registry and by `McpFinancialProvider`. The MCP server reuses financial handlers and Zod schemas over stdio. Discovery and results cross a validation boundary; approved tool definitions remain identical to native definitions. Context budgeting, tool budgets, deadline propagation and grounded output remain in the host. See `10-mcp-integration.md`.

## Context-budget correction

The bounded agent uses `src/llm/context-budget.ts` to track exact request-prefix snapshots and measured Ollama prompt tokens. Only appended history uses conservative byte estimates; changed prefixes invalidate the measurement. Optional prior Qwen reasoning is removed from loop history while required assistant/tool messages remain. Cumulative consumption is separate from current occupancy. The context remains 4096 with 1024 output tokens reserved. See `06-context-engineering.md`.

## Phase 4: bounded agent

`agent-loop.ts` owns per-execution history and bounded repeated tool selection, reusing the client and registry. The client accepts an external abort signal and an output-token cap. Each run returns explicit termination and redacted iteration telemetry. Context is checked before each request; financial content is deterministically rendered from tool evidence. Earlier structured-output and two-stage APIs remain available. See `09-agentic-loop.md` for lifecycle, decisions, limitations and verification provenance.

## Phase 3: bounded native tool flow

`src/tools/registry.ts` holds three deterministic mock handlers and their shared strict symbol schema. `src/agents/tool-flow.ts` coordinates one selection request, sequential validated execution, and at most one final-answer request. `src/llm/ollama-client.ts` carries native tools and preserves assistant tool-call/thinking fields and tool-role messages. Structured output remains independent and optional. See `08-tool-calling.md` for lifecycle, security boundaries, evaluation and scaling considerations.

## Phase 2: structured output and intent extraction

The transport accepts an optional native `format` JSON Schema; text requests remain unchanged. `structured-output.ts` converts a Zod schema to JSON Schema, calls the transport, parses final content with JSON.parse, and validates it with Zod. Invalid JSON or schema violations permit one corrective retry, with no invalid model content echoed into the prompt. Exhaustion throws an error retaining both attempt records. Transport errors stop immediately and retain their metrics. Transport success is distinct from JSON/schema success.

The financial extractor owns the intent schema and instructions; the reusable structured layer has no financial knowledge. All four fields are required, extra keys rejected, ticker strings constrained, and periods restricted to positive integers or null. No dependency beyond Zod was introduced. This avoids duplicating the runtime schema and wire schema. Prompt-only JSON and handwritten validation were alternatives, but provide weaker format control or require duplicated rules.

Evaluation rates for parsing and validation use all attempts as denominator (including transport failures). Intent and exact symbol-set accuracy use all scenarios, counting failures as incorrect. Average scenario latency sums both attempts. Token totals include known usage across every attempt and separately report unknown usage. Complete accuracy additionally checks periods and clarification. Fixed scenarios provide repeatability, not a representative production benchmark.

Market Sentinel will begin as a modular monolith. Components will remain separated by responsibility while running locally in a single application.

The planned modules cover LLM integration, agents, MCP communication, tools, services, guardrails, scheduling, and persistent storage.

## Ollama client

Response reasoning is exposed separately as optional `message.thinking` and is never printed by the smoke test. Native structured thinking is preserved. For the observed template-prefilled response, one explicit `</think>` boundary separates the reasoning prefix from the final suffix; an optional leading `<think>` is supported. No expected-answer matching or text rewriting is performed. Ambiguous, nested, or unfinished delimiters fail validation. Token metrics still count the entire model generation.

The client isolates local model transport and validation from future agent logic. No new dependencies are needed: Node.js fetch sends POST `/api/chat`, with `stream: false`, `think: false`, and configured `num_ctx` and temperature. Reference: https://docs.ollama.com/api/chat.

Lifecycle: construct and validate environment configuration; validate system/user/assistant messages; start a latency clock and abort timer; send JSON; check HTTP status; parse and validate the completed assistant response and counters; return the message and metrics. The timer covers response-body consumption and is always cleared. Failures throw `OllamaError` with a stable code and metrics. A 404 with a model-not-found payload is distinguished from other HTTP errors.

Input and output tokens come from `prompt_eval_count` and `eval_count`. Estimated context utilization is `(input + output) / configured context window`, a fraction that is not clamped. Throughput is output tokens divided by `eval_duration` converted from nanoseconds to seconds. Total latency measures client wall-clock time, including networking and model loading. Zero generation duration yields null throughput. Failed requests carry null token metrics rather than invented counts. The client logs neither prompts nor responses; callers receive metrics on both outcomes.

The development toolchain uses native ESM and TypeScript NodeNext resolution to match Node.js runtime import rules. Strict checking covers source and tests; a separate build configuration emits only application source. Use `.js` extensions for relative source imports so compiled imports work in Node.js. `tsx` runs development files, and Vitest runs tests. Node.js loads local environment files natively.
