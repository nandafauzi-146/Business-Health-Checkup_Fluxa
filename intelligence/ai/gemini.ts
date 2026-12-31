/**
 * intelligence/ai/gemini.ts
 * Shared Gemini API caller with verified stable models, header-based API key,
 * shared deadline budget, non-thought part extraction, and smart retry rules.
 */

export interface GeminiContent {
  role: 'user' | 'model';
  parts: Array<{ text: string }>;
}

export interface GeminiSafetySetting {
  category: string;
  threshold: string;
}

export interface GeminiCallOptions {
  apiKey: string;
  systemInstruction: string;
  contents: GeminiContent[];
  temperature?: number;
  maxOutputTokens?: number;
  totalBudgetMs?: number;
  perAttemptTimeoutMs?: number;
  safetySettings?: GeminiSafetySetting[];
}

export interface GeminiCallResult {
  ok: boolean;
  text?: string;
  model?: string;
  blockedBySafety?: boolean;
  errorMessage?: string;
}

function getCandidateModels(): string[] {
  const configured = process.env.GEMINI_MODEL?.trim();
  const defaults = [
    'gemini-2.5-flash',
    'gemini-2.5-flash-lite',
    'gemini-2.0-flash',
  ];
  return configured ? [configured, ...defaults.filter((m) => m !== configured)] : defaults;
}

export async function callGeminiText(options: GeminiCallOptions): Promise<GeminiCallResult> {
  const {
    apiKey,
    systemInstruction,
    contents,
    temperature = 0.4,
    maxOutputTokens = 2048,
    totalBudgetMs = 18_000,
    perAttemptTimeoutMs = 9_000,
    safetySettings,
  } = options;

  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    return { ok: false, errorMessage: 'API key tidak tersedia.' };
  }

  const deadline = Date.now() + totalBudgetMs;
  const models = getCandidateModels();
  let lastErrorMessage = 'Model AI tidak merespons.';

  for (const model of models) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 1200) {
      lastErrorMessage = 'Batas waktu permintaan AI tercapai.';
      break;
    }

    const attemptTimeout = Math.min(perAttemptTimeoutMs, remainingMs);

    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

      const payload: Record<string, unknown> = {
        system_instruction: { parts: [{ text: systemInstruction }] },
        contents,
        generationConfig: {
          temperature,
          maxOutputTokens,
        },
      };
      if (safetySettings && safetySettings.length > 0) {
        payload.safetySettings = safetySettings;
      }

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': trimmedKey,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(attemptTimeout),
      });

      if (!response.ok) {
        const errorBody = await response.json().catch(() => ({})) as { error?: { message?: string } };
        lastErrorMessage = errorBody?.error?.message || `HTTP ${response.status}`;
        // Do not retry non-transient auth/request errors across models
        if (response.status === 400 || response.status === 401 || response.status === 403) {
          console.warn(`Gemini API ${model} non-retryable error (${response.status})`);
          break;
        }
        continue;
      }

      const result = await response.json() as {
        candidates?: Array<{
          finishReason?: string;
          content?: { parts?: Array<{ text?: string; thought?: boolean }> };
        }>;
      };

      const candidate = result.candidates?.[0];
      if (candidate?.finishReason === 'SAFETY' || candidate?.finishReason === 'PROHIBITED_CONTENT') {
        return {
          ok: false,
          blockedBySafety: true,
          errorMessage: 'Respons dibatasi oleh filter keamanan.',
        };
      }

      const parts = candidate?.content?.parts ?? [];
      const text = parts
        .filter((part) => !part.thought && typeof part.text === 'string')
        .map((part) => part.text as string)
        .join('')
        .trim();

      if (text.length > 0) {
        return { ok: true, text, model };
      }

      lastErrorMessage = 'Respons AI kosong.';
    } catch (err: unknown) {
      lastErrorMessage = err instanceof Error ? err.message : 'Koneksi AI terputus.';
      continue;
    }
  }

  return { ok: false, errorMessage: lastErrorMessage };
}

/**
 * Neutralize untrusted DB text before injecting into AI prompts so staff-edited
 * names/descriptions cannot inject fake section markers or instructions.
 */
export function sanitizePromptData(value: unknown, maxLen = 140): string {
  return String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/<\/?[a-zA-Z_-][^>]*>/g, '')
    .replace(/={3,}|#{2,}/g, '')
    .trim()
    .slice(0, maxLen);
}
