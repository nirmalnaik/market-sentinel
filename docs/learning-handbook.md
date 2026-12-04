# Market Sentinel engineering handbook

This guide describes the implemented system and its development evidence. Earlier phase documents remain historical records: statements such as “no persistence yet” describe their phase, not the current application. The current source is a modular monolith with a React dashboard, Node HTTP host, SQLite repositories, durable research queue, scheduler, bounded agent, and either native or stdio MCP financial tools. It executes no trades.

## 1. Architecture and the central distinction

An agent chooses its next action based on observations. A workflow has application-defined steps. Market Sentinel includes both: `runToolFlow` is the earlier two-request workflow; `runAgent` repeatedly lets the model choose tools. The scheduler is deterministic automation around that agent. The model never owns credentials, database access, execution permission or an unrestricted code interpreter.

```mermaid
flowchart LR
  UI[React dashboard] --> API[Local HTTP API]
  API --> Queue[Durable research queue]
  Scheduler[Threshold scheduler] --> Queue
  API --> DB[(SQLite)]
  Scheduler --> DB
  Queue --> Agent[Bounded agent]
  Agent --> Ollama[Native HTTP / Ollama]
  Agent --> Provider[ToolProvider]
  Scheduler --> Provider
  Provider --> Cache[Validated persistent cache]
  Cache --> Native[Native financial provider]
  Cache --> MCP[MCP client / stdio server]
  Native --> Data[Finnhub / SEC adapters or mock fixtures]
  MCP --> Data
  Queue --> DB
```

The portfolio SVG is preserved at `portfolio/architecture.svg`. Structured intent extraction is an independently runnable capability, not a mandatory pre-step in every agent request. Adding an extraction call to all requests would increase latency and couple execution to a component whose semantic evaluation currently fails several cases.

**Why a modular monolith?** One deployment and local database keep operation understandable while interfaces isolate transport, orchestration and financial logic. A microservice per module would add network failures and operational work without demonstrated load. MCP's child process is a protocol boundary, not a claim of a distributed production architecture or an OS security sandbox.

**Interview question:** Is the LLM the application? No. It is an untrusted action proposer. Application code validates schemas, executes an allowlist, calculates thresholds, enforces budgets and renders financial evidence.

## 2. Ollama transport, reasoning and metrics

**Problem and concept.** Model inference is a fallible remote operation even when the server runs on localhost. The transport translates typed messages into HTTP and converts the response into a validated `ChatResponse`, independently of financial intent or agent logic.

**Implementation.** `src/llm/ollama-client.ts` defines `ChatMessage`, `ChatRequest`, `ToolCall`, `ChatResponse`, `InferenceMetrics`, `OllamaConfig` and `OllamaError`. `chat` sends POST `/api/chat`, native `tools` and optional `format`, `stream:false`, top-level `think:false`, and `options.num_ctx`, temperature and optional `num_predict`. It preserves required assistant/tool metadata. It accepts empty content when tool calls exist. HTTP status, JSON envelope, role, counts and tool-call shape are checked before use. Native fetch and combined abort signals avoid an SDK dependency.

Counts come from `prompt_eval_count` and `eval_count`; throughput divides generated tokens by `eval_duration` in seconds. Wall-clock latency includes load/network/inference. Missing usage is unknown, never silently zero. Failed capped output retains known counts. Timeouts, unavailable server, missing model, HTTP errors and invalid output are distinct transport outcomes. An interrupted HTTP request does not prove the model server stopped computation immediately.

**Observed debugging history.** Ollama 0.40.19 and `/api/show` identified the installed tag as Qwen3-4B-Thinking-2507 with an unconditional thinking prefill. Direct HTTP reproduced the client symptom: reasoning plus `</think>` appeared in `message.content`, not `message.thinking`, even with correct top-level `think:false`. The tag name alone did not establish template behavior. The client separates an explicit single delimiter into private thinking and final text; native thinking is retained separately. Ambiguous or unfinished delimiters are rejected. No expected-answer substring is used to find a boundary.

The smoke assertion remains exact `MARKET_SENTINEL_OK` after whitespace trimming. This compatibility parser does not disable the model's reasoning computation. Unmarked reasoning cannot be reliably detected, and literal think tags in ordinary prose can be misinterpreted. A compatible non-thinking model/template is the stronger solution, but no model installation was silently replaced.

