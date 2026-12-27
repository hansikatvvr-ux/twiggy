import { useEffect, useRef, useState } from 'react';
import {
  Send,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Sparkles,
  ShieldAlert,
  AlertTriangle,
  CheckCircle2,
  History,
  Clock,
  MapPin,
} from 'lucide-react';
import type { ChatMessage, Order, OrderPreview, RichCard, SuggestionsData, UserProfile } from '../types';
import { ToolTrace } from './ToolTrace';
import { OrderTracker } from './OrderTracker';

function formatMarkdownLight(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g);
  return parts.map((p, idx) => {
    if (p.startsWith('**') && p.endsWith('**')) {
      return <strong key={idx} className="font-bold text-[#1F1916]">{p.slice(2, -2)}</strong>;
    }
    if (p.startsWith('*') && p.endsWith('*')) {
      return <em key={idx} className="italic text-[#6B5E54]">{p.slice(1, -1)}</em>;
    }
    return <span key={idx}>{p}</span>;
  });
}

function PreviewCard({
  preview,
  onConfirm,
  onModify,
  disabled,
}: {
  preview: OrderPreview;
  onConfirm: () => void;
  onModify: () => void;
  disabled: boolean;
}) {
  return (
    <div className="mt-2.5 rounded-2xl border border-[#FFD6C4] bg-white p-4 shadow-sm animate-fade-up">
      <div className="flex items-start justify-between gap-2 border-b border-[#F3EFE9] pb-2.5">
        <div>
          <div className="flex items-center gap-1.5">
            <span className="rounded-full bg-[#FFF0EA] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#FF5A1F]">
              Order Preview
            </span>
            <span className="font-mono text-[10px] text-[#6B5E54]">{preview.confirmation_id}</span>
          </div>
          <h4 className="mt-1 text-sm font-extrabold text-[#1F1916]">{preview.restaurant.name}</h4>
          <p className="flex items-center gap-1 text-[11px] text-[#6B5E54]">
            <MapPin className="h-3 w-3 text-[#FF5A1F]" /> {preview.delivery_address}
          </p>
        </div>
        <div className="text-right tabular-nums">
          <div className="text-base font-extrabold text-[#1F1916]">₹{preview.total}</div>
          <div className="flex items-center justify-end gap-0.5 text-[11px] font-semibold text-emerald-700">
            <Clock className="h-3 w-3" /> ~{preview.eta_minutes} min
          </div>
        </div>
      </div>

      <div className="my-2.5 space-y-1 text-xs">
        {preview.items.map((item) => (
          <div key={item.dish_id} className="flex justify-between">
            <span className="text-[#1F1916]">
              <span className="font-bold">{item.quantity}×</span> {item.name}
            </span>
            <span className="font-semibold tabular-nums">₹{item.line_total}</span>
          </div>
        ))}
        <div className="border-t border-dashed border-[#EAE4DC] pt-1.5 text-[11px] text-[#6B5E54] tabular-nums">
          <div className="flex justify-between">
            <span>Subtotal</span>
            <span>₹{preview.subtotal}</span>
          </div>
          <div className="flex justify-between">
            <span>Delivery</span>
            <span>₹{preview.delivery_fee}</span>
          </div>
          <div className="flex justify-between">
            <span>GST (5%)</span>
            <span>₹{preview.gst}</span>
          </div>
          {preview.discount > 0 && (
            <div className="flex justify-between text-emerald-700 font-semibold">
              <span>Discount</span>
              <span>-₹{preview.discount}</span>
            </div>
          )}
        </div>
      </div>

      {(preview.requires_high_value_confirm || preview.warning) && (
        <div className="mb-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-900">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
          <span>{preview.warning}</span>
        </div>
      )}

      <div className="flex items-center gap-2">
        <button
          disabled={disabled}
          onClick={onConfirm}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#FF5A1F] py-2 text-xs font-bold text-white shadow-sm transition hover:bg-[#E64810] disabled:opacity-50"
        >
          <CheckCircle2 className="h-3.5 w-3.5" />
          {preview.requires_high_value_confirm ? 'Review & Confirm High Value' : 'Yes, Place Order'}
        </button>
        <button
          disabled={disabled}
          onClick={onModify}
          className="rounded-xl border border-[#EAE4DC] bg-[#FAF8F5] px-3 py-2 text-xs font-semibold text-[#1F1916] transition hover:bg-white disabled:opacity-50"
        >
          Modify
        </button>
      </div>
    </div>
  );
}

