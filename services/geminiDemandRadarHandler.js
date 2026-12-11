import { createHash } from 'node:crypto';
import { GoogleGenAI, Type } from '@google/genai';
import { raceGeminiRequestWithTimeout } from './geminiResponse.js';

const VALID_CATEGORIES = new Set([
  'imperative',
  'urgency',
  'absolute',
  'threat',
  'negative',
  'rhetorical',
]);

const MAX_DEMAND_RADAR_OUTPUT_TOKENS = 800;
const DEMAND_RADAR_CACHE_SCHEMA_VERSION = 'v1';
const DEFAULT_CACHE_TTL_SECONDS = 86_400;
const DEFAULT_MAX_MEMORY_CACHE_ENTRIES = 500;
const DEMAND_RADAR_CACHE_BYPASS_HEADER = 'X-Demand-Radar-Cache';
const POSITIVE_DECLARATIVE_REGEX =
  /\b(is waiting|are waiting|is ready|are ready|'s ready|i wonder|i'm wondering|i am wondering|i notice|i'm noticing|i am noticing|it looks like|when you're ready|when you are ready|whenever you're ready|if you'd like|if you want|can wait|is open|are on the|is on the)\b/i;
const NON_LATIN_REGEX =
  /[\u0400-\u04FF\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF\u0600-\u06FF\u0590-\u05FF\u0900-\u097F\u0E00-\u0E7F]/;

const DEMAND_RADAR_SYSTEM_INSTRUCTION = `You are "Demand Radar," a PDA-aware (Pathological Demand Avoidance) linguistic coach for caregivers.
Analyze the caregiver's statement and identify specific exact substrings (words or phrases) that carry demand pressure for a PDA nervous system.

Categories (must be one of these exact strings):
- "imperative": Direct commands ("put your shoes on", "be quiet", "calm down"), obligation frames ("I need you to...", "I want you to...", "you have to...", "we need to...", "it's time to..."), or chained action demands.
- "urgency": Time pressure or abrupt transition announcements ("now", "right now", "hurry", "it's bedtime", "we're late").
- "absolute": All-or-nothing framing ("always", "never", "every time").
- "threat": Ultimatums, countdowns, or conditional contingencies/rewards ("or else", "if you don't", "first X then Y", "no iPad until...").
- "negative": Negative commands ("stop", "don't", "no running", "no more...") or behavioral criticisms/guilt/comparisons ("you're being too loud", "your sister is already ready", "it makes me sad when...").
- "rhetorical": Shaming or disguised compliance questions ("How many times do I have to...", "Why can't you just...", "Can you be quiet?", "Are you going to eat?").

Rules:
1. Every "phrase" MUST be an exact, verbatim substring from the input text.
2. If the statement is genuinely low-pressure and declarative (e.g. "Toothbrushes are waiting on the sink" or "Could you please put your shoes on when you're ready?"), return an empty array [].
3. Keep "note" to 1-2 warm, non-judgmental sentences explaining why this phrase triggers a PDA nervous system's threat response. Never shame the parent.`;

function noOpRateLimitLog() {}

export function buildDemandRadarCacheKey(trimmedText, geminiModelConfig) {
  const normalizedText = trimmedText.trim().toLowerCase();
  const textHash = createHash('sha256').update(normalizedText).digest('hex');
  const modelId = geminiModelConfig?.id || geminiModelConfig?.model || 'unknown';
  return `declarative:demand-radar:${DEMAND_RADAR_CACHE_SCHEMA_VERSION}:${modelId}:${textHash}`;
}

function extractValidatedPhraseItems(parsed, text) {
  const items = [];
  const lowerInput = text.toLowerCase();

  for (const item of parsed) {
    if (!item || typeof item.phrase !== 'string' || !item.phrase.trim()) continue;
    const phrase = item.phrase.trim();
    const idx = lowerInput.indexOf(phrase.toLowerCase());
    if (idx === -1) continue;

    const category = VALID_CATEGORIES.has(item.category) ? item.category : 'imperative';
    const severity = item.severity === 'mild' ? 'mild' : 'strong';
    const note = typeof item.note === 'string' && item.note.trim() ? item.note.trim() : '';

    items.push({ phrase, category, severity, note });
  }

  return items;
}

function mapPhraseItemsToSignals(items, text) {
  const signals = [];
  const lowerInput = text.toLowerCase();

  for (const item of items) {
    if (!item || typeof item.phrase !== 'string' || !item.phrase.trim()) continue;
    const phrase = item.phrase.trim();
    const idx = lowerInput.indexOf(phrase.toLowerCase());
    if (idx === -1) continue;

    const category = VALID_CATEGORIES.has(item.category) ? item.category : 'imperative';
    const severity = item.severity === 'mild' ? 'mild' : 'strong';
    const exactPhrase = text.slice(idx, idx + phrase.length);

    signals.push({
      id: `ai:${category}:${exactPhrase.toLowerCase()}:${idx}`,
      start: idx,
      end: idx + exactPhrase.length,
      phrase: exactPhrase,
      category,
      severity,
      note: typeof item.note === 'string' && item.note.trim() ? item.note.trim() : '',
    });
  }

  return signals;
}

