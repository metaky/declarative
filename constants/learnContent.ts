import type { DemandCategory } from '../services/demandRadar';
import type { ToneName } from './tones';

export type NamedTone = Exclude<ToneName, 'Default'>;

export interface HiddenDemandToken {
  readonly id: string;
  readonly text: string;
  /** Trailing space before the next token defaults to true unless omitted on the last token. */
  readonly spaceAfter?: boolean;
  readonly isDemand: boolean;
  /** Required when isDemand is true; binds color, underline, icon, and legend to CATEGORY_METADATA. */
  readonly category?: DemandCategory;
  /** Short learner-friendly label shown under/inside the revealed token (e.g., "Disguised question"). */
  readonly tagLabel?: string;
  /** Coaching explanation shown when a demand token is tapped or revealed. */
  readonly coachingNote?: string;
  /** Warm, non-shaming explanation shown when a neutral phrase is tapped. */
  readonly neutralHint?: string;
}

export interface HiddenDemandPrompt {
  readonly id: string;
  readonly contextLabel: string;
  /** Exact reconstructed sentence sent to prefillTranslator(). */
  readonly fullSentence: string;
  readonly tokens: readonly HiddenDemandToken[];
  readonly swapText: string;
  readonly whyItWorks: string;
}

export interface FourTonesPhrase {
  readonly standard: string;
  readonly fewerWords: string;
  readonly whyItHelps: string;
}

export interface FourTonesScenario {
  readonly id: string;
  readonly label: string;
  readonly imperativePrompt: string;
  readonly sampleInterest: string;
  readonly phrases: Record<NamedTone, FourTonesPhrase>;
}

export interface CapacityLadderTier {
  readonly id: 'steady' | 'stressed' | 'meltdown';
  readonly badge: string;
  readonly title: string;
  readonly description: string;
  readonly example: string;
  readonly whenToUse: string;
  readonly cardClassName: string;
  readonly badgeClassName: string;
  readonly exampleClassName: string;
}

export interface HiddenDemandPattern {
  readonly id: string;
  readonly category: DemandCategory;
  readonly title: string;
  readonly badgeLabel: string;
  readonly summary: string;
  readonly soundsLike: string;
  readonly tryInstead: string;
}

/**
 * Curated quiz prompts for "Spot the Hidden Demand".
 * Prompts 2-6 align 1-to-1 with live scanDemand() categories. Prompt 1 intentionally splits
 * "Can you get your coat on" (rhetorical) and "right now?" (urgency) as distinct learning signals.
 */
