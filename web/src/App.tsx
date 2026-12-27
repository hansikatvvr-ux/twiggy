import { useCallback, useEffect, useState } from 'react';
import { ShoppingBag, Store, Package, MessageSquare } from 'lucide-react';
import { api, getStoredLlmOverride, getStoredToken, setStoredToken, streamGenieChat } from './api';
import type { Cart, ChatMessage, Dish, Order, RichCard, SuggestionsData, ToolTrace, UserProfile } from './types';
import { Header } from './components/Header';
import { ChatPanel } from './components/ChatPanel';
import { CartPanel } from './components/CartPanel';
import { BrowsePanel } from './components/BrowsePanel';
import { OrderTracker } from './components/OrderTracker';
import { AuthModal, McpModal, ProfileModal } from './components/Modals';

type RightTab = 'cart' | 'orders' | 'browse';

export function App() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [cart, setCart] = useState<Cart | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [liveOrders, setLiveOrders] = useState<Record<string, Order>>({});
  const [suggestions, setSuggestions] = useState<SuggestionsData | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const [sending, setSending] = useState(false);
  const [rightTab, setRightTab] = useState<RightTab>('cart');
  const [mobileView, setMobileView] = useState<'chat' | 'panel'>('chat');
  const [showProfile, setShowProfile] = useState(false);
  const [showMcp, setShowMcp] = useState(false);
  const [llmLabel, setLlmLabel] = useState('Local MCP Engine');
  const [toast, setToast] = useState<{ type: 'ok' | 'error'; msg: string } | null>(null);

  const showToast = useCallback((type: 'ok' | 'error', msg: string) => {
    setToast({ type, msg });
    setTimeout(() => setToast(null), 3500);
  }, []);

  const refreshLlmLabel = useCallback(() => {
    const ov = getStoredLlmOverride();
    if (ov?.apiKey) {
      setLlmLabel(`${ov.provider} · ${ov.model}`);
      return;
    }
    api
      .genieConfig()
      .then((c) => {
        setLlmLabel(c.provider === 'fallback' ? 'Local Rule Engine (MCP)' : `${c.provider} · ${c.model}`);
      })
      .catch(() => {});
  }, []);

  const refreshWorkspace = useCallback(async () => {
    const [c, o, s] = await Promise.all([api.getCart(), api.orders(), api.suggestions()]);
    setCart(c);
    setOrders(o.orders);
    const map: Record<string, Order> = {};
    for (const ord of o.orders) map[ord.id] = ord;
    setLiveOrders(map);
    setSuggestions(s);
    refreshLlmLabel();
  }, [refreshLlmLabel]);

  // Restore existing session on mount
  useEffect(() => {
    const tok = getStoredToken();
    if (!tok) {
      setAuthChecked(true);
      return;
    }
    api
      .me()
      .then(async (res) => {
        setUser(res.user);
        await refreshWorkspace();
      })
      .catch(() => {
        setStoredToken(null);
      })
      .finally(() => setAuthChecked(true));
  }, [refreshWorkspace]);

  // Subscribe to live order tracking SSE stream using a short-lived single-use ticket
  // so the long-lived JWT never appears in URL query parameters.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    let es: EventSource | null = null;

    api
      .sseTicket()
      .then(({ ticket }) => {
        if (cancelled) return;
        es = new EventSource(`/api/orders/stream?ticket=${encodeURIComponent(ticket)}`);
        es.addEventListener('order_update', (e) => {
          try {
            const updated = JSON.parse((e as MessageEvent).data) as Order;
            setLiveOrders((prev) => ({ ...prev, [updated.id]: updated }));
            setOrders((prev) => {
              const exists = prev.some((o) => o.id === updated.id);
              return exists ? prev.map((o) => (o.id === updated.id ? updated : o)) : [updated, ...prev];
            });
          } catch {
            // Ignore malformed SSE event
          }
        });
      })
      .catch(() => {
        // SSE stream is best-effort; orders remain readable via REST
      });

    return () => {
      cancelled = true;
      es?.close();
    };
  }, [user]);

  async function handleAuth(newUser: UserProfile, token: string) {
    setStoredToken(token);
    setUser(newUser);
    setMessages([]);
    setSessionId(undefined);
    await refreshWorkspace();
  }

  function handleLogout() {
    setStoredToken(null);
    setUser(null);
    setCart(null);
    setOrders([]);
    setMessages([]);
    setSessionId(undefined);
  }

  async function handleSend(text: string) {
    if (sending) return;
    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: text,
      timestamp: new Date().toISOString(),
    };
    const botId = `a_${Date.now()}`;
    const botMsg: ChatMessage = {
      id: botId,
      role: 'assistant',
      content: '',
      traces: [],
      cards: [],
      timestamp: new Date().toISOString(),
      streaming: true,
    };

    setMessages((prev) => [...prev, userMsg, botMsg]);
    setSending(true);
    setMobileView('chat');

    const tracesAcc: ToolTrace[] = [];
    const cardsAcc: RichCard[] = [];

    try {
      await streamGenieChat(text, sessionId, {
        onMeta: (m) => {
          setSessionId(m.sessionId);
          setMessages((prev) =>
            prev.map((msg) => (msg.id === botId ? { ...msg, provider: m.provider, model: m.model } : msg)),
          );
        },
        onToolResult: (trace) => {
          tracesAcc.push(trace);
          setMessages((prev) =>
            prev.map((msg) => (msg.id === botId ? { ...msg, traces: [...tracesAcc] } : msg)),
          );
        },
        onCard: (card) => {
          cardsAcc.push(card);
          setMessages((prev) =>
            prev.map((msg) => (msg.id === botId ? { ...msg, cards: [...cardsAcc] } : msg)),
          );
        },
        onToken: (chunk) => {
          setMessages((prev) =>
            prev.map((msg) => (msg.id === botId ? { ...msg, content: msg.content + chunk } : msg)),
          );
        },
        onCartUpdate: (c) => setCart(c),
        onDone: (d) => {
          setSessionId(d.sessionId);
          setCart(d.cart);
          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === botId
                ? {
                    ...msg,
                    content: d.reply,
                    traces: d.traces,
                    cards: d.richCards,
                    provider: d.provider,
                    model: d.model,
                    latencyMs: d.latencyMs,
                    streaming: false,
                  }
                : msg,
            ),
          );
          api.orders().then((res) => setOrders(res.orders)).catch(() => {});
          api.suggestions().then((res) => setSuggestions(res)).catch(() => {});
        },
        onError: (msg) => showToast('error', msg),
      });
    } catch (err) {
      const m = err instanceof Error ? err.message : 'Something went wrong';
      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === botId ? { ...msg, content: `Error: ${m}`, streaming: false } : msg,
        ),
      );
    } finally {
      setSending(false);
    }
  }

  async function handleUpdateQty(dishId: string, qty: number) {
    try {
      const updated = await api.updateCartItem(dishId, qty);
      setCart(updated);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to update cart');
    }
  }

  async function handleClearCart() {
    const updated = await api.clearCart();
    setCart(updated);
    showToast('ok', 'Cart cleared');
  }

  async function handleAddDish(dish: Dish) {
    try {
      const updated = await api.addToCart(dish.id, 1, false);
      setCart(updated);
      setRightTab('cart');
      showToast('ok', `Added ${dish.name}`);
    } catch (err) {
      const e = err as Error & { code?: string };
      if (e.code === 'RESTAURANT_MISMATCH') {
        const ok = window.confirm(`${e.message}\n\nReplace cart with ${dish.restaurant_name || 'this restaurant'}?`);
        if (ok) {
          const updated = await api.addToCart(dish.id, 1, true);
          setCart(updated);
          setRightTab('cart');
          showToast('ok', `Replaced cart with ${dish.name}`);
        }
        return;
      }
      showToast('error', `🛡️ Blocked: ${e.message}`);
    }
  }

  async function handleCancelOrder(orderId: string) {
    try {
      const updated = await api.cancelOrder(orderId, 'Cancelled by user');
      setLiveOrders((prev) => ({ ...prev, [updated.id]: updated }));
      showToast('ok', `Order ${orderId} cancelled`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Could not cancel order');
    }
  }

  async function handleAdvanceOrder(orderId: string) {
    try {
      const updated = await api.advanceOrder(orderId);
      setLiveOrders((prev) => ({ ...prev, [updated.id]: updated }));
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Could not advance order');
    }
  }

  const activeOrder = orders.find((o) => o.status !== 'DELIVERED' && o.status !== 'CANCELLED') || null;

  if (!authChecked) {
    return (
      <div className="flex h-full items-center justify-center bg-[#FAF8F5] text-sm font-semibold text-[#6B5E54]">
        Loading Twiggy Genie...
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#FAF8F5]">
      <Header
        user={user}
        activeOrder={activeOrder}
        llmLabel={llmLabel}
        onOpenProfile={() => setShowProfile(true)}
        onOpenMcp={() => setShowMcp(true)}
        onOpenOrders={() => {
          setRightTab('orders');
          setMobileView('panel');
        }}
        onLogout={handleLogout}
      />

      {/* Toast notification */}
      {toast && (
        <div
          className={`fixed bottom-20 left-1/2 z-50 -translate-x-1/2 rounded-full px-4 py-2 text-xs font-bold text-white shadow-lg animate-fade-up ${
            toast.type === 'error' ? 'bg-rose-600' : 'bg-[#1F1916]'
          }`}
        >
          {toast.msg}
        </div>
      )}

      {/* Mobile view switcher */}
      <div className="flex border-b border-[#EAE4DC] bg-white lg:hidden">
        <button
          onClick={() => setMobileView('chat')}
          className={`flex flex-1 items-center justify-center gap-1.5 py-2 text-xs font-bold ${
            mobileView === 'chat' ? 'border-b-2 border-[#FF5A1F] text-[#FF5A1F]' : 'text-[#6B5E54]'
          }`}
        >
          <MessageSquare className="h-3.5 w-3.5" /> Genie Chat
        </button>
        <button
          onClick={() => setMobileView('panel')}
          className={`flex flex-1 items-center justify-center gap-1.5 py-2 text-xs font-bold ${
            mobileView === 'panel' ? 'border-b-2 border-[#FF5A1F] text-[#FF5A1F]' : 'text-[#6B5E54]'
          }`}
        >
          <ShoppingBag className="h-3.5 w-3.5" /> Cart ({cart?.item_count || 0}) & Menu
        </button>
      </div>

      {/* Main split workspace */}
      <main className="mx-auto flex w-full max-w-[1440px] flex-1 overflow-hidden">
        {/* Chat Column (~65%) */}
        <section
          className={`h-full flex-1 border-r border-[#EAE4DC] lg:block ${
            mobileView === 'chat' ? 'block' : 'hidden'
          }`}
        >
          <ChatPanel
            user={user}
            messages={messages}
            sending={sending}
            suggestions={suggestions}
            liveOrders={liveOrders}
            onSend={handleSend}
            onCancelOrder={handleCancelOrder}
            onAdvanceOrder={handleAdvanceOrder}
          />
        </section>

        {/* Right Side Panel (~35%) */}
        <aside
          className={`flex h-full w-full flex-col bg-white lg:w-[390px] xl:w-[420px] ${
            mobileView === 'panel' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {/* Tabs */}
          <div className="flex border-b border-[#EAE4DC] bg-white px-2 pt-2">
            {[
              { id: 'cart' as const, label: `Cart`, badge: cart?.item_count || 0, icon: ShoppingBag },
              { id: 'orders' as const, label: 'Orders', badge: orders.length, icon: Package },
              { id: 'browse' as const, label: 'Browse', badge: 0, icon: Store },
            ].map((t) => {
              const Icon = t.icon;
              const active = rightTab === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => setRightTab(t.id)}
                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-t-xl border-b-2 px-3 py-2 text-xs font-bold transition ${
                    active
                      ? 'border-[#FF5A1F] bg-[#FFF8F5] text-[#FF5A1F]'
                      : 'border-transparent text-[#6B5E54] hover:text-[#1F1916]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{t.label}</span>
                  {t.badge > 0 && (
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] leading-none tabular-nums ${
                        active ? 'bg-[#FF5A1F] text-white' : 'bg-[#EFEAE2] text-[#1F1916]'
                      }`}
                    >
                      {t.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Tab content */}
          <div className="flex-1 overflow-hidden">
            {rightTab === 'cart' && (
              <CartPanel
                cart={cart}
                busy={sending}
                onUpdateQty={handleUpdateQty}
                onClear={handleClearCart}
                onPreviewOrder={() => handleSend('preview order')}
              />
            )}
            {rightTab === 'orders' && (
              <div className="h-full overflow-y-auto px-4 py-3 space-y-3 bg-[#FAF8F5]">
                {orders.length === 0 ? (
                  <p className="py-12 text-center text-xs text-[#6B5E54]">
                    No orders yet. Place one through Genie to watch live SSE status tracking!
                  </p>
                ) : (
                  orders.map((ord) => (
                    <OrderTracker
                      key={ord.id}
                      order={liveOrders[ord.id] || ord}
                      compact
                      onCancel={handleCancelOrder}
                      onAdvance={handleAdvanceOrder}
                    />
                  ))
                )}
              </div>
            )}
            {rightTab === 'browse' && user && (
              <BrowsePanel city={user.city} onAddDish={handleAddDish} />
            )}
          </div>
        </aside>
      </main>

      {/* Modals */}
      {!user && <AuthModal onAuth={handleAuth} />}
      {showProfile && user && (
        <ProfileModal
          user={user}
          onClose={() => setShowProfile(false)}
          onSaved={async (updated) => {
            setUser(updated);
            await refreshWorkspace();
            showToast('ok', 'Guardrails & profile updated');
          }}
        />
      )}
      {showMcp && <McpModal onClose={() => setShowMcp(false)} onLlmUpdated={refreshLlmLabel} />}
    </div>
  );
}
export default App;
