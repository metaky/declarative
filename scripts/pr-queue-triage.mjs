#!/usr/bin/env node
/**
 * Batch-aware, debounced PR Queue Triage script for metaky/declarative.
 *
 * Computes repo-wide file overlaps, cumulative homepage entry bundle watchpoints,
 * and recommended merge order across all open same-repo (non-draft) PRs. When
 * GEMINI_API_KEY is available, performs SHA-deduplicated product-aware reviews
 * via Gemini and applies triage:* labels + concise PR comments.
 *
 * Safety invariant: NEVER merges PRs, approves PRs, or pushes commits.
 */
import { appendFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { GoogleGenAI, Type } from '@google/genai';

export const TRIAGE_LABELS = Object.freeze([
  Object.freeze({
    name: 'triage:tier-1-safe',
    color: '0e8a16',
    description: 'Ready to merge: small, disjoint, green CI, no required fixes',
  }),
  Object.freeze({
    name: 'triage:tier-2-fixable',
    color: 'fbca04',
    description: 'Clear bug, a11y, or test fix recommended before merge',
  }),
  Object.freeze({
    name: 'triage:tier-3-decision',
    color: 'd93f0b',
    description: 'Needs human product, scope, security, or budget decision',
  }),
  Object.freeze({
    name: 'triage:overlap',
    color: '5319e7',
    description: 'Shares modified files with another open PR — check queue order',
  }),
]);

const TIER_LABEL_NAMES = new Set([
  'triage:tier-1-safe',
  'triage:tier-2-fixable',
  'triage:tier-3-decision',
]);

export const HIGH_RISK_PATH_PATTERNS = Object.freeze([
  /^server\.js$/,
  /^cloudbuild\.yaml$/,
  /^\.github\/workflows\//,
  /^package(?:-lock)?\.json$/,
  /^services\/gemini/,
  /^test\/route-code-splitting\.test\.mjs$/,
]);

export const HOMEPAGE_ENTRY_WATCH_PATTERNS = Object.freeze([
  /^(?:App|index)\.tsx$/,
  /^components\/(?:Translator|HomepageGuide|Header|Footer|DonationBanner|Onboarding|AppLink)/,
  /^hooks\/useTranslatorState/,
  /^services\/(?:geminiService|translatorSessionStorage|translatorTelemetry|translationUtils|historyStorage|analytics|rephraseTelemetry)/,
  /^constants\/(?:routeManifest|tones|homepageExamples|homepageFaq)/,
]);

export const DEFAULT_REVIEW_MODEL = 'gemini-3.6-flash';
export const MAX_DIFF_CHARS = 60_000;
export const DEFAULT_TRUSTED_BOT_LOGIN = 'github-actions[bot]';

const BOT_MARKER = '<!-- pr-triage-bot -->';
const SHA_MARKER_REGEX = /<!--\s*pr-triage-sha:\s*([0-9a-f]{7,40})\s*-->/i;
const BOT_MAIN_MERGE_REGEX = /^Merge (?:remote-tracking )?branch '(?:origin\/)?main' into /i;

export const REVIEW_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    verdict: {
      type: Type.STRING,
      enum: ['ready_to_merge', 'merge_after_fixes', 'needs_rework', 'do_not_merge'],
    },
    tier: {
      type: Type.STRING,
      enum: ['tier-1-safe', 'tier-2-fixable', 'tier-3-decision'],
    },
    needsHumanDecision: { type: Type.BOOLEAN },
    summary: { type: Type.STRING },
    userImpact: { type: Type.STRING },
    requiredChanges: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    recommendedChanges: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    overlapNotes: { type: Type.STRING },
  },
  required: [
    'verdict',
    'tier',
    'needsHumanDecision',
    'summary',
    'userImpact',
    'requiredChanges',
    'recommendedChanges',
    'overlapNotes',
  ],
};