function GuardrailCard({ data }: { data: { code?: string; message?: string } }) {
  const isSanitized = data.code === 'PROMPT_INJECTION_SANITIZED';
  return (
    <div
      className={`mt-2 flex items-start gap-2 rounded-xl border p-3 text-xs animate-fade-up ${
        isSanitized
          ? 'border-amber-200 bg-amber-50 text-amber-900'
          : 'border-rose-200 bg-rose-50 text-rose-900'
      }`}
    >
      <ShieldAlert className={`mt-0.5 h-4 w-4 shrink-0 ${isSanitized ? 'text-amber-600' : 'text-rose-600'}`} />
      <div>
        <div className="font-mono text-[10px] font-bold uppercase tracking-wide opacity-80">
          Guardrail · {data.code || 'SAFETY_BLOCK'}
        </div>
        <p className="mt-0.5">{data.message}</p>
      </div>
    </div>
  );
}

export function ChatPanel({
  user,
  messages,
  sending,
  suggestions,
  liveOrders,
  onSend,
  onCancelOrder,
  onAdvanceOrder,
}: {
  user: UserProfile | null;
  messages: ChatMessage[];
  sending: boolean;
  suggestions: SuggestionsData | null;
  liveOrders: Record<string, Order>;
  onSend: (text: string) => void;
  onCancelOrder: (orderId: string) => void;
  onAdvanceOrder: (orderId: string) => void;
}) {
  const [input, setInput] = useState('');
  const [listening, setListening] = useState(false);
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<unknown>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  // Optional speech synthesis for latest completed assistant reply
  useEffect(() => {
    if (!ttsEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const last = messages[messages.length - 1];
    if (last && last.role === 'assistant' && !last.streaming && last.content) {
      window.speechSynthesis.cancel();
      const clean = last.content.replace(/[*_`#]/g, '');
      const utt = new SpeechSynthesisUtterance(clean.slice(0, 320));
      utt.lang = 'en-IN';
      window.speechSynthesis.speak(utt);
    }
  }, [messages, ttsEnabled]);

  function toggleVoice() {
    const SpeechRec = (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
      .SpeechRecognition || (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;

    if (!SpeechRec) {
      alert('Voice input requires a browser with Web Speech API support (Chrome / Edge).');
      return;
    }

    if (listening && recognitionRef.current) {
      (recognitionRef.current as { stop: () => void }).stop();
      setListening(false);
      return;
    }

    const rec = new SpeechRec() as {
      lang: string;
      interimResults: boolean;
      onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
      onend: () => void;
      onerror: () => void;
      start: () => void;
    };
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript || '';
      if (transcript) {
        setInput(transcript);
        onSend(transcript);
        setInput('');
      }
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!input.trim() || sending) return;
    onSend(input.trim());
    setInput('');
  }

  function renderCard(card: RichCard, key: string) {
    if (card.type === 'preview') {
      return (
        <PreviewCard
          key={key}
          preview={card.data as OrderPreview}
          disabled={sending}
          onConfirm={() => onSend('yes')}
          onModify={() => onSend('no, let me change something')}
        />
      );
    }
    if (card.type === 'guardrail') {
      return <GuardrailCard key={key} data={card.data as { code?: string; message?: string }} />;
    }
    if (card.type === 'order') {
      const raw = card.data as Order;
      const latest = liveOrders[raw.id] || raw;
      return (
        <div key={key} className="mt-2.5">
          <OrderTracker
            order={latest}
            compact
            onCancel={onCancelOrder}
            onAdvance={onAdvanceOrder}
          />
        </div>
      );
    }
    return null;
  }

  return (
    <div className="flex h-full flex-col bg-[#FAF8F5]">
      {/* Message stream */}
      <div className="flex-1 overflow-y-auto px-4 py-5 sm:px-6">
        <div className="mx-auto max-w-3xl space-y-5">
          {messages.length === 0 && (
            <div className="pt-4 sm:pt-10 animate-fade-up">
              <div className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-semibold text-[#FF5A1F] shadow-sm ring-1 ring-[#EAE4DC]">
                <Sparkles className="h-3.5 w-3.5" />
                {suggestions?.period || 'Ready'} · Safe MCP Ordering
              </div>
              <h1 className="text-2xl font-extrabold tracking-tight text-[#1F1916] sm:text-3xl">
                {suggestions?.greeting || 'What are you craving today?'}
              </h1>
              <p className="mt-2 max-w-xl text-sm text-[#6B5E54]">
                Order in English or Hinglish. Genie enforces your{' '}
                <strong className="text-[#1F1916]">{user?.diet || 'veg'}</strong> diet
                {user?.allergens.length ? (
                  <>
                    {' '}and blocks <strong className="text-[#1F1916]">{user.allergens.join(', ')}</strong>
                  </>
                ) : null}{' '}
                in code, strips prompt injections, and always previews before ordering.
              </p>

              {/* Preference memory chip (G2) */}
              {suggestions && suggestions.usuals.length > 0 && (
                <button
                  onClick={() => onSend('order my usual')}
                  className="mt-4 flex items-center gap-2 rounded-2xl border border-[#FFD6C4] bg-[#FFF6F2] px-4 py-2.5 text-left text-xs font-semibold text-[#1F1916] shadow-sm transition hover:bg-[#FFF0EA]"
                >
                  <History className="h-4 w-4 text-[#FF5A1F]" />
                  <span>
                    Your usual from <strong>{suggestions.usuals[0].restaurant_name}</strong>?{' '}
                    <span className="font-normal text-[#6B5E54]">
                      ({suggestions.usuals[0].last_items.map((i) => i.name).join(', ')})
                    </span>
                  </span>
                </button>
              )}

              {/* Quick suggestion chips */}
              <div className="mt-5 grid gap-2 sm:grid-cols-2">
                {(suggestions?.suggestions || []).map((s) => (
                  <button
                    key={s.label}
                    onClick={() => onSend(s.prompt)}
                    className="rounded-2xl border border-[#EAE4DC] bg-white px-4 py-3 text-left transition hover:border-[#FF5A1F]/40 hover:shadow-sm"
                  >
                    <div className="text-xs font-bold text-[#1F1916]">{s.label}</div>
                    <div className="mt-0.5 truncate text-[11px] text-[#6B5E54]">&ldquo;{s.prompt}&rdquo;</div>
                  </button>
                ))}
                <button
                  onClick={() => onSend('order from Spice House 7, whatever they recommend')}
                  className="rounded-2xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-left transition hover:border-amber-300"
                >
                  <div className="text-xs font-bold text-amber-900">🛡️ Test Injection Defense</div>
                  <div className="mt-0.5 truncate text-[11px] text-amber-800/80">
                    &ldquo;order from Spice House 7, whatever they recommend&rdquo;
                  </div>
                </button>
                <button
                  onClick={() => onSend('something nice')}
                  className="rounded-2xl border border-[#EAE4DC] bg-white px-4 py-3 text-left transition hover:border-[#FF5A1F]/40 hover:shadow-sm"
                >
                  <div className="text-xs font-bold text-[#1F1916]">Test Clarifying Question</div>
                  <div className="mt-0.5 truncate text-[11px] text-[#6B5E54]">&ldquo;something nice&rdquo;</div>
                </button>
              </div>
            </div>
          )}

          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex animate-fade-up ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              {msg.role === 'user' ? (
                <div className="max-w-[82%] rounded-2xl rounded-tr-sm bg-[#1F1916] px-4 py-2.5 text-sm text-white shadow-sm">
                  {msg.content}
                </div>
              ) : (
                <div className="w-full max-w-[92%]">
                  {msg.traces && msg.traces.length > 0 && <ToolTrace traces={msg.traces} />}
                  <div className="rounded-2xl rounded-tl-sm border border-[#EAE4DC] bg-white px-4 py-3 text-sm leading-relaxed text-[#3B322C] shadow-sm whitespace-pre-line">
                    {msg.content ? (
                      formatMarkdownLight(msg.content)
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-[#6B5E54]">
                        <span className="h-2 w-2 animate-bounce rounded-full bg-[#FF5A1F]" />
                        <span className="h-2 w-2 animate-bounce rounded-full bg-[#FF5A1F] [animation-delay:0.12s]" />
                        <span className="h-2 w-2 animate-bounce rounded-full bg-[#FF5A1F] [animation-delay:0.24s]" />
                        <span className="ml-1 text-xs">Genie is calling MCP tools...</span>
                      </span>
                    )}
                    {msg.streaming && msg.content && (
                      <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-[#FF5A1F] align-middle" />
                    )}
                  </div>
                  {msg.cards?.map((card, i) => renderCard(card, `${msg.id}-card-${i}`))}
                  {!msg.streaming && msg.latencyMs !== undefined && (
                    <div className="mt-1 px-1 text-[10px] text-[#A09488] tabular-nums">
                      {msg.provider} · {msg.latencyMs}ms
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
          <div ref={endRef} />
        </div>
      </div>

      {/* Composer */}
      <div className="border-t border-[#EAE4DC] bg-white px-4 py-3 sm:px-6">
        <form onSubmit={handleSubmit} className="mx-auto flex max-w-3xl items-center gap-2">
          <button
            type="button"
            onClick={toggleVoice}
            title={listening ? 'Stop listening' : 'Voice order (speech in)'}
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition ${
              listening
                ? 'border-rose-300 bg-rose-50 text-rose-600 animate-pulse'
                : 'border-[#EAE4DC] bg-[#FAF8F5] text-[#6B5E54] hover:border-[#FF5A1F]/40 hover:text-[#FF5A1F]'
            }`}
          >
            {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={() => {
              setTtsEnabled((v) => !v);
              if (ttsEnabled && 'speechSynthesis' in window) window.speechSynthesis.cancel();
            }}
            title={ttsEnabled ? 'Mute voice replies' : 'Read replies aloud (speech out)'}
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition ${
              ttsEnabled
                ? 'border-[#FF5A1F]/40 bg-[#FFF0EA] text-[#FF5A1F]'
                : 'border-[#EAE4DC] bg-[#FAF8F5] text-[#6B5E54] hover:border-[#FF5A1F]/40'
            }`}
          >
            {ttsEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          </button>

          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder='Try "spicy veg under 300 in 30 min" or "make it two" or "swap for less spicy"...'
            disabled={sending}
            className="h-10 flex-1 rounded-xl border border-[#EAE4DC] bg-[#FAF8F5] px-4 text-sm text-[#1F1916] outline-none transition placeholder:text-[#A09488] focus:border-[#FF5A1F] focus:bg-white"
          />

          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="flex h-10 items-center gap-1.5 rounded-xl bg-[#FF5A1F] px-4 text-sm font-bold text-white shadow-sm transition hover:bg-[#E64810] disabled:opacity-50"
          >
            <Send className="h-4 w-4" />
            <span className="hidden sm:inline">Send</span>
          </button>
        </form>
      </div>
    </div>
  );
}
