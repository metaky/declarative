import type {
  ActiveRunSnapshot,
  Translation,
  TranslationBatchOrigin,
  VariationCache,
  VariationHistoryMap,
  VariationKind,
  VariationPanelState,
} from '../types';
import { TONE_DEFINITIONS } from '../constants/tones';
import {
  normalizeDemandIgnoreKey,
  type DemandCategory,
  type DemandSeverity,
  type DemandSignal,
} from './demandRadar';
import type { PreviousSubmission } from './rephraseTelemetry';
import { cloneTranslations, ensureTranslations, isTranslationBatchOrigin } from './translationUtils';

export const TRANSLATOR_SESSION_STORAGE_KEY = 'translatorWorkspaceState';
export const TRANSLATOR_SESSION_STORAGE_VERSION = 1;

export const VALID_TONE_NAMES = new Set<string>(TONE_DEFINITIONS.map((tone) => tone.name));

const VALID_VARIATION_KINDS = new Set<VariationKind>([
  'similar',
  'shorter',
  'longer',
  'warmer',
  'more_straightforward',
  'more_playful',
]);

const VALID_DEMAND_CATEGORIES = new Set<DemandCategory>([
  'imperative',
  'urgency',
  'absolute',
  'threat',
  'negative',
  'rhetorical',
]);

const VALID_DEMAND_SEVERITIES = new Set<DemandSeverity>(['mild', 'strong']);

const DISALLOWED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const MAX_INPUT_LENGTH = 1000;
const MAX_INTEREST_LENGTH = 120;
const MAX_AI_SIGNAL_TEXT_ENTRIES = 50;
const MAX_IGNORED_KEYS = 200;

export interface TranslatorSessionState {
  inputValue: string;
  translations: Translation[];
  tone: string;
  interest: string;
  useFewerWords: boolean;
  activeRunSnapshot: ActiveRunSnapshot | null;
  previousSubmission?: PreviousSubmission | null;
  variationCache: VariationHistoryMap;
  variationStates: Record<string, VariationPanelState>;
  submittedRadarText: string;
  ignoredKeys: string[];
  aiSignalsByText: Record<string, DemandSignal[]>;
}

interface TranslatorSessionStoragePayload {
  version: number;
  state: TranslatorSessionState;
}

type UnknownRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is UnknownRecord => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
);

const isSafeObjectKey = (key: string) => key.length > 0 && !DISALLOWED_KEYS.has(key);

const isVariationKind = (value: unknown): value is VariationKind => (
  typeof value === 'string' && VALID_VARIATION_KINDS.has(value as VariationKind)
);

const isDemandCategory = (value: unknown): value is DemandCategory => (
  typeof value === 'string' && VALID_DEMAND_CATEGORIES.has(value as DemandCategory)
);

const isDemandSeverity = (value: unknown): value is DemandSeverity => (
  typeof value === 'string' && VALID_DEMAND_SEVERITIES.has(value as DemandSeverity)
);

const normalizeTone = (value: unknown): string => (
  typeof value === 'string' && VALID_TONE_NAMES.has(value) ? value : 'Default'
);

const normalizeTranslation = (
  value: unknown,
  defaultBatchOrigin?: TranslationBatchOrigin
): Translation | null => {
  if (!isRecord(value) || typeof value.translation !== 'string') {
    return null;
  }

  const batchOrigin = isTranslationBatchOrigin(value.batchOrigin)
    ? value.batchOrigin
    : defaultBatchOrigin;

  const [translation] = ensureTranslations([{
    id: typeof value.id === 'string' ? value.id : undefined,
    translation: value.translation,
    ...(batchOrigin ? { batchOrigin } : {}),
  }]);

  return translation || null;
};

const normalizeTranslationsList = (
  value: unknown,
  defaultBatchOrigin?: TranslationBatchOrigin
): Translation[] => {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((item) => normalizeTranslation(item, defaultBatchOrigin))
    .filter((translation): translation is Translation => translation !== null);
};