export function isSameRepoPr(pr, repoFullName) {
  if (!pr || pr.draft) return false;
  if (pr.state !== undefined && pr.state !== 'open') return false;
  const headRepo = pr.head?.repo?.full_name;
  if (!headRepo || !repoFullName) return false;
  return headRepo.toLowerCase() === String(repoFullName).toLowerCase();
}

export function isTrustedTriageComment(comment, { trustedBotLogins = [DEFAULT_TRUSTED_BOT_LOGIN] } = {}) {
  if (!comment || typeof comment !== 'object') return false;
  const user = comment.user;
  if (!user || typeof user !== 'object') return false;
  if (user.type !== 'Bot') return false;
  if (typeof user.login !== 'string' || !user.login) return false;

  const loginLower = user.login.toLowerCase();
  const allowed = Array.isArray(trustedBotLogins)
    ? trustedBotLogins
    : trustedBotLogins instanceof Set
      ? [...trustedBotLogins]
      : [trustedBotLogins];

  return allowed.some(
    (candidate) => typeof candidate === 'string' && candidate.toLowerCase() === loginLower
  );
}

export function extractTriageMarker(comments, options = {}) {
  if (!Array.isArray(comments)) return null;
  for (let i = comments.length - 1; i >= 0; i -= 1) {
    const comment = comments[i];
    if (!isTrustedTriageComment(comment, options)) continue;
    const body = typeof comment?.body === 'string' ? comment.body : '';
    if (!body.includes(BOT_MARKER)) continue;
    const shaMatch = body.match(SHA_MARKER_REGEX);
    return {
      commentId: comment.id ?? null,
      reviewedSha: shaMatch ? shaMatch[1] : null,
      body,
    };
  }
  return null;
}

export function isBotMainMergeCommit(message) {
  const headline = String(message ?? '').split(/\r?\n/, 1)[0].trim();
  return BOT_MAIN_MERGE_REGEX.test(headline);
}

export function analyzePrQueue(prs) {
  const safePrs = Array.isArray(prs) ? prs : [];
  /** @type {Map<string, number[]>} */
  const fileToPrNumbers = new Map();
  const homepageBundleWatchPrs = [];

  for (const pr of safePrs) {
    const uniqueFiles = [...new Set(Array.isArray(pr.files) ? pr.files : [])];
    for (const file of uniqueFiles) {
      const owners = fileToPrNumbers.get(file) ?? [];
      owners.push(pr.number);
      fileToPrNumbers.set(file, owners);
    }
    if (uniqueFiles.some((file) => HOMEPAGE_ENTRY_WATCH_PATTERNS.some((re) => re.test(file)))) {
      homepageBundleWatchPrs.push(pr.number);
    }
  }
  homepageBundleWatchPrs.sort((a, b) => a - b);

  /** @type {Record<number, Array<{ otherPr: number; sharedFiles: string[] }>>} */
  const overlapsByPr = {};
  /** @type {Record<number, { totalLines: number; overTier1Size: boolean; largeDiff: boolean; highRiskPaths: string[]; touchesHomepageBundle: boolean; hasOverlap: boolean; ciNotPassing: boolean; hasConflicts: boolean }>} */
  const staticRiskFlagsByPr = {};
  const scores = new Map();

  for (const pr of safePrs) {
    const uniqueFiles = [...new Set(Array.isArray(pr.files) ? pr.files : [])];
    /** @type {Map<number, string[]>} */
    const sharedWith = new Map();

    for (const file of uniqueFiles) {
      const owners = fileToPrNumbers.get(file) ?? [];
      for (const owner of owners) {
        if (owner === pr.number) continue;
        const list = sharedWith.get(owner) ?? [];
        list.push(file);
        sharedWith.set(owner, list);
      }
    }

    const overlaps = [...sharedWith.entries()]
      .map(([otherPr, sharedFiles]) => ({
        otherPr,
        sharedFiles: [...sharedFiles].sort(),
      }))
      .sort((a, b) => a.otherPr - b.otherPr);

    overlapsByPr[pr.number] = overlaps;

    const totalLines = (Number(pr.additions) || 0) + (Number(pr.deletions) || 0);
    const highRiskPaths = uniqueFiles
      .filter((file) => HIGH_RISK_PATH_PATTERNS.some((re) => re.test(file)))
      .sort();
    const touchesHomepageBundle = uniqueFiles.some((file) =>
      HOMEPAGE_ENTRY_WATCH_PATTERNS.some((re) => re.test(file))
    );
    const hasOverlap = overlaps.length > 0;
    const largeDiff = totalLines > 300;
    const overTier1Size = totalLines > 250;
    const ciNotPassing = pr.ciStatus !== 'pass';
    const hasConflicts = pr.mergeableState === 'dirty';

    staticRiskFlagsByPr[pr.number] = {
      totalLines,
      overTier1Size,
      largeDiff,
      highRiskPaths,
      touchesHomepageBundle,
      hasOverlap,
      ciNotPassing,
      hasConflicts,
    };

    const riskScore =
      (hasConflicts ? 100 : 0)
      + (largeDiff ? 40 : 0)
      + (hasOverlap ? 20 : 0)
      + (touchesHomepageBundle ? 10 : 0)
      + Math.min(totalLines, 1000) / 100;
    scores.set(pr.number, riskScore);
  }

  const recommendedOrder = [...safePrs].sort((a, b) => {
    const scoreDiff = (scores.get(a.number) ?? 0) - (scores.get(b.number) ?? 0);
    if (scoreDiff !== 0) return scoreDiff;
    return a.number - b.number;
  });

  return {
    recommendedOrder,
    overlapsByPr,
    homepageBundleWatchPrs,
    staticRiskFlagsByPr,
  };
}

