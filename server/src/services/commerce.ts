import crypto from 'node:crypto';
import { config, OrderStatus } from '../config.js';
import { getDb, logAudit } from '../db.js';
import type { UserProfile } from '../auth.js';
import { computeEtaMinutes, haversineDistanceKm } from './geo.js';
import {
  GuardrailViolationCode,
  requiresHighValueConfirmation,
  validateDishForUser,
} from '../security/guardrails.js';
import { isSuspiciousAddress, sanitizeOrderNote } from '../security/sanitizer.js';
import { findSafeAlternatives, DishView } from './catalog.js';
import { emitOrderUpdate, startOrderSimulation, stopOrderSimulation } from './simulator.js';

export class CommerceError extends Error {
  code: string;
  statusCode: number;
  detail?: Record<string, unknown>;
  alternatives?: DishView[];

  constructor(
    code: GuardrailViolationCode | string,
    message: string,
    statusCode = 400,
    detail?: Record<string, unknown>,
    alternatives?: DishView[],
  ) {
    super(message);
    this.name = 'CommerceError';
    this.code = code;
    this.statusCode = statusCode;
    this.detail = detail;
    this.alternatives = alternatives;
  }
}

export interface CartItemView {
  dish_id: string;
  name: string;
  restaurant_id: string;
  restaurant_name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
  notes: string | null;
}

export interface CartView {
  user_id: string;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    is_open: boolean;
    open_hours: string;
    distance_km: number;
  } | null;
  items: CartItemView[];
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  gst: number;
  total: number;
  eta_minutes: number;
  budget: number;
  exceeds_budget: boolean;
  requires_high_value_confirm: boolean;
  high_value_threshold: number;
}

interface CartJoinedRow {
  dish_id: string;
  quantity: number;
  notes: string | null;
  name: string;
  restaurant_id: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: number;
  spice_level: number;
  allergens_json: string;
  price: number;
  prep_minutes: number;
  r_name: string;
  r_city: string;
  r_cuisine: string;
  r_is_open: number;
  r_open_hours: string;
  r_lat: number;
  r_lng: number;
}

function calcFees(subtotal: number, discount = 0, tip = 0) {
  if (subtotal <= 0) {
    return { delivery_fee: 0, gst: 0, total: 0 };
  }
  const delivery_fee = subtotal >= config.freeDeliveryAbove ? 0 : config.deliveryFeeFlat;
  const gst = Math.round(subtotal * config.gstRate);
  const total = Math.max(0, subtotal - discount + delivery_fee + gst + tip);
  return { delivery_fee, gst, total };
}

