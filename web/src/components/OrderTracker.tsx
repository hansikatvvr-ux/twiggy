import { CheckCircle2, Clock, Flame, Bike, PackageCheck, XCircle, FastForward } from 'lucide-react';
import type { Order } from '../types';

const STEPS: Array<{ key: Order['status']; label: string; icon: typeof Clock }> = [
  { key: 'PLACED', label: 'Placed', icon: Clock },
  { key: 'ACCEPTED', label: 'Accepted', icon: CheckCircle2 },
  { key: 'PREPARING', label: 'Preparing', icon: Flame },
  { key: 'OUT_FOR_DELIVERY', label: 'On the way', icon: Bike },
  { key: 'DELIVERED', label: 'Delivered', icon: PackageCheck },
];

export function OrderTracker({
  order,
  compact = false,
  onCancel,
  onAdvance,
}: {
  order: Order;
  compact?: boolean;
  onCancel?: (orderId: string) => void;
  onAdvance?: (orderId: string) => void;
}) {
  const isCancelled = order.status === 'CANCELLED';
  const currentIdx = STEPS.findIndex((s) => s.key === order.status);
  const canCancel = order.status === 'PLACED' || order.status === 'ACCEPTED';
  const canAdvance = !isCancelled && order.status !== 'DELIVERED';

  return (
    <div className={`rounded-2xl border bg-white p-4 shadow-sm animate-fade-up ${isCancelled ? 'border-rose-200' : 'border-[#EAE4DC]'}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-bold text-[#6B5E54]">{order.id}</span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                isCancelled
                  ? 'bg-rose-100 text-rose-700'
                  : order.status === 'DELIVERED'
                    ? 'bg-emerald-100 text-emerald-700'
                    : 'bg-[#FFF0EA] text-[#FF5A1F]'
              }`}
            >
              {order.status.replace(/_/g, ' ')}
            </span>
          </div>
          <h4 className="mt-0.5 text-sm font-bold text-[#1F1916]">{order.restaurant_name}</h4>
          <p className="text-xs text-[#6B5E54]">
            {order.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}
          </p>
        </div>
        <div className="text-right tabular-nums">
          <div className="text-sm font-extrabold text-[#1F1916]">₹{order.total}</div>
          {canAdvance && (
            <div className="text-[11px] font-semibold text-emerald-700">~{order.remaining_eta_minutes} min left</div>
          )}
        </div>
      </div>

      {/* Stepper */}
      {isCancelled ? (
        <div className="mt-3 flex items-center gap-2 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700">
          <XCircle className="h-4 w-4 shrink-0" />
          <span>{order.cancel_reason || 'Order cancelled.'}</span>
        </div>
      ) : (
        <div className="mt-4">
          <div className="flex items-center justify-between">
            {STEPS.map((step, idx) => {
              const Icon = step.icon;
              const done = idx <= currentIdx;
              const active = idx === currentIdx;
              return (
                <div key={step.key} className="relative flex flex-1 flex-col items-center">
                  {idx > 0 && (
                    <div
                      className={`absolute right-1/2 top-3.5 -z-0 h-0.5 w-full ${
                        idx <= currentIdx ? 'bg-[#FF5A1F]' : 'bg-[#EAE4DC]'
                      }`}
                    />
                  )}
                  <div
                    className={`relative z-10 flex h-7 w-7 items-center justify-center rounded-full border-2 transition ${
                      done
                        ? active
                          ? 'border-[#FF5A1F] bg-[#FF5A1F] text-white shadow-sm ring-4 ring-[#FF5A1F]/15'
                          : 'border-[#FF5A1F] bg-[#FFF0EA] text-[#FF5A1F]'
                        : 'border-[#EAE4DC] bg-white text-[#B7AAA0]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </div>
                  <span
                    className={`mt-1 text-[10px] font-semibold ${
                      done ? 'text-[#1F1916]' : 'text-[#A09488]'
                    } ${compact ? 'hidden sm:block' : ''}`}
                  >
                    {step.label}
                  </span>
                </div>
              );
            })}
          </div>
          {order.timeline.length > 0 && (
            <p className="mt-3 rounded-lg bg-[#FAF8F5] px-2.5 py-1.5 text-[11px] text-[#6B5E54]">
              <span className="font-semibold text-[#1F1916]">Latest:</span>{' '}
              {order.timeline[order.timeline.length - 1].message}
            </p>
          )}
        </div>
      )}

      {/* Actions */}
      {(canCancel || canAdvance) && (onCancel || onAdvance) && (
        <div className="mt-3 flex items-center justify-end gap-2">
          {canAdvance && onAdvance && (
            <button
              onClick={() => onAdvance(order.id)}
              className="flex items-center gap-1 rounded-lg border border-[#EAE4DC] bg-[#FAF8F5] px-2.5 py-1 text-[11px] font-semibold text-[#1F1916] transition hover:bg-white"
            >
              <FastForward className="h-3 w-3 text-[#FF5A1F]" />
              Next Stage
            </button>
          )}
          {canCancel && onCancel && (
            <button
              onClick={() => onCancel(order.id)}
              className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-700 transition hover:bg-rose-100"
            >
              Cancel Order
            </button>
          )}
        </div>
      )}
    </div>
  );
}
