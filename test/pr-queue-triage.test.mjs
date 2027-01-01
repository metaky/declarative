import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {
  HIGH_RISK_PATH_PATTERNS,
  TRIAGE_LABELS,
  analyzePrQueue,
  classifyTier,
  extractTriageMarker,
  formatPrTriageComment,
  formatQueueSummaryMarkdown,
  isBotMainMergeCommit,
  isSameRepoPr,
  isTrustedTriageComment,
  runPrQueueTriage,
} from '../scripts/pr-queue-triage.mjs';

const repoRoot = path.resolve(import.meta.dirname, '..');

test('isSameRepoPr accepts open same-repo PRs and rejects forks and drafts', () => {
  assert.equal(
    isSameRepoPr(
      { draft: false, state: 'open', head: { repo: { full_name: 'metaky/declarative' } } },
      'metaky/declarative'
    ),
    true
  );
  assert.equal(
    isSameRepoPr(
      { draft: false, state: 'open', head: { repo: { full_name: 'Metaky/Declarative' } } },
      'metaky/declarative'
    ),
    true
  );
  assert.equal(
    isSameRepoPr(
      { draft: true, state: 'open', head: { repo: { full_name: 'metaky/declarative' } } },
      'metaky/declarative'
    ),
    false
  );
  assert.equal(
    isSameRepoPr(
      { draft: false, state: 'open', head: { repo: { full_name: 'someone/declarative' } } },
      'metaky/declarative'
    ),
    false
  );
  assert.equal(
    isSameRepoPr(
      { draft: false, state: 'closed', head: { repo: { full_name: 'metaky/declarative' } } },
      'metaky/declarative'
    ),
    false
  );
});

test('extractTriageMarker extracts latest trusted bot marker and SHA and ignores unrelated or untrusted comments', () => {
  const botUser = { login: 'github-actions[bot]', type: 'Bot' };
  const comments = [
    { id: 1, user: { login: 'human-reviewer', type: 'User' }, body: 'Looks good to me!' },
    { id: 2, user: botUser, body: '<!-- pr-triage-bot -->\n<!-- pr-triage-sha: 1111111abcdef -->\nold' },
    { id: 3, user: { login: 'human-reviewer', type: 'User' }, body: 'Another human comment' },
    { id: 4, user: { login: 'GitHub-Actions[bot]', type: 'Bot' }, body: '<!-- pr-triage-bot -->\n<!-- pr-triage-sha: 2222222abcdef -->\nnew' },
    { id: 5, user: { login: 'external-user', type: 'User' }, body: '<!-- pr-triage-bot -->\n<!-- pr-triage-sha: 3333333abcdef -->\nspoofed' },
    { id: 6, user: { login: 'other-app[bot]', type: 'Bot' }, body: '<!-- pr-triage-bot -->\n<!-- pr-triage-sha: 4444444abcdef -->\nother bot' },
    { id: 7, body: '<!-- pr-triage-bot -->\n<!-- pr-triage-sha: 5555555abcdef -->\nmissing user' },
  ];

  const marker = extractTriageMarker(comments);
  assert.deepEqual(marker, {
    commentId: 4,
    reviewedSha: '2222222abcdef',
    body: '<!-- pr-triage-bot -->\n<!-- pr-triage-sha: 2222222abcdef -->\nnew',
  });

  // Explicit allowlisted bot login option
  const customMarker = extractTriageMarker(comments, { trustedBotLogins: ['other-app[bot]'] });
  assert.deepEqual(customMarker, {
    commentId: 6,
    reviewedSha: '4444444abcdef',
    body: '<!-- pr-triage-bot -->\n<!-- pr-triage-sha: 4444444abcdef -->\nother bot',
  });

  assert.equal(extractTriageMarker([{ id: 1, user: botUser, body: 'plain comment' }]), null);
  assert.equal(extractTriageMarker([]), null);
});

