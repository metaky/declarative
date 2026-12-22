import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const MIN_NON_TEXT_CONTRAST = 3.0;

/**
 * Parse a CSS `oklch(L% C H)` string into numeric components.
 */
function parseOklch(value) {
  const match = value.trim().match(/^oklch\(\s*([0-9.]+)%\s+([0-9.]+)\s+([0-9.]+)\s*\)$/);
  assert.ok(match, `Expected oklch(L% C H) syntax, got: ${value}`);
  return {
    L: Number(match[1]) / 100,
    C: Number(match[2]),
    H: Number(match[3]),
  };
}

/**
 * Convert OKLCH (L in [0,1], C >= 0, H in degrees) to sRGB channels in [0,1].
 * Standard Björn Ottosson OKLab -> LMS -> linear sRGB -> sRGB transform.
 */
function oklchToSrgb({ L, C, H }) {
  const hRad = (H * Math.PI) / 180;
  const a = C * Math.cos(hRad);
  const b = C * Math.sin(hRad);

  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const rLin = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const gLin = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bLin = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;

  const toGamma = (c) => {
    const clamped = Math.min(1, Math.max(0, c));
    return clamped <= 0.0031308
      ? 12.92 * clamped
      : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  };

  return [toGamma(rLin), toGamma(gLin), toGamma(bLin)];
}

