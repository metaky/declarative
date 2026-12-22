import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_MAX_RATE_LIMIT_ENTRIES,
  RATE_LIMIT_CLEANUP_INTERVAL_MS,
  checkRateLimit,
  createRateLimiter,
  parseMaxRateLimitEntries,
  pruneExpiredRateLimitEntries,
} from '../services/rateLimiter.js';

test('checkRateLimit enforces per-IP limits and computes wait seconds accurately', () => {
  const log = new Map();
  let currentTime = 1_000_000;

  assert.deepEqual(checkRateLimit(log, '198.51.100.1', 2, 60_000, { maxEntries: 10, now: currentTime }), { limited: false });
  currentTime += 5_000;
  assert.deepEqual(checkRateLimit(log, '198.51.100.1', 2, 60_000, { maxEntries: 10, now: currentTime }), { limited: false });

  currentTime += 5_000; // 10s after first request -> 50s remaining
  assert.deepEqual(checkRateLimit(log, '198.51.100.1', 2, 60_000, { maxEntries: 10, now: currentTime }), { limited: true, wait: 50 });

  // Advance past the first request's window (60s after 1_000_000)
  currentTime = 1_060_000;
  assert.deepEqual(checkRateLimit(log, '198.51.100.1', 2, 60_000, { maxEntries: 10, now: currentTime }), { limited: false });
  assert.equal(log.get('198.51.100.1').length, 2);
});

test('checkRateLimit caps map.size at maxEntries and evicts the least-recently-used key', () => {
  const log = new Map();
  const maxEntries = 3;
  let currentTime = 10_000;

  checkRateLimit(log, 'ip-1', 5, 60_000, { maxEntries, now: currentTime += 100 });
  checkRateLimit(log, 'ip-2', 5, 60_000, { maxEntries, now: currentTime += 100 });
  checkRateLimit(log, 'ip-3', 5, 60_000, { maxEntries, now: currentTime += 100 });
  assert.equal(log.size, 3);
  assert.deepEqual([...log.keys()], ['ip-1', 'ip-2', 'ip-3']);

  // Refresh ip-1 recency so ip-2 becomes the least recently used key
  checkRateLimit(log, 'ip-1', 5, 60_000, { maxEntries, now: currentTime += 100 });
  assert.deepEqual([...log.keys()], ['ip-2', 'ip-3', 'ip-1']);

  // Inserting ip-4 must evict ip-2 and keep map.size capped at maxEntries
  checkRateLimit(log, 'ip-4', 5, 60_000, { maxEntries, now: currentTime += 100 });
  assert.equal(log.size, 3);
  assert.equal(log.has('ip-2'), false);
  assert.deepEqual([...log.keys()], ['ip-3', 'ip-1', 'ip-4']);
});

test('checkRateLimit refreshes recency on rate-limited hits so active abusers stay tracked', () => {
  const log = new Map();
  const maxEntries = 2;
  let currentTime = 50_000;

  // ip-abuser reaches its limit of 1 request
  assert.deepEqual(checkRateLimit(log, 'ip-abuser', 1, 60_000, { maxEntries, now: currentTime += 100 }), { limited: false });
  assert.deepEqual(checkRateLimit(log, 'ip-idle', 1, 60_000, { maxEntries, now: currentTime += 100 }), { limited: false });

  // ip-abuser hits again and is limited, refreshing its recency ahead of ip-idle
  const blocked = checkRateLimit(log, 'ip-abuser', 1, 60_000, { maxEntries, now: currentTime += 100 });
  assert.equal(blocked.limited, true);
  assert.deepEqual([...log.keys()], ['ip-idle', 'ip-abuser']);

  // New IP arrives; ip-idle is evicted instead of ip-abuser
  checkRateLimit(log, 'ip-new', 1, 60_000, { maxEntries, now: currentTime += 100 });
  assert.equal(log.size, 2);
  assert.equal(log.has('ip-idle'), false);
  assert.equal(log.has('ip-abuser'), true);

  // ip-abuser remains rate-limited
  const stillBlocked = checkRateLimit(log, 'ip-abuser', 1, 60_000, { maxEntries, now: currentTime += 100 });
  assert.equal(stillBlocked.limited, true);
});