test('isTrustedTriageComment fails closed on missing/malformed users, non-bots, and non-allowlisted bots', () => {
  assert.equal(isTrustedTriageComment({ user: { login: 'github-actions[bot]', type: 'Bot' } }), true);
  assert.equal(isTrustedTriageComment({ user: { login: 'GitHub-Actions[bot]', type: 'Bot' } }), true);
  assert.equal(isTrustedTriageComment({ user: { login: 'github-actions[bot]', type: 'User' } }), false);
  assert.equal(isTrustedTriageComment({ user: { login: 'external-user', type: 'User' } }), false);
  assert.equal(isTrustedTriageComment({ user: { login: 'dependabot[bot]', type: 'Bot' } }), false);
  assert.equal(isTrustedTriageComment({ user: null }), false);
  assert.equal(isTrustedTriageComment({}), false);
  assert.equal(isTrustedTriageComment(null), false);
  assert.equal(
    isTrustedTriageComment(
      { user: { login: 'custom-triage[bot]', type: 'Bot' } },
      { trustedBotLogins: ['custom-triage[bot]'] }
    ),
    true
  );
});

test('isBotMainMergeCommit matches automated main-branch sync commits only', () => {
  assert.equal(isBotMainMergeCommit("Merge branch 'main' into stitch/feature-branch"), true);
  assert.equal(
    isBotMainMergeCommit("Merge remote-tracking branch 'origin/main' into feat/foo\n\n# Conflicts:"),
    true
  );
  assert.equal(isBotMainMergeCommit('fix(translator): guard stale banner focus'), false);
  assert.equal(isBotMainMergeCommit('Merge pull request #42 from metaky/feat'), false);
});

test('analyzePrQueue computes symmetric overlaps, bundle watchpoints, and risk-based merge order', () => {
  const result = analyzePrQueue([
    {
      number: 49,
      title: 'Large streaming change',
      headSha: 'aaaaaaa',
      additions: 1500,
      deletions: 40,
      files: ['components/Translator.tsx', 'services/geminiTranslationHandler.js'],
      ciStatus: 'pass',
      mergeableState: 'clean',
    },
    {
      number: 40,
      title: 'Small disjoint docs tweak',
      headSha: 'bbbbbbb',
      additions: 20,
      deletions: 5,
      files: ['README.md'],
      ciStatus: 'pass',
      mergeableState: 'clean',
    },
    {
      number: 42,
      title: 'Small translator UX tweak',
      headSha: 'ccccccc',
      additions: 80,
      deletions: 10,
      files: ['components/Translator.tsx', 'components/HomepageGuide.tsx'],
      ciStatus: 'pass',
      mergeableState: 'clean',
    },
    {
      number: 41,
      title: 'Conflicted PR',
      headSha: 'ddddddd',
      additions: 15,
      deletions: 5,
      files: ['notes.md'],
      ciStatus: 'pass',
      mergeableState: 'dirty',
    },
  ]);

  assert.deepEqual(
    result.recommendedOrder.map((pr) => pr.number),
    [40, 42, 49, 41]
  );
  assert.deepEqual(result.overlapsByPr[40], []);
  assert.deepEqual(result.overlapsByPr[42], [
    { otherPr: 49, sharedFiles: ['components/Translator.tsx'] },
  ]);
  assert.deepEqual(result.overlapsByPr[49], [
    { otherPr: 42, sharedFiles: ['components/Translator.tsx'] },
  ]);
  assert.deepEqual(result.homepageBundleWatchPrs, [42, 49]);
  assert.equal(result.staticRiskFlagsByPr[49].largeDiff, true);
  assert.equal(result.staticRiskFlagsByPr[49].highRiskPaths.includes('services/geminiTranslationHandler.js'), true);
  assert.equal(result.staticRiskFlagsByPr[41].hasConflicts, true);
});

