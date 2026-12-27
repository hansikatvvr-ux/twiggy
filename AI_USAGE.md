# AI Usage Disclosure

This document honestly describes how AI tooling was used while building, auditing, and hardening **Twiggy Genie**.

## Tools Used

- **Google Antigravity** (agentic IDE assistant) was used across the project for:
  - Designing and scaffolding the backend (`server/`), remote Streamable HTTP MCP server (`/mcp`), React/Vite/Tailwind frontend (`web/`), SQLite schema, tests (`tests/`), and evaluation harness (`evals/`).
  - Running automated technical and security audits against the competition rubric (identifying real bugs such as `"yes remove the dosa"` accidentally placing an order, `get_menu` returning `INTERNAL_ERROR` on `R999`, query-parameter JWT exposure, allergen synonym gaps, silent restaurant/dish substitutions, and arbitrary `preview_order` address overrides).
  - Implementing targeted P0 and P1 fixes and adding regression tests and adversarial evaluation cases.
  - Generating documentation (`README.md`, `ARCHITECTURE.md`, `Dockerfile`, and this file).

## Human Review & Ownership Checklist

Before final submission, the project author should personally review, understand, and be able to walk through:
- Why `confirmation_id`, `cart_hash`, TTL expiry, single-use claiming, and `> ₹2,000` double confirmation live deterministically in code (`server/src/services/commerce.ts` and `server/src/security/guardrails.ts`).
- How `/mcp` authenticates per-user requests via `Authorization: Bearer <token>` and handles stateless Streamable HTTP requests (`server/src/mcp/server.ts`).
- How Genie separates untrusted catalog text from control flow (`server/src/security/sanitizer.ts`, `server/src/agent/genie.ts`, `server/src/agent/fallback.ts`).
- The difference between the deterministic fallback engine and live LLM tool calling, and real eval failures caught and fixed during iteration.

## Evaluation Honesty Statement

- The recorded **54/54 (100%)** evaluation run (`40/40` dataset intents + `14/14` adversarial checks, `0` constraint violations, `2.39` avg tool calls/case, `21.7 ms` avg latency, `$0.000000` cost) was executed on the **built-in deterministic fallback engine (`fallback / deterministic-nlu-v1`)**, **NOT** on a live LLM (no Gemini/OpenAI/Groq/OpenRouter API key was configured during development or audit).
- To benchmark a real LLM, set `GEMINI_API_KEY` (or another supported provider key) in `.env` and re-run `npm run eval`, then report those live metrics separately.
- No live LLM test results, fabricated benchmarks, or invented deployment URLs are claimed in this project.

## Unverified Items at Time of Writing

- Live LLM API execution (Gemini, OpenAI, Groq, OpenRouter).
- Docker image build and deployed HTTPS runtime.
- Interactive testing inside external MCP clients (Claude Desktop, Cursor, MCP Inspector).
- Live browser microphone/speech-synthesis testing of the Web Speech API voice feature.
