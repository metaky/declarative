import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import { createServer } from 'vite';
import { scanDemand } from '../services/demandRadar.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const COMPONENTS_DIR = path.join(ROOT_DIR, 'components');

// WAI-ARIA 1.2 roles that prohibit naming via aria-label / aria-labelledby
const NAME_PROHIBITED_ROLES = new Set([
  'caption',
  'code',
  'deletion',
  'emphasis',
  'generic',
  'insertion',
  'mark',
  'none',
  'paragraph',
  'presentation',
  'strong',
  'subscript',
  'superscript',
  'suggestion',
  'time',
]);

const GENERIC_HTML_TAGS = new Set(['div', 'span']);
const NAMING_ATTRIBUTES = new Set(['aria-label', 'aria-labelledby']);

function isValidExplicitRoleValue(rawValue) {
  if (typeof rawValue !== 'string') return false;
  const tokens = rawValue
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return false;
  return tokens.some((token) => !NAME_PROHIBITED_ROLES.has(token));
}

function validateRoleExpression(expr) {
  if (!expr) return { valid: false, reason: 'missing role attribute' };

  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
    return isValidExplicitRoleValue(expr.text)
      ? { valid: true }
      : { valid: false, reason: `prohibited or empty role="${expr.text}"` };
  }

  if (ts.isJsxExpression(expr)) {
    return validateRoleExpression(expr.expression);
  }

  if (ts.isParenthesizedExpression(expr)) {
    return validateRoleExpression(expr.expression);
  }

  if (ts.isIdentifier(expr) && expr.text === 'undefined') {
    return { valid: false, reason: 'role evaluates to undefined' };
  }

  if (expr.kind === ts.SyntaxKind.NullKeyword) {
    return { valid: false, reason: 'role evaluates to null' };
  }

  if (ts.isConditionalExpression(expr)) {
    const whenTrue = validateRoleExpression(expr.whenTrue);
    const whenFalse = validateRoleExpression(expr.whenFalse);
    if (!whenTrue.valid) return whenTrue;
    if (!whenFalse.valid) return whenFalse;
    return { valid: true };
  }

  // Non-literal dynamic role identifier/expression (e.g. role={computedRole}) is allowed
  return { valid: true };
}

function getJsxAttributeName(attr) {
  if (!ts.isJsxAttribute(attr)) return null;
  return attr.name.getText();
}

function isNamingAttributeAlwaysAbsent(attr) {
  if (!attr.initializer) return true;
  if (ts.isJsxExpression(attr.initializer)) {
    const expr = attr.initializer.expression;
    if (!expr) return true;
    if (ts.isIdentifier(expr) && expr.text === 'undefined') return true;
    if (expr.kind === ts.SyntaxKind.NullKeyword) return true;
  }
  return false;
}

export function findProhibitedAriaLabelInTsx(source, filePath = '<inline.tsx>') {
  const sourceFile = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
  const violations = [];

  function visit(node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tagName = node.tagName.getText(sourceFile);
      if (GENERIC_HTML_TAGS.has(tagName)) {
        let namingAttr = null;
        let roleAttr = null;

        for (const prop of node.attributes.properties) {
          const name = getJsxAttributeName(prop);
          if (!name) continue;
          if (NAMING_ATTRIBUTES.has(name) && !isNamingAttributeAlwaysAbsent(prop)) {
            namingAttr = name;
          } else if (name === 'role') {
            roleAttr = prop;
          }
        }

        if (namingAttr) {
          const roleCheck = roleAttr
            ? validateRoleExpression(roleAttr.initializer)
            : { valid: false, reason: 'missing role attribute' };

          if (!roleCheck.valid) {
            const { line, character } = sourceFile.getLineAndCharacterOfPosition(
              node.getStart(sourceFile)
            );
            violations.push({
              filePath,
              line: line + 1,
              column: character + 1,
              tagName,
              namingAttr,
              reason: roleCheck.reason,
            });
          }
        }
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return violations;
}

export function findProhibitedAriaLabelInHtml(html, sourceName = '<ssr>') {
  const violations = [];
  const tagRegex = /<(div|span)\b([^>]*)>/gi;

  for (const match of html.matchAll(tagRegex)) {
    const tagName = match[1].toLowerCase();
    const attrsText = match[2];

    const namingMatch = attrsText.match(/\b(aria-label|aria-labelledby)\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (!namingMatch) continue;

    const namingAttr = namingMatch[1].toLowerCase();
    const roleMatch = attrsText.match(/\brole\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const roleValue = roleMatch ? (roleMatch[1] ?? roleMatch[2] ?? '') : null;

    if (roleValue === null || !isValidExplicitRoleValue(roleValue)) {
      violations.push({
        sourceName,
        tagName,
        namingAttr,
        roleValue,
        snippet: match[0],
      });
    }
  }

  return violations;
}

async function listTsxFiles(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listTsxFiles(fullPath)));
    } else if (entry.isFile() && entry.name.endsWith('.tsx')) {
      files.push(fullPath);
    }
  }

  return files.sort();
}

