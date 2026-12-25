export type RequestMode = 'translate' | 'moreIdeas' | 'variation';
export type VariationKind = 'similar' | 'shorter' | 'longer' | 'warmer' | 'more_straightforward' | 'more_playful';
export type TranslationBatchOrigin = 'translate' | 'more_ideas';

export interface Translation {
  id: string;
  translation: string;
  batchOrigin?: TranslationBatchOrigin;
}

export type VariationCache = Partial<Record<VariationKind, Translation[]>>;
export type VariationHistoryMap = Record<string, VariationCache>;

export interface HistoryItem {
  id: string;
  createdAt: string;
  updatedAt: string;
  imperativeText: string;
  translations: Translation[];
  tone?: string;
  interest?: string;
  useFewerWords?: boolean;
  variations?: VariationHistoryMap;
}

export interface VariationHistoryUpdate {
  sourceTranslationId: string;
  variationKind: VariationKind;
  translations: Translation[];
}

export interface VariationPanelState {
  selectedKind?: VariationKind;
  displayKind?: VariationKind;
  pendingKind?: VariationKind;
  isLoading: boolean;
  error: string | null;
  streamingResults?: Translation[];
}

export interface ActiveVariationRequest {
  controller: AbortController | null;
  requestId: number;
  sourceId: string | null;
  variationKind: VariationKind | null;
}

export interface ActiveRunSnapshot {
  readonly runId: string;
  readonly imperativeText: string;
  readonly tone: string;
  readonly interest?: string;
  readonly useFewerWords: boolean;
  readonly demandSignals: readonly string[];
}

export interface HistoryEntryInput {
  runId: string;
  imperativeText: string;
  translations?: Translation[];
  tone?: string;
  interest?: string;
  useFewerWords?: boolean;
  variationUpdate?: VariationHistoryUpdate;
}
