import { isOutputLanguageMismatch } from './languageGuard.js';

const JSON_FENCE_PATTERN = /^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i;
export const MAX_EXISTING_TRANSLATIONS = 60;
const CONTENT_BLOCKING_FINISH_REASONS = new Set([
    'SAFETY',
    'RECITATION',
    'BLOCKLIST',
    'PROHIBITED_CONTENT',
    'SPII',
    'IMAGE_SAFETY',
    'IMAGE_PROHIBITED_CONTENT',
    'IMAGE_RECITATION',
]);

function normalizeForComparison(value) {
    const collapsed = value.trim().replace(/\s+/g, ' ').toLowerCase();
    const withoutTrailingPunctuation = collapsed.replace(/[.!?]+$/g, '').trimEnd();
    return withoutTrailingPunctuation || collapsed;
}

function getTranslationText(item) {
    return item && typeof item.translation === 'string' ? item.translation : null;
}

function failure(code) {
    return { ok: false, code };
}

function parseResponseText(responseText) {
    const trimmed = typeof responseText === 'string' ? responseText.trim() : '';
    if (!trimmed) {
        return { ok: false, code: 'empty_response' };
    }

    const fenced = trimmed.match(JSON_FENCE_PATTERN);
    const jsonText = fenced ? fenced[1].trim() : trimmed;

    try {
        return { ok: true, value: JSON.parse(jsonText) };
    } catch {
        return { ok: false, code: 'json_parse_failure' };
    }
}

function isValidMode(mode) {
    return mode === 'translate' || mode === 'moreIdeas' || mode === 'variation';
}

function getBlockedResponse(response) {
    if (response?.promptFeedback?.blockReason) {
        return true;
    }

    return response?.candidates?.some((candidate) => {
        const finishReason = typeof candidate?.finishReason === 'string'
            ? candidate.finishReason.trim().toUpperCase()
            : '';
        return CONTENT_BLOCKING_FINISH_REASONS.has(finishReason);
    }) ?? false;
}

export function classifyGeminiFailure(error) {
    const message = error instanceof Error ? error.message : String(error ?? '');
    if (error?.name === 'AbortError' || /\b(timeout|timed out)\b/i.test(message)) {
        return 'timeout';
    }

    return 'api_error';
}

export function isGeminiResponseBlocked(response) {
    return getBlockedResponse(response);
}

function createAbortError(message = 'Request aborted.') {
    const error = new Error(message);
    error.name = 'AbortError';
    return error;
}

export function attachResponseDisconnectAbort(res, abortController, onDisconnect) {
    let triggered = false;
    const handleClose = () => {
        if (triggered || res?.writableEnded) {
            return;
        }
        triggered = true;
        onDisconnect?.();
        if (abortController && !abortController.signal?.aborted) {
            abortController.abort(createAbortError('Client disconnected.'));
        }
    };

    if ((res?.destroyed || res?.closed) && !res?.writableEnded) {
        handleClose();
        return () => {};
    }

    if (typeof res?.on !== 'function') {
        return () => {};
    }

    res.on('close', handleClose);
    return () => {
        if (typeof res?.off === 'function') {
            res.off('close', handleClose);
        } else if (typeof res?.removeListener === 'function') {
            res.removeListener('close', handleClose);
        }
    };
}

export function raceGeminiRequestWithTimeout(request, {
    timeoutMs,
    abortController,
    setTimeoutFn = setTimeout,
    clearTimeoutFn = clearTimeout,
} = {}) {
    const requestPromise = Promise.resolve(request);
    // Absorb late rejections (e.g. AbortError after timeout/disconnect already won the race)
    requestPromise.catch(() => {});

    const signal = abortController?.signal;
    if (signal?.aborted) {
        return Promise.reject(signal.reason ?? createAbortError());
    }

    let timeoutId;
    const timeoutPromise = new Promise((_, reject) => {
        timeoutId = setTimeoutFn(
            () => {
                const timeoutError = new Error('Request timed out. The AI service took too long to respond.');
                reject(timeoutError);
                if (abortController && !abortController.signal?.aborted) {
                    abortController.abort(timeoutError);
                }
            },
            timeoutMs,
        );
    });

    const racers = [requestPromise, timeoutPromise];
    let handleAbort;
    if (signal && typeof signal.addEventListener === 'function') {
        const abortPromise = new Promise((_, reject) => {
            handleAbort = () => {
                reject(signal.reason ?? createAbortError());
            };
            signal.addEventListener('abort', handleAbort, { once: true });
        });
        racers.push(abortPromise);
    }

    return Promise.race(racers).finally(() => {
        clearTimeoutFn(timeoutId);
        if (signal && handleAbort && typeof signal.removeEventListener === 'function') {
            signal.removeEventListener('abort', handleAbort);
        }
    });
}

