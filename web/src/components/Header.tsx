import { MapPin, ShieldCheck, Plug, LogOut, User, Radio, Sparkles } from 'lucide-react';
import type { Order, UserProfile } from '../types';

interface HeaderProps {
  user: UserProfile | null;
  activeOrder: Order | null;
  llmLabel: string;
  onOpenProfile: () => void;
  onOpenMcp: () => void;
  onOpenOrders: () => void;
  onLogout: () => void;
}

const DIET_LABELS: Record<string, { text: string; cls: string }> = {
  veg: { text: 'Veg', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  jain: { text: 'Jain', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  eggetarian: { text: 'Eggetarian', cls: 'bg-yellow-50 text-yellow-800 border-yellow-200' },
  nonveg: { text: 'Non-Veg', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
};

export function Header({
  user,
  activeOrder,
  llmLabel,
  onOpenProfile,
  onOpenMcp,
  onOpenOrders,
  onLogout,
}: HeaderProps) {
  const diet = user ? DIET_LABELS[user.diet] || DIET_LABELS.veg : null;

  return (
    <header className="sticky top-0 z-30 border-b border-[#EAE4DC] bg-white/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
        {/* Brand */}
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#FF5A1F] to-[#FF8A00] text-white shadow-sm">
            <Sparkles className="h-5 w-5" />
          </div>
          <div className="leading-tight">
            <div className="flex items-center gap-2">
              <span className="text-[17px] font-extrabold tracking-tight text-[#1F1916]">twiggy</span>
              <span className="rounded-full bg-[#FFF0EA] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#FF5A1F]">
                Genie MCP
              </span>
            </div>
            <p className="hidden text-[11px] text-[#6B5E54] sm:block">
              Engine: <span className="font-medium text-[#1F1916]">{llmLabel}</span>
            </p>
          </div>
        </div>

        {/* Center Context Pills */}
        {user && (
          <div className="hidden items-center gap-2 lg:flex">
            <button
              onClick={onOpenProfile}
              className="flex items-center gap-1.5 rounded-full border border-[#EAE4DC] bg-[#FAF8F5] px-3 py-1.5 text-xs font-medium text-[#1F1916] transition hover:border-[#FF5A1F]/40 hover:bg-white"
              title={user.address}
            >
              <MapPin className="h-3.5 w-3.5 text-[#FF5A1F]" />
              <span>{user.city}</span>
              <span className="max-w-[180px] truncate text-[#6B5E54]">· {user.address.split(',')[0]}</span>
            </button>

            <button
              onClick={onOpenProfile}
              className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-xs font-semibold transition hover:opacity-90 ${diet?.cls}`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>{diet?.text}</span>
              {user.allergens.length > 0 && (
                <span className="border-l border-current/20 pl-1.5 font-normal">
                  No {user.allergens.join(', ')}
                </span>
              )}
              <span className="border-l border-current/20 pl-1.5 tabular-nums font-normal">
                ₹{user.budget}
              </span>
            </button>
          </div>
        )}

        {/* Right Actions */}
        <div className="flex items-center gap-2">
          {activeOrder && activeOrder.status !== 'DELIVERED' && activeOrder.status !== 'CANCELLED' && (
            <button
              onClick={onOpenOrders}
              className="flex items-center gap-1.5 rounded-full bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700"
            >
              <Radio className="h-3.5 w-3.5 animate-pulse" />
              <span className="hidden sm:inline">{activeOrder.status.replace(/_/g, ' ')}</span>
              <span className="tabular-nums">~{activeOrder.remaining_eta_minutes}m</span>
            </button>
          )}

          <button
            onClick={onOpenMcp}
            className="flex items-center gap-1.5 rounded-xl border border-[#EAE4DC] bg-white px-3 py-1.5 text-xs font-semibold text-[#1F1916] transition hover:border-[#FF5A1F]/40 hover:bg-[#FFF9F6]"
          >
            <Plug className="h-3.5 w-3.5 text-[#FF5A1F]" />
            <span className="hidden sm:inline">MCP & API</span>
          </button>

          {user && (
            <div className="flex items-center gap-1">
              <button
                onClick={onOpenProfile}
                className="flex items-center gap-1.5 rounded-xl border border-[#EAE4DC] bg-[#FAF8F5] px-2.5 py-1.5 text-xs font-semibold text-[#1F1916] transition hover:bg-white"
              >
                <User className="h-3.5 w-3.5 text-[#6B5E54]" />
                <span className="hidden max-w-[90px] truncate md:inline">{user.name.split(' ')[0]}</span>
              </button>
              <button
                onClick={onLogout}
                title="Sign out"
                className="rounded-xl p-1.5 text-[#6B5E54] transition hover:bg-rose-50 hover:text-rose-600"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
