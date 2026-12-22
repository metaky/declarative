export const CHALLENGE_KEY_PREFIX = 'declarative:challenge:';
export const MAX_CHALLENGE_ID_LENGTH = 64;

/**
 * Verifies and atomically consumes a one-time Redis challenge token from `x-challenge-id`.
 * Fails closed (HTTP 403) when the token or Redis is missing unless dev bypass is enabled.
 */
export async function verifyChallengeToken({
  req,
  redis = null,
  isDevChallengeBypassEnabled = false,
} = {}) {
  if (isDevChallengeBypassEnabled) {
    return { ok: true, bypassed: true };
  }

  const challengeId = req?.headers?.['x-challenge-id'];
  if (
    !challengeId ||
    typeof challengeId !== 'string' ||
    !challengeId.trim() ||
    challengeId.length > MAX_CHALLENGE_ID_LENGTH ||
    !redis
  ) {
    console.warn('Request missing challenge ID or Redis not configured');
    return {
      ok: false,
      status: 403,
      error: 'Access denied. Please use the official website.',
    };
  }

  try {
    const challengeKey = `${CHALLENGE_KEY_PREFIX}${challengeId}`;
    // Atomically consume the one-time challenge token in a single Redis operation
    const deletedCount = typeof redis.del === 'function' ? await redis.del(challengeKey) : null;
    const isValid = typeof deletedCount === 'number'
      ? deletedCount > 0
      : Boolean(await redis.exists?.(challengeKey));

    if (!isValid) {
      console.warn(`Invalid or expired challenge ID: ${challengeId}`);
      return {
        ok: false,
        status: 403,
        error: 'Invalid or expired session. Please refresh the page.',
      };
    }

    return { ok: true, bypassed: false };
  } catch (error) {
    console.error('Challenge verification failed:', error);
    return {
      ok: false,
      status: 403,
      error: 'Security verification failed.',
    };
  }
}