**Alternatives and scaling.** An Ollama SDK offers convenience but hides less of the learning boundary; streaming improves perceived latency but complicates partial JSON/tool parsing and cancellation. Production needs inference admission limits, model-version pinning, capacity monitoring and provider-specific tokenization. The current host serializes research inference.

**Interview question:** Why reject an answer that reaches exactly the output cap? It might be a complete answer, but the system conservatively treats it as possibly truncated. Earlier unmarked unfinished reasoning was mistakenly classified as final output; accepting it would expose reasoning and misstate completion.

## 3. Structured output and intent extraction

**Problem and concept.** Syntax and business meaning are different correctness layers. JSON Schema constrains output shape; Zod validates the runtime value. Neither establishes that a symbol was faithfully extracted.

**Code and flow.** `structured-output.ts::structuredOutput` derives JSON Schema from Zod, calls the client, parses JSON, then validates it. It permits one corrective retry for JSON/schema failure, retaining metrics for every attempt. It does not echo invalid content into the retry prompt. Transport errors stop immediately. `financial-intent.ts` owns the five intent values, symbols, nullable positive period and clarification flag. This layer does not execute tools or authorize actions.

**Actual failure.** The evaluation achieved 100% parse/schema validity and intent classification but only 83.3% exact symbol sets and 50% complete records. Missing-symbol clarification and unsupported-request symbol extraction are examples of semantic errors. A schema-valid false flag remains wrong; no assertion was weakened or result rewritten to claim 12/12 semantic accuracy.

**Alternatives/trade-offs.** Prompt-only JSON is less reliable; a handwritten schema duplicates rules. Semantic post-validation could enforce minimum symbols per intent, but must distinguish user ambiguity from model omission. A ticker directory would support company-name resolution but changes the explicit-symbol policy. Production requires broader datasets, adversarial cases and separate schema/semantic dashboards.

**Interview question:** Should every invalid response retry? No. A bounded corrective retry may fix structure; retrying authentication, unavailable models or arbitrary errors can amplify cost without fixing the cause.

## 4. Tools and provider abstraction

**Problem and concept.** A tool call is structured data requesting a function, not executable code. Model-facing native tool calling and execution transport are separate concerns.

`tools/registry.ts` maps names to deterministic mock handlers and a strict shared Zod symbol schema. Initially supported symbols are AAPL, MSFT and NVDA. Mock results have `mock:true`; price fixtures are 101.25, 202.50 and 303.75 USD, not historical prices. Extra keys, unknown/prototype names and unsupported symbols cannot invoke arbitrary code. Handler exceptions are sanitized.

`tools/provider.ts::ToolProvider` exposes definitions and synchronous/asynchronous execute. The bounded agent accepts this interface, enabling native, live and MCP providers without moving financial logic into orchestration. `tool-flow.ts` retains the original two-stage workflow and its eight-initial-call limit. The first assistant's tool-call envelope must be replayed before its tool results; dropping serializer metadata was an early debugging discovery.

**Alternatives and limits.** Direct function imports are simpler for a tiny application but tightly couple orchestration to execution. An orchestration framework could supply routing and retries, but adds hidden control flow and is unnecessary here. Allowlists protect execution, not the correctness of model intent. More sensitive tools would require authorization independent of prompts.

**Interview question:** Why validate after the model saw a schema? Model output is external input. Schema presentation is a generation aid, not proof of compliance or permission.

## 5. Bounded autonomy and grounding

`agents/agent-loop.ts::runAgent` creates a UUID, deadline controller and private conversation, then loops through model selection, validation, sequential execution and observation. It returns when there are no more requested tools or a guard stops it. Five iterations, ten tools, 120 seconds, a 4096 context window, 1024 output reserve and 80% context warning remain the defaults.

```mermaid
sequenceDiagram
  participant UI
  participant API
  participant DB as SQLite
  participant Worker
  participant Agent
  participant Model as Ollama
  participant Tools
  UI->>API: POST research
  API->>DB: Persist queued request and user message
  API-->>UI: 202 + request ID
  Worker->>DB: Claim next request as running
  Worker->>Agent: Execute within configured budgets
  loop Bounded iterations
    Agent->>Agent: Check deadline and context reservation
    Agent->>Model: History + definitions
    Model-->>Agent: Tool calls or final response
    Agent->>Tools: Validate and execute sequentially
    Tools-->>Agent: Evidence or explicit error
  end
  Agent-->>Worker: Grounded result + trace + termination
  Worker->>DB: Atomically persist result, messages, trace
  UI->>API: Poll request
  API-->>UI: Status and evidence
```

