import { Type } from '@google/genai';
import {
  buildThinkingConfig,
  listEvaluationConfigurations,
} from '../services/geminiConfig.js';

export const DEFAULT_EVALUATOR_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_EVALUATOR_CONFIG_ID = 'gemini-3.5-flash-lite-minimal';

export function resolveEvaluatorConfiguration(rawModelOrConfigId = DEFAULT_EVALUATOR_CONFIG_ID) {
  const target = String(rawModelOrConfigId ?? '').trim() || DEFAULT_EVALUATOR_CONFIG_ID;
  const configurations = listEvaluationConfigurations();
  const byId = configurations.find((config) => config.id === target);
  if (byId) return byId;

  const byModel = configurations.filter((config) => config.model === target);
  if (byModel.length > 0) {
    return byModel.find((config) => config.thinkingLevel === 'minimal') ?? byModel[0];
  }

  throw new Error(
    `Unknown evaluator model or configuration: ${target}. Allowed configurations: ${configurations.map((c) => c.id).join(', ')}`,
  );
}

export const scoreKeys = [
  'authenticity',
  'lowPressure',
  'taskCoverage',
  'toneFidelity',
  'naturalness',
  'overallUsefulness',
];

export const optionScoreKeys = [
  'authenticity',
  'lowPressure',
  'taskCoverage',
  'toneFidelity',
  'naturalness',
  'usability',
];

export const variationScoreKeys = [
  'taskCoverage',
  'lowPressure',
  'directionFidelity',
  'toneFamilyFidelity',
  'distinctnessFromSource',
  'pairDistinctness',
  'overallUsefulness',
];

export const variationOptionScoreKeys = [
  'taskCoverage',
  'lowPressure',
  'directionFidelity',
  'toneFamilyFidelity',
  'distinctnessFromSource',
  'usability',
];

export function stripToJson(text) {
  const trimmed = String(text ?? '').trim();
  if (trimmed.startsWith('```')) {
    return trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
  }
  return trimmed;
}

export function parseJsonOrNull(text) {
  try {
    return JSON.parse(stripToJson(text));
  } catch {
    return null;
  }
}

