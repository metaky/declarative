import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import { GoogleGenAI, Type } from '@google/genai';
import {
  attachResponseDisconnectAbort,
  isGeminiResponseBlocked,
  raceGeminiRequestWithTimeout,
} from './geminiResponse.js';
import { verifyChallengeToken } from './challengeVerification.js';
import { isNonEnglishText } from './languageGuard.js';
import {
  hasAllPositiveDeclarativeClauses,
  normalizeQuotesKeepLength,
} from './demandRadarDeclarativeGuard.js';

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
const DEFAULT_CACHE_TIMEOUT_MS = 1_500;
const DEMAND_RADAR_CACHE_BYPASS_HEADER = 'X-Demand-Radar-Cache';
const ENCRYPTED_CACHE_ENVELOPE_PREFIX = 'enc:v1:';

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
3. Keep "note" to 1-2 warm, non-judgmental sentences explaining why this phrase triggers a PDA nervous system's threat response. Never shame the parent. Write every "note" in English.`;

const DEMAND_RADAR_PROMPT_HASH = createHash('sha256')
  .update(DEMAND_RADAR_SYSTEM_INSTRUCTION)
  .digest('hex')
  .slice(0, 8);

function noOpRateLimitLog() {}

function normalizeCacheText(text) {
  return normalizeQuotesKeepLength(text).trim().toLowerCase();
}

export function buildDemandRadarCacheKey(trimmedText, geminiModelConfig, cacheSecret = '') {
  const normalizedText = normalizeCacheText(trimmedText);
  const textDigest =
    typeof cacheSecret === 'string' && cacheSecret.length > 0
      ? createHmac('sha256', cacheSecret)
          .update(`demand-radar-key:${DEMAND_RADAR_CACHE_SCHEMA_VERSION}:${normalizedText}`)
          .digest('hex')
      : createHash('sha256')
          .update(`demand-radar-key:${DEMAND_RADAR_CACHE_SCHEMA_VERSION}:${normalizedText}`)
          .digest('hex');
  const modelId = geminiModelConfig?.id || geminiModelConfig?.model || 'unknown';
  return `declarative:demand-radar:${DEMAND_RADAR_CACHE_SCHEMA_VERSION}:${modelId}:${DEMAND_RADAR_PROMPT_HASH}:${textDigest}`;
}

function deriveCacheEncryptionKey(normalizedText, cacheSecret) {
  return createHmac('sha256', cacheSecret)
    .update(`demand-radar-val:${DEMAND_RADAR_CACHE_SCHEMA_VERSION}:${normalizedText}`)
    .digest();
}