Tool identity canonicalizes name and arguments, ignoring metadata/key order. A duplicate within a batch or from an earlier round stops before that batch executes. An oversized tool batch likewise executes nothing. Corrected arguments can recover a failed request, but any earlier tool error remains visible as `tool_failure`. Unknown calls never provide financial facts.

When tools were attempted, financial answers are deterministically rendered from validated results, not unchecked model prose. Guard stops retain tool evidence but do not label an unfinished answer completed. A no-tool clarification/refusal remains model prose and is not independently fact-checked. The dashboard distinguishes evidence from completion status.

**Remaining stochastic failures.** Earlier MCP scenario 8 repeated NVDA price instead of moving to company profile; other runs hit the 1024 output cap during final generation. These were model behavior failures, not MCP connection failures. The final application prompt adds only a general instruction to reuse existing results and finish briefly when requested evidence is available. It does not hardcode scenarios or bypass the final model turn. Native passed 12/12 afterward; MCP still repeated a call in one case. One run cannot establish causal improvement or production reliability.

**Alternatives/scaling.** Silently serving cached duplicate calls to the model could mask a loop; increasing limits hides waste; unbounded retries amplify inference. Keep explicit stops and choose a better validated model/template if reliability is insufficient. Multiple workers would need per-model concurrency, cancellation, request quotas and fairness. Synchronous handlers cannot be preempted; registered network handlers cooperate with deadlines.

**Interview question:** Why is autonomy bounded? A language model cannot guarantee termination, cost or correct recovery. Time, iteration, tool, context and repetition limits are independent failure boundaries.

## 6. Context engineering and memory

**Original failure.** The first budget used UTF-8 bytes of serialized messages/tools as tokens, plus a 128 margin and 1024 reserve. Optional prior reasoning inflated history. It did not incorrectly add cumulative tokens or double-insert definitions. The reported 98.22% estimate was input-plus-reserve, while Ollama's 26.81% was `(635 input + 463 output)/4096`. Comparable measured reserved occupancy was `(635+1024)/4096 = 40.50%`; input occupancy alone was 15.50%.

**Implementation.** `llm/context-budget.ts::ContextBudget` snapshots the exact message prefix, tool definitions and actual prompt token count. If the next request preserves the prefix and definitions, only appended messages use conservative byte estimates plus framing margins. Changed history or missing measurement restores the conservative cold-start fallback. The agent omits optional prior `thinking`, preserving assistant content, calls and tool results. This was verified for the installed Qwen template; it is not universal model advice.

Cumulative consumption answers “how much work did all requests do?” Context occupancy answers “what must fit in this request?” A regression completes with 5400 cumulative input tokens while each request fits in 4096. Output reserve is added separately. Actual server prompt counts are checked after inference too, but cannot retroactively prove that no server truncation occurred. No evidence is silently truncated or summarized.

**Persistent versus short-term memory.** SQLite sessions/messages are durable application history for review. Agent history is short-term state for one execution. The application deliberately does not inject previous stored conversations, alerts or complete records into a fresh model request. Session selection groups records; it does not promise pronoun resolution across requests. Ask explicit follow-up questions with symbols. This zero-history-injection policy is the smallest bounded retrieval policy and avoids stale financial evidence. A future memory selector should retrieve specific user-approved facts, attach age/provenance, reserve their tokens and treat them as untrusted data.

**Alternatives.** Fixed characters-per-token estimates are cheap but unsafe on unusual inputs. Exact tokenization must match the model template. Summarization can lose constraints or invent evidence. A vector database is not justified by three symbols and small local history. Production needs tokenizer parity, evidence-aware compaction and explicit memory retention rules.

**Interview question:** Why can total token consumption exceed the context window? The window applies to each inference request; repeated processing across calls accumulates cost without occupying all those tokens simultaneously.

## 7. MCP lifecycle and trust boundaries