const normalizeVariationCache = (value: unknown): VariationHistoryMap => {
  if (!isRecord(value)) {
    return {};
  }

  const result: VariationHistoryMap = {};
  for (const [sourceTranslationId, cacheValue] of Object.entries(value)) {
    if (!isSafeObjectKey(sourceTranslationId) || !isRecord(cacheValue)) {
      continue;
    }

    const normalizedCache: VariationCache = {};
    for (const [variationKind, translationsValue] of Object.entries(cacheValue)) {
      if (!isVariationKind(variationKind)) {
        continue;
      }

      const translations = normalizeTranslationsList(translationsValue);
      if (translations.length > 0) {
        normalizedCache[variationKind] = translations;
      }
    }

    if (Object.keys(normalizedCache).length > 0) {
      result[sourceTranslationId] = normalizedCache;
    }
  }

  return result;
};

const normalizeVariationStates = (
  value: unknown,
  variationCache: VariationHistoryMap,
  validTranslationIds: Set<string>
): Record<string, VariationPanelState> => {
  if (!isRecord(value)) {
    return {};
  }

  const result: Record<string, VariationPanelState> = {};
  for (const [sourceId, panelValue] of Object.entries(value)) {
    if (!isSafeObjectKey(sourceId) || !isRecord(panelValue)) {
      continue;
    }

    if (validTranslationIds.size > 0 && !validTranslationIds.has(sourceId)) {
      continue;
    }

    const displayKind = isVariationKind(panelValue.displayKind)
      ? panelValue.displayKind
      : undefined;

    if (!displayKind) {
      continue;
    }

    const cachedResults = variationCache[sourceId]?.[displayKind];
    if (!cachedResults || cachedResults.length === 0) {
      continue;
    }

    // Strip transient loading/pending/error flags so restored sessions open cleanly.
    result[sourceId] = {
      selectedKind: displayKind,
      displayKind,
      pendingKind: undefined,
      isLoading: false,
      error: null,
    };
  }

  return result;
};

const normalizeActiveRunSnapshot = (
  value: unknown,
  translations: Translation[]
): ActiveRunSnapshot | null => {
  if (translations.length === 0 || !isRecord(value)) {
    return null;
  }

  const runId = typeof value.runId === 'string' ? value.runId.trim() : '';
  const imperativeText = typeof value.imperativeText === 'string' ? value.imperativeText.trim() : '';
  if (!runId || !imperativeText) {
    return null;
  }

  const tone = normalizeTone(value.tone);
  const rawInterest = typeof value.interest === 'string' ? value.interest.trim().slice(0, MAX_INTEREST_LENGTH) : '';
  const interest = tone === 'Interest Based' && rawInterest ? rawInterest : undefined;
  const demandSignals = Array.isArray(value.demandSignals)
    ? Array.from(
        new Set(
          value.demandSignals
            .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
            .map((item) => item.trim())
        )
      )
    : [];

  return Object.freeze({
    runId,
    imperativeText: imperativeText.slice(0, MAX_INPUT_LENGTH),
    tone,
    interest,
    useFewerWords: value.useFewerWords === true,
    demandSignals: Object.freeze(demandSignals),
  });
};