export const HIDDEN_DEMAND_PROMPTS: readonly HiddenDemandPrompt[] = [
  {
    id: 'coat-and-tablet',
    contextLabel: 'Heading out the door',
    fullSentence:
      "Can you get your coat on right now? We're heading to Nana's. First coat, then tablet.",
    tokens: [
      {
        id: 't1',
        text: 'Can you get your coat on',
        isDemand: true,
        category: 'rhetorical',
        tagLabel: 'Disguised question',
        coachingNote:
          'Questions where "no" isn\'t really an option often register as covert commands, adding pressure on top of the task.',
      },
      {
        id: 't2',
        text: 'right now?',
        isDemand: true,
        category: 'urgency',
        tagLabel: 'Urgency',
        coachingNote:
          'Time pressure like "right now" spikes adrenaline and turns a transition into a threat-feeling emergency.',
      },
      {
        id: 't3',
        text: "We're heading to Nana's.",
        isDemand: false,
        neutralHint:
          'That sentence simply shares the plan—pure information with no command attached.',
      },
      {
        id: 't4',
        text: 'First coat, then tablet.',
        spaceAfter: false,
        isDemand: true,
        category: 'threat',
        tagLabel: 'Ultimatum / First–Then',
        coachingNote:
          'First/then contingencies feel like external control over privileges, which often triggers instant pushback.',
      },
    ],
    swapText: "It looks chilly for the ride to Nana's — coats are on the hooks.",
    whyItWorks:
      'Shares weather and location facts while dropping the disguised question, urgency, and tablet condition.',
  },
  {
    id: 'mealtime-hands',
    contextLabel: 'Before dinner',
    fullSentence:
      "Pasta's ready. I need you to wash your hands immediately. There's garlic bread on the counter.",
    tokens: [
      {
        id: 't1',
        text: "Pasta's ready.",
        isDemand: false,
        neutralHint: "That's a calm observation sharing useful info about dinner.",
      },
      {
        id: 't2',
        text: 'I need you to wash your hands',
        isDemand: true,
        category: 'imperative',
        tagLabel: 'Adult-centered demand',
        coachingNote:
          '"I need you to..." removes choice and adds emotional weight by making the child feel responsible for the adult\'s need.',
      },
      {
        id: 't3',
        text: 'immediately.',
        isDemand: true,
        category: 'urgency',
        tagLabel: 'Urgency',
        coachingNote:
          '"Immediately" compresses the window to transition, making the nervous system slam on the brakes.',
      },
      {
        id: 't4',
        text: "There's garlic bread on the counter.",
        spaceAfter: false,
        isDemand: false,
        neutralHint: 'Just a tasty detail—zero expectation or command.',
      },
    ],
    swapText: 'Pasta and garlic bread are on the counter. The warm soap is by the sink.',
    whyItWorks:
      'Keeps the helpful dinner and sink cues while removing the obligation frame and rush.',
  },
  {
    id: 'hallway-legos',
    contextLabel: 'Picking up a mess',
    fullSentence:
      'There are Legos across the hallway. You never put them away. How many times do I have to ask? The big blue bin is empty.',
    tokens: [
      {
        id: 't1',
        text: 'There are Legos across the hallway.',
        isDemand: false,
        neutralHint: "Just naming what's visible—factual and blame-free.",
      },
      {
        id: 't2',
        text: 'You never put them away.',
        isDemand: true,
        category: 'absolute',
        tagLabel: 'Absolute',
        coachingNote:
          'All-or-nothing words like "never" feel accusatory and pull focus toward defending against blame instead of solving the problem.',
      },
      {
        id: 't3',
        text: 'How many times do I have to ask?',
        isDemand: true,
        category: 'rhetorical',
        tagLabel: 'Pressure question',
        coachingNote:
          'Rhetorical questions act like a trap with no safe answer, putting a PDA nervous system straight into defense.',
      },
      {
        id: 't4',
        text: 'The big blue bin is empty.',
        spaceAfter: false,
        isDemand: false,
        neutralHint: 'Quietly points out an option without telling anyone to use it.',
      },
    ],
    swapText:
      'Whoa, barefoot-Lego minefield in the hallway. The big blue bin is open if they need a parking spot.',
    whyItWorks:
      'Drops shame and rhetorical pressure while inviting problem-solving with a light observation.',
  },
  {
    id: 'classroom-lineup',
    contextLabel: 'School transition',
    fullSentence:
      "Art time is wrapping up. Good listeners get in line. Don't run in the hall. We're heading to the gym next.",
    tokens: [
      {
        id: 't1',
        text: 'Art time is wrapping up.',
        isDemand: false,
        neutralHint: 'Neutral heads-up about a routine shift—no demand aimed at anyone.',
      },
      {
        id: 't2',
        text: 'Good listeners get in line.',
        isDemand: true,
        category: 'negative',
        tagLabel: 'Praise pressure',
        coachingNote:
          'Praise-pressure implies that struggling or needing extra time makes someone "bad," spiking anxiety and pushback.',
      },
      {
        id: 't3',
        text: "Don't run in the hall.",
        isDemand: true,
        category: 'negative',
        tagLabel: 'Negative framing',
        coachingNote:
          '"Don\'t..." highlights the forbidden action and adds restriction without showing a safe, clear path.',
      },
      {
        id: 't4',
        text: "We're heading to the gym next.",
        spaceAfter: false,
        isDemand: false,
        neutralHint: 'Helpful predictability about what happens next.',
      },
    ],
    swapText:
      "Art time is wrapping up, and the gym doors open in two minutes. I'm heading toward the hallway.",
    whyItWorks:
      'Replaces praise-pressure and "don\'t" phrasing with predictable timing and adult modeling.',
  },
  {
    id: 'homework-switch',
    contextLabel: 'After-school routine',
    fullSentence:
      "Your math folder is in your backpack. Let's get your homework started before it gets too late, or no Switch tonight.",
    tokens: [
      {
        id: 't1',
        text: 'Your math folder is in your backpack.',
        isDemand: false,
        neutralHint: 'Plain, helpful location information with zero pressure.',
      },
      {
        id: 't2',
        text: "Let's get your homework started",
        isDemand: true,
        category: 'imperative',
        tagLabel: "Disguised 'Let's'",
        coachingNote:
          '"Let\'s..." sounds collaborative to adults, but when directing a specific task it still reads as a disguised demand.',
      },
      {
        id: 't3',
        text: 'before it gets too late,',
        isDemand: true,
        category: 'urgency',
        tagLabel: 'Urgency',
        coachingNote:
          'Vague time pressure adds looming dread without giving a clear, calm anchor.',
      },
      {
        id: 't4',
        text: 'or no Switch tonight.',
        spaceAfter: false,
        isDemand: true,
        category: 'threat',
        tagLabel: 'Ultimatum',
        coachingNote:
          'Ultimatums make safety and downtime feel under attack, shifting the brain into survival mode.',
      },
    ],
    swapText:
      "Your math folder is on the kitchen table whenever you're ready to look at page one together.",
    whyItWorks:
      'Lowers the start barrier to one small step while removing the disguised directive, clock pressure, and threat.',
  },
  {
    id: 'sibling-controller',
    contextLabel: 'Big feelings & conflict',
    fullSentence:
      "Both of you wanted the red controller. You're being way too loud. This happens every single time. Apologize to your brother.",
    tokens: [
      {
        id: 't1',
        text: 'Both of you wanted the red controller.',
        isDemand: false,
        neutralHint: 'Reflects the situation neutrally without taking sides or assigning blame.',
      },
      {
        id: 't2',
        text: "You're being way too loud.",
        isDemand: true,
        category: 'negative',
        tagLabel: 'Evaluative framing',
        coachingNote:
          'Commenting on "how you\'re being" triggers shame and defensiveness instead of helping lower the energy.',
      },
      {
        id: 't3',
        text: 'This happens every single time.',
        isDemand: true,
        category: 'absolute',
        tagLabel: 'Absolute',
        coachingNote:
          'Exaggerations like "every single time" feel permanent and hopeless, making it harder to reset.',
      },
      {
        id: 't4',
        text: 'Apologize to your brother.',
        spaceAfter: false,
        isDemand: true,
        category: 'imperative',
        tagLabel: 'Direct demand',
        coachingNote:
          'Forced apologies demand compliance during dysregulation and usually deepen resentment rather than empathy.',
      },
    ],
    swapText:
      "Both of you wanted the red controller — that's a tough spot. My ears need a quick breather while we figure out a turn plan.",
    whyItWorks:
      'Validates the tension, names your own sensory limit instead of criticizing, and leaves space for repair once everyone is calm.',
  },
];