The host owns the agent; `mcp/client/financial-provider.ts` owns SDK client initialization, stdio child startup, discovery and invocation. `mcp/server/financial-server.ts` exposes shared financial handlers; `main.ts` connects stdio. The official SDK is the verified maintained v1 API, installed 1.32.2. The source/compiled paths select `.ts` with tsx or adjacent `.js`. No shell command supplied by the model is spawned.

Discovery is dynamic but constrained: exact allowed names, unique definitions and compatible argument schemas are required. Trusted local descriptions replace remote descriptions to avoid instruction injection. Results require structured content, strict mode-specific output shape and matching symbols. Stdout is protocol only; stderr is drained without logging untrusted content. Only explicitly required environment values reach the child.

Timeout/disconnection closes the provider and never falls back to native fixtures. Connection failures, startup and discovery latency are measured separately from inference. The application defaults to MCP, while `TOOL_PROVIDER=native` selects in-process execution explicitly. A persistent validated cache sits above either transport; an unexpired live cache hit is evidence reuse, not mock fallback. Expired records are never served when retrieval fails.

**Debugging and alternatives.** Installed SDK declarations needed a Node fetch-header alias; schema comparison ignores only `$schema`. Tests cover unexpected child exit, failed discovery cleanup and real stdio parity. Streamable HTTP would allow shared remote tools but requires authentication, authorization, origin/TLS protections and quotas. Stdio provides process separation, not a hostile-code sandbox.

**Interview question:** Does MCP replace native tool calling? No. Ollama native calls select model actions; MCP standardizes how the application discovers and invokes external capabilities.

## 8. Financial adapters, provenance and caching

`services/finnhub.ts` maps quote, free company profile and company-news responses. `sec-edgar.ts` maps submissions and a selected XBRL Assets concept. `financial-data.ts` selects mock/live mode and validates compact result schemas. Fundamentals cover reported total assets, not a valuation engine. Symbol-to-CIK mappings are explicit and checked against response identity. No missing price or symbol is guessed.

`ProviderHttp` supplies native fetch, schema checks, 10-second timeout, serialized rate gates, one bounded transient retry, Retry-After handling and TTL cache. Finnhub spacing is 1100 ms; SEC 500 ms. These per-process limits do not coordinate other software using the same account/IP. Signal-free identical requests coalesce; signal-bearing requests do not share cancellation ownership. Credentials use private headers; redirects are disabled and raw error bodies discarded.

Successful live evidence includes source, retrieval time, underlying data time where available, currency when applicable, cache flag and freshness wording. A profile has no supplied underlying update time; it must say unknown. A financial period-end is not a real-time quote timestamp. News is capped to two headlines/links; filing metadata to two records. External text remains data, never instructions.

`PersistentProvider` adds SQLite caching of validated successful live results. Quotes last 30 seconds, profiles 24 hours, news five minutes and filings one hour. It deducts elapsed time since original retrieval before persisting, preventing a cache hit from extending freshness. Cached result ages are recomputed; failures are not cached. Mock evaluation results bypass this layer's live cache. Data is never silently replaced with fixtures on live failure.

**Access and limitations.** Official Finnhub documentation/pricing and SEC fair-access guidance were verified in Phase 6; references are in `11-financial-data-integration.md`. Free usage is subject to account entitlements and personal-use/redistribution restrictions. SEC needs an identifying contact User-Agent and an aggregate maximum of ten requests/second. The application adds no paid subscription. Credentialed smoke checks in the final application run passed; this verifies actual responses at that time, not universal entitlement or guaranteed data accuracy.

**Alternatives/scaling.** Provider SDKs reduce mapping code but add dependencies. SEC bulk companyfacts enables more metrics but requires deterministic period/unit alignment and smaller projections. A shared cache/limiter is needed for distributed deployments. Persistent storage also needs retention and licensing controls before publishing financial data.

**Interview question:** Why retain retrieval and underlying timestamps? A newly fetched old observation is still old. Retrieval time measures transport recency; source time measures the observation's age.

## 9. SQLite repositories and durable execution

`storage/store.ts::Store` uses built-in `node:sqlite` `DatabaseSync`, verified on Node 26.13.1 with SQLite 3.54.1. It avoids an additional native dependency. Versioned initialization uses `PRAGMA user_version`; unknown newer versions are rejected. WAL, foreign keys, busy timeout, indexes and bound parameters provide local durability and predictable access.

