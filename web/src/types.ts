export type DietType = 'veg' | 'jain' | 'eggetarian' | 'nonveg';

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  address: string;
  city: string;
  lat: number;
  lng: number;
  diet: DietType;
  allergens: string[];
  budget: number;
  is_eval?: boolean;
  created_at: string;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  restaurant_name?: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  eta_minutes: number;
  rating: number;
  allowed_for_user: boolean;
  blocked_reasons: string[];
  blocked_codes: string[];
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  untrusted_content_sanitized: boolean;
  sanitization_flags: string[];
  distance_km: number;
  travel_minutes: number;
  avg_prep_minutes: number;
  eta_minutes: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  min_dish_price: number;
  safe_dish_count: number;
  matching_dishes?: Dish[];
}

export interface CartItem {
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

export interface Cart {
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
  items: CartItem[];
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

export interface OrderPreview {
  confirmation_id: string;
  expires_at: string;
  expires_in_seconds: number;
  restaurant: NonNullable<Cart['restaurant']>;
  items: CartItem[];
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

export interface Order {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: 'PLACED' | 'ACCEPTED' | 'PREPARING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED';
  items: CartItem[];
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

export interface ToolTrace {
  tool: string;
  args: Record<string, unknown>;
  status: 'ok' | 'blocked' | 'error';
  latencyMs: number;
  summary: string;
  result?: unknown;
  guardrailCode?: string;
}

export interface RichCard {
  type: 'restaurants' | 'menu' | 'preview' | 'order' | 'guardrail' | 'usuals';
  data: unknown;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  traces?: ToolTrace[];
  cards?: RichCard[];
  provider?: string;
  model?: string;
  latencyMs?: number;
  timestamp: string;
  streaming?: boolean;
}

export interface UsualOrder {
  restaurant_id: string;
  restaurant_name: string;
  order_count: number;
  last_items: Array<{ dish_id: string; name: string; quantity: number; price: number }>;
  total: number;
}

export interface SuggestionsData {
  period: string;
  greeting: string;
  suggestions: Array<{ label: string; prompt: string }>;
  usuals: UsualOrder[];
}

export interface LlmOverride {
  provider: string;
  apiKey: string;
  model: string;
}
