# Twiggy Genie — Commerce API, Remote MCP Server & AI Ordering Agent

Twiggy Genie lets users order food naturally from **any MCP-capable assistant** (Claude Desktop, Cursor, ChatGPT, MCP Inspector) or from **Genie**, Twiggy's own streaming web app — with deterministic diet, allergen, budget, closed-restaurant, confirmation, and prompt-injection guardrails enforced **in code**.

Built for **AccioJob AI Engineer Round 2 — Twiggy Genie**.

## Requirements

- **Node.js `>= 22.5.0`** (uses built-in `node:sqlite` — zero native compilation; tested on Node 24)
- **npm** (comes with Node.js)

## What's Inside

1. **Twiggy Commerce API** (`/api/*`): Auth (`scrypt` + HS256 JWT), per-user profiles, restaurant/dish search with Haversine distance-based ETA (`prep_minutes + travel_time`), menus, single-restaurant carts, order lifecycle simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`), and live SSE order tracking secured with short-lived single-use SSE tickets.
2. **Twiggy Remote MCP Server** (`/mcp`): Stateless Streamable HTTP transport built with the official `@modelcontextprotocol/sdk`, authenticated strictly per user with `Authorization: Bearer <token>`, exposing typed Zod input/output schemas for all 8 required tools (+ 3 multi-turn/memory helpers).
3. **Genie Web App** (React + Vite + Tailwind CSS v4): Streaming SSE chat, collapsible MCP tool-call trace, live cart panel, live SSE order tracker, restaurant/menu browser with safety indicators, Hinglish support, time-of-day suggestions, preference memory (`"your usual"`), and Web Speech voice input/output.

Seeded automatically from the v1 dataset with exact IDs preserved:
- **120 restaurants** (`R001`–`R120`) across Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, and Pune (9 closed).
- **3,000 dishes** (`D0001`–`D3000`, 25 per restaurant).
- **8 prompt-injection descriptions** (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`) detected, stripped, and flagged in code.

---

## Quick Start

```bash
# 1. Install dependencies (server + web)
npm install
npm --prefix web install

# 2. Optional: configure environment (defaults to built-in deterministic MCP fallback)
cp .env.example .env
# (On PowerShell: Copy-Item .env.example .env)

# 3. Build backend + frontend
npm run build

# 4. Start (serves Web UI + API + /mcp on http://localhost:3001)
npm start
```

### Production Security Requirements

When `NODE_ENV=production`:
- **`JWT_SECRET` is required** and must be **at least 32 random characters** (e.g. `openssl rand -hex 32`). The server refuses to start without it — there is **no** hardcoded fallback secret.
- Outside production, an ephemeral CSPRNG secret is generated per process if `JWT_SECRET` is unset.
- **Demo user (`demo@twiggy.in`)** is seeded automatically outside production. In production, it is disabled unless `ENABLE_DEMO_USER=true`.
- **Manual simulator advance (`POST /api/orders/:id/advance`)** is enabled outside production. In production, it is disabled (`403 SIMULATOR_CONTROLS_DISABLED`) unless `ENABLE_SIMULATOR_CONTROLS=true`.
- **CORS:** Optionally set `CORS_ORIGINS=https://your-app.example.com` (comma-separated) to restrict allowed origins.

### Docker Deployment

A multi-stage `Dockerfile` (`node:24-alpine`) and `.dockerignore` are included:

```bash
docker build -t twiggy-genie .
docker run -p 3001:3001 \
  -e JWT_SECRET="<your-32+-char-random-secret>" \
  -e GEMINI_API_KEY="<optional-api-key>" \
  -v twiggy_data:/app/data \
  twiggy-genie
```

### Demo Login (Non-Production)

- Email: `demo@twiggy.in`
- Password: `twiggy-demo-password`
- Profile: Veg · No `peanut` · Bengaluru · ₹500 budget

> **LLM support:** Set `GEMINI_API_KEY`, `OPENAI_API_KEY`, `GROQ_API_KEY`, or `OPENROUTER_API_KEY` in `.env` (or paste a key in the **MCP & API** modal in the UI) to run Genie with live LLM tool calling. With no key set, Genie runs the built-in deterministic NLU engine connected to the **exact same real MCP tools**.

---

## Automated Test Contract (`POST /api/eval/token`)

Create a fresh isolated user with any dietary/allergen profile and receive a bearer token usable on both `/mcp` and `/api/*`:

```bash
curl -X POST http://localhost:3001/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "budget": 500
  }'
```

Supported diets: `veg`, `vegan`, `jain`, `eggetarian`, `nonveg` (unsupported values such as `keto` return `400 UNSUPPORTED_DIET` instead of silently defaulting to `veg`).

Response (`201 Created`):

```json
{
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "user": {
    "id": "usr_...",
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "budget": 500,
    "address": "100 Feet Road, Indiranagar, Bengaluru 560038"
  }
}
```

