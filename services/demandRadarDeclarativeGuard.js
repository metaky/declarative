/**
 * Shared positive-declarative and standalone-autonomy clause evaluation
 * used by both client/SSR Demand Radar (`services/demandRadar.ts`) and
 * the server `/api/demand-radar` handler (`services/geminiDemandRadarHandler.js`).
 */

const STANDALONE_IF_AUTONOMY_TAIL = String.raw`(?=(?:\s*['")\]}\u201D\u2019]+)?(?:\s*(?:[.!?,;:]|$)|\s+(?:[\u2014\u2013]|--)(?:\s+|$)))`;

export const AUTONOMY_CLAUSE_REGEX = new RegExp(
  String.raw`\b(?:when(?:ever)? you(?:'re| are) ready)\b|\bif you(?: want|'d like| would like)${STANDALONE_IF_AUTONOMY_TAIL}`,
  'i'
);

export const POSITIVE_DECLARATIVE_REGEX = new RegExp(
  String.raw`\b(?:is waiting|are waiting|is ready|are ready|'s ready|i wonder|i'm wondering|i am wondering|i notice|i'm noticing|i am noticing|it looks like|when(?:ever)? you(?:'re| are) ready|can wait|is open|are on the|is on the)\b|\bif you(?: want|'d like| would like)${STANDALONE_IF_AUTONOMY_TAIL}`,
  'i'
);

const STANDALONE_WONDER_OR_NOTICE_OPENER_REGEX =
  /^(?:i wonder|i'm wondering|i am wondering|i notice|i'm noticing|i am noticing)$/i;

const POLITE_CONDITIONAL_MODAL_START_REGEX =
  /^(?:please\s+)?(?:could|would)\s+(?:you|we)\b/i;

const STANDALONE_AUTONOMY_SEGMENT_REGEX =
  /^(?:(?:and|or)\s+)?(?:['"(\[{\u201C\u2018]+\s*)?(?:when(?:ever)?\s+you(?:'re|\s+are)\s+ready|if\s+you(?:\s+want|'d\s+like|\s+would\s+like))(?:\s*['")\]}\u201D\u2019]+)?\s*[.!?]*$/i;

const CLAUSE_PREDICATE_REGEX =
  /\b(?:am|is|are|was|were|be|been|being|have|has|had|do|does|did|can|could|will|would|shall|should|may|might|must|need|needs|needed|want|wants|wanted|like|likes|getting|going|waiting|leaving|coming|starting|ending|running|taking|making|trying|let's|lets|[a-z]+'(?:re|ve|ll|d)|[a-z]+n't|[a-z]+'s\s+(?:ready|waiting|open|on|in|at|by|here|there|cold|warm|hot|late|done|time|getting|going|coming|leaving|starting|about|almost|already|still|not))\b/i;

/**
 * Normalize curly quotes/apostrophes (from iOS/macOS keyboards) to straight ASCII apostrophes
 * while preserving exact string length so character offsets remain 1:1 with the input text.
 */
export function normalizeQuotesKeepLength(text) {
  return text.replace(/[\u2018\u2019\u02BC`]/g, "'");
}

function splitOnPredicateBut(unit) {
  const results = [];
  let remaining = unit.trim();
  const butRegex = /\s+\bbut\b\s+/gi;

  while (remaining) {
    butRegex.lastIndex = 0;
    let splitDone = false;
    let match;
    while ((match = butRegex.exec(remaining)) !== null) {
      const left = remaining.slice(0, match.index).trim();
      const right = remaining.slice(match.index + match[0].length).trim();
      if (CLAUSE_PREDICATE_REGEX.test(left) && CLAUSE_PREDICATE_REGEX.test(right)) {
        results.push(left);
        remaining = right;
        splitDone = true;
        break;
      }
    }
    if (!splitDone) {
      results.push(remaining);
      break;
    }
  }

  return results;
}

function mergeCommaSegmentsInMajorUnit(rawSegments) {
  if (rawSegments.length <= 1) return rawSegments;
  const segments = [...rawSegments];

  // 1. Merge standalone wonder/notice openers ("I wonder, are the blue shoes softer?")
  for (let i = 0; i < segments.length - 1; ) {
    if (STANDALONE_WONDER_OR_NOTICE_OPENER_REGEX.test(segments[i])) {
      segments.splice(i, 2, `${segments[i]}, ${segments[i + 1]}`);
    } else {
      i += 1;
    }
  }

  // 2a. Merge leading coordinated noun-list items ("Socks, shoes, and coats are waiting...")
  const firstPredicateIdx = segments.findIndex((seg) => CLAUSE_PREDICATE_REGEX.test(seg));
  if (
    firstPredicateIdx >= 1 &&
    /\b(?:and|or)\b/i.test(segments[firstPredicateIdx])
  ) {
    segments.splice(0, firstPredicateIdx + 1, segments.slice(0, firstPredicateIdx + 1).join(', '));
  }

  // 2b. Merge trailing coordinated noun-list items ("Toothbrushes are waiting on the sink, the counter, and the shelf.")
  if (
    segments.length >= 2 &&
    /^(?:and|or)\b/i.test(segments[segments.length - 1]) &&
    !CLAUSE_PREDICATE_REGEX.test(segments[segments.length - 1])
  ) {
    let listStart = segments.length - 1;
    while (listStart > 0 && !CLAUSE_PREDICATE_REGEX.test(segments[listStart])) {
      listStart -= 1;
    }
    if (CLAUSE_PREDICATE_REGEX.test(segments[listStart])) {
      segments.splice(
        listStart,
        segments.length - listStart,
        segments.slice(listStart).join(', ')
      );
    }
  }

  // 3. Merge polite conditional modal + comma-attached standalone autonomy modifier
  // ("Could you please put your shoes on, when you're ready?", "When you're ready, could you please...")
  for (let i = 0; i < segments.length - 1; ) {
    const left = segments[i];
    const right = segments[i + 1];
    const isPoliteModalAutonomyPair =
      (POLITE_CONDITIONAL_MODAL_START_REGEX.test(left) &&
        STANDALONE_AUTONOMY_SEGMENT_REGEX.test(right)) ||
      (STANDALONE_AUTONOMY_SEGMENT_REGEX.test(left) &&
        POLITE_CONDITIONAL_MODAL_START_REGEX.test(right));

    if (isPoliteModalAutonomyPair) {
      segments.splice(i, 2, `${left}, ${right}`);
    } else {
      i += 1;
    }
  }

  return segments;
}

export function hasAllPositiveDeclarativeClauses(text) {
  if (typeof text !== 'string') return false;
  const normalized = normalizeQuotesKeepLength(text).trim();
  if (!normalized) return false;

  const sentenceMatches = normalized.match(/[^.!?\n]+(?:[.!?]+|\n|$)/g) || [];
  const majorUnits = sentenceMatches
    .flatMap((sentence) => sentence.split(/[;:]+|\s+(?:[\u2014\u2013]|--)\s+/))
    .flatMap((unit) => splitOnPredicateBut(unit))
    .map((unit) => unit.trim())
    .filter((unit) => /[a-z0-9]/i.test(unit));

  if (majorUnits.length === 0) return false;

  const clauses = majorUnits.flatMap((unit) => {
    const commaSegments = unit
      .split(/,+/)
      .map((seg) => seg.trim())
      .filter((seg) => /[a-z0-9]/i.test(seg));
    return mergeCommaSegmentsInMajorUnit(commaSegments);
  });

  return clauses.length > 0 && clauses.every((clause) => POSITIVE_DECLARATIVE_REGEX.test(clause));
}
