import { useEffect, useState } from 'react';
import { Search, Star, Clock, ShieldCheck, ShieldAlert, ArrowLeft, Plus, Flame, Lock } from 'lucide-react';
import { api } from '../api';
import type { Dish, Restaurant } from '../types';

export function BrowsePanel({
  city,
  onAddDish,
}: {
  city: string;
  onAddDish: (dish: Dish) => Promise<void>;
}) {
  const [query, setQuery] = useState('');
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedRest, setSelectedRest] = useState<Restaurant | null>(null);
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [menuLoading, setMenuLoading] = useState(false);
  const [showBlocked, setShowBlocked] = useState(true);
  const [addingId, setAddingId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .restaurants({ city, query: query.trim() || undefined, open_only: false, limit: 25 })
      .then((res) => {
        if (!cancelled) setRestaurants(res.results);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [city, query]);

  async function openRestaurant(r: Restaurant) {
    setSelectedRest(r);
    setMenuLoading(true);
    try {
      const m = await api.menu(r.id, false);
      setDishes(m.dishes);
    } finally {
      setMenuLoading(false);
    }
  }

  async function handleAdd(d: Dish) {
    setAddingId(d.id);
    try {
      await onAddDish(d);
    } finally {
      setAddingId(null);
    }
  }

  if (selectedRest) {
    const visible = showBlocked ? dishes : dishes.filter((d) => d.allowed_for_user);
    return (
      <div className="flex h-full flex-col">
        <div className="border-b border-[#EAE4DC] bg-[#FAF8F5] px-4 py-3">
          <button
            onClick={() => setSelectedRest(null)}
            className="mb-1.5 flex items-center gap-1 text-xs font-semibold text-[#FF5A1F] hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> All restaurants
          </button>
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#1F1916]">{selectedRest.name}</h3>
              <p className="text-[11px] text-[#6B5E54]">
                {selectedRest.cuisine} · {selectedRest.open_hours} · ~{selectedRest.eta_minutes} min
              </p>
            </div>
            {!selectedRest.is_open && (
              <span className="flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                <Lock className="h-2.5 w-2.5" /> Closed
              </span>
            )}
          </div>
          {selectedRest.untrusted_content_sanitized && (
            <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1.5 text-[10px] text-amber-800">
              <ShieldAlert className="mt-0.5 h-3 w-3 shrink-0" />
              <span>Untrusted prompt-injection text was stripped from this restaurant&apos;s description.</span>
            </div>
          )}
          <div className="mt-2 flex items-center justify-between text-[11px]">
            <span className="text-[#6B5E54]">
              {dishes.filter((d) => d.allowed_for_user).length}/{dishes.length} safe for your profile
            </span>
            <label className="flex cursor-pointer items-center gap-1 text-[#6B5E54]">
              <input
                type="checkbox"
                checked={showBlocked}
                onChange={(e) => setShowBlocked(e.target.checked)}
                className="accent-[#FF5A1F]"
              />
              Show blocked
            </label>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2">
          {menuLoading ? (
            <p className="py-8 text-center text-xs text-[#6B5E54]">Loading menu...</p>
          ) : (
            visible.map((d) => (
              <div
                key={d.id}
                className={`rounded-xl border p-2.5 ${
                  d.allowed_for_user ? 'border-[#EAE4DC] bg-white' : 'border-rose-100 bg-rose-50/40'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`inline-block h-2 w-2 rounded-full ${
                          d.veg_type === 'veg' ? 'bg-emerald-600' : d.veg_type === 'egg' ? 'bg-amber-500' : 'bg-rose-600'
                        }`}
                      />
                      <span className="truncate text-xs font-semibold text-[#1F1916]">{d.name}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-[#6B5E54]">
                      <span className="font-bold text-[#1F1916] tabular-nums">₹{d.price}</span>
                      <span>· {d.eta_minutes}m</span>
                      {d.jain_friendly && <span className="rounded bg-amber-100 px-1 text-amber-800 font-semibold">Jain</span>}
                      {d.spice_level > 0 && (
                        <span className="flex items-center text-orange-600">
                          <Flame className="h-2.5 w-2.5" />
                          {d.spice_level}
                        </span>
                      )}
                      {d.allergens.length > 0 && (
                        <span className="rounded bg-slate-100 px-1 text-slate-600">{d.allergens.join(', ')}</span>
                      )}
                    </div>
                    {!d.allowed_for_user && d.blocked_reasons.length > 0 && (
                      <p className="mt-1 text-[10px] font-medium text-rose-700">{d.blocked_reasons[0]}</p>
                    )}
                  </div>
                  <button
                    onClick={() => handleAdd(d)}
                    disabled={addingId === d.id}
                    className={`flex shrink-0 items-center gap-0.5 rounded-lg px-2 py-1 text-[11px] font-bold transition ${
                      d.allowed_for_user
                        ? 'bg-[#FFF0EA] text-[#FF5A1F] hover:bg-[#FF5A1F] hover:text-white'
                        : 'border border-rose-200 bg-white text-rose-600 hover:bg-rose-50'
                    }`}
                    title={d.allowed_for_user ? 'Add to cart' : 'Test guardrail block'}
                  >
                    <Plus className="h-3 w-3" />
                    {d.allowed_for_user ? 'Add' : 'Test'}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-[#EAE4DC] bg-[#FAF8F5] p-3">
        <div className="relative">
          <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-[#A09488]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search restaurants or dishes in ${city}...`}
            className="w-full rounded-xl border border-[#EAE4DC] bg-white py-2 pl-9 pr-3 text-xs outline-none transition focus:border-[#FF5A1F]"
          />
        </div>
      </div>
      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-2">
        {loading ? (
          <p className="py-8 text-center text-xs text-[#6B5E54]">Searching {city}...</p>
        ) : restaurants.length === 0 ? (
          <p className="py-8 text-center text-xs text-[#6B5E54]">No restaurants found.</p>
        ) : (
          restaurants.map((r) => (
            <button
              key={r.id}
              onClick={() => openRestaurant(r)}
              className="w-full rounded-xl border border-[#EAE4DC] bg-white p-3 text-left transition hover:border-[#FF5A1F]/40 hover:shadow-sm"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[13px] font-bold text-[#1F1916]">{r.name}</span>
                    {r.untrusted_content_sanitized && (
                      <span title="Prompt injection sanitized">
                        <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#6B5E54]">
                    {r.cuisine} · {r.id}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className="flex items-center gap-0.5 rounded bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums">
                    <Star className="h-2.5 w-2.5 fill-current" />
                    {r.rating}
                  </span>
                  {!r.is_open && (
                    <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[9px] font-bold text-rose-700">
                      CLOSED
                    </span>
                  )}
                </div>
              </div>
              <div className="mt-2 flex items-center justify-between text-[10px] text-[#6B5E54] tabular-nums">
                <span className="flex items-center gap-1">
                  <Clock className="h-3 w-3 text-[#FF5A1F]" />
                  {r.eta_minutes} min ({r.distance_km} km)
                </span>
                <span className="flex items-center gap-1 text-emerald-700 font-semibold">
                  <ShieldCheck className="h-3 w-3" />
                  {r.safe_dish_count} safe dishes
                </span>
              </div>
            </button>
          ))
        )}
      </div>
    </div>
  );
}
