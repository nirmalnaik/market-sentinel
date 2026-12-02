# Trade-offs

## Structured extraction limitations

Local evaluation on 2026-12-02: 12 scenarios, 12 attempts, JSON parsing 100%, schema validation 100%, intent accuracy 100%, exact symbol-set accuracy 83.3%, complete-record accuracy 50%. Average scenario latency was 1356.76 ms (including cold-start overhead); usage was 2752 input and 446 output tokens, with no unknown usage. The model omitted TSLA in a research request and AAPL in a trade request, and failed clarification flags for missing or vague inputs. The evaluation correctly exited nonzero. No test expectations were relaxed. These results are a baseline, not a readiness claim; downstream code must not treat extraction as authorization or verified financial information.

JSON Schema and Zod constrain shape, not factual correctness. Instructions forbid invented symbols or periods, but semantic accuracy still depends on the model; no ticker directory or financial data source is consulted. Company-name resolution is intentionally deferred. Evaluation includes missing information to expose hallucination risk. One retry bounds cost but can double latency and does not guarantee success. Explicit weeks convert to days; vague periods require clarification. More extensive semantic checks, international symbol conventions, adversarial evaluation sets, and bounded concurrent evaluation are possible future improvements. No automatic tool execution follows extracted intent.

## Local thinking compatibility investigation

On 2026-12-01, both CLI and server reported Ollama 0.40.19. `/api/show` identified the local `qwen3:4b` as Qwen3-4B-Thinking-2507, with thinking values `[true]` and a template that unconditionally prefills `<think>`. A direct POST with top-level `think: false` reproduced the client failure: reasoning and `</think>` were in `message.content`, with no `message.thinking`. This is a local model/template and server parsing compatibility issue, not a misplaced request option. The tag name alone does not guarantee a non-thinking model.

The client retains `think: false` and separates explicit reasoning delimiters as a compatibility fallback. It does not disable the model's reasoning computation. Literal think tags in ordinary answers can be misinterpreted; ambiguous boundaries are rejected, and unmarked reasoning cannot safely be identified. A compatible non-thinking model/template would remove this fallback's need; no installed models or server versions were changed. The smoke evaluation remains exact equality after whitespace trimming.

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
