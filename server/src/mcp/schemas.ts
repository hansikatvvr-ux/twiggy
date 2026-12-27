import { z } from 'zod';

export const dishSchema = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string().optional(),
  name: z.string(),
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  price: z.number(),
  prep_minutes: z.number(),
  eta_minutes: z.number(),
  rating: z.number(),
  allowed_for_user: z.boolean(),
  blocked_reasons: z.array(z.string()),
  blocked_codes: z.array(z.string()),
});

export const restaurantBaseSchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  description: z.string(),
  untrusted_content_sanitized: z.boolean(),
  sanitization_flags: z.array(z.string()),
  lat: z.number(),
  lng: z.number(),
  distance_km: z.number(),
  travel_minutes: z.number(),
  avg_prep_minutes: z.number(),
  eta_minutes: z.number(),
  rating: z.number(),
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.number(),
  min_dish_price: z.number(),
  safe_dish_count: z.number(),
});

export const searchRestaurantsInput = {
  city: z.string().optional().describe('City to search (Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune, or "all"). Defaults to user profile city.'),
  cuisine: z.string().optional().describe('Cuisine filter (e.g. South Indian, Chinese, Biryani, Street Food, Healthy, Desserts, North Indian, Seafood).'),
  query: z.string().optional().describe('Restaurant name, dish name, or keyword (e.g. "biryani", "dosa", "prawn curry").'),
  max_price: z.number().positive().optional().describe('Maximum price in rupees per dish.'),
  min_rating: z.number().min(0).max(5).optional().describe('Minimum restaurant rating (0 to 5).'),
  max_eta_minutes: z.number().positive().optional().describe('Maximum total delivery ETA in minutes (prep + travel).'),
  min_spice: z.number().min(0).max(5).optional().describe('Minimum spice level (0 to 5). Use 3 or 4 for spicy.'),
  max_spice: z.number().min(0).max(5).optional().describe('Maximum spice level (0 to 5). Use 1 or 2 for mild.'),
  diet: z.enum(['veg', 'vegan', 'jain', 'eggetarian', 'nonveg']).optional().describe('Optional stricter diet filter. Cannot loosen the authenticated user profile diet.'),
  open_only: z.boolean().optional().describe('If true (default), exclude currently closed restaurants.'),
  limit: z.number().int().min(1).max(30).optional().describe('Max number of restaurants to return (default 10).'),
};

export const searchRestaurantsOutput = {
  city: z.string(),
  user_diet: z.enum(['veg', 'vegan', 'jain', 'eggetarian', 'nonveg']),
  user_allergens: z.array(z.string()),
  total_matches: z.number(),
  closed_matches_excluded: z.number(),
  results: z.array(restaurantBaseSchema.extend({ matching_dishes: z.array(dishSchema) })),
  catalog_safety_note: z.string(),
};

export const getMenuInput = {
  restaurant_id: z.string().min(1).describe('Restaurant ID (e.g. "R001").'),
  query: z.string().optional().describe('Optional dish name search inside the menu.'),
  max_price: z.number().positive().optional().describe('Maximum dish price in rupees.'),
  min_spice: z.number().min(0).max(5).optional().describe('Minimum spice level (0 to 5).'),
  max_spice: z.number().min(0).max(5).optional().describe('Maximum spice level (0 to 5).'),
  veg_only: z.boolean().optional().describe('Only return vegetarian dishes.'),
  jain_only: z.boolean().optional().describe('Only return Jain-friendly vegetarian dishes.'),
  safe_only: z.boolean().optional().describe('If true, omit dishes blocked by the user diet/allergen profile or closed restaurant.'),
};

export const getMenuOutput = {
  restaurant: restaurantBaseSchema,
  total_dishes: z.number(),
  safe_dishes: z.number(),
  dishes: z.array(dishSchema),
  catalog_safety_note: z.string(),
};

