# Market Sentinel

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

## Ollama smoke test

Start local Ollama with `qwen3:4b` available (use `ollama pull qwen3:4b` if needed), then run `npm run smoke:llm`. It displays a fixed, non-sensitive prompt's response and metrics, and evaluates exact instruction following. A failure exits nonzero. This is a live, opt-in AI evaluation; `npm test` uses mocked HTTP and requires no model.

Copy `.env.example` to `.env` to override `OLLAMA_BASE_URL`, `OLLAMA_MODEL`, `LLM_CONTEXT_WINDOW` (4096), `LLM_TEMPERATURE` (0.2), or `LLM_TIMEOUT_MS` (120000). Rename any older `OLLAMA_CONTEXT_WINDOW` setting to `LLM_CONTEXT_WINDOW`. The client reads the environment when constructed; the CLI loads `.env` through Node.js.