Tables cover sessions, messages, requests, executions, tool traces, watchlists/symbols, jobs/runs, condition state, alerts and financial cache. Result JSON preserves iteration metrics and termination. Atomic transactions persist result, execution, traces and assistant message together. Alert insertion, queued research and threshold state also commit together. Dynamic values never become SQL syntax. Tests include a SQL-looking title, rollback, file-backed restart and expiry.

`app/runtime.ts::Runtime` is a single inference worker with a durable queue capped at 20 pending requests. The API persists before returning 202. Startup marks formerly running requests/runs interrupted; queued requests resume only in the same mode. Graceful shutdown stops admission/draining and waits for the active bounded run, preserving remaining queued work. A crash after inference but before the completion transaction can lose the answer; the system marks interruption instead of silently repeating expensive inference.

**Trade-offs.** Synchronous SQLite is simple at this scale but blocks the event loop during database work. JSON traces avoid premature normalization but cost space. List endpoints cap recent rows; retention/archive tooling is not implemented. This is one application process per database; `storage/process-lock.ts` rejects a second active host before recovery/draining and releases ownership on shutdown. It checks a stale owner's PID before reclaiming a lock; a malformed lock fails explicitly and needs inspection. This is a local startup interlock, not a distributed lease/fencing mechanism. A production queue needs atomic leases, ownership fencing, retention, backup/restore and worker isolation. Protect the database with OS permissions: it stores user prompts and financial evidence unencrypted.

**Interview question:** Does a durable queue guarantee exactly-once execution? No. Database transactions make local state updates atomic, but model inference is an external side effect. Explicit interrupted status avoids claiming exactly-once inference.

## 10. Scheduling and deterministic conditions

`scheduler/scheduler.ts::Scheduler` polls due jobs once per second and runs one batch at a time. Jobs refer to a watchlist, interval, above/below threshold, pause state, next run and last outcome. Each symbol retrieves a validated quote via the provider. Application code compares numbers; the model does not calculate thresholds. A transition from not-matched to matched creates an alert with the actual observation and queues profile/news research. A continuously matching quote creates no further alert. Leaving the condition re-arms it.

```mermaid
sequenceDiagram
  participant Scheduler
  participant Provider
  participant DB
  participant Worker
  Scheduler->>DB: Load due unpaused jobs
  Scheduler->>Provider: Get quote with timeout
  Provider-->>Scheduler: Evidence or failure
  Scheduler->>Scheduler: Compare price and threshold
  alt Newly matching condition
    Scheduler->>DB: Transaction: queued research + alert + matched state
    Worker->>DB: Drain research queue
  else Failure or already matched
    Scheduler->>DB: Record outcome; no fabricated alert
  end
  Scheduler->>DB: Run evidence + next execution time
```

**Debugging.** Review found that resetting condition state on every job update would duplicate alerts after pause/resume. Reset now occurs only when the monitored condition changes. The scheduler rechecks pause/delete/configuration after awaiting a quote so stale work does not trigger research for a changed job. Provider failures preserve condition state rather than pretending the price crossed back.

Missed intervals coalesce into one due run after restart; there is no catch-up inference storm. Next execution is completion time plus interval, so jobs drift rather than overlapping. Monitoring requires the application to remain running. Thresholds are interpreted in the returned quote currency; cross-currency comparison is not implemented. A local queue-full error produces a failed job and no falsely acknowledged alert; a future run may retry the crossing.

**Alternatives/scaling.** Cron is convenient but cannot itself prevent overlapping work or maintain condition state. A distributed scheduler requires leases, idempotency keys and transactional outbox delivery. Percentage changes require an explicit baseline and deterministic calculation, not an invented prior price. Current jobs support absolute above/below conditions only.

**Interview question:** Why edge-trigger alerts? A level-triggered job would issue repeated alerts and inference every interval while a threshold stays true. Persisted edge state bounds duplicate work across restarts.

## 11. API and React dashboard

`app/api.ts::createApi` implements REST using Node HTTP and Zod. `app/main.ts` wires the database, provider, runtime, scheduler and static assets. Full contracts and examples are in `api.md`. Polling was selected over SSE because results are non-streaming and the local request volume is small. Request IDs are available before the agent execution ID. Errors never serialize arbitrary exceptions.