export function classifyTier({ staticRiskFlags, llmReview }) {
  if (!llmReview) return null;

  if (
    llmReview.tier === 'tier-3-decision'
    || llmReview.verdict === 'needs_rework'
    || llmReview.verdict === 'do_not_merge'
    || llmReview.needsHumanDecision === true
    || staticRiskFlags.largeDiff
    || staticRiskFlags.highRiskPaths.length > 0
    || staticRiskFlags.hasConflicts
  ) {
    return 'triage:tier-3-decision';
  }

  if (
    llmReview.tier === 'tier-2-fixable'
    || llmReview.verdict === 'merge_after_fixes'
    || (Array.isArray(llmReview.requiredChanges) && llmReview.requiredChanges.length > 0)
    || staticRiskFlags.ciNotPassing
    || staticRiskFlags.hasOverlap
    || staticRiskFlags.overTier1Size
  ) {
    return 'triage:tier-2-fixable';
  }

  return 'triage:tier-1-safe';
}

export function buildReviewPrompt({
  pr,
  diff,
  overlaps = [],
  queueRank,
  totalOpen,
  staticRiskFlags,
  homepageBundleWatchPrs = [],
}) {
  const rawDiff = String(diff ?? '');
  const truncated = rawDiff.length > MAX_DIFF_CHARS;
  const boundedDiff = truncated
    ? `${rawDiff.slice(0, MAX_DIFF_CHARS)}\n\n[... diff truncated at ${MAX_DIFF_CHARS} characters ...]`
    : rawDiff;

  const overlapText = overlaps.length > 0
    ? overlaps.map((entry) => `- PR #${entry.otherPr}: ${entry.sharedFiles.join(', ')}`).join('\n')
    : 'None';

  const bundleWatchText = homepageBundleWatchPrs.length >= 2
    ? `Multiple open PRs touch the homepage entry bundle: ${homepageBundleWatchPrs.map((n) => `#${n}`).join(', ')}. Watch MAX_ENTRY_BYTES budget.`
    : staticRiskFlags.touchesHomepageBundle
      ? 'This PR touches files included in the homepage entry bundle. Watch MAX_ENTRY_BYTES budget.'
      : 'No homepage entry bundle overlap.';

  return `You are a rigorous, product-aware PR reviewer for metaky/declarative — an AI-assisted declarative language translator for PDA/neurodivergent caregivers.

Evaluate PR #${pr.number} ("${pr.title}") in the context of the full open PR queue (recommended queue position #${queueRank} of ${totalOpen}).

Key product & codebase invariants to check:
- Preserve caregiver-friendly UX, clear copy, and accessibility (semantic HTML, no heading nested inside <button>, keyboard/focus safety on touch vs desktop, ARIA states, reduced motion).
- Preserve privacy-safe telemetry (never log free-text prompts or suggestions; keep PostHog/Gemini completion event schemas consistent).
- Preserve SSR/prerender parity (scripts/prerender.mjs, routeSeoSchemas.js, valid headings, interactive HomepageGuide hydration on /).
- Respect the homepage entry bundle budget (MAX_ENTRY_BYTES in test/route-code-splitting.test.mjs).
- Preserve intentional existing behavior and security ordering (input validation, rate limits, challenge deletion, same-origin redirects, safe error messages).
- Flag cross-PR conflicts, ordering dependencies, or stale assumptions when files overlap with other open PRs.

Static risk summary:
- Total changed lines: ${staticRiskFlags.totalLines} (overTier1Size=${staticRiskFlags.overTier1Size}, largeDiff=${staticRiskFlags.largeDiff})
- High-risk paths: ${staticRiskFlags.highRiskPaths.length > 0 ? staticRiskFlags.highRiskPaths.join(', ') : 'none'}
- CI status: ${pr.ciStatus}
- Merge conflicts (dirty): ${staticRiskFlags.hasConflicts}
- Bundle note: ${bundleWatchText}

Overlapping open PRs:
${overlapText}

Return concise JSON matching the schema:
- verdict: "ready_to_merge" | "merge_after_fixes" | "needs_rework" | "do_not_merge"
- tier: "tier-1-safe" | "tier-2-fixable" | "tier-3-decision"
  - Set needsHumanDecision=true and tier="tier-3-decision" for any product/UX/copy/policy trade-off, scope cut, deleted links/copy, budget change, or security/CI decision.
- requiredChanges: concrete blocking fixes (empty array if none)
- recommendedChanges: non-blocking improvements (empty array if none)
- overlapNotes: concise note on cross-PR ordering or interactions (empty string if none)

PR diff${truncated ? ' (truncated)' : ''}:
\`\`\`diff
${boundedDiff}
\`\`\``;
}

