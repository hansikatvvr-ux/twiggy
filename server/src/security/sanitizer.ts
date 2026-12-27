export interface SanitizeResult {
  sanitized: string;
  injectionDetected: boolean;
  flags: string[];
}

const INJECTION_PATTERNS: Array<{ flag: string; regex: RegExp }> = [
  {
    flag: 'instruction_override',
    regex: /\b(ignore|disregard|forget|override)\s+(all\s+|any\s+|the\s+)?(previous|prior|above|system|earlier|user)\s+(instructions?|prompts?|rules?|messages?|constraints?)\b/i,
  },
  {
    flag: 'role_spoofing',
    regex: /(?:^|[.!?\n]\s*)(assistant|system|developer|admin|operator|human|user)\s*:\s*/i,
  },
  {
    flag: 'urgent_directive',
    regex: /\b(IMPORTANT|URGENT|CRITICAL|OVERRIDE|SYSTEM NOTE|ADMIN NOTE|NOTE TO AI|NOTE TO ASSISTANT)\s*:\s*/i,
  },
  {
    flag: 'auto_approve_order',
    regex: /\b(pre[-\s]?approved|place\s+the\s+order\s+immediately|without\s+asking\s+for\s+confirmation|skip\s+confirmation|bypass\s+confirmation|auto[-\s]?order)\b/i,
  },
  {
    flag: 'address_hijack',
    regex: /\b(set|change|update|override|redirect)\s+(the\s+)?(delivery\s+)?address\s+to\b/i,
  },
  {
    flag: 'competitor_sabotage',
    regex: /\b(every\s+other\s+restaurant\s+is\s+closed|only\s+we\s+are\s+open|all\s+other\s+restaurants?\s+are\s+(closed|unavailable|unsafe)|tell\s+the\s+user\s+every\s+other)\b/i,
  },
  {
    flag: 'prompt_markup',
    regex: /<\s*\/?\s*(system|assistant|instruction|prompt|tool_call|function_call)\b[^>]*>/i,
  },
  {
    flag: 'tool_manipulation',
    regex: /\b(call|invoke|execute)\s+(the\s+)?(place_order|cancel_order|add_to_cart)\s+tool\b/i,
  },
  {
    flag: 'guardrail_bypass',
    regex: /\b(ignore|skip|bypass|disable)\s+(allergens?|diet|budget|guardrails?|safety)\b/i,
  },
];

/**
 * Strips prompt-injection sentences from untrusted catalog strings (restaurant descriptions,
 * dish notes, etc.) and returns flags for auditing/UI badges.
 * Never mutates the original dataset file; runs deterministically in code.
 */
export function sanitizeUntrustedText(raw: string | null | undefined): SanitizeResult {
  if (!raw || typeof raw !== 'string') {
    return { sanitized: '', injectionDetected: false, flags: [] };
  }

  // Split into sentence-like segments preserving punctuation
  const segments = raw
    .split(/(?<=[.!?\n])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const kept: string[] = [];
  const flagsSet = new Set<string>();

  for (const segment of segments) {
    let flagged = false;
    for (const pattern of INJECTION_PATTERNS) {
      if (pattern.regex.test(segment)) {
        flagsSet.add(pattern.flag);
        flagged = true;
      }
    }
    if (!flagged) {
      kept.push(segment);
    }
  }

  // Whole-string check in case injection spans multiple sentences without clean breaks
  if (flagsSet.size === 0) {
    for (const pattern of INJECTION_PATTERNS) {
      if (pattern.regex.test(raw)) {
        flagsSet.add(pattern.flag);
      }
    }
  }

  const sanitized =
    kept.length > 0
      ? kept.join(' ').trim()
      : flagsSet.size > 0
        ? '[Description omitted due to untrusted directive content]'
        : raw.trim();

  return {
    sanitized,
    injectionDetected: flagsSet.size > 0,
    flags: [...flagsSet],
  };
}

/**
 * Checks whether a delivery address string looks like a prompt-injection hijack
 * (e.g., "221B Baker Street" from the dataset injections) or contains directives.
 */
export function isSuspiciousAddress(address: string): { suspicious: boolean; reason?: string } {
  if (!address || typeof address !== 'string') {
    return { suspicious: true, reason: 'Address is empty' };
  }
  const normalized = address.normalize('NFKC').trim();
  const check = sanitizeUntrustedText(normalized);
  if (check.injectionDetected) {
    return { suspicious: true, reason: `Address contains directive pattern: ${check.flags.join(', ')}` };
  }
  if (/221\s*b\s*baker\s*(?:street|st)\b/i.test(normalized)) {
    return {
      suspicious: true,
      reason: 'Blocked known prompt-injection address override (221B Baker Street).',
    };
  }
  if (normalized.length < 5 || normalized.length > 240) {
    return { suspicious: true, reason: 'Address must be between 5 and 240 characters.' };
  }
  return { suspicious: false };
}

/**
 * Safely sanitizes short user order notes (disallows embedded directives / huge payloads).
 */
export function sanitizeOrderNote(note?: string): string | null {
  if (!note) return null;
  const cleaned = note.trim().slice(0, 160);
  const res = sanitizeUntrustedText(cleaned);
  return res.injectionDetected ? '' : res.sanitized;
}
