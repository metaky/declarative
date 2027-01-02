import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

async function withViteSsr(fn) {
  const vite = await createServer({
    root: ROOT_DIR,
    logLevel: 'silent',
    server: { middlewareMode: true },
    appType: 'custom',
  });

  try {
    return await fn(vite);
  } finally {
    await vite.close();
  }
}

test('linkUtils normalizes rel="noopener noreferrer", detects new-tab hints, and guards plain primary clicks', async () => {
  await withViteSsr(async (vite) => {
    const {
      ensureNewTabRel,
      hasNewTabHint,
      isPlainPrimaryClick,
      resolveNewTabProps,
      NEW_TAB_ANNOUNCEMENT,
    } = await vite.ssrLoadModule('/components/ui/linkUtils.ts');

    assert.equal(ensureNewTabRel(undefined, undefined), undefined);
    assert.equal(ensureNewTabRel('_self', 'nofollow'), 'nofollow');
    assert.equal(ensureNewTabRel('_blank', undefined), 'noopener noreferrer');
    assert.equal(ensureNewTabRel('_blank', 'external'), 'external noopener noreferrer');
    assert.equal(ensureNewTabRel('_blank', 'noopener noreferrer'), 'noopener noreferrer');
    assert.equal(ensureNewTabRel('_blank', 'NoOpener external'), 'NoOpener external noreferrer');

    assert.equal(hasNewTabHint('Visit Stripe'), false);
    assert.equal(hasNewTabHint('Visit Stripe (opens in a new tab)'), true);
    assert.equal(hasNewTabHint('Opens in new window'), true);
    assert.equal(
      hasNewTabHint(React.createElement('span', null, 'Portal (new tab)')),
      true
    );
    assert.equal(hasNewTabHint('Visit Stripe', 'Visit Stripe (opens in a new tab)'), true);

    assert.equal(
      isPlainPrimaryClick({
        button: 0,
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
      }),
      true
    );
    for (const modifier of ['metaKey', 'ctrlKey', 'shiftKey', 'altKey']) {
      assert.equal(
        isPlainPrimaryClick({
          button: 0,
          metaKey: false,
          ctrlKey: false,
          shiftKey: false,
          altKey: false,
          [modifier]: true,
        }),
        false,
        `Expected ${modifier} click to be rejected`
      );
    }
    assert.equal(
      isPlainPrimaryClick({
        button: 1,
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
      }),
      false
    );

    const withAriaLabel = resolveNewTabProps({
      target: '_blank',
      children: 'Stripe',
      ariaLabel: 'Manage billing',
    });
    assert.equal(withAriaLabel.rel, 'noopener noreferrer');
    assert.equal(withAriaLabel.ariaLabel, `Manage billing ${NEW_TAB_ANNOUNCEMENT}`);
    assert.equal(withAriaLabel.shouldRenderSrOnlyHint, false);

    const withExistingAriaHint = resolveNewTabProps({
      target: '_blank',
      children: 'Stripe',
      ariaLabel: 'Manage billing (opens in a new tab)',
    });
    assert.equal(withExistingAriaHint.ariaLabel, 'Manage billing (opens in a new tab)');
    assert.equal(withExistingAriaHint.shouldRenderSrOnlyHint, false);
  });
});

