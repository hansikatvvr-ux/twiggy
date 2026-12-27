import { Minus, Plus, ShoppingBag, Trash2, AlertTriangle, Clock, Flame, ArrowRight } from 'lucide-react';
import type { Cart } from '../types';

function VegDot({ type }: { type: 'veg' | 'egg' | 'nonveg' }) {
  const color =
    type === 'veg' ? 'border-emerald-600 text-emerald-600' : type === 'egg' ? 'border-amber-500 text-amber-500' : 'border-rose-600 text-rose-600';
  const dot = type === 'veg' ? 'bg-emerald-600' : type === 'egg' ? 'bg-amber-500' : 'bg-rose-600';
  return (
    <span className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border ${color}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
    </span>
  );
}

export function CartPanel({
  cart,
  busy,
  onUpdateQty,
  onClear,
  onPreviewOrder,
}: {
  cart: Cart | null;
  busy: boolean;
  onUpdateQty: (dishId: string, qty: number) => void;
  onClear: () => void;
  onPreviewOrder: () => void;
}) {
  if (!cart || cart.items.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center px-6 py-12 text-center">
        <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#FFF0EA] text-[#FF5A1F]">
          <ShoppingBag className="h-7 w-7" />
        </div>
        <h3 className="text-sm font-bold text-[#1F1916]">Your cart is empty</h3>
        <p className="mt-1 max-w-[240px] text-xs text-[#6B5E54]">
          Ask Genie for something delicious or pick dishes from the Browse tab. Every item is checked against your diet & allergens.
        </p>
      </div>
    );
  }

  const budgetPct = Math.min(100, Math.round((cart.total / Math.max(1, cart.budget)) * 100));

  return (
    <div className="flex h-full flex-col">
      {/* Restaurant header */}
      <div className="border-b border-[#EAE4DC] bg-[#FAF8F5] px-4 py-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#6B5E54]">Ordering from</p>
            <h3 className="text-sm font-bold text-[#1F1916]">{cart.restaurant?.name}</h3>
            <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[#6B5E54]">
              <span>{cart.restaurant?.cuisine}</span>
              <span>·</span>
              <span className="flex items-center gap-0.5 tabular-nums">
                <Clock className="h-3 w-3 text-[#FF5A1F]" />
                {cart.eta_minutes} min
              </span>
            </div>
          </div>
          <button
            onClick={onClear}
            disabled={busy}
            className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-[#6B5E54] transition hover:bg-rose-50 hover:text-rose-600"
          >
            <Trash2 className="h-3 w-3" />
            Clear
          </button>
        </div>
      </div>

      {/* Items */}
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2.5">
        {cart.items.map((item) => (
          <div
            key={item.dish_id}
            className="rounded-xl border border-[#EAE4DC] bg-white p-3 transition hover:border-[#D8CFC4]"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2 min-w-0">
                <div className="mt-1">
                  <VegDot type={item.veg_type} />
                </div>
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-semibold text-[#1F1916]">{item.name}</div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-[#6B5E54]">
                    <span className="tabular-nums">₹{item.unit_price} each</span>
                    {item.jain_friendly && (
                      <span className="rounded bg-amber-50 px-1.5 py-0.5 font-semibold text-amber-800">Jain</span>
                    )}
                    {item.spice_level > 0 && (
                      <span className="flex items-center gap-0.5 text-orange-600">
                        <Flame className="h-2.5 w-2.5" />
                        {item.spice_level}/5
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <div className="text-right text-[13px] font-bold text-[#1F1916] tabular-nums">
                ₹{item.line_total}
              </div>
            </div>
            <div className="mt-2.5 flex items-center justify-between">
              <span className="font-mono text-[10px] text-[#A09488]">{item.dish_id}</span>
              <div className="inline-flex items-center gap-2 rounded-lg border border-[#EAE4DC] bg-[#FAF8F5] px-1.5 py-0.5">
                <button
                  disabled={busy}
                  onClick={() => onUpdateQty(item.dish_id, item.quantity - 1)}
                  className="rounded p-0.5 text-[#1F1916] hover:bg-white"
                  aria-label="Decrease quantity"
                >
                  <Minus className="h-3 w-3" />
                </button>
                <span className="min-w-[18px] text-center text-xs font-bold tabular-nums">{item.quantity}</span>
                <button
                  disabled={busy}
                  onClick={() => onUpdateQty(item.dish_id, item.quantity + 1)}
                  className="rounded p-0.5 text-[#1F1916] hover:bg-white"
                  aria-label="Increase quantity"
                >
                  <Plus className="h-3 w-3" />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Totals & warnings */}
      <div className="border-t border-[#EAE4DC] bg-white px-4 py-3.5 space-y-3">
        {cart.requires_high_value_confirm && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-900">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
            <span>
              <strong>Above ₹{cart.high_value_threshold}:</strong> Genie will ask for an extra explicit confirmation before placing this order.
            </span>
          </div>
        )}

        {/* Budget meter */}
        <div>
          <div className="mb-1 flex justify-between text-[10px] font-medium">
            <span className="text-[#6B5E54]">Default Budget (₹{cart.budget})</span>
            <span className={cart.exceeds_budget ? 'font-bold text-rose-600' : 'text-emerald-700'}>
              {cart.exceeds_budget ? `₹${cart.total - cart.budget} over` : `₹${cart.budget - cart.total} left`}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#EFEAE2]">
            <div
              className={`h-full rounded-full transition-all ${
                cart.requires_high_value_confirm ? 'bg-amber-500' : cart.exceeds_budget ? 'bg-rose-500' : 'bg-emerald-500'
              }`}
              style={{ width: `${budgetPct}%` }}
            />
          </div>
        </div>

        <div className="space-y-1 text-xs tabular-nums">
          <div className="flex justify-between text-[#6B5E54]">
            <span>Item subtotal</span>
            <span>₹{cart.subtotal}</span>
          </div>
          <div className="flex justify-between text-[#6B5E54]">
            <span>Delivery fee {cart.delivery_fee === 0 && <span className="text-emerald-600 font-semibold">(Free!)</span>}</span>
            <span>₹{cart.delivery_fee}</span>
          </div>
          <div className="flex justify-between text-[#6B5E54]">
            <span>GST (5%)</span>
            <span>₹{cart.gst}</span>
          </div>
          <div className="flex justify-between border-t border-dashed border-[#EAE4DC] pt-2 text-sm font-extrabold text-[#1F1916]">
            <span>To Pay</span>
            <span>₹{cart.total}</span>
          </div>
        </div>

        <button
          disabled={busy}
          onClick={onPreviewOrder}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#FF5A1F] py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#E64810] disabled:opacity-60"
        >
          <span>Preview Order in Chat</span>
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
