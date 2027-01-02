import { GoogleGenAI, Type } from '@google/genai';
import {
  MAX_EXISTING_TRANSLATIONS,
  attachResponseDisconnectAbort,
  classifyGeminiFailure,
  createStreamingTranslationValidator,
  isGeminiResponseBlocked,
  raceGeminiRequestWithTimeout,
  validateGeminiResponse,
} from './geminiResponse.js';
import {
  ALLOWED_DEMAND_SIGNALS,
  ALLOWED_TONES,
  calculateAvgOutputWordCount,
  getGeminiFinishReason,
  getInputWordCountBucket,
  logGeminiCompletionEvent,
} from './geminiObservability.js';
import {
  buildLanguageCorrectionPrompt,
  buildTranslationPrompt,
  buildVariationPrompt,
  systemInstruction,
} from './translationPrompt.js';
import { resolveExpectedOutputLanguage } from './languageGuard.js';
import { verifyChallengeToken } from './challengeVerification.js';
import { checkRateLimit } from './rateLimiter.js';

const TRANSLATE_RATE_LIMIT_WINDOW_MS = 60_000;
const VARIATION_BURST_WINDOW_MS = 10_000;
const MAX_TRANSLATE_REQUESTS_PER_WINDOW = 10;
const MAX_VARIATION_REQUESTS_PER_WINDOW = 12;
const MAX_VARIATION_REQUESTS_PER_BURST = 3;

const MAX_INPUT_TEXT_LENGTH = 1000;
const MAX_TRANSLATION_ITEM_LENGTH = 1500;
const MAX_INTEREST_LENGTH = 120;
const MAX_PROMPT_EXISTING_TRANSLATIONS = 24;
const MAX_TRANSLATION_OUTPUT_TOKENS = 1200;
const MAX_LANGUAGE_MISMATCH_RETRIES = 1;
const SAFE_ERROR_MESSAGE = 'AI translation unavailable.';
const STREAM_TIMEOUT_ERROR_MESSAGE = 'Request timed out. The AI service took too long to respond.';
const USAGE_METADATA_COUNT_FIELDS = [
  'promptTokenCount',
  'candidatesTokenCount',
  'thoughtsTokenCount',
  'totalTokenCount',
  'cachedContentTokenCount',
];

function noOpRateLimitLog() {}

function defaultLogLanguageMismatchRetry(details) {
  try {
    console.warn(JSON.stringify({
      event: 'gemini_language_mismatch_retry',
      ...details,
      timestamp: new Date().toISOString(),
    }));
  } catch {
    // Retry warning logs must never fail the request.
  }
}

function createAttemptAbortController(parentSignal) {
  const controller = new AbortController();
  if (!parentSignal) {
    return { controller, detach: () => {} };
  }
  if (parentSignal.aborted) {
    controller.abort(parentSignal.reason);
    return { controller, detach: () => {} };
  }
  const onAbort = () => {
    if (!controller.signal.aborted) {
      controller.abort(parentSignal.reason);
    }
  };
  parentSignal.addEventListener('abort', onAbort, { once: true });
  return {
    controller,
    detach: () => {
      parentSignal.removeEventListener('abort', onAbort);
    },
  };
}

function mergeUsageMetadata(prev, next) {
  if (!prev && !next) return undefined;
  if (!prev) return next;
  if (!next) return prev;
  const merged = { ...prev };
  for (const field of USAGE_METADATA_COUNT_FIELDS) {
    const prevVal = prev[field];
    const nextVal = next[field];
    if (Number.isInteger(prevVal) && Number.isInteger(nextVal)) {
      merged[field] = prevVal + nextVal;
    } else if (Number.isInteger(nextVal)) {
      merged[field] = nextVal;
    }
  }
  return merged;
}

function acceptsNdjson(req) {
  const acceptHeader = typeof req.get === 'function' ? req.get('accept') : req.headers?.accept;
  if (!acceptHeader || typeof acceptHeader !== 'string') {
    return false;
  }

  return acceptHeader.split(',').some((part) => {
    const [mediaType, ...params] = part.trim().toLowerCase().split(';').map((segment) => segment.trim());
    if (mediaType !== 'application/x-ndjson') {
      return false;
    }
    const qParam = params.find((param) => /^q\s*=/.test(param));
    if (!qParam) {
      return true;
    }
    const qVal = Number.parseFloat(qParam.split('=')[1]);
    return Number.isFinite(qVal) && qVal > 0;
  });
}