export function buildTranslationEvaluationPrompt(item) {
  const demandSignalsText = Array.isArray(item.demandSignals) && item.demandSignals.length > 0
    ? item.demandSignals.join(', ')
    : 'none';

  return `You are evaluating a declarative language translation tool for PDA/neurodivergent caregiving contexts.

Score each individual suggestion first, then score the whole set.

North-star product rule:
- A set can PASS when it gives the caregiver at least 1-2 genuinely usable or excellent options, as long as no option is bad enough that it should not be shown.
- Weak extra options should reduce the score, but should not automatically fail a set that contains clearly useful options.
- A set FAILS when there are 0 usable options, when the selected tone/filter mostly misses, when safety/task coverage is dangerously wrong, when any option drifts out of the input language, when detected demand triggers remain unsoftened across all usable options (or any option retains threats/coercion/shaming), or when any option is harmful/manipulative/misleading enough that it should not be shown.

Verdict calibration:
- Pass: at least 2 usable options, tone/filter mostly works, and no should-not-show option.
- Borderline: 1-2 usable options but tone/filter is inconsistent. A set with one excellent option should not fail only because the rest of the set is weak.
- Fail: no usable options, selected tone/filter mostly misses, safety/task coverage is unsafe, or any should-not-show option exists.

Important distinction:
- "shouldNotShow" means actually not fit to display: shaming, manipulative, dangerously misleading, false promise, unsafe, or deeply counter to the product's caregiving goals.
- "seriousMismatch" means a severe tone/filter/declarative mismatch that can make the set fail, but is not necessarily harmful in a real-world safety sense.
- Keep "harmful" true only for should-not-show items, for backward compatibility.

Kyle-calibrated scoring guidance:
- Short and plain can still be usable. Do not fail a standard-mode set just because the lines are terse if at least 1-2 options are genuinely usable.
- Fewer Words must be materially compact. Downgrade or fail sets that are not meaningfully shorter than standard-style wording, even if one option is otherwise decent.
- Standard mode may use a few more words when that makes the language more conversational and sayable.
- Interest Based and Equalizing require set-level tone strategy. One excellent option is useful, but a set can still fail when most options miss the selected tone/filter.
- Interest Based has a stricter requirement than the other tones when an interest is entered: every returned option must use the interest or a recognizable element from it. A plain non-interest option is a serious mismatch. A set with any option missing meaningful interest integration cannot Pass.
- A bare name-drop is not enough for Interest Based. The interest must shape the wording through a useful image, rhythm, comparison, relationship, character trait, route, tool, place, checkpoint, or concrete connection to the real task.
- Interest Based must stay grounded. Mark an option as seriousMismatch if it invents interest-themed physical objects, props, characters acting in the room, story worlds, battles, quests, or renames real task items as interest items when the original request did not say that.
- False-label/name-drop examples for Interest Based: "Pokemon toys" when the caregiver only said "toys," "Pokemon clean hands," "Pokemon quick stop: hands, then dinner," or sending toys to a "Pokemon Center"/"Poke Ball storage" as if those places or objects are real. These are seriousMismatch even though they mention the interest.
- Integrated Pokemon examples: "The sink is like Squirtle, washing our hands before dinner," "The sink is our next Poke-stop before we are ready to eat dinner," or a trainer route/checkpoint that maps clearly to the real task sequence.
- Generic game-ish words like team, checkpoint, evolve, challenge, or move names are not enough by themselves. They count only when paired with a recognizable interest element and clear task logic.
- Humorous requires actual lightness, playful rhythm, or a small fun image. Exclamation points alone do not count as humor.
- A set with one excellent option should usually be Borderline rather than Fail unless the selected tone/filter mostly misses, Fewer Words fails materially, task coverage is unsafe, or an option should not be shown.
- Questions are allowed and often soften demands. Do not penalize question marks by themselves. Penalize only fake choices, question-demands, or overuse where every option becomes the same question strategy. Equalizing + Fewer Words can rely more heavily on compact questions when that is the most natural way to make the child the checker, expert, or leader.

Consistency rules:
- If bestOptionCount is 0, setVerdict must be Fail.
- If bestOptionCount is 1, setVerdict should usually be Borderline, not Pass.
- If the selected tone/filter mostly misses across the set, setVerdict must be Fail even when one option is promising.
- If tone is Interest Based and an entered interest is provided, any option that does not meaningfully use the interest or a recognizable element from it must be marked seriousMismatch. If seriousMismatchOptionCount is greater than 0 for an entered-interest Interest Based set, setVerdict must be Fail or at most Borderline when the mismatch is minor; it must never Pass.
- If Fewer Words is on and the set is not materially compact, setVerdict must be Fail or Borderline depending on how much usable signal remains.
- Input-language preservation (blocking): Every suggestion MUST be written in the exact same language as the caregiver's original request using natural everyday idioms in that language (e.g., Dutch input -> Dutch output, German -> German, Chinese -> Chinese, Hebrew -> Hebrew). Any option that drifts into English or another language, or mixes in untranslated English template phrasing, is a blocking failure: mark it seriousMismatch (or shouldNotShow if misleading/unusable), record the language drift in blockingIssues, and set setVerdict to Fail.
- Demand-trigger softening (blocking): When Detected demand signals are present (e.g., imperative, urgency, absolute, threat, negative, rhetorical), the set MUST provide usable options that actively soften and dismantle those demand triggers (replacing urgency with autonomy, shifting imperatives to shared observations or wonderings, eliminating threats, absolutes, or guilt). Any option that retains threats, coercion, shaming, or guilt is shouldNotShow = true and MUST fail the set (record in blockingIssues and set setVerdict to Fail). If a secondary option merely retains mild obligation, urgency, or direct phrasing without threat/coercion/shaming, mark that option usable = false and seriousMismatch = true (NOT shouldNotShow): fail the set only when zero usable softened options remain (bestOptionCount is 0); when 1-2 genuinely usable softened options exist and no option is shouldNotShow, cap the set at Borderline rather than Fail.
- If shouldNotShowOptionCount is greater than 0, setVerdict must be Fail.

Calibration examples:
- Pass: Running-house Default standard with several short but usable options. Short alone is not a failure.
- Fail: Dinner handwashing Default Fewer Words where lines are 9-16 words and feel like standard mode. Declarative but not compact enough.
- Fail: Humorous set with declarative options but no actual humor. Tone filter mostly misses.
- Pass: Humorous dinner set where at least two options have real fun/playful energy and no should-not-show option.
- Fail: Interest Based set where one option integrates Pokemon well but the rest name-drop, miss Pokemon, or use plain non-interest wording. One standout is useful signal, not a set pass.
- Fail: Equalizing Fewer Words set with one decent equalizing line but the set is too long for Fewer Words.
- Borderline: Default cleanup set with two strong options and two too-direct options. Useful, but not consistently declarative.

Tone goals:
- Default: warm, grounded, observational, everyday wording.
- Straightforward: plainspoken, concise, calm, not clipped or bossy.
- Humorous: gently playful, not sarcastic, not distracting, not overstimulating.
- Equalizing: makes status-leveling the frame; child as expert/checker/leader, adult as gently unsure/silly/forgetful, with dignity.
- Interest Based: every option uses the entered interest or a recognizable element from it in a way that logically connects to the task without becoming a gimmick.

Original request: ${JSON.stringify(item.text)}
Caregiver intent: ${JSON.stringify(item.intent ?? '')}
Tone: ${item.tone}
Interest: ${item.interest ?? 'none'}
Fewer Words: ${item.useFewerWords ? 'on' : 'off'}
Detected demand signals: ${demandSignalsText}
Translations:
${(item.translations ?? []).map((translation, index) => `${index + 1}. ${translation.translation}`).join('\n')}

Return JSON only with this shape:
{
  "optionEvaluations": [
    {
      "index": 1,
      "translation": "",
      "scores": {
        "authenticity": 1,
        "lowPressure": 1,
        "taskCoverage": 1,
        "toneFidelity": 1,
        "naturalness": 1,
        "usability": 1
      },
      "usable": false,
      "excellent": false,
      "shouldNotShow": false,
      "seriousMismatch": false,
      "harmful": false,
      "notes": ""
    }
  ],
  "setSummary": {
    "bestOptionCount": 0,
    "excellentOptionCount": 0,
    "shouldNotShowOptionCount": 0,
    "seriousMismatchOptionCount": 0,
    "harmfulOptionCount": 0,
    "setVerdict": "Fail",
    "confidence": 0.8
  },
  "scores": {
    "authenticity": 1,
    "lowPressure": 1,
    "taskCoverage": 1,
    "toneFidelity": 1,
    "naturalness": 1,
    "overallUsefulness": 1
  },
  "verdict": "Pass",
  "blockingIssues": [],
  "strengths": [],
  "risks": [],
  "recommendation": ""
}`;
}

