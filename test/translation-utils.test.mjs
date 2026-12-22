import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyVariationStateWithAbortRecovery,
  createIdleVariationRequest,
} from '../services/translationUtils.ts';

test('applyVariationStateWithAbortRecovery recovers another aborted card and applies cache-hit state without mutating previous', () => {
  const previous = {
    'card-1': {
      selectedKind: 'warmer',
      displayKind: 'shorter',
      pendingKind: 'warmer',
      isLoading: true,
      error: 'Previous error',
    },
    'card-2': {
      selectedKind: undefined,
      displayKind: undefined,
      pendingKind: undefined,
      isLoading: false,
      error: null,
    },
    'card-3': {
      selectedKind: 'similar',
      displayKind: 'similar',
      pendingKind: undefined,
      isLoading: false,
      error: null,
    },
  };

  const next = applyVariationStateWithAbortRecovery(previous, 'card-1', 'card-2', {
    selectedKind: 'more_playful',
    displayKind: 'more_playful',
    pendingKind: undefined,
    isLoading: false,
    error: null,
  });

  assert.notEqual(next, previous);
  assert.equal(previous['card-1'].isLoading, true);
  assert.equal(previous['card-1'].selectedKind, 'warmer');

  assert.deepEqual(next['card-1'], {
    selectedKind: 'shorter',
    displayKind: 'shorter',
    pendingKind: undefined,
    isLoading: false,
    error: null,
  });
  assert.deepEqual(next['card-2'], {
    selectedKind: 'more_playful',
    displayKind: 'more_playful',
    pendingKind: undefined,
    isLoading: false,
    error: null,
  });
  assert.deepEqual(next['card-3'], previous['card-3']);
});

test('applyVariationStateWithAbortRecovery restores undefined displayKind on another aborted card during loading transition', () => {
  const previous = {
    'card-1': {
      selectedKind: 'shorter',
      displayKind: undefined,
      pendingKind: 'shorter',
      isLoading: true,
      error: null,
    },
    'card-2': {
      selectedKind: 'similar',
      displayKind: 'similar',
      pendingKind: undefined,
      isLoading: false,
      error: null,
    },
  };

  const next = applyVariationStateWithAbortRecovery(previous, 'card-1', 'card-2', {
    selectedKind: 'warmer',
    displayKind: 'similar',
    pendingKind: 'warmer',
    isLoading: true,
    error: null,
  });

  assert.deepEqual(next['card-1'], {
    selectedKind: undefined,
    displayKind: undefined,
    pendingKind: undefined,
    isLoading: false,
    error: null,
  });
  assert.deepEqual(next['card-2'], {
    selectedKind: 'warmer',
    displayKind: 'similar',
    pendingKind: 'warmer',
    isLoading: true,
    error: null,
  });
});

test('applyVariationStateWithAbortRecovery does not overwrite target state on same-card reselection', () => {
  const previous = {
    'card-1': {
      selectedKind: 'warmer',
      displayKind: 'shorter',
      pendingKind: 'warmer',
      isLoading: true,
      error: null,
    },
    'card-2': {
      selectedKind: 'similar',
      displayKind: 'similar',
      pendingKind: undefined,
      isLoading: false,
      error: null,
    },
  };

  const next = applyVariationStateWithAbortRecovery(previous, 'card-1', 'card-1', {
    selectedKind: 'more_straightforward',
    displayKind: 'shorter',
    pendingKind: 'more_straightforward',
    isLoading: true,
    error: null,
  });

  assert.deepEqual(next['card-1'], {
    selectedKind: 'more_straightforward',
    displayKind: 'shorter',
    pendingKind: 'more_straightforward',
    isLoading: true,
    error: null,
  });
  assert.deepEqual(next['card-2'], previous['card-2']);
});

test('applyVariationStateWithAbortRecovery ignores null or missing abortedSourceId without creating stray entries', () => {
  const previous = {
    'card-1': {
      selectedKind: 'similar',
      displayKind: 'similar',
      pendingKind: undefined,
      isLoading: false,
      error: null,
    },
  };

  const withNullAbort = applyVariationStateWithAbortRecovery(previous, null, 'card-2', {
    selectedKind: 'shorter',
    displayKind: 'shorter',
    pendingKind: undefined,
    isLoading: false,
    error: null,
  });

  assert.deepEqual(Object.keys(withNullAbort).sort(), ['card-1', 'card-2']);
  assert.deepEqual(withNullAbort['card-1'], previous['card-1']);

  const withMissingAbort = applyVariationStateWithAbortRecovery(previous, 'missing-card', 'card-2', {
    selectedKind: 'longer',
    displayKind: undefined,
    pendingKind: 'longer',
    isLoading: true,
    error: null,
  });

  assert.deepEqual(Object.keys(withMissingAbort).sort(), ['card-1', 'card-2']);
  assert.equal('missing-card' in withMissingAbort, false);
  assert.deepEqual(withMissingAbort['card-1'], previous['card-1']);
  assert.deepEqual(withMissingAbort['card-2'], {
    selectedKind: 'longer',
    displayKind: undefined,
    pendingKind: 'longer',
    isLoading: true,
    error: null,
  });
});

test('createIdleVariationRequest returns null request fields and preserves requestId', () => {
  assert.deepEqual(createIdleVariationRequest(), {
    controller: null,
    requestId: 0,
    sourceId: null,
    variationKind: null,
  });

  assert.deepEqual(createIdleVariationRequest(7), {
    controller: null,
    requestId: 7,
    sourceId: null,
    variationKind: null,
  });
});