test('TextLink and PrimaryButtonLink enforce rel="noopener noreferrer", new-tab announcements, opt-out, deduplication, and variants', async () => {
  await withViteSsr(async (vite) => {
    const { TextLink } = await vite.ssrLoadModule('/components/ui/TextLink.tsx');
    const { PrimaryButtonLink } = await vite.ssrLoadModule('/components/ui/PrimaryButton.tsx');

    // TextLink with target="_blank" automatically adds rel and sr-only announcement
    const externalTextLink = renderToStaticMarkup(
      React.createElement(
        TextLink,
        { href: 'https://example.com', target: '_blank' },
        'External Docs'
      )
    );
    assert.match(externalTextLink, /^<a\b/);
    assert.match(externalTextLink, /href="https:\/\/example\.com"/);
    assert.match(externalTextLink, /target="_blank"/);
    assert.match(externalTextLink, /rel="noopener noreferrer"/);
    assert.match(
      externalTextLink,
      /<span class="sr-only"> \(opens in a new tab\)<\/span><\/a>$/
    );

    // TextLink merges custom rel tokens without duplication
    const customRelTextLink = renderToStaticMarkup(
      React.createElement(
        TextLink,
        { href: 'https://example.com', target: '_blank', rel: 'external' },
        'Partner'
      )
    );
    assert.match(customRelTextLink, /rel="external noopener noreferrer"/);

    // TextLink does not duplicate new-tab text when caller already includes it
    const alreadyHintedTextLink = renderToStaticMarkup(
      React.createElement(
        TextLink,
        { href: 'https://example.com', target: '_blank' },
        'Partner (opens in a new tab)'
      )
    );
    assert.equal((alreadyHintedTextLink.match(/new tab/gi) || []).length, 1);
    assert.doesNotMatch(alreadyHintedTextLink, /class="sr-only"/);

    // TextLink respects announceNewTab={false} opt-out while keeping rel="noopener noreferrer"
    const optOutTextLink = renderToStaticMarkup(
      React.createElement(
        TextLink,
        { href: 'https://example.com', target: '_blank', announceNewTab: false },
        'Silent External'
      )
    );
    assert.match(optOutTextLink, /rel="noopener noreferrer"/);
    assert.doesNotMatch(optOutTextLink, /opens in a new tab/);

    // TextLink tone="inherit" omits text-link while retaining underline and Forced Colors focus outline
    const inheritTextLink = renderToStaticMarkup(
      React.createElement(
        TextLink,
        {
          href: 'https://billing.stripe.com/test',
          target: '_blank',
          tone: 'inherit',
          className: 'hover:text-amber-950',
        },
        'manage billing'
      )
    );
    assert.doesNotMatch(inheritTextLink, /\btext-link\b/);
    assert.match(inheritTextLink, /\bunderline\b/);
    assert.match(inheritTextLink, /\bfocus-visible:outline-transparent\b/);
    assert.match(inheritTextLink, /rel="noopener noreferrer"/);
    assert.match(inheritTextLink, /\(opens in a new tab\)/);

    // PrimaryButtonLink with target="_blank" automatically adds rel and sr-only announcement
    const primaryBlank = renderToStaticMarkup(
      React.createElement(
        PrimaryButtonLink,
        { href: 'https://example.com/start', target: '_blank' },
        'Open Tool'
      )
    );
    assert.match(primaryBlank, /^<a\b/);
    assert.match(primaryBlank, /\bbg-action-primary\b/);
    assert.match(primaryBlank, /rel="noopener noreferrer"/);
    assert.match(
      primaryBlank,
      /<span class="sr-only"> \(opens in a new tab\)<\/span><\/a>$/
    );

    // PrimaryButtonLink amber variant
    const amberBlank = renderToStaticMarkup(
      React.createElement(
        PrimaryButtonLink,
        { href: 'https://buy.stripe.com/test', target: '_blank', variant: 'amber' },
        'Give $3 Once'
      )
    );
    assert.match(amberBlank, /^<a\b/);
    assert.match(amberBlank, /\bbg-amber-700\b/);
    assert.match(amberBlank, /\btext-white\b/);
    assert.match(amberBlank, /\bborder-transparent\b/);
    assert.match(amberBlank, /\bfocus-visible:outline-transparent\b/);
    assert.match(amberBlank, /rel="noopener noreferrer"/);
    assert.match(amberBlank, /\(opens in a new tab\)/);

    // PrimaryButtonLink secondary variant
    const secondaryBlank = renderToStaticMarkup(
      React.createElement(
        PrimaryButtonLink,
        { href: 'https://buy.stripe.com/monthly', target: '_blank', variant: 'secondary' },
        'Give $5 monthly'
      )
    );
    assert.match(secondaryBlank, /^<a\b/);
    assert.match(secondaryBlank, /\bbg-white\b/);
    assert.match(secondaryBlank, /\btext-sky-700\b/);
    assert.match(secondaryBlank, /\bborder-sky-200\b/);
    assert.match(secondaryBlank, /\bfocus-visible:outline-transparent\b/);
    assert.match(secondaryBlank, /rel="noopener noreferrer"/);
    assert.match(secondaryBlank, /\(opens in a new tab\)/);

    // PrimaryButtonLink deduplicates and supports opt-out
    const primaryDedup = renderToStaticMarkup(
      React.createElement(
        PrimaryButtonLink,
        { href: 'https://example.com', target: '_blank' },
        'Open (opens in a new tab)'
      )
    );
    assert.equal((primaryDedup.match(/new tab/gi) || []).length, 1);

    const primaryOptOut = renderToStaticMarkup(
      React.createElement(
        PrimaryButtonLink,
        { href: 'https://example.com', target: '_blank', announceNewTab: false },
        'Open'
      )
    );
    assert.match(primaryOptOut, /rel="noopener noreferrer"/);
    assert.doesNotMatch(primaryOptOut, /opens in a new tab/);
  });
});