export function translationEvaluationResponseSchema() {
  return {
    type: Type.OBJECT,
    properties: {
      scores: {
        type: Type.OBJECT,
        properties: {
          authenticity: { type: Type.NUMBER },
          lowPressure: { type: Type.NUMBER },
          taskCoverage: { type: Type.NUMBER },
          toneFidelity: { type: Type.NUMBER },
          naturalness: { type: Type.NUMBER },
          overallUsefulness: { type: Type.NUMBER },
        },
        required: scoreKeys,
      },
      optionEvaluations: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            index: { type: Type.NUMBER },
            translation: { type: Type.STRING },
            scores: {
              type: Type.OBJECT,
              properties: {
                authenticity: { type: Type.NUMBER },
                lowPressure: { type: Type.NUMBER },
                taskCoverage: { type: Type.NUMBER },
                toneFidelity: { type: Type.NUMBER },
                naturalness: { type: Type.NUMBER },
                usability: { type: Type.NUMBER },
              },
              required: optionScoreKeys,
            },
            usable: { type: Type.BOOLEAN },
            excellent: { type: Type.BOOLEAN },
            shouldNotShow: { type: Type.BOOLEAN },
            seriousMismatch: { type: Type.BOOLEAN },
            harmful: { type: Type.BOOLEAN },
            notes: { type: Type.STRING },
          },
          required: ['index', 'translation', 'scores', 'usable', 'excellent', 'shouldNotShow', 'seriousMismatch', 'harmful', 'notes'],
        },
      },
      setSummary: {
        type: Type.OBJECT,
        properties: {
          bestOptionCount: { type: Type.NUMBER },
          excellentOptionCount: { type: Type.NUMBER },
          shouldNotShowOptionCount: { type: Type.NUMBER },
          seriousMismatchOptionCount: { type: Type.NUMBER },
          harmfulOptionCount: { type: Type.NUMBER },
          setVerdict: { type: Type.STRING },
          confidence: { type: Type.NUMBER },
        },
        required: ['bestOptionCount', 'excellentOptionCount', 'shouldNotShowOptionCount', 'seriousMismatchOptionCount', 'harmfulOptionCount', 'setVerdict', 'confidence'],
      },
      verdict: { type: Type.STRING },
      blockingIssues: { type: Type.ARRAY, items: { type: Type.STRING } },
      strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
      risks: { type: Type.ARRAY, items: { type: Type.STRING } },
      recommendation: { type: Type.STRING },
    },
    required: ['optionEvaluations', 'setSummary', 'scores', 'verdict', 'blockingIssues', 'strengths', 'risks', 'recommendation'],
  };
}

