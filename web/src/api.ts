import type {
  Cart,
  Dish,
  LlmOverride,
  Order,
  OrderPreview,
  Restaurant,
  SuggestionsData,
  ToolTrace,
  RichCard,
  UserProfile,
} from './types';

const TOKEN_KEY = 'twiggy_token';
const LLM_KEY = 'twiggy_llm_override';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export function getStoredLlmOverride(): LlmOverride | null {
  try {
    const raw = localStorage.getItem(LLM_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function setStoredLlmOverride(override: LlmOverride | null): void {
  if (override && override.apiKey.trim()) {
    localStorage.setItem(LLM_KEY, JSON.stringify(override));
  } else {
    localStorage.removeItem(LLM_KEY);
  }
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string>) || {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(path, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (data as { message?: string }).message || `Request failed (${res.status})`;
    const err = new Error(msg) as Error & { code?: string; status?: number; payload?: unknown };
    err.code = (data as { error?: string }).error;
    err.status = res.status;
    err.payload = data;
    throw err;
  }
  return data as T;
}

export const api = {
  health: () =>
    apiFetch<{
      status: string;
      restaurants: number;
      dishes: number;
      sanitized_injections: number;
      llm_provider: string;
      llm_model: string;
      mcp_endpoint: string;
    }>('/api/health'),

  login: (email: string, password: string) =>
    apiFetch<{ user: UserProfile; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  signup: (payload: {
    email: string;
    name: string;
    password: string;
    city: string;
    address: string;
    diet: string;
    allergens: string[];
    budget: number;
  }) =>
    apiFetch<{ user: UserProfile; token: string }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  me: () => apiFetch<{ user: UserProfile }>('/api/auth/me'),

  sseTicket: () =>
    apiFetch<{ ticket: string; expiresInSeconds: number }>('/api/auth/sse-ticket', {
      method: 'POST',
    }),

  updateProfile: (payload: Partial<Pick<UserProfile, 'name' | 'city' | 'address' | 'diet' | 'allergens' | 'budget'>>) =>
    apiFetch<{ user: UserProfile }>('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  suggestions: () => apiFetch<SuggestionsData>('/api/suggestions'),

  restaurants: (params: Record<string, string | number | boolean | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    }
    return apiFetch<{
      city: string;
      total_matches: number;
      closed_matches_excluded: number;
      results: Restaurant[];
    }>(`/api/restaurants?${qs.toString()}`);
  },

  menu: (restaurantId: string, safeOnly = false) =>
    apiFetch<{ restaurant: Restaurant; total_dishes: number; safe_dishes: number; dishes: Dish[] }>(
      `/api/restaurants/${encodeURIComponent(restaurantId)}/menu?safe_only=${safeOnly}`,
    ),

  getCart: () => apiFetch<Cart>('/api/cart'),

  addToCart: (dish_id: string, quantity = 1, replace_cart = false) =>
    apiFetch<Cart>('/api/cart/items', {
      method: 'POST',
      body: JSON.stringify({ dish_id, quantity, replace_cart }),
    }),

  updateCartItem: (dish_id: string, quantity: number) =>
    apiFetch<Cart>(`/api/cart/items/${encodeURIComponent(dish_id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ quantity }),
    }),

  clearCart: () => apiFetch<Cart>('/api/cart', { method: 'DELETE' }),

  previewOrder: (payload: { coupon_code?: string; tip?: number } = {}) =>
    apiFetch<OrderPreview>('/api/cart/preview', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  placeOrder: (confirmation_id: string, confirm_high_value = false) =>
    apiFetch<Order>('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ confirmation_id, confirm_high_value }),
    }),

  orders: () => apiFetch<{ orders: Order[] }>('/api/orders'),

  cancelOrder: (orderId: string, reason = 'Cancelled by user') =>
    apiFetch<Order>(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  advanceOrder: (orderId: string) =>
    apiFetch<Order>(`/api/orders/${encodeURIComponent(orderId)}/advance`, {
      method: 'POST',
    }),

  genieConfig: () => apiFetch<{ provider: string; model: string; hasEnvKey: boolean }>('/api/genie/config'),
};

export interface StreamHandlers {
  onMeta?: (data: { sessionId: string; provider: string; model: string }) => void;
  onToolCall?: (data: { tool: string; args: Record<string, unknown> }) => void;
  onToolResult?: (trace: ToolTrace) => void;
  onCard?: (card: RichCard) => void;
  onToken?: (text: string) => void;
  onCartUpdate?: (cart: Cart) => void;
  onDone?: (data: {
    sessionId: string;
    reply: string;
    traces: ToolTrace[];
    richCards: RichCard[];
    cart: Cart;
    provider: string;
    model: string;
    latencyMs: number;
  }) => void;
  onError?: (message: string) => void;
}

export async function streamGenieChat(
  message: string,
  sessionId: string | undefined,
  handlers: StreamHandlers,
): Promise<void> {
  const token = getStoredToken();
  const llmOverride = getStoredLlmOverride();
  const res = await fetch('/api/genie/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      message,
      sessionId,
      ...(llmOverride?.apiKey ? { llmOverride } : {}),
    }),
  });

  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => '');
    throw new Error(errText || `Chat stream failed (${res.status})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const chunks = buffer.split('\n\n');
    buffer = chunks.pop() || '';

    for (const chunk of chunks) {
      const lines = chunk.split('\n');
      let event = 'message';
      let dataStr = '';
      for (const line of lines) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
      }
      if (!dataStr) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(dataStr);
      } catch {
        continue;
      }

      if (event === 'meta') handlers.onMeta?.(parsed as { sessionId: string; provider: string; model: string });
      else if (event === 'tool_call') handlers.onToolCall?.(parsed as { tool: string; args: Record<string, unknown> });
      else if (event === 'tool_result') handlers.onToolResult?.(parsed as ToolTrace);
      else if (event === 'card') handlers.onCard?.(parsed as RichCard);
      else if (event === 'token') handlers.onToken?.((parsed as { text: string }).text);
      else if (event === 'cart_update') handlers.onCartUpdate?.(parsed as Cart);
      else if (event === 'done') handlers.onDone?.(parsed as Parameters<NonNullable<StreamHandlers['onDone']>>[0]);
      else if (event === 'error') handlers.onError?.((parsed as { message: string }).message);
    }
  }
}