const normalizePreviousSubmission = (
  value: unknown,
  fallbackSnapshot: ActiveRunSnapshot | null
): PreviousSubmission | null => {
  if (value === undefined) {
    if (!fallbackSnapshot) {
      return null;
    }

    return {
      text: fallbackSnapshot.imperativeText,
      tone: fallbackSnapshot.tone,
      useFewerWords: fallbackSnapshot.useFewerWords,
      ...(fallbackSnapshot.interest ? { interest: fallbackSnapshot.interest } : {}),
      submittedAt: Date.now(),
    };
  }

  if (!isRecord(value)) {
    return null;
  }

  const text = typeof value.text === 'string' ? value.text.trim().slice(0, MAX_INPUT_LENGTH) : '';
  if (!text) {
    return null;
  }

  if (
    typeof value.submittedAt !== 'number' ||
    !Number.isFinite(value.submittedAt) ||
    value.submittedAt < 0
  ) {
    return null;
  }

  const tone = normalizeTone(value.tone);
  const rawInterest = typeof value.interest === 'string'
    ? value.interest.trim().slice(0, MAX_INTEREST_LENGTH)
    : '';
  const interest = tone === 'Interest Based' && rawInterest ? rawInterest : undefined;

  return {
    text,
    tone,
    useFewerWords: value.useFewerWords === true,
    ...(interest ? { interest } : {}),
    submittedAt: Math.floor(value.submittedAt),
  };
};

const normalizeDemandSignal = (value: unknown): DemandSignal | null => {
  if (!isRecord(value)) {
    return null;
  }

  const id = typeof value.id === 'string' ? value.id.trim() : '';
  const phrase = typeof value.phrase === 'string' ? value.phrase : '';
  const start = typeof value.start === 'number' && Number.isFinite(value.start) ? value.start : -1;
  const end = typeof value.end === 'number' && Number.isFinite(value.end) ? value.end : -1;

  if (!id || !phrase || start < 0 || end < start) {
    return null;
  }

  if (!isDemandCategory(value.category) || !isDemandSeverity(value.severity)) {
    return null;
  }

  const note = typeof value.note === 'string' ? value.note : '';
  const label = typeof value.label === 'string' && value.label.trim() ? value.label : undefined;

  return {
    id,
    start,
    end,
    phrase,
    category: value.category,
    severity: value.severity,
    ...(label ? { label } : {}),
    note,
  };
};

const normalizeAiSignalsByText = (value: unknown): Record<string, DemandSignal[]> => {
  if (!isRecord(value)) {
    return {};
  }

  const result: Record<string, DemandSignal[]> = {};
  let entryCount = 0;

  for (const [textKey, signalsValue] of Object.entries(value)) {
    if (entryCount >= MAX_AI_SIGNAL_TEXT_ENTRIES) {
      break;
    }

    const trimmedKey = textKey.trim();
    if (!isSafeObjectKey(trimmedKey) || !Array.isArray(signalsValue)) {
      continue;
    }

    const normalizedSignals = signalsValue
      .map(normalizeDemandSignal)
      .filter((signal): signal is DemandSignal => signal !== null);

    result[trimmedKey] = normalizedSignals;
    entryCount += 1;
  }

  return result;
};