export function validateGeminiResponse({
    responseText,
    mode,
    existingTranslations = [],
    sourceTranslation,
    blocked = false,
    expectedLanguage = null,
    inputText = '',
    interest = '',
} = {}) {
    if (blocked) {
        return failure('blocked_response');
    }

    if (!isValidMode(mode)) {
        return failure('schema_failure');
    }

    const parsed = parseResponseText(responseText);
    if (!parsed.ok) {
        return parsed;
    }

    if (!Array.isArray(parsed.value)) {
        return failure('schema_failure');
    }

    const translations = [];
    for (const item of parsed.value) {
        const translation = getTranslationText(item);
        if (translation === null || !translation.trim()) {
            return failure('schema_failure');
        }
        translations.push({ translation: translation.trim() });
    }

    const excluded = new Set();
    if (mode === 'variation') {
        const source = getTranslationText(sourceTranslation);
        if (source === null || !source.trim()) {
            return failure('schema_failure');
        }
        excluded.add(normalizeForComparison(source));
    } else {
        const dedupeHistory = Array.isArray(existingTranslations)
            ? existingTranslations.slice(-MAX_EXISTING_TRANSLATIONS)
            : [];
        for (const item of dedupeHistory) {
            const translation = getTranslationText(item);
            if (translation && translation.trim()) {
                excluded.add(normalizeForComparison(translation));
            }
        }
    }

    const suggestions = [];
    for (const item of translations) {
        const key = normalizeForComparison(item.translation);
        if (excluded.has(key)) {
            continue;
        }
        if (
            expectedLanguage &&
            isOutputLanguageMismatch(item.translation, { expectedLanguage, inputText, interest })
        ) {
            return failure('language_mismatch');
        }
        excluded.add(key);
        suggestions.push(item);
    }

    if (mode === 'moreIdeas') {
        const trimmedSuggestions = suggestions.slice(0, 4);
        if (trimmedSuggestions.length === 0) {
            return failure('output_count_failure');
        }
        const code = trimmedSuggestions.length < 3 ? 'partial_success' : 'success';
        return { ok: true, code, suggestions: trimmedSuggestions };
    }

    const hasExpectedCount = mode === 'variation'
        ? suggestions.length === 2
        : suggestions.length >= 3 && suggestions.length <= 4;
    if (!hasExpectedCount) {
        return failure('output_count_failure');
    }

    return { ok: true, code: 'success', suggestions };
}

function isJsonWhitespace(ch) {
    return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
}

function isJsonValueStart(ch) {
    return ch === '{' || ch === '"' || ch === '-' || ch === 't' || ch === 'f' || ch === 'n' || (ch >= '0' && ch <= '9');
}

function buildExcludedSet({ mode, existingTranslations = [], sourceTranslation }) {
    const excluded = new Set();
    if (mode === 'variation') {
        const source = getTranslationText(sourceTranslation);
        if (source === null || !source.trim()) {
            return { ok: false, code: 'schema_failure' };
        }
        excluded.add(normalizeForComparison(source));
        return { ok: true, excluded };
    }

    const dedupeHistory = Array.isArray(existingTranslations)
        ? existingTranslations.slice(-MAX_EXISTING_TRANSLATIONS)
        : [];
    for (const item of dedupeHistory) {
        const translation = getTranslationText(item);
        if (translation && translation.trim()) {
            excluded.add(normalizeForComparison(translation));
        }
    }
    return { ok: true, excluded };
}

