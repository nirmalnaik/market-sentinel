# Phase 6: financial data integration

## Later application verification

The final application smoke run on December 3 successfully retrieved and validated Finnhub profile, quote and company news, plus SEC filings and Assets, using available private local configuration. This supersedes the earlier credential-skipped status for that later run only; historical results below are preserved. SQLite caching, scheduling and the dashboard were subsequently added and are documented in `learning-handbook.md` and `verification.md`.

## Provider choice and verified access

Finnhub supplies quotes (`/quote`), free company profiles (`/stock/profile2`) and North American company news (`/company-news`). On 2026-12-03 the official pricing page's application bundle advertised a free plan with 60 calls/minute, company profiles and one year of company news. The OpenAPI definition explicitly identifies profile2 as the free profile endpoint. No premium endpoints or subscriptions were added. Actual access is account-dependent; HTTP 401/403 becomes `AUTH_OR_ENTITLEMENT`, never an upgrade or mock fallback.

Finnhub's terms limit personal plans and prohibit redistribution of data or derived results without written approval. This implementation is for local personal research, not public portfolio datasets, a hosted dashboard or commercial use. No live provider data is published by the smoke command. Terms also specify a 30 calls/second ceiling above plan-specific limits. The free 60/minute allowance is the tighter bound used here.

SEC data.sec.gov provides unauthenticated submissions and XBRL APIs. Requests require a real identifying User-Agent; no contact identity is invented. SEC limits aggregate usage to 10 requests/second across a user's machines. This application uses a conservative 2/second local ceiling. CIK mappings for the initial supported AAPL, MSFT and NVDA universe are checked against returned company identity/tickers before using submissions. Unsupported symbols fail; there is no guessed CIK resolution.

Official references, verified 2026-12-03:

- https://finnhub.io/pricing (rendered pricing data inspected in its official `/static/js/webpack/dist/main.bundle.4de77626bde75a453a2c.js`)
- https://finnhub.io/terms-of-service
- https://raw.githubusercontent.com/Finnhub-Stock-API/finnhub-go/master/api/openapi.yaml
- https://www.sec.gov/search-filings/edgar-application-programming-interfaces
- https://www.sec.gov/about/developer-resources

## Architecture and lifecycle

`ProviderHttp` handles native fetch, response validation, queueing, timeout, retry, caching and deduplication. `FinnhubAdapter` and `SecAdapter` own provider-specific schemas and mapping. `LiveFinancialProvider` implements the same ToolProvider interface as the native mock registry and MCP provider. The server creates the selected provider and still uses the shared strict symbol argument schema. MCP client discovery validates a mode-specific allowlist; live outputs have strict schemas and `mock: false`.

```mermaid
sequenceDiagram
    participant Agent
    participant MCP
    participant Service as Financial provider
    participant Adapter
    participant API as Finnhub / SEC
    Agent->>MCP: Validated named tool call
    MCP->>Service: execute with cancellation signal
    Service->>Adapter: Typed operation
    Adapter->>Adapter: Cache / deduplicate / rate gate
    Adapter->>API: Native HTTPS GET with private headers
    API-->>Adapter: Provider response
    Adapter->>Adapter: Zod validation + compact projection
    Adapter-->>Service: Facts + provenance
    Service-->>MCP: Validated live result or safe error code
    MCP-->>Agent: Untrusted data, never instructions
```

Mock mode remains the default and exposes the original three tools unchanged. Existing agent/MCP evaluation scripts explicitly force mock mode even if `.env` selects live. Live adds `get_company_filings`; the mock evaluation tool set is not expanded. The live filings tool returns up to two recent 10-K/10-Q/8-K metadata records plus one reported US-GAAP Assets fact. It does not download filing HTML. Fundamentals are deliberately limited to reported total assets, not a complete valuation engine. Selection is deterministic: latest period end, then latest filing date, restricted to 10-K/10-Q and USD units. No LLM financial calculation or inferred ratio is used.

## Reliability and limits

Each adapter request has a 10-second timeout including its rate wait, with native cancellation propagated from the agent through MCP. The transport's existing 10-second MCP deadline remains. Requests are serialized per adapter; Finnhub starts are at least 1100 ms apart, SEC starts at least 500 ms apart. The default live provider is reused across native runs in one process, keeping its queue and cache intact. Multiple separate processes or other software using the account/IP are not globally coordinated: run one live provider process and budget external usage separately. A distributed limiter would be needed for scaling.

At most one retry is permitted for network errors, 429 and server errors. Retry-After seconds or HTTP dates establish a cooldown. If the required delay exceeds five seconds, return a rate-limit/unavailable error rather than retry early; later calls still respect the cooldown. Authentication, entitlement, 404, malformed JSON and schema errors are not retried. Errors contain stable codes, not raw response bodies, URLs with tokens, or exceptions. Live retrieval failures never substitute mock records.

In-memory cache TTLs: quotes 30 seconds, profiles 24 hours, company news five minutes, SEC one hour. Each HTTP instance holds at most 100 entries, evicting the oldest insertion when full. Expired entries are never served as stale fallbacks. Concurrent identical calls without individual cancellation signals share one request; signal-bearing calls are not coalesced so one caller cannot abort another. Provider credentials are private instance state, never URL query parameters or cache keys. No persistence is added.

