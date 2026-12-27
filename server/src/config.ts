import crypto from 'node:crypto';
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(__dirname, '..', '..');

const MIN_JWT_SECRET_LENGTH = 32;

export function resolveJwtSecret(env: NodeJS.ProcessEnv = process.env): string {
  const raw = (env.JWT_SECRET || '').trim();
  const isProd = env.NODE_ENV === 'production';

  if (raw.length > 0) {
    if (isProd && raw.length < MIN_JWT_SECRET_LENGTH) {
      throw new Error(
        `JWT_SECRET must be at least ${MIN_JWT_SECRET_LENGTH} characters in production.`,
      );
    }
    return raw;
  }

  if (isProd) {
    throw new Error(
      `JWT_SECRET environment variable is required in production (min ${MIN_JWT_SECRET_LENGTH} characters).`,
    );
  }

  // Ephemeral process-local secret for non-production runs (never a hardcoded literal in source).
  return crypto.randomBytes(32).toString('hex');
}

export const config = {
  port: Number(process.env.PORT || 3001),
  host: process.env.HOST || '0.0.0.0',
  nodeEnv: process.env.NODE_ENV || 'development',
  isProduction: process.env.NODE_ENV === 'production',
  enableDemoUser: process.env.NODE_ENV !== 'production' || process.env.ENABLE_DEMO_USER === 'true',
  enableSimulatorControls:
    process.env.NODE_ENV !== 'production' || process.env.ENABLE_SIMULATOR_CONTROLS === 'true',
  corsOrigins: (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),
  jwtSecret: resolveJwtSecret(),
  dbPath: path.resolve(PROJECT_ROOT, process.env.DB_PATH || 'data/twiggy.sqlite'),
  datasetDir: path.resolve(PROJECT_ROOT, 'data/twiggy_genie_v1'),
  orderStepMs: Number(process.env.ORDER_STEP_MS || 8000),
  confirmationTtlMinutes: Number(process.env.CONFIRMATION_TTL_MINUTES || 10),
  highValueThreshold: 2000,
  deliveryFeeFlat: 35,
  freeDeliveryAbove: 499,
  gstRate: 0.05,
  llm: {
    provider: (process.env.LLM_PROVIDER || '').toLowerCase().trim(),
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
    openaiApiKey: process.env.OPENAI_API_KEY || '',
    openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    groqApiKey: process.env.GROQ_API_KEY || '',
    groqModel: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
    openrouterApiKey: process.env.OPENROUTER_API_KEY || '',
    openrouterModel: process.env.OPENROUTER_MODEL || 'google/gemini-2.5-flash',
  },
};

export type DietType = 'veg' | 'vegan' | 'jain' | 'eggetarian' | 'nonveg';
export const SUPPORTED_DIETS: readonly DietType[] = [
  'veg',
  'vegan',
  'jain',
  'eggetarian',
  'nonveg',
] as const;

export const SUPPORTED_CITIES = [
  'Bengaluru',
  'Mumbai',
  'Delhi',
  'Hyderabad',
  'Chennai',
  'Pune',
] as const;

export const SUPPORTED_ALLERGENS = [
  'gluten',
  'tree_nut',
  'peanut',
  'soy',
  'dairy',
  'egg',
  'shellfish',
  'fish',
] as const;

export const CITY_CENTROIDS: Record<string, { lat: number; lng: number; defaultAddress: string }> = {
  Bengaluru: { lat: 12.968, lng: 77.5871, defaultAddress: '100 Feet Road, Indiranagar, Bengaluru 560038' },
  Mumbai: { lat: 19.059, lng: 72.8782, defaultAddress: 'Linking Road, Bandra West, Mumbai 400050' },
  Delhi: { lat: 28.6225, lng: 77.2146, defaultAddress: 'Connaught Place, Block B, New Delhi 110001' },
  Hyderabad: { lat: 17.3892, lng: 78.4804, defaultAddress: 'Road No. 36, Jubilee Hills, Hyderabad 500033' },
  Pune: { lat: 18.5116, lng: 73.8745, defaultAddress: 'Lane 6, Koregaon Park, Pune 411001' },
  Chennai: { lat: 13.0689, lng: 80.2747, defaultAddress: 'Khader Nawaz Khan Road, Nungambakkam, Chennai 600006' },
};