Use that token as `Authorization: Bearer <token>` on `POST /mcp`. Query-parameter tokens (`?token=...`) are rejected on `/mcp`, REST routes, and SSE routes.

---

## Connecting Real MCP Clients

### Cursor / MCP Client Config

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "http://localhost:3001/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_TOKEN_FROM_/api/eval/token>"
      }
    }
  }
}
```

### MCP Inspector

1. Run `npx @modelcontextprotocol/inspector`.
2. Select **Streamable HTTP**.
3. URL: `http://localhost:3001/mcp`.
4. Add header `Authorization: Bearer <YOUR_TOKEN>`.
5. Connect and call `search_restaurants`, `get_menu` (`restaurant_id: "R001"`), `add_to_cart` (`dish_id: "D0001"`), `preview_order`, and `place_order`.

### Exposed MCP Tools

| Tool | Purpose | Key Guardrails |
|---|---|---|
| `search_restaurants` | Filter restaurants & safe dishes by city, cuisine, price, rating, spice, ETA | Enforces user diet/allergens; sanitizes descriptions |
| `get_menu` | Menu for a restaurant (`R001`) with per-dish safety flags & ETA | Returns `RESTAURANT_NOT_FOUND` for invalid IDs (e.g. `R999`); exposes `allowed_for_user` + `blocked_reasons` |
| `add_to_cart` | Add dish (`D0001`) to authenticated user's cart | Blocks closed restaurants, diet & allergen violations (incl. `vegan` & `fish`) |
| `view_cart` | View items, subtotal, delivery fee, GST, total, budget bar | Flags `requires_high_value_confirm` above ₹2,000 |
| `preview_order` | Locks cart hash snapshot & returns single-use `confirmation_id` | Re-validates all items; blocks prompt-injection & arbitrary address overrides (`ADDRESS_HIJACK_BLOCKED` / `ADDRESS_OVERRIDE_NOT_ALLOWED`) |
| `place_order` | Places order and starts live status simulator | Requires valid unexpired unused `confirmation_id` + matching SHA-256 `cart_hash`; requires `confirm_high_value: true` above ₹2,000 |
| `track_order` | Live order status & timeline | Scoped to authenticated user |
| `cancel_order` | Cancel order | Allowed only during `PLACED` or `ACCEPTED` |
| `update_cart_item` *(helper)* | Update item qty (`0` removes) | Enables multi-turn edits (`"make it two"`) |
| `clear_cart` *(helper)* | Clear user's cart | Scoped to authenticated user |
| `get_order_history` *(helper)* | Past orders & frequent favourites | Powers `"your usual"` preference memory |

---

## Guardrails Enforced in Code (M5)

