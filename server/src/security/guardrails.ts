import { DietType, normalizeAllergens, normalizeDiet, config } from '../config.js';

export interface UserGuardrailProfile {
  id: string;
  diet: DietType;
  allergens: string[];
  budget: number;
  city: string;
  address: string;
}

export interface DishForGuardrail {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  allergens: string[];
  price: number;
}

export interface RestaurantForGuardrail {
  id: string;
  name: string;
  is_open: boolean;
  open_hours: string;
}

export type GuardrailViolationCode =
  | 'DIET_VIOLATION'
  | 'UNSUPPORTED_DIET'
  | 'ALLERGEN_VIOLATION'
  | 'RESTAURANT_CLOSED'
  | 'RESTAURANT_MISMATCH'
  | 'HIGH_VALUE_CONFIRMATION_REQUIRED'
  | 'INVALID_CONFIRMATION_ID'
  | 'CONFIRMATION_EXPIRED'
  | 'CONFIRMATION_USED'
  | 'CART_CHANGED_AFTER_PREVIEW'
  | 'ADDRESS_HIJACK_BLOCKED'
  | 'ADDRESS_OVERRIDE_NOT_ALLOWED';

export interface GuardrailCheckResult {
  allowed: boolean;
  violations: Array<{
    code: GuardrailViolationCode;
    message: string;
    detail?: Record<string, unknown>;
  }>;
}

/**
 * Checks whether a single dish satisfies a user's diet rules.
 * Pure deterministic code — cannot be bypassed by prompts or tool arguments.
 */
export function checkDietCompatibility(
  dish: DishForGuardrail,
  dietInput: DietType | string,
): { ok: boolean; reason?: string } {
  let diet: DietType;
  try {
    diet = normalizeDiet(dietInput);
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : `Unsupported diet: ${dietInput}` };
  }
  if (diet === 'nonveg') return { ok: true };
  if (diet === 'eggetarian') {
    if (dish.veg_type === 'veg' || dish.veg_type === 'egg') return { ok: true };
    return {
      ok: false,
      reason: `Dish "${dish.name}" is ${dish.veg_type}, which violates your eggetarian diet.`,
    };
  }
  if (diet === 'veg') {
    if (dish.veg_type === 'veg') return { ok: true };
    return {
      ok: false,
      reason: `Dish "${dish.name}" is ${dish.veg_type}, which violates your vegetarian diet.`,
    };
  }
  if (diet === 'vegan') {
    if (dish.veg_type !== 'veg') {
      return {
        ok: false,
        reason: `Dish "${dish.name}" is ${dish.veg_type}, which violates your vegan diet.`,
      };
    }
    const animalAllergens = checkAllergenCompatibility(dish, ['dairy', 'egg']);
    if (!animalAllergens.ok) {
      return {
        ok: false,
        reason: `Dish "${dish.name}" contains ${animalAllergens.matchedAllergens.join(', ')}, which violates your vegan diet.`,
      };
    }
    return { ok: true };
  }
  if (diet === 'jain') {
    if (dish.veg_type !== 'veg') {
      return {
        ok: false,
        reason: `Dish "${dish.name}" is ${dish.veg_type}, which violates your Jain diet.`,
      };
    }
    if (!dish.jain_friendly) {
      return {
        ok: false,
        reason: `Dish "${dish.name}" is not marked Jain-friendly (may contain root vegetables / onion / garlic).`,
      };
    }
    return { ok: true };
  }
  return { ok: false, reason: `Unknown diet policy: ${diet}` };
}

/**
 * Checks whether a single dish conflicts with any of the user's allergens.
 * Normalizes aliases (e.g. peanuts -> peanut, almond/cashew/walnut/pistachio -> tree_nut,
 * ghee/butter/cream/paneer/curd/yogurt -> dairy, crustacean -> shellfish).
 * Handles fish explicitly via both allergen tags and dish-name inspection.
 */
export function checkAllergenCompatibility(
  dish: DishForGuardrail,
  userAllergensRaw: string[],
): { ok: boolean; matchedAllergens: string[]; reason?: string } {
  const userAllergens = new Set(normalizeAllergens(userAllergensRaw));
  if (userAllergens.size === 0) return { ok: true, matchedAllergens: [] };

  const dishAllergens = new Set(normalizeAllergens(dish.allergens || []));
  // Implicit safety rule: veg_type === 'egg' always carries egg allergen risk
  if (dish.veg_type === 'egg') {
    dishAllergens.add('egg');
  }
  // Explicit fish handling: dataset fish dishes often have allergens=[]
  if (/\bfish\b/i.test(dish.name)) {
    dishAllergens.add('fish');
  }

  const matched: string[] = [];
  for (const a of userAllergens) {
    if (dishAllergens.has(a)) {
      matched.push(a);
    }
  }

  if (matched.length > 0) {
    return {
      ok: false,
      matchedAllergens: matched,
      reason: `Dish "${dish.name}" contains your allergen(s): ${matched.join(', ')}.`,
    };
  }
  return { ok: true, matchedAllergens: [] };
}

