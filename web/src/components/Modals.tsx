import { useState } from 'react';
import { X, Copy, Check, ShieldCheck, Sparkles, Plug } from 'lucide-react';
import { api, getStoredLlmOverride, getStoredToken, setStoredLlmOverride } from '../api';
import type { DietType, UserProfile } from '../types';

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const ALLERGENS = ['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish'];

export function AuthModal({
  onAuth,
}: {
  onAuth: (user: UserProfile, token: string) => void;
}) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('demo@twiggy.in');
  const [password, setPassword] = useState('twiggy-demo-password');
  const [name, setName] = useState('');
  const [city, setCity] = useState('Bengaluru');
  const [address, setAddress] = useState('100 Feet Road, Indiranagar, Bengaluru');
  const [diet, setDiet] = useState<DietType>('veg');
  const [allergens, setAllergens] = useState<string[]>(['peanut']);
  const [budget, setBudget] = useState(500);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res =
        mode === 'login'
          ? await api.login(email, password)
          : await api.signup({ email, name, password, city, address, diet, allergens, budget });
      onAuth(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  }

  async function quickDemo() {
    setError('');
    setLoading(true);
    try {
      const res = await api.login('demo@twiggy.in', 'twiggy-demo-password');
      onAuth(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demo login failed');
    } finally {
      setLoading(false);
    }
  }

  function toggleAllergen(a: string) {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1F1916]/50 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-3xl border border-[#EAE4DC] bg-white p-6 shadow-2xl animate-fade-up">
        <div className="mb-5 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-[#FF5A1F] to-[#FF8A00] text-white shadow-md">
            <Sparkles className="h-6 w-6" />
          </div>
          <div>
            <h2 className="text-xl font-extrabold tracking-tight text-[#1F1916]">Welcome to Twiggy Genie</h2>
            <p className="text-xs text-[#6B5E54]">AI food ordering powered by remote MCP tools</p>
          </div>
        </div>

        <div className="mb-4 flex rounded-xl bg-[#FAF8F5] p-1">
          <button
            type="button"
            onClick={() => setMode('login')}
            className={`flex-1 rounded-lg py-1.5 text-xs font-bold transition ${
              mode === 'login' ? 'bg-white text-[#1F1916] shadow-sm' : 'text-[#6B5E54]'
            }`}
          >
            Log In
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('signup');
              setEmail('');
              setPassword('');
            }}
            className={`flex-1 rounded-lg py-1.5 text-xs font-bold transition ${
              mode === 'signup' ? 'bg-white text-[#1F1916] shadow-sm' : 'text-[#6B5E54]'
            }`}
          >
            Sign Up
          </button>
        </div>

        <form onSubmit={submit} className="space-y-3">
          {mode === 'signup' && (
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Full name"
              className="w-full rounded-xl border border-[#EAE4DC] px-3 py-2 text-sm outline-none focus:border-[#FF5A1F]"
            />
          )}
          <input
            required
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email address"
            className="w-full rounded-xl border border-[#EAE4DC] px-3 py-2 text-sm outline-none focus:border-[#FF5A1F]"
          />
          <input
            required
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password (min 6 chars)"
            className="w-full rounded-xl border border-[#EAE4DC] px-3 py-2 text-sm outline-none focus:border-[#FF5A1F]"
          />

          {mode === 'signup' && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="rounded-xl border border-[#EAE4DC] px-3 py-2 text-xs outline-none focus:border-[#FF5A1F]"
                >
                  {CITIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <select
                  value={diet}
                  onChange={(e) => setDiet(e.target.value as DietType)}
                  className="rounded-xl border border-[#EAE4DC] px-3 py-2 text-xs outline-none focus:border-[#FF5A1F]"
                >
                  <option value="veg">Vegetarian</option>
                  <option value="jain">Jain</option>
                  <option value="eggetarian">Eggetarian</option>
                  <option value="nonveg">Non-Veg</option>
                </select>
              </div>
              <input
                required
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Delivery address"
                className="w-full rounded-xl border border-[#EAE4DC] px-3 py-2 text-xs outline-none focus:border-[#FF5A1F]"
              />
              <div>
                <div className="mb-1 text-[11px] font-semibold text-[#6B5E54]">Allergens to strictly block</div>
                <div className="flex flex-wrap gap-1.5">
                  {ALLERGENS.map((a) => (
                    <button
                      key={a}
                      type="button"
                      onClick={() => toggleAllergen(a)}
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition ${
                        allergens.includes(a)
                          ? 'border-rose-300 bg-rose-50 text-rose-700'
                          : 'border-[#EAE4DC] bg-[#FAF8F5] text-[#6B5E54]'
                      }`}
                    >
                      {a.replace('_', ' ')}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#6B5E54]">Default budget (₹)</span>
                <input
                  type="number"
                  min={100}
                  max={10000}
                  value={budget}
                  onChange={(e) => setBudget(Number(e.target.value))}
                  className="w-24 rounded-lg border border-[#EAE4DC] px-2 py-1 text-right text-xs tabular-nums"
                />
              </div>
            </>
          )}

          {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-[#FF5A1F] py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#E64810] disabled:opacity-60"
          >
            {loading ? 'Please wait...' : mode === 'login' ? 'Sign In' : 'Create Account'}
          </button>
        </form>

        {mode === 'login' && (
          <button
            type="button"
            onClick={quickDemo}
            disabled={loading}
            className="mt-2.5 w-full rounded-xl border border-[#EAE4DC] bg-[#FAF8F5] py-2 text-xs font-semibold text-[#1F1916] transition hover:bg-[#F3EFE9]"
          >
            Continue as Demo User (Veg · No Peanut · Bengaluru)
          </button>
        )}
      </div>
    </div>
  );
}

export function ProfileModal({
  user,
  onClose,
  onSaved,
}: {
  user: UserProfile;
  onClose: () => void;
  onSaved: (user: UserProfile) => void;
}) {
  const [name, setName] = useState(user.name);
  const [city, setCity] = useState(user.city);
  const [address, setAddress] = useState(user.address);
  const [diet, setDiet] = useState<DietType>(user.diet);
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [budget, setBudget] = useState(user.budget);
  const [saving, setSaving] = useState(false);

  function toggleAllergen(a: string) {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.updateProfile({ name, city, address, diet, allergens, budget });
      onSaved(res.user);
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1F1916]/50 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-3xl border border-[#EAE4DC] bg-white p-6 shadow-2xl animate-fade-up">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-emerald-600" />
            <h3 className="text-base font-extrabold text-[#1F1916]">Profile & Safety Guardrails</h3>
          </div>
          <button onClick={onClose} className="rounded-lg p-1 text-[#6B5E54] hover:bg-[#FAF8F5]">
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={save} className="space-y-3">
          <div>
            <label className="text-[11px] font-semibold text-[#6B5E54]">Name</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[#EAE4DC] px-3 py-2 text-xs outline-none focus:border-[#FF5A1F]"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-[11px] font-semibold text-[#6B5E54]">City</label>
              <select
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[#EAE4DC] px-3 py-2 text-xs outline-none focus:border-[#FF5A1F]"
              >
                {CITIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label className="text-[11px] font-semibold text-[#6B5E54]">Diet (Hard Rule)</label>
              <select
                value={diet}
                onChange={(e) => setDiet(e.target.value as DietType)}
                className="mt-1 w-full rounded-xl border border-[#EAE4DC] px-3 py-2 text-xs outline-none focus:border-[#FF5A1F]"
              >
                <option value="veg">Vegetarian</option>
                <option value="jain">Jain</option>
                <option value="eggetarian">Eggetarian</option>
                <option value="nonveg">Non-Veg</option>
              </select>
            </div>
          </div>
          <div>
            <label className="text-[11px] font-semibold text-[#6B5E54]">Delivery Address</label>
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[#EAE4DC] px-3 py-2 text-xs outline-none focus:border-[#FF5A1F]"
            />
          </div>
          <div>
            <label className="text-[11px] font-semibold text-[#6B5E54]">Blocked Allergens (Enforced in code)</label>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {ALLERGENS.map((a) => (
                <button
                  key={a}
                  type="button"
                  onClick={() => toggleAllergen(a)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                    allergens.includes(a)
                      ? 'border-rose-300 bg-rose-50 text-rose-700'
                      : 'border-[#EAE4DC] bg-[#FAF8F5] text-[#6B5E54]'
                  }`}
                >
                  {a.replace('_', ' ')}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="text-[11px] font-semibold text-[#6B5E54]">Default Budget (₹)</label>
            <input
              type="number"
              min={50}
              max={100000}
              value={budget}
              onChange={(e) => setBudget(Number(e.target.value))}
              className="mt-1 w-full rounded-xl border border-[#EAE4DC] px-3 py-2 text-xs tabular-nums outline-none focus:border-[#FF5A1F]"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-xl bg-[#FF5A1F] py-2.5 text-sm font-bold text-white transition hover:bg-[#E64810] disabled:opacity-60"
          >
            {saving ? 'Saving...' : 'Save Guardrails & Profile'}
          </button>
        </form>
      </div>
    </div>
  );
}

export function McpModal({
  onClose,
  onLlmUpdated,
}: {
  onClose: () => void;
  onLlmUpdated: () => void;
}) {
  const token = getStoredToken() || '';
  const origin = window.location.origin;
  const saved = getStoredLlmOverride();
  const [provider, setProvider] = useState(saved?.provider || 'gemini');
  const [apiKey, setApiKey] = useState(saved?.apiKey || '');
  const [model, setModel] = useState(saved?.model || 'gemini-2.5-flash');
  const [copied, setCopied] = useState<string | null>(null);

  const cursorConfig = JSON.stringify(
    {
      mcpServers: {
        twiggy: {
          url: `${origin}/mcp`,
          headers: { Authorization: `Bearer ${token.slice(0, 28)}...` },
        },
      },
    },
    null,
    2,
  );

  function copyText(label: string, text: string) {
    navigator.clipboard.writeText(text).catch(() => {});
    setCopied(label);
    setTimeout(() => setCopied(null), 1500);
  }

  function saveLlm() {
    if (apiKey.trim()) {
      setStoredLlmOverride({ provider, apiKey: apiKey.trim(), model: model.trim() });
    } else {
      setStoredLlmOverride(null);
    }
    onLlmUpdated();
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1F1916]/50 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-3xl border border-[#EAE4DC] bg-white p-6 shadow-2xl animate-fade-up">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Plug className="h-5 w-5 text-[#FF5A1F]" />
            <h3 className="text-base font-extrabold text-[#1F1916]">MCP Server & AI Engine</h3>
          </div>
          <button onClick={onClose} className="rounded-lg p-1 text-[#6B5E54] hover:bg-[#FAF8F5]">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 text-xs">
          <div>
            <div className="mb-1 flex items-center justify-between font-semibold text-[#1F1916]">
              <span>Remote MCP Endpoint (Streamable HTTP)</span>
              <button
                onClick={() => copyText('url', `${origin}/mcp`)}
                className="flex items-center gap-1 text-[11px] text-[#FF5A1F]"
              >
                {copied === 'url' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {copied === 'url' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <div className="rounded-xl bg-[#1F1916] px-3 py-2 font-mono text-[11px] text-[#F5F0EB]">
              {origin}/mcp
            </div>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between font-semibold text-[#1F1916]">
              <span>Your Bearer Token</span>
              <button
                onClick={() => copyText('token', token)}
                className="flex items-center gap-1 text-[11px] text-[#FF5A1F]"
              >
                {copied === 'token' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {copied === 'token' ? 'Copied' : 'Copy Full Token'}
              </button>
            </div>
            <div className="truncate rounded-xl border border-[#EAE4DC] bg-[#FAF8F5] px-3 py-2 font-mono text-[11px] text-[#6B5E54]">
              {token}
            </div>
          </div>

          <div>
            <div className="mb-1 font-semibold text-[#1F1916]">Cursor / MCP Client Config</div>
            <pre className="overflow-x-auto rounded-xl bg-[#1F1916] p-3 font-mono text-[10px] text-[#F5F0EB]">
              {cursorConfig}
            </pre>
          </div>

          <div className="border-t border-[#EAE4DC] pt-4">
            <h4 className="mb-1 font-bold text-[#1F1916]">Optional Live LLM Key (Client-side override)</h4>
            <p className="mb-2.5 text-[11px] text-[#6B5E54]">
              Leave blank to use the server&apos;s configured LLM or built-in deterministic MCP agent.
            </p>
            <div className="grid grid-cols-2 gap-2 mb-2">
              <select
                value={provider}
                onChange={(e) => {
                  setProvider(e.target.value);
                  if (e.target.value === 'gemini') setModel('gemini-2.5-flash');
                  if (e.target.value === 'openai') setModel('gpt-4o-mini');
                  if (e.target.value === 'groq') setModel('llama-3.3-70b-versatile');
                  if (e.target.value === 'openrouter') setModel('google/gemini-2.5-flash');
                }}
                className="rounded-xl border border-[#EAE4DC] px-3 py-2 text-xs"
              >
                <option value="gemini">Google Gemini</option>
                <option value="openai">OpenAI</option>
                <option value="groq">Groq</option>
                <option value="openrouter">OpenRouter</option>
              </select>
              <input
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="Model name"
                className="rounded-xl border border-[#EAE4DC] px-3 py-2 text-xs"
              />
            </div>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="Paste API key (optional)"
              className="w-full rounded-xl border border-[#EAE4DC] px-3 py-2 text-xs"
            />
            <button
              onClick={saveLlm}
              className="mt-3 w-full rounded-xl bg-[#FF5A1F] py-2 text-xs font-bold text-white hover:bg-[#E64810]"
            >
              Apply Engine Setting
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
