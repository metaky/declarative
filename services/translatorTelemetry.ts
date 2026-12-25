import type { TranslationBatchOrigin, VariationKind } from '../types';
import type { TranslationErrorType } from './networkErrors';
import {
  getWordCountBucket,
  type RephraseTelemetry,
  type WordCountBucket,
} from './rephraseTelemetry';

export type TranslationSubmitTrigger = 'button' | 'enter_key' | 'sticky_button';
export type TelemetryOutcome = 'success' | 'error';
export type CopyTranslationSource = 'primary' | 'variation';

export interface PromptSegmentationContext {
  imperativeText: string;
  tone: string;
  useFewerWords: boolean;
  interest?: string;
  demandSignalCategories: readonly string[];
  isExamplePrompt: boolean;
}

export interface PromptSegmentationTelemetry {
  tone: string;
  use_fewer_words: boolean;
  has_interest: boolean;
  input_word_count_bucket: WordCountBucket;
  demand_signal_categories: string[];
  is_example_prompt: boolean;
}

export interface TranslationSubmittedProps extends PromptSegmentationTelemetry, RephraseTelemetry {
  action: 'get_ideas';
  trigger: TranslationSubmitTrigger;
}

export interface TranslationCompletedProps extends PromptSegmentationTelemetry, RephraseTelemetry {
  action: 'get_ideas';
  outcome: TelemetryOutcome;
  trigger: TranslationSubmitTrigger;
  suggestion_count: number;
  avg_output_word_count: number | null;
  duration_ms: number;
  error_type?: TranslationErrorType;
}

export interface MoreIdeasRequestedProps extends PromptSegmentationTelemetry {
  action: 'get_more_ideas';
  existing_count: number;
}

export interface MoreIdeasCompletedProps extends PromptSegmentationTelemetry {
  action: 'get_more_ideas';
  outcome: TelemetryOutcome;
  suggestion_count: number;
  avg_output_word_count: number | null;
  duration_ms: number;
  error_type?: TranslationErrorType;
}

export interface VariationRequestedProps extends PromptSegmentationTelemetry {
  action: 'variation_select';
  variation_kind: VariationKind;
}

export interface VariationCacheHitProps extends PromptSegmentationTelemetry {
  action: 'variation_select';
  mode: 'variation';
  cache_hit: true;
  variation_kind: VariationKind;
  source_translation_id: string;
}

export interface VariationCompletedProps extends PromptSegmentationTelemetry {
  action: 'variation_select';
  outcome: TelemetryOutcome;
  variation_kind: VariationKind;
  suggestion_count: number;
  avg_output_word_count: number | null;
  duration_ms: number;
  error_type?: TranslationErrorType;
}

export interface TranslationCopiedProps extends PromptSegmentationTelemetry {
  action: 'copy_translation';
  source: CopyTranslationSource;
  batch_origin: TranslationBatchOrigin;
  variation_kind?: VariationKind;
}

export const buildPromptSegmentationProps = (
  context: PromptSegmentationContext
): PromptSegmentationTelemetry => ({
  tone: context.tone,
  use_fewer_words: Boolean(context.useFewerWords),
  has_interest: context.tone === 'Interest Based' && Boolean(context.interest?.trim()),
  input_word_count_bucket: getWordCountBucket(context.imperativeText),
  demand_signal_categories: [...context.demandSignalCategories],
  is_example_prompt: Boolean(context.isExamplePrompt),
});

export const buildTranslationSubmittedProps = ({
  trigger,
  segmentation,
  rephraseTelemetry,
}: {
  trigger: TranslationSubmitTrigger;
  segmentation: PromptSegmentationTelemetry;
  rephraseTelemetry: RephraseTelemetry;
}): TranslationSubmittedProps => ({
  action: 'get_ideas',
  trigger,
  ...segmentation,
  ...rephraseTelemetry,
});