## Provenance, freshness and context

Every successful live result contains source URL, original retrieval timestamp, underlying timestamp where supplied, cache-hit flag, age in seconds when known, and explicit freshness wording. Cached responses retain the original retrieval time. Quote time comes from Finnhub `t`; currency comes from its validated profile rather than assuming USD. Profiles do not supply an update time and say so. News records preserve publication timestamps and URLs. SEC filings preserve filing dates/accessions; the assets fact preserves period end, filing date, accession and currency. Filing or financial-period age is not market-quote freshness. No result is described as guaranteed real-time, even when the provider advertises live updates.

News is limited to two headlines and links from an explicit last-seven-days window; summaries and article bodies are omitted. Company names and headlines are length-limited, results are compact JSON, and the 4096 context budget and output reserve remain unchanged. Large evidence can still trigger a safe context stop. All external text is untrusted data. The host renders financial answers from tool evidence and cannot turn a failed lookup into an invented price. Validation proves shape and provenance presence, not factual correctness or immunity to malicious text.

## Configuration and security

Set `FINANCIAL_DATA_MODE=live`, `FINNHUB_API_KEY` and `SEC_USER_AGENT` in untracked `.env`. Use a real application/contact identity such as your own application name and email, not a placeholder. The MCP client passes only these explicit provider settings plus SDK-safe environment variables to its child. No key or identity enters model history. Finnhub authentication uses `X-Finnhub-Token`; provider-echoed keys in public text are redacted. Redirects are disabled to prevent credential forwarding to another origin. Text error bodies are discarded. The stdio server's stdout remains protocol-only.

During review, `.env.example` contained a credential. It was replaced with an empty placeholder and mock mode. The key was not transferred to another file or used for a live request. If it has been shared or committed, rotate it; removal from the current file does not remove repository history. The portfolio architecture SVG is not modified.

## Alternatives, failure scenarios and scalability

An SDK would simplify some endpoint mappings but add dependencies and obscure HTTP policy; native fetch plus existing Zod keeps the boundary explicit. SEC companyfacts bulk data would support wider fundamentals coverage but is too large for a tool response; a selected companyconcept is smaller. Adding revenues, earnings, shares, ratios or TTM calculations requires careful unit/period alignment and tests, not model arithmetic. News syndication rights and Finnhub account entitlements constrain publication. No real-price accuracy claim is made before live credentialed verification.

Missing credentials, unsupported symbols, missing data, zero/invalid quotes, inconsistent SEC columns, mismatched company identity, invalid timestamps, expired cache, rate limits, timeout, service outage and malformed payloads all fail explicitly. Empty news is a valid empty result, not invented news. SEC assets retrieval failure currently fails the combined filings tool; partial-result contracts are deferred. Production scaling would require shared rate limits, cancellation-aware singleflight, bounded response streaming, symbol resolution, broader fundamentals coverage and explicit data-license review. SQLite, scheduling and dashboards remain out of scope.

## Verification

`npm run smoke:financial` is opt-in and validates schema/provenance against actual returned fields, not hardcoded stock values. It emits pass/fail/skip status without publishing financial data. In this environment Finnhub was skipped because `FINNHUB_API_KEY` was unavailable; SEC was skipped because an identifying `SEC_USER_AGENT` was unavailable. Therefore external authentication, actual account entitlements and successful end-to-end live financial responses are not verified here. Mocked HTTP tests establish mapping, caching, deduplication, rate limits, retries, timeouts and validation behavior; they are not substitutes for credentialed live tests.

### Actual results, 2026-12-03

Typecheck, build, whitespace checks and all **92 software tests** passed. All original 77 tests remain, with unchanged evaluation assertions. New tests cover response mapping, retrieval timestamps, TTL expiry, concurrent deduplication, no-cache-on-malformation, credential/authentication failures, rate-limit cooldown, bounded retry, timeout cancellation, SEC identity requirements, assets/filings mapping, provider-echoed-key redaction and live MCP discovery/error handling without credentials.

| Mock evaluation metric | Native | MCP |
| --- | ---: | ---: |
| Scenarios passed | 12/12 | 11/12 |
| Context stops | 0 | 0 |
| Mean scenario latency | 9878.88 ms | 11274.02 ms |
| Input tokens | 8087 | 8087 |
| Output tokens | 6811 | 6864 |
| Unknown usage | 0 | 0 |

MCP startup was 688.13 ms, discovery 20.10 ms, and connection failures zero. MCP scenario 6 successfully executed the mock news tool, but the final model generation reached 1024 tokens and was rejected by the existing output-cap guard as `llm_error`. The suite correctly exited nonzero. Assertions and limits were not changed to turn the failure into a pass. These are stochastic model runs, not live financial-source accuracy tests or evidence of a transport performance regression.

Live Finnhub and SEC smoke tests explicitly printed SKIP for unavailable runtime key/contact identity. No live financial request was made using the credential found in the example template. Configure fresh local credentials and run `npm run smoke:financial` to complete account-level verification. The unchanged portfolio SVG SHA-256 is `A8A9C031977ACB043CEEA9D062663139AA7D0E2797BE4E1913A54F2A1F42E7A3`.
