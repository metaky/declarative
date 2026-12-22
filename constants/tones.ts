export type ToneName =
  | 'Default'
  | 'Straightforward'
  | 'Humorous'
  | 'Equalizing'
  | 'Interest Based';

export interface ToneDefinition {
  readonly name: ToneName;
  readonly iconClassName: string;
  readonly description: string;
}

export const TONE_DEFINITIONS: readonly ToneDefinition[] = [
  {
    name: 'Default',
    iconClassName: 'text-gray-500',
    description: '',
  },
  {
    name: 'Straightforward',
    iconClassName: 'text-slate-500',
    description:
      'Short, clear, and low-pressure phrasing that gets to the point without sounding bossy, playful, or overexplained.',
  },
  {
    name: 'Humorous',
    iconClassName: 'text-amber-500',
    description:
      'Humor surprises the brain and breaks through anxiety, lowering defenses and making the interaction feel safe and fun.',
  },
  {
    name: 'Equalizing',
    iconClassName: 'text-teal-500',
    description:
      'Making the child feel more powerful or capable than the adult reduces the threat of authority, helping them feel safe enough to move forward.',
  },
  {
    name: 'Interest Based',
    iconClassName: 'text-indigo-500',
    description:
      'Connecting through their passions creates immediate safety and joy, significantly lowering the PDA threat response to everyday transitions.',
  },
];

export const NAMED_TONE_GUIDES: readonly ToneDefinition[] = TONE_DEFINITIONS.filter(
  (tone) => tone.description.length > 0
);