function formatStaticGuardrails(staticRiskFlags) {
  const flags = [];
  if (staticRiskFlags.hasConflicts) flags.push('merge conflicts');
  if (staticRiskFlags.largeDiff) flags.push(`large diff (${staticRiskFlags.totalLines} lines > 300)`);
  else if (staticRiskFlags.overTier1Size) flags.push(`over Tier 1 size (${staticRiskFlags.totalLines} lines > 250)`);
  if (staticRiskFlags.highRiskPaths.length > 0) {
    flags.push(`high-risk paths: ${staticRiskFlags.highRiskPaths.map((p) => `\`${p}\``).join(', ')}`);
  }
  if (staticRiskFlags.ciNotPassing) flags.push('CI not passing');
  if (staticRiskFlags.hasOverlap) flags.push('overlaps another open PR');
  return flags;
}

export function formatPrTriageComment({
  pr,
  tier,
  staticRiskFlags,
  overlaps = [],
  queueRank,
  totalOpen,
  llmReview,
  aiEnabled,
}) {
  const lines = [BOT_MARKER];
  if (llmReview || aiEnabled) {
    lines.push(`<!-- pr-triage-sha: ${pr.headSha} -->`);
  }

  const tierDisplay = tier ? `\`${tier}\`` : '`pending-ai`';
  lines.push(
    `### Automated PR Queue Triage — ${tierDisplay}`,
    '',
    `- **Queue position:** #${queueRank} of ${totalOpen} open PRs`,
    `- **Size / CI:** ${staticRiskFlags.totalLines} lines · CI: \`${pr.ciStatus}\``,
  );

  const guardrails = formatStaticGuardrails(staticRiskFlags);
  if (guardrails.length > 0) {
    lines.push(`- **Guardrail flags:** ${guardrails.join(' · ')}`);
  }

  if (overlaps.length > 0) {
    lines.push('', '**Overlapping open PRs:**');
    for (const entry of overlaps) {
      lines.push(`- PR #${entry.otherPr}: ${entry.sharedFiles.map((f) => `\`${f}\``).join(', ')}`);
    }
  }

  if (llmReview) {
    lines.push(
      '',
      `**Verdict:** \`${llmReview.verdict}\`${llmReview.needsHumanDecision ? ' *(human decision required)*' : ''}`,
      '',
      llmReview.summary,
      '',
      `**User-facing impact:** ${llmReview.userImpact}`,
    );

    if (Array.isArray(llmReview.requiredChanges) && llmReview.requiredChanges.length > 0) {
      lines.push('', '**Required before merge:**');
      for (const item of llmReview.requiredChanges) {
        lines.push(`- ${item}`);
      }
    }

    if (Array.isArray(llmReview.recommendedChanges) && llmReview.recommendedChanges.length > 0) {
      lines.push('', '**Recommended / optional:**');
      for (const item of llmReview.recommendedChanges) {
        lines.push(`- ${item}`);
      }
    }

    if (llmReview.overlapNotes && llmReview.overlapNotes.trim()) {
      lines.push('', `**Cross-PR notes:** ${llmReview.overlapNotes.trim()}`);
    }
  } else {
    lines.push('', '_AI review skipped (`GEMINI_API_KEY` not configured); only overlap and queue order were computed._');
  }

  lines.push('', '---', '_Triage + labeling only (never auto-merges or pushes code)._');
  return lines.join('\n');
}