The React TypeScript dashboard lives in `web/src/App.tsx`, with terminal-style CSS and a Vite production build. Views cover overview metrics, research sessions/results, watchlists and quote retrieval, jobs/alerts/run history, and iteration/tool/token/context inspection. Values come from the API; missing quotes are unavailable, not zero. Mock mode is prominent. Evidence is rendered as React text and HTTPS links, not HTML from a model. The UI exposes empty/loading/error states and marks previously loaded records potentially outdated after a request error.

Metrics are from the latest 100 requests, not lifetime aggregates. The periodic UI poll waits for its preceding refresh to resolve; explicit user refreshes can also run. In-progress iterations are not streamed; their trace becomes available at completion. Saved session history is organized in the research view but does not automatically expand model context. Job settings can be replaced via REST; the dashboard supports creation, editing, pause/resume and deletion. Editing a paused job preserves its pause state.

**Security and testing.** Loopback binding, host checks, narrow Origin validation, JSON-only bounded request bodies and fixed routes reduce accidental exposure. They are not multi-user authentication. DOM tests verify mock labeling, submission, disconnected state and escaped malicious text. Actual visual browser inspection was blocked by the computer-use host's inability to verify the current Windows browser URL; no visual pass is claimed. Production build and API tests passed independently.

**Alternatives/scaling.** Express supplies routing conveniences but was unnecessary for a small API. A frontend framework with SSR/router/cache could improve larger applications; this dashboard needs no search indexing or server components. Large deployments need pagination, background status delivery, component decomposition, accessible visual audits, auth and request rate limits.

**Interview question:** Why not send the entire database session back to the model? Persisted history is an application audit feature, not a justified relevance decision. Unbounded replay wastes context and reintroduces stale evidence and prompt injection.

## 12. Verification and result provenance

Historical measurements are not overwritten by later successes:

| Run | Outcome | Mean latency | Known tokens input/output |
| --- | --- | ---: | ---: |
| Original structured extraction, recorded Phase 2 | 12/12 format, 6/12 complete | 1356.76 ms | 2752 / 446 |
| Original native tools, recorded Phase 3 | 13/13 | 8158.11 ms | 7674 / 6076 |
| User-reported pre-context-fix agent baseline | 10/12, two context stops | 8426 ms | 7829 / 5981 |
| Independently rerun context correction | 11/12, zero context stops; output cap failure | 11176.17 ms | 8087 / 7381 |
| Later user-reported agent baseline | 12/12, zero context stops | 8253 ms | Not supplied |
| Phase 5 native rerun | 12/12 | 11397.60 ms | 8087 / 7817 |
| Phase 5 MCP rerun | 11/12; repeated call | 8151.45 ms | 7611 / 5735 |
| Phase 6 native rerun | 12/12 | 9878.88 ms | 8087 / 6811 |
| Phase 6 MCP rerun | 11/12; output cap | 11274.02 ms | 8087 / 6864 |
| Final application structured run, Dec 3 | 12/12 format, 6/12 complete | 1135.41 ms | 2752 / 442 |
| Final application native tools, Dec 3 | 13/13 | 9237.34 ms | 7929 / 7153 |
| Final application native agent, Dec 3 | 12/12, zero context stops | 8432.47 ms | 8612 / 5998 |
| Final application MCP agent, Dec 3 | 11/12, one repeated call, zero context stops | 6864.14 ms | 8111 / 4913 |

Final MCP startup was 870.93 ms, discovery 20.01 ms, connection failures zero. Structured classification was 100%, exact symbol-set accuracy 83.3%, complete-record accuracy 50%. All four suites retain their original assertions. The failed suites correctly exit nonzero. Different generations, early stops, warm models and output lengths prevent attributing latency differences solely to prompts or transport.

The final financial smoke command actually passed Finnhub profile, quote and news plus SEC filings/assets with available local credentials. Phase 6's earlier skips remain historically accurate. No credential or live quote value is published here. Successful smoke tests establish schema/provenance mapping against actual responses, not investment correctness or a broad availability guarantee.

Software tests use mocks to verify deterministic safety independently of model variability. Existing tests cover missing models, outages, timeouts, malformed responses, auth failures, rate limits, context exhaustion, repeats, capped output and transport cleanup. New tests cover repositories, scheduler, HTTP API, React DOM, durable caching and completed mock application workflows across restart. The final check record is in `verification.md`.