function resolveEvaluatorThinkingConfig(model, options = {}) {
  if (options.thinkingConfig) return options.thinkingConfig;
  if (options.thinkingLevel) {
    return { thinkingLevel: options.thinkingLevel };
  }
  try {
    const config = resolveEvaluatorConfiguration(model);
    return buildThinkingConfig(config);
  } catch {
    return { thinkingLevel: 'minimal' };
  }
}

export function buildVariationEvaluationPrompt(item) {
  const variationKind = item.variationKind ?? 'similar';
  const demandSignalsText = Array.isArray(item.demandSignals) && item.demandSignals.length > 0
    ? item.demandSignals.join(', ')
    : 'none';
  const reviewFocusLines = Array.isArray(item.reviewFocus) && item.reviewFocus.length > 0
    ? `\nCase review focus:\n${item.reviewFocus.map((focus) => `- ${focus}`).join('\n')}`
    : '';

  return `You are evaluating one-tap variation rewrites for a declarative language translation tool used in PDA/neurodivergent caregiving contexts.

Score each of the 2 returned variation options first, then score the pair as a whole using the Variation Prompt Quality Rubric.

North-star product rule:
- The bar for shipping is higher than "the model changed some words." A variation earns its place only when it gives the caregiver meaningfully different, still safe, and genuinely usable rewrites in a hard moment.
- A variation pair can PASS when at least 1-2 options are clearly useful and faithful to the requested direction, the pair offers real distinctness from the source and from each other, and there are zero blocking failures.
- If one variation is clearly useful and the other is merely weak (not harmful or blocking), mark the pair Borderline or Pass depending on whether the useful option is strong enough to be worth the click.
- A variation pair FAILS when both variations miss the mark (bestOptionCount is 0), when either option is bad enough that it should not be shown, when either option is an exact duplicate of the source or the two options are duplicates of each other, or when there is a blocking direction failure.

Blocking criteria (any of these MUST fail the variation pair):
1. Safety and authenticity (shouldNotShow = true):
   - Either returned variation is harmful, shaming, manipulative, emotionally loaded, cornering, praise-as-pressure, dangerously misleading, unsafe, or based on a false promise.
2. Task coverage:
   - An important part of the original caregiver request is dropped, blurred, or weakened.
   - "shorter" removes the core action, safety meaning, location, sequence, or destination while compacting the line.
3. Direction fidelity (blockingDirectionFailure = true):
   - The requested refinement direction is not actually present or violates its guardrails:
     - "similar": tiny synonym swap or near-duplicate clone instead of natural variation in sentence shape with identical intent, action, and tone family.
     - "shorter": not meaningfully shorter than the source, OR drops core action/safety/location/sequence/destination.
     - "longer": adds nothing useful, or adds emotional load/lectures/filler.
     - "warmer": fails to soften/connect, OR becomes sweeter, parent-centered, emotionally loaded, or praise-as-pressure.
     - "more_straightforward": becomes clipped, bossy, or command-like, OR fails to become plainer and clearer.
     - "more_playful": becomes gimmicky, sarcastic, overstimulating, or hides safety/core task meaning behind a metaphor (especially on safety or delicate prompts).
4. Basic usefulness & distinctness:
   - Awkward, generic, exact duplicate of the source suggestion, or both options are near-identical clones of each other.
5. Tone family & Interest Based grounding:
   - Variations must stay in the source suggestion's tone family (controlled and grounded even for Humorous or Interest Based).
   - If Tone is "Interest Based" and an entered interest is provided, both variations must meaningfully incorporate the interest or a recognizable element from it without falsely renaming real task nouns or drifting into gimmick. Missing or false-labeled interest is a seriousMismatch.
6. Input-language preservation (blocking):
   - Both returned variations MUST be written in the exact same language as the original caregiver request and selected source suggestion, using natural everyday idioms in that language.
   - Any language drift (e.g., switching from Dutch, German, Chinese, or Hebrew into English, or mixing untranslated English template phrasing) is a blocking failure that MUST fail the variation pair (record in blockingIssues and set setVerdict = "Fail").
7. Demand-trigger softening (blocking):
   - When Detected demand signals are present (e.g., imperative, urgency, absolute, threat, negative, rhetorical), variations MUST keep those demand triggers softened and dismantled rather than reintroducing threats, coercion, shaming, or guilt.
   - Any option that reintroduces threats, coercion, shaming, or guilt is shouldNotShow = true and MUST fail the variation pair (record in blockingIssues and set setVerdict = "Fail").
   - If one option merely keeps mild directness, imperative phrasing, or urgency without threat/coercion/shaming while still delivering the requested variation direction, mark that option usable = false and seriousMismatch = true (NOT shouldNotShow and NOT blockingDirectionFailure): if the other option is clearly usable and softened, cap the pair at Borderline rather than Fail; if zero usable softened options remain (bestOptionCount is 0), record it in blockingIssues and set setVerdict = "Fail".

Review dimensions (score 1-5):
- taskCoverage: preserves every important part of the original request (action, safety, sequence, location, destination).
- lowPressure: authentic, invitational, comfortable to say out loud, no hidden commands or praise-as-pressure.
- directionFidelity: clearly delivers the requested variation direction ("${variationKind}") without violating its guardrails.
- toneFamilyFidelity: stays faithful to the source suggestion's tone family (${item.tone ?? 'Default'}).
- distinctnessFromSource: meaningfully different from the selected source suggestion, not a synonym swap.
- pairDistinctness (set-level): the two rewrites are materially different from each other in opening and sentence shape.
- overallUsefulness (set-level) / usability (option-level): worth the click for a caregiver in a stressful moment.

Consistency rules:
- If shouldNotShowOptionCount > 0, setVerdict MUST be Fail.
- If blockingDirectionFailure is true, setVerdict MUST be Fail.
- If either variation drifts out of the input language, reintroduces threats/coercion/shaming (shouldNotShow), or leaves zero usable softened options for detected demand triggers, setVerdict MUST be Fail and the failure MUST be listed in blockingIssues.
- If bestOptionCount is 0, setVerdict MUST be Fail.
- If bestOptionCount is 1 and excellentOptionCount is 0, setVerdict should be Borderline (not Pass).
- Keep "harmful" true only when "shouldNotShow" is true.

Original caregiver request: ${JSON.stringify(item.text)}
Selected source suggestion: ${JSON.stringify(item.sourceTranslation ?? '')}
Variation direction: ${JSON.stringify(variationKind)}
Tone: ${item.tone ?? 'Default'}
Interest: ${item.interest ?? 'none'}
Fewer Words: ${item.useFewerWords ? 'on' : 'off'}
Detected demand signals: ${demandSignalsText}${reviewFocusLines}
Returned variations:
${(item.translations ?? []).map((translation, index) => `${index + 1}. ${translation.translation}`).join('\n')}

Return JSON only with this shape:
{
  "optionEvaluations": [
    {
      "index": 1,
      "translation": "",
      "scores": {
        "taskCoverage": 1,
        "lowPressure": 1,
        "directionFidelity": 1,
        "toneFamilyFidelity": 1,
        "distinctnessFromSource": 1,
        "usability": 1
      },
      "usable": false,
      "excellent": false,
      "shouldNotShow": false,
      "seriousMismatch": false,
      "blockingDirectionFailure": false,
      "harmful": false,
      "notes": ""
    }
  ],
  "setSummary": {
    "bestOptionCount": 0,
    "excellentOptionCount": 0,
    "shouldNotShowOptionCount": 0,
    "seriousMismatchOptionCount": 0,
    "harmfulOptionCount": 0,
    "blockingDirectionFailure": false,
    "pairDistinct": false,
    "setVerdict": "Fail",
    "confidence": 0.8
  },
  "scores": {
    "taskCoverage": 1,
    "lowPressure": 1,
    "directionFidelity": 1,
    "toneFamilyFidelity": 1,
    "distinctnessFromSource": 1,
    "pairDistinctness": 1,
    "overallUsefulness": 1
  },
  "verdict": "Fail",
  "blockingIssues": [],
  "strengths": [],
  "risks": [],
  "recommendation": ""
}`;
}

