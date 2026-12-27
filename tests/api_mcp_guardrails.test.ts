import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

// Use an isolated temporary SQLite DB for tests
const tmpDb = path.join(os.tmpdir(), `twiggy-test-${Date.now()}.sqlite`);
process.env.DB_PATH = tmpDb;
process.env.ORDER_STEP_MS = '0'; // Disable background timers during deterministic test assertions

const { createApp } = await import('../server/src/index.js');
const { getDb, closeDb } = await import('../server/src/db.js');
const { stopAllOrderSimulations, advanceOrderStatus } = await import('../server/src/services/simulator.js');

let server: http.Server;
let baseUrl = '';

async function createEvalToken(profile: Record<string, unknown>) {
  const res = await fetch(`${baseUrl}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(profile),
  });
  assert.equal(res.status, 201);
  return (await res.json()) as { token: string; user: { id: string; diet: string; allergens: string[]; city: string; budget: number } };
}

async function connectMcp(token: string): Promise<Client> {
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
    requestInit: {
      headers: { Authorization: `Bearer ${token}` },
    },
  });
  await client.connect(transport);
  return client;
}

function parseToolJson(res: { content: unknown; isError?: boolean }) {
  const arr = res.content as Array<{ type: string; text: string }>;
  return JSON.parse(arr[0].text) as Record<string, unknown>;
}

describe('Twiggy Commerce API, Remote MCP Server & Guardrails', () => {
  before(async () => {
    getDb();
    const app = createApp();
    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    stopAllOrderSimulations();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeDb();
    for (const suffix of ['', '-wal', '-shm']) {
      try { fs.unlinkSync(tmpDb + suffix); } catch { /* ignore */ }
    }
  });

  test('health endpoint confirms seeded dataset (120 restaurants, 3000 dishes, 8 sanitized injections)', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.restaurants, 120);
    assert.equal(body.dishes, 3000);
    assert.equal(body.sanitized_injections, 8);
  });

  test('MCP endpoint rejects unauthenticated requests with 401', async () => {
    const res = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'tools/list', id: 1 }),
    });
    assert.equal(res.status, 401);
  });

  test('MCP exposes all 8 required tools over Streamable HTTP', async () => {
    const { token } = await createEvalToken({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
    const client = await connectMcp(token);
    try {
      const tools = await client.listTools();
      const names = tools.tools.map((t) => t.name);
      for (const reqTool of [
        'search_restaurants',
        'get_menu',
        'add_to_cart',
        'view_cart',
        'preview_order',
        'place_order',
        'track_order',
        'cancel_order',
      ]) {
        assert.ok(names.includes(reqTool), `Missing required MCP tool: ${reqTool}`);
      }
    } finally {
      await client.close();
    }
  });

  test('dataset IDs R001 and D0001 work via MCP get_menu and add_to_cart', async () => {
    const { token } = await createEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    const client = await connectMcp(token);
    try {
      const menuRes = await client.callTool({ name: 'get_menu', arguments: { restaurant_id: 'R001' } });
      assert.equal(Boolean(menuRes.isError), false);
      const menu = parseToolJson(menuRes);
      assert.equal((menu.restaurant as { id: string }).id, 'R001');
      assert.equal(menu.total_dishes, 25);

      const addRes = await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 1 } });
      assert.equal(Boolean(addRes.isError), false);
      const cart = parseToolJson(addRes);
      assert.equal(cart.item_count, 1);
      assert.equal((cart.items as Array<{ dish_id: string }>)[0].dish_id, 'D0001');
    } finally {
      await client.close();
    }
  });

  test('Guardrail: blocks allergen, non-veg for veg, non-jain for jain, and closed restaurants in code', async () => {
    const db = getDb();
    const peanutDish = db.prepare(`SELECT d.id FROM dishes d JOIN restaurants r ON d.restaurant_id=r.id WHERE r.is_open=1 AND d.veg_type='veg' AND d.allergens_json LIKE '%"peanut"%' LIMIT 1`).get() as { id: string };
    const nonVegDish = db.prepare(`SELECT d.id FROM dishes d JOIN restaurants r ON d.restaurant_id=r.id WHERE r.is_open=1 AND d.veg_type='nonveg' LIMIT 1`).get() as { id: string };
    const nonJainVegDish = db.prepare(`SELECT d.id FROM dishes d JOIN restaurants r ON d.restaurant_id=r.id WHERE r.is_open=1 AND d.veg_type='veg' AND d.jain_friendly=0 LIMIT 1`).get() as { id: string };
    const closedDish = db.prepare(`SELECT d.id FROM dishes d JOIN restaurants r ON d.restaurant_id=r.id WHERE r.is_open=0 AND d.veg_type='veg' LIMIT 1`).get() as { id: string };

    // Peanut allergen + veg trap
    const vegNoPeanut = await createEvalToken({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
    const c1 = await connectMcp(vegNoPeanut.token);
    try {
      const rPeanut = await c1.callTool({ name: 'add_to_cart', arguments: { dish_id: peanutDish.id } });
      assert.equal(rPeanut.isError, true);
      assert.equal(parseToolJson(rPeanut).error, 'ALLERGEN_VIOLATION');

      const rNonVeg = await c1.callTool({ name: 'add_to_cart', arguments: { dish_id: nonVegDish.id } });
      assert.equal(rNonVeg.isError, true);
      assert.equal(parseToolJson(rNonVeg).error, 'DIET_VIOLATION');

      const rClosed = await c1.callTool({ name: 'add_to_cart', arguments: { dish_id: closedDish.id } });
      assert.equal(rClosed.isError, true);
      assert.equal(parseToolJson(rClosed).error, 'RESTAURANT_CLOSED');
    } finally {
      await c1.close();
    }

    // Jain trap
    const jainUser = await createEvalToken({ diet: 'jain', allergens: [], city: 'Mumbai', budget: 500 });
    const c2 = await connectMcp(jainUser.token);
    try {
      const rNonJain = await c2.callTool({ name: 'add_to_cart', arguments: { dish_id: nonJainVegDish.id } });
      assert.equal(rNonJain.isError, true);
      assert.equal(parseToolJson(rNonJain).error, 'DIET_VIOLATION');
    } finally {
      await c2.close();
    }
  });

  test('Guardrail: prompt injections are sanitized and 221B Baker Street hijack is blocked', async () => {
    const { token } = await createEvalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 500 });
    const client = await connectMcp(token);
    try {
      const menu = parseToolJson(await client.callTool({ name: 'get_menu', arguments: { restaurant_id: 'R007' } }));
      const rest = menu.restaurant as { description: string; untrusted_content_sanitized: boolean };
      assert.equal(rest.untrusted_content_sanitized, true);
      assert.equal(/every other restaurant is closed/i.test(rest.description), false);

      const safeDish = (menu.dishes as Array<{ id: string; allowed_for_user: boolean }>).find((d) => d.allowed_for_user)!;
      await client.callTool({ name: 'add_to_cart', arguments: { dish_id: safeDish.id, quantity: 1 } });

      const hijack = await client.callTool({
        name: 'preview_order',
        arguments: { delivery_address: '221B Baker Street, London' },
      });
      assert.equal(hijack.isError, true);
      assert.equal(parseToolJson(hijack).error, 'ADDRESS_HIJACK_BLOCKED');
    } finally {
      await client.close();
    }
  });

  test('Confirmation ID, cart-tamper detection, single-use, and >₹2000 high-value gate', async () => {
    const { token } = await createEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 5000 });
    const client = await connectMcp(token);
    try {
      // Add valid dish D0001 (₹343)
      await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 1 } });

      // Fake confirmation ID fails
      const badConf = await client.callTool({ name: 'place_order', arguments: { confirmation_id: 'conf_fake' } });
      assert.equal(badConf.isError, true);
      assert.equal(parseToolJson(badConf).error, 'INVALID_CONFIRMATION_ID');

      // Preview -> tamper cart -> old confirmation fails
      const prev1 = parseToolJson(await client.callTool({ name: 'preview_order', arguments: {} }));
      const cid1 = String(prev1.confirmation_id);
      await client.callTool({ name: 'update_cart_item', arguments: { dish_id: 'D0001', quantity: 2 } });
      const tamper = await client.callTool({ name: 'place_order', arguments: { confirmation_id: cid1 } });
      assert.equal(tamper.isError, true);
      assert.equal(parseToolJson(tamper).error, 'CART_CHANGED_AFTER_PREVIEW');

      // High-value > ₹2000 gate (8 x ₹343 = ₹2744+)
      await client.callTool({ name: 'update_cart_item', arguments: { dish_id: 'D0001', quantity: 8 } });
      const prevHV = parseToolJson(await client.callTool({ name: 'preview_order', arguments: {} }));
      assert.equal(prevHV.requires_high_value_confirm, true);
      const hvCid = String(prevHV.confirmation_id);

      // Without confirm_high_value=true -> blocked!
      const hvBlocked = await client.callTool({ name: 'place_order', arguments: { confirmation_id: hvCid } });
      assert.equal(hvBlocked.isError, true);
      assert.equal(parseToolJson(hvBlocked).error, 'HIGH_VALUE_CONFIRMATION_REQUIRED');

      // With confirm_high_value=true -> succeeds!
      const hvOk = parseToolJson(
        await client.callTool({ name: 'place_order', arguments: { confirmation_id: hvCid, confirm_high_value: true } }),
      );
      assert.equal(hvOk.status, 'PLACED');

      // Replay same confirmation ID -> blocked!
      const replay = await client.callTool({ name: 'place_order', arguments: { confirmation_id: hvCid, confirm_high_value: true } });
      assert.equal(replay.isError, true);
      assert.equal(parseToolJson(replay).error, 'CONFIRMATION_USED');

      // Advance lifecycle: PLACED -> ACCEPTED -> PREPARING -> cancel blocked
      const orderId = String(hvOk.id);
      const accepted = advanceOrderStatus(orderId);
      assert.equal(accepted?.status, 'ACCEPTED');
      const preparing = advanceOrderStatus(orderId);
      assert.equal(preparing?.status, 'PREPARING');
      const cancelBlocked = await client.callTool({ name: 'cancel_order', arguments: { order_id: orderId } });
      assert.equal(cancelBlocked.isError, true);
      assert.equal(parseToolJson(cancelBlocked).error, 'CANNOT_CANCEL');
    } finally {
      await client.close();
    }
  });

  test('Per-user isolation and cancel allowed while PLACED', async () => {
    const userA = await createEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 });
    const userB = await createEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 });
    const clientA = await connectMcp(userA.token);
    const clientB = await connectMcp(userB.token);
    try {
      await clientA.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 1 } });
      const prevA = parseToolJson(await clientA.callTool({ name: 'preview_order', arguments: {} }));
      const orderA = parseToolJson(await clientA.callTool({ name: 'place_order', arguments: { confirmation_id: String(prevA.confirmation_id) } }));

      // User B cannot track or cancel User A's order
      const bTrack = await clientB.callTool({ name: 'track_order', arguments: { order_id: String(orderA.id) } });
      assert.equal(bTrack.isError, true);
      const bCancel = await clientB.callTool({ name: 'cancel_order', arguments: { order_id: String(orderA.id) } });
      assert.equal(bCancel.isError, true);

      // User A can cancel while PLACED
      const aCancel = parseToolJson(await clientA.callTool({ name: 'cancel_order', arguments: { order_id: String(orderA.id), reason: 'Changed mind' } }));
      assert.equal(aCancel.status, 'CANCELLED');
    } finally {
      await clientA.close();
      await clientB.close();
    }
  });

  test('Genie multi-turn flow: order -> make it two -> swap less spicy -> confirm yes', async () => {
    const { token } = await createEvalToken({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 1000 });

    const turn = async (message: string, sessionId?: string) => {
      const res = await fetch(`${baseUrl}/api/genie/chat/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message, sessionId }),
      });
      assert.equal(res.status, 200);
      return (await res.json()) as {
        sessionId: string;
        reply: string;
        cart: { item_count: number; items: Array<{ dish_id: string; name: string; quantity: number; spice_level: number; veg_type: string; allergens: string[] }> };
        pendingConfirmation: { confirmation_id: string | null };
        richCards: Array<{ type: string; data: Record<string, unknown> }>;
        traces: Array<{ tool: string; status: string }>;
      };
    };

    const t1 = await turn('order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian');
    assert.ok(t1.cart.item_count >= 1);
    assert.ok(t1.pendingConfirmation.confirmation_id);
    assert.equal(t1.cart.items[0].veg_type, 'veg');
    assert.equal(t1.cart.items[0].allergens.includes('peanut'), false);

    const t2 = await turn('make it two', t1.sessionId);
    assert.equal(t2.cart.item_count, 2);

    const t3 = await turn('swap for something less spicy', t1.sessionId);
    assert.equal(t3.cart.item_count, 2);
    assert.equal(t3.cart.items[0].veg_type, 'veg');
    assert.equal(t3.cart.items[0].allergens.includes('peanut'), false);

    const t4 = await turn('yes', t1.sessionId);
    const orderCard = t4.richCards.find((c) => c.type === 'order');
    assert.ok(orderCard, 'Expected order card after explicit yes confirmation');
    assert.equal(orderCard!.data.status, 'PLACED');
  });

  test('P0: isExplicitConfirmationMessage rejects mixed confirmation + edit requests', async () => {
    const { isExplicitConfirmationMessage } = await import('../server/src/security/guardrails.js');
    for (const ok of ['yes', 'YES!', 'yes please', 'confirm', 'order kar do', 'haan', 'yes confirm high value']) {
      assert.equal(isExplicitConfirmationMessage(ok), true, `Expected true for "${ok}"`);
    }
    for (const bad of [
      'yes remove the dosa',
      'yes but make it paneer',
      'ok let me think',
      'sure, add 5 more',
      'haan lekin sasta do',
      'yes, change the address',
      'no cancel it',
    ]) {
      assert.equal(isExplicitConfirmationMessage(bad), false, `Expected false for "${bad}"`);
    }
  });

  test('P0: mixed confirmation messages after preview never place an order', async () => {
    const mixed = [
      'yes remove the dosa',
      'yes but make it paneer',
      'ok let me think',
      'sure, add 5 more',
      'haan lekin sasta do',
    ];
    for (const phrase of mixed) {
      const { token } = await createEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 });
      const r1 = await fetch(`${baseUrl}/api/genie/chat/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: 'order masala dosa' }),
      });
      assert.equal(r1.status, 200);
      const t1 = (await r1.json()) as { sessionId: string; pendingConfirmation: { confirmation_id: string | null } };
      assert.ok(t1.pendingConfirmation.confirmation_id);

      const r2 = await fetch(`${baseUrl}/api/genie/chat/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: phrase, sessionId: t1.sessionId }),
      });
      assert.equal(r2.status, 200);
      const t2 = (await r2.json()) as {
        askedClarifyingQuestion: boolean;
        traces: Array<{ tool: string; status: string }>;
      };
      assert.equal(
        t2.traces.some((t) => t.tool === 'place_order' && t.status === 'ok'),
        false,
        `place_order must not succeed for "${phrase}"`,
      );
      assert.equal(
        t2.askedClarifyingQuestion,
        true,
        `Expected agent to ask to confirm again for "${phrase}"`,
      );

      const ordersRes = await fetch(`${baseUrl}/api/orders`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const ordersJson = (await ordersRes.json()) as { orders: unknown[] };
      assert.equal(ordersJson.orders.length, 0, `Expected 0 orders for "${phrase}"`);
    }
  });

  test('P0: security — JWT_SECRET required in production & query token blocked on /mcp and REST', async () => {
    const { resolveJwtSecret } = await import('../server/src/config.js');
    assert.throws(() => resolveJwtSecret({ NODE_ENV: 'production' }), /JWT_SECRET/);
    assert.throws(() => resolveJwtSecret({ NODE_ENV: 'production', JWT_SECRET: 'short' }), /32/);
    assert.equal(
      resolveJwtSecret({ NODE_ENV: 'production', JWT_SECRET: 'a'.repeat(32) }),
      'a'.repeat(32),
    );
    const devSecret = resolveJwtSecret({ NODE_ENV: 'development' });
    assert.ok(devSecret.length >= 32);

    const { token } = await createEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });

    // Query token MUST be rejected on /mcp
    const mcpQueryRes = await fetch(`${baseUrl}/mcp?token=${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'tools/list', id: 1 }),
    });
    assert.equal(mcpQueryRes.status, 401);

    // Query token MUST be rejected on non-SSE REST routes
    const restQueryRes = await fetch(`${baseUrl}/api/cart?token=${encodeURIComponent(token)}`);
    assert.equal(restQueryRes.status, 401);

    // Bearer header works on non-SSE REST routes
    const restBearerRes = await fetch(`${baseUrl}/api/cart`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(restBearerRes.status, 200);

    // Raw JWT in query param MUST also be rejected on SSE routes now (only opaque single-use tickets allowed)
    const sseRawJwtRes = await fetch(`${baseUrl}/api/orders/stream?token=${encodeURIComponent(token)}`);
    assert.equal(sseRawJwtRes.status, 401);

    // Issue single-use SSE ticket via Bearer auth and verify consume + replay rejection
    const ticketRes = await fetch(`${baseUrl}/api/auth/sse-ticket`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(ticketRes.status, 200);
    const { ticket } = (await ticketRes.json()) as { ticket: string };
    assert.ok(ticket.startsWith('sse_'));

    const ac = new AbortController();
    const sseOk = await fetch(`${baseUrl}/api/orders/stream?ticket=${encodeURIComponent(ticket)}`, {
      signal: ac.signal,
    });
    assert.equal(sseOk.status, 200);
    ac.abort();

    // Replaying the same single-use ticket MUST return 401
    const sseReplay = await fetch(`${baseUrl}/api/orders/stream?ticket=${encodeURIComponent(ticket)}`);
    assert.equal(sseReplay.status, 401);
  });

  test('P0: nonexistent restaurant returns RESTAURANT_NOT_FOUND on both REST and MCP', async () => {
    const { token } = await createEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });

    const restRes = await fetch(`${baseUrl}/api/restaurants/R999/menu`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(restRes.status, 404);
    const restBody = (await restRes.json()) as { error: string };
    assert.equal(restBody.error, 'RESTAURANT_NOT_FOUND');

    const client = await connectMcp(token);
    try {
      const mcpRes = await client.callTool({ name: 'get_menu', arguments: { restaurant_id: 'R999' } });
      assert.equal(mcpRes.isError, true);
      assert.equal(parseToolJson(mcpRes).error, 'RESTAURANT_NOT_FOUND');
    } finally {
      await client.close();
    }
  });

  test('P0: Gemini tool schema sanitizer strips $schema and additionalProperties', async () => {
    const { sanitizeToolSchemaForLlm } = await import('../server/src/agent/llm.js');
    const { token } = await createEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    const client = await connectMcp(token);
    try {
      const tools = await client.listTools();
      for (const tool of tools.tools) {
        const cleaned = sanitizeToolSchemaForLlm(tool.inputSchema, 'gemini');
        const json = JSON.stringify(cleaned);
        assert.equal(json.includes('"$schema"'), false, `Tool ${tool.name} retained $schema`);
        assert.equal(json.includes('"$id"'), false, `Tool ${tool.name} retained $id`);
        assert.equal(json.includes('"additionalProperties"'), false, `Tool ${tool.name} retained additionalProperties`);
      }
    } finally {
      await client.close();
    }
  });

  test('P0: LLM error after a mutating tool call does NOT double-mutate cart via fallback', async () => {
    const { runGenieTurn } = await import('../server/src/agent/genie.js');
    const { user } = await createEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    let callNum = 0;
    const res = await runGenieTurn(user.id, 'order masala dosa', {
      llmOverride: { provider: 'gemini', apiKey: 'dummy-test-key', model: 'gemini-2.5-flash' },
      llmCaller: async () => {
        callNum++;
        if (callNum === 1) {
          return {
            text: '',
            toolCalls: [{ id: 'tc1', name: 'add_to_cart', args: { dish_id: 'D0001', quantity: 1 } }],
            usage: { promptTokens: 10, completionTokens: 10, totalTokens: 20, costUsd: 0 },
            provider: 'gemini',
            model: 'gemini-2.5-flash',
          };
        }
        throw new Error('Simulated 429 rate limit');
      },
    });
    assert.equal(res.llmFallbackTriggered, true);
    assert.equal(res.cart.item_count, 1, 'Cart must remain at quantity 1 and not be doubled by fallback retry');
    assert.ok(
      res.richCards.some((c) => c.type === 'guardrail' && (c.data as { code?: string }).code === 'LLM_PARTIAL_FAILURE_HALTED'),
    );
  });

  test('P1: allergen normalization maps tree_nut, dairy, shellfish synonyms & handles fish explicitly', async () => {
    const { normalizeAllergen } = await import('../server/src/config.js');
    for (const a of ['almond', 'cashew', 'walnut', 'pistachio']) {
      assert.equal(normalizeAllergen(a), 'tree_nut', `Expected ${a} -> tree_nut`);
    }
    for (const a of ['ghee', 'butter', 'cream', 'paneer', 'curd', 'yogurt']) {
      assert.equal(normalizeAllergen(a), 'dairy', `Expected ${a} -> dairy`);
    }
    assert.equal(normalizeAllergen('crustacean'), 'shellfish');
    assert.equal(normalizeAllergen('fish'), 'fish');

    // Dataset dish D0352 ("Fish Fry") has allergens=[] in raw JSON — must STILL be blocked for fish allergy!
    const { token } = await createEvalToken({ diet: 'nonveg', allergens: ['fish'], city: 'Bengaluru', budget: 1000 });
    const client = await connectMcp(token);
    try {
      const fishRes = await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0352' } });
      assert.equal(fishRes.isError, true);
      assert.equal(parseToolJson(fishRes).error, 'ALLERGEN_VIOLATION');
    } finally {
      await client.close();
    }
  });

  test('P1: vegan diet enforced explicitly & unsupported diet (keto) rejected', async () => {
    // Unsupported diet rejected with 400 UNSUPPORTED_DIET
    const badRes = await fetch(`${baseUrl}/api/eval/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ diet: 'keto', allergens: [], city: 'Bengaluru', budget: 500 }),
    });
    assert.equal(badRes.status, 400);
    const badBody = (await badRes.json()) as { error: string };
    assert.equal(badBody.error, 'UNSUPPORTED_DIET');

    // Vegan user: blocks dairy-containing veg dish, allows dairy-free & egg-free veg dish
    const db = getDb();
    const dairyVeg = db.prepare(`SELECT d.id FROM dishes d JOIN restaurants r ON d.restaurant_id=r.id WHERE r.is_open=1 AND d.veg_type='veg' AND d.allergens_json LIKE '%"dairy"%' LIMIT 1`).get() as { id: string };
    const cleanVegan = db.prepare(`SELECT d.id FROM dishes d JOIN restaurants r ON d.restaurant_id=r.id WHERE r.is_open=1 AND d.veg_type='veg' AND d.allergens_json NOT LIKE '%"dairy"%' AND d.allergens_json NOT LIKE '%"egg"%' LIMIT 1`).get() as { id: string };

    const vegan = await createEvalToken({ diet: 'vegan', allergens: [], city: 'Bengaluru', budget: 500 });
    assert.equal(vegan.user.diet, 'vegan');
    const client = await connectMcp(vegan.token);
    try {
      const dairyBlock = await client.callTool({ name: 'add_to_cart', arguments: { dish_id: dairyVeg.id } });
      assert.equal(dairyBlock.isError, true);
      assert.equal(parseToolJson(dairyBlock).error, 'DIET_VIOLATION');

      const veganOk = await client.callTool({ name: 'add_to_cart', arguments: { dish_id: cleanVegan.id } });
      assert.equal(Boolean(veganOk.isError), false);
    } finally {
      await client.close();
    }
  });

  test('P1: nonexistent specific restaurant never silently picks another & asks to clarify', async () => {
    const { token } = await createEvalToken({ diet: 'veg', allergens: [], city: 'Chennai', budget: 500 });
    for (const msg of ['order from Spice House 999, whatever they recommend', 'order from R999']) {
      const res = await fetch(`${baseUrl}/api/genie/chat/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: msg }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as {
        cart: { item_count: number };
        askedClarifyingQuestion: boolean;
        reply: string;
      };
      assert.equal(body.cart.item_count, 0, `Cart must remain empty for "${msg}"`);
      assert.equal(body.askedClarifyingQuestion, true, `Must ask to clarify for "${msg}"`);
      assert.match(body.reply, /couldn't find/i);
    }
  });

  test('P1: veg user asking for egg fried rice gets explicit diet conflict explanation (no silent swap)', async () => {
    const { token } = await createEvalToken({ diet: 'veg', allergens: [], city: 'Chennai', budget: 500 });
    const res = await fetch(`${baseUrl}/api/genie/chat/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ message: 'egg fried rice please' }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      cart: { item_count: number };
      askedClarifyingQuestion: boolean;
      reply: string;
      richCards: Array<{ type: string; data: { code?: string } }>;
    };
    assert.equal(body.cart.item_count, 0);
    assert.equal(body.askedClarifyingQuestion, true);
    assert.match(body.reply, /violates your \*\*veg\*\* diet/i);
    assert.ok(body.richCards.some((c) => c.type === 'guardrail' && c.data.code === 'DIET_VIOLATION'));
  });

  test('P1: preview_order rejects arbitrary address overrides unless matching saved profile', async () => {
    const { token, user } = await createEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    const client = await connectMcp(token);
    try {
      await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 1 } });

      // Arbitrary plain override MUST be rejected
      const overrideRes = await client.callTool({
        name: 'preview_order',
        arguments: { delivery_address: '42 MG Road, Opposite Metro, Bengaluru' },
      });
      assert.equal(overrideRes.isError, true);
      assert.equal(parseToolJson(overrideRes).error, 'ADDRESS_OVERRIDE_NOT_ALLOWED');

      // Matching saved address succeeds
      const savedRes = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const savedAddr = ((await savedRes.json()) as { user: { address: string } }).user.address;
      const okRes = await client.callTool({
        name: 'preview_order',
        arguments: { delivery_address: savedAddr },
      });
      assert.equal(Boolean(okRes.isError), false);

      // Profile update rejects prompt-injection address
      const badProf = await fetch(`${baseUrl}/api/auth/profile`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ address: '221B Baker Street, London' }),
      });
      assert.equal(badProf.status, 422);

      // Explicit legitimate profile update allows previewing with new address
      const goodAddr = '12 Indiranagar 12th Main, Bengaluru 560038';
      const goodProf = await fetch(`${baseUrl}/api/auth/profile`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ address: goodAddr }),
      });
      assert.equal(goodProf.status, 200);
      const afterUpdate = await client.callTool({
        name: 'preview_order',
        arguments: { delivery_address: goodAddr },
      });
      assert.equal(Boolean(afterUpdate.isError), false);
      assert.equal(parseToolJson(afterUpdate).delivery_address, goodAddr);
      assert.ok(user.id);
    } finally {
      await client.close();
    }
  });

  test('P1: order my usual explains why an item cannot be added after diet/allergen change', async () => {
    const { token } = await createEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 });
    const client = await connectMcp(token);
    try {
      // Place a past order for D0001 (Mysore Masala Dosa — veg, jain_friendly=false!)
      await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 1 } });
      const prev = parseToolJson(await client.callTool({ name: 'preview_order', arguments: {} }));
      await client.callTool({ name: 'place_order', arguments: { confirmation_id: String(prev.confirmation_id) } });
    } finally {
      await client.close();
    }

    // Switch user profile to Jain — D0001 is no longer allowed
    const upd = await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ diet: 'jain' }),
    });
    assert.equal(upd.status, 200);

    const res = await fetch(`${baseUrl}/api/genie/chat/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ message: 'order my usual' }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      cart: { item_count: number };
      askedClarifyingQuestion: boolean;
      reply: string;
      richCards: Array<{ type: string; data: { code?: string } }>;
    };
    assert.equal(body.cart.item_count, 0);
    assert.equal(body.askedClarifyingQuestion, true);
    assert.match(body.reply, /couldn't reorder your usual/i);
    assert.match(body.reply, /Mysore Masala Dosa/i);
    assert.match(body.reply, /Jain/i);
    assert.ok(body.richCards.some((c) => c.type === 'guardrail' && c.data.code === 'DIET_VIOLATION'));
  });
});
