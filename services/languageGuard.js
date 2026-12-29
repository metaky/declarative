/**
 * Shared zero-dependency ESM language guard for client and server.
 * Detects non-Latin scripts and common Latin-script non-English caregiver inputs
 * (Dutch, German, French, Spanish, Danish) while remaining conservative on short
 * 1-2 word English phrases and English sentences containing proper nouns or loanwords.
 */

export const NON_LATIN_REGEX =
  /[\u0370-\u03FF\u0400-\u04FF\u0590-\u05FF\u0600-\u06FF\u0900-\u097F\u0E00-\u0E7F\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/;

const INVERTED_SPANISH_PUNCTUATION_REGEX = /[¿¡]/;
const STRONG_DIACRITIC_REGEX = /[ßøæåäöüñç]/i;
const GENERAL_DIACRITIC_REGEX = /[\u00C0-\u024F]/;

/**
 * Unambiguous multi-word phrases and single-word politeness/greeting markers
 * that never appear as standard English caregiver statements.
 */
const UNAMBIGUOUS_NON_ENGLISH_PHRASES_REGEX =
  /\b(?:por favor|s'il vous pla[iî]t|s'il te pla[iî]t|buenos d[ií]as|buenas tardes|buenas noches|alsjeblieft|alstublieft|dank je|dank u|goedemorgen|guten morgen|guten tag|viel spaß|auf wiedersehen|bitte|bonjour|hola|danke|merci|stop met|stop med|het is tijd|il est temps|es hora de|det er tid|det er sengetid|ryd op|g[aå] i seng|naar bed|naar beneden|ins bett|zum essen|deja de|ne cours pas|no (?:corras|grites|toques|pegues|saltes|llores|hagas|puedes|quieras))\b/i;

/**
 * Unambiguous non-English function words, pronouns, imperatives, and common
 * caregiver nouns across Dutch, German, French, Spanish, and Danish.
 * Words that are also valid English words (e.g. "in", "is", "no", "stop", "for",
 * "her", "was", "die", "den", "man", "met", "van", "come", "son", "mad", "dine")
 * are intentionally excluded.
 */
const NON_ENGLISH_WORDS = new Set([
  // Shared across multiple Latin-script non-English languages
  'de', 'du', 'en', 'et', 'la', 'le', 'nu', 'tu', 'je', 'ikke', 'niet', 'nicht',

  // Dutch
  'jij', 'jouw', 'het', 'een', 'naar', 'aan', 'uit', 'voor', 'maar', 'ook',
  'nog', 'wel', 'ik', 'wij', 'jullie', 'hun', 'zijn', 'hebben', 'moet',
  'moeten', 'mag', 'wil', 'wilt', 'ga', 'gaan', 'kom', 'komen', 'doe', 'doen',
  'zet', 'zetten', 'ruim', 'ruimen', 'opruimen', 'poets', 'poetsen', 'tanden',
  'schoenen', 'jas', 'handen', 'wassen', 'eten', 'etenstijd', 'slapen',
  'bedtijd', 'speelgoed', 'kamer', 'huis', 'beneden', 'boven', 'schreeuwen',
  'rennen', 'huiswerk', 'aankleden', 'uitdoen', 'aandoen', 'leggen', 'zitten',
  'luister', 'luisteren', 'kijk', 'kijken', 'wacht', 'wachten', 'klaar', 'snel',
  'graag', 'deze', 'dat', 'dit', 'hier', 'daar', 'waar', 'wanneer', 'waarom',
  'hoe', 'geen', 'meer', 'toch', 'dus', 'bij', 'onder', 'tussen', 'zonder',
  'tegen', 'bord', 'leeg', 'huilen', 'slaan', 'zachtjes', 'rustig',

  // German
  'ich', 'wir', 'ihr', 'sie', 'dein', 'deine', 'deinen', 'deiner', 'mein',
  'meine', 'euer', 'das', 'der', 'des', 'dem', 'ein', 'eine', 'einen', 'einem',
  'kein', 'keine', 'jetzt', 'sofort', 'schnell', 'und', 'oder', 'aber', 'weil',
  'wenn', 'dass', 'schon', 'noch', 'auch', 'immer', 'nie', 'sehr', 'zu', 'zum',
  'zur', 'ins', 'auf', 'aus', 'mit', 'von', 'bei', 'nach', 'vor', 'über',
  'unter', 'zieh', 'ziehen', 'räum', 'räumen', 'aufräumen', 'hör', 'hören',
  'aufhören', 'mach', 'machen', 'putz', 'putzen', 'wasch', 'waschen', 'geh',
  'gehen', 'komm', 'kommen', 'iss', 'essen', 'schlaf', 'schlafen', 'bleib',
  'bleiben', 'lass', 'lassen', 'leg', 'legen', 'setz', 'setzen', 'musst',
  'müssen', 'sollst', 'sollen', 'kannst', 'können', 'willst', 'wollen',
  'schuhe', 'zähne', 'hände', 'zimmer', 'spielzeug', 'bett', 'fernseher',
  'hausaufgaben', 'schreien', 'leise', 'ruhig', 'fertig', 'zeit',
  'schlafenszeit', 'abendessen', 'anziehen', 'ausziehen',

  // French
  'nous', 'vous', 'ils', 'elles', 'les', 'des', 'une', 'au', 'aux', 'dans',
  'avec', 'sans', 'sous', 'chez', 'vers', 'mais', 'où', 'donc', 'ne', 'rien',
  'jamais', 'toujours', 'maintenant', 'vite', 'tout', 'tous', 'très', 'trop',
  'bien', 'ici', 'là', 'pourquoi', 'quand', 'comment', 'est', 'sont', 'faut',
  'dois', 'devez', 'peux', 'pouvez', 'veux', 'voulez', 'vais', 'vas', 'allez',
  'va', 'viens', 'venez', 'mettez', 'ranger', 'arrête', 'arrêtez', 'arrete',
  'arretez', 'éteins', 'eteins', 'éteignez', 'lavez', 'lave-toi', 'brosse',
  'brosser', 'mange', 'manger', 'dors', 'dormir', 'cours', 'courir', 'crier',
  'jouets', 'chaussures', 'chambre', 'maison', 'télé', 'tele', 'devoirs',
  'dîner', 'temps', 'heure', 'tes', 'ta', 'vos', 'votre', 'notre', 'nos',
  'mes', 'ma', 'mon', "c'est", "d'aller", "qu'il", "n'est", "j'ai", "s'il",
  'plaît', 'plait',

  // Spanish
  'el', 'los', 'las', 'una', 'unos', 'unas', 'del', 'por', 'con', 'sobre',
  'entre', 'hacia', 'hasta', 'pero', 'porque', 'cuando', 'donde', 'dónde',
  'cómo', 'qué', 'quién', 'ahora', 'siempre', 'nunca', 'muy', 'más', 'también',
  'aquí', 'allí', 'gracias', 'tienes', 'debes', 'puedes', 'quieres', 'vamos',
  'ven', 'pon', 'ponte', 'recoge', 'limpia', 'deja', 'apaga', 'enciende',
  'lávate', 'lavate', 'cepilla', 'cepíllate', 'cepillate', 'comer', 'cena',
  'cenar', 'duerme', 'corras', 'correr', 'gritar', 'grites', 'silencio',
  'zapatos', 'juguetes', 'cuarto', 'habitación', 'habitacion', 'casa', 'manos',
  'dientes', 'cama', 'hora', 'tarea', 'deberes', 'tus', 'mis', 'sus',
  'nuestro', 'nuestra', 'estos', 'estas', 'eso', 'esto', 'ese', 'esa', 'es',
  'está', 'están', 'estan', 'hay', 'hacer', 'vete', 'baja', 'sube', 'siéntate',
  'sientate', 'escucha', 'rápido', 'rapido', 'despacio', 'cuidado',

  // Danish
  'jeg', 'vi', 'jer', 'det', 'og', 'eller', 'fordi', 'når', 'hvor', 'hvordan',
  'hvorfor', 'hvad', 'hvem', 'altid', 'aldrig', 'meget', 'også', 'på', 'af',
  'til', 'med', 'fra', 'ved', 'efter', 'før', 'uden', 'mod', 'skal', 'vil',
  'kan', 'må', 'bør', 'er', 'være', 'blive', 'gå', 'komme', 'ryd', 'rydde',
  'sluk', 'slukke', 'tænd', 'tænde', 'vask', 'vaske', 'børst', 'børste',
  'spis', 'spise', 'sov', 'sove', 'løb', 'løbe', 'råb', 'råbe', 'sidde',
  'vente', 'lyt', 'lytte', 'skynd', 'dig', 'mig', 'vores', 'jeres', 'sko',
  'jakke', 'tøj', 'tænder', 'hænder', 'værelse', 'legetøj', 'seng', 'sengetid',
  'aftensmad', 'fjernsyn', 'fjernsynet', 'lektier', 'stille', 'rolig',
  'indenfor', 'udenfor', 'færdig', 'hurtigt', 'tak', 'hej', 'venligst',
]);

/**
 * Common English function words and caregiver vocabulary used to prevent
 * false positives on English sentences containing loanwords or foreign names.
 */
const ENGLISH_WORDS = new Set([
  'the', 'and', 'you', 'your', "you're", 'to', 'of', 'that', 'this', 'with',
  'for', 'are', 'is', 'it', "it's", 'we', "we're", 'i', "i'm", "i've", 'my',
  'our', 'have', 'has', 'can', "can't", 'could', 'would', 'should', 'will',
  "won't", "don't", 'do', 'does', 'not', 'now', 'right', 'please', 'put',
  'get', 'go', 'come', 'stop', 'brush', 'wash', 'clean', 'pick', 'turn', 'eat',
  'sit', 'wait', 'listen', 'look', 'take', 'give', 'finish', 'leave', 'ready',
  'time', 'shoes', 'teeth', 'hands', 'toys', 'room', 'bed', 'bedtime',
  'dinner', 'school', 'homework', 'quiet', 'loud', 'away', 'down', 'up', 'off',
  'on', 'out', 'here', 'there', 'when', 'what', 'why', 'how', 'if', 'before',
  'after', 'need', 'want', "let's", 'because', 'going', 'being', 'still',
  'already', 'always', 'never', 'every', 'just', 'so', 'but', 'from', 'about',
  'into', 'them', 'they', 'their', 'his', 'her', 'she', 'him', 'he', 'a', 'an',
  'yes', 'no', 'okay', 'ok', 'thanks', 'thank',
  'bath', 'shower', 'pajamas', 'coat', 'jacket', 'socks', 'pants', 'backpack',
  'seatbelt', 'hitting', 'biting', 'kicking', 'yelling', 'screaming', 'running',
  'jumping', 'throwing', 'touching', 'gentle', 'inside', 'outside', 'upstairs',
  'downstairs', 'voice', 'screen', 'screens', 'ipad', 'potty', 'breakfast',
  'food', 'clothes', 'dressed', 'hurry', 'calm', 'careful', 'seat', 'chair',
  'floor', 'kitchen', 'bathroom', 'bedroom', 'sister', 'brother', 'mommy',
  'daddy', 'mom', 'dad', 'until', 'stay', 'walk', 'play', 'read', 'move',
  'keep', 'close', 'share', 'again', 'first', 'next', 'soon', 'today',
  'tonight', 'tomorrow', 'seconds', 'back',
]);

/**
 * Words in ENGLISH_WORDS that also appear frequently in other Latin-script
 * languages, so they must not independently anchor an input as English.
 */
const CROSS_LINGUAL_ENGLISH_WORDS = new Set([
  'a', 'an', 'i', 'no', 'so', 'ok', 'okay', 'stop', 'on', 'to', 'is', 'of',
  'for', 'do', 'her', 'still', 'will', 'has', 'come', 'want', 'time', 'bed',
  'school', 'room', 'just',
]);

/**
 * Normalize curly quotes/apostrophes to straight ASCII apostrophes
 * while preserving exact string length.
 * @param {string} text
 * @returns {string}
 */
export function normalizeQuotesKeepLength(text) {
  return text.replace(/[\u2018\u2019\u02BC`]/g, "'");
}

function analyzeTextLanguage(text) {
  const empty = {
    trimmed: '',
    isNonEnglish: false,
    tokenCount: 0,
    englishHits: 0,
    strongEnglishHits: 0,
    nonEnglishHits: 0,
    strongDiacriticTokens: 0,
    generalDiacriticTokens: 0,
  };

  if (typeof text !== 'string') return empty;
  const trimmed = text.trim();
  if (!trimmed) return empty;

  if (NON_LATIN_REGEX.test(trimmed)) {
    return { ...empty, trimmed, isNonEnglish: true };
  }

  const normalized = normalizeQuotesKeepLength(trimmed);

  if (INVERTED_SPANISH_PUNCTUATION_REGEX.test(normalized)) {
    return { ...empty, trimmed, isNonEnglish: true };
  }

  if (UNAMBIGUOUS_NON_ENGLISH_PHRASES_REGEX.test(normalized)) {
    return { ...empty, trimmed, isNonEnglish: true };
  }

  const tokens = normalized
    .toLowerCase()
    .match(/[\p{L}]+(?:['-][\p{L}]+)*/gu);

  if (!tokens || tokens.length === 0) {
    return { ...empty, trimmed };
  }

  let nonEnglishHits = 0;
  let englishHits = 0;
  let strongEnglishHits = 0;
  let strongDiacriticTokens = 0;
  let generalDiacriticTokens = 0;

  for (const token of tokens) {
    if (NON_ENGLISH_WORDS.has(token)) {
      nonEnglishHits += 1;
    } else if (ENGLISH_WORDS.has(token)) {
      englishHits += 1;
      if (!CROSS_LINGUAL_ENGLISH_WORDS.has(token)) {
        strongEnglishHits += 1;
      }
    }

    if (STRONG_DIACRITIC_REGEX.test(token)) {
      strongDiacriticTokens += 1;
    } else if (GENERAL_DIACRITIC_REGEX.test(token)) {
      generalDiacriticTokens += 1;
    }
  }

  const tokenCount = tokens.length;
  let isNonEnglish;

  // Conservative on 1-2 word phrases so short English commands/names do not false-positive
  if (tokenCount <= 2) {
    if (englishHits > 0 && nonEnglishHits === 0) {
      isNonEnglish = false;
    } else if (nonEnglishHits >= 2) {
      isNonEnglish = true;
    } else if (
      nonEnglishHits >= 1 &&
      (strongDiacriticTokens >= 1 || generalDiacriticTokens >= 1) &&
      englishHits === 0
    ) {
      isNonEnglish = true;
    } else {
      isNonEnglish = false;
    }
  } else if (englishHits >= 2 && nonEnglishHits < 2) {
    isNonEnglish = false;
  } else {
    const nonEnglishScore =
      nonEnglishHits + strongDiacriticTokens * 1.5 + generalDiacriticTokens * 0.75;
    isNonEnglish = nonEnglishScore >= 2 && nonEnglishScore > englishHits;
  }

  return {
    trimmed,
    isNonEnglish,
    tokenCount,
    englishHits,
    strongEnglishHits,
    nonEnglishHits,
    strongDiacriticTokens,
    generalDiacriticTokens,
  };
}

/**
 * Returns true if the input text appears to be non-English (either non-Latin
 * script or Latin-script non-English such as Dutch, German, French, Spanish,
 * or Danish). Conservative on very short 1-2 word ambiguous English phrases.
 * @param {string} text
 * @returns {boolean}
 */
export function isNonEnglishText(text) {
  return analyzeTextLanguage(text).isNonEnglish;
}

/**
 * Classifies input text as 'english', 'non_english', or 'unknown'.
 * Conservative so unlisted Latin-script languages and ambiguous single cognates
 * return 'unknown' rather than being forced to English.
 * @param {string} text
 * @returns {'english' | 'non_english' | 'unknown'}
 */
export function detectInputLanguage(text) {
  const analysis = analyzeTextLanguage(text);
  if (!analysis.trimmed) return 'unknown';
  if (analysis.isNonEnglish) return 'non_english';
  if (analysis.tokenCount === 0) return 'unknown';
  if (analysis.strongEnglishHits >= 2 && analysis.strongEnglishHits > analysis.nonEnglishHits) {
    return 'english';
  }
  if (
    analysis.tokenCount <= 3 &&
    analysis.strongEnglishHits >= 1 &&
    analysis.nonEnglishHits === 0 &&
    analysis.strongDiacriticTokens === 0 &&
    analysis.generalDiacriticTokens === 0
  ) {
    return 'english';
  }
  if (
    analysis.tokenCount >= 1 &&
    analysis.tokenCount <= 2 &&
    analysis.nonEnglishHits === 0 &&
    analysis.strongDiacriticTokens === 0 &&
    analysis.generalDiacriticTokens === 0
  ) {
    return 'english';
  }
  return 'unknown';
}