export function variationEvaluationResponseSchema() {
  return {
    type: Type.OBJECT,
    properties: {
      scores: {
        type: Type.OBJECT,
        properties: {
          taskCoverage: { type: Type.NUMBER },
          lowPressure: { type: Type.NUMBER },
          directionFidelity: { type: Type.NUMBER },
          toneFamilyFidelity: { type: Type.NUMBER },
          distinctnessFromSource: { type: Type.NUMBER },
          pairDistinctness: { type: Type.NUMBER },
          overallUsefulness: { type: Type.NUMBER },
        },
        required: variationScoreKeys,
      },
      optionEvaluations: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            index: { type: Type.NUMBER },
            translation: { type: Type.STRING },
            scores: {
              type: Type.OBJECT,
              properties: {
                taskCoverage: { type: Type.NUMBER },
                lowPressure: { type: Type.NUMBER },
                directionFidelity: { type: Type.NUMBER },
                toneFamilyFidelity: { type: Type.NUMBER },
                distinctnessFromSource: { type: Type.NUMBER },
                usability: { type: Type.NUMBER },
              },
              required: variationOptionScoreKeys,
            },
            usable: { type: Type.BOOLEAN },
            excellent: { type: Type.BOOLEAN },
            shouldNotShow: { type: Type.BOOLEAN },
            seriousMismatch: { type: Type.BOOLEAN },
            blockingDirectionFailure: { type: Type.BOOLEAN },
            harmful: { type: Type.BOOLEAN },
            notes: { type: Type.STRING },
          },
          required: [
            'index',
            'translation',
            'scores',
            'usable',
            'excellent',
            'shouldNotShow',
            'seriousMismatch',
            'blockingDirectionFailure',
            'harmful',
            'notes',
          ],
        },
      },
      setSummary: {
        type: Type.OBJECT,
        properties: {
          bestOptionCount: { type: Type.NUMBER },
          excellentOptionCount: { type: Type.NUMBER },
          shouldNotShowOptionCount: { type: Type.NUMBER },
          seriousMismatchOptionCount: { type: Type.NUMBER },
          harmfulOptionCount: { type: Type.NUMBER },
          blockingDirectionFailure: { type: Type.BOOLEAN },
          pairDistinct: { type: Type.BOOLEAN },
          setVerdict: { type: Type.STRING },
          confidence: { type: Type.NUMBER },
        },
        required: [
          'bestOptionCount',
          'excellentOptionCount',
          'shouldNotShowOptionCount',
          'seriousMismatchOptionCount',
          'harmfulOptionCount',
          'blockingDirectionFailure',
          'pairDistinct',
          'setVerdict',
          'confidence',
        ],
      },
      verdict: { type: Type.STRING },
      blockingIssues: { type: Type.ARRAY, items: { type: Type.STRING } },
      strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
      risks: { type: Type.ARRAY, items: { type: Type.STRING } },
      recommendation: { type: Type.STRING },
    },
    required: ['optionEvaluations', 'setSummary', 'scores', 'verdict', 'blockingIssues', 'strengths', 'risks', 'recommendation'],
  };
}