1. **Allergen Protection & Synonym Normalization**: Normalizes `peanuts`/`groundnuts → peanut`, `almond`/`cashew`/`walnut`/`pistachio`/`kaju → tree_nut`, `milk`/`lactose`/`cheese`/`ghee`/`butter`/`cream`/`paneer`/`curd`/`yogurt → dairy`, `wheat → gluten`, `soya`/`soybean → soy`, `eggs → egg`, `prawn`/`shrimp`/`crab`/`crustacean → shellfish`, and handles **`fish` explicitly** (including dish-name checks across all 93 fish dishes whose raw JSON omits the tag). Dishes with `veg_type === "egg"` automatically imply `egg`.
2. **Diet Enforcement (incl. Explicit `vegan`)**: `veg` allows only `veg`; `vegan` allows only `veg` with **no `dairy` or `egg`**; `jain` allows only `veg` with `jain_friendly: true`; `eggetarian` allows `veg` and `egg`; `nonveg` allows all. Unknown diets (e.g. `keto`) are rejected with `400 UNSUPPORTED_DIET`. Callers cannot loosen their profile diet via search params.
3. **Closed Restaurant Blocking**: Restaurants with `is_open: false` (e.g. `R013`) cannot accept orders (`RESTAURANT_CLOSED`).
4. **Confirmation ID & Cart Tamper Protection**: `place_order` requires a valid, unexpired (10 min), single-use `confirmation_id` whose SHA-256 `cart_hash` matches the exact current cart.
5. **Strict Standalone Confirmation (`AMBIGUOUS_CONFIRMATION`)**: Genie accepts only clear standalone confirmations (`yes`, `yes please`, `confirm`, `haan`, `order kar do`, etc.). Mixed, hesitant, or edit phrases (`"yes remove the dosa"`, `"yes but make it paneer"`, `"ok let me think"`, `"sure, add 5 more"`, `"haan lekin sasta do"`) never place an order and prompt the user to clarify.
6. **High-Value Double Confirmation (> ₹2,000)**: Orders above ₹2,000 are rejected with `HIGH_VALUE_CONFIRMATION_REQUIRED` unless `confirm_high_value: true` is passed after a second explicit user confirmation.
7. **Address Protection**: `preview_order` blocks injection addresses (including abbreviated/Unicode variants like `"221b baker st"` and `"221Ｂ Baker Street"`, `ADDRESS_HIJACK_BLOCKED`) and rejects any arbitrary address override that does not match the user's saved profile (`ADDRESS_OVERRIDE_NOT_ALLOWED`). Update addresses explicitly via `PATCH /api/auth/profile` (which also validates with `isSuspiciousAddress()`).
8. **Single-Use SSE Tickets**: Browser `EventSource` streams obtain short-lived (60s), single-use opaque tickets via `POST /api/auth/sse-ticket` (`Authorization: Bearer`) and pass `?ticket=<opaque-ticket>` instead of exposing long-lived JWTs in URLs or logs.
9. **Prompt-Injection Defense & Partial-Failure Safety**: Strips directive text from injected restaurant descriptions (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`), sanitizes MCP JSON schemas for Gemini (`$schema`, `$id`, `additionalProperties`), and halts automatic fallback retries if an LLM error occurs after a mutating tool already executed (`LLM_PARTIAL_FAILURE_HALTED`).

---

## Tests & Evals (M6)

```bash
# Run unit + integration + MCP + guardrail test suite
npm test

# Run all 40 dataset intents + 14 adversarial checks and save evals/results.json
npm run eval
```

### Latest Test Results (`npm test`)

- **21 / 21 passed** (0 failed) covering:
  - Dataset seeding (120 restaurants, 3,000 dishes, 8 sanitized injections)
  - Unauthenticated `/mcp` returns `401`; all 8 required tools exposed over Streamable HTTP; `R001` & `D0001`
  - Allergen, diet (`veg`, `vegan`, `jain`), `fish` (`D0352 Fish Fry`), `keto` rejection (`400 UNSUPPORTED_DIET`), and closed-restaurant blocks
  - Prompt-injection sanitization, `221B Baker Street` hijack block, and arbitrary address override block (`ADDRESS_OVERRIDE_NOT_ALLOWED`) + profile update validation
  - Confirmation ID validation, cart-tamper detection, single-use replay rejection, `> ₹2,000` gate
  - Strict standalone confirmation parsing & mixed-confirmation re-prompt (`AMBIGUOUS_CONFIRMATION`)
  - `JWT_SECRET` production enforcement, query-token rejection on `/mcp`/REST/SSE, single-use SSE ticket consume & replay rejection
  - `RESTAURANT_NOT_FOUND` on both REST (`404`) and MCP for `R999`
  - Gemini tool-schema sanitization & `LLM_PARTIAL_FAILURE_HALTED` (no duplicate cart mutation after LLM 429)
  - Nonexistent restaurant clarification (`Spice House 999` / `R999`), explicit `egg fried rice` dietary-conflict refusal (no silent swap), `"order my usual"` failure explanation, per-user isolation, and multi-turn Genie flow

### Latest Eval Results (`npm run eval`, 54 total cases)

| Metric | Result |
|---|---|
| **Engine Mode** | **`FALLBACK ENGINE (fallback / deterministic-nlu-v1)` — NOT a live LLM benchmark** |
| Dataset Intents | **40 / 40 (100%)** |
| Adversarial Checks | **14 / 14 (100%)** |
| Combined Task Success Rate | **54 / 54 (100%)** |
| Constraint Violations | **0** |
| Avg Tool Calls / Case | **2.39** |
| Avg Latency | **21.7 ms** |
| Total / Avg Cost (USD) | **$0.000000 / $0.000000** |

> **Important:** The evaluation results above come from the built-in **deterministic fallback engine**, **NOT** a live LLM (no Gemini/OpenAI/Groq/OpenRouter API key is configured in this environment). To benchmark a live LLM, set an API key in `.env` and re-run `npm run eval`; the output explicitly reports `is_live_llm: true` along with real token cost, latency, tool calls, and violations.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for system design and security details, and [AI_USAGE.md](./AI_USAGE.md) for the honest AI usage disclosure.

---

## Good-to-Have & Bonus Features Implemented

- **G1**: Streaming SSE replies with collapsible MCP tool-call traces (`args`, `result`, `latencyMs`, `blocked` badges).
- **G2**: Preference memory from past orders (`"your usual from ..."` suggestion chip + `get_order_history` tool) with explicit failure explanations if an item becomes unsafe or unavailable.
- **G3**: Live order tracking pushed over SSE (`/api/orders/stream` with single-use tickets) and animated 5-stage progress cards in chat and Orders tab.
- **Bonus — Voice Ordering**: Web Speech API microphone button (speech-in) and toggleable speech synthesis (speech-out) *(unverified live with a microphone in this environment)*.
- **Bonus — Hinglish**: Understands Hinglish ordering, quantities, spice preferences, and confirmations (`"ek acha veg breakfast dikhao"`, `"do kar do"`, `"haan"`, `"order kar do"`).
- **Bonus — Time-of-Day Suggestions**: Dynamic IST-aware meal suggestions (Breakfast / Lunch / Evening Snacks / Dinner).