export function createIncrementalTranslationParser() {
    let rawText = '';
    let phase = 'before_array';
    let prefixBuf = '';
    let suffixBuf = '';
    let hasOpeningFence = false;
    let objectBuf = '';
    let braceDepth = 0;
    let inString = false;
    let escapeNext = false;
    let failureCode = null;
    let drainingNonArray = false;

    function processChar(ch, items) {
        if (phase === 'failed') {
            return false;
        }

        if (phase === 'draining_non_array') {
            return true;
        }

        if (phase === 'before_array') {
            prefixBuf += ch;
            const trimmed = prefixBuf.trimStart();
            if (!trimmed) {
                return true;
            }
            if (trimmed[0] === '[') {
                phase = 'in_array_expect_item_or_end';
                return true;
            }
            if (trimmed[0] === '`') {
                if ('```json'.startsWith(trimmed.toLowerCase()) || /^```(?:json)?[ \t\r\n]*$/i.test(trimmed)) {
                    return true;
                }
                const fenceMatch = /^```(?:json)?\s*\n?\s*\[/i.exec(trimmed);
                if (fenceMatch) {
                    hasOpeningFence = true;
                    phase = 'in_array_expect_item_or_end';
                    return true;
                }
                const fenceNonArrayMatch = /^```(?:json)?\s*\n?\s*([^\s`])/i.exec(trimmed);
                if (fenceNonArrayMatch) {
                    hasOpeningFence = true;
                    if (isJsonValueStart(fenceNonArrayMatch[1])) {
                        drainingNonArray = true;
                        phase = 'draining_non_array';
                        return true;
                    }
                    failureCode = 'json_parse_failure';
                    phase = 'failed';
                    return false;
                }
                failureCode = 'json_parse_failure';
                phase = 'failed';
                return false;
            }
            if (isJsonValueStart(trimmed[0])) {
                drainingNonArray = true;
                phase = 'draining_non_array';
                return true;
            }
            failureCode = 'json_parse_failure';
            phase = 'failed';
            return false;
        }

        if (phase === 'in_array_expect_item_or_end' || phase === 'in_array_expect_item') {
            if (isJsonWhitespace(ch)) {
                return true;
            }
            if (ch === ']' && phase === 'in_array_expect_item_or_end') {
                phase = 'after_array';
                return true;
            }
            if (ch === '{') {
                phase = 'in_object';
                objectBuf = '{';
                braceDepth = 1;
                inString = false;
                escapeNext = false;
                return true;
            }
            if (isJsonValueStart(ch) || ch === '[') {
                drainingNonArray = true;
                phase = 'draining_non_array';
                return true;
            }
            failureCode = 'json_parse_failure';
            phase = 'failed';
            return false;
        }

        if (phase === 'in_object') {
            objectBuf += ch;
            if (inString) {
                if (escapeNext) {
                    escapeNext = false;
                } else if (ch === '\\') {
                    escapeNext = true;
                } else if (ch === '"') {
                    inString = false;
                }
                return true;
            }
            if (ch === '"') {
                inString = true;
                return true;
            }
            if (ch === '{') {
                braceDepth += 1;
                return true;
            }
            if (ch === '}') {
                braceDepth -= 1;
                if (braceDepth === 0) {
                    let parsed;
                    try {
                        parsed = JSON.parse(objectBuf);
                    } catch {
                        failureCode = 'json_parse_failure';
                        phase = 'failed';
                        return false;
                    }
                    objectBuf = '';
                    items.push(parsed);
                    phase = 'in_array_expect_comma_or_end';
                }
                return true;
            }
            return true;
        }

        if (phase === 'in_array_expect_comma_or_end') {
            if (isJsonWhitespace(ch)) {
                return true;
            }
            if (ch === ',') {
                phase = 'in_array_expect_item';
                return true;
            }
            if (ch === ']') {
                phase = 'after_array';
                return true;
            }
            failureCode = 'json_parse_failure';
            phase = 'failed';
            return false;
        }

        if (phase === 'after_array') {
            suffixBuf += ch;
            const trimmedSuffix = suffixBuf.trim();
            if (!trimmedSuffix) {
                return true;
            }
            if (hasOpeningFence && ('```'.startsWith(trimmedSuffix) || trimmedSuffix === '```')) {
                return true;
            }
            failureCode = 'json_parse_failure';
            phase = 'failed';
            return false;
        }

        return false;
    }

    return {
        feed(chunk) {
            if (phase === 'failed') {
                return failure(failureCode || 'json_parse_failure');
            }
            if (typeof chunk !== 'string' || chunk.length === 0) {
                return { ok: true, items: [] };
            }
            rawText += chunk;
            const items = [];
            for (let i = 0; i < chunk.length; i += 1) {
                if (!processChar(chunk[i], items)) {
                    return failure(failureCode || 'json_parse_failure');
                }
            }
            return { ok: true, items };
        },
        finalize() {
            if (!rawText.trim()) {
                return failure('empty_response');
            }
            if (phase === 'failed') {
                return failure(failureCode || 'json_parse_failure');
            }
            if (drainingNonArray) {
                const parsed = parseResponseText(rawText);
                if (!parsed.ok) {
                    return parsed;
                }
                return failure('schema_failure');
            }
            if (phase !== 'after_array') {
                return failure('json_parse_failure');
            }
            if (hasOpeningFence) {
                const trimmedSuffix = suffixBuf.trim();
                if (trimmedSuffix !== '' && trimmedSuffix !== '```') {
                    return failure('json_parse_failure');
                }
            }
            return { ok: true };
        },
    };
}