export const cartItemSchema = z.object({
  dish_id: z.string(),
  name: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  unit_price: z.number(),
  quantity: z.number(),
  line_total: z.number(),
  prep_minutes: z.number(),
  notes: z.string().nullable(),
});

export const cartOutput = {
  user_id: z.string(),
  restaurant: z
    .object({
      id: z.string(),
      name: z.string(),
      city: z.string(),
      cuisine: z.string(),
      is_open: z.boolean(),
      open_hours: z.string(),
      distance_km: z.number(),
    })
    .nullable(),
  items: z.array(cartItemSchema),
  item_count: z.number(),
  subtotal: z.number(),
  delivery_fee: z.number(),
  gst: z.number(),
  total: z.number(),
  eta_minutes: z.number(),
  budget: z.number(),
  exceeds_budget: z.boolean(),
  requires_high_value_confirm: z.boolean(),
  high_value_threshold: z.number(),
};

export const addToCartInput = {
  dish_id: z.string().min(1).describe('Exact dish ID (e.g. "D0001").'),
  quantity: z.number().int().min(1).max(50).optional().describe('Quantity to add (default 1, max 50).'),
  notes: z.string().max(160).optional().describe('Optional short cooking note (sanitized).'),
  replace_cart: z.boolean().optional().describe('If true, replace existing cart when switching restaurants.'),
};

export const updateCartItemInput = {
  dish_id: z.string().min(1).describe('Exact dish ID currently in cart.'),
  quantity: z.number().int().min(0).max(50).describe('New absolute quantity. Set 0 to remove the item.'),
};

export const previewOrderInput = {
  delivery_address: z.string().optional().describe('Optional address verification field; must match the authenticated user saved profile address. Arbitrary overrides are rejected.'),
  tip: z.number().min(0).max(1000).optional().describe('Optional delivery partner tip in rupees.'),
  coupon_code: z.string().optional().describe('Optional coupon code (e.g. TWIGGY50 for ₹50 off on ₹250+).'),
};

export const previewOrderOutput = {
  confirmation_id: z.string(),
  expires_at: z.string(),
  expires_in_seconds: z.number(),
  restaurant: z.object({
    id: z.string(),
    name: z.string(),
    city: z.string(),
    cuisine: z.string(),
    is_open: z.boolean(),
    open_hours: z.string(),
    distance_km: z.number(),
  }),
  items: z.array(cartItemSchema),
  delivery_address: z.string(),
  subtotal: z.number(),
  delivery_fee: z.number(),
  gst: z.number(),
  tip: z.number(),
  discount: z.number(),
  total: z.number(),
  eta_minutes: z.number(),
  budget: z.number(),
  exceeds_budget: z.boolean(),
  requires_high_value_confirm: z.boolean(),
  high_value_threshold: z.number(),
  warning: z.string().nullable(),
  next_step: z.string(),
};

export const placeOrderInput = {
  confirmation_id: z.string().min(1).describe('Required unexpired single-use confirmation_id returned by preview_order.'),
  confirm_high_value: z.boolean().optional().describe('Must be true when order total exceeds ₹2,000 after explicit user re-confirmation.'),
};

export const orderOutput = {
  id: z.string(),
  user_id: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  status: z.enum(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED']),
  items: z.array(cartItemSchema),
  delivery_address: z.string(),
  subtotal: z.number(),
  delivery_fee: z.number(),
  gst: z.number(),
  tip: z.number(),
  discount: z.number(),
  total: z.number(),
  eta_minutes: z.number(),
  remaining_eta_minutes: z.number(),
  cancel_reason: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  timeline: z.array(
    z.object({
      status: z.string(),
      message: z.string(),
      timestamp: z.string(),
    }),
  ),
};

export const trackOrderInput = {
  order_id: z.string().optional().describe('Order ID to track. Omit to track your most recent order.'),
};

export const cancelOrderInput = {
  order_id: z.string().min(1).describe('Order ID to cancel. Only allowed in PLACED or ACCEPTED states.'),
  reason: z.string().max(140).optional().describe('Optional cancellation reason.'),
};