function hexToSrgb(hex) {
  const clean = hex.replace(/^#/, '');
  assert.equal(clean.length, 6, `Expected 6-digit hex color, got: ${hex}`);
  return [
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255,
  ];
}

function compositeOver(fg, alpha, bg) {
  return [
    fg[0] * alpha + bg[0] * (1 - alpha),
    fg[1] * alpha + bg[1] * (1 - alpha),
    fg[2] * alpha + bg[2] * (1 - alpha),
  ];
}

function relativeLuminance([r, g, b]) {
  const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(srgbA, srgbB) {
  const lumA = relativeLuminance(srgbA);
  const lumB = relativeLuminance(srgbB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

function parseThemeTokens(css) {
  const themeMatches = [...css.matchAll(/@theme\s*\{([\s\S]*?)\}/g)];
  assert.ok(themeMatches.length > 0, 'Expected at least one @theme block in index.css');

  const tokens = new Map();
  for (const themeMatch of themeMatches) {
    for (const match of themeMatch[1].matchAll(/(--color-[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
      tokens.set(match[1], match[2].trim());
    }
  }
  return tokens;
}

// Paired Tailwind v4 surface colors used behind each semantic control token
const WHITE = hexToSrgb('#ffffff');
const GRAY_50 = oklchToSrgb(parseOklch('oklch(98.5% 0.002 247.839)'));
const SKY_50 = oklchToSrgb(parseOklch('oklch(97.7% 0.013 236.62)'));
const SKY_50_70_OVER_WHITE = compositeOver(SKY_50, 0.7, WHITE);
const AMBER_50 = oklchToSrgb(parseOklch('oklch(98.7% 0.022 95.277)'));
const AMBER_50_50_OVER_WHITE = compositeOver(AMBER_50, 0.5, WHITE);
const AMBER_50_70_OVER_WHITE = compositeOver(AMBER_50, 0.7, WHITE);
const AMBER_50_85_OVER_WHITE = compositeOver(AMBER_50, 0.85, WHITE);

const TOKEN_SURFACE_PAIRS = [
  {
    token: '--color-control-border',
    surfaces: [
      { name: 'bg-gray-50', srgb: GRAY_50 },
      { name: 'bg-white', srgb: WHITE },
    ],
  },
  {
    token: '--color-control-border-selected',
    surfaces: [
      { name: 'bg-white', srgb: WHITE },
      { name: 'bg-sky-50/70 over white', srgb: SKY_50_70_OVER_WHITE },
    ],
  },
  {
    token: '--color-control-icon-sky',
    surfaces: [
      { name: 'bg-white', srgb: WHITE },
      { name: 'bg-sky-50/70 over white', srgb: SKY_50_70_OVER_WHITE },
    ],
  },
  {
    token: '--color-switch-track-off',
    surfaces: [
      { name: 'bg-gray-50', srgb: GRAY_50 },
      { name: 'bg-white (switch thumb)', srgb: WHITE },
    ],
  },
  {
    token: '--color-icon-muted',
    surfaces: [{ name: 'bg-white', srgb: WHITE }],
  },
  {
    token: '--color-icon-slate',
    surfaces: [{ name: 'bg-sky-50', srgb: SKY_50 }],
  },
  {
    token: '--color-icon-amber',
    surfaces: [
      { name: 'bg-amber-50/50 over white', srgb: AMBER_50_50_OVER_WHITE },
      { name: 'bg-amber-50/70 over white', srgb: AMBER_50_70_OVER_WHITE },
      { name: 'bg-amber-50/85 over white', srgb: AMBER_50_85_OVER_WHITE },
    ],
  },
];

test('all @theme semantic control tokens achieve >= 3.0:1 WCAG 2.2 SC 1.4.11 contrast against paired surfaces', async () => {
  const css = await fs.readFile(path.join(ROOT_DIR, 'index.css'), 'utf8');
  const tokens = parseThemeTokens(css);

  for (const { token, surfaces } of TOKEN_SURFACE_PAIRS) {
    const rawValue = tokens.get(token);
    assert.ok(rawValue, `Missing semantic token ${token} in index.css @theme block`);

    const tokenSrgb = oklchToSrgb(parseOklch(rawValue));
    for (const surface of surfaces) {
      const ratio = contrastRatio(tokenSrgb, surface.srgb);
      assert.ok(
        ratio >= MIN_NON_TEXT_CONTRAST,
        `Expected ${token} (${rawValue}) against ${surface.name} to be >= ${MIN_NON_TEXT_CONTRAST}:1, got ${ratio.toFixed(2)}:1`
      );
    }
  }
});

test('index.css defines all shared control component classes and forced-colors fallbacks', async () => {
  const css = await fs.readFile(path.join(ROOT_DIR, 'index.css'), 'utf8');

  assert.match(css, /@layer\s+components\s*\{/);

  const requiredClasses = [
    '.control-input-border',
    '.control-tone-selected',
    '.control-switch-off',
    '.control-icon-btn-neutral',
    '.control-icon-btn-slate',
    '.control-icon-btn-sky',
    '.control-icon-btn-amber',
  ];

  for (const className of requiredClasses) {
    assert.ok(css.includes(className), `Expected ${className} to be defined in index.css`);
  }

  assert.match(css, /@media\s*\(\s*forced-colors\s*:\s*active\s*\)/);
  assert.match(css, /ButtonText/);
  assert.match(css, /CanvasText/);
});

test('target components use shared control classes and remove translucent amber close icons', async () => {
  const [onboarding, translator, supporterCard, donationBanner] = await Promise.all([
    fs.readFile(path.join(ROOT_DIR, 'components/Onboarding.tsx'), 'utf8'),
    fs.readFile(path.join(ROOT_DIR, 'components/Translator.tsx'), 'utf8'),
    fs.readFile(path.join(ROOT_DIR, 'components/InFeedSupporterCard.tsx'), 'utf8'),
    fs.readFile(path.join(ROOT_DIR, 'components/DonationBanner.tsx'), 'utf8'),
  ]);

  assert.match(onboarding, /\bcontrol-icon-btn-slate\b/);
  assert.doesNotMatch(onboarding, /\btext-slate-400\b/);

  assert.match(translator, /\bcontrol-input-border\b/);
  assert.match(translator, /\bcontrol-tone-selected\b/);
  assert.match(translator, /\bcontrol-icon-btn-sky\b/);
  assert.match(translator, /\bcontrol-icon-btn-neutral\b/);
  assert.match(translator, /\bcontrol-switch-off\b/);

  assert.match(supporterCard, /\bcontrol-icon-btn-amber\b/);
  assert.doesNotMatch(supporterCard, /text-amber-500\/70/);

  const amberMatches = donationBanner.match(/\bcontrol-icon-btn-amber\b/g) || [];
  assert.equal(amberMatches.length, 3, 'Expected all 3 close buttons in DonationBanner.tsx to use control-icon-btn-amber');
  assert.doesNotMatch(donationBanner, /text-amber-600\/80|text-amber-700\/70/);

  for (const [fileName, source] of [
    ['InFeedSupporterCard.tsx', supporterCard],
    ['DonationBanner.tsx', donationBanner],
  ]) {
    const closeButtons = source.match(/<button\b(?:(?!<\/button>)[\s\S])*?<CloseIcon\b(?:(?!<\/button>)[\s\S])*?<\/button>/g) || [];
    assert.ok(closeButtons.length > 0, `Expected at least one CloseIcon button in ${fileName}`);
    for (const buttonMarkup of closeButtons) {
      assert.match(buttonMarkup, /\bcontrol-icon-btn-amber\b/, `Expected ${fileName} CloseIcon button to use control-icon-btn-amber`);
      assert.doesNotMatch(
        buttonMarkup,
        /text-amber-\d+\/\d+/,
        `Expected ${fileName} CloseIcon button to not use translucent amber opacity modifiers`
      );
    }
  }

  const switchButtons = translator.match(/<button\b(?:(?!<\/button>)[\s\S])*?role="switch"(?:(?!<\/button>)[\s\S])*?<\/button>/g) || [];
  assert.equal(switchButtons.length, 1, 'Expected Fewer Words role="switch" button in Translator.tsx');
  assert.match(switchButtons[0], /\bborder\s+border-transparent\b/, 'Expected switch button to reserve a 1px transparent border');
  assert.match(switchButtons[0], /forced-colors:border-\[ButtonText\]/, 'Expected switch button to render a ButtonText border in forced-colors mode');
  const switchThumbMatch = switchButtons[0].match(/<span\b[^>]*>/);
  assert.ok(switchThumbMatch, 'Expected switch thumb span inside role="switch" button');
  assert.match(switchThumbMatch[0], /forced-colors:border-\[ButtonText\]/, 'Expected switch thumb to render a ButtonText border in forced-colors mode');
  assert.match(switchThumbMatch[0], /forced-colors:bg-\[ButtonText\]/, 'Expected switch thumb to render a ButtonText background in forced-colors mode');
});