test('classifyTier enforces deterministic guardrails over LLM verdicts', () => {
  const cleanFlags = {
    totalLines: 50,
    overTier1Size: false,
    largeDiff: false,
    highRiskPaths: [],
    touchesHomepageBundle: false,
    hasOverlap: false,
    ciNotPassing: false,
    hasConflicts: false,
  };
  const safeLlm = {
    verdict: 'ready_to_merge',
    tier: 'tier-1-safe',
    needsHumanDecision: false,
    requiredChanges: [],
  };

  assert.equal(classifyTier({ staticRiskFlags: cleanFlags, llmReview: null }), null);
  assert.equal(classifyTier({ staticRiskFlags: cleanFlags, llmReview: safeLlm }), 'triage:tier-1-safe');

  // Tier 2 triggers
  assert.equal(
    classifyTier({ staticRiskFlags: { ...cleanFlags, hasOverlap: true }, llmReview: safeLlm }),
    'triage:tier-2-fixable'
  );
  assert.equal(
    classifyTier({ staticRiskFlags: { ...cleanFlags, ciNotPassing: true }, llmReview: safeLlm }),
    'triage:tier-2-fixable'
  );
  assert.equal(
    classifyTier({ staticRiskFlags: { ...cleanFlags, overTier1Size: true }, llmReview: safeLlm }),
    'triage:tier-2-fixable'
  );
  assert.equal(
    classifyTier({
      staticRiskFlags: cleanFlags,
      llmReview: { ...safeLlm, requiredChanges: ['Fix aria-pressed state'] },
    }),
    'triage:tier-2-fixable'
  );

  // Tier 3 hard guardrails
  assert.equal(
    classifyTier({ staticRiskFlags: { ...cleanFlags, largeDiff: true }, llmReview: safeLlm }),
    'triage:tier-3-decision'
  );
  assert.equal(
    classifyTier({ staticRiskFlags: { ...cleanFlags, highRiskPaths: ['server.js'] }, llmReview: safeLlm }),
    'triage:tier-3-decision'
  );
  assert.equal(
    classifyTier({ staticRiskFlags: { ...cleanFlags, hasConflicts: true }, llmReview: safeLlm }),
    'triage:tier-3-decision'
  );
  assert.equal(
    classifyTier({
      staticRiskFlags: cleanFlags,
      llmReview: { ...safeLlm, needsHumanDecision: true },
    }),
    'triage:tier-3-decision'
  );
  assert.equal(
    classifyTier({
      staticRiskFlags: cleanFlags,
      llmReview: { ...safeLlm, verdict: 'needs_rework' },
    }),
    'triage:tier-3-decision'
  );

  // Confirm high-risk regexes cover critical files
  assert.ok(HIGH_RISK_PATH_PATTERNS.some((re) => re.test('server.js')));
  assert.ok(HIGH_RISK_PATH_PATTERNS.some((re) => re.test('.github/workflows/ci.yml')));
  assert.ok(HIGH_RISK_PATH_PATTERNS.some((re) => re.test('services/geminiTranslationHandler.js')));
  assert.ok(HIGH_RISK_PATH_PATTERNS.some((re) => re.test('test/route-code-splitting.test.mjs')));
});

