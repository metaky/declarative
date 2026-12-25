const COMPLETION_EVENT_FIELDS = [
  'event',
  'outcome',
  'revision',
  'config_id',
  'model',
  'thinking_level',
  'mode',
  'variation_kind',
  'tone',
  'use_fewer_words',
  'has_interest',
  'demand_signals',
  'input_word_count_bucket',
  'avg_output_word_count',
  'duration_ms',
  'prompt_token_count',
  'candidates_token_count',
  'thoughts_token_count',
  'total_token_count',
  'cached_content_token_count',
  'suggestion_count',
  'finish_reason',
  'timestamp',
];

export const ALLOWED_TONES = new Set([
  'Default',
  'Straightforward',
  'Humorous',
  'Equalizing',
  'Interest Based',
]);

export const ALLOWED_DEMAND_SIGNALS = new Set([
  'imperative',
  'urgency',
  'absolute',
  'threat',
  'negative',
  'rhetorical',
]);

const ALLOWED_WORD_COUNT_BUCKETS = new Set([
  '0',
  '1_5',
  '6_15',
  '16_30',
  '31_plus',
]);

const SDK_FINISH_REASONS = new Set([
  'FINISH_REASON_UNSPECIFIED',
  'STOP',
  'MAX_TOKENS',
  'SAFETY',
  'RECITATION',
  'LANGUAGE',
  'OTHER',
  'BLOCKLIST',
  'PROHIBITED_CONTENT',
  'SPII',
  'MALFORMED_FUNCTION_CALL',
  'IMAGE_SAFETY',
  'UNEXPECTED_TOOL_CALL',
  'IMAGE_PROHIBITED_CONTENT',
  'NO_IMAGE',
  'IMAGE_RECITATION',
  'IMAGE_OTHER',
]);

function tokenCount(value) {
  return Number.isInteger(value) && value >= 0 ? value : null;
}

function nonNegativeInteger(value) {
  return Number.isInteger(value) && value >= 0 ? value : null;
}

function safeNonNegativeNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.round(value * 10) / 10
    : null;
}

function safeBoolean(value) {
  return typeof value === 'boolean' ? value : null;
}

function safeTone(value) {
  return typeof value === 'string' && ALLOWED_TONES.has(value) ? value : null;
}

function safeDemandSignals(value) {
  if (!Array.isArray(value)) {
    return null;
  }
  return [...new Set(value.filter((item) => typeof item === 'string' && ALLOWED_DEMAND_SIGNALS.has(item)))].slice(0, 6);
}

function safeWordCountBucket(value) {
  return typeof value === 'string' && ALLOWED_WORD_COUNT_BUCKETS.has(value) ? value : null;
}

function safeFinishReason(value) {
  const normalized = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return SDK_FINISH_REASONS.has(normalized) ? normalized : null;
}

export function getInputWordCountBucket(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed) return '0';
  const count = trimmed.split(/\s+/).length;
  if (count <= 5) return '1_5';
  if (count <= 15) return '6_15';
  if (count <= 30) return '16_30';
  return '31_plus';
}

export function calculateAvgOutputWordCount(suggestions) {
  if (!Array.isArray(suggestions) || suggestions.length === 0) {
    return null;
  }
  let totalWords = 0;
  let validCount = 0;
  for (const item of suggestions) {
    if (typeof item?.translation === 'string') {
      const trimmed = item.translation.trim();
      if (trimmed) {
        totalWords += trimmed.split(/\s+/).length;
        validCount += 1;
      }
    }
  }
  if (validCount === 0) return null;
  return Math.round((totalWords / validCount) * 10) / 10;
}

export function getGeminiFinishReason(response) {
  const candidates = Array.isArray(response?.candidates) ? response.candidates : [];
  return safeFinishReason(candidates[0]?.finishReason);
}

export function buildGeminiCompletionEvent({
  outcome,
  revision,
  config,
  mode,
  variationKind,
  tone,
  useFewerWords,
  hasInterest,
  demandSignals,
  inputWordCountBucket,
  avgOutputWordCount,
  durationMs,
  firstSuggestionMs,
  usageMetadata,
  suggestionCount,
  finishReason,
  timestamp = new Date().toISOString(),
} = {}) {
  const event = {
    event: 'gemini_model_completion',
    outcome,
    revision: revision ?? null,
    config_id: config?.id ?? null,
    model: config?.model ?? null,
    thinking_level: config?.thinkingLevel ?? null,
    mode: mode ?? null,
    variation_kind: variationKind ?? null,
    tone: safeTone(tone),
    use_fewer_words: safeBoolean(useFewerWords),
    has_interest: safeBoolean(hasInterest),
    demand_signals: safeDemandSignals(demandSignals),
    input_word_count_bucket: safeWordCountBucket(inputWordCountBucket),
    avg_output_word_count: safeNonNegativeNumber(avgOutputWordCount),
    duration_ms: nonNegativeInteger(durationMs),
    prompt_token_count: tokenCount(usageMetadata?.promptTokenCount),
    candidates_token_count: tokenCount(usageMetadata?.candidatesTokenCount),
    thoughts_token_count: tokenCount(usageMetadata?.thoughtsTokenCount),
    total_token_count: tokenCount(usageMetadata?.totalTokenCount),
    cached_content_token_count: tokenCount(usageMetadata?.cachedContentTokenCount),
    suggestion_count: nonNegativeInteger(suggestionCount),
    finish_reason: safeFinishReason(finishReason),
    timestamp,
  };

  const ordered = Object.fromEntries(COMPLETION_EVENT_FIELDS.map((field) => [field, event[field]]));
  if (firstSuggestionMs !== undefined) {
    ordered.first_suggestion_ms = nonNegativeInteger(firstSuggestionMs);
  }
  return ordered;
}

export function logGeminiCompletionEvent(details, log = console.info) {
  const event = buildGeminiCompletionEvent(details);
  try {
    void Promise.resolve(log(JSON.stringify(event))).catch(() => {});
  } catch {
    // Completion telemetry is best effort and must not change the request result.
  }
  return event;
}
