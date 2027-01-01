export const RECENT_INTERESTS_KEY = 'recentInterests';
export const LEGACY_SAVED_INTEREST_KEY = 'savedInterest';
export const MAX_RECENT_INTERESTS = 3;

export const STARTER_INTEREST_CHIPS = [
  'Minecraft',
  'Lego',
  'Dinosaurs',
  'Trains',
  'Art',
  'Animals',
] as const;

type StorageReader = Pick<Storage, 'getItem'> | null;
type StorageReadWriter = Pick<Storage, 'getItem' | 'setItem'> | null;

function getDefaultStorage(): Storage | null {
  return typeof window !== 'undefined' ? window.localStorage : null;
}

function normalizeRecentList(items: unknown[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const item of items) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;

    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(trimmed);

    if (normalized.length >= MAX_RECENT_INTERESTS) {
      break;
    }
  }

  return normalized;
}

export function readRecentInterests(
  storage: StorageReader = getDefaultStorage()
): string[] {
  if (!storage) return [];

  try {
    const raw = storage.getItem(RECENT_INTERESTS_KEY);
    if (raw !== null) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return normalizeRecentList(parsed);
      }
      return [];
    }

    const legacyInterest = storage.getItem(LEGACY_SAVED_INTEREST_KEY);
    if (typeof legacyInterest === 'string' && legacyInterest.trim()) {
      return normalizeRecentList([legacyInterest]);
    }
  } catch {
    // Ignore storage read/parse errors
  }

  return [];
}

export function recordRecentInterest(
  interest: string,
  currentRecent: string[] = [],
  storage: StorageReadWriter = getDefaultStorage()
): string[] {
  const trimmed = typeof interest === 'string' ? interest.trim() : '';
  if (!trimmed) {
    return normalizeRecentList(currentRecent);
  }

  const next = normalizeRecentList([trimmed, ...currentRecent]);
  try {
    if (storage) {
      storage.setItem(RECENT_INTERESTS_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore storage write errors
  }

  return next;
}

interface RestoreInterestOnToneSelectInput {
  nextTone: string;
  currentTone: string;
  currentInterest: string;
  recentInterests: readonly string[];
  hasExplicitlyClearedInterest?: boolean;
}

interface RestoreInterestOnToneSelectResult {
  interest: string;
  wasAutoRestored: boolean;
}

export function resolveRestoredInterestOnToneSelect({
  nextTone,
  currentTone,
  currentInterest,
  recentInterests,
  hasExplicitlyClearedInterest = false,
}: RestoreInterestOnToneSelectInput): RestoreInterestOnToneSelectResult {
  const firstRecent = recentInterests
    .find((item) => typeof item === 'string' && item.trim().length > 0)
    ?.trim();
  if (
    nextTone === 'Interest Based' &&
    currentTone !== 'Interest Based' &&
    !currentInterest.trim() &&
    !hasExplicitlyClearedInterest &&
    firstRecent
  ) {
    return {
      interest: firstRecent,
      wasAutoRestored: true,
    };
  }

  return {
    interest: currentInterest,
    wasAutoRestored: false,
  };
}
