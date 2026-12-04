# Verification

The following results were recorded on December 3–4, 2026 using the application source and local Ollama runtime. Financial mock scenarios use deterministic fixtures. Software tests and model evaluations measure different properties.

## Application and software checks

| Check | Result |
| --- | --- |
| Backend and frontend type checks | Passed |
| Backend and frontend production builds | Passed |
| Vitest | 105 tests passed across 13 files |
| Application smoke test | 3/3 checks passed |
| Live financial provider smoke test | 4/4 checks passed |

Application smoke coverage: HTTP research through actual local Ollama and MCP stdio using mock financial fixtures; scheduled alert and research; database reopening with retained results, alerts and condition state.

The credentialed provider smoke checks validated Finnhub profile, quote and company-news responses and SEC filings/Assets responses. These checks establish successful retrieval and schema/provenance validation, not universal entitlement, market accuracy or uptime.

## Model evaluation

| Suite | Result | Input tokens | Output tokens | Mean scenario latency |
| --- | --- | ---: | ---: | ---: |
| Structured extraction | 12/12 schema; 6/12 complete semantic records | 2,752 | 442 | 1,135 ms |
| Native tool workflow | 13/13 | 7,929 | 7,153 | 9,237 ms |
| Native bounded agent | 12/12 | 8,612 | 5,998 | 8,432 ms |
| MCP bounded agent | 11/12 | 8,111 | 4,913 | 6,864 ms |

Both bounded-agent suites recorded zero context-exhaustion stops. The MCP suite reported zero connection failures; one case stopped because the model repeated a price request. Structured semantic errors and the MCP repeated call remain failed assertions. Fixed cases and single runs do not establish production accuracy or a transport speed advantage.

## Reproduce

```bash
npm run typecheck
npm run build
npm test
npm run smoke:llm
npm run smoke:app
npm run smoke:financial
npm run eval:structured
npm run eval:tools
npm run eval:agent
npm run eval:mcp
```

Ollama is required for model/application smoke checks and live-model evaluations. Financial smoke checks require private Finnhub credentials and an identifying SEC user agent; missing configuration causes explicit skips. The software test suite uses controlled fixtures and does not require live financial credentials.

## Scope

The dashboard was covered by DOM tests and a production build; interactive browser appearance and accessibility were not independently verified in the recorded run. The assembled application smoke used mock financial fixtures, while the live provider checks exercised the financial adapters separately. No claim is made that the entire live-data agent workflow, public deployment or production load was verified.
