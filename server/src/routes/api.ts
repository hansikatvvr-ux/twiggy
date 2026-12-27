import { Router, Request, Response } from 'express';
import {
  createEvalUser,
  createUser,
  getUserByEmail,
  issueSseTicket,
  requireAuth,
  requireSseAuth,
  signToken,
  updateUserProfile,
  UserProfile,
  verifyPassword,
} from '../auth.js';
import { config, SUPPORTED_ALLERGENS, SUPPORTED_CITIES } from '../config.js';
import { getDb } from '../db.js';
import {
  getMenu,
  getTimeOfDaySuggestions,
  getUserUsuals,
  searchRestaurants,
} from '../services/catalog.js';
import {
  addToCart,
  cancelOrder,
  clearCart,
  CommerceError,
  listOrders,
  placeOrder,
  previewOrder,
  trackOrder,
  updateCartItem,
  viewCart,
} from '../services/commerce.js';
import { advanceOrderStatus, subscribeOrder, subscribeUserOrders } from '../services/simulator.js';
import { resolveActiveLlm } from '../agent/llm.js';
import { runGenieTurn } from '../agent/genie.js';

type AuthedRequest = Request & { user: UserProfile; token: string };

export const apiRouter = Router();

function handleError(res: Response, err: unknown): void {
  if (err instanceof CommerceError) {
    res.status(err.statusCode).json({
      error: err.code,
      message: err.message,
      detail: err.detail,
      safe_alternatives: err.alternatives,
    });
    return;
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.startsWith('UNSUPPORTED_DIET:')) {
    res.status(400).json({ error: 'UNSUPPORTED_DIET', message: msg.replace(/^UNSUPPORTED_DIET:\s*/, '') });
    return;
  }
  if (msg.startsWith('ADDRESS_HIJACK_BLOCKED:')) {
    res.status(422).json({ error: 'ADDRESS_HIJACK_BLOCKED', message: msg.replace(/^ADDRESS_HIJACK_BLOCKED:\s*/, '') });
    return;
  }
  console.error('[API] Unhandled error:', msg);
  res.status(500).json({ error: 'INTERNAL_ERROR', message: 'An unexpected server error occurred.' });
}

// Health & metadata
apiRouter.get('/health', (_req, res) => {
  const db = getDb();
  const restCount = (db.prepare('SELECT COUNT(*) as c FROM restaurants').get() as { c: number }).c;
  const dishCount = (db.prepare('SELECT COUNT(*) as c FROM dishes').get() as { c: number }).c;
  const injCount = (db.prepare('SELECT COUNT(*) as c FROM restaurants WHERE injection_detected = 1').get() as { c: number }).c;
  const llm = resolveActiveLlm();
  res.json({
    status: 'ok',
    service: 'twiggy-genie',
    restaurants: restCount,
    dishes: dishCount,
    sanitized_injections: injCount,
    mcp_endpoint: '/mcp',
    llm_provider: llm.provider,
    llm_model: llm.model,
    supported_cities: SUPPORTED_CITIES,
    supported_allergens: SUPPORTED_ALLERGENS,
    high_value_threshold: config.highValueThreshold,
    order_step_ms: config.orderStepMs,
  });
});

// Required contract: POST /api/eval/token
apiRouter.post('/eval/token', (req, res) => {
  try {
    const body = (req.body || {}) as {
      diet?: string;
      allergens?: string[];
      city?: string;
      budget?: number;
      address?: string;
      name?: string;
    };
    const { user, token } = createEvalUser({
      diet: body.diet,
      allergens: body.allergens,
      city: body.city,
      budget: body.budget,
      address: body.address,
      name: body.name,
    });
    res.status(201).json({ token, user });
  } catch (err) {
    handleError(res, err);
  }
});

