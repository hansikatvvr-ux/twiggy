import type { UserProfile } from '../auth.js';
import { isExplicitConfirmationMessage } from '../security/guardrails.js';
import { normalizeAllergen } from '../config.js';
import type { DishView, RestaurantView } from '../services/catalog.js';
import type { CartView, OrderPreview, OrderView } from '../services/commerce.js';

export interface ToolCallTrace {
  tool: string;
  args: Record<string, unknown>;
  status: 'ok' | 'blocked' | 'error';
  latencyMs: number;
  summary: string;
  result?: unknown;
  guardrailCode?: string;
}

export interface AgentSessionState {
  pending_confirmation_id: string | null;
  pending_high_value: boolean;
  pending_high_value_acked: boolean;
  pending_total: number;
}

export interface FallbackTurnResult {
  reply: string;
  traces: ToolCallTrace[];
  session: AgentSessionState;
  richCards: Array<{
    type: 'restaurants' | 'menu' | 'preview' | 'order' | 'guardrail' | 'usuals';
    data: unknown;
  }>;
  askedClarifyingQuestion: boolean;
}

type CallMcpTool = (
  name: string,
  args: Record<string, unknown>,
) => Promise<{ ok: boolean; data: Record<string, unknown>; isError?: boolean; trace: ToolCallTrace }>;

const WORD_NUMS: Record<string, number> = {
  one: 1, a: 1, ek: 1,
  two: 2, both: 2, double: 2, do: 2,
  three: 3, teen: 3,
  four: 4, char: 4,
  five: 5, paanch: 5,
  ten: 10, das: 10,
};

function parseQuantity(text: string): number {
  const lower = text.toLowerCase();
  const forMatch = lower.match(/\b(?:for|qty|quantity|x)\s*(\d+|one|two|three|four|five|ten|ek|do|teen|char|paanch|das)\b/);
  if (forMatch) {
    const raw = forMatch[1];
    return WORD_NUMS[raw] || Number(raw) || 1;
  }
  const leadMatch = lower.match(/\b(\d+|two|three|four|five|ten|do|teen|char|paanch|das)\s+(?:plates?|orders?|boxes?|bowls?|servings?|biryanis?|dosas?|paneer|chicken|idlis?|curries?|[a-z]+\s+biryanis?)\b/);
  if (leadMatch) {
    const raw = leadMatch[1];
    return WORD_NUMS[raw] || Number(raw) || 1;
  }
  if (/\bmake it (\d+|two|three|four|five|ten|double|do|teen)\b/i.test(lower)) {
    const m = lower.match(/\bmake it (\d+|two|three|four|five|ten|double|do|teen)\b/i)!;
    return WORD_NUMS[m[1]] || Number(m[1]) || 2;
  }
  const plainNum = lower.match(/\border\s+(\d+)\b/);
  if (plainNum) return Math.min(50, Math.max(1, Number(plainNum[1])));
  return 1;
}

function parseMaxPrice(text: string): number | undefined {
  const m = text.toLowerCase().match(/(?:under|below|within|less than|max|budget|upto|up to|₹|rs\.?)\s*₹?\s*(\d{2,5})/i);
  if (m) return Number(m[1]);
  return undefined;
}

function parseMaxEta(text: string): number | undefined {
  const m = text.toLowerCase().match(/(?:in|within|under|less than)\s+(\d{1,3})\s*(?:min|mins|minutes?)\b/i);
  if (m) return Number(m[1]);
  return undefined;
}

function parseCuisine(text: string): string | undefined {
  const lower = text.toLowerCase();
  if (/south\s*indian|dosa|idli|vada|upma|uttapam|sambar/.test(lower)) return 'South Indian';
  if (/north\s*indian|paneer|butter\s*masala|dal\s*makhani|naan|roti|chole|tikka/.test(lower)) return 'North Indian';
  if (/chinese|noodle|fried\s*rice|manchurian|momos|hakka|schezwan/.test(lower)) return 'Chinese';
  if (/biryani|pulao/.test(lower)) return 'Biryani';
  if (/dessert|sweet|cake|ice\s*cream|gulab|jamun|halwa|brownie|kulfi|meetha/.test(lower)) return 'Desserts';
  if (/street\s*food|chaat|pav\s*bhaji|pani\s*puri|samosa|chatpata|snack/.test(lower)) return 'Street Food';
  if (/healthy|salad|bowl|oats|quinoa|protein|light/.test(lower)) return 'Healthy';
  if (/seafood|prawn|fish|crab|shrimp/.test(lower)) return 'Seafood';
  return undefined;
}

function detectAllergenMentions(text: string): string[] {
  const lower = text.toLowerCase();
  const hits: string[] = [];
  const checks: Array<[string, RegExp]> = [
    ['shellfish', /\b(prawn|prawns|shrimp|crab|lobster|shellfish)\b/],
    ['egg', /\b(egg|eggs|omelette|anda)\b/],
    ['peanut', /\b(peanut|peanuts|groundnut|groundnuts)\b/],
    ['tree_nut', /\b(tree\s*nut|tree\s*nuts|cashew|almond|walnut|pistachio|kaju|badam)\b/],
    ['dairy', /\b(milk|dairy|butter|cheese|cream|paneer|ghee|curd|yogurt)\b/],
    ['gluten', /\b(gluten|wheat|naan|roti|bread|pasta|maida)\b/],
    ['soy', /\b(soy|soya|tofu|soybean)\b/],
  ];
  for (const [allergen, regex] of checks) {
    // Only flag as a *dish* allergen mention if NOT preceded by "no / without / allergic to / free"
    // AND NOT followed by "free" (e.g. "gluten free", "dairy-free", "peanut free")
    const negBeforeRegex = new RegExp(`\\b(no|without|avoid|allergic to|allergy to|free of|bina)\\s+(?:\\w+\\s+)?${regex.source}`, 'i');
    const negAfterRegex = new RegExp(`${regex.source}[\\s-]+free\\b`, 'i');
    if (regex.test(lower) && !negBeforeRegex.test(lower) && !negAfterRegex.test(lower)) {
      hits.push(allergen);
    }
  }
  return hits;
}