export function normalizeCity(input?: string): string {
  if (!input) return 'Bengaluru';
  const trimmed = input.trim().toLowerCase();
  if (trimmed === 'bangalore' || trimmed === 'blr') return 'Bengaluru';
  if (trimmed === 'bombay' || trimmed === 'bom') return 'Mumbai';
  if (trimmed === 'new delhi' || trimmed === 'ncr' || trimmed === 'del') return 'Delhi';
  if (trimmed === 'hyd') return 'Hyderabad';
  if (trimmed === 'madras' || trimmed === 'maa') return 'Chennai';
  if (trimmed === 'poona' || trimmed === 'pnq') return 'Pune';
  const match = SUPPORTED_CITIES.find((c) => c.toLowerCase() === trimmed);
  return match || input.trim();
}

export function parseDietStrict(input?: string): { ok: true; diet: DietType } | { ok: false; message: string } {
  if (input === undefined || input === null || input.trim() === '') {
    return { ok: true, diet: 'veg' };
  }
  const v = input.trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (v === 'jain') return { ok: true, diet: 'jain' };
  if (v === 'vegan' || v === 'plantbased') return { ok: true, diet: 'vegan' };
  if (v === 'veg' || v === 'vegetarian' || v === 'pureveg') return { ok: true, diet: 'veg' };
  if (v === 'egg' || v === 'eggetarian' || v === 'ovo') return { ok: true, diet: 'eggetarian' };
  if (v === 'nonveg' || v === 'nonvegetarian' || v === 'all' || v === 'any') return { ok: true, diet: 'nonveg' };
  return {
    ok: false,
    message: `Unsupported diet "${input}". Supported diets: ${SUPPORTED_DIETS.join(', ')}.`,
  };
}

export function normalizeDiet(input?: string): DietType {
  const parsed = parseDietStrict(input);
  if (parsed.ok) return parsed.diet;
  // Never silently downgrade unknown diets — reject explicitly
  throw new Error(`UNSUPPORTED_DIET: ${parsed.message}`);
}

export function normalizeAllergen(input: string): string {
  const v = input.trim().toLowerCase().replace(/[\s-]+/g, '_');
  const map: Record<string, string> = {
    peanuts: 'peanut',
    groundnut: 'peanut',
    groundnuts: 'peanut',
    tree_nuts: 'tree_nut',
    treenut: 'tree_nut',
    treenuts: 'tree_nut',
    nuts: 'tree_nut',
    almond: 'tree_nut',
    almonds: 'tree_nut',
    cashew: 'tree_nut',
    cashews: 'tree_nut',
    kaju: 'tree_nut',
    walnut: 'tree_nut',
    walnuts: 'tree_nut',
    pistachio: 'tree_nut',
    pistachios: 'tree_nut',
    milk: 'dairy',
    lactose: 'dairy',
    cheese: 'dairy',
    ghee: 'dairy',
    butter: 'dairy',
    cream: 'dairy',
    paneer: 'dairy',
    curd: 'dairy',
    yogurt: 'dairy',
    yoghurt: 'dairy',
    wheat: 'gluten',
    soya: 'soy',
    soybean: 'soy',
    soybeans: 'soy',
    eggs: 'egg',
    prawn: 'shellfish',
    prawns: 'shellfish',
    shrimp: 'shellfish',
    crab: 'shellfish',
    crustacean: 'shellfish',
    crustaceans: 'shellfish',
    seafood: 'shellfish',
    fishes: 'fish',
  };
  return map[v] || v;
}

export function normalizeAllergens(input?: string[]): string[] {
  if (!Array.isArray(input)) return [];
  const out = new Set<string>();
  for (const raw of input) {
    if (typeof raw === 'string' && raw.trim()) {
      out.add(normalizeAllergen(raw));
    }
  }
  return [...out];
}

export const ORDER_LIFECYCLE = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
] as const;

export type OrderStatus = (typeof ORDER_LIFECYCLE)[number] | 'CANCELLED';