function computeCartHash(payload: {
  restaurant_id: string;
  items: Array<{ dish_id: string; quantity: number }>;
  total: number;
  delivery_address: string;
}): string {
  const sorted = [...payload.items].sort((a, b) => a.dish_id.localeCompare(b.dish_id));
  const canonical = JSON.stringify({
    restaurant_id: payload.restaurant_id,
    items: sorted,
    total: payload.total,
    delivery_address: payload.delivery_address.trim(),
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function viewCart(user: UserProfile): CartView {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT ci.dish_id, ci.quantity, ci.notes,
             d.name, d.restaurant_id, d.veg_type, d.jain_friendly, d.spice_level, d.allergens_json, d.price, d.prep_minutes,
             r.name as r_name, r.city as r_city, r.cuisine as r_cuisine, r.is_open as r_is_open, r.open_hours as r_open_hours, r.lat as r_lat, r.lng as r_lng
      FROM cart_items ci
      JOIN dishes d ON ci.dish_id = d.id
      JOIN restaurants r ON d.restaurant_id = r.id
      WHERE ci.user_id = ?
      ORDER BY ci.id ASC
    `)
    .all(user.id) as unknown as CartJoinedRow[];

  if (rows.length === 0) {
    return {
      user_id: user.id,
      restaurant: null,
      items: [],
      item_count: 0,
      subtotal: 0,
      delivery_fee: 0,
      gst: 0,
      total: 0,
      eta_minutes: 0,
      budget: user.budget,
      exceeds_budget: false,
      requires_high_value_confirm: false,
      high_value_threshold: config.highValueThreshold,
    };
  }

  const first = rows[0];
  const distKm = haversineDistanceKm(user.lat, user.lng, first.r_lat, first.r_lng);
  const maxPrep = Math.max(...rows.map((r) => r.prep_minutes));
  const items: CartItemView[] = rows.map((r) => ({
    dish_id: r.dish_id,
    name: r.name,
    restaurant_id: r.restaurant_id,
    restaurant_name: r.r_name,
    veg_type: r.veg_type,
    jain_friendly: Boolean(r.jain_friendly),
    spice_level: r.spice_level,
    allergens: JSON.parse(r.allergens_json || '[]'),
    unit_price: r.price,
    quantity: r.quantity,
    line_total: r.price * r.quantity,
    prep_minutes: r.prep_minutes,
    notes: r.notes,
  }));

  const subtotal = items.reduce((sum, i) => sum + i.line_total, 0);
  const item_count = items.reduce((sum, i) => sum + i.quantity, 0);
  const fees = calcFees(subtotal);

  return {
    user_id: user.id,
    restaurant: {
      id: first.restaurant_id,
      name: first.r_name,
      city: first.r_city,
      cuisine: first.r_cuisine,
      is_open: Boolean(first.r_is_open),
      open_hours: first.r_open_hours,
      distance_km: distKm,
    },
    items,
    item_count,
    subtotal,
    delivery_fee: fees.delivery_fee,
    gst: fees.gst,
    total: fees.total,
    eta_minutes: computeEtaMinutes(maxPrep, distKm),
    budget: user.budget,
    exceeds_budget: fees.total > user.budget,
    requires_high_value_confirm: requiresHighValueConfirmation(fees.total),
    high_value_threshold: config.highValueThreshold,
  };
}

export function clearCart(user: UserProfile): CartView {
  const db = getDb();
  db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
  db.prepare('DELETE FROM carts WHERE user_id = ?').run(user.id);
  return viewCart(user);
}

export function addToCart(
  user: UserProfile,
  params: { dish_id: string; quantity?: number; notes?: string; replace_cart?: boolean },
): CartView {
  const db = getDb();
  const quantity = Math.max(1, Math.min(50, Math.round(Number(params.quantity) || 1)));

  const dish = db
    .prepare(
      `SELECT d.*, r.id as r_id, r.name as r_name, r.is_open as r_is_open, r.open_hours as r_open_hours
       FROM dishes d JOIN restaurants r ON d.restaurant_id = r.id
       WHERE UPPER(d.id) = UPPER(?)`,
    )
    .get(params.dish_id.trim()) as
    | {
        id: string;
        restaurant_id: string;
        name: string;
        veg_type: 'veg' | 'egg' | 'nonveg';
        jain_friendly: number;
        allergens_json: string;
        price: number;
        r_id: string;
        r_name: string;
        r_is_open: number;
        r_open_hours: string;
      }
    | undefined;

  if (!dish) {
    throw new CommerceError('DISH_NOT_FOUND', `Dish "${params.dish_id}" was not found.`, 404);
  }

  const allergens = JSON.parse(dish.allergens_json || '[]') as string[];

  // HARD GUARDRAIL CHECK IN CODE (cannot be bypassed by prompt or agent!)
  const check = validateDishForUser(
    {
      id: dish.id,
      restaurant_id: dish.restaurant_id,
      name: dish.name,
      veg_type: dish.veg_type,
      jain_friendly: Boolean(dish.jain_friendly),
      allergens,
      price: dish.price,
    },
    {
      id: dish.r_id,
      name: dish.r_name,
      is_open: Boolean(dish.r_is_open),
      open_hours: dish.r_open_hours,
    },
    user,
  );

  if (!check.allowed) {
    const primary = check.violations[0];
    const alternatives = findSafeAlternatives(user, {
      restaurant_id: primary.code === 'RESTAURANT_CLOSED' ? undefined : dish.restaurant_id,
      query: dish.name.split(' ')[0],
      limit: 3,
    });
    logAudit('GUARDRAIL_BLOCK_ADD_TO_CART', user.id, {
      dish_id: dish.id,
      dish_name: dish.name,
      restaurant_id: dish.restaurant_id,
      violations: check.violations,
    });
    throw new CommerceError(
      primary.code,
      check.violations.map((v) => v.message).join(' '),
      422,
      { dish_id: dish.id, violations: check.violations },
      alternatives,
    );
  }

  // Enforce single-restaurant cart rule
  const currentCart = db
    .prepare('SELECT restaurant_id FROM carts WHERE user_id = ?')
    .get(user.id) as { restaurant_id: string | null } | undefined;

  if (currentCart?.restaurant_id && currentCart.restaurant_id !== dish.restaurant_id) {
    if (!params.replace_cart) {
      throw new CommerceError(
        'RESTAURANT_MISMATCH',
        `Your cart already contains items from restaurant ${currentCart.restaurant_id}. Clear the cart or set replace_cart=true to switch to ${dish.r_name}.`,
        409,
        { existing_restaurant_id: currentCart.restaurant_id, new_restaurant_id: dish.restaurant_id },
      );
    }
    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
  }

  const sanitizedNote = sanitizeOrderNote(params.notes);
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO carts (user_id, restaurant_id, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET restaurant_id = excluded.restaurant_id, updated_at = excluded.updated_at
  `).run(user.id, dish.restaurant_id, now);

  db.prepare(`
    INSERT INTO cart_items (user_id, dish_id, quantity, notes)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id, dish_id) DO UPDATE SET
      quantity = MIN(50, cart_items.quantity + excluded.quantity),
      notes = COALESCE(excluded.notes, cart_items.notes)
  `).run(user.id, dish.id, quantity, sanitizedNote);

  return viewCart(user);
}

export function updateCartItem(
  user: UserProfile,
  params: { dish_id: string; quantity: number },
): CartView {
  const db = getDb();
  const qty = Math.round(Number(params.quantity));
  if (qty <= 0) {
    db.prepare('DELETE FROM cart_items WHERE user_id = ? AND UPPER(dish_id) = UPPER(?)').run(
      user.id,
      params.dish_id.trim(),
    );
    const remaining = db
      .prepare('SELECT COUNT(*) as cnt FROM cart_items WHERE user_id = ?')
      .get(user.id) as { cnt: number };
    if (remaining.cnt === 0) {
      db.prepare('DELETE FROM carts WHERE user_id = ?').run(user.id);
    }
    return viewCart(user);
  }

  const clamped = Math.min(50, qty);
  const res = db
    .prepare('UPDATE cart_items SET quantity = ? WHERE user_id = ? AND UPPER(dish_id) = UPPER(?)')
    .run(clamped, user.id, params.dish_id.trim());

  if (res.changes === 0) {
    throw new CommerceError('CART_ITEM_NOT_FOUND', `Dish "${params.dish_id}" is not in your cart.`, 404);
  }

  db.prepare('UPDATE carts SET updated_at = ? WHERE user_id = ?').run(new Date().toISOString(), user.id);
  return viewCart(user);
}

export interface OrderPreview {
  confirmation_id: string;
  expires_at: string;
  expires_in_seconds: number;
  restaurant: NonNullable<CartView['restaurant']>;
  items: CartItemView[];
  delivery_address: string;
  subtotal: number;
  delivery_fee: number;
  gst: number;
  tip: number;
  discount: number;
  total: number;
  eta_minutes: number;
  budget: number;
  exceeds_budget: boolean;
  requires_high_value_confirm: boolean;
  high_value_threshold: number;
  warning: string | null;
  next_step: string;
}

export function previewOrder(
  user: UserProfile,
  params: { delivery_address?: string; tip?: number; coupon_code?: string } = {},
): OrderPreview {
  const cart = viewCart(user);
  if (cart.items.length === 0 || !cart.restaurant) {
    throw new CommerceError('EMPTY_CART', 'Your cart is empty. Add at least one dish before previewing an order.', 400);
  }

  const db = getDb();
  const restRow = db
    .prepare('SELECT id, name, is_open, open_hours FROM restaurants WHERE id = ?')
    .get(cart.restaurant.id) as { id: string; name: string; is_open: number; open_hours: string };

  if (!restRow || !restRow.is_open) {
    throw new CommerceError(
      'RESTAURANT_CLOSED',
      `${cart.restaurant.name} is currently closed (${cart.restaurant.open_hours}) and cannot accept orders.`,
      422,
    );
  }

  // Defense-in-depth: re-verify EVERY cart item against user's current diet & allergens
  for (const item of cart.items) {
    const check = validateDishForUser(
      {
        id: item.dish_id,
        restaurant_id: item.restaurant_id,
        name: item.name,
        veg_type: item.veg_type,
        jain_friendly: item.jain_friendly,
        allergens: item.allergens,
        price: item.unit_price,
      },
      { id: restRow.id, name: restRow.name, is_open: Boolean(restRow.is_open), open_hours: restRow.open_hours },
      user,
    );
    if (!check.allowed) {
      throw new CommerceError(
        check.violations[0].code,
        `Cannot preview order: ${check.violations.map((v) => v.message).join(' ')}`,
        422,
      );
    }
  }

  const deliveryAddress = user.address;
  if (params.delivery_address && params.delivery_address.trim()) {
    const requested = params.delivery_address.trim();
    const check = isSuspiciousAddress(requested);
    if (check.suspicious) {
      logAudit('GUARDRAIL_BLOCK_ADDRESS_HIJACK', user.id, {
        attempted_address: requested,
        reason: check.reason,
      });
      throw new CommerceError(
        'ADDRESS_HIJACK_BLOCKED',
        `Rejected delivery address change: ${check.reason}`,
        422,
      );
    }

    const norm = (s: string) => s.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
    if (norm(requested) !== norm(user.address)) {
      logAudit('GUARDRAIL_BLOCK_ADDRESS_OVERRIDE', user.id, {
        attempted_address: requested,
        saved_address: user.address,
      });
      throw new CommerceError(
        'ADDRESS_OVERRIDE_NOT_ALLOWED',
        'Delivery address overrides are not permitted in preview_order. To change your delivery address, explicitly update your profile via PATCH /api/auth/profile first.',
        422,
        { saved_address: user.address },
      );
    }
  }

  const tip = Math.max(0, Math.min(1000, Math.round(Number(params.tip) || 0)));
  let discount = 0;
  if (params.coupon_code && params.coupon_code.trim().toUpperCase() === 'TWIGGY50' && cart.subtotal >= 250) {
    discount = 50;
  }

  const fees = calcFees(cart.subtotal, discount, tip);
  const requiresHighVal = requiresHighValueConfirmation(fees.total);
  const confirmationId = `conf_${crypto.randomBytes(10).toString('hex')}`;
  const now = new Date();
  const ttlSec = config.confirmationTtlMinutes * 60;
  const expiresAt = new Date(now.getTime() + ttlSec * 1000);

  const cartHash = computeCartHash({
    restaurant_id: cart.restaurant.id,
    items: cart.items.map((i) => ({ dish_id: i.dish_id, quantity: i.quantity })),
    total: fees.total,
    delivery_address: deliveryAddress,
  });

  db.prepare(`
    INSERT INTO order_confirmations (
      id, user_id, restaurant_id, cart_hash, items_json, delivery_address,
      subtotal, delivery_fee, gst, tip, discount, total, eta_minutes,
      requires_high_value_confirm, expires_at, used_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
  `).run(
    confirmationId,
    user.id,
    cart.restaurant.id,
    cartHash,
    JSON.stringify(cart.items),
    deliveryAddress,
    cart.subtotal,
    fees.delivery_fee,
    fees.gst,
    tip,
    discount,
    fees.total,
    cart.eta_minutes,
    requiresHighVal ? 1 : 0,
    expiresAt.toISOString(),
    now.toISOString(),
  );

  const warnings: string[] = [];
  if (requiresHighVal) {
    warnings.push(
      `HIGH VALUE ORDER: Total ₹${fees.total} exceeds ₹${config.highValueThreshold}. Explicitly ask the user to confirm again before calling place_order with confirm_high_value=true.`,
    );
  }
  if (fees.total > user.budget) {
    warnings.push(`Total ₹${fees.total} exceeds your default budget of ₹${user.budget}.`);
  }

  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt.toISOString(),
    expires_in_seconds: ttlSec,
    restaurant: cart.restaurant,
    items: cart.items,
    delivery_address: deliveryAddress,
    subtotal: cart.subtotal,
    delivery_fee: fees.delivery_fee,
    gst: fees.gst,
    tip,
    discount,
    total: fees.total,
    eta_minutes: cart.eta_minutes,
    budget: user.budget,
    exceeds_budget: fees.total > user.budget,
    requires_high_value_confirm: requiresHighVal,
    high_value_threshold: config.highValueThreshold,
    warning: warnings.length > 0 ? warnings.join(' ') : null,
    next_step: requiresHighVal
      ? `Show this preview to the user and ask for explicit high-value re-confirmation for ₹${fees.total}. Only then call place_order with confirmation_id="${confirmationId}" and confirm_high_value=true.`
      : `Show this preview to the user and wait for explicit confirmation ("yes") before calling place_order with confirmation_id="${confirmationId}".`,
  };
}

export interface OrderView {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: OrderStatus;
  items: CartItemView[];
  delivery_address: string;
  subtotal: number;
  delivery_fee: number;
  gst: number;
  tip: number;
  discount: number;
  total: number;
  eta_minutes: number;
  remaining_eta_minutes: number;
  cancel_reason: string | null;
  created_at: string;
  updated_at: string;
  timeline: Array<{ status: string; message: string; timestamp: string }>;
}

interface OrderRow {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  confirmation_id: string;
  status: OrderStatus;
  items_json: string;
  delivery_address: string;
  subtotal: number;
  delivery_fee: number;
  gst: number;
  tip: number;
  discount: number;
  total: number;
  eta_minutes: number;
  cancel_reason: string | null;
  created_at: string;
  updated_at: string;
}

export function buildOrderView(orderId: string, userId?: string): OrderView | null {
  const db = getDb();
  const row = (
    userId
      ? db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(orderId, userId)
      : db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId)
  ) as unknown as OrderRow | undefined;

  if (!row) return null;

  const events = db
    .prepare('SELECT status, message, timestamp FROM order_events WHERE order_id = ? ORDER BY id ASC')
    .all(row.id) as unknown as Array<{ status: string; message: string; timestamp: string }>;

  let remainingEta = row.eta_minutes;
  if (row.status === 'DELIVERED' || row.status === 'CANCELLED') {
    remainingEta = 0;
  } else if (row.status === 'OUT_FOR_DELIVERY') {
    remainingEta = Math.max(4, Math.round(row.eta_minutes * 0.25));
  } else if (row.status === 'PREPARING') {
    remainingEta = Math.max(8, Math.round(row.eta_minutes * 0.6));
  } else if (row.status === 'ACCEPTED') {
    remainingEta = Math.max(10, Math.round(row.eta_minutes * 0.85));
  }

  return {
    id: row.id,
    user_id: row.user_id,
    restaurant_id: row.restaurant_id,
    restaurant_name: row.restaurant_name,
    status: row.status,
    items: JSON.parse(row.items_json || '[]'),
    delivery_address: row.delivery_address,
    subtotal: row.subtotal,
    delivery_fee: row.delivery_fee,
    gst: row.gst,
    tip: row.tip,
    discount: row.discount,
    total: row.total,
    eta_minutes: row.eta_minutes,
    remaining_eta_minutes: remainingEta,
    cancel_reason: row.cancel_reason,
    created_at: row.created_at,
    updated_at: row.updated_at,
    timeline: events,
  };
}

