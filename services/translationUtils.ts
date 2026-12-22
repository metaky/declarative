import type { Translation, VariationCache, VariationHistoryMap, VariationKind } from '../types';

export interface VariationPanelState {
  selectedKind?: VariationKind;
  displayKind?: VariationKind;
  pendingKind?: VariationKind;
  isLoading: boolean;
  error: string | null;
}

export interface ActiveVariationRequest {
  controller: AbortController | null;
  requestId: number;
  sourceId: string | null;
  variationKind: VariationKind | null;
}

export const createIdleVariationRequest = (requestId = 0): ActiveVariationRequest => ({
  controller: null,
  requestId,
  sourceId: null,
  variationKind: null,
});

export const applyVariationStateWithAbortRecovery = (
  previous: Record<string, VariationPanelState>,
  abortedSourceId: string | null,
  targetSourceId: string,
  nextTargetState: VariationPanelState
): Record<string, VariationPanelState> => {
  const next: Record<string, VariationPanelState> = { ...previous };
  if (abortedSourceId && abortedSourceId !== targetSourceId && next[abortedSourceId]) {
    next[abortedSourceId] = {
      selectedKind: next[abortedSourceId].displayKind,
      displayKind: next[abortedSourceId].displayKind,
      pendingKind: undefined,
      isLoading: false,
      error: null,
    };
  }
  next[targetSourceId] = nextTargetState;
  return next;
};

export const createEntityId = (prefix = 'id') => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }

  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
};

const normalizeTranslationText = (value: string) => value.trim().replace(/\s+/g, ' ');

export const ensureTranslations = (values: Array<Partial<Translation> & { translation: string }>): Translation[] => (
  values
    .map((value) => {
      const translation = normalizeTranslationText(value.translation || '');
      if (!translation) return null;

      return {
        id: typeof value.id === 'string' && value.id.trim() ? value.id : createEntityId('translation'),
        translation,
      };
    })
    .filter((value): value is Translation => value !== null)
);

export const cloneTranslations = (translations: Translation[]) => (
  translations.map((item) => ({ id: item.id, translation: item.translation }))
);

export const cloneVariationCache = (variations?: VariationHistoryMap): VariationHistoryMap => {
  if (!variations) return {};

  return Object.fromEntries(
    Object.entries(variations).map(([sourceId, cache]) => [
      sourceId,
      Object.fromEntries(
        Object.entries(cache).map(([kind, translations]) => [kind, cloneTranslations(translations || [])])
      ) as VariationCache,
    ])
  );
};

export const countSavedVariationSets = (variations?: VariationHistoryMap) => {
  if (!variations) return 0;

  return Object.values(variations).reduce((count, cache) => (
    count + Object.values(cache).filter((translations) => Array.isArray(translations) && translations.length > 0).length
  ), 0);
};