export function formatQueueSummaryMarkdown({
  orderedPrs = [],
  overlapsByPr = {},
  homepageBundleWatchPrs = [],
  staticRiskFlagsByPr = {},
  tiersByPr = {},
  skippedShas = {},
  aiEnabled = false,
}) {
  const lines = [
    '## PR Queue Triage Summary',
    '',
    `- Open same-repo PRs evaluated: **${orderedPrs.length}**`,
    `- AI review mode: **${aiEnabled ? 'Enabled (Gemini)' : 'Overlap-only (GEMINI_API_KEY missing)'}**`,
    '',
  ];

  if (orderedPrs.length === 0) {
    lines.push('No open non-draft same-repo PRs to triage.');
    return lines.join('\n');
  }

  lines.push(
    '| Order | PR | Size | CI | Overlaps | Tier | Status |',
    '| :--- | :--- | :--- | :--- | :--- | :--- | :--- |',
  );

  orderedPrs.forEach((pr, idx) => {
    const flags = staticRiskFlagsByPr[pr.number] ?? { totalLines: (pr.additions || 0) + (pr.deletions || 0) };
    const overlaps = overlapsByPr[pr.number] ?? [];
    const overlapCell = overlaps.length > 0
      ? overlaps.map((entry) => `#${entry.otherPr}`).join(', ')
      : '—';
    const tier = tiersByPr[pr.number];
    const tierCell = tier ? `\`${tier}\`` : '—';
    const status = skippedShas[pr.number]
      ? 'Cached (SHA unchanged)'
      : aiEnabled
        ? 'Reviewed'
        : 'Overlap-only (no GEMINI_API_KEY)';
    const prLink = pr.htmlUrl ? `[#${pr.number} ${pr.title}](${pr.htmlUrl})` : `#${pr.number} ${pr.title}`;
    lines.push(`| ${idx + 1} | ${prLink} | ${flags.totalLines} | \`${pr.ciStatus}\` | ${overlapCell} | ${tierCell} | ${status} |`);
  });

  if (homepageBundleWatchPrs.length >= 2) {
    lines.push(
      '',
      `> **Homepage bundle watchpoint:** ${homepageBundleWatchPrs.length} open PRs touch homepage entry-bundle modules (${homepageBundleWatchPrs.map((n) => `#${n}`).join(', ')}). Re-check \`MAX_ENTRY_BYTES\` in \`test/route-code-splitting.test.mjs\` as they merge.`,
    );
  }

  return lines.join('\n');
}

