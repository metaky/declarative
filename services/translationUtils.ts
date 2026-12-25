import type {
  ActiveRunSnapshot,
  ActiveVariationRequest,
  Translation,
  TranslationBatchOrigin,
  VariationCache,
  VariationHistoryMap,
  VariationPanelState,
} from '../types';

export type { ActiveVariationRequest, TranslationBatchOrigin, VariationPanelState };

export const isTranslationBatchOrigin = (value: unknown): value is TranslationBatchOrigin => (
  value === 'translate' || value === 'more_ideas'
);

export interface TranslatorLiveControls {
  imperativeText: string;
  tone: string;
  interest?: string;
  useFewerWords: boolean;
}

const normalizeOptionalInterest = (tone: string, interest?: string): string | undefined => {
  if (tone !== 'Interest Based') return undefined;
  const trimmed = interest?.trim();
  return trimmed ? trimmed : undefined;
};

export const isTranslatorRunStale = (
  activeRunSnapshot: ActiveRunSnapshot | null,
  liveControls: TranslatorLiveControls,
  translationsCount: number
): boolean => {
  if (translationsCount <= 0 || !activeRunSnapshot) return false;

  const liveText = liveControls.imperativeText.trim();
  const snapshotText = activeRunSnapshot.imperativeText.trim();
  const liveInterest = normalizeOptionalInterest(liveControls.tone, liveControls.interest);
  const snapshotInterest = normalizeOptionalInterest(activeRunSnapshot.tone, activeRunSnapshot.interest);

  return (
    liveText !== snapshotText ||
    liveControls.tone !== activeRunSnapshot.tone ||
    liveInterest !== snapshotInterest ||
    liveControls.useFewerWords !== activeRunSnapshot.useFewerWords
  );
};

const formatRunControlLabel = (tone: string, interest: string | undefined, useFewerWords: boolean): string => {
  const base = tone === 'Interest Based' && interest ? `${tone} (${interest})` : tone;
  return useFewerWords ? `${base}, Fewer Words` : base;
};

export const formatStaleRunSummary = (
  activeRunSnapshot: ActiveRunSnapshot,
  liveControls: TranslatorLiveControls
): string => {
  const snapshotInterest = normalizeOptionalInterest(activeRunSnapshot.tone, activeRunSnapshot.interest);
  const liveInterest = normalizeOptionalInterest(liveControls.tone, liveControls.interest);
  const activeLabel = formatRunControlLabel(
    activeRunSnapshot.tone,
    snapshotInterest,
    activeRunSnapshot.useFewerWords
  );

  const textChanged = liveControls.imperativeText.trim() !== activeRunSnapshot.imperativeText.trim();
  const toneChanged = liveControls.tone !== activeRunSnapshot.tone;
  const interestChanged = liveInterest !== snapshotInterest;
  const fewerWordsChanged = liveControls.useFewerWords !== activeRunSnapshot.useFewerWords;
  const controlsChanged = toneChanged || interestChanged || fewerWordsChanged;

  if (!textChanged && controlsChanged) {
    if (toneChanged) {
      const nextLabel = formatRunControlLabel(liveControls.tone, liveInterest, liveControls.useFewerWords);
      return `Showing ${activeLabel} ideas. Controls changed to ${nextLabel}.`;
    }
    if (interestChanged && !fewerWordsChanged) {
      return liveInterest
        ? `Showing ${activeLabel} ideas. Interest changed to ${liveInterest}.`
        : `Showing ${activeLabel} ideas. Interest cleared.`;
    }
    if (fewerWordsChanged && !interestChanged) {
      return `Showing ${activeLabel} ideas. Fewer Words turned ${liveControls.useFewerWords ? 'on' : 'off'}.`;
    }
    const nextLabel = formatRunControlLabel(liveControls.tone, liveInterest, liveControls.useFewerWords);
    return `Showing ${activeLabel} ideas. Controls changed to ${nextLabel}.`;
  }

  if (textChanged && !controlsChanged) {
    return liveControls.imperativeText.trim()
      ? `Showing ${activeLabel} ideas. Statement text edited.`
      : `Showing ${activeLabel} ideas. Statement cleared.`;
  }

  const nextLabel = formatRunControlLabel(liveControls.tone, liveInterest, liveControls.useFewerWords);
  return `Showing ${activeLabel} ideas. Statement and controls changed to ${nextLabel}.`;
};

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
        ...(isTranslationBatchOrigin(value.batchOrigin) ? { batchOrigin: value.batchOrigin } : {}),
      };
    })
    .filter((value): value is Translation => value !== null)
);

export const tagTranslationsWithBatchOrigin = (
  translations: Translation[],
  batchOrigin: TranslationBatchOrigin
): Translation[] => (
  translations.map((item) => ({
    id: item.id,
    translation: item.translation,
    batchOrigin,
  }))
);

export const cloneTranslations = (translations: Translation[]) => (
  translations.map((item) => ({
    id: item.id,
    translation: item.translation,
    ...(isTranslationBatchOrigin(item.batchOrigin) ? { batchOrigin: item.batchOrigin } : {}),
  }))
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