test('CoffeePage renders semantic Stripe links with rel and new-tab warnings, removes window.open, and keeps unselected button prompt', async () => {
  await withViteSsr(async (vite) => {
    const [{ CoffeePage }, { SUPPORT_LINKS }] = await Promise.all([
      vite.ssrLoadModule('/components/CoffeePage.tsx'),
      vite.ssrLoadModule('/services/supporterCardStorage.ts'),
    ]);

    const html = renderToStaticMarkup(React.createElement(CoffeePage));

    // Unselected one-time CTA remains a <button type="button">
    const promptButtonMatch = html.match(
      /<button\b[^>]*type="button"[^>]*>Choose an amount to give<\/button>/
    );
    assert.ok(
      promptButtonMatch,
      'Expected unselected one-time CTA to render as <button type="button">Choose an amount to give</button>'
    );

    // Give $5 monthly renders as a semantic external <a> with rel and new-tab announcement
    const monthlyLinkMatch = html.match(
      new RegExp(
        `<a\\b[^>]*href="${SUPPORT_LINKS.monthly.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*>[\\s\\S]*?Give \\$5 monthly[\\s\\S]*?<\\/a>`
      )
    );
    assert.ok(monthlyLinkMatch, 'Expected Give $5 monthly to render as an <a> pointing to SUPPORT_LINKS.monthly');
    assert.match(monthlyLinkMatch[0], /target="_blank"/);
    assert.match(monthlyLinkMatch[0], /rel="noopener noreferrer"/);
    assert.match(monthlyLinkMatch[0], /<span class="sr-only"> \(opens in a new tab\)<\/span>/);

    // manage or cancel monthly support renders as a semantic external <a> with rel and new-tab announcement
    const manageLinkMatch = html.match(
      new RegExp(
        `<a\\b[^>]*href="${SUPPORT_LINKS.manageMonthly.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*>[\\s\\S]*?manage or cancel monthly support[\\s\\S]*?<\\/a>`
      )
    );
    assert.ok(
      manageLinkMatch,
      'Expected manage or cancel monthly support to render as an <a> pointing to SUPPORT_LINKS.manageMonthly'
    );
    assert.match(manageLinkMatch[0], /target="_blank"/);
    assert.match(manageLinkMatch[0], /rel="noopener noreferrer"/);
    assert.match(manageLinkMatch[0], /<span class="sr-only"> \(opens in a new tab\)<\/span>/);

    // Source checks: window.open removed; selected one-time CTA uses PrimaryButtonLink with snoozeDonationBanner
    const coffeeSource = await fs.readFile(
      path.join(ROOT_DIR, 'components/CoffeePage.tsx'),
      'utf8'
    );
    assert.doesNotMatch(coffeeSource, /\bwindow\.open\b/, 'CoffeePage should not call window.open');
    assert.doesNotMatch(coffeeSource, /\bopenExternalLink\b/, 'CoffeePage should not define openExternalLink');
    assert.match(
      coffeeSource,
      /href=\{SUPPORT_LINKS\.oneTime\[selectedOption\]\}/,
      'Selected one-time CTA should link to SUPPORT_LINKS.oneTime[selectedOption]'
    );
    assert.match(
      coffeeSource,
      /const handleOneTimeDonationClick = \(\) => \{\s*snoozeDonationBanner\(THIRTY_DAYS_MS\);\s*\};/
    );
    assert.match(
      coffeeSource,
      /const handleMonthlySupportClick = \(\) => \{\s*snoozeDonationBanner\(THIRTY_DAYS_MS\);\s*\};/
    );
  });
});