function encryptCachedPhraseItems(items, { cacheKey, normalizedText, cacheSecret }) {
  if (typeof cacheSecret !== 'string' || !cacheSecret) {
    throw new Error('Missing cache secret');
  }
  const key = deriveCacheEncryptionKey(normalizedText, cacheSecret);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(cacheKey, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(items), 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${ENCRYPTED_CACHE_ENVELOPE_PREFIX}${iv.toString('base64')}:${authTag.toString('base64')}:${ciphertext.toString('base64')}`;
}

function decryptCachedPhraseItems(cachedValue, { cacheKey, normalizedText, cacheSecret }) {
  if (typeof cachedValue !== 'string' || !cachedValue.startsWith(ENCRYPTED_CACHE_ENVELOPE_PREFIX)) {
    return null;
  }
  if (typeof cacheSecret !== 'string' || !cacheSecret) {
    return null;
  }

  const payload = cachedValue.slice(ENCRYPTED_CACHE_ENVELOPE_PREFIX.length);
  const parts = payload.split(':');
  if (parts.length !== 3) {
    return null;
  }

  const [ivB64, tagB64, dataB64] = parts;
  if (!ivB64 || !tagB64 || !dataB64) {
    return null;
  }

  try {
    const iv = Buffer.from(ivB64, 'base64');
    const authTag = Buffer.from(tagB64, 'base64');
    const ciphertext = Buffer.from(dataB64, 'base64');
    if (iv.length !== 12 || authTag.length !== 16) {
      return null;
    }

    const key = deriveCacheEncryptionKey(normalizedText, cacheSecret);
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from(cacheKey, 'utf8'));
    decipher.setAuthTag(authTag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(plaintext);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function classifyCacheError(error) {
  const message = error instanceof Error ? error.message : String(error ?? '');
  if (error?.name === 'AbortError' || /\b(timeout|timed out)\b/i.test(message)) {
    return 'timeout';
  }
  return typeof error?.name === 'string' && error.name ? error.name : 'cache_error';
}

function defaultCacheErrorLog(op, error) {
  console.warn(
    JSON.stringify({
      event: 'demand_radar_cache_error',
      source: 'server',
      op,
      reason: classifyCacheError(error),
      timestamp: new Date().toISOString(),
    })
  );
}

function raceWithCacheTimeout(operationFn, timeoutMs) {
  let opPromise;
  try {
    opPromise = Promise.resolve(operationFn());
  } catch (error) {
    opPromise = Promise.reject(error);
  }
  if (!(timeoutMs > 0)) {
    return opPromise;
  }

  opPromise.catch(() => {});

  let timeoutId;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error('Cache request timed out')), timeoutMs);
  });

  return Promise.race([opPromise, timeoutPromise]).finally(() => {
    clearTimeout(timeoutId);
  });
}

export function extractValidatedPhraseItems(parsed, text) {
  const items = [];
  const lowerInput = normalizeQuotesKeepLength(text).toLowerCase();

  for (const item of parsed) {
    if (!item || typeof item.phrase !== 'string' || !item.phrase.trim()) continue;
    const phrase = item.phrase.trim();
    const normalizedPhrase = normalizeQuotesKeepLength(phrase).toLowerCase();
    const idx = lowerInput.indexOf(normalizedPhrase);
    if (idx === -1) continue;

    const category = VALID_CATEGORIES.has(item.category) ? item.category : 'imperative';
    const severity = item.severity === 'mild' ? 'mild' : 'strong';
    const note = typeof item.note === 'string' && item.note.trim() ? item.note.trim() : '';

    items.push({
      phrase: text.slice(idx, idx + normalizedPhrase.length),
      category,
      severity,
      note,
    });
  }

  return items;
}

export function mapPhraseItemsToSignals(items, text) {
  const signals = [];
  const lowerInput = normalizeQuotesKeepLength(text).toLowerCase();

  for (const item of items) {
    if (!item || typeof item.phrase !== 'string' || !item.phrase.trim()) continue;
    const phrase = item.phrase.trim();
    const normalizedPhrase = normalizeQuotesKeepLength(phrase).toLowerCase();
    const idx = lowerInput.indexOf(normalizedPhrase);
    if (idx === -1) continue;

    const category = VALID_CATEGORIES.has(item.category) ? item.category : 'imperative';
    const severity = item.severity === 'mild' ? 'mild' : 'strong';
    const exactPhrase = text.slice(idx, idx + normalizedPhrase.length);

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
  isDevChallengeBypassEnabled = false,
  translateRequestLog = new Map(),
  checkRateLimitFn = null,
  logRateLimitHit = noOpRateLimitLog,
  createGeminiClient = (apiKey) => new GoogleGenAI({ apiKey }),
  timeoutMs = 12_000,
  cacheTtlSeconds = DEFAULT_CACHE_TTL_SECONDS,
  maxMemoryCacheEntries = DEFAULT_MAX_MEMORY_CACHE_ENTRIES,
  cacheTimeoutMs = DEFAULT_CACHE_TIMEOUT_MS,
  logCacheError = defaultCacheErrorLog,
  now = () => Date.now(),
} = {}) {
  const memoryCache = new Map();

  function emitCacheError(op, error) {
    if (typeof logCacheError !== 'function') return;
    try {
      logCacheError(op, error);
    } catch {
      // Cache error logging must never fail the request
    }
  }

  async function readCache(cacheKey, normalizedText) {
    if (redis && typeof redis.get === 'function') {
      try {
        const cached = await raceWithCacheTimeout(() => redis.get(cacheKey), cacheTimeoutMs);
        if (cached == null) return null;
        return decryptCachedPhraseItems(cached, {
          cacheKey,
          normalizedText,
          cacheSecret: geminiApiKey,
        });
      } catch (error) {
        emitCacheError('get', error);
        return null;
      }
    }

    const entry = memoryCache.get(cacheKey);
    if (!entry) return null;
    if (entry.expiresAt <= now()) {
      memoryCache.delete(cacheKey);
      return null;
    }

    // Refresh insertion order for LRU eviction
    memoryCache.delete(cacheKey);
    memoryCache.set(cacheKey, entry);
    return entry.items;
  }

  async function writeCache(cacheKey, normalizedText, items) {
    if (redis && typeof redis.set === 'function') {
      try {
        const encrypted = encryptCachedPhraseItems(items, {
          cacheKey,
          normalizedText,
          cacheSecret: geminiApiKey,
        });
        await raceWithCacheTimeout(
          () => redis.set(cacheKey, encrypted, { ex: cacheTtlSeconds }),
          cacheTimeoutMs
        );
      } catch (error) {
        emitCacheError('set', error);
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
      expiresAt: now() + cacheTtlSeconds * 1000,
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

    const challengeResult = await verifyChallengeToken({
      req,
      redis,
      isDevChallengeBypassEnabled,
    });
    if (!challengeResult.ok) {
      return res.status(challengeResult.status).json({ error: challengeResult.error });
    }

    // Server-side guard: skip AI call for non-English or inputs where every clause is clearly declarative
    if (
      isMockTranslationMode ||
      isNonEnglishText(trimmed) ||
      hasAllPositiveDeclarativeClauses(trimmed)
    ) {
      return res.json({ signals: [] });
    }

    if (!geminiApiKey || geminiApiKey === 'PLACEHOLDER_API_KEY') {
      markBypassCacheHeader(res);
      return res.json({ signals: [] });
    }

    const normalizedText = normalizeCacheText(trimmed);
    const cacheKey = buildDemandRadarCacheKey(trimmed, geminiModelConfig, geminiApiKey);
    const cachedItems = await readCache(cacheKey, normalizedText);
    if (cachedItems !== null) {
      return res.json({ signals: mapPhraseItemsToSignals(cachedItems, text) });
    }

    const abortController = new AbortController();
    let clientClosed = false;
    const detachDisconnectListener = attachResponseDisconnectAbort(res, abortController, () => {
      clientClosed = true;
    });

    try {
      if (clientClosed) {
        return;
      }

      const ai = createGeminiClient(geminiApiKey);
      const response = await raceGeminiRequestWithTimeout(
        ai.models.generateContent({
          model: geminiModelConfig.model,
          contents: `Analyze demand signals in: "${trimmed}"`,
          config: {
            abortSignal: abortController.signal,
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
        { timeoutMs, abortController }
      );

      if (clientClosed) {
        return;
      }

      if (isGeminiResponseBlocked(response)) {
        markBypassCacheHeader(res);
        return res.json({ signals: [] });
      }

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
      if (parsed.length > 0 && validatedItems.length === 0) {
        markBypassCacheHeader(res);
        return res.json({ signals: [] });
      }

      await writeCache(cacheKey, normalizedText, validatedItems);

      if (clientClosed) {
        return;
      }

      return res.json({ signals: mapPhraseItemsToSignals(validatedItems, text) });
    } catch {
      if (clientClosed) {
        return;
      }
      // Fail gracefully so client-side syntactic signals still display without interruption
      markBypassCacheHeader(res);
      return res.json({ signals: [] });
    } finally {
      detachDisconnectListener();
    }
  };
}
