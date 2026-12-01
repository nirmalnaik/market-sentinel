# Architecture

Market Sentinel will begin as a modular monolith. Components will remain separated by responsibility while running locally in a single application.

The planned modules cover LLM integration, agents, MCP communication, tools, services, guardrails, scheduling, and persistent storage.

## Ollama client

The client isolates local model transport and validation from future agent logic. No new dependencies are needed: Node.js fetch sends POST `/api/chat`, with `stream: false`, `think: false`, and configured `num_ctx` and temperature. Reference: https://docs.ollama.com/api/chat.

Lifecycle: construct and validate environment configuration; validate system/user/assistant messages; start a latency clock and abort timer; send JSON; check HTTP status; parse and validate the completed assistant response and counters; return the message and metrics. The timer covers response-body consumption and is always cleared. Failures throw `OllamaError` with a stable code and metrics. A 404 with a model-not-found payload is distinguished from other HTTP errors.

Input and output tokens come from `prompt_eval_count` and `eval_count`. Estimated context utilization is `(input + output) / configured context window`, a fraction that is not clamped. Throughput is output tokens divided by `eval_duration` converted from nanoseconds to seconds. Total latency measures client wall-clock time, including networking and model loading. Zero generation duration yields null throughput. Failed requests carry null token metrics rather than invented counts. The client logs neither prompts nor responses; callers receive metrics on both outcomes.

The development toolchain uses native ESM and TypeScript NodeNext resolution to match Node.js runtime import rules. Strict checking covers source and tests; a separate build configuration emits only application source. Use `.js` extensions for relative source imports so compiled imports work in Node.js. `tsx` runs development files, and Vitest runs tests. Node.js loads local environment files natively.