export const FOUR_TONES_SCENARIOS: readonly FourTonesScenario[] = [
  {
    id: 'leaving-the-park',
    label: 'Leaving the park',
    imperativePrompt: 'Time to go! Get off the swings right now, we have to leave.',
    sampleInterest: 'Minecraft',
    phrases: {
      Straightforward: {
        standard: "We're heading to the car in five minutes — two more pushes if you want them.",
        fewerWords: 'Five minutes until the car.',
        whyItHelps:
          'Gives a clear, neutral time anchor without bossiness, urgency, or a surprise transition.',
      },
      Humorous: {
        standard: "My feet just got a text from the car saying it's lonely in the parking lot.",
        fewerWords: 'The car says it misses us.',
        whyItHelps:
          'Playful absurdity interrupts transition anxiety so shifting gears feels light instead of forced.',
      },
      Equalizing: {
        standard: 'I bet you know the fastest shortcut back to the car — lead the way.',
        fewerWords: 'You pick our shortcut to the car.',
        whyItHelps:
          'Handing over leadership lowers the threat of adult authority and restores a sense of agency.',
      },
      'Interest Based': {
        standard:
          'Feels like sunset in Minecraft — probably time to head back to home base before creepers spawn.',
        fewerWords: 'Sunset soon — back to home base.',
        whyItHelps:
          'Framing the departure through a favorite world turns leaving into an engaging, familiar mission.',
      },
    },
  },
  {
    id: 'ending-screen-time',
    label: 'Ending screen time',
    imperativePrompt: 'Turn the tablet off now, your timer went off five minutes ago.',
    sampleInterest: 'Pokémon',
    phrases: {
      Straightforward: {
        standard: 'The tablet timer wrapped up — the charger is plugged in on the kitchen counter.',
        fewerWords: "Timer's up. Charger's on the counter.",
        whyItHelps:
          'States the factual endpoint and where the tablet goes without scolding about the extra five minutes.',
      },
      Humorous: {
        standard: "Whoa, the tablet looks sleepy — I think it's begging for a nap on the charger.",
        fewerWords: "Tablet's getting sleepy for its charger.",
        whyItHelps:
          'Externalizes the transition onto a silly object so ending screen time feels collaborative rather than punitive.',
      },
      Equalizing: {
        standard:
          "I'm terrible at spotting good save points — you decide the right spot to pause.",
        fewerWords: 'Your call on the save point.',
        whyItHelps:
          'Trusts their judgment and expertise, preventing the abrupt loss of control that spikes screen meltdowns.',
      },
      'Interest Based': {
        standard: 'Looks like the tablet needs a quick trip to the Pokémon Center to recharge its HP.',
        fewerWords: 'Pokémon Center recharge time for the tablet.',
        whyItHelps:
          'Turns plugging in the device into a positive in-game ritual instead of a sudden loss.',
      },
    },
  },
  {
    id: 'bedtime-teeth',
    label: 'Bedtime teeth',
    imperativePrompt: "Go upstairs and brush your teeth right now, it's bedtime.",
    sampleInterest: 'Dinosaurs',
    phrases: {
      Straightforward: {
        standard: "Toothpaste is out on the bathroom sink whenever you're ready to head upstairs.",
        fewerWords: 'Toothpaste is ready upstairs.',
        whyItHelps:
          'Shows the setup is ready and removes the rush so the routine feels open rather than commanded.',
      },
      Humorous: {
        standard:
          'I think the sugar bugs are throwing a disco party in there — wonder if mint foam crashes it.',
        fewerWords: 'Sugar bugs are having a tooth party.',
        whyItHelps:
          'Breaks late-evening fatigue and resistance with a lighthearted mental picture.',
      },
      Equalizing: {
        standard:
          'I always forget which teeth are hardest to reach — you could probably teach me the pro technique.',
        fewerWords: 'Show me the pro brushing trick.',
        whyItHelps:
          'Positions the child as the capable teacher, softening the end-of-day power struggle.',
      },
      'Interest Based': {
        standard:
          'Even a T-Rex has to keep those giant chompers sharp — the bathroom is open for dino teeth.',
        fewerWords: 'T-Rex chomper tune-up by the sink.',
        whyItHelps: 'Connects a boring hygiene demand directly to an exciting passion.',
      },
    },
  },
  {
    id: 'car-for-school',
    label: 'Getting in the car',
    imperativePrompt: 'Get in the car! We are going to be late for school.',
    sampleInterest: 'LEGO',
    phrases: {
      Straightforward: {
        standard: 'The car engine is warming up and backpacks are in the back seat.',
        fewerWords: "Car's warming up. Backpacks are inside.",
        whyItHelps:
          'Shares readiness facts without transferring morning panic onto a demand-sensitive nervous system.',
      },
      Humorous: {
        standard: 'The minivan spaceship is idling on the launchpad — seatbelts are ready for takeoff.',
        fewerWords: 'Spaceship is idling on the launchpad.',
        whyItHelps:
          'Lowers morning tension and invites play into one of the hardest daily transitions.',
      },
      Equalizing: {
        standard: "I haven't picked the morning playlist yet — whoever buckles in first gets DJ duty.",
        fewerWords: 'Front-seat DJ spot is open.',
        whyItHelps:
          'Offers real control over part of the ride instead of pushing harder on compliance.',
      },
      'Interest Based': {
        standard:
          "I wonder which LEGO build we're designing in our heads on the drive over today.",
        fewerWords: 'Car ride is LEGO idea time.',
        whyItHelps:
          'Anchors the transition in curiosity and a favorite interest rather than the school demand.',
      },
    },
  },
];