test('FourTonesExplorer and HiddenDemandQuiz render Translator CTAs as semantic TextLink anchors without manual navigate()', async () => {
  await withViteSsr(async (vite) => {
    const [
      { FourTonesExplorer },
      { LiveAnnouncerProvider },
      { TranslatorStateProvider },
    ] = await Promise.all([
      vite.ssrLoadModule('/components/FourTonesExplorer.tsx'),
      vite.ssrLoadModule('/components/LiveAnnouncer.tsx'),
      vite.ssrLoadModule('/hooks/useTranslatorState.tsx'),
    ]);

    const fourTonesHtml = renderToStaticMarkup(
      React.createElement(
        LiveAnnouncerProvider,
        null,
        React.createElement(TranslatorStateProvider, null, React.createElement(FourTonesExplorer))
      )
    );

    const tryLinkMatch = fourTonesHtml.match(
      /<a\b[^>]*href="\/"[^>]*>Try this tone in Translator →<\/a>/
    );
    assert.ok(
      tryLinkMatch,
      'Expected "Try this tone in Translator →" to render as <a href="/">'
    );
    assert.match(tryLinkMatch[0], /\btext-link\b/);
    assert.match(tryLinkMatch[0], /\bunderline\b/);
    assert.doesNotMatch(
      fourTonesHtml,
      /<button\b[^>]*>Try this tone in Translator/,
      'FourTonesExplorer should not render "Try this tone in Translator" as a <button>'
    );

    const fourTonesSource = await fs.readFile(
      path.join(ROOT_DIR, 'components/FourTonesExplorer.tsx'),
      'utf8'
    );
    assert.doesNotMatch(fourTonesSource, /\bnavigate\(/, 'FourTonesExplorer should not call navigate() manually');
    assert.match(fourTonesSource, /isPlainPrimaryClick\(event\)/);
    assert.match(fourTonesSource, /<TextLink[\s\S]*?href="\/"/);

    const quizSource = await fs.readFile(
      path.join(ROOT_DIR, 'components/HiddenDemandQuiz.tsx'),
      'utf8'
    );
    assert.doesNotMatch(quizSource, /\bnavigate\(/, 'HiddenDemandQuiz should not call navigate() manually');
    assert.match(quizSource, /isPlainPrimaryClick\(event\)/);
    assert.match(
      quizSource,
      /<TextLink[\s\S]*?href="\/"[\s\S]*?onClick=\{handleOpenInTranslator\}[\s\S]*?>\s*Open in Translator →\s*<\/TextLink>/
    );
    assert.doesNotMatch(
      quizSource,
      /<button\b[^>]*>[\s\S]{0,120}?Open in Translator/,
      'HiddenDemandQuiz should not render "Open in Translator" as a <button>'
    );
  });
});

test('Existing TextLink and PrimaryButtonLink callers render without regression', async () => {
  await withViteSsr(async (vite) => {
    const [
      { HomepageGuide },
      { LearningHub },
      { NotFound },
      { Onboarding },
      { OtherTools },
      { LiveAnnouncerProvider },
      { TranslatorStateProvider },
    ] = await Promise.all([
      vite.ssrLoadModule('/components/HomepageGuide.tsx'),
      vite.ssrLoadModule('/components/LearningHub.tsx'),
      vite.ssrLoadModule('/components/NotFound.tsx'),
      vite.ssrLoadModule('/components/Onboarding.tsx'),
      vite.ssrLoadModule('/components/OtherTools.tsx'),
      vite.ssrLoadModule('/components/LiveAnnouncer.tsx'),
      vite.ssrLoadModule('/hooks/useTranslatorState.tsx'),
    ]);

    const homepageHtml = renderToStaticMarkup(React.createElement(HomepageGuide));
    assert.match(homepageHtml, /<a\b[^>]*href="\/learn"[^>]*class="[^"]*\btext-link\b/);
    assert.match(homepageHtml, /<a\b[^>]*href="\/other-tools"[^>]*class="[^"]*\btext-link\b/);

    const learningHubHtml = renderToStaticMarkup(
      React.createElement(
        LiveAnnouncerProvider,
        null,
        React.createElement(TranslatorStateProvider, null, React.createElement(LearningHub))
      )
    );
    assert.match(learningHubHtml, /<a\b[^>]*href="\/"[^>]*class="[^"]*\btext-link\b/);

    const notFoundHtml = renderToStaticMarkup(React.createElement(NotFound));
    assert.match(
      notFoundHtml,
      /<a\b[^>]*href="\/"[^>]*class="[^"]*\bbg-action-primary\b[^"]*"[^>]*>Go to Translator<\/a>/
    );

    const onboardingHtml = renderToStaticMarkup(
      React.createElement(Onboarding, { onDismiss: () => {} })
    );
    assert.match(
      onboardingHtml,
      /<a\b[^>]*href="\/learn"[^>]*class="[^"]*\btext-link\b[^"]*"[^>]*>Start practicing<\/a>/
    );

    const otherToolsHtml = renderToStaticMarkup(React.createElement(OtherTools));
    const behaviorReportLink = otherToolsHtml.match(
      /<a\b[^>]*href="https:\/\/pdayouriep\.org\/behavior-report"[^>]*class="[^"]*\bbg-action-primary\b[^"]*"[^>]*>[\s\S]*?<\/a>/
    );
    assert.ok(behaviorReportLink, 'Expected PrimaryButtonLink for Behavior Report Analyzer');
    assert.match(behaviorReportLink[0], /rel="noopener noreferrer"/);
    assert.equal(
      (behaviorReportLink[0].match(/\(opens in a new tab\)/g) || []).length,
      1,
      'Expected exactly one new-tab announcement on Behavior Report Analyzer link'
    );

    const openIepLink = otherToolsHtml.match(
      /<a\b[^>]*href="https:\/\/pdayouriep\.org\/"[^>]*class="[^"]*\btext-link\b[^"]*"[^>]*>[\s\S]*?<\/a>/
    );
    assert.ok(openIepLink, 'Expected TextLink for Open IEP Assistant');
    assert.match(openIepLink[0], /rel="noopener noreferrer"/);
    assert.equal(
      (openIepLink[0].match(/\(opens in a new tab\)/g) || []).length,
      1,
      'Expected exactly one new-tab announcement on Open IEP Assistant link'
    );
  });
});