const normalizeIgnoredKeys = (value: unknown): string[] => {
  if (!Array.isArray(value)) {
    return [];
  }

  const seen = new Set<string>();
  const result: string[] = [];

  for (const item of value) {
    if (result.length >= MAX_IGNORED_KEYS) {
      break;
    }
    if (typeof item !== 'string') {
      continue;
    }
    const normalized = normalizeDemandIgnoreKey(item);
    if (!normalized || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    result.push(normalized);
  }

  return result;
};

export const createDefaultTranslatorSessionState = (): TranslatorSessionState => ({
  inputValue: '',
  translations: [],
  tone: 'Default',
  interest: '',
  useFewerWords: false,
  activeRunSnapshot: null,
  previousSubmission: null,
  variationCache: {},
  variationStates: {},
  submittedRadarText: '',
  ignoredKeys: [],
  aiSignalsByText: {},
});

export const isTranslatorSessionStateEmpty = (state: TranslatorSessionState): boolean => (
  state.inputValue.length === 0 &&
  state.translations.length === 0 &&
  state.tone === 'Default' &&
  state.interest.length === 0 &&
  !state.useFewerWords &&
  state.activeRunSnapshot === null &&
  (state.previousSubmission ?? null) === null &&
  Object.keys(state.variationCache).length === 0 &&
  Object.keys(state.variationStates).length === 0 &&
  state.submittedRadarText.length === 0 &&
  state.ignoredKeys.length === 0 &&
  Object.keys(state.aiSignalsByText).length === 0
);

export const normalizeTranslatorSessionState = (value: unknown): TranslatorSessionState | null => {
  if (!isRecord(value)) {
    return null;
  }

  const inputValue = typeof value.inputValue === 'string'
    ? value.inputValue.slice(0, MAX_INPUT_LENGTH)
    : '';
  const translations = normalizeTranslationsList(value.translations, 'translate');
  const tone = normalizeTone(value.tone);
  const interest = typeof value.interest === 'string'
    ? value.interest.slice(0, MAX_INTEREST_LENGTH)
    : '';
  const useFewerWords = value.useFewerWords === true;
  const activeRunSnapshot = normalizeActiveRunSnapshot(value.activeRunSnapshot, translations);
  const hasExplicitPreviousSubmission =
    Object.hasOwn(value, 'previousSubmission') && value.previousSubmission !== undefined;
  const previousSubmission = normalizePreviousSubmission(
    hasExplicitPreviousSubmission ? value.previousSubmission : undefined,
    activeRunSnapshot
  );
  const variationCache = translations.length > 0 ? normalizeVariationCache(value.variationCache) : {};
  const validTranslationIds = new Set(translations.map((item) => item.id));
  const variationStates = translations.length > 0
    ? normalizeVariationStates(value.variationStates, variationCache, validTranslationIds)
    : {};
  const submittedRadarText = typeof value.submittedRadarText === 'string'
    ? value.submittedRadarText.slice(0, MAX_INPUT_LENGTH)
    : '';
  const ignoredKeys = normalizeIgnoredKeys(value.ignoredKeys);
  const aiSignalsByText = normalizeAiSignalsByText(value.aiSignalsByText);

  return {
    inputValue,
    translations: cloneTranslations(translations),
    tone,
    interest,
    useFewerWords,
    activeRunSnapshot,
    previousSubmission,
    variationCache,
    variationStates,
    submittedRadarText,
    ignoredKeys,
    aiSignalsByText,
  };
};

export const loadTranslatorSessionState = (): TranslatorSessionState | null => {
  try {
    if (typeof sessionStorage === 'undefined') {
      return null;
    }

    const rawState = sessionStorage.getItem(TRANSLATOR_SESSION_STORAGE_KEY);
    if (!rawState) {
      return null;
    }

    const parsed = JSON.parse(rawState) as unknown;
    if (
      !isRecord(parsed) ||
      parsed.version !== TRANSLATOR_SESSION_STORAGE_VERSION ||
      !isRecord(parsed.state)
    ) {
      return null;
    }

    return normalizeTranslatorSessionState(parsed.state);
  } catch (error) {
    console.warn('Could not load translator session state from sessionStorage', error);
    return null;
  }
};

export const saveTranslatorSessionState = (state: TranslatorSessionState): void => {
  try {
    if (typeof sessionStorage === 'undefined') {
      return;
    }

    const normalized = normalizeTranslatorSessionState(state);
    if (!normalized || isTranslatorSessionStateEmpty(normalized)) {
      sessionStorage.removeItem(TRANSLATOR_SESSION_STORAGE_KEY);
      return;
    }

    const payload: TranslatorSessionStoragePayload = {
      version: TRANSLATOR_SESSION_STORAGE_VERSION,
      state: normalized,
    };

    sessionStorage.setItem(TRANSLATOR_SESSION_STORAGE_KEY, JSON.stringify(payload));
  } catch (error) {
    console.warn('Could not save translator session state to sessionStorage', error);
  }
};

export const clearTranslatorSessionState = (): void => {
  try {
    if (typeof sessionStorage === 'undefined') {
      return;
    }

    sessionStorage.removeItem(TRANSLATOR_SESSION_STORAGE_KEY);
  } catch (error) {
    console.warn('Could not clear translator session state from sessionStorage', error);
  }
};