test('checkRateLimit prunes expired entries before evicting active keys at capacity', () => {
  const log = new Map();
  const maxEntries = 3;
  const windowMs = 60_000;

  // Two early keys at t=0 and t=1_000, one recent key at t=50_000
  checkRateLimit(log, 'expired-1', 5, windowMs, { maxEntries, now: 0 });
  checkRateLimit(log, 'expired-2', 5, windowMs, { maxEntries, now: 1_000 });
  checkRateLimit(log, 'active-1', 5, windowMs, { maxEntries, now: 50_000 });
  assert.equal(log.size, 3);

  // At t=65_000, expired-1 and expired-2 are outside the 60s window while active-1 is still active
  checkRateLimit(log, 'new-1', 5, windowMs, { maxEntries, now: 65_000 });
  assert.equal(log.size, 2);
  assert.equal(log.has('expired-1'), false);
  assert.equal(log.has('expired-2'), false);
  assert.equal(log.has('active-1'), true);
  assert.equal(log.has('new-1'), true);
});

test('createRateLimiter binds maxEntries and keeps map bounded under high-cardinality traffic', () => {
  let currentTime = 1_000_000;
  const maxEntries = 25;
  const limiter = createRateLimiter({ maxEntries, now: () => currentTime });
  const log = new Map();

  // Canary IP fills its 3-request limit
  for (let i = 0; i < 3; i += 1) {
    assert.equal(limiter(log, '2001:db8:ffff::1', 3, 60_000).limited, false);
    currentTime += 10;
  }
  assert.equal(limiter(log, '2001:db8:ffff::1', 3, 60_000).limited, true);

  // Flood with 100 distinct IPv6 addresses
  for (let i = 0; i < 100; i += 1) {
    currentTime += 10;
    const result = limiter(log, `2001:db8:1::${i}`, 3, 60_000);
    assert.equal(result.limited, false);
    assert.ok(log.size <= maxEntries, `map size ${log.size} exceeded cap ${maxEntries}`);
  }

  assert.equal(log.size, maxEntries);
  assert.equal(log.has('2001:db8:ffff::1'), false, 'oldest canary key should be evicted');

  // Active throttling for a recent IP still works
  const activeIp = '2001:db8:1::99';
  assert.equal(limiter(log, activeIp, 3, 60_000).limited, false);
  assert.equal(limiter(log, activeIp, 3, 60_000).limited, false);
  assert.equal(limiter(log, activeIp, 3, 60_000).limited, true);
});

test('pruneExpiredRateLimitEntries removes expired keys and trims stale timestamps', () => {
  const log = new Map([
    ['fully-expired', [1_000, 2_000]],
    ['partially-expired', [5_000, 55_000]],
    ['all-active', [60_000]],
  ]);

  const pruned = pruneExpiredRateLimitEntries(log, 60_000, 70_000);
  assert.equal(pruned, 1);
  assert.equal(log.has('fully-expired'), false);
  assert.deepEqual(log.get('partially-expired'), [55_000]);
  assert.deepEqual(log.get('all-active'), [60_000]);
  assert.deepEqual([...log.keys()], ['partially-expired', 'all-active']);
});

test('parseMaxRateLimitEntries validates positive integer inputs and falls back safely', () => {
  assert.equal(DEFAULT_MAX_RATE_LIMIT_ENTRIES, 10_000);
  assert.equal(RATE_LIMIT_CLEANUP_INTERVAL_MS, 60_000);
  assert.equal(parseMaxRateLimitEntries(undefined), 10_000);
  assert.equal(parseMaxRateLimitEntries(''), 10_000);
  assert.equal(parseMaxRateLimitEntries('500'), 500);
  assert.equal(parseMaxRateLimitEntries(2500), 2500);
  assert.equal(parseMaxRateLimitEntries('0'), 10_000);
  assert.equal(parseMaxRateLimitEntries('-10'), 10_000);
  assert.equal(parseMaxRateLimitEntries('10.5'), 10_000);
  assert.equal(parseMaxRateLimitEntries('not-a-number'), 10_000);
});