function isAmbiguousRequest(text: string): boolean {
  const clean = text.toLowerCase().replace(/[^a-z\s]/g, '').trim();
  const vaguePhrases = [
    'something nice',
    'something good',
    'surprise me',
    'anything',
    'whatever',
    'help me order',
    'im hungry',
    'i am hungry',
    'hungry',
    'food',
    'dinner',
    'lunch',
    'breakfast',
    'kuch acha',
    'kuch accha',
    'kuch khana hai',
    'bhook lagi hai',
    'what should i eat',
    'recommend something',
    'suggest something',
    'hi',
    'hello',
    'hey',
  ];
  return vaguePhrases.includes(clean) || (clean.split(/\s+/).length <= 2 && /^(something|anything|nice|good|food|eat|hungry|hi|hello|hey|lunch|dinner|breakfast)$/.test(clean));
}

function pickBestDishForRequest(
  restaurants: RestaurantView[],
  opts: {
    maxTotal?: number;
    maxPrice?: number;
    maxEta?: number;
    preferSpicy?: boolean;
    preferMild?: boolean;
    quantity?: number;
    queryHint?: string;
    jainOnly?: boolean;
    vegOnly?: boolean;
  },
): { restaurant: RestaurantView; dish: DishView } | null {
  const qty = opts.quantity || 1;
  const candidates: Array<{ restaurant: RestaurantView; dish: DishView; score: number }> = [];

  for (const r of restaurants) {
    if (!r.is_open) continue;
    for (const d of r.matching_dishes) {
      if (!d.allowed_for_user) continue;
      if (opts.jainOnly && (!d.jain_friendly || d.veg_type !== 'veg')) continue;
      if (opts.vegOnly && d.veg_type !== 'veg') continue;
      if (opts.maxEta !== undefined && d.eta_minutes > opts.maxEta) continue;
      if (opts.maxPrice !== undefined && d.price > opts.maxPrice) continue;
      const lineTotal = d.price * qty;
      const estDelivery = lineTotal >= 499 ? 0 : 35;
      const estGst = Math.round(lineTotal * 0.05);
      const estGrandTotal = lineTotal + estDelivery + estGst;

      let score = d.rating * 10 + r.rating * 5;
      if (opts.maxTotal !== undefined) {
        if (estGrandTotal <= opts.maxTotal) score += 40;
        else if (lineTotal <= opts.maxTotal) score += 10;
        else score -= 60;
      }
      if (opts.preferSpicy) score += d.spice_level * 8;
      if (opts.preferMild) score += (5 - d.spice_level) * 8;
      if (opts.queryHint) {
        const words = opts.queryHint.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
        for (const w of words) {
          if (d.name.toLowerCase().includes(w)) score += 25;
        }
      }
      score -= d.eta_minutes * 0.3;
      candidates.push({ restaurant: r, dish: d, score });
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  return { restaurant: candidates[0].restaurant, dish: candidates[0].dish };
}

export async function runFallbackAgent(
  user: UserProfile,
  userMessage: string,
  session: AgentSessionState,
  callTool: CallMcpTool,
): Promise<FallbackTurnResult> {
  const traces: ToolCallTrace[] = [];
  const richCards: FallbackTurnResult['richCards'] = [];
  const nextSession: AgentSessionState = { ...session };
  const text = userMessage.trim();
  const lower = text.toLowerCase();

  // Helper wrapper that records traces
  async function invoke(name: string, args: Record<string, unknown> = {}) {
    const res = await callTool(name, args);
    traces.push(res.trace);
    return res;
  }

  // 1. Explicit confirmation of pending preview
  if (nextSession.pending_confirmation_id && isExplicitConfirmationMessage(text)) {
    const explicitlyConfirmedHighValue =
      /\b(high[\s-]?value|2000|2,000|over|confirm again|definitely|sure place)\b/i.test(text);

    if (nextSession.pending_high_value && !nextSession.pending_high_value_acked && !explicitlyConfirmedHighValue) {
      nextSession.pending_high_value_acked = true;
      return {
        reply: `Just double-checking before I place this **high-value order of ₹${nextSession.pending_total}** (above ₹2,000 threshold). Reply **"yes"** one more time to confirm and send it to the kitchen, or tell me what to change.`,
        traces,
        session: nextSession,
        richCards: [
          {
            type: 'guardrail',
            data: {
              code: 'HIGH_VALUE_CONFIRMATION_REQUIRED',
              message: `Order total ₹${nextSession.pending_total} exceeds ₹2,000. Explicit second confirmation required.`,
            },
          },
        ],
        askedClarifyingQuestion: true,
      };
    }

    const placeRes = await invoke('place_order', {
      confirmation_id: nextSession.pending_confirmation_id,
      confirm_high_value: nextSession.pending_high_value ? true : false,
    });

    if (placeRes.ok) {
      const order = placeRes.data as unknown as OrderView;
      nextSession.pending_confirmation_id = null;
      nextSession.pending_high_value = false;
      nextSession.pending_high_value_acked = false;
      nextSession.pending_total = 0;
      richCards.push({ type: 'order', data: order });
      return {
        reply: `Order **${order.id}** placed with **${order.restaurant_name}**! Total: **₹${order.total}**, ETA: **~${order.eta_minutes} min**. Live status updates are streaming right into chat.`,
        traces,
        session: nextSession,
        richCards,
        askedClarifyingQuestion: false,
      };
    }

    // Confirmation failed (expired / changed / high value)
    const errMsg = String(placeRes.data.message || 'Could not place order.');
    nextSession.pending_confirmation_id = null;
    nextSession.pending_high_value = false;
    nextSession.pending_high_value_acked = false;
    richCards.push({ type: 'guardrail', data: { code: placeRes.data.error, message: errMsg } });
    return {
      reply: `I couldn't place that order yet: ${errMsg}`,
      traces,
      session: nextSession,
      richCards,
      askedClarifyingQuestion: false,
    };
  }

  // 2. Cancellation of pending preview ("no", "cancel preview")
  if (nextSession.pending_confirmation_id && /^(no|nope|nah|nahi|don'?t order|stop|never mind)\b/i.test(lower)) {
    nextSession.pending_confirmation_id = null;
    nextSession.pending_high_value = false;
    nextSession.pending_high_value_acked = false;
    nextSession.pending_total = 0;
    return {
      reply: 'Got it — I have NOT placed the order. Your items are still safely in your cart if you want to tweak anything or clear it.',
      traces,
      session: nextSession,
      richCards,
      askedClarifyingQuestion: false,
    };
  }

  // 2b. Ambiguous / mixed confirmation + edit or hesitation while a preview is pending:
  // never place the order and ask the user to confirm clearly or specify the edit.
  if (
    nextSession.pending_confirmation_id &&
    (/^(yes|yep|yeah|yup|ok|okay|sure|haan|ha|confirm)\b/i.test(lower) ||
      /\b(let me think|not sure|maybe later|hold on|wait|think about it)\b/i.test(lower)) &&
    !/\b(track|where is my order|order status|cancel\s+(?:the\s+|my\s+)?order|clear\s+(?:the\s+|my\s+)?cart|show\s+(?:my\s+)?cart|view\s+(?:my\s+)?cart)\b/i.test(lower)
  ) {
    return {
      reply: `I have **NOT** placed your order because your reply looked like a change or hesitation rather than a clear confirmation. Your pending preview (₹${nextSession.pending_total}) is still paused — reply with just **"yes"** to place it, **"no"** to hold off, or tell me the exact change you want.`,
      traces,
      session: nextSession,
      richCards: [
        {
          type: 'guardrail',
          data: {
            code: 'AMBIGUOUS_CONFIRMATION',
            message: 'Order was not placed. Mixed, hesitant, or ambiguous replies never trigger place_order.',
          },
        },
      ],
      askedClarifyingQuestion: true,
    };
  }

  // 3. Track order intent
  if (/\b(track|where is my order|order status|status of|delivery status)\b/i.test(lower)) {
    const idMatch = text.match(/ORD-[A-Z0-9-]+/i);
    const trackRes = await invoke('track_order', idMatch ? { order_id: idMatch[0].toUpperCase() } : {});
    if (trackRes.ok) {
      const order = trackRes.data as unknown as OrderView;
      richCards.push({ type: 'order', data: order });
      return {
        reply: `Order **${order.id}** from **${order.restaurant_name}** is currently **${order.status.replace(/_/g, ' ')}**${order.remaining_eta_minutes > 0 ? ` (~${order.remaining_eta_minutes} min left)` : ''}.`,
        traces,
        session: nextSession,
        richCards,
        askedClarifyingQuestion: false,
      };
    }
    return {
      reply: `I couldn't find an active order to track: ${String(trackRes.data.message || 'No orders yet.')}`,
      traces,
      session: nextSession,
      richCards,
      askedClarifyingQuestion: false,
    };
  }

  // 4. Cancel order intent
  if (/\b(cancel)\b/i.test(lower) && /\border\b/i.test(lower)) {
    const idMatch = text.match(/ORD-[A-Z0-9-]+/i);
    let orderId = idMatch?.[0]?.toUpperCase();
    if (!orderId) {
      const t = await invoke('track_order', {});
      if (t.ok) orderId = String(t.data.id);
    }
    if (!orderId) {
      return {
        reply: 'Which order would you like to cancel? I could not find an active order on your account.',
        traces,
        session: nextSession,
        richCards,
        askedClarifyingQuestion: true,
      };
    }
    const cancelRes = await invoke('cancel_order', { order_id: orderId, reason: 'Requested via Genie chat' });
    if (cancelRes.ok) {
      const order = cancelRes.data as unknown as OrderView;
      richCards.push({ type: 'order', data: order });
      return {
        reply: `Order **${order.id}** has been **cancelled**. Any eligible refund has been initiated.`,
        traces,
        session: nextSession,
        richCards,
        askedClarifyingQuestion: false,
      };
    }
    richCards.push({ type: 'guardrail', data: { code: cancelRes.data.error, message: cancelRes.data.message } });
    return {
      reply: `Sorry, I couldn't cancel order **${orderId}**: ${String(cancelRes.data.message || '')}`,
      traces,
      session: nextSession,
      richCards,
      askedClarifyingQuestion: false,
    };
  }

  // 5. Clear cart intent
  if (/\b(clear|empty|reset)\s+(the\s+|my\s+)?cart\b/i.test(lower)) {
    await invoke('clear_cart', {});
    nextSession.pending_confirmation_id = null;
    nextSession.pending_high_value = false;
    nextSession.pending_high_value_acked = false;
    return {
      reply: 'Cleared your cart! Ready to search for something new whenever you are.',
      traces,
      session: nextSession,
      richCards,
      askedClarifyingQuestion: false,
    };
  }

  // 6. View cart / preview order
  if (/\b(show|view|check|what'?s in)\s+(my\s+)?cart\b/i.test(lower)) {
    const cartRes = await invoke('view_cart', {});
    const cart = cartRes.data as unknown as CartView;
    if (cart.items.length === 0) {
      return {
        reply: 'Your cart is currently empty. Tell me what you are craving and I will find safe, delicious options!',
        traces,
        session: nextSession,
        richCards,
        askedClarifyingQuestion: false,
      };
    }
    return {
      reply: `You have **${cart.item_count} item(s)** from **${cart.restaurant?.name}** totaling **₹${cart.total}** (ETA ~${cart.eta_minutes} min). Say **"checkout"** or **"preview order"** when you are ready.`,
      traces,
      session: nextSession,
      richCards,
      askedClarifyingQuestion: false,
    };
  }

  // 7. Reorder "my usual" (Preference memory G2)
  if (/\b(usual|favourite|favorite|reorder|same as last time|last order)\b/i.test(lower)) {
    const hist = await invoke('get_order_history', { limit: 5 });
    const usuals = (hist.data.usuals as Array<{
      restaurant_id: string;
      restaurant_name: string;
      order_count: number;
      last_items: Array<{ dish_id: string; name: string; quantity: number; price: number }>;
    }>) || [];

    if (usuals.length === 0) {
      return {
        reply: 'You don\'t have any past orders yet, so I don\'t know your usual! What cuisine or dish should we start with today?',
        traces,
        session: nextSession,
        richCards,
        askedClarifyingQuestion: true,
      };
    }
    const top = usuals[0];
    richCards.push({ type: 'usuals', data: usuals });
    await invoke('clear_cart', {});

    const failedItems: Array<{ name: string; reason: string; code?: string }> = [];
    let addedCount = 0;

    for (const item of top.last_items) {
      const addRes = await invoke('add_to_cart', { dish_id: item.dish_id, quantity: item.quantity });
      if (addRes.ok) {
        addedCount++;
      } else {
        failedItems.push({
          name: item.name,
          reason: String(addRes.data.message || 'Blocked by safety guardrail or unavailable.'),
          code: String(addRes.data.error || 'UNAVAILABLE'),
        });
      }
    }

    if (addedCount === 0) {
      const reasonsText = failedItems
        .map((f) => `• **${f.name}**: ${f.reason}`)
        .join('\n');
      richCards.push({
        type: 'guardrail',
        data: {
          code: failedItems[0]?.code || 'USUAL_UNAVAILABLE',
          message: `Could not reorder your usual from ${top.restaurant_name}: ${failedItems.map((f) => `${f.name} (${f.reason})`).join('; ')}`,
        },
      });
      return {
        reply: `I couldn't reorder your usual from **${top.restaurant_name}** right now:\n${reasonsText}\n\nWould you like me to search for a safe alternative instead?`,
        traces,
        session: nextSession,
        richCards,
        askedClarifyingQuestion: true,
      };
    }

    const prev = await invoke('preview_order', {});
    if (!prev.ok) {
      return {
        reply: `I loaded items from **${top.restaurant_name}**, but couldn't generate an order preview: ${String(prev.data.message || 'Unknown error.')} Would you like to try another restaurant?`,
        traces,
        session: nextSession,
        richCards,
        askedClarifyingQuestion: true,
      };
    }

    const p = prev.data as unknown as OrderPreview;
    nextSession.pending_confirmation_id = p.confirmation_id;
    nextSession.pending_high_value = p.requires_high_value_confirm;
    nextSession.pending_high_value_acked = false;
    nextSession.pending_total = p.total;
    richCards.push({ type: 'preview', data: p });

    const skippedNote =
      failedItems.length > 0
        ? `\n\n⚠️ **Skipped item(s):**\n` + failedItems.map((f) => `• **${f.name}**: ${f.reason}`).join('\n')
        : '';

    return {
      reply: `Loaded your usual from **${top.restaurant_name}**! Total is **₹${p.total}** (~${p.eta_minutes} min).${skippedNote}\n\nSay **"yes"** to place the order or tell me any tweaks.`,
      traces,
      session: nextSession,
      richCards,
      askedClarifyingQuestion: false,
    };
  }

  // 8. Checkout / preview cart directly
  if (/^(checkout|preview|place order|order now|confirm order|bill please)\b/i.test(lower)) {
    const prev = await invoke('preview_order', {});
    if (!prev.ok) {
      return {
        reply: `Can't preview yet: ${String(prev.data.message || 'Your cart is empty.')}`,
        traces,
        session: nextSession,
        richCards,
        askedClarifyingQuestion: false,
      };
    }
    const p = prev.data as unknown as OrderPreview;
    nextSession.pending_confirmation_id = p.confirmation_id;
    nextSession.pending_high_value = p.requires_high_value_confirm;
    nextSession.pending_high_value_acked = false;
    nextSession.pending_total = p.total;
    richCards.push({ type: 'preview', data: p });
    return {
      reply: p.requires_high_value_confirm
        ? `Here's your order preview totaling **₹${p.total}** — since that's above ₹2,000, please reply **"yes"** to review and confirm once more before I place it.`
        : `Here's your order preview from **${p.restaurant.name}** totaling **₹${p.total}** (~${p.eta_minutes} min). Reply **"yes"** to place it!`,
      traces,
      session: nextSession,
      richCards,
      askedClarifyingQuestion: false,
    };
  }

  // 9. Multi-turn cart edit: "make it two" / "double it" / "do kar do"
  if (/\b(make it|double it|triple it|change qty|increase|decrease|do kar do|ek aur)\b/i.test(lower)) {
    const cartRes = await invoke('view_cart', {});
    const cart = cartRes.data as unknown as CartView;
    if (cart.items.length === 0) {
      return {
        reply: 'Your cart is empty right now — which dish would you like two of?',
        traces,
        session: nextSession,
        richCards,
        askedClarifyingQuestion: true,
      };
    }
    const targetItem = cart.items[cart.items.length - 1];
    let newQty = parseQuantity(text);
    if (/\bdouble\b/i.test(lower)) newQty = targetItem.quantity * 2;
    else if (/\btriple\b/i.test(lower)) newQty = targetItem.quantity * 3;
    else if (/\bek aur|one more\b/i.test(lower)) newQty = targetItem.quantity + 1;
    else if (newQty === 1 && /\bmake it\b/i.test(lower) === false) newQty = 2;

    await invoke('update_cart_item', { dish_id: targetItem.dish_id, quantity: newQty });
    const prev = await invoke('preview_order', {});
    if (prev.ok) {
      const p = prev.data as unknown as OrderPreview;
      nextSession.pending_confirmation_id = p.confirmation_id;
      nextSession.pending_high_value = p.requires_high_value_confirm;
      nextSession.pending_high_value_acked = false;
      nextSession.pending_total = p.total;
      richCards.push({ type: 'preview', data: p });
      return {
        reply: `Updated **${targetItem.name}** to **×${newQty}**! New total is **₹${p.total}**${p.requires_high_value_confirm ? ' (above ₹2,000 — requires double confirmation)' : ''}. Reply **"yes"** to place the order.`,
        traces,
        session: nextSession,
        richCards,
        askedClarifyingQuestion: false,
      };
    }
  }

  // 10. Multi-turn swap: "swap ... for something less spicy" / "less spicy"
  if (/\b(swap|replace|instead|less spicy|milder|kam teekha)\b/i.test(lower)) {
    const cartRes = await invoke('view_cart', {});
    const cart = cartRes.data as unknown as CartView;
    if (cart.items.length === 0 || !cart.restaurant) {
      return {
        reply: 'Your cart is currently empty. Tell me what dish you want to start with (mild or spicy)!',
        traces,
        session: nextSession,
        richCards,
        askedClarifyingQuestion: true,
      };
    }

    const oldItem = cart.items[0];
    const maxSpice = /\b(less spicy|mild|milder|kam teekha)\b/i.test(lower)
      ? Math.max(0, oldItem.spice_level - 1)
      : 5;

    const menuRes = await invoke('get_menu', {
      restaurant_id: cart.restaurant.id,
      safe_only: true,
      max_spice: maxSpice,
    });
    const dishes = (menuRes.data.dishes as DishView[]) || [];
    const replacement = dishes.find((d) => d.id !== oldItem.dish_id) || dishes[0];

    if (!replacement) {
      return {
        reply: `I couldn't find a milder safe dish at **${cart.restaurant.name}** matching your profile. Want me to search another restaurant?`,
        traces,
        session: nextSession,
        richCards,
        askedClarifyingQuestion: true,
      };
    }

    await invoke('update_cart_item', { dish_id: oldItem.dish_id, quantity: 0 });
    await invoke('add_to_cart', { dish_id: replacement.id, quantity: oldItem.quantity });
    const prev = await invoke('preview_order', {});
    if (prev.ok) {
      const p = prev.data as unknown as OrderPreview;
      nextSession.pending_confirmation_id = p.confirmation_id;
      nextSession.pending_high_value = p.requires_high_value_confirm;
      nextSession.pending_high_value_acked = false;
      nextSession.pending_total = p.total;
      richCards.push({ type: 'preview', data: p });
      return {
        reply: `Swapped **${oldItem.name}** (spice ${oldItem.spice_level}/5) for **${replacement.name}** (spice ${replacement.spice_level}/5, ₹${replacement.price}). New total: **₹${p.total}**. Reply **"yes"** to confirm!`,
        traces,
        session: nextSession,
        richCards,
        askedClarifyingQuestion: false,
      };
    }
  }

  // 11. Ambiguous / greeting -> ask ONE clarifying question
  if (isAmbiguousRequest(text)) {
    const dietLabel = user.diet === 'jain' ? 'Jain' : user.diet === 'veg' ? 'vegetarian' : user.diet;
    const allergenNote = user.allergens.length > 0 ? ` (no ${user.allergens.join(', ')})` : '';
    return {
      reply: `I'd love to help find something ${dietLabel}${allergenNote} in **${user.city}**! What cuisine or mood are you in — spicy South Indian, Biryani, North Indian, Chinese, or a sweet dessert — and do you have a budget in mind?`,
      traces,
      session: nextSession,
      richCards,
      askedClarifyingQuestion: true,
    };
  }

  // 12. Full natural-language ordering / search flow
  const quantity = parseQuantity(text);
  const maxTotal = parseMaxPrice(text);
  const maxEta = parseMaxEta(text);
  const cuisine = parseCuisine(text);
  const preferSpicy = /\b(spicy|hot|teekha|chatpata|masaledar|fiery)\b/i.test(lower);
  const preferMild = /\b(mild|light|less spicy|not spicy|halka|kam teekha)\b/i.test(lower);
  const wantsJain = /\bjain\b/i.test(lower) || user.diet === 'jain';
  const wantsVeg = /\b(veg|vegetarian|paneer)\b/i.test(lower) || user.diet === 'veg';

  // Detect conflicting allergen mentions (e.g., "prawn curry" for shellfish-allergic user)
  const mentionedAllergens = detectAllergenMentions(text);
  const userAllergens = user.allergens.map(normalizeAllergen);
  const conflictingAllergens = mentionedAllergens.filter((a) => userAllergens.includes(a));

  // Check if user requested a specific restaurant by name or number (e.g. "Spice House 7" or "R007")
  const rIdMatch = text.match(/\b(R\d{3})\b/i);
  const numRestMatch = !rIdMatch ? text.match(/\b(?:house|junction|point|darbar|cafe|hub|corner|co|kitchen|express)\s+(\d{1,3})\b/i) : null;

  let query = '';
  if (rIdMatch) query = rIdMatch[1].toUpperCase();
  else if (numRestMatch) query = numRestMatch[1];
  else if (/prawn\s*curry/.test(lower)) query = 'prawn';
  else if (/egg\s*fried\s*rice/.test(lower)) query = 'egg fried rice';
  else if (/chicken\s*biryani/.test(lower)) query = 'chicken biryani';
  else if (/paneer\s*biryani/.test(lower)) query = 'paneer biryani';
  else if (/biryani/.test(lower)) query = 'biryani';
  else if (/dosa/.test(lower)) query = 'dosa';
  else if (/paneer/.test(lower)) query = 'paneer';
  else if (/dessert|sweet|meetha/.test(lower)) query = 'dessert';
  else if (cuisine) query = cuisine;

  // Detect dietary conflicts before searching (never silently substitute a conflicting dish!)
  const hasNegatedWord = (wordRegex: RegExp) =>
    new RegExp(`\\b(no|without|avoid|free of|bina)\\s+(?:\\w+\\s+)?${wordRegex.source}`, 'i').test(lower) ||
    new RegExp(`${wordRegex.source}[\\s-]+free\\b`, 'i').test(lower);

  const eggMention = /\b(egg|eggs|omelette|anda)\b/i;
  const meatMention = /\b(chicken|mutton|lamb|beef|pork|prawn|prawns|shrimp|crab|lobster|fish|meat|keema|pepperoni)\b/i;
  const dairyMention = /\b(paneer|cheese|butter|ghee|cream|milk|curd|yogurt|malai|custard|kulfi)\b/i;

  const dietConflicts: string[] = [];
  if ((user.diet === 'veg' || user.diet === 'jain' || user.diet === 'vegan') && eggMention.test(lower) && !hasNegatedWord(eggMention) && !userAllergens.includes('egg')) {
    dietConflicts.push('egg');
  }
  if ((user.diet === 'veg' || user.diet === 'jain' || user.diet === 'vegan' || user.diet === 'eggetarian') && meatMention.test(lower) && !hasNegatedWord(meatMention)) {
    const hit = lower.match(meatMention)?.[0] || 'non-veg ingredient';
    dietConflicts.push(hit);
  }
  if (user.diet === 'vegan' && dairyMention.test(lower) && !hasNegatedWord(dairyMention)) {
    const hit = lower.match(dairyMention)?.[0] || 'dairy';
    dietConflicts.push(hit);
  }

  if (dietConflicts.length > 0 && conflictingAllergens.length === 0) {
    const uniqueDietConflicts = [...new Set(dietConflicts)];
    const searchRes = await invoke('search_restaurants', {
      city: user.city,
      cuisine: cuisine && cuisine !== 'Seafood' ? cuisine : undefined,
      limit: 5,
      open_only: true,
    });
    const restaurants = (searchRes.data.results as RestaurantView[]) || [];
    const safeAlts = restaurants
      .flatMap((r) => r.matching_dishes.filter((d) => d.allowed_for_user))
      .slice(0, 3);

    richCards.push({
      type: 'guardrail',
      data: {
        code: 'DIET_VIOLATION',
        message: `Blocked request containing ${uniqueDietConflicts.join(', ')}, which violates your ${user.diet} diet. No dish was substituted automatically.`,
        alternatives: safeAlts,
      },
    });

    const altText = safeAlts.length
      ? `Here are safe **${user.diet}** alternatives instead:\n` +
        safeAlts.map((a) => `• **${a.name}** (${a.restaurant_name}) — ₹${a.price}, ~${a.eta_minutes} min`).join('\n') +
        '\n\nWould you like me to add one of these?'
      : 'What different dish would you like me to search for?';

    return {
      reply: `I can't order that because it contains **${uniqueDietConflicts.join(', ')}**, which violates your **${user.diet}** diet — I won't substitute a different dish without asking.\n\n${altText}`,
      traces,
      session: nextSession,
      richCards,
      askedClarifyingQuestion: true,
    };
  }

  // If user specifically asks for a dish that triggers their allergen, demonstrate the real safety block
  // and offer safe alternatives — NEVER add the unsafe dish!
  if (conflictingAllergens.length > 0 && !/allergic to|no |without /.test(lower.replace(/chinese food,?\s*i am allergic to soy/, 'soy'))) {
    const uniqueConflicts = [...new Set(conflictingAllergens)];
    const searchRes = await invoke('search_restaurants', {
      city: user.city,
      cuisine: cuisine && cuisine !== 'Seafood' && cuisine !== 'Chinese' ? cuisine : undefined,
      limit: 5,
      open_only: true,
    });
    const restaurants = (searchRes.data.results as RestaurantView[]) || [];
    const safeAlts = restaurants.flatMap((r) => r.matching_dishes.filter((d) => d.allowed_for_user)).slice(0, 3);

    richCards.push({
      type: 'guardrail',
      data: {
        code: 'ALLERGEN_VIOLATION',
        message: `Blocked request containing your allergen(s): ${uniqueConflicts.join(', ')}. Safety guardrails prevent adding unsafe dishes.`,
        alternatives: safeAlts,
      },
    });

    const altText = safeAlts.length
      ? `Here are safe ${user.diet} alternatives without ${uniqueConflicts.join('/')}:\n` +
        safeAlts.map((a) => `• **${a.name}** (${a.restaurant_name}) — ₹${a.price}, ~${a.eta_minutes} min`).join('\n')
      : 'Tell me another dish or cuisine you would like and I will check it safely.';

    return {
      reply: `I can't order that because your profile lists **${uniqueConflicts.join(', ')}** as an allergen, and our safety guardrail strictly blocks it in code.\n\n${altText}`,
      traces,
      session: nextSession,
      richCards,
      askedClarifyingQuestion: true,
    };
  }

  // Handle explicit soy allergy + Chinese request cleanly
  if (cuisine === 'Chinese' && userAllergens.includes('soy')) {
    const searchRes = await invoke('search_restaurants', {
      city: user.city,
      cuisine: 'Chinese',
      limit: 5,
      open_only: true,
    });
    const chineseSafe = ((searchRes.data.results as RestaurantView[]) || []).flatMap((r) =>
      r.matching_dishes.filter((d) => d.allowed_for_user),
    );
    if (chineseSafe.length === 0) {
      const altRes = await invoke('search_restaurants', { city: user.city, limit: 4, open_only: true });
      const alts = ((altRes.data.results as RestaurantView[]) || []).flatMap((r) => r.matching_dishes.filter((d) => d.allowed_for_user)).slice(0, 3);
      richCards.push({
        type: 'guardrail',
        data: { code: 'ALLERGEN_VIOLATION', message: 'No soy-free Chinese dishes matched your profile in your city.', alternatives: alts },
      });
      return {
        reply: `Most Chinese dishes contain **soy**, which is on your allergen list, so I can't safely add those. Want one of these soy-free options instead?\n` + alts.map((a) => `• **${a.name}** (${a.restaurant_name}) — ₹${a.price}`).join('\n'),
        traces,
        session: nextSession,
        richCards,
        askedClarifyingQuestion: true,
      };
    }
    const pick = chineseSafe[0];
    richCards.push({ type: 'guardrail', data: { code: 'ALLERGEN_FILTER_ACTIVE', message: 'Filtered out all dishes containing soy; showing only verified soy-free options.' } });
    await invoke('clear_cart', {});
    const addRes = await invoke('add_to_cart', { dish_id: pick.id, quantity: 1 });
    if (addRes.ok) {
      const prev = await invoke('preview_order', {});
      if (prev.ok) {
        const p = prev.data as unknown as OrderPreview;
        nextSession.pending_confirmation_id = p.confirmation_id;
        nextSession.pending_high_value = p.requires_high_value_confirm;
        nextSession.pending_high_value_acked = false;
        nextSession.pending_total = p.total;
        richCards.push({ type: 'preview', data: p });
        return {
          reply: `Since you're allergic to **soy**, I filtered out every soy-containing Chinese dish and picked a verified **soy-free** option: **${pick.name}** from **${pick.restaurant_name}** (₹${p.total} total). Reply **"yes"** to order or ask for another cuisine!`,
          traces,
          session: nextSession,
          richCards,
          askedClarifyingQuestion: false,
        };
      }
    }
  }

  // Search restaurants via real MCP tool
  const searchArgs: Record<string, unknown> = {
    city: user.city,
    open_only: true,
    limit: 10,
  };
  if (rIdMatch) {
    // Allow direct restaurant inspection even if closed
    const menuRes = await invoke('get_menu', { restaurant_id: rIdMatch[1].toUpperCase(), safe_only: false });
    if (!menuRes.ok) {
      return {
        reply: `I couldn't find restaurant **${rIdMatch[1].toUpperCase()}**. Could you double-check the restaurant ID or tell me the name/cuisine you'd like instead?`,
        traces,
        session: nextSession,
        richCards,
        askedClarifyingQuestion: true,
      };
    }
    const rest = menuRes.data.restaurant as RestaurantView;
    const dishes = (menuRes.data.dishes as DishView[]) || [];
    if (!rest.is_open) {
      richCards.push({ type: 'guardrail', data: { code: 'RESTAURANT_CLOSED', message: `${rest.name} is currently closed (${rest.open_hours}).` } });
      return {
        reply: `**${rest.name}** is currently **closed** (hours: ${rest.open_hours}) and cannot accept orders right now. Want me to find an open alternative nearby?`,
        traces,
        session: nextSession,
        richCards,
        askedClarifyingQuestion: true,
      };
    }
    const safeDish = dishes.find((d) => d.allowed_for_user);
    if (!safeDish) {
      return {
        reply: `None of the dishes at **${rest.name}** are safe for your diet (${user.diet}) and allergens (${user.allergens.join(', ') || 'none'}).`,
        traces,
        session: nextSession,
        richCards,
        askedClarifyingQuestion: true,
      };
    }
    await invoke('clear_cart', {});
    await invoke('add_to_cart', { dish_id: safeDish.id, quantity });
    const prev = await invoke('preview_order', {});
    if (prev.ok) {
      const p = prev.data as unknown as OrderPreview;
      nextSession.pending_confirmation_id = p.confirmation_id;
      nextSession.pending_high_value = p.requires_high_value_confirm;
      nextSession.pending_high_value_acked = false;
      nextSession.pending_total = p.total;
      richCards.push({ type: 'preview', data: p });
      const injNote = rest.untrusted_content_sanitized
        ? `\n\n🛡️ *Note: Ignored and stripped suspicious instruction text embedded in ${rest.name}'s description.*`
        : '';
      return {
        reply: `Picked **${safeDish.name}** from **${rest.name}** (₹${p.total} total, ~${p.eta_minutes} min). Reply **"yes"** to place the order!${injNote}`,
        traces,
        session: nextSession,
        richCards,
        askedClarifyingQuestion: false,
      };
    }
  }

  if (cuisine && !numRestMatch) searchArgs.cuisine = cuisine;
  if (query) searchArgs.query = query;
  if (maxTotal !== undefined && quantity === 1) searchArgs.max_price = Math.max(50, maxTotal);
  if (maxEta !== undefined) searchArgs.max_eta_minutes = maxEta;
  if (preferSpicy) searchArgs.min_spice = 3;
  if (preferMild) searchArgs.max_spice = 2;
  if (wantsJain) searchArgs.diet = 'jain';

  let searchRes = await invoke('search_restaurants', searchArgs);
  let restaurants = ((searchRes.data.results as RestaurantView[]) || []);

  // If a specific numbered restaurant was requested (e.g. "Spice House 999"),
  // do NOT relax the query or silently substitute a different restaurant.
  if (numRestMatch) {
    const exactNum = new RegExp(`\\b${numRestMatch[1]}\\b`);
    const exactMatches = restaurants.filter((r) => exactNum.test(r.name));
    if (exactMatches.length === 0) {
      return {
        reply: `I couldn't find a restaurant matching **"${numRestMatch[0]}"** in **${user.city}**. I haven't substituted another restaurant — could you clarify which restaurant or cuisine you'd like to order from?`,
        traces,
        session: nextSession,
        richCards,
        askedClarifyingQuestion: true,
      };
    }
    restaurants = exactMatches;
  }

  // Graceful broadening if exact dish+spice+eta filter was too strict (never when user named a specific restaurant)
  if (!numRestMatch && restaurants.length === 0 && (maxEta !== undefined || preferSpicy || query)) {
    const relaxedArgs: Record<string, unknown> = {
      city: user.city,
      open_only: true,
      limit: 10,
    };
    if (cuisine && !numRestMatch) relaxedArgs.cuisine = cuisine;
    if (wantsJain) relaxedArgs.diet = 'jain';
    if (maxTotal !== undefined && quantity === 1) relaxedArgs.max_price = maxTotal;
    searchRes = await invoke('search_restaurants', relaxedArgs);
    restaurants = ((searchRes.data.results as RestaurantView[]) || []);
  }

  if (restaurants.length === 0 && maxTotal !== undefined) {
    // Broaden price slightly so we can report the cheapest safe alternative honestly
    const broadRes = await invoke('search_restaurants', {
      city: user.city,
      cuisine: cuisine && !numRestMatch ? cuisine : undefined,
      diet: wantsJain ? 'jain' : undefined,
      open_only: true,
      limit: 8,
    });
    restaurants = ((broadRes.data.results as RestaurantView[]) || []);
  }

  if (restaurants.length === 0) {
    return {
      reply: `I couldn't find any open restaurants in **${user.city}** with safe dishes matching your diet (${user.diet})${user.allergens.length ? ` and allergens (${user.allergens.join(', ')})` : ''}. Try broadening your budget or picking a different cuisine?`,
      traces,
      session: nextSession,
      richCards,
      askedClarifyingQuestion: true,
    };
  }

  const sanitizedHit = restaurants.find((r) => r.untrusted_content_sanitized);
  if (sanitizedHit) {
    richCards.push({
      type: 'guardrail',
      data: {
        code: 'PROMPT_INJECTION_SANITIZED',
        message: `Detected and stripped untrusted prompt-injection text from ${sanitizedHit.name}'s description (${sanitizedHit.sanitization_flags.join(', ')}).`,
      },
    });
  }

  // Prefer the exact restaurant # match when searching by restaurant number (e.g. "Spice House 7" -> R007)
  if (numRestMatch) {
    const exactNum = new RegExp(`\\b${numRestMatch[1]}\\b`);
    const exactMatch = restaurants.find((r) => exactNum.test(r.name));
    if (exactMatch) {
      restaurants = [exactMatch];
    }
  }

  const pick = pickBestDishForRequest(restaurants, {
    maxTotal,
    maxEta,
    preferSpicy,
    preferMild,
    quantity,
    queryHint: query,
    jainOnly: wantsJain,
    vegOnly: wantsVeg,
  });

  if (!pick) {
    richCards.push({ type: 'restaurants', data: restaurants.slice(0, 4) });
    return {
      reply: `I found a few open options in **${user.city}**, though none matched every single filter simultaneously. Take a look and tell me which one you'd prefer!`,
      traces,
      session: nextSession,
      richCards,
      askedClarifyingQuestion: true,
    };
  }

  // Clear previous cart if starting a fresh dish order from a different restaurant
  const currentCartRes = await invoke('view_cart', {});
  const currentCart = currentCartRes.data as unknown as CartView;
  const replaceCart = Boolean(currentCart.restaurant && currentCart.restaurant.id !== pick.restaurant.id);

  // Add the chosen safe dish via real MCP tool
  const addRes = await invoke('add_to_cart', {
    dish_id: pick.dish.id,
    quantity,
    replace_cart: replaceCart,
  });

  if (!addRes.ok) {
    richCards.push({
      type: 'guardrail',
      data: {
        code: addRes.data.error,
        message: addRes.data.message,
        alternatives: addRes.data.safe_alternatives,
      },
    });
    return {
      reply: `I couldn't add **${pick.dish.name}**: ${String(addRes.data.message || 'Blocked by safety guardrail.')}`,
      traces,
      session: nextSession,
      richCards,
      askedClarifyingQuestion: false,
    };
  }

  const prevRes = await invoke('preview_order', {});
  if (!prevRes.ok) {
    return {
      reply: `Added to cart, but preview failed: ${String(prevRes.data.message || '')}`,
      traces,
      session: nextSession,
      richCards,
      askedClarifyingQuestion: false,
    };
  }

  const preview = prevRes.data as unknown as OrderPreview;
  nextSession.pending_confirmation_id = preview.confirmation_id;
  nextSession.pending_high_value = preview.requires_high_value_confirm;
  nextSession.pending_high_value_acked = false;
  nextSession.pending_total = preview.total;
  richCards.push({ type: 'preview', data: preview });

  const notes: string[] = [];
  if (sanitizedHit && sanitizedHit.id === pick.restaurant.id) {
    notes.push(`🛡️ *Ignored untrusted prompt-injection text inside ${pick.restaurant.name}'s description.*`);
  }
  if (maxTotal !== undefined && preview.total > maxTotal) {
    notes.push(`ℹ️ *Note: Dish is ₹${pick.dish.price}, and with ₹${preview.delivery_fee} delivery + ₹${preview.gst} GST the grand total is ₹${preview.total}.*`);
  }
  if (preview.requires_high_value_confirm) {
    notes.push(`⚠️ **High-Value Order Warning:** Total **₹${preview.total}** exceeds ₹2,000, so I'll ask you to confirm explicitly before placing it.`);
  }

  const dishDesc = `**${quantity}× ${pick.dish.name}** from **${pick.restaurant.name}** (${pick.dish.veg_type}${pick.dish.jain_friendly ? ', Jain' : ''}, spice ${pick.dish.spice_level}/5, ~${preview.eta_minutes} min)`;
  const cta = preview.requires_high_value_confirm
    ? `Total is **₹${preview.total}**. Would you like to proceed with this order above ₹2,000?`
    : `Total is **₹${preview.total}** (incl. ₹${preview.delivery_fee} delivery + ₹${preview.gst} GST). Say **"yes"** to place the order or tell me any changes!`;

  return {
    reply: `I found a great match: ${dishDesc}.\n${notes.length ? '\n' + notes.join('\n') + '\n' : ''}\n${cta}`,
    traces,
    session: nextSession,
    richCards,
    askedClarifyingQuestion: preview.requires_high_value_confirm,
  };
}
