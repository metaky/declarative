import type { DemandCategory } from './demandRadar';
import {
  HIDDEN_DEMAND_PROMPTS,
  type HiddenDemandPrompt,
  type HiddenDemandToken,
} from '../constants/learnContent';

export interface QuizFeedback {
  readonly tokenId: string;
  readonly isDemand: boolean;
  readonly message: string;
  readonly category?: DemandCategory;
  readonly tagLabel?: string;
}

export interface HiddenDemandQuizState {
  readonly prompts: readonly HiddenDemandPrompt[];
  readonly currentIndex: number;
  readonly foundTokenIdsByPrompt: Readonly<Record<string, readonly string[]>>;
  readonly revealedPromptIds: readonly string[];
  readonly lastFeedback: QuizFeedback | null;
}

export interface QuizPromptViewModel {
  readonly currentPrompt: HiddenDemandPrompt | null;
  readonly foundTokenIds: readonly string[];
  readonly demandTokens: readonly HiddenDemandToken[];
  readonly totalDemandCount: number;
  readonly foundDemandCount: number;
  readonly isPromptComplete: boolean;
  readonly wasRevealed: boolean;
  readonly completedPromptCount: number;
  readonly totalPromptCount: number;
  readonly isAllPromptsComplete: boolean;
  readonly progressText: string;
  readonly signalStatusText: string;
  readonly liveAnnouncement: string;
}

function getDemandTokens(prompt: HiddenDemandPrompt): readonly HiddenDemandToken[] {
  return prompt.tokens.filter((token) => token.isDemand);
}

function getValidPrompt(
  state: HiddenDemandQuizState
): HiddenDemandPrompt | null {
  if (state.prompts.length === 0) return null;
  const idx =
    ((state.currentIndex % state.prompts.length) + state.prompts.length) %
    state.prompts.length;
  return state.prompts[idx] ?? null;
}

function isPromptFullyFound(
  prompt: HiddenDemandPrompt,
  foundIds: readonly string[]
): boolean {
  const demandTokens = getDemandTokens(prompt);
  if (demandTokens.length === 0) return true;
  const foundSet = new Set(foundIds);
  return demandTokens.every((token) => foundSet.has(token.id));
}

export function createHiddenDemandQuizState(
  prompts: readonly HiddenDemandPrompt[] = HIDDEN_DEMAND_PROMPTS
): HiddenDemandQuizState {
  return {
    prompts,
    currentIndex: 0,
    foundTokenIdsByPrompt: {},
    revealedPromptIds: [],
    lastFeedback: null,
  };
}

export function selectQuizToken(
  state: HiddenDemandQuizState,
  tokenId: string
): HiddenDemandQuizState {
  if (!tokenId) return state;
  const prompt = getValidPrompt(state);
  if (!prompt) return state;

  const token = prompt.tokens.find((entry) => entry.id === tokenId);
  if (!token) return state;

  if (!token.isDemand) {
    return {
      ...state,
      lastFeedback: {
        tokenId: token.id,
        isDemand: false,
        message:
          token.neutralHint ??
          'That phrase simply shares neutral context with no command attached.',
      },
    };
  }

  const existingFound = state.foundTokenIdsByPrompt[prompt.id] ?? [];
  const alreadyFound = existingFound.includes(token.id);
  const nextFound = alreadyFound ? existingFound : [...existingFound, token.id];

  return {
    ...state,
    foundTokenIdsByPrompt: alreadyFound
      ? state.foundTokenIdsByPrompt
      : {
          ...state.foundTokenIdsByPrompt,
          [prompt.id]: nextFound,
        },
    lastFeedback: {
      tokenId: token.id,
      isDemand: true,
      category: token.category,
      tagLabel: token.tagLabel,
      message: token.coachingNote ?? '',
    },
  };
}

export function revealCurrentPrompt(
  state: HiddenDemandQuizState
): HiddenDemandQuizState {
  const prompt = getValidPrompt(state);
  if (!prompt) return state;

  const allDemandIds = getDemandTokens(prompt).map((token) => token.id);
  const nextRevealed = state.revealedPromptIds.includes(prompt.id)
    ? state.revealedPromptIds
    : [...state.revealedPromptIds, prompt.id];

  return {
    ...state,
    foundTokenIdsByPrompt: {
      ...state.foundTokenIdsByPrompt,
      [prompt.id]: allDemandIds,
    },
    revealedPromptIds: nextRevealed,
    lastFeedback: null,
  };
}

