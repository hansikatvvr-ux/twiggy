import { EventEmitter } from 'node:events';
import { config, ORDER_LIFECYCLE } from '../config.js';
import { getDb } from '../db.js';
import { buildOrderView, OrderView } from './commerce.js';

const orderEmitter = new EventEmitter();
orderEmitter.setMaxListeners(200);

const activeTimers = new Map<string, NodeJS.Timeout>();

const STATUS_MESSAGES: Record<string, (restaurant: string) => string> = {
  ACCEPTED: (r) => `${r} accepted your order and fired up the kitchen.`,
  PREPARING: (r) => `Your dishes are being freshly prepared at ${r}.`,
  OUT_FOR_DELIVERY: () => `Delivery partner Ravi picked up your order and is heading your way!`,
  DELIVERED: () => `Order delivered! Enjoy your meal 🎉`,
};

export function emitOrderUpdate(order: OrderView): void {
  orderEmitter.emit(`user:${order.user_id}`, order);
  orderEmitter.emit(`order:${order.id}`, order);
}

export function subscribeUserOrders(userId: string, listener: (order: OrderView) => void): () => void {
  const key = `user:${userId}`;
  orderEmitter.on(key, listener);
  return () => orderEmitter.off(key, listener);
}

export function subscribeOrder(orderId: string, listener: (order: OrderView) => void): () => void {
  const key = `order:${orderId}`;
  orderEmitter.on(key, listener);
  return () => orderEmitter.off(key, listener);
}

export function advanceOrderStatus(orderId: string): OrderView | null {
  const db = getDb();
  const row = db
    .prepare('SELECT id, user_id, restaurant_name, status FROM orders WHERE id = ?')
    .get(orderId) as { id: string; user_id: string; restaurant_name: string; status: string } | undefined;

  if (!row) {
    stopOrderSimulation(orderId);
    return null;
  }

  const idx = ORDER_LIFECYCLE.indexOf(row.status as (typeof ORDER_LIFECYCLE)[number]);
  if (idx === -1 || idx >= ORDER_LIFECYCLE.length - 1) {
    stopOrderSimulation(orderId);
    return buildOrderView(orderId, row.user_id);
  }

  const nextStatus = ORDER_LIFECYCLE[idx + 1];
  const nowIso = new Date().toISOString();
  const msgFn = STATUS_MESSAGES[nextStatus];
  const message = msgFn ? msgFn(row.restaurant_name) : `Status updated to ${nextStatus}.`;

  db.prepare('UPDATE orders SET status = ?, updated_at = ? WHERE id = ?').run(nextStatus, nowIso, orderId);
  db.prepare('INSERT INTO order_events (order_id, status, message, timestamp) VALUES (?, ?, ?, ?)').run(
    orderId,
    nextStatus,
    message,
    nowIso,
  );

  const updated = buildOrderView(orderId, row.user_id);
  if (updated) {
    emitOrderUpdate(updated);
    if (nextStatus === 'DELIVERED') {
      stopOrderSimulation(orderId);
    }
  }
  return updated;
}

export function startOrderSimulation(orderId: string, stepMs = config.orderStepMs): void {
  if (stepMs <= 0 || activeTimers.has(orderId)) return;

  const timer = setInterval(() => {
    const updated = advanceOrderStatus(orderId);
    if (!updated || updated.status === 'DELIVERED' || updated.status === 'CANCELLED') {
      stopOrderSimulation(orderId);
    }
  }, stepMs);

  // Allow process to exit cleanly during unit tests/CLI scripts
  if (typeof timer.unref === 'function') {
    timer.unref();
  }
  activeTimers.set(orderId, timer);
}

export function stopOrderSimulation(orderId: string): void {
  const timer = activeTimers.get(orderId);
  if (timer) {
    clearInterval(timer);
    activeTimers.delete(orderId);
  }
}

export function stopAllOrderSimulations(): void {
  for (const timer of activeTimers.values()) {
    clearInterval(timer);
  }
  activeTimers.clear();
}

export function resumeActiveOrderSimulations(): void {
  const rows = getDb()
    .prepare("SELECT id FROM orders WHERE status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY')")
    .all() as unknown as Array<{ id: string }>;
  for (const row of rows) {
    startOrderSimulation(row.id);
  }
}
