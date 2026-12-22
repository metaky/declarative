export type WordCountBucket = '0' | '1_5' | '6_15' | '16_30' | '31_plus';
export type RephraseSimilarityBucket = 'none' | 'low' | 'medium' | 'high' | 'exact';
export type SecondsSincePrevBucket = 'none' | 'under_10s' | '10s_30s' | '30s_2m' | '2m_10m' | 'over_10m';

export interface PreviousSubmission {
  text: string;
  tone: string;
  useFewerWords: boolean;
  interest?: string;
  submittedAt: number;
}

export interface RephraseTelemetry {
  is_rephrase: boolean;
  rephrase_similarity_bucket: RephraseSimilarityBucket;
  changed_tone: boolean;
  changed_fewer_words: boolean;
  changed_interest: boolean;
  previous_tone: string | null;
  previous_use_fewer_words: boolean | null;
  seconds_since_prev_bucket: SecondsSincePrevBucket;
}

const MAX_DP_CELLS = 16384;
const MAX_MIDDLE_SLICE = 128;

const normalize = (t: string): string =>
  t.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}'\s]+/gu, ' ').replace(/\s+/g, ' ').trim();

export const getWordCountBucket = (text: string): WordCountBucket => {
  const s = text.trim();
  if (!s) return '0';
  const n = s.split(/\s+/).length;
  return n <= 5 ? '1_5' : n <= 15 ? '6_15' : n <= 30 ? '16_30' : '31_plus';
};

export const calculateAvgOutputWordCount = (
  suggestions: ReadonlyArray<{ translation?: string | null }> | null | undefined
): number | null => {
  if (!Array.isArray(suggestions) || suggestions.length === 0) {
    return null;
  }
  let totalWords = 0;
  let validCount = 0;
  for (const item of suggestions) {
    if (typeof item?.translation === 'string') {
      const trimmed = item.translation.trim();
      if (trimmed) {
        totalWords += trimmed.split(/\s+/).length;
        validCount += 1;
      }
    }
  }
  if (validCount === 0) return null;
  return Math.round((totalWords / validCount) * 10) / 10;
};

export const computeTokenJaccard = (a: string, b: string): number => {
  const s1 = normalize(a);
  const s2 = normalize(b);
  if (!s1 || !s2) return 0;
  const setA = new Set(s1.split(' '));
  const setB = new Set(s2.split(' '));
  let hit = 0;
  for (const w of setA) if (setB.has(w)) hit += 1;
  return hit / (setA.size + setB.size - hit);
};

export const computeLevenshteinRatio = (a: string, b: string): number => {
  const s1 = normalize(a);
  const s2 = normalize(b);
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  const maxLen = Math.max(s1.length, s2.length);

  let start = 0;
  const minLen = Math.min(s1.length, s2.length);
  while (start < minLen && s1.charCodeAt(start) === s2.charCodeAt(start)) start += 1;

  let end1 = s1.length;
  let end2 = s2.length;
  while (end1 > start && end2 > start && s1.charCodeAt(end1 - 1) === s2.charCodeAt(end2 - 1)) {
    end1 -= 1;
    end2 -= 1;
  }

  const raw1 = end1 - start;
  const raw2 = end2 - start;
  const rawMax = Math.max(raw1, raw2);
  let m1 = s1.slice(start, end1);
  let m2 = s2.slice(start, end2);
  const sliced = m1.length * m2.length > MAX_DP_CELLS;
  if (sliced) {
    m1 = m1.slice(0, MAX_MIDDLE_SLICE);
    m2 = m2.slice(0, MAX_MIDDLE_SLICE);
  }

  const m = m1.length;
  const n = m2.length;
  if (!m || !n) return Math.max(0, 1 - rawMax / maxLen);

  let prev = new Uint16Array(n + 1);
  let curr = new Uint16Array(n + 1);
  for (let j = 0; j <= n; j += 1) prev[j] = j;

  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    const c1 = m1.charCodeAt(i - 1);
    for (let j = 1; j <= n; j += 1) {
      const sub = prev[j - 1] + (c1 === m2.charCodeAt(j - 1) ? 0 : 1);
      const del = prev[j] + 1;
      const ins = curr[j - 1] + 1;
      curr[j] = del < ins ? (del < sub ? del : sub) : (ins < sub ? ins : sub);
    }
    [prev, curr] = [curr, prev];
  }

  const dist = sliced
    ? Math.max((prev[n] / Math.max(m, n)) * rawMax, Math.abs(raw1 - raw2))
    : prev[n];
  return Math.max(0, 1 - dist / maxLen);
};

export const evaluateRephraseTelemetry = (
  previous: PreviousSubmission | null,
  current: PreviousSubmission
): RephraseTelemetry => {
  const jaccard = previous ? computeTokenJaccard(previous.text, current.text) : 0;
  const levenshtein = previous ? computeLevenshteinRatio(previous.text, current.text) : 0;
  const bucket: RephraseSimilarityBucket = !previous
    ? 'none'
    : jaccard >= 0.95 || levenshtein >= 0.95
      ? 'exact'
      : jaccard >= 0.75 || levenshtein >= 0.75
        ? 'high'
        : jaccard >= 0.5 || levenshtein >= 0.65
          ? 'medium'
          : jaccard >= 0.35 || levenshtein >= 0.6
            ? 'low'
            : 'none';
  const sec = previous ? Math.max(0, (current.submittedAt - previous.submittedAt) / 1000) : -1;
  const secBucket: SecondsSincePrevBucket =
    sec < 0 ? 'none' : sec < 10 ? 'under_10s' : sec < 30 ? '10s_30s' : sec < 120 ? '30s_2m' : sec < 600 ? '2m_10m' : 'over_10m';

  const changedInterest = Boolean(
    previous && normalize(previous.interest ?? '') !== normalize(current.interest ?? '')
  );

  return {
    is_rephrase: bucket !== 'none',
    rephrase_similarity_bucket: bucket,
    changed_tone: Boolean(previous && previous.tone !== current.tone),
    changed_fewer_words: Boolean(previous && previous.useFewerWords !== current.useFewerWords),
    changed_interest: changedInterest,
    previous_tone: previous ? previous.tone : null,
    previous_use_fewer_words: previous ? previous.useFewerWords : null,
    seconds_since_prev_bucket: secBucket,
  };
};
