import type { Translation } from '../types';
import { ensureTranslations } from './translationUtils';
import { TranslationServiceError } from './networkErrors';

export const readNdjsonTranslationStream = async (
  body: ReadableStream<Uint8Array>,
  onSuggestion?: (suggestion: Translation, index: number) => void
): Promise<Translation[]> => {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  const streamedTranslations: Translation[] = [];
  let buffer = '';
  let sawDone = false;

  const processLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line) return;

    let frame: { type?: unknown; index?: unknown; translation?: unknown; count?: unknown; error?: unknown };
    try {
      frame = JSON.parse(line);
    } catch {
      throw new TranslationServiceError('AI translation unavailable.', 'service_unavailable');
    }

    if (frame.type === 'suggestion') {
      if (typeof frame.translation !== 'string') {
        throw new TranslationServiceError('AI translation unavailable.', 'service_unavailable');
      }
      const [normalized] = ensureTranslations([{ translation: frame.translation }]);
      if (!normalized) {
        throw new TranslationServiceError('AI translation unavailable.', 'service_unavailable');
      }
      const index = typeof frame.index === 'number' ? frame.index : streamedTranslations.length;
      streamedTranslations.push(normalized);
      onSuggestion?.(normalized, index);
      return;
    }

    if (frame.type === 'done') {
      sawDone = true;
      return;
    }

    if (frame.type === 'error') {
      const errorMessage =
        typeof frame.error === 'string' && frame.error.trim()
          ? frame.error
          : 'AI translation unavailable.';
      throw new TranslationServiceError(errorMessage, 'service_unavailable');
    }

    throw new TranslationServiceError('AI translation unavailable.', 'service_unavailable');
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }

      buffer += decoder.decode(value, { stream: true });
      let newlineIndex = buffer.indexOf('\n');
      while (newlineIndex !== -1) {
        const line = buffer.slice(0, newlineIndex);
        buffer = buffer.slice(newlineIndex + 1);
        processLine(line);
        if (sawDone) {
          break;
        }
        newlineIndex = buffer.indexOf('\n');
      }
      if (sawDone) {
        break;
      }
    }

    buffer += decoder.decode();
    if (!sawDone && buffer.trim()) {
      for (const trailingLine of buffer.split('\n')) {
        processLine(trailingLine);
        if (sawDone) {
          break;
        }
      }
    }

    if (!sawDone) {
      throw new TranslationServiceError('AI translation unavailable.', 'service_unavailable');
    }

    return streamedTranslations;
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
};
