export const DEFAULT_MAX_RATE_LIMIT_ENTRIES = 10_000;
export const RATE_LIMIT_CLEANUP_INTERVAL_MS = 60_000;

export function parseMaxRateLimitEntries(rawValue, fallback = DEFAULT_MAX_RATE_LIMIT_ENTRIES) {
  if (rawValue === undefined || rawValue === null || rawValue === '') {
    return fallback;
  }

  const parsed = typeof rawValue === 'number' ? rawValue : Number.parseInt(String(rawValue).trim(), 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0 || String(parsed) !== String(rawValue).trim()) {
    return fallback;
  }

  return parsed;
}

export function pruneExpiredRateLimitEntries(log, windowMs, now = Date.now()) {
  let prunedCount = 0;

  for (const [key, timestamps] of log.entries()) {
    const valid = timestamps.filter((timestamp) => now - timestamp < windowMs);
    if (valid.length === 0) {
      log.delete(key);
      prunedCount += 1;
    } else if (valid.length !== timestamps.length) {
      log.set(key, valid);
    }
  }

  return prunedCount;
}

function pruneFrontExpiredEntries(log, windowMs, now) {
  for (const [entryKey, entryTimestamps] of log.entries()) {
    const latestTimestamp = entryTimestamps[entryTimestamps.length - 1];
    if (latestTimestamp === undefined || now - latestTimestamp >= windowMs) {
      log.delete(entryKey);
    } else {
      break;
    }
  }
}

export function checkRateLimit(
  log,
  key,
  maxRequests,
  windowMs,
  { maxEntries = DEFAULT_MAX_RATE_LIMIT_ENTRIES, now = Date.now() } = {}
) {
  const timestamps = log.get(key);
  const valid = timestamps ? timestamps.filter((timestamp) => now - timestamp < windowMs) : [];

  if (valid.length >= maxRequests) {
    if (log.has(key)) {
      log.delete(key);
      log.set(key, valid);
    }
    const oldestValid = valid[0] ?? now;
    const wait = Math.ceil((windowMs - (now - oldestValid)) / 1000);
    return { limited: true, wait };
  }

  if (maxEntries <= 0) {
    log.clear();
    return { limited: false };
  }

  if (log.has(key)) {
    log.delete(key);
  }

  if (log.size >= maxEntries) {
    pruneFrontExpiredEntries(log, windowMs, now);
    while (log.size >= maxEntries && log.size > 0) {
      const oldestKey = log.keys().next().value;
      log.delete(oldestKey);
    }
  }

  valid.push(now);
  log.set(key, valid);
  return { limited: false };
}

export function createRateLimiter({
  maxEntries = DEFAULT_MAX_RATE_LIMIT_ENTRIES,
  now = () => Date.now(),
} = {}) {
  return (log, key, maxRequests, windowMs) => checkRateLimit(
    log,
    key,
    maxRequests,
    windowMs,
    { maxEntries, now: now() }
  );
}
