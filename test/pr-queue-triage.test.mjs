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

test('extractTriageMarker extracts latest bot marker and SHA and ignores unrelated comments', () => {
  const comments = [
    { id: 1, body: 'Looks good to me!' },
    { id: 2, body: '<!-- pr-triage-bot -->\n<!-- pr-triage-sha: 1111111abcdef -->\nold' },
    { id: 3, body: 'Another human comment' },
    { id: 4, body: '<!-- pr-triage-bot -->\n<!-- pr-triage-sha: 2222222abcdef -->\nnew' },
  ];

  const marker = extractTriageMarker(comments);
  assert.deepEqual(marker, {
    commentId: 4,
    reviewedSha: '2222222abcdef',
    body: '<!-- pr-triage-bot -->\n<!-- pr-triage-sha: 2222222abcdef -->\nnew',
  });
  assert.equal(extractTriageMarker([{ id: 1, body: 'plain comment' }]), null);
  assert.equal(extractTriageMarker([]), null);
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