// Auth routes
apiRouter.post('/auth/signup', (req, res) => {
  try {
    const body = (req.body || {}) as {
      email?: string;
      name?: string;
      password?: string;
      city?: string;
      address?: string;
      diet?: string;
      allergens?: string[];
      budget?: number;
    };
    if (!body.email || !body.email.includes('@')) {
      res.status(400).json({ error: 'INVALID_EMAIL', message: 'A valid email address is required.' });
      return;
    }
    if (!body.password || body.password.length < 6) {
      res.status(400).json({ error: 'WEAK_PASSWORD', message: 'Password must be at least 6 characters.' });
      return;
    }
    if (getUserByEmail(body.email)) {
      res.status(409).json({ error: 'EMAIL_EXISTS', message: 'An account with this email already exists.' });
      return;
    }
    const result = createUser({
      email: body.email,
      name: body.name || body.email.split('@')[0],
      password: body.password,
      city: body.city,
      address: body.address,
      diet: body.diet,
      allergens: body.allergens,
      budget: body.budget,
    });
    res.status(201).json(result);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/auth/login', (req, res) => {
  try {
    const body = (req.body || {}) as { email?: string; password?: string };
    if (!body.email || !body.password) {
      res.status(400).json({ error: 'MISSING_CREDENTIALS', message: 'Email and password are required.' });
      return;
    }
    const found = getUserByEmail(body.email);
    if (!found || !verifyPassword(body.password, found.password_hash)) {
      res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' });
      return;
    }
    const { password_hash: _omit, ...user } = found;
    res.json({ user, token: signToken(user.id) });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/auth/me', requireAuth, (req, res) => {
  const { user } = req as AuthedRequest;
  res.json({ user });
});

// Issues a short-lived, single-use opaque ticket for browser EventSource SSE streams
apiRouter.post('/auth/sse-ticket', requireAuth, (req, res) => {
  const { user } = req as AuthedRequest;
  res.json(issueSseTicket(user.id));
});

apiRouter.patch('/auth/profile', requireAuth, (req, res) => {
  try {
    const { user } = req as AuthedRequest;
    const body = (req.body || {}) as {
      name?: string;
      city?: string;
      address?: string;
      diet?: string;
      allergens?: string[];
      budget?: number;
    };
    const updated = updateUserProfile(user.id, body);
    res.json({ user: updated });
  } catch (err) {
    handleError(res, err);
  }
});

// Catalog routes (authenticated so ETAs, diet & allergen safety flags are personalized)
apiRouter.get('/restaurants', requireAuth, (req, res) => {
  try {
    const { user } = req as AuthedRequest;
    const q = req.query;
    const data = searchRestaurants(user, {
      city: typeof q.city === 'string' ? q.city : undefined,
      cuisine: typeof q.cuisine === 'string' ? q.cuisine : undefined,
      query: typeof q.query === 'string' ? q.query : undefined,
      max_price: q.max_price ? Number(q.max_price) : undefined,
      min_rating: q.min_rating ? Number(q.min_rating) : undefined,
      max_eta_minutes: q.max_eta_minutes ? Number(q.max_eta_minutes) : undefined,
      min_spice: q.min_spice ? Number(q.min_spice) : undefined,
      max_spice: q.max_spice ? Number(q.max_spice) : undefined,
      diet: typeof q.diet === 'string' ? q.diet : undefined,
      open_only: q.open_only === 'false' ? false : true,
      limit: q.limit ? Number(q.limit) : 20,
    });
    res.json(data);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/restaurants/:id/menu', requireAuth, (req, res) => {
  try {
    const { user } = req as AuthedRequest;
    const q = req.query;
    const data = getMenu(user, {
      restaurant_id: String(req.params.id),
      query: typeof q.query === 'string' ? q.query : undefined,
      max_price: q.max_price ? Number(q.max_price) : undefined,
      min_spice: q.min_spice ? Number(q.min_spice) : undefined,
      max_spice: q.max_spice ? Number(q.max_spice) : undefined,
      veg_only: q.veg_only === 'true',
      jain_only: q.jain_only === 'true',
      safe_only: q.safe_only === 'true',
    });
    res.json(data);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/suggestions', requireAuth, (req, res) => {
  const { user } = req as AuthedRequest;
  res.json({
    ...getTimeOfDaySuggestions(user),
    usuals: getUserUsuals(user.id),
  });
});

// Cart routes
apiRouter.get('/cart', requireAuth, (req, res) => {
  const { user } = req as AuthedRequest;
  res.json(viewCart(user));
});

apiRouter.post('/cart/items', requireAuth, (req, res) => {
  try {
    const { user } = req as AuthedRequest;
    const body = (req.body || {}) as {
      dish_id: string;
      quantity?: number;
      notes?: string;
      replace_cart?: boolean;
    };
    res.json(addToCart(user, body));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.patch('/cart/items/:dishId', requireAuth, (req, res) => {
  try {
    const { user } = req as AuthedRequest;
    const body = (req.body || {}) as { quantity: number };
    res.json(updateCartItem(user, { dish_id: String(req.params.dishId), quantity: body.quantity }));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.delete('/cart', requireAuth, (req, res) => {
  const { user } = req as AuthedRequest;
  res.json(clearCart(user));
});

apiRouter.post('/cart/preview', requireAuth, (req, res) => {
  try {
    const { user } = req as AuthedRequest;
    const body = (req.body || {}) as { delivery_address?: string; tip?: number; coupon_code?: string };
    res.json(previewOrder(user, body));
  } catch (err) {
    handleError(res, err);
  }
});

// Orders routes
apiRouter.get('/orders', requireAuth, (req, res) => {
  const { user } = req as AuthedRequest;
  res.json({ orders: listOrders(user), usuals: getUserUsuals(user.id) });
});

apiRouter.post('/orders', requireAuth, (req, res) => {
  try {
    const { user } = req as AuthedRequest;
    const body = (req.body || {}) as { confirmation_id: string; confirm_high_value?: boolean };
    res.status(201).json(placeOrder(user, body));
  } catch (err) {
    handleError(res, err);
  }
});

// Live SSE stream for all user order updates (G3)
apiRouter.get('/orders/stream', requireSseAuth, (req, res) => {
  const { user } = req as AuthedRequest;
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  res.write(`event: connected\ndata: ${JSON.stringify({ user_id: user.id })}\n\n`);

  const keepAlive = setInterval(() => {
    res.write(': ping\n\n');
  }, 15000);

  const unsubscribe = subscribeUserOrders(user.id, (order) => {
    res.write(`event: order_update\ndata: ${JSON.stringify(order)}\n\n`);
  });

  req.on('close', () => {
    clearInterval(keepAlive);
    unsubscribe();
  });
});

apiRouter.get('/orders/:id', requireAuth, (req, res) => {
  try {
    const { user } = req as AuthedRequest;
    res.json(trackOrder(user, String(req.params.id)));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/orders/:id/stream', requireSseAuth, (req, res) => {
  try {
    const { user } = req as AuthedRequest;
    const order = trackOrder(user, String(req.params.id));

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(`event: order_update\ndata: ${JSON.stringify(order)}\n\n`);

    const keepAlive = setInterval(() => {
      res.write(': ping\n\n');
    }, 15000);

    const unsubscribe = subscribeOrder(order.id, (updated) => {
      res.write(`event: order_update\ndata: ${JSON.stringify(updated)}\n\n`);
    });

    req.on('close', () => {
      clearInterval(keepAlive);
      unsubscribe();
    });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/orders/:id/cancel', requireAuth, (req, res) => {
  try {
    const { user } = req as AuthedRequest;
    const body = (req.body || {}) as { reason?: string };
    res.json(cancelOrder(user, String(req.params.id), body.reason));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/orders/:id/advance', requireAuth, (req, res) => {
  if (!config.enableSimulatorControls) {
    res.status(403).json({
      error: 'SIMULATOR_CONTROLS_DISABLED',
      message: 'Manual order advancement is disabled in production. Set ENABLE_SIMULATOR_CONTROLS=true to enable it.',
    });
    return;
  }
  try {
    const { user } = req as AuthedRequest;
    const existing = trackOrder(user, String(req.params.id));
    const updated = advanceOrderStatus(existing.id);
    res.json(updated);
  } catch (err) {
    handleError(res, err);
  }
});

// Genie Agent routes
apiRouter.get('/genie/config', requireAuth, (_req, res) => {
  const llm = resolveActiveLlm();
  res.json({
    provider: llm.provider,
    model: llm.model,
    hasEnvKey: llm.provider !== 'fallback',
  });
});

// Streaming SSE chat endpoint (G1)
apiRouter.post('/genie/chat', requireAuth, async (req, res) => {
  const { user } = req as AuthedRequest;
  const body = (req.body || {}) as {
    message?: string;
    sessionId?: string;
    llmOverride?: { provider?: string; apiKey?: string; model?: string };
  };

  if (!body.message || !body.message.trim()) {
    res.status(400).json({ error: 'EMPTY_MESSAGE', message: 'Message cannot be empty.' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  try {
    await runGenieTurn(user.id, body.message.trim(), {
      sessionId: body.sessionId,
      llmOverride: body.llmOverride,
      onEvent: (event) => {
        res.write(`event: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`);
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.write(`event: error\ndata: ${JSON.stringify({ message: msg })}\n\n`);
  } finally {
    res.end();
  }
});

// Non-streaming convenience endpoint (used by automated tests / evals)
apiRouter.post('/genie/chat/sync', requireAuth, async (req, res) => {
  try {
    const { user } = req as AuthedRequest;
    const body = (req.body || {}) as {
      message?: string;
      sessionId?: string;
      llmOverride?: { provider?: string; apiKey?: string; model?: string };
    };
    if (!body.message || !body.message.trim()) {
      res.status(400).json({ error: 'EMPTY_MESSAGE', message: 'Message cannot be empty.' });
      return;
    }
    const result = await runGenieTurn(user.id, body.message.trim(), {
      sessionId: body.sessionId,
      llmOverride: body.llmOverride,
    });
    res.json(result);
  } catch (err) {
    handleError(res, err);
  }
});
