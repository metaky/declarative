export type RequestMode = 'translate' | 'moreIdeas' | 'variation';
export type VariationKind = 'similar' | 'shorter' | 'longer' | 'warmer' | 'more_straightforward' | 'more_playful';

export interface Translation {
  id: string;
  translation: string;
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

export interface HistoryEntryInput {
  runId: string;
  imperativeText: string;
  translations?: Translation[];
  tone?: string;
  interest?: string;
  useFewerWords?: boolean;
  variationUpdate?: VariationHistoryUpdate;
}
