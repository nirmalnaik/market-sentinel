# Context engineering: measured occupancy versus consumption

## Original failure and root cause

The user-provided baseline was 10/12 passing, 8426 ms mean latency, 7829 input tokens and 5981 output tokens. Scenarios 7 and 8 stopped at `context_exhausted`; scenario 7 had already executed both correct price tools. These are reported baseline measurements, distinct from the earlier archived run in `09-agentic-loop.md`.

The old preflight formula was `UTF8Bytes(JSON.stringify({messages, tools})) + 128 + outputReserve`. It treated transport bytes as tokenizer tokens. Plain English and JSON commonly occupy several bytes per token; the estimator also counted JSON envelope overhead that is not reproduced verbatim by the model's chat template. Prior private reasoning was retained in assistant history and included in that estimate, magnifying growth. The 128-unit margin and 1024-token reserve added further headroom. Neither cumulative input/output counters nor duplicate insertion of definitions was the cause: cumulative totals were telemetry only, and definitions and messages were counted once in each request. Re-sending history in later requests is necessary and differs from accidentally counting it twice in one request.

The reported example compared unlike quantities: 98.22% was an estimated input-plus-reserve fraction. Ollama's 26.81% was `(635 prompt + 463 generated) / 4096`. The comparable measured input-plus-reserve fraction is `(635 + 1024) / 4096 = 40.50%`; input-only occupancy is 15.50%. This explains part of the discrepancy; byte-as-token inflation explains the rest.

## Investigation and protocol checks

Read AGENTS.md, inspected the agent budget, client serializer, registry and test harness, and verified environment defaults. `/api/ps` initially had no loaded model; during the rerun it confirmed qwen3:4b with `context_length: 4096`, runner llamacpp, digest `359d7dd4bcdab3d86b87d73ac27966f4dbb9f5efdfcc75d34a8764a09474fae7`. Client requests still send `num_ctx: 4096` and `num_predict: 1024`.

The installed Qwen template renders prior thinking only if the optional Thinking field is present; tool calls and content have separate branches. The bounded agent now omits prior `thinking` while retaining assistant final content, complete tool-call envelopes, tool names and results. This policy is specific to the current Qwen loop, not a universal rule for every model. The general Ollama client and legacy two-stage workflow still preserve thinking for consumers that need it. Live sequential behavior validates this choice operationally; it cannot guarantee identical model decisions after removing reasoning. The model continues to spend output tokens on thinking.

Reference model behavior: https://huggingface.co/Qwen/Qwen3-4B-Thinking-2507

## Current strategy

`ContextBudget` is local to one execution. Before the first call it retains the conservative byte fallback, rejecting clearly oversized input before any network access. After a successful response, it snapshots the exact request's messages and definitions together with Ollama's `prompt_eval_count` (inputTokens).

For append-only history with unchanged tool definitions:

`estimated input = last measured prompt tokens + UTF-8 bytes of new messages + 32 per new message + 128 safety margin`

Only new assistant/tool messages use the byte upper estimate. Known prompt content, including tool definitions, uses the actual measurement, not a repeatedly accumulated estimate. Every successful call refreshes the anchor. Changed history, changed definitions or unavailable measurements invalidate reuse and restore the fallback. Tool results stay compact JSON; telemetry, previous request metrics and reasoning are never inserted into the conversation.

The full 1024-token output reserve is added independently. The existing 80% warning and 100% stop remain, as do actual-token postflight checks, output-cap rejection, deadlines, iteration/tool budgets and duplicate-call detection. No prompt or tool evidence is silently truncated. The estimate is still a heuristic around chat framing; exact model-tokenizer/template parity would be stronger, and a server-side preflight token-count endpoint would be preferable if supported. Measurements can conceal server truncation, so anchors are accepted only after the existing capacity checks and preflight policy; monitoring remains necessary.

Telemetry distinguishes `estimatedInputTokens`, `contextEstimateSource`, estimated input-plus-reserve utilization, `measuredInputUtilization`, and `measuredReservedUtilization`. Existing LLM utilization is actual input-plus-generated-output, while cumulative input/output counters track total consumption across requests. Cumulative consumption may safely exceed 4096; it never participates in occupancy checks.

## Alternatives and limitations

A fixed characters-per-token ratio would improve average accuracy but can underestimate unusual text and lacks measurement feedback. Increasing context hides waste and increases memory demand; 4096 remains unchanged. Automatic summarization risks losing tool evidence and was not added. Exact tokenization introduces model-specific dependencies. The current hybrid is conservative for new content and grounded in observed counts for retained content. Large cold-start prompts or large tool results can still be rejected earlier than strictly necessary. Synchronous fixture execution, no-call answer limitations and model stochasticity remain as documented in Phase 4.

## Regression coverage

Tests check measured-prefix arithmetic, unchanged-definition reuse, history/schema-change invalidation, unknown measurements, removal of private reasoning without losing tool calls/results, and cumulative 5400 input tokens completing under a 4096 per-request window. Existing tests still reject oversized initial input, oversized retained assistant content, and server-reported over-budget prompts. The history-growth test now uses required content instead of reasoning because reasoning is intentionally omitted. Evaluation prompts, expected facts, multi-turn requirement and all assertions remain unchanged.

## Actual before/after results (2026-12-03)

Typecheck, build and all 67 unit tests passed. The unchanged 12-scenario live suite was independently rerun once after the fix, at 4096 context and 1024 output reserve:

| Metric | User-reported baseline | Independently rerun after fix |
| --- | ---: | ---: |
| Scenarios passing | 10/12 | 11/12 |
| Context-exhausted stops | 2 | 0 |
| Mean latency | 8426 ms | 11176.17 ms |
| Total input tokens | 7829 | 8087 |
| Total output tokens | 5981 | 7381 |
| Unknown token usage | Not supplied | 0 |

Scenario 7 completed in two requests with both required prices. Its final-request estimate including reserve was 51.76%, versus 36.33% measured input plus reserve. Scenario 8 completed in three requests, with price and profile selected in separate rounds. Its final-request estimate was 47.27%, versus 36.62% measured input plus reserve. Scenario 1 iteration 2 estimated 45.26%, versus 35.01% measured input plus reserve, replacing the previously reported 98.22% estimate (different stochastic run).

Scenario 6 (NVDA news) failed on final generation at 1024 output tokens: the existing cap rejection returned `llm_error`. It had executed the correct news tool; input counts were 354 then 406, and output counts 153 then 1024. This was not context exhaustion. The evaluation exited nonzero, and this failure was not hidden by retries, changed assertions or increased limits. The remaining output-cap/model reliability issue is distinct from the repaired context estimator.

Latency rose about 32.6%, input usage 3.3%, and output usage 23.4%. Completion of previously blocked rounds and variable reasoning generation change the workload; a single before/after run cannot isolate speed effects. No performance improvement is claimed. Both original context failures are resolved in the live rerun, while universal model completion is not established. No MCP integration was started.
