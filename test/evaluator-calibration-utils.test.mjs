import assert from 'node:assert/strict';
import test from 'node:test';

import {
  formatVerdicts,
  normalizeVerdict,
  verdictCounts,
} from '../scripts/evaluator-calibration-utils.mjs';

test('normalizeVerdict maps known aliases and returns null for unrecognized values', () => {
  assert.equal(normalizeVerdict('Pass'), 'Pass');
  assert.equal(normalizeVerdict('good'), 'Pass');
  assert.equal(normalizeVerdict('Excellent'), 'Pass');
  assert.equal(normalizeVerdict('pass with reservations'), 'Borderline');
  assert.equal(normalizeVerdict('borderline pass'), 'Borderline');
  assert.equal(normalizeVerdict('weak'), 'Fail');
  assert.equal(normalizeVerdict('failure'), 'Fail');
  assert.equal(normalizeVerdict('Needs Review'), null);
  assert.equal(normalizeVerdict(null), null);
});

test('verdictCounts tallies normalized verdicts and defaults unrecognized values to Unknown', () => {
  const items = [
    { verdict: 'Pass' },
    { verdict: 'excellent' },
    { verdict: 'borderline pass' },
    { verdict: 'weak' },
    { verdict: 'Needs Review' },
    { verdict: undefined },
  ];

  assert.deepEqual(
    verdictCounts(items, (item) => item.verdict),
    {
      Pass: 2,
      Borderline: 1,
      Fail: 1,
      Unknown: 2,
    },
  );
});

test('verdictCounts supports custom normalizer and unknownFallback for unrecognized verdicts', () => {
  const items = [
    { verdict: 'good' },
    { verdict: 'Custom Verdict' },
    { verdict: '' },
    { verdict: null },
  ];

  assert.deepEqual(
    verdictCounts(items, (item) => item.verdict, {
      unknownFallback: (raw) => raw || 'Unknown',
    }),
    {
      Pass: 1,
      'Custom Verdict': 1,
      Unknown: 2,
    },
  );

  assert.deepEqual(
    verdictCounts(items, (item) => item.verdict, {
      normalize: (raw) => normalizeVerdict(raw) ?? (raw || 'Unknown'),
    }),
    {
      Pass: 1,
      'Custom Verdict': 1,
      Unknown: 2,
    },
  );
});

test('formatVerdicts renders Pass, Borderline, and Fail counts with zero defaults', () => {
  assert.equal(formatVerdicts({}), 'Pass 0, Borderline 0, Fail 0');
  assert.equal(formatVerdicts({ Pass: 3, Fail: 1 }), 'Pass 3, Borderline 0, Fail 1');
  assert.equal(formatVerdicts({ Pass: 4, Borderline: 2, Fail: 5, Unknown: 1 }), 'Pass 4, Borderline 2, Fail 5');
});
