# Trade-offs

- A modular monolith keeps local setup and operation simple while preserving clear module boundaries.
- Ollama and SQLite avoid paid APIs and cloud infrastructure, at the cost of depending on local compute and storage.
- Agent orchestration frameworks are intentionally deferred to keep the initial design lightweight and explicit.
- ESM with NodeNext requires explicit file extensions in relative imports but keeps development and compiled runtime behavior aligned.
- Node.js 24+ is the supported baseline for native HTTP and environment loading. Development execution with tsx does not typecheck; run the separate typecheck command.
- The initial smoke test verifies tooling only. Business tests and automated AI evaluations will be added with their respective components.
- Native fetch avoids an SDK dependency but requires explicit protocol validation and maintenance. Streaming could improve perceived latency; initially the full response is buffered.
- Context utilization is a post-response estimate, not a tokenizer-based preflight limit or proof that no truncation occurred. Ollama may truncate inputs or use a different effective context size. No history management or output token budget is implemented.
- Missing or malformed usage counters invalidate a response. Failed requests cannot report unavailable token counts. A timeout stops the HTTP request but may not immediately stop server computation. No automatic retries are used because retries can duplicate inference work.
- The live smoke test is a minimal exact-match instruction-following evaluation, not evidence of financial accuracy or broad model quality. Model output remains untrusted. More representative evaluation datasets belong with future components.
- Production scaling could add bounded concurrency, backpressure, cancellation, response-size limits, aggregated metrics, and model-aware context budgeting. Today each call is independent, with no queue, persistence, or automatic model download. Keep the configured endpoint local for local-only processing; changing it sends messages to that host.