function writeNdjsonFrame(res, payload) {
  if (res.destroyed || res.writableEnded) {
    return false;
  }
  res.write(`${JSON.stringify(payload)}\n`);
  return true;
}

function endNdjsonStream(res) {
  if (!res.destroyed && !res.writableEnded) {
    res.end();
  }
}

export function createGeminiTranslationHandler({
  geminiApiKey,
  geminiModelConfig,
  geminiThinkingConfig,
  redis = null,
  isMockTranslationMode = false,
  isDevChallengeBypassEnabled = false,
  buildMockTranslations,
  buildMockVariationTranslations,
  createGeminiClient = (apiKey) => new GoogleGenAI({ apiKey }),
  completionLogger = logGeminiCompletionEvent,
  revision = process.env.K_REVISION,
  translateRequestLog = new Map(),
  variationBurstRequestLog = new Map(),
  checkRateLimitFn = checkRateLimit,
  logRateLimitHit = noOpRateLimitLog,
  logLanguageMismatchRetry = defaultLogLanguageMismatchRetry,
  timeoutMs = 30_000,
  now = () => Date.now(),
} = {}) {
  function emitCompletion(details) {
    try {
      void Promise.resolve(completionLogger(details)).catch(() => {});
    } catch {
      // The request result must not depend on whether telemetry is available.
    }
  }

  return async (req, res) => {
    const {
      mode = 'translate',
      text,
      existingTranslations = [],
      tone,
      interest,
      useFewerWords,
      sourceTranslation,
      variationKind,
      demandSignals = [],
    } = req.body || {};

    if (!text || typeof text !== 'string') {
      return res.status(400).json({ error: 'Missing or invalid "text" field.' });
    }

    if (text.length > MAX_INPUT_TEXT_LENGTH) {
      return res.status(400).json({ error: 'Input text exceeds the maximum limit of 1,000 characters.' });
    }

    if (!['translate', 'moreIdeas', 'variation'].includes(mode)) {
      return res.status(400).json({ error: 'Missing or invalid "mode" field.' });
    }

    if (tone !== undefined && (typeof tone !== 'string' || !ALLOWED_TONES.has(tone))) {
      return res.status(400).json({ error: 'Missing or invalid "tone" field.' });
    }

    const normalizedInterest = typeof interest === 'string' ? interest.trim() : '';
    if (normalizedInterest.length > MAX_INTEREST_LENGTH) {
      return res.status(400).json({ error: 'Interest exceeds the maximum limit of 120 characters.' });
    }

    if (tone === 'Interest Based' && !normalizedInterest) {
      return res.status(400).json({ error: 'Interest Based ideas need an entered interest.' });
    }

    if (
      !Array.isArray(existingTranslations) ||
      existingTranslations.length > MAX_EXISTING_TRANSLATIONS ||
      existingTranslations.some(
        (item) => !item || typeof item.translation !== 'string' || item.translation.length > MAX_TRANSLATION_ITEM_LENGTH
      )
    ) {
      return res.status(400).json({ error: 'Missing or invalid "existingTranslations" field.' });
    }

    if (mode === 'variation') {
      if (
        !sourceTranslation ||
        typeof sourceTranslation.translation !== 'string' ||
        sourceTranslation.translation.length > MAX_TRANSLATION_ITEM_LENGTH
      ) {
        return res.status(400).json({ error: 'Missing or invalid source translation.' });
      }
      if (!['similar', 'shorter', 'longer', 'warmer', 'more_straightforward', 'more_playful'].includes(variationKind)) {
        return res.status(400).json({ error: 'Missing or invalid variation kind.' });
      }
    }

    const sanitizedDemandSignals = Array.isArray(demandSignals)
      ? [...new Set(demandSignals.filter((sig) => typeof sig === 'string' && ALLOWED_DEMAND_SIGNALS.has(sig)))].slice(0, 6)
      : [];

    // Check rate limits BEFORE verifying/consuming Redis challenge tokens
    const clientIp = req.ip;
    if (mode === 'variation') {
      const variationLimit = checkRateLimitFn(
        translateRequestLog,
        `${clientIp}:variation`,
        MAX_VARIATION_REQUESTS_PER_WINDOW,
        TRANSLATE_RATE_LIMIT_WINDOW_MS,
      );
      if (variationLimit.limited) {
        logRateLimitHit('/api/translate', variationLimit.wait, {
          mode,
          variation_kind: variationKind,
          window_ms: TRANSLATE_RATE_LIMIT_WINDOW_MS,
          max_requests_per_window: MAX_VARIATION_REQUESTS_PER_WINDOW,
        });
        return res.status(429).json({ error: `A lot of versions were tried quickly. Another try will be ready in ${variationLimit.wait} seconds.` });
      }

      const variationBurstLimit = checkRateLimitFn(
        variationBurstRequestLog,
        clientIp,
        MAX_VARIATION_REQUESTS_PER_BURST,
        VARIATION_BURST_WINDOW_MS,
      );
      if (variationBurstLimit.limited) {
        logRateLimitHit('/api/translate', variationBurstLimit.wait, {
          mode,
          variation_kind: variationKind,
          window_ms: VARIATION_BURST_WINDOW_MS,
          max_requests_per_window: MAX_VARIATION_REQUESTS_PER_BURST,
        });
        return res.status(429).json({ error: `A lot of versions were tried quickly. Another try will be ready in ${variationBurstLimit.wait} seconds.` });
      }
    } else {
      const limit = checkRateLimitFn(
        translateRequestLog,
        `${clientIp}:translate`,
        MAX_TRANSLATE_REQUESTS_PER_WINDOW,
        TRANSLATE_RATE_LIMIT_WINDOW_MS,
      );
      if (limit.limited) {
        logRateLimitHit('/api/translate', limit.wait, {
          mode,
          window_ms: TRANSLATE_RATE_LIMIT_WINDOW_MS,
          max_requests_per_window: MAX_TRANSLATE_REQUESTS_PER_WINDOW,
        });
        return res.status(429).json({ error: `Rate limit reached. Please wait ${limit.wait} seconds before trying again.` });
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

    if (isMockTranslationMode) {
      if (mode === 'variation') {
        return res.json(buildMockVariationTranslations(sourceTranslation.translation, variationKind, text));
      }
      return res.json(buildMockTranslations(text, tone, normalizedInterest, useFewerWords, existingTranslations));
    }

    if (!geminiApiKey) {
      return res.status(500).json({ error: 'AI translation unavailable.' });
    }

    const basePrompt = mode === 'variation'
      ? buildVariationPrompt({
        text,
        sourceTranslation: sourceTranslation.translation,
        variationKind,
        tone,
        interest: normalizedInterest,
        useFewerWords,
        demandSignals: sanitizedDemandSignals,
      })
      : buildTranslationPrompt({
        text,
        existingTranslations: existingTranslations.slice(-MAX_PROMPT_EXISTING_TRANSLATIONS),
        tone,
        interest: normalizedInterest,
        useFewerWords,
        demandSignals: sanitizedDemandSignals,
      });

    const effectiveTone = tone ?? 'Default';
    const completionMetadata = {
      tone: effectiveTone,
      useFewerWords: Boolean(useFewerWords),
      hasInterest: effectiveTone === 'Interest Based' && Boolean(normalizedInterest),
      demandSignals: sanitizedDemandSignals,
      inputWordCountBucket: getInputWordCountBucket(text),
    };

    const expectedLanguage = resolveExpectedOutputLanguage({
      mode,
      text,
      sourceTranslation: sourceTranslation?.translation,
    });
    const emitLanguageMismatchRetry = (attempt) => {
      try {
        logLanguageMismatchRetry({
          revision: revision ?? null,
          config_id: geminiModelConfig?.id ?? null,
          model: geminiModelConfig?.model ?? null,
          mode,
          tone: effectiveTone,
          has_interest: completionMetadata.hasInterest,
          expected_language: expectedLanguage,
          attempt: attempt + 1,
        });
      } catch {
        // Retry warning logs must never fail the request.
      }
    };

    const requestAbortController = new AbortController();
    const buildGeminiRequest = (prompt, abortSignal) => ({
      model: geminiModelConfig.model,
      contents: prompt,
      config: {
        abortSignal,
        thinkingConfig: geminiThinkingConfig,
        systemInstruction,
        maxOutputTokens: MAX_TRANSLATION_OUTPUT_TOKENS,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: { translation: { type: Type.STRING } },
            required: ['translation'],
          },
        },
      },
    });

    if (acceptsNdjson(req)) {
      if ((res?.destroyed || res?.closed) && !res?.writableEnded) {
        return;
      }

      let ai;
      try {
        ai = createGeminiClient(geminiApiKey);
      } catch {
        return res.status(500).json({ error: SAFE_ERROR_MESSAGE });
      }

      res.status(200);
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('X-Accel-Buffering', 'no');
      if (typeof res.flushHeaders === 'function') {
        res.flushHeaders();
      }

      const requestStartedAt = now();
      let firstSuggestionMs = null;
      let telemetryEmitted = false;
      const emitCompletionOnce = (details) => {
        if (telemetryEmitted) return;
        telemetryEmitted = true;
        emitCompletion({
          revision,
          config: geminiModelConfig,
          mode,
          variationKind,
          ...completionMetadata,
          firstSuggestionMs,
          ...details,
        });
      };

      let timedOut = false;
      let clientClosed = false;
      let resolveClientClosed;
      const clientClosedPromise = new Promise((resolve) => {
        resolveClientClosed = resolve;
      });
      const detachDisconnectListener = attachResponseDisconnectAbort(res, requestAbortController, () => {
        clientClosed = true;
        resolveClientClosed({ clientClosed: true });
      });
      if (clientClosed) {
        detachDisconnectListener();
        return;
      }

      let timeoutId;
      const timeoutPromise = new Promise((_, reject) => {
        timeoutId = setTimeout(() => {
          timedOut = true;
          const timeoutError = new Error(STREAM_TIMEOUT_ERROR_MESSAGE);
          reject(timeoutError);
          if (!requestAbortController.signal.aborted) {
            requestAbortController.abort(timeoutError);
          }
        }, timeoutMs);
      });
      // Prevent unhandled rejection if timeout fires after stream settles
      timeoutPromise.catch(() => {});

      let sentAnySuggestion = false;
      let cumulativeUsageMetadata;
      let lastFinishReason;

      const emitStreamError = (outcome) => {
        emitCompletionOnce({
          outcome,
          avgOutputWordCount: null,
          durationMs: Math.max(0, now() - requestStartedAt),
          usageMetadata: cumulativeUsageMetadata,
          suggestionCount: 0,
          finishReason: lastFinishReason,
        });
        writeNdjsonFrame(res, { type: 'error', error: SAFE_ERROR_MESSAGE });
        endNdjsonStream(res);
      };

      try {
        for (let attempt = 0; attempt <= MAX_LANGUAGE_MISMATCH_RETRIES; attempt += 1) {
          const prompt = attempt === 0
            ? basePrompt
            : buildLanguageCorrectionPrompt(basePrompt, { expectedLanguage, text });
          const validator = createStreamingTranslationValidator({
            mode,
            existingTranslations,
            sourceTranslation,
            expectedLanguage,
            inputText: text,
            interest: normalizedInterest,
          });
          const { controller: attemptAbortController, detach: detachAttemptAbort } =
            createAttemptAbortController(requestAbortController.signal);
          let attemptIterator = null;
          let attemptStreamDone = false;
          let attemptUsageMetadata;
          let attemptUsageMerged = false;
          let shouldRetry = false;
          const commitAttemptUsage = () => {
            if (!attemptUsageMerged) {
              attemptUsageMerged = true;
              cumulativeUsageMetadata = mergeUsageMetadata(cumulativeUsageMetadata, attemptUsageMetadata);
            }
          };

          try {
            const streamPromise = Promise.resolve().then(() =>
              ai.models.generateContentStream(buildGeminiRequest(prompt, attemptAbortController.signal))
            );
            streamPromise.catch(() => {});

            const streamOrClosed = await Promise.race([
              streamPromise,
              timeoutPromise,
              clientClosedPromise,
            ]);

            if (clientClosed || (streamOrClosed && streamOrClosed.clientClosed)) {
              commitAttemptUsage();
              emitCompletionOnce({
                outcome: 'client_aborted',
                avgOutputWordCount: null,
                durationMs: Math.max(0, now() - requestStartedAt),
                usageMetadata: cumulativeUsageMetadata,
                suggestionCount: 0,
                finishReason: lastFinishReason,
              });
              return;
            }

            const stream = streamOrClosed;
            if (!stream || typeof stream[Symbol.asyncIterator] !== 'function') {
              throw new Error('Streaming response is not async iterable.');
            }

            attemptIterator = stream[Symbol.asyncIterator]();

            while (!clientClosed && !timedOut) {
              const nextPromise = Promise.resolve().then(() => attemptIterator.next());
              nextPromise.catch(() => {});

              const nextStep = await Promise.race([
                nextPromise,
                timeoutPromise,
                clientClosedPromise,
              ]);

              if (clientClosed || (nextStep && nextStep.clientClosed)) {
                commitAttemptUsage();
                emitCompletionOnce({
                  outcome: 'client_aborted',
                  avgOutputWordCount: null,
                  durationMs: Math.max(0, now() - requestStartedAt),
                  usageMetadata: cumulativeUsageMetadata,
                  suggestionCount: 0,
                  finishReason: lastFinishReason,
                });
                return;
              }

              if (nextStep.done) {
                attemptStreamDone = true;
                break;
              }

              const chunk = nextStep.value;
              if (chunk?.usageMetadata) {
                attemptUsageMetadata = chunk.usageMetadata;
              }
              const chunkFinishReason = getGeminiFinishReason(chunk);
              if (chunkFinishReason) {
                lastFinishReason = chunkFinishReason;
              }

              if (isGeminiResponseBlocked(chunk)) {
                commitAttemptUsage();
                emitStreamError('blocked_response');
                return;
              }

              const chunkText = typeof chunk?.text === 'string' ? chunk.text : '';
              if (chunkText) {
                const feedResult = validator.feed(chunkText);
                if (!feedResult.ok) {
                  if (
                    feedResult.code === 'language_mismatch' &&
                    !sentAnySuggestion &&
                    attempt < MAX_LANGUAGE_MISMATCH_RETRIES &&
                    !clientClosed &&
                    !timedOut
                  ) {
                    emitLanguageMismatchRetry(attempt);
                    shouldRetry = true;
                    break;
                  }
                  commitAttemptUsage();
                  emitStreamError(feedResult.code);
                  return;
                }

                for (const item of feedResult.suggestions) {
                  if (firstSuggestionMs === null) {
                    firstSuggestionMs = Math.max(0, now() - requestStartedAt);
                  }
                  if (!writeNdjsonFrame(res, {
                    type: 'suggestion',
                    index: item.index,
                    translation: item.translation,
                  })) {
                    clientClosed = true;
                    if (!requestAbortController.signal.aborted) {
                      const abortError = new Error('Client disconnected.');
                      abortError.name = 'AbortError';
                      requestAbortController.abort(abortError);
                    }
                    break;
                  }
                  sentAnySuggestion = true;
                }
              }
            }

            if (!shouldRetry) {
              commitAttemptUsage();
              if (clientClosed) {
                emitCompletionOnce({
                  outcome: 'client_aborted',
                  avgOutputWordCount: null,
                  durationMs: Math.max(0, now() - requestStartedAt),
                  usageMetadata: cumulativeUsageMetadata,
                  suggestionCount: 0,
                  finishReason: lastFinishReason,
                });
                return;
              }
              if (timedOut) {
                emitStreamError('timeout');
                return;
              }

              const finalValidation = validator.finalize();
              if (!finalValidation.ok) {
                emitStreamError(finalValidation.code);
                return;
              }

              emitCompletionOnce({
                outcome: finalValidation.code,
                avgOutputWordCount: calculateAvgOutputWordCount(finalValidation.suggestions),
                durationMs: Math.max(0, now() - requestStartedAt),
                usageMetadata: cumulativeUsageMetadata,
                suggestionCount: finalValidation.suggestions.length,
                finishReason: lastFinishReason,
              });
              writeNdjsonFrame(res, { type: 'done', count: finalValidation.suggestions.length });
              endNdjsonStream(res);
              return;
            }
          } finally {
            detachAttemptAbort();
            commitAttemptUsage();
            if (!attemptStreamDone && !attemptAbortController.signal.aborted) {
              const abortError = new Error('Stream exited early.');
              abortError.name = 'AbortError';
              attemptAbortController.abort(abortError);
            }
            if (attemptIterator && !attemptStreamDone && typeof attemptIterator.return === 'function') {
              void Promise.resolve().then(() => attemptIterator.return()).catch(() => {});
            }
          }

          if (clientClosed) {
            emitCompletionOnce({
              outcome: 'client_aborted',
              avgOutputWordCount: null,
              durationMs: Math.max(0, now() - requestStartedAt),
              usageMetadata: cumulativeUsageMetadata,
              suggestionCount: 0,
              finishReason: lastFinishReason,
            });
            return;
          }
          if (timedOut) {
            emitStreamError('timeout');
            return;
          }
        }
        return;
      } catch (error) {
        if (clientClosed) {
          emitCompletionOnce({
            outcome: 'client_aborted',
            avgOutputWordCount: null,
            durationMs: Math.max(0, now() - requestStartedAt),
            usageMetadata: cumulativeUsageMetadata,
            suggestionCount: 0,
            finishReason: lastFinishReason,
          });
          return;
        }
        emitStreamError(classifyGeminiFailure(error));
        return;
      } finally {
        clearTimeout(timeoutId);
        detachDisconnectListener();
      }
    }

    let requestStartedAt = null;
    let clientClosed = false;
    let cumulativeUsageMetadata;
    const detachDisconnectListener = attachResponseDisconnectAbort(res, requestAbortController, () => {
      clientClosed = true;
    });
    try {
      if (clientClosed) {
        return;
      }
      const ai = createGeminiClient(geminiApiKey);
      requestStartedAt = now();
      const deadline = requestStartedAt + timeoutMs;

      for (let attempt = 0; attempt <= MAX_LANGUAGE_MISMATCH_RETRIES; attempt += 1) {
        const remainingTimeoutMs = attempt === 0 ? timeoutMs : deadline - now();
        if (remainingTimeoutMs <= 0) {
          throw new Error(STREAM_TIMEOUT_ERROR_MESSAGE);
        }

        const prompt = attempt === 0
          ? basePrompt
          : buildLanguageCorrectionPrompt(basePrompt, { expectedLanguage, text });
        const { controller: attemptAbortController, detach: detachAttemptAbort } =
          createAttemptAbortController(requestAbortController.signal);
        let response;
        try {
          response = await raceGeminiRequestWithTimeout(
            ai.models.generateContent(buildGeminiRequest(prompt, attemptAbortController.signal)),
            { timeoutMs: remainingTimeoutMs, abortController: attemptAbortController }
          );
        } finally {
          detachAttemptAbort();
        }

        cumulativeUsageMetadata = mergeUsageMetadata(cumulativeUsageMetadata, response?.usageMetadata);
        const finishReason = getGeminiFinishReason(response);

        if (clientClosed) {
          emitCompletion({
            outcome: 'client_aborted',
            revision,
            config: geminiModelConfig,
            mode,
            variationKind,
            ...completionMetadata,
            avgOutputWordCount: null,
            durationMs: Math.max(0, now() - requestStartedAt),
            usageMetadata: cumulativeUsageMetadata,
            suggestionCount: 0,
            finishReason,
          });
          return;
        }

        const blocked = isGeminiResponseBlocked(response);
        const validation = validateGeminiResponse({
          responseText: blocked ? '' : response.text,
          mode,
          existingTranslations,
          sourceTranslation,
          blocked,
          expectedLanguage,
          inputText: text,
          interest: normalizedInterest,
        });

        if (
          !validation.ok &&
          validation.code === 'language_mismatch' &&
          attempt < MAX_LANGUAGE_MISMATCH_RETRIES &&
          !clientClosed
        ) {
          emitLanguageMismatchRetry(attempt);
          continue;
        }

        const durationMs = now() - requestStartedAt;
        if (!validation.ok) {
          emitCompletion({
            outcome: validation.code,
            revision,
            config: geminiModelConfig,
            mode,
            variationKind,
            ...completionMetadata,
            avgOutputWordCount: null,
            durationMs,
            usageMetadata: cumulativeUsageMetadata,
            suggestionCount: 0,
            finishReason,
          });
          return res.status(500).json({ error: SAFE_ERROR_MESSAGE });
        }

        emitCompletion({
          outcome: validation.code,
          revision,
          config: geminiModelConfig,
          mode,
          variationKind,
          ...completionMetadata,
          avgOutputWordCount: calculateAvgOutputWordCount(validation.suggestions),
          durationMs,
          usageMetadata: cumulativeUsageMetadata,
          suggestionCount: validation.suggestions.length,
          finishReason,
        });
        return res.json(validation.suggestions);
      }
    } catch (error) {
      if (clientClosed) {
        if (requestStartedAt !== null) {
          emitCompletion({
            outcome: 'client_aborted',
            revision,
            config: geminiModelConfig,
            mode,
            variationKind,
            ...completionMetadata,
            avgOutputWordCount: null,
            durationMs: Math.max(0, now() - requestStartedAt),
            usageMetadata: cumulativeUsageMetadata,
            suggestionCount: 0,
          });
        }
        return;
      }
      if (requestStartedAt !== null) {
        emitCompletion({
          outcome: classifyGeminiFailure(error),
          revision,
          config: geminiModelConfig,
          mode,
          variationKind,
          ...completionMetadata,
          avgOutputWordCount: null,
          durationMs: now() - requestStartedAt,
          usageMetadata: cumulativeUsageMetadata,
          suggestionCount: 0,
        });
      }
      return res.status(500).json({ error: SAFE_ERROR_MESSAGE });
    } finally {
      detachDisconnectListener();
    }
  };
}