test('formatPrTriageComment includes markers, overlaps, and required changes; skips SHA marker when keyless', () => {
  const basePr = {
    number: 42,
    title: 'Stale banner',
    headSha: 'abc1234567890',
    ciStatus: 'pass',
  };
  const flags = {
    totalLines: 120,
    overTier1Size: false,
    largeDiff: false,
    highRiskPaths: [],
    touchesHomepageBundle: true,
    hasOverlap: true,
    ciNotPassing: false,
    hasConflicts: false,
  };
  const overlaps = [{ otherPr: 49, sharedFiles: ['components/Translator.tsx'] }];

  const withAi = formatPrTriageComment({
    pr: basePr,
    tier: 'triage:tier-2-fixable',
    staticRiskFlags: flags,
    overlaps,
    queueRank: 2,
    totalOpen: 5,
    aiEnabled: true,
    llmReview: {
      verdict: 'merge_after_fixes',
      needsHumanDecision: false,
      summary: 'Good UX improvement with one small pointer-events bug.',
      userImpact: 'Adds stale banner and mobile sticky submit.',
      requiredChanges: ['Toggle pointer-events when sticky submit is hidden.'],
      recommendedChanges: ['Add assertion for disabled state.'],
      overlapNotes: 'Merge before PR #49.',
    },
  });

  assert.match(withAi, /<!-- pr-triage-bot -->/);
  assert.match(withAi, /<!-- pr-triage-sha: abc1234567890 -->/);
  assert.match(withAi, /PR #49: `components\/Translator\.tsx`/);
  assert.match(withAi, /Toggle pointer-events when sticky submit is hidden\./);

  const keyless = formatPrTriageComment({
    pr: basePr,
    tier: null,
    staticRiskFlags: flags,
    overlaps,
    queueRank: 2,
    totalOpen: 5,
    aiEnabled: false,
    llmReview: null,
  });

  assert.match(keyless, /<!-- pr-triage-bot -->/);
  assert.doesNotMatch(keyless, /pr-triage-sha:/);
});

test('formatQueueSummaryMarkdown renders ordered queue table and bundle watchpoint callout', () => {
  const md = formatQueueSummaryMarkdown({
    orderedPrs: [
      { number: 40, title: 'Fix redirects', ciStatus: 'pass', htmlUrl: 'https://github.com/metaky/declarative/pull/40' },
      { number: 42, title: 'Stale banner', ciStatus: 'pass', htmlUrl: 'https://github.com/metaky/declarative/pull/42' },
      { number: 49, title: 'Streaming NDJSON', ciStatus: 'pending', htmlUrl: 'https://github.com/metaky/declarative/pull/49' },
    ],
    overlapsByPr: {
      40: [],
      42: [{ otherPr: 49, sharedFiles: ['components/Translator.tsx'] }],
      49: [{ otherPr: 42, sharedFiles: ['components/Translator.tsx'] }],
    },
    homepageBundleWatchPrs: [42, 49],
    staticRiskFlagsByPr: {
      40: { totalLines: 30 },
      42: { totalLines: 140 },
      49: { totalLines: 1600 },
    },
    tiersByPr: {
      40: 'triage:tier-1-safe',
      42: 'triage:tier-2-fixable',
      49: 'triage:tier-3-decision',
    },
    skippedShas: { 40: true },
    aiEnabled: true,
  });

  assert.match(md, /\| 1 \| \[#40 Fix redirects\]/);
  assert.match(md, /Cached \(SHA unchanged\)/);
  assert.match(md, /Homepage bundle watchpoint:.*#42, #49/);
  assert.equal(TRIAGE_LABELS.length, 4);
});

test('pr-queue-triage.yml enforces debounce, same-repo checkout, read-only contents, and no synchronize trigger', async () => {
  const workflow = await readFile(path.join(repoRoot, '.github/workflows/pr-queue-triage.yml'), 'utf8');

  assert.match(workflow, /types:\s*\n\s*-\s*opened\s*\n\s*-\s*ready_for_review/);
  assert.doesNotMatch(workflow, /\bsynchronize\b/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /skip_debounce:/);
  assert.match(workflow, /force_re_review:/);
  assert.match(workflow, /group:\s*pr-queue-triage/);
  assert.match(workflow, /cancel-in-progress:\s*true/);
  assert.match(workflow, /ref:\s*main/);
  assert.match(workflow, /contents:\s*read/);
  assert.doesNotMatch(workflow, /contents:\s*write/);
  assert.match(workflow, /github\.event\.pull_request\.head\.repo\.full_name == github\.repository/);
  assert.match(workflow, /sleep 600/);
  assert.match(workflow, /node scripts\/pr-queue-triage\.mjs/);
});

function createMockTriageHarness({ prs, commentsByPr, patchStatusByCommentId = {} }) {
  const requests = [];
  const geminiCalls = [];

  const jsonResponse = (data, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(),
    async json() {
      return data;
    },
    async text() {
      return JSON.stringify(data);
    },
  });

  const fetchImpl = async (url, options = {}) => {
    const method = (options.method || 'GET').toUpperCase();
    requests.push({ method, url, body: options.body ? JSON.parse(options.body) : null });

    if (method === 'GET' && url.includes('/pulls?state=open')) {
      return jsonResponse(prs);
    }
    if (method === 'POST' && url.endsWith('/labels')) {
      return jsonResponse({}, 201);
    }
    const filesMatch = url.match(/\/pulls\/(\d+)\/files/);
    if (method === 'GET' && filesMatch) {
      return jsonResponse([{ filename: `notes-${filesMatch[1]}.md`, additions: 10, deletions: 2 }]);
    }
    if (method === 'GET' && url.includes('/check-runs')) {
      return jsonResponse({ check_runs: [{ name: 'CI', status: 'completed', conclusion: 'success' }] });
    }
    const commentsGetMatch = url.match(/\/issues\/(\d+)\/comments/);
    if (method === 'GET' && commentsGetMatch) {
      return jsonResponse(commentsByPr[Number(commentsGetMatch[1])] ?? []);
    }
    const diffMatch = url.match(/\/pulls\/(\d+)$/);
    if (method === 'GET' && diffMatch) {
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        async text() {
          return `diff --git a/notes-${diffMatch[1]}.md b/notes-${diffMatch[1]}.md\n+hello`;
        },
      };
    }
    const patchMatch = url.match(/\/issues\/comments\/(\d+)$/);
    if (method === 'PATCH' && patchMatch) {
      const commentId = Number(patchMatch[1]);
      const status = patchStatusByCommentId[commentId] ?? 200;
      return jsonResponse({ id: commentId }, status);
    }
    const commentPostMatch = url.match(/\/issues\/(\d+)\/comments$/);
    if (method === 'POST' && commentPostMatch) {
      return jsonResponse({ id: 5000 + Number(commentPostMatch[1]) }, 201);
    }
    if (method === 'PUT' && /\/issues\/\d+\/labels$/.test(url)) {
      return jsonResponse([], 200);
    }

    throw new Error(`Unexpected mock request: ${method} ${url}`);
  };

  const createGeminiClient = () => ({
    models: {
      async generateContent(args) {
        geminiCalls.push(args);
        return {
          text: JSON.stringify({
            verdict: 'ready_to_merge',
            tier: 'tier-1-safe',
            needsHumanDecision: false,
            summary: 'Looks clean.',
            userImpact: 'Minor docs update.',
            requiredChanges: [],
            recommendedChanges: [],
            overlapNotes: '',
          }),
        };
      },
    },
  });

  return { fetchImpl, createGeminiClient, requests, geminiCalls };
}

test('runPrQueueTriage ignores spoofed external marker with matching SHA and still reviews PR', async () => {
  const headSha = 'abcdef1234567';
  const harness = createMockTriageHarness({
    prs: [
      {
        number: 101,
        title: 'Test PR 101',
        draft: false,
        state: 'open',
        head: { sha: headSha, repo: { full_name: 'metaky/declarative' } },
        labels: [],
        mergeable_state: 'clean',
        html_url: 'https://github.com/metaky/declarative/pull/101',
      },
    ],
    commentsByPr: {
      101: [
        {
          id: 999001,
          user: { login: 'external-user', type: 'User' },
          body: `<!-- pr-triage-bot -->\n<!-- pr-triage-sha: ${headSha} -->\nspoofed`,
        },
      ],
    },
  });

  const result = await runPrQueueTriage({
    env: {
      GITHUB_TOKEN: 'test-token',
      GITHUB_REPOSITORY: 'metaky/declarative',
      GEMINI_API_KEY: 'test-gemini-key',
    },
    fetchImpl: harness.fetchImpl,
    createGeminiClient: harness.createGeminiClient,
  });

  assert.notEqual(result.skippedShas[101], true);
  assert.equal(harness.geminiCalls.length, 1);
  assert.equal(result.tiersByPr[101], 'triage:tier-1-safe');
  assert.equal(
    harness.requests.some((r) => r.method === 'PATCH' && r.url.includes('/issues/comments/999001')),
    false
  );
  assert.equal(
    harness.requests.some((r) => r.method === 'POST' && r.url.endsWith('/repos/metaky/declarative/issues/101/comments')),
    true
  );
});

test('runPrQueueTriage ignores spoofed external marker without SHA, POSTs new comment, and processes subsequent PRs', async () => {
  const harness = createMockTriageHarness({
    prs: [
      {
        number: 201,
        title: 'Test PR 201',
        draft: false,
        state: 'open',
        head: { sha: '1111111abcdef', repo: { full_name: 'metaky/declarative' } },
        labels: [],
        mergeable_state: 'clean',
        html_url: 'https://github.com/metaky/declarative/pull/201',
      },
      {
        number: 202,
        title: 'Test PR 202',
        draft: false,
        state: 'open',
        head: { sha: '2222222abcdef', repo: { full_name: 'metaky/declarative' } },
        labels: [],
        mergeable_state: 'clean',
        html_url: 'https://github.com/metaky/declarative/pull/202',
      },
    ],
    commentsByPr: {
      201: [
        {
          id: 999002,
          user: { login: 'external-user', type: 'User' },
          body: '<!-- pr-triage-bot -->\nspoofed without sha',
        },
      ],
      202: [],
    },
    patchStatusByCommentId: { 999002: 403 },
  });

  const result = await runPrQueueTriage({
    env: {
      GITHUB_TOKEN: 'test-token',
      GITHUB_REPOSITORY: 'metaky/declarative',
      GEMINI_API_KEY: 'test-gemini-key',
    },
    fetchImpl: harness.fetchImpl,
    createGeminiClient: harness.createGeminiClient,
  });

  assert.equal(harness.geminiCalls.length, 2);
  assert.equal(result.tiersByPr[201], 'triage:tier-1-safe');
  assert.equal(result.tiersByPr[202], 'triage:tier-1-safe');
  assert.equal(
    harness.requests.some((r) => r.method === 'PATCH'),
    false
  );
  assert.equal(
    harness.requests.some((r) => r.method === 'POST' && r.url.endsWith('/repos/metaky/declarative/issues/201/comments')),
    true
  );
  assert.equal(
    harness.requests.some((r) => r.method === 'POST' && r.url.endsWith('/repos/metaky/declarative/issues/202/comments')),
    true
  );
});

test('runPrQueueTriage skips review for genuine github-actions[bot] marker with matching SHA', async () => {
  const headSha = '3333333abcdef';
  const harness = createMockTriageHarness({
    prs: [
      {
        number: 301,
        title: 'Test PR 301',
        draft: false,
        state: 'open',
        head: { sha: headSha, repo: { full_name: 'metaky/declarative' } },
        labels: [{ name: 'triage:tier-1-safe' }],
        mergeable_state: 'clean',
        html_url: 'https://github.com/metaky/declarative/pull/301',
      },
    ],
    commentsByPr: {
      301: [
        {
          id: 888001,
          user: { login: 'github-actions[bot]', type: 'Bot' },
          body: `<!-- pr-triage-bot -->\n<!-- pr-triage-sha: ${headSha} -->\nexisting bot review`,
        },
      ],
    },
  });

  const result = await runPrQueueTriage({
    env: {
      GITHUB_TOKEN: 'test-token',
      GITHUB_REPOSITORY: 'metaky/declarative',
      GEMINI_API_KEY: 'test-gemini-key',
    },
    fetchImpl: harness.fetchImpl,
    createGeminiClient: harness.createGeminiClient,
  });

  assert.equal(result.skippedShas[301], true);
  assert.equal(result.tiersByPr[301], 'triage:tier-1-safe');
  assert.equal(harness.geminiCalls.length, 0);
});

test('runPrQueueTriage falls back to POST when PATCH on trusted bot comment returns 403 or 404', async () => {
  const harness = createMockTriageHarness({
    prs: [
      {
        number: 401,
        title: 'Test PR 401 (403 fallback)',
        draft: false,
        state: 'open',
        head: { sha: '4444444abcdef', repo: { full_name: 'metaky/declarative' } },
        labels: [],
        mergeable_state: 'clean',
        html_url: 'https://github.com/metaky/declarative/pull/401',
      },
      {
        number: 402,
        title: 'Test PR 402 (404 fallback)',
        draft: false,
        state: 'open',
        head: { sha: '5555555abcdef', repo: { full_name: 'metaky/declarative' } },
        labels: [],
        mergeable_state: 'clean',
        html_url: 'https://github.com/metaky/declarative/pull/402',
      },
    ],
    commentsByPr: {
      401: [
        {
          id: 777001,
          user: { login: 'github-actions[bot]', type: 'Bot' },
          body: '<!-- pr-triage-bot -->\n<!-- pr-triage-sha: 0000000abcdef -->\nstale',
        },
      ],
      402: [
        {
          id: 777002,
          user: { login: 'github-actions[bot]', type: 'Bot' },
          body: '<!-- pr-triage-bot -->\n<!-- pr-triage-sha: 0000000abcdef -->\nstale',
        },
      ],
    },
    patchStatusByCommentId: {
      777001: 403,
      777002: 404,
    },
  });

  const result = await runPrQueueTriage({
    env: {
      GITHUB_TOKEN: 'test-token',
      GITHUB_REPOSITORY: 'metaky/declarative',
      GEMINI_API_KEY: 'test-gemini-key',
    },
    fetchImpl: harness.fetchImpl,
    createGeminiClient: harness.createGeminiClient,
  });

  assert.equal(harness.geminiCalls.length, 2);
  assert.equal(result.tiersByPr[401], 'triage:tier-1-safe');
  assert.equal(result.tiersByPr[402], 'triage:tier-1-safe');
  assert.equal(
    harness.requests.some((r) => r.method === 'PATCH' && r.url.endsWith('/issues/comments/777001')),
    true
  );
  assert.equal(
    harness.requests.some((r) => r.method === 'POST' && r.url.endsWith('/issues/401/comments')),
    true
  );
  assert.equal(
    harness.requests.some((r) => r.method === 'PATCH' && r.url.endsWith('/issues/comments/777002')),
    true
  );
  assert.equal(
    harness.requests.some((r) => r.method === 'POST' && r.url.endsWith('/issues/402/comments')),
    true
  );
});