## Revision 1: concepts and architecture

1. Draw the boundary between model selection and application execution. Explain why a prompt is not authorization.
2. Compare the two-stage tool workflow to the bounded agent. Identify the observation that permits another decision.
3. Explain the independent roles of JSON Schema, Zod, an allowlist and deterministic grounding.
4. Explain host/client/server/transport in MCP without calling MCP an LLM framework.
5. Calculate input occupancy, reserved occupancy and cumulative cost for two successive model calls.
6. Distinguish user conversation storage, evidence cache and current model history.
7. Trace a threshold crossing to an alert and explain why the next identical quote creates no alert.

Checkpoint answer: passing schema validation is not semantic accuracy; bounded execution is not guaranteed completion; persistence is not exactly-once external inference.

## Revision 2: code walkthrough and debugging

1. Start at `app/main.ts`, follow POST research in `api.ts`, inspect `Store.enqueue`, `Runtime.drain`, `runAgent`, `OllamaClient.chat` and `Store.finish`.
2. Run software tests without Ollama. Then run each live-model evaluation separately and retain nonzero exits as evidence.
3. Inspect an iteration's estimated and measured occupancy. Reproduce a large prompt rejection without network calls.
4. Follow assistant `tool_calls` and tool-role messages through the serializer. Verify thinking is absent from persisted traces.
5. Trace MCP initialization/discovery/execute/close, then simulate a child exit. Verify no native fallback.
6. Follow a Finnhub quote through profile currency validation, HTTP policy, provenance and durable TTL cache. Check that a cache hit preserves retrieval time.
7. Exercise pause/resume and restart with an already-matched job. Verify no duplicate alert; then test a failure without invented evidence.

Debug in layers: HTTP status/envelope first, parsing/schema next, semantic assertions next, execution/grounding last. Do not change expected facts to make an unexpected response pass. Inspect metadata and fixed-test evidence, not private production reasoning or credential-bearing bodies.

## Revision 3: production system design and interview preparation

**How would you scale inference?** Separate durable admission from workers, add model-specific concurrency limits and per-user quotas, measure queue wait versus inference latency, and preserve per-request deadlines. More workers alone can exhaust GPU memory.

**How would you scale scheduling?** Claim jobs with leases and fencing tokens, use an outbox for research dispatch, make threshold transitions idempotent, and define catch-up semantics. A process-local Boolean is insufficient across replicas.

**How would you strengthen financial trust?** Validate source identity, units and periods, retain original timestamps, compare independent sources when licensed, expose stale data explicitly, and avoid LLM arithmetic. Schema validation alone cannot establish market truth.

**How would you add memory?** Define relevance and retention first. Retrieve small explicit facts with provenance; never replay all messages automatically. Exact token budgeting and user control matter more than choosing a vector database.

**What would you secure before hosting?** Authenticated user/resource authorization, TLS, CSRF and host policy, quotas, encrypted backups, secret rotation, provider licensing, audit retention and safe renderer links. Localhost assumptions do not survive a reverse proxy unchanged.

**How would you evaluate reliability?** Keep deterministic guardrail tests separate from statistical model evaluations; record model/template/configuration, repeated runs, task coverage, known token counts, latency distribution and failure categories. Never promote a fixed 12-case pass into a universal accuracy claim.

**What remains intentionally limited?** Three symbols, absolute price thresholds, one process per database, no trading, no public deployment/authentication, no full fundamentals engine, no automatic cross-request model memory, no guaranteed model completion and no visually verified browser session in this implementation run.

## Reference material

- [Node SQLite API](https://nodejs.org/api/sqlite.html): built-in database and prepared statements; installed runtime was separately exercised.
- [React from scratch](https://react.dev/learn/build-a-react-app-from-scratch) and [Vite guide](https://vite.dev/guide/): frontend build choices.
- [Ollama chat](https://docs.ollama.com/api/chat) and [tool calling](https://docs.ollama.com/capabilities/tool-calling).
- [MCP TypeScript SDK v1](https://github.com/modelcontextprotocol/typescript-sdk/tree/v1.x).
- [Financial source documentation and restrictions](11-financial-data-integration.md).