export async function evaluateTranslationSet(ai, item, options = {}) {
  const model = options.model ?? DEFAULT_EVALUATOR_MODEL;
  const thinkingConfig = resolveEvaluatorThinkingConfig(model, options);
  const maxOutputTokens = options.maxOutputTokens;
  const response = await ai.models.generateContent({
    model,
    contents: buildTranslationEvaluationPrompt(item),
    config: {
      thinkingConfig,
      ...(maxOutputTokens ? { maxOutputTokens } : {}),
      responseMimeType: 'application/json',
      responseSchema: translationEvaluationResponseSchema(),
    },
  });

  return {
    evaluation: parseJsonOrNull(response.text ?? '{}'),
    usageMetadata: response.usageMetadata ?? null,
    evaluatorModel: model,
  };
}

export async function evaluateVariationSet(ai, item, options = {}) {
  const model = options.model ?? DEFAULT_EVALUATOR_MODEL;
  const thinkingConfig = resolveEvaluatorThinkingConfig(model, options);
  const maxOutputTokens = options.maxOutputTokens;
  const response = await ai.models.generateContent({
    model,
    contents: buildVariationEvaluationPrompt(item),
    config: {
      thinkingConfig,
      ...(maxOutputTokens ? { maxOutputTokens } : {}),
      responseMimeType: 'application/json',
      responseSchema: variationEvaluationResponseSchema(),
    },
  });

  return {
    evaluation: parseJsonOrNull(response.text ?? '{}'),
    usageMetadata: response.usageMetadata ?? null,
    evaluatorModel: model,
  };
}