export function nextQuizPrompt(
  state: HiddenDemandQuizState
): HiddenDemandQuizState {
  if (state.prompts.length === 0) return state;
  return {
    ...state,
    currentIndex: (state.currentIndex + 1) % state.prompts.length,
    lastFeedback: null,
  };
}

export function prevQuizPrompt(
  state: HiddenDemandQuizState
): HiddenDemandQuizState {
  const total = state.prompts.length;
  if (total === 0) return state;
  return {
    ...state,
    currentIndex: (state.currentIndex - 1 + total) % total,
    lastFeedback: null,
  };
}

export function resetQuizState(
  state: HiddenDemandQuizState
): HiddenDemandQuizState {
  return createHiddenDemandQuizState(state.prompts);
}

export function getQuizPromptViewModel(
  state: HiddenDemandQuizState
): QuizPromptViewModel {
  const totalPromptCount = state.prompts.length;
  const currentPrompt = getValidPrompt(state);

  if (!currentPrompt) {
    return {
      currentPrompt: null,
      foundTokenIds: [],
      demandTokens: [],
      totalDemandCount: 0,
      foundDemandCount: 0,
      isPromptComplete: false,
      wasRevealed: false,
      completedPromptCount: 0,
      totalPromptCount: 0,
      isAllPromptsComplete: false,
      progressText: 'Prompt 0 of 0',
      signalStatusText: 'Found 0 of 0 signals',
      liveAnnouncement: '',
    };
  }

  const demandTokens = getDemandTokens(currentPrompt);
  const demandIdSet = new Set(demandTokens.map((token) => token.id));
  const rawFoundIds = state.foundTokenIdsByPrompt[currentPrompt.id] ?? [];
  const foundTokenIds = rawFoundIds.filter((id) => demandIdSet.has(id));
  const totalDemandCount = demandTokens.length;
  const foundDemandCount = foundTokenIds.length;
  const isPromptComplete = foundDemandCount >= totalDemandCount && totalDemandCount > 0;
  const wasRevealed = state.revealedPromptIds.includes(currentPrompt.id);

  let completedPromptCount = 0;
  for (const prompt of state.prompts) {
    const promptFound = state.foundTokenIdsByPrompt[prompt.id] ?? [];
    if (isPromptFullyFound(prompt, promptFound)) {
      completedPromptCount += 1;
    }
  }

  const isAllPromptsComplete =
    totalPromptCount > 0 && completedPromptCount === totalPromptCount;
  const safeIndex =
    ((state.currentIndex % totalPromptCount) + totalPromptCount) % totalPromptCount;
  const progressText = `Prompt ${safeIndex + 1} of ${totalPromptCount}`;
  const signalStatusText = isPromptComplete
    ? `All ${totalDemandCount} signals spotted`
    : `Found ${foundDemandCount} of ${totalDemandCount} signals`;

  let liveAnnouncement = '';
  if (state.lastFeedback) {
    if (state.lastFeedback.isDemand) {
      const label = state.lastFeedback.tagLabel ?? 'Demand signal';
      liveAnnouncement = isPromptComplete
        ? `Found ${label}. ${state.lastFeedback.message} All ${totalDemandCount} signals spotted for this prompt. Lower-pressure swap revealed.`
        : `Found ${label}. ${state.lastFeedback.message} ${signalStatusText}.`;
    } else {
      liveAnnouncement = `Neutral context. ${state.lastFeedback.message}`;
    }
  } else if (wasRevealed && isPromptComplete) {
    liveAnnouncement = `Revealed all ${totalDemandCount} demand signals for ${progressText}. Lower-pressure swap shown below.`;
  }

  return {
    currentPrompt,
    foundTokenIds,
    demandTokens,
    totalDemandCount,
    foundDemandCount,
    isPromptComplete,
    wasRevealed,
    completedPromptCount,
    totalPromptCount,
    isAllPromptsComplete,
    progressText,
    signalStatusText,
    liveAnnouncement,
  };
}