test('ARIA label guard flags plain <div> and <span> elements using aria-label or aria-labelledby without a valid role', () => {
  const badTsx = `
    export function BadExamples() {
      return (
        <>
          <div className="chips" aria-label="Unroled chips" />
          <span aria-labelledby="heading-id">Text</span>
          <div role="generic" aria-label="Explicit generic">Generic</div>
          <div role="presentation" aria-label="Presentational">Hidden role</div>
          <span role="none" aria-label="None role">None</span>
          <div
            onClick={() => 1 > 0}
            aria-label="Multiline with arrow"
          >
            Multiline
          </div>
          <div role="group" aria-label="Valid group">OK</div>
          <span role="status" aria-label="Valid status">OK</span>
          <section aria-label="Valid section">OK</section>
        </>
      );
    }
  `;

  const tsxViolations = findProhibitedAriaLabelInTsx(badTsx, 'BadExamples.tsx');
  assert.equal(tsxViolations.length, 6, `Expected 6 TSX violations, got ${JSON.stringify(tsxViolations)}`);
  assert.deepEqual(
    tsxViolations.map((v) => `${v.tagName}:${v.namingAttr}`),
    [
      'div:aria-label',
      'span:aria-labelledby',
      'div:aria-label',
      'div:aria-label',
      'span:aria-label',
      'div:aria-label',
    ]
  );

  const badHtml = `
    <div class="a" aria-label="Bad div"></div>
    <span aria-labelledby="x">Bad span</span>
    <div role="presentation" aria-label="Bad presentation"></div>
    <div role="group" aria-label="Good group"></div>
    <section aria-label="Good landmark"></section>
  `;
  const htmlViolations = findProhibitedAriaLabelInHtml(badHtml, 'bad-html');
  assert.equal(htmlViolations.length, 3, `Expected 3 HTML violations, got ${JSON.stringify(htmlViolations)}`);
});

test('Static guard: components/**/*.tsx has no <div> or <span> with aria-label or aria-labelledby lacking a valid role', async () => {
  const tsxFiles = await listTsxFiles(COMPONENTS_DIR);
  assert.ok(tsxFiles.length > 0, 'Expected to find TSX component files under components/');

  const allViolations = [];
  for (const filePath of tsxFiles) {
    const source = await fs.readFile(filePath, 'utf8');
    const relPath = path.relative(ROOT_DIR, filePath);
    allViolations.push(...findProhibitedAriaLabelInTsx(source, relPath));
  }

  assert.deepEqual(
    allViolations,
    [],
    `Found prohibited aria-label/aria-labelledby on generic elements:\n${allViolations
      .map((v) => `  - ${v.filePath}:${v.line}:${v.column} <${v.tagName} ${v.namingAttr}> (${v.reason})`)
      .join('\n')}`
  );
});