export function createStreamingTranslationValidator({
    mode,
    existingTranslations = [],
    sourceTranslation,
    expectedLanguage = null,
    inputText = '',
    interest = '',
} = {}) {
    if (!isValidMode(mode)) {
        return {
            feed: () => failure('schema_failure'),
            finalize: () => failure('schema_failure'),
            getAcceptedSuggestions: () => [],
        };
    }

    const excludedResult = buildExcludedSet({ mode, existingTranslations, sourceTranslation });
    if (!excludedResult.ok) {
        return {
            feed: () => excludedResult,
            finalize: () => excludedResult,
            getAcceptedSuggestions: () => [],
        };
    }

    const excluded = excludedResult.excluded;
    const parser = createIncrementalTranslationParser();
    const acceptedSuggestions = [];
    let failedResult = null;
    const maxAllowed = mode === 'variation' ? 2 : 4;

    return {
        feed(chunk) {
            if (failedResult) {
                return failedResult;
            }
            const parsed = parser.feed(chunk);
            if (!parsed.ok) {
                failedResult = parsed;
                return failedResult;
            }

            const newSuggestions = [];
            for (const item of parsed.items) {
                const translation = getTranslationText(item);
                if (translation === null || !translation.trim()) {
                    failedResult = failure('schema_failure');
                    return failedResult;
                }
                const trimmed = translation.trim();
                const key = normalizeForComparison(trimmed);
                if (excluded.has(key)) {
                    continue;
                }
                if (
                    expectedLanguage &&
                    isOutputLanguageMismatch(trimmed, { expectedLanguage, inputText, interest })
                ) {
                    failedResult = failure('language_mismatch');
                    return failedResult;
                }
                excluded.add(key);

                if (acceptedSuggestions.length >= maxAllowed) {
                    if (mode === 'moreIdeas') {
                        // More Ideas trims >4 unique suggestions to the first 4
                        continue;
                    }
                    failedResult = failure('output_count_failure');
                    return failedResult;
                }

                const suggestion = { translation: trimmed };
                const index = acceptedSuggestions.length;
                acceptedSuggestions.push(suggestion);
                newSuggestions.push({ index, translation: trimmed });
            }

            return { ok: true, suggestions: newSuggestions };
        },
        finalize() {
            if (failedResult) {
                return failedResult;
            }
            const closed = parser.finalize();
            if (!closed.ok) {
                failedResult = closed;
                return failedResult;
            }

            if (mode === 'moreIdeas') {
                if (acceptedSuggestions.length === 0) {
                    failedResult = failure('output_count_failure');
                    return failedResult;
                }
                const code = acceptedSuggestions.length < 3 ? 'partial_success' : 'success';
                return { ok: true, code, suggestions: acceptedSuggestions };
            }

            const hasExpectedCount = mode === 'variation'
                ? acceptedSuggestions.length === 2
                : acceptedSuggestions.length >= 3 && acceptedSuggestions.length <= 4;
            if (!hasExpectedCount) {
                failedResult = failure('output_count_failure');
                return failedResult;
            }

            return { ok: true, code: 'success', suggestions: acceptedSuggestions };
        },
        getAcceptedSuggestions() {
            return acceptedSuggestions;
        },
    };
}