function parseCachedPhraseItems(cachedValue) {
  if (cachedValue == null) return null;
  if (Array.isArray(cachedValue)) return cachedValue;
  if (typeof cachedValue === 'string') {
    try {
      const parsed = JSON.parse(cachedValue);
      return Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

function markBypassCacheHeader(res) {
  if (typeof res?.setHeader === 'function') {
    res.setHeader(DEMAND_RADAR_CACHE_BYPASS_HEADER, 'bypass');
  }
}

export function createGeminiDemandRadarHandler({
  geminiApiKey,
  geminiModelConfig,
  geminiThinkingConfig,
  redis = null,
  isMockTranslationMode = false,
  translateRequestLog = new Map(),
  checkRateLimitFn = null,
  logRateLimitHit = noOpRateLimitLog,
  createGeminiClient = (apiKey) => new GoogleGenAI({ apiKey }),
  timeoutMs = 12_000,
  cacheTtlSeconds = DEFAULT_CACHE_TTL_SECONDS,
  maxMemoryCacheEntries = DEFAULT_MAX_MEMORY_CACHE_ENTRIES,
} = {}) {
  const memoryCache = new Map();

  async function readCache(cacheKey) {
    if (redis && typeof redis.get === 'function') {
      try {
        const cached = await redis.get(cacheKey);
        return parseCachedPhraseItems(cached);
      } catch {
        return null;
      }
    }

    const entry = memoryCache.get(cacheKey);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      memoryCache.delete(cacheKey);
      return null;
    }

    // Refresh insertion order for LRU eviction
    memoryCache.delete(cacheKey);
    memoryCache.set(cacheKey, entry);
    return entry.items;
  }

  async function writeCache(cacheKey, items) {
    if (redis && typeof redis.set === 'function') {
      try {
        await redis.set(cacheKey, items, { ex: cacheTtlSeconds });
      } catch {
        // Fail open when Redis write fails
      }
      return;
    }

    if (maxMemoryCacheEntries <= 0) return;

    if (memoryCache.has(cacheKey)) {
      memoryCache.delete(cacheKey);
    } else if (memoryCache.size >= maxMemoryCacheEntries) {
      const oldestKey = memoryCache.keys().next().value;
      if (oldestKey !== undefined) {
        memoryCache.delete(oldestKey);
      }
    }

    memoryCache.set(cacheKey, {
      items,
      expiresAt: Date.now() + cacheTtlSeconds * 1000,
    });
  }

  return async (req, res) => {
    const { text } = req.body || {};
    if (!text || typeof text !== 'string' || text.length > 1000) {
      return res.status(400).json({ error: 'Invalid text.' });
    }

    const trimmed = text.trim();
    if (!trimmed) {
      return res.status(400).json({ error: 'Invalid text.' });
    }

    if (typeof checkRateLimitFn === 'function') {
      const limit = checkRateLimitFn(
        translateRequestLog,
        `${req.ip}:demand-radar`,
        10,
        60_000
      );
      if (limit.limited) {
        logRateLimitHit('/api/demand-radar', limit.wait, {
          window_ms: 60_000,
          max_requests_per_window: 10,
        });
        return res.status(429).json({ signals: [] });
      }
    }

    // Server-side guard: skip AI call for non-English or clearly declarative inputs
    if (
      isMockTranslationMode ||
      !geminiApiKey ||
      geminiApiKey === 'PLACEHOLDER_API_KEY' ||
      NON_LATIN_REGEX.test(trimmed) ||
      POSITIVE_DECLARATIVE_REGEX.test(trimmed.replace(/[\u2018\u2019\u02BC`]/g, "'"))
    ) {
      return res.json({ signals: [] });
    }

    const cacheKey = buildDemandRadarCacheKey(trimmed, geminiModelConfig);
    const cachedItems = await readCache(cacheKey);
    if (cachedItems !== null) {
      return res.json({ signals: mapPhraseItemsToSignals(cachedItems, text) });
    }

    try {
      const ai = createGeminiClient(geminiApiKey);
      const response = await raceGeminiRequestWithTimeout(
        ai.models.generateContent({
          model: geminiModelConfig.model,
          contents: `Analyze demand signals in: "${trimmed}"`,
          config: {
            ...(geminiThinkingConfig ? { thinkingConfig: geminiThinkingConfig } : {}),
            systemInstruction: DEMAND_RADAR_SYSTEM_INSTRUCTION,
            maxOutputTokens: MAX_DEMAND_RADAR_OUTPUT_TOKENS,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  phrase: { type: Type.STRING },
                  category: { type: Type.STRING },
                  severity: { type: Type.STRING },
                  note: { type: Type.STRING },
                },
                required: ['phrase', 'category', 'severity', 'note'],
              },
            },
          },
        }),
        { timeoutMs }
      );

      if (typeof response?.text !== 'string' || !response.text.trim()) {
        markBypassCacheHeader(res);
        return res.json({ signals: [] });
      }

      const parsed = JSON.parse(response.text.trim());
      if (!Array.isArray(parsed)) {
        markBypassCacheHeader(res);
        return res.json({ signals: [] });
      }

      const validatedItems = extractValidatedPhraseItems(parsed, text);
      await writeCache(cacheKey, validatedItems);

      return res.json({ signals: mapPhraseItemsToSignals(validatedItems, text) });
    } catch {
      // Fail gracefully so client-side syntactic signals still display without interruption
      markBypassCacheHeader(res);
      return res.json({ signals: [] });
    }
  };
}