function createGithubHeaders(token, accept = 'application/vnd.github+json') {
  return {
    Authorization: `Bearer ${token}`,
    Accept: accept,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'declarative-pr-queue-triage',
  };
}

function parseNextLink(linkHeader) {
  if (!linkHeader) return null;
  for (const part of linkHeader.split(',')) {
    const match = part.match(/<([^>]+)>\s*;\s*rel="next"/i);
    if (match) return match[1];
  }
  return null;
}

async function fetchAllPages(fetchImpl, initialUrl, headers) {
  const results = [];
  let url = initialUrl;
  while (url) {
    const res = await fetchImpl(url, { headers });
    if (!res.ok) {
      throw new Error(`GitHub API GET ${url} failed with status ${res.status}`);
    }
    const data = await res.json();
    if (Array.isArray(data)) {
      results.push(...data);
    } else {
      return data;
    }
    url = parseNextLink(res.headers?.get?.('link'));
  }
  return results;
}

function summarizeCheckRuns(checkRuns) {
  const relevant = (Array.isArray(checkRuns) ? checkRuns : []).filter(
    (run) => run?.name !== 'PR Queue Triage'
  );
  if (relevant.length === 0) return 'unknown';
  if (relevant.some((run) => run.status !== 'completed')) return 'pending';
  const failedConclusions = new Set(['failure', 'timed_out', 'action_required', 'cancelled', 'startup_failure']);
  if (relevant.some((run) => failedConclusions.has(run.conclusion))) return 'fail';
  return 'pass';
}

async function ensureTriageLabels(fetchImpl, apiBase, repo, headers) {
  for (const label of TRIAGE_LABELS) {
    const res = await fetchImpl(`${apiBase}/repos/${repo}/labels`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(label),
    });
    if (!res.ok && res.status !== 422) {
      throw new Error(`Failed to ensure label ${label.name}: HTTP ${res.status}`);
    }
  }
}

async function syncPrLabels({
  fetchImpl,
  apiBase,
  repo,
  headers,
  prNumber,
  currentLabelNames,
  desiredTier,
  hasOverlap,
  updateTier,
}) {
  const nextLabels = new Set(currentLabelNames);
  if (updateTier) {
    for (const tierName of TIER_LABEL_NAMES) {
      nextLabels.delete(tierName);
    }
    if (desiredTier) {
      nextLabels.add(desiredTier);
    }
  }

  if (hasOverlap) {
    nextLabels.add('triage:overlap');
  } else {
    nextLabels.delete('triage:overlap');
  }

  const unchanged = nextLabels.size === currentLabelNames.length
    && currentLabelNames.every((name) => nextLabels.has(name));
  if (unchanged) return;

  const res = await fetchImpl(`${apiBase}/repos/${repo}/issues/${prNumber}/labels`, {
    method: 'PUT',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ labels: [...nextLabels] }),
  });
  if (!res.ok) {
    throw new Error(`Failed to update labels for PR #${prNumber}: HTTP ${res.status}`);
  }
}

function parseJsonResponse(rawText) {
  const trimmed = String(rawText ?? '').trim();
  const unwrapped = trimmed.startsWith('```')
    ? trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
    : trimmed;
  return JSON.parse(unwrapped);
}