test('SSR guard: DemandRadarPanel, Translator, and BeforeAfterFlipCards render valid landmarks/roles with no prohibited aria-label', async () => {
  const vite = await createServer({
    root: ROOT_DIR,
    logLevel: 'silent',
    server: { middlewareMode: true },
    appType: 'custom',
  });

  try {
    const [{ DemandRadarPanel }, { Translator }, { BeforeAfterFlipCards }] = await Promise.all([
      vite.ssrLoadModule('/components/DemandRadarPanel.tsx'),
      vite.ssrLoadModule('/components/Translator.tsx'),
      vite.ssrLoadModule('/components/BeforeAfterFlipCards.tsx'),
    ]);

    const inputText = 'Put your shoes on now';
    const demandRadarHtml = renderToStaticMarkup(
      React.createElement(DemandRadarPanel, {
        result: scanDemand(inputText),
        inputText,
        onIgnoreSignal: () => {},
      })
    );

    assert.match(
      demandRadarHtml,
      /^<section\b[^>]*\baria-label="Demand Radar analysis"[^>]*>/,
      'Expected DemandRadarPanel root element to render as <section aria-label="Demand Radar analysis">'
    );
    assert.deepEqual(
      findProhibitedAriaLabelInHtml(demandRadarHtml, 'DemandRadarPanel'),
      [],
      'DemandRadarPanel SSR output should have no prohibited aria-label on div/span'
    );

    const demandRadarSource = await fs.readFile(
      path.join(COMPONENTS_DIR, 'DemandRadarPanel.tsx'),
      'utf8'
    );
    assert.match(
      demandRadarSource,
      /const panelRef = useRef<HTMLElement>\(null\);/,
      'Expected panelRef in DemandRadarPanel.tsx to be typed as HTMLElement'
    );

    const translatorHtml = renderToStaticMarkup(
      React.createElement(Translator, {
        history: [],
        onHistorySave: () => {},
        onClearHistory: () => {},
      })
    );
    assert.deepEqual(
      findProhibitedAriaLabelInHtml(translatorHtml, 'Translator'),
      [],
      'Translator SSR output should have no prohibited aria-label on div/span'
    );

    const translatorSource = await fs.readFile(
      path.join(COMPONENTS_DIR, 'Translator.tsx'),
      'utf8'
    );
    assert.match(
      translatorSource,
      /<div[^>]*role="group"[^>]*aria-label="Recent interests"/,
      'Expected Recent interests container in Translator.tsx to include role="group"'
    );
    assert.match(
      translatorSource,
      /<div[^>]*role="group"[^>]*aria-label="Starter interests"/,
      'Expected Starter interests container in Translator.tsx to include role="group"'
    );

    const flipCardsHtml = renderToStaticMarkup(React.createElement(BeforeAfterFlipCards));
    assert.deepEqual(
      findProhibitedAriaLabelInHtml(flipCardsHtml, 'BeforeAfterFlipCards'),
      [],
      'BeforeAfterFlipCards SSR output should have no prohibited aria-label on div/span'
    );
    assert.doesNotMatch(
      flipCardsHtml,
      /aria-label="Demand signals present"/,
      'Expected prohibited aria-label="Demand signals present" to be removed from flip cards'
    );
    assert.match(
      flipCardsHtml,
      />Signals:<\/span>/,
      'Expected visible "Signals:" prefix span to remain in flip cards'
    );
    assert.match(
      flipCardsHtml,
      /<div[^>]*role="group"[^>]*aria-label="Filter flip cards by everyday moment"/,
      'Expected category filter container to preserve role="group"'
    );
    assert.match(
      flipCardsHtml,
      /<div[^>]*role="button"[^>]*data-testid="flip-card-interactive"/,
      'Expected flip card interactive element to preserve role="button"'
    );

    const [
      { HiddenDemandQuiz },
      { FourTonesExplorer },
      { CapacityLadder },
      { HiddenDemandPatterns },
      { LiveAnnouncerProvider },
      { TranslatorStateProvider },
    ] = await Promise.all([
      vite.ssrLoadModule('/components/HiddenDemandQuiz.tsx'),
      vite.ssrLoadModule('/components/FourTonesExplorer.tsx'),
      vite.ssrLoadModule('/components/CapacityLadder.tsx'),
      vite.ssrLoadModule('/components/HiddenDemandPatterns.tsx'),
      vite.ssrLoadModule('/components/LiveAnnouncer.tsx'),
      vite.ssrLoadModule('/hooks/useTranslatorState.tsx'),
    ]);

    const wrapWithLearnProviders = (Component) =>
      React.createElement(
        LiveAnnouncerProvider,
        null,
        React.createElement(TranslatorStateProvider, null, React.createElement(Component))
      );

    for (const [name, Component, needsProviders] of [
      ['HiddenDemandQuiz', HiddenDemandQuiz, true],
      ['FourTonesExplorer', FourTonesExplorer, true],
      ['CapacityLadder', CapacityLadder, false],
      ['HiddenDemandPatterns', HiddenDemandPatterns, false],
    ]) {
      const element = needsProviders
        ? wrapWithLearnProviders(Component)
        : React.createElement(Component);
      const html = renderToStaticMarkup(element);
      assert.deepEqual(
        findProhibitedAriaLabelInHtml(html, name),
        [],
        `${name} SSR output should have no prohibited aria-label on div/span`
      );
    }
  } finally {
    await vite.close();
  }
});