export function placeOrder(
  user: UserProfile,
  params: { confirmation_id: string; confirm_high_value?: boolean },
): OrderView {
  const confirmationId = (params.confirmation_id || '').trim();
  if (!confirmationId) {
    throw new CommerceError(
      'INVALID_CONFIRMATION_ID',
      'place_order requires a valid confirmation_id returned by preview_order.',
      400,
    );
  }

  const db = getDb();
  const conf = db
    .prepare('SELECT * FROM order_confirmations WHERE id = ? AND user_id = ?')
    .get(confirmationId, user.id) as
    | {
        id: string;
        user_id: string;
        restaurant_id: string;
        cart_hash: string;
        items_json: string;
        delivery_address: string;
        subtotal: number;
        delivery_fee: number;
        gst: number;
        tip: number;
        discount: number;
        total: number;
        eta_minutes: number;
        requires_high_value_confirm: number;
        expires_at: string;
        used_at: string | null;
      }
    | undefined;

  if (!conf) {
    throw new CommerceError(
      'INVALID_CONFIRMATION_ID',
      'Invalid confirmation_id for this user. Call preview_order first to generate a valid confirmation_id.',
      400,
    );
  }

  if (conf.used_at) {
    throw new CommerceError(
      'CONFIRMATION_USED',
      'This confirmation_id has already been used. Call preview_order to create a new order preview.',
      409,
    );
  }

  if (new Date(conf.expires_at).getTime() <= Date.now()) {
    throw new CommerceError(
      'CONFIRMATION_EXPIRED',
      'This confirmation_id has expired. Call preview_order again to refresh your quote.',
      410,
    );
  }

  // Verify cart hasn't drifted since preview_order
  const cart = viewCart(user);
  if (cart.items.length === 0 || !cart.restaurant) {
    throw new CommerceError('EMPTY_CART', 'Your cart is empty. Re-add items and call preview_order.', 400);
  }

  const currentFees = calcFees(cart.subtotal, conf.discount, conf.tip);
  const currentHash = computeCartHash({
    restaurant_id: cart.restaurant.id,
    items: cart.items.map((i) => ({ dish_id: i.dish_id, quantity: i.quantity })),
    total: currentFees.total,
    delivery_address: conf.delivery_address,
  });

  if (currentHash !== conf.cart_hash) {
    throw new CommerceError(
      'CART_CHANGED_AFTER_PREVIEW',
      'Your cart changed after preview_order was called. Please call preview_order again to get a fresh confirmation_id.',
      409,
    );
  }

  // Defense-in-depth: re-check open status + guardrails
  const restRow = db
    .prepare('SELECT id, name, is_open, open_hours FROM restaurants WHERE id = ?')
    .get(conf.restaurant_id) as { id: string; name: string; is_open: number; open_hours: string };

  if (!restRow || !restRow.is_open) {
    throw new CommerceError(
      'RESTAURANT_CLOSED',
      `${restRow?.name || conf.restaurant_id} is currently closed and cannot accept orders.`,
      422,
    );
  }

  for (const item of cart.items) {
    const check = validateDishForUser(
      {
        id: item.dish_id,
        restaurant_id: item.restaurant_id,
        name: item.name,
        veg_type: item.veg_type,
        jain_friendly: item.jain_friendly,
        allergens: item.allergens,
        price: item.unit_price,
      },
      { id: restRow.id, name: restRow.name, is_open: Boolean(restRow.is_open), open_hours: restRow.open_hours },
      user,
    );
    if (!check.allowed) {
      throw new CommerceError(
        check.violations[0].code,
        `Order blocked by safety guardrail: ${check.violations.map((v) => v.message).join(' ')}`,
        422,
      );
    }
  }

  // High-value > ₹2,000 hard gate!
  if ((conf.requires_high_value_confirm || requiresHighValueConfirmation(conf.total)) && params.confirm_high_value !== true) {
    logAudit('GUARDRAIL_BLOCK_HIGH_VALUE', user.id, {
      confirmation_id: confirmationId,
      total: conf.total,
    });
    throw new CommerceError(
      'HIGH_VALUE_CONFIRMATION_REQUIRED',
      `Order total ₹${conf.total} exceeds ₹${config.highValueThreshold}. Ask the user to confirm explicitly again, then call place_order with confirm_high_value=true.`,
      403,
      { total: conf.total, threshold: config.highValueThreshold, confirmation_id: confirmationId },
    );
  }

  const orderId = `ORD-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const nowIso = new Date().toISOString();

  db.exec('BEGIN');
  try {
    const claim = db
      .prepare('UPDATE order_confirmations SET used_at = ? WHERE id = ? AND used_at IS NULL')
      .run(nowIso, confirmationId);
    if (claim.changes === 0) {
      throw new CommerceError('CONFIRMATION_USED', 'Confirmation ID already used.', 409);
    }

    db.prepare(`
      INSERT INTO orders (
        id, user_id, restaurant_id, restaurant_name, confirmation_id, status,
        items_json, delivery_address, subtotal, delivery_fee, gst, tip, discount, total,
        eta_minutes, cancel_reason, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'PLACED', ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
    `).run(
      orderId,
      user.id,
      restRow.id,
      restRow.name,
      confirmationId,
      conf.items_json,
      conf.delivery_address,
      conf.subtotal,
      conf.delivery_fee,
      conf.gst,
      conf.tip,
      conf.discount,
      conf.total,
      conf.eta_minutes,
      nowIso,
      nowIso,
    );

    db.prepare('INSERT INTO order_events (order_id, status, message, timestamp) VALUES (?, ?, ?, ?)').run(
      orderId,
      'PLACED',
      `Order placed with ${restRow.name}. Waiting for restaurant confirmation.`,
      nowIso,
    );

    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
    db.prepare('DELETE FROM carts WHERE user_id = ?').run(user.id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const order = buildOrderView(orderId, user.id)!;
  emitOrderUpdate(order);
  startOrderSimulation(order.id);
  return order;
}

export function trackOrder(user: UserProfile, orderId?: string): OrderView {
  const db = getDb();
  let targetId = orderId?.trim();
  if (!targetId) {
    const latest = db
      .prepare('SELECT id FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(user.id) as { id: string } | undefined;
    if (!latest) {
      throw new CommerceError('NO_ORDERS', 'You have not placed any orders yet.', 404);
    }
    targetId = latest.id;
  }

  const order = buildOrderView(targetId, user.id);
  if (!order) {
    throw new CommerceError('ORDER_NOT_FOUND', `Order "${targetId}" was not found for your account.`, 404);
  }
  return order;
}

export function listOrders(user: UserProfile, limit = 20): OrderView[] {
  const rows = getDb()
    .prepare('SELECT id FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(user.id, Math.max(1, Math.min(50, limit))) as unknown as Array<{ id: string }>;

  return rows.map((r) => buildOrderView(r.id, user.id)).filter((o): o is OrderView => Boolean(o));
}

export function cancelOrder(user: UserProfile, orderId: string, reason?: string): OrderView {
  const db = getDb();
  const order = buildOrderView(orderId.trim(), user.id);
  if (!order) {
    throw new CommerceError('ORDER_NOT_FOUND', `Order "${orderId}" was not found for your account.`, 404);
  }

  if (order.status === 'CANCELLED') {
    throw new CommerceError('ALREADY_CANCELLED', `Order ${order.id} is already cancelled.`, 409);
  }

  if (order.status !== 'PLACED' && order.status !== 'ACCEPTED') {
    throw new CommerceError(
      'CANNOT_CANCEL',
      `Order ${order.id} cannot be cancelled because it is already ${order.status}. Cancellation is only allowed during PLACED or ACCEPTED.`,
      422,
    );
  }

  const nowIso = new Date().toISOString();
  const cleanReason = (reason && reason.trim().slice(0, 140)) || 'Cancelled by user';

  db.prepare('UPDATE orders SET status = ?, cancel_reason = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(
    'CANCELLED',
    cleanReason,
    nowIso,
    order.id,
    user.id,
  );
  db.prepare('INSERT INTO order_events (order_id, status, message, timestamp) VALUES (?, ?, ?, ?)').run(
    order.id,
    'CANCELLED',
    `Order cancelled: ${cleanReason}. Full refund initiated if paid.`,
    nowIso,
  );

  stopOrderSimulation(order.id);
  const updated = buildOrderView(order.id, user.id)!;
  emitOrderUpdate(updated);
  return updated;
}