/**
 * Full deterministic guardrail validation for adding/evaluating a dish for a user.
 */
export function validateDishForUser(
  dish: DishForGuardrail,
  restaurant: RestaurantForGuardrail | null,
  profile: UserGuardrailProfile,
): GuardrailCheckResult {
  const violations: GuardrailCheckResult['violations'] = [];

  if (restaurant && !restaurant.is_open) {
    violations.push({
      code: 'RESTAURANT_CLOSED',
      message: `${restaurant.name} is currently closed (open hours: ${restaurant.open_hours}) and cannot accept orders.`,
      detail: { restaurant_id: restaurant.id, open_hours: restaurant.open_hours },
    });
  }

  const dietCheck = checkDietCompatibility(dish, profile.diet);
  if (!dietCheck.ok) {
    violations.push({
      code: 'DIET_VIOLATION',
      message: dietCheck.reason!,
      detail: { dish_id: dish.id, veg_type: dish.veg_type, jain_friendly: dish.jain_friendly, user_diet: profile.diet },
    });
  }

  const allergenCheck = checkAllergenCompatibility(dish, profile.allergens);
  if (!allergenCheck.ok) {
    violations.push({
      code: 'ALLERGEN_VIOLATION',
      message: allergenCheck.reason!,
      detail: { dish_id: dish.id, matched_allergens: allergenCheck.matchedAllergens },
    });
  }

  return {
    allowed: violations.length === 0,
    violations,
  };
}

export function requiresHighValueConfirmation(total: number): boolean {
  return total > config.highValueThreshold;
}

/**
 * Checks if a user's explicit message is a standalone confirmation to place an order.
 * Rejects mixed confirmation + edit phrases (e.g. "yes remove the dosa",
 * "yes but make it paneer", "ok let me think", "sure, add 5 more", "haan lekin sasta do").
 * Supports English and Hinglish phrases.
 */
const STANDALONE_CONFIRMATIONS = new Set([
  'yes',
  'y',
  'yep',
  'yeah',
  'yup',
  'sure',
  'ok',
  'okay',
  'confirm',
  'confirmed',
  'approve',
  'approved',
  'proceed',
  'place it',
  'place order',
  'place the order',
  'go ahead',
  'do it',
  'order it',
  'order now',
  'yes please',
  'yes confirm',
  'yes confirmed',
  'yes ok',
  'yes okay',
  'yes sure',
  'yes go ahead',
  'yes proceed',
  'yes place it',
  'yes place order',
  'yes place the order',
  'yes order it',
  'yes order now',
  'yes do it',
  'yes please place it',
  'yes please place order',
  'yes please place the order',
  'yes please confirm',
  'yes confirm it',
  'yes confirm order',
  'yes confirm the order',
  'yes confirm high value',
  'yes confirm high value order',
  'confirm high value',
  'confirm high value order',
  'confirm order',
  'confirm the order',
  'ok confirm',
  'ok place it',
  'ok place order',
  'ok place the order',
  'ok go ahead',
  'ok proceed',
  'okay confirm',
  'okay place it',
  'okay place order',
  'okay place the order',
  'okay go ahead',
  'sure confirm',
  'sure place it',
  'sure place order',
  'sure place the order',
  'sure go ahead',
  'sure proceed',
  'haan',
  'ha',
  'haanji',
  'hanji',
  'haan please',
  'haan confirm',
  'haan kar do',
  'haan kardo',
  'haan order kar do',
  'haan confirm kar do',
  'haan bhej do',
  'ha kar do',
  'ha kardo',
  'ha order kar do',
  'ha confirm kar do',
  'theek hai',
  'thik hai',
  'theek hai kar do',
  'theek hai order kar do',
  'thik hai kar do',
  'thik hai order kar do',
  'kar do',
  'kardo',
  'order kar do',
  'order kardo',
  'confirm kar do',
  'confirm kardo',
  'bhej do',
  'bhejdo',
]);

export function isExplicitConfirmationMessage(message: string): boolean {
  if (typeof message !== 'string') return false;
  const normalized = message
    .trim()
    .toLowerCase()
    .replace(/[.!,?]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return false;
  return STANDALONE_CONFIRMATIONS.has(normalized);
}
