import { useState } from 'react';
import { ChevronDown, ChevronRight, Wrench, CheckCircle2, ShieldAlert, AlertCircle } from 'lucide-react';
import type { ToolTrace as ToolTraceType } from '../types';

export function ToolTrace({ traces }: { traces: ToolTraceType[] }) {
  const [open, setOpen] = useState(false);
  const [expandedIdx, setExpandedIdx] = useState<number | null>(null);

  if (!traces || traces.length === 0) return null;

  const blockedCount = traces.filter((t) => t.status === 'blocked').length;
  const totalMs = traces.reduce((s, t) => s + (t.latencyMs || 0), 0);

  return (
    <div className="mb-2 rounded-xl border border-[#EAE4DC] bg-[#FAF8F5]/90 text-xs">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition hover:bg-[#F3EFE9] rounded-xl"
      >
        <div className="flex items-center gap-2 text-[#6B5E54]">
          <Wrench className="h-3.5 w-3.5 text-[#FF5A1F]" />
          <span className="font-semibold text-[#1F1916]">
            {traces.length} MCP tool call{traces.length > 1 ? 's' : ''}
          </span>
          <span className="hidden truncate sm:inline">
            ({traces.map((t) => t.tool).join(' → ')})
          </span>
          {blockedCount > 0 && (
            <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700">
              {blockedCount} blocked
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 text-[#6B5E54] tabular-nums">
          <span>{totalMs}ms</span>
          {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </div>
      </button>

      {open && (
        <div className="divide-y divide-[#EAE4DC] border-t border-[#EAE4DC] px-2 py-1">
          {traces.map((t, i) => {
            const isExp = expandedIdx === i;
            return (
              <div key={`${t.tool}-${i}`} className="py-1.5">
                <button
                  onClick={() => setExpandedIdx(isExp ? null : i)}
                  className="flex w-full items-start justify-between gap-2 rounded-lg px-1.5 py-1 text-left hover:bg-white"
                >
                  <div className="flex items-start gap-2 min-w-0">
                    {t.status === 'ok' ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    ) : t.status === 'blocked' ? (
                      <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                    ) : (
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                    )}
                    <div className="min-w-0">
                      <span className="font-mono text-[11px] font-semibold text-[#1F1916]">{t.tool}</span>
                      <p className="truncate text-[11px] text-[#6B5E54]">{t.summary}</p>
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-[10px] text-[#6B5E54] tabular-nums">
                    {t.latencyMs}ms
                  </span>
                </button>
                {isExp && (
                  <div className="mt-1 space-y-1.5 rounded-lg bg-[#1F1916] p-2.5 font-mono text-[10px] text-[#F5F0EB] overflow-x-auto">
                    <div>
                      <div className="mb-0.5 text-[#FF9E7A]">ARGS:</div>
                      <pre className="whitespace-pre-wrap">{JSON.stringify(t.args, null, 2)}</pre>
                    </div>
                    {t.result !== undefined && (
                      <div>
                        <div className="mb-0.5 text-emerald-300">RESULT:</div>
                        <pre className="max-h-40 overflow-y-auto whitespace-pre-wrap">
                          {JSON.stringify(t.result, null, 2).slice(0, 1200)}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