export const CAPACITY_LADDER_TIERS: readonly CapacityLadderTier[] = [
  {
    id: 'steady',
    badge: 'STEADY',
    title: 'Invite Curiosity',
    description:
      'When the nervous system feels safe and regulated, there is room for wondering, playful options, and teamwork.',
    example: '"I wonder which order feels best for our evening routine tonight."',
    whenToUse: 'Calm mornings, unhurried weekends, or planning ahead together.',
    cardClassName: 'bg-emerald-50/60 border-emerald-200',
    badgeClassName: 'bg-emerald-100 text-emerald-900',
    exampleClassName: 'bg-white border-emerald-200/80 text-gray-800',
  },
  {
    id: 'stressed',
    badge: 'STRESSED / TRANSITIONING',
    title: 'Keep It Brief & Factual',
    description:
      'As stress rises, drop questions, explanations, and follow-up nudges. Offer one calm, concrete fact and give space.',
    example: '"The library closes in ten minutes. Our tote bag is by the bench."',
    whenToUse: 'Rushed mornings, screen transitions, hunger, or after-school restraint collapse.',
    cardClassName: 'bg-amber-50/60 border-amber-200',
    badgeClassName: 'bg-amber-100 text-amber-900',
    exampleClassName: 'bg-white border-amber-200/80 text-gray-800',
  },
  {
    id: 'meltdown',
    badge: 'MELTDOWN / SHUTDOWN',
    title: 'Minimal Words, Safety First',
    description:
      'Skip instructions and problem-solving completely. Focus on quiet presence, lowered sensory load, and felt safety.',
    example: '"I\'m right here. You\'re safe."',
    whenToUse: 'Acute overwhelm, fight/flight/freeze, yelling, hiding, or shutdown.',
    cardClassName: 'bg-rose-50/60 border-rose-200',
    badgeClassName: 'bg-rose-100 text-rose-900',
    exampleClassName: 'bg-white border-rose-200/80 text-gray-800',
  },
];

