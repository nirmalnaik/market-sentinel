# Market Sentinel

## Bounded agent evaluation

Context budgeting uses measured Ollama prompt counts for retained history and conservative estimates for new messages. See `docs/06-context-engineering.md` for the failure investigation and comparison metrics.

Run `npm run eval:agent` for 12 live local-model scenarios. `src/agents/agent-loop.ts` provides bounded multi-turn execution with configurable iteration, tool, time and context limits. See `.env.example` and `docs/09-agentic-loop.md`. Financial answers are rendered from deterministic mock evidence; the script reports actual guardrail stops and exits nonzero for unmet scenarios.

## Native tool evaluation

Run `npm run eval:tools` with local Ollama available. Thirteen scenarios cover prices, profiles, news, multiple calls, unsupported symbols, missing symbols and unauthorized actions. The script prints tool traces, LLM usage, final answers and aggregate checks, exiting nonzero for failures. All tool data is deterministic MOCK data. See `docs/08-tool-calling.md` for the bounded execution lifecycle and limitations.

Market Sentinel is a local-first AI stock research and monitoring agent.

This repository currently contains only the initial project structure and configuration. Application logic will be added in a later phase.

## Planned stack

- Node.js and TypeScript
- Ollama with `qwen3:4b`
- Model Context Protocol (MCP)
- SQLite
- Vitest

## Local configuration

Copy `.env.example` to `.env` when local development begins. Ollama is expected to be available at `http://localhost:11434`.

## Development

Use Node.js 24 or newer (verified locally with Node.js 26.13.1). Run `npm ci` to install the locked development dependencies.

- `npm run dev`: watch and execute the TypeScript entry point, loading `.env` if present.
- `npm run build`: compile application source into `dist/`.
- `npm run typecheck`: check source and tests without emitting files.
- `npm test`: run tests once.
- `npm run test:watch`: run tests in watch mode.

The main entry point remains a no-op. The independent Ollama client is available in `src/llm/ollama-client.ts`.

## Structured intent evaluation

Run `npm run eval:structured` with local Ollama available. Twelve fixed scenarios exercise classification, explicit tickers, periods, ambiguity, unsupported requests, and missing information. Output includes each result and every attempt's metrics, then aggregate rates and token totals. Any scenario mismatch exits nonzero. Unit tests remain offline: `npm test`.

`extractFinancialIntent` returns validated data plus attempt metrics. It never fetches prices or executes trades. Company names without explicit tickers require clarification. No period defaults are guessed.

## Ollama smoke test

Responses expose reasoning separately in optional `message.thinking`; the smoke test prints only final content. The installed thinking-only Qwen3 variant may still reason despite `think: false`; see `docs/trade-offs.md` for the diagnosed template compatibility limitation.

Start local Ollama with `qwen3:4b` available (use `ollama pull qwen3:4b` if needed), then run `npm run smoke:llm`. It displays a fixed, non-sensitive prompt's response and metrics, and evaluates exact instruction following. A failure exits nonzero. This is a live, opt-in AI evaluation; `npm test` uses mocked HTTP and requires no model.

Copy `.env.example` to `.env` to override `OLLAMA_BASE_URL`, `OLLAMA_MODEL`, `LLM_CONTEXT_WINDOW` (4096), `LLM_TEMPERATURE` (0.2), or `LLM_TIMEOUT_MS` (120000). Rename any older `OLLAMA_CONTEXT_WINDOW` setting to `LLM_CONTEXT_WINDOW`. The client reads the environment when constructed; the CLI loads `.env` through Node.js.