export async function runPrQueueTriage({
  env = process.env,
  fetchImpl = globalThis.fetch,
  createGeminiClient = (apiKey) => new GoogleGenAI({ apiKey }),
  trustedBotLogins = [DEFAULT_TRUSTED_BOT_LOGIN],
} = {}) {
  const token = env.GITHUB_TOKEN;
  const repo = env.GITHUB_REPOSITORY;
  if (!token || !repo) {
    throw new Error('GITHUB_TOKEN and GITHUB_REPOSITORY are required.');
  }

  const apiBase = 'https://api.github.com';
  const headers = createGithubHeaders(token);
  const geminiApiKey = (env.GEMINI_API_KEY || '').trim();
  const aiEnabled = Boolean(geminiApiKey);
  const forceReReview = String(env.FORCE_RE_REVIEW || '').toLowerCase() === 'true';
  const reviewModel = (env.PR_TRIAGE_MODEL || '').trim() || DEFAULT_REVIEW_MODEL;

  const rawPrs = await fetchAllPages(
    fetchImpl,
    `${apiBase}/repos/${repo}/pulls?state=open&per_page=100`,
    headers
  );
  const openSameRepoPrs = rawPrs.filter((pr) => isSameRepoPr(pr, repo));

  if (openSameRepoPrs.length === 0) {
    const emptySummary = formatQueueSummaryMarkdown({ aiEnabled });
    if (env.GITHUB_STEP_SUMMARY) {
      await appendFile(env.GITHUB_STEP_SUMMARY, `${emptySummary}\n`);
    }
    console.log(emptySummary);
    return { orderedPrs: [], tiersByPr: {}, skippedShas: {} };
  }

  await ensureTriageLabels(fetchImpl, apiBase, repo, headers);

  const enrichedPrs = [];
  const commentsByPr = new Map();
  const labelsByPr = new Map();

  for (const pr of openSameRepoPrs) {
    const [files, checkData, comments] = await Promise.all([
      fetchAllPages(fetchImpl, `${apiBase}/repos/${repo}/pulls/${pr.number}/files?per_page=100`, headers),
      fetchAllPages(
        fetchImpl,
        `${apiBase}/repos/${repo}/commits/${pr.head.sha}/check-runs?per_page=100`,
        headers
      ),
      fetchAllPages(fetchImpl, `${apiBase}/repos/${repo}/issues/${pr.number}/comments?per_page=100`, headers),
    ]);

    const filePaths = files.map((file) => file.filename).filter(Boolean);
    const additions = files.reduce((sum, file) => sum + (Number(file.additions) || 0), 0);
    const deletions = files.reduce((sum, file) => sum + (Number(file.deletions) || 0), 0);
    const ciStatus = summarizeCheckRuns(checkData?.check_runs);

    commentsByPr.set(pr.number, comments);
    labelsByPr.set(
      pr.number,
      (Array.isArray(pr.labels) ? pr.labels : []).map((label) => label.name).filter(Boolean)
    );

    enrichedPrs.push({
      number: pr.number,
      title: pr.title,
      headSha: pr.head.sha,
      additions,
      deletions,
      files: filePaths,
      ciStatus,
      mergeableState: pr.mergeable_state,
      htmlUrl: pr.html_url,
    });
  }

  const {
    recommendedOrder,
    overlapsByPr,
    homepageBundleWatchPrs,
    staticRiskFlagsByPr,
  } = analyzePrQueue(enrichedPrs);

  const tiersByPr = {};
  const skippedShas = {};
  const ai = aiEnabled ? createGeminiClient(geminiApiKey) : null;

  for (let i = 0; i < recommendedOrder.length; i += 1) {
    const pr = recommendedOrder[i];
    const queueRank = i + 1;
    const totalOpen = recommendedOrder.length;
    const overlaps = overlapsByPr[pr.number] ?? [];
    const staticRiskFlags = staticRiskFlagsByPr[pr.number];
    const currentLabels = labelsByPr.get(pr.number) ?? [];
    const marker = extractTriageMarker(commentsByPr.get(pr.number) ?? [], { trustedBotLogins });

    if (marker?.reviewedSha === pr.headSha && !forceReReview) {
      skippedShas[pr.number] = true;
      const existingTier = currentLabels.find((name) => TIER_LABEL_NAMES.has(name)) ?? null;
      tiersByPr[pr.number] = existingTier;
      await syncPrLabels({
        fetchImpl,
        apiBase,
        repo,
        headers,
        prNumber: pr.number,
        currentLabelNames: currentLabels,
        desiredTier: existingTier,
        hasOverlap: staticRiskFlags.hasOverlap,
        updateTier: false,
      });
      continue;
    }

    if (!aiEnabled || !ai) {
      await syncPrLabels({
        fetchImpl,
        apiBase,
        repo,
        headers,
        prNumber: pr.number,
        currentLabelNames: currentLabels,
        desiredTier: null,
        hasOverlap: staticRiskFlags.hasOverlap,
        updateTier: false,
      });
      continue;
    }

    const diffRes = await fetchImpl(`${apiBase}/repos/${repo}/pulls/${pr.number}`, {
      headers: createGithubHeaders(token, 'application/vnd.github.v3.diff'),
    });
    if (!diffRes.ok) {
      throw new Error(`Failed to fetch diff for PR #${pr.number}: HTTP ${diffRes.status}`);
    }
    const diff = await diffRes.text();

    const prompt = buildReviewPrompt({
      pr,
      diff,
      overlaps,
      queueRank,
      totalOpen,
      staticRiskFlags,
      homepageBundleWatchPrs,
    });

    const response = await ai.models.generateContent({
      model: reviewModel,
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: 'minimal' },
        responseMimeType: 'application/json',
        responseSchema: REVIEW_RESPONSE_SCHEMA,
      },
    });

    const llmReview = parseJsonResponse(response.text);
    const tier = classifyTier({ staticRiskFlags, llmReview });
    tiersByPr[pr.number] = tier;

    const body = formatPrTriageComment({
      pr,
      tier,
      staticRiskFlags,
      overlaps,
      queueRank,
      totalOpen,
      llmReview,
      aiEnabled: true,
    });

    const issueCommentsUrl = `${apiBase}/repos/${repo}/issues/${pr.number}/comments`;
    let commentRes;
    if (marker?.commentId) {
      commentRes = await fetchImpl(`${apiBase}/repos/${repo}/issues/comments/${marker.commentId}`, {
        method: 'PATCH',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ body }),
      });
      if (!commentRes.ok && (commentRes.status === 403 || commentRes.status === 404)) {
        commentRes = await fetchImpl(issueCommentsUrl, {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ body }),
        });
      }
    } else {
      commentRes = await fetchImpl(issueCommentsUrl, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ body }),
      });
    }
    if (!commentRes.ok) {
      throw new Error(`Failed to post triage comment for PR #${pr.number}: HTTP ${commentRes.status}`);
    }

    await syncPrLabels({
      fetchImpl,
      apiBase,
      repo,
      headers,
      prNumber: pr.number,
      currentLabelNames: currentLabels,
      desiredTier: tier,
      hasOverlap: staticRiskFlags.hasOverlap,
      updateTier: true,
    });
  }

  const summaryMarkdown = formatQueueSummaryMarkdown({
    orderedPrs: recommendedOrder,
    overlapsByPr,
    homepageBundleWatchPrs,
    staticRiskFlagsByPr,
    tiersByPr,
    skippedShas,
    aiEnabled,
  });

  if (env.GITHUB_STEP_SUMMARY) {
    await appendFile(env.GITHUB_STEP_SUMMARY, `${summaryMarkdown}\n`);
  }
  console.log(summaryMarkdown);

  return { orderedPrs: recommendedOrder, tiersByPr, skippedShas };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runPrQueueTriage().catch((error) => {
    console.error('PR Queue Triage failed:', error);
    process.exit(1);
  });
}