export const buildTranslationCompletedProps = ({
  outcome,
  trigger,
  segmentation,
  suggestionCount,
  avgOutputWordCount,
  durationMs,
  rephraseTelemetry,
  errorType,
}: {
  outcome: TelemetryOutcome;
  trigger: TranslationSubmitTrigger;
  segmentation: PromptSegmentationTelemetry;
  suggestionCount: number;
  avgOutputWordCount: number | null;
  durationMs: number;
  rephraseTelemetry: RephraseTelemetry;
  errorType?: TranslationErrorType;
}): TranslationCompletedProps => ({
  action: 'get_ideas',
  outcome,
  trigger,
  ...segmentation,
  suggestion_count: suggestionCount,
  avg_output_word_count: avgOutputWordCount,
  duration_ms: Math.max(0, durationMs),
  ...rephraseTelemetry,
  ...(errorType ? { error_type: errorType } : {}),
});

export const buildMoreIdeasRequestedProps = ({
  segmentation,
  existingCount,
}: {
  segmentation: PromptSegmentationTelemetry;
  existingCount: number;
}): MoreIdeasRequestedProps => ({
  action: 'get_more_ideas',
  ...segmentation,
  existing_count: existingCount,
});

export const buildMoreIdeasCompletedProps = ({
  outcome,
  segmentation,
  suggestionCount,
  avgOutputWordCount,
  durationMs,
  errorType,
}: {
  outcome: TelemetryOutcome;
  segmentation: PromptSegmentationTelemetry;
  suggestionCount: number;
  avgOutputWordCount: number | null;
  durationMs: number;
  errorType?: TranslationErrorType;
}): MoreIdeasCompletedProps => ({
  action: 'get_more_ideas',
  outcome,
  ...segmentation,
  suggestion_count: suggestionCount,
  avg_output_word_count: avgOutputWordCount,
  duration_ms: Math.max(0, durationMs),
  ...(errorType ? { error_type: errorType } : {}),
});

export const buildVariationRequestedProps = ({
  variationKind,
  segmentation,
}: {
  variationKind: VariationKind;
  segmentation: PromptSegmentationTelemetry;
}): VariationRequestedProps => ({
  action: 'variation_select',
  variation_kind: variationKind,
  ...segmentation,
});

export const buildVariationCacheHitProps = ({
  variationKind,
  sourceTranslationId,
  segmentation,
}: {
  variationKind: VariationKind;
  sourceTranslationId: string;
  segmentation: PromptSegmentationTelemetry;
}): VariationCacheHitProps => ({
  action: 'variation_select',
  mode: 'variation',
  cache_hit: true,
  variation_kind: variationKind,
  source_translation_id: sourceTranslationId,
  ...segmentation,
});

export const buildVariationCompletedProps = ({
  outcome,
  variationKind,
  segmentation,
  suggestionCount,
  avgOutputWordCount,
  durationMs,
  errorType,
}: {
  outcome: TelemetryOutcome;
  variationKind: VariationKind;
  segmentation: PromptSegmentationTelemetry;
  suggestionCount: number;
  avgOutputWordCount: number | null;
  durationMs: number;
  errorType?: TranslationErrorType;
}): VariationCompletedProps => ({
  action: 'variation_select',
  outcome,
  variation_kind: variationKind,
  ...segmentation,
  suggestion_count: suggestionCount,
  avg_output_word_count: avgOutputWordCount,
  duration_ms: Math.max(0, durationMs),
  ...(errorType ? { error_type: errorType } : {}),
});

export const buildTranslationCopiedProps = ({
  source,
  variationKind,
  batchOrigin,
  segmentation,
}: {
  source: CopyTranslationSource;
  variationKind?: VariationKind;
  batchOrigin?: TranslationBatchOrigin;
  segmentation: PromptSegmentationTelemetry;
}): TranslationCopiedProps => ({
  action: 'copy_translation',
  ...segmentation,
  source,
  batch_origin: batchOrigin ?? 'translate',
  ...(variationKind ? { variation_kind: variationKind } : {}),
});