export const HIDDEN_DEMAND_PATTERNS: readonly HiddenDemandPattern[] = [
  {
    id: 'disguised-questions',
    category: 'rhetorical',
    title: 'Disguised & Pressure Questions',
    badgeLabel: 'Question trap',
    summary:
      'Questions where "no" isn\'t truly safe—or rhetorical questions rooted in frustration—corner a nervous system into defense.',
    soundsLike: 'Can you pick up your backpack?',
    tryInstead: 'Your backpack is right by the mudroom bench.',
  },
  {
    id: 'urgency-time-pressure',
    category: 'urgency',
    title: 'Urgency & Time Pressure',
    badgeLabel: 'Time pressure',
    summary:
      'Rushing words and countdowns spike adrenaline, turning everyday shifts into threat-feeling emergencies.',
    soundsLike: "Hurry up, we're late!",
    tryInstead: 'The car pulls out at eight — ten minutes left.',
  },
  {
    id: 'adult-centered-frames',
    category: 'imperative',
    title: 'Adult-Centered & Obligation Frames',
    badgeLabel: 'Hidden directive',
    summary:
      'Softened directives like "I need you to..." or "Let\'s..." still remove autonomy and add emotional weight.',
    soundsLike: 'I need you to put your coat on.',
    tryInstead: 'It looks chilly outside — coats are on the hooks.',
  },
  {
    id: 'absolutes',
    category: 'absolute',
    title: 'Absolutes',
    badgeLabel: 'All-or-nothing',
    summary:
      'Words like "always" or "never" feel accusatory and permanent, pushing focus toward self-defense instead of reset.',
    soundsLike: 'You never hang up your towel.',
    tryInstead: 'The damp towel is still on the bath mat.',
  },
  {
    id: 'ultimatums-first-then',
    category: 'threat',
    title: 'Ultimatums & First/Then',
    badgeLabel: 'Conditional',
    summary:
      'Countdowns and "first X, then Y" bargains signal that safety or privileges are controlled by someone else.',
    soundsLike: 'First homework, then tablet.',
    tryInstead: 'Homework is on the desk for after snack.',
  },
  {
    id: 'negative-praise-pressure',
    category: 'negative',
    title: 'Negative, Evaluative & Praise Pressure',
    badgeLabel: 'Shame / comparison',
    summary:
      'Telling someone what not to do—or comparing them to "good listeners"—raises mental load and shame.',
    soundsLike: 'Good listeners get in line.',
    tryInstead: "We're heading toward the gym door in two minutes.",
  },
];
