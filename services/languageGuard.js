/**
 * Shared zero-dependency ESM language guard for client and server.
 * Detects non-Latin scripts and common Latin-script non-English caregiver inputs
 * (Dutch, German, French, Spanish, Danish, Portuguese, Italian) while remaining
 * conservative on short 1-2 word English phrases and English sentences containing
 * proper nouns or loanwords. Also verifies generated outputs against expected language.
 */

export const NON_LATIN_REGEX =
  /[\u0370-\u03FF\u0400-\u04FF\u0590-\u05FF\u0600-\u06FF\u0900-\u097F\u0E00-\u0E7F\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/;

const NON_LATIN_SCRIPT_PATTERNS = [
  /[\u0370-\u03FF]/, // Greek
  /[\u0400-\u04FF]/, // Cyrillic
  /[\u0590-\u05FF]/, // Hebrew
  /[\u0600-\u06FF]/, // Arabic
  /[\u0900-\u097F]/, // Devanagari
  /[\u0E00-\u0E7F]/, // Thai
  /[\u3040-\u30FF\u4E00-\u9FFF]/, // Japanese / CJK
  /[\uAC00-\uD7AF]/, // Korean Hangul
];

const INVERTED_SPANISH_PUNCTUATION_REGEX = /[¿¡]/;
const STRONG_DIACRITIC_REGEX = /[ßøæåäöüñç]/i;
const GENERAL_DIACRITIC_REGEX = /[\u00C0-\u024F]/;

/**
 * Unambiguous multi-word phrases and single-word politeness/greeting markers
 * that never appear as standard English caregiver statements.
 */
const UNAMBIGUOUS_NON_ENGLISH_PHRASES_REGEX =
  /\b(?:por favor|per favore|s'il vous pla[iî]t|s'il te pla[iî]t|buenos d[ií]as|buenas tardes|buenas noches|buongiorno|buonasera|bom dia|boa noite|alsjeblieft|alstublieft|dank je|dank u|goedemorgen|guten morgen|guten tag|viel spaß|auf wiedersehen|bitte|bonjour|hola|danke|merci|stop met|stop med|het is tijd|il est temps|es hora de|det er tid|det er sengetid|ryd op|g[aå] i seng|naar bed|naar beneden|ins bett|zum essen|deja de|ne cours pas|no (?:corras|grites|toques|pegues|saltes|llores|hagas|puedes|quieras)|n[aã]o (?:corra|grite))\b/i;

/**
 * Unambiguous non-English function words, pronouns, imperatives, and common
 * caregiver nouns across Dutch, German, French, Spanish, Danish, Portuguese, and Italian.
 * Words that are also valid English words (e.g. "in", "is", "no", "stop", "for",
 * "her", "was", "die", "den", "man", "met", "van", "come", "son", "mad", "dine",
 * "sin", "per", "com", "piano", "camera", "solo", "plan", "al", "ya", "lo")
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
  'el', 'los', 'las', 'un', 'una', 'unos', 'unas', 'del', 'por', 'para', 'con',
  'como', 'que', 'sobre', 'entre', 'hacia', 'hasta', 'antes', 'después',
  'despues', 'luego', 'pero', 'porque', 'cuando', 'cuándo', 'donde', 'dónde',
  'cómo', 'qué', 'quién', 'ahora', 'siempre', 'nunca', 'muy', 'más', 'también',
  'aquí', 'aqui', 'allí', 'allá', 'alla', 'todo', 'toda', 'todos', 'todas',
  'otro', 'otra', 'otros', 'otras', 'gracias', 'tienes', 'debes', 'puedes',
  'quieres', 'puede', 'pueden', 'podemos', 'podría', 'podria', 'quiere',
  'quieren', 'queremos', 'parece', 'pregunto', 'preguntaba', 'espera',
  'esperan', 'esperando', 'listo', 'lista', 'listos', 'listas', 'vamos', 'ven',
  'pon', 'ponte', 'ponerse', 'recoge', 'limpia', 'deja', 'apaga', 'enciende',
  'lávate', 'lavate', 'lavar', 'lavarse', 'cepilla', 'cepíllate', 'cepillate',
  'cepillar', 'comer', 'cena', 'cenar', 'comida', 'desayuno', 'almuerzo',
  'duerme', 'corras', 'correr', 'corriendo', 'caminar', 'caminando', 'gritar',
  'grites', 'silencio', 'zapatos', 'juguetes', 'cuarto', 'habitación',
  'habitacion', 'escuela', 'mochila', 'puerta', 'mesa', 'baño', 'bano', 'agua',
  'casa', 'manos', 'dientes', 'cama', 'ropa', 'hora', 'tiempo', 'hoy',
  'mañana', 'manana', 'noche', 'tarea', 'deberes', 'adentro', 'afuera',
  'dentro', 'fuera', 'arriba', 'abajo', 'salir', 'juntos', 'juntas', 'camino',
  'pasos', 'tus', 'mis', 'sus', 'nuestro', 'nuestra', 'nuestros', 'nuestras',
  'estos', 'estas', 'eso', 'esto', 'ese', 'esa', 'es', 'está', 'están', 'estan',
  'estamos', 'estoy', 'tengo', 'tiene', 'tienen', 'tenemos', 'necesita',
  'necesitan', 'necesitamos', 'hay', 'hacer', 'llevar', 'guardar', 'ordenar',
  'quedar', 'vete', 'baja', 'sube', 'siéntate', 'sientate', 'escucha',
  'rápido', 'rapido', 'despacio', 'despacito', 'tranquilo', 'tranquila',
  'cuidado', 'primero', 'primera', 'siguiente', 'ayuda', 'ayudar', 'mejor',
  'cerca', 'lado', 'ellos', 'ellas', 'nosotros', 'ustedes', 'poco',

  // Portuguese
  'não', 'nao', 'você', 'voce', 'vocês', 'voces', 'pelo', 'pela', 'pelos',
  'pelas', 'uma', 'umas', 'seu', 'sua', 'seus', 'suas', 'nosso', 'nossa',
  'estão', 'estao', 'também', 'tambem', 'agora', 'muito', 'depois', 'jantar',
  'sapatos', 'escola', 'brinquedos', 'quarto', 'mãos', 'maos', 'dentes',
  'banho', 'dormir', 'obrigado', 'obrigada', 'precisa', 'precisam',
  'precisamos', 'pronto', 'pronta', 'prontos', 'prontas', 'devagar', 'calma',
  'pode', 'podem',

  // Italian
  'che', 'gli', 'delle', 'degli', 'della', 'dello', 'nella', 'nello', 'nelle',
  'negli', 'sono', 'siamo', 'siete', 'puoi', 'può', 'possiamo', 'dobbiamo',
  'devi', 'vuoi', 'adesso', 'subito', 'prima', 'dopo', 'insieme', 'scarpe',
  'zaino', 'scuola', 'giocattoli', 'stanza', 'mani', 'denti', 'letto',
  'pranzo', 'bagno', 'aspettano', 'aspettando', 'camminare', 'correre',
  'urlare', 'grazie', 'ciao', 'basta', 'questo', 'questa', 'questi', 'queste',
  'quello', 'quella', 'smetti', 'vieni', 'andiamo', 'metti', 'mettiti',
  'lavati', 'pulisci', 'raccogli', 'pronti', 'pronte',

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
 * Cross-language cognates (e.g. "in", "was", "at", "me", "or", "as", "by",
 * "water", "door", "warm", "over", "under", "fast", "last", "help", "kind",
 * "bin", "hat", "all", "plan", "route", "start", "table", "hand", "bring",
 * "check", "best", "later", "been", "had") are excluded.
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
  'backpack', 'waiting', 'steps', 'next', 'first', 'then', 'sink', 'coat',
  'jacket', 'socks', 'pajamas', 'bath', 'shower', 'book', 'books', 'food',
  'breakfast', 'snack', 'yard', 'outside', 'inside', 'upstairs', 'downstairs',
  'hallway', 'kitchen', 'bathroom', 'bedroom', 'shelf', 'basket', 'floor',
  'house', 'home', 'walk', 'walking', 'running', 'slow', 'careful', 'safer',
  'space', 'spot', 'path', 'way', 'heading', 'grab', 'make', 'feel', 'feels',
  'might', 'maybe', 'wonder', 'looks', 'seems', 'together', 'whenever',
  'while', 'until', 'less', 'more', 'both', 'some', 'other', 'each', 'few',
  'good', 'better', 'easy', 'easier', 'gentle', 'big', 'little', 'small',
  'quick', 'short', 'today', 'tonight', 'morning', 'evening', 'night', 'soon',
  'back', 'around', 'near', 'nearby', 'were', 'did', 'who', 'where', 'which',
  'these', 'those', 'its', "that's", "there's", "what's", "here's", "doesn't",
  "isn't", "aren't", "wasn't", "weren't", "haven't", "hasn't", "hadn't",
  "couldn't", "wouldn't", "shouldn't", "we'll", "you'll", "i'll", "we've",
  "you've", "they're", "they've", "he's", "she's",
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

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function tokenizeLanguageText(normalized) {
  return normalized
    .toLowerCase()
    .match(/[\p{L}]+(?:['-][\p{L}]+)*/gu) || [];
}

function scrubInterestFromText(text, interest) {
  if (typeof interest !== 'string') return text;
  const trimmedInterest = interest.trim();
  if (trimmedInterest.length < 2) return text;
  const escaped = escapeRegExp(trimmedInterest);
  if (NON_LATIN_REGEX.test(trimmedInterest)) {
    return text.replace(new RegExp(escaped, 'gi'), ' ');
  }
  return text.replace(
    new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'giu'),
    ' '
  );
}

function analyzeLanguageSignals(text, { ignoreNonEnglishTokens = null } = {}) {
  const normalized = normalizeQuotesKeepLength(text.trim());
  const tokens = tokenizeLanguageText(normalized);

  let nonEnglishHits = 0;
  let englishHits = 0;
  let strongDiacriticTokens = 0;
  let generalDiacriticTokens = 0;

  for (const token of tokens) {
    const ignoreAsInputToken = ignoreNonEnglishTokens?.has(token) ?? false;

    if (!ignoreAsInputToken && NON_ENGLISH_WORDS.has(token)) {
      nonEnglishHits += 1;
    } else if (ENGLISH_WORDS.has(token)) {
      englishHits += 1;
    }

    if (!ignoreAsInputToken) {
      if (STRONG_DIACRITIC_REGEX.test(token)) {
        strongDiacriticTokens += 1;
      } else if (GENERAL_DIACRITIC_REGEX.test(token)) {
        generalDiacriticTokens += 1;
      }
    }
  }

  const nonEnglishScore =
    nonEnglishHits + strongDiacriticTokens * 1.5 + generalDiacriticTokens * 0.75;

  return {
    normalized,
    tokenCount: tokens.length,
    nonEnglishHits,
    englishHits,
    strongDiacriticTokens,
    generalDiacriticTokens,
    nonEnglishScore,
  };
}

/**
 * Returns true if the input text appears to be non-English (either non-Latin
 * script or Latin-script non-English such as Dutch, German, French, Spanish,
 * Danish, Portuguese, or Italian). Conservative on very short 1-2 word
 * ambiguous English phrases.
 * @param {string} text
 * @returns {boolean}
 */
export function isNonEnglishText(text) {
  if (typeof text !== 'string') return false;
  const trimmed = text.trim();
  if (!trimmed) return false;

  if (NON_LATIN_REGEX.test(trimmed)) {
    return true;
  }

  const normalized = normalizeQuotesKeepLength(trimmed);

  if (INVERTED_SPANISH_PUNCTUATION_REGEX.test(normalized)) {
    return true;
  }

  if (UNAMBIGUOUS_NON_ENGLISH_PHRASES_REGEX.test(normalized)) {
    return true;
  }

  const {
    tokenCount,
    nonEnglishHits,
    englishHits,
    strongDiacriticTokens,
    generalDiacriticTokens,
    nonEnglishScore,
  } = analyzeLanguageSignals(normalized);

  if (tokenCount === 0) {
    return false;
  }

  // Conservative on 1-2 word phrases so short English commands/names do not false-positive
  if (tokenCount <= 2) {
    if (englishHits > 0 && nonEnglishHits === 0) {
      return false;
    }
    if (nonEnglishHits >= 2) {
      return true;
    }
    if (nonEnglishHits >= 1 && (strongDiacriticTokens >= 1 || generalDiacriticTokens >= 1) && englishHits === 0) {
      return true;
    }
    return false;
  }

  if (englishHits >= 2 && nonEnglishHits < 2) {
    return false;
  }

  return nonEnglishScore >= 2 && nonEnglishScore > englishHits;
}

/**
 * Classifies input text as 'non-english', 'english', or 'ambiguous'.
 * @param {string} text
 * @returns {'english' | 'non-english' | 'ambiguous'}
 */
export function classifyInputLanguage(text) {
  if (typeof text !== 'string') return 'ambiguous';
  const trimmed = text.trim();
  if (!trimmed) return 'ambiguous';

  if (isNonEnglishText(trimmed)) {
    return 'non-english';
  }

  const { englishHits } = analyzeLanguageSignals(trimmed);
  return englishHits >= 1 ? 'english' : 'ambiguous';
}

/**
 * Determines the expected output language for a translation or variation request.
 * In variation mode, an unambiguous input `text` always wins over a potentially
 * drifted `sourceTranslation`.
 * @param {{ mode?: string, text?: string, sourceTranslation?: string }} options
 * @returns {'english' | 'non-english' | 'ambiguous'}
 */
export function resolveExpectedOutputLanguage({ mode, text, sourceTranslation } = {}) {
  const textLanguage = classifyInputLanguage(text);
  if (textLanguage !== 'ambiguous') {
    return textLanguage;
  }

  if (mode === 'variation' && typeof sourceTranslation === 'string' && sourceTranslation.trim()) {
    return classifyInputLanguage(sourceTranslation);
  }

  return 'ambiguous';
}

/**
 * Returns true if a generated output suggestion violates the expected language.
 * Scrubs any entered interest phrase and ignores non-English/diacritic tokens
 * that originated in the caregiver's input text to avoid false positives on
 * proper nouns and loanwords.
 * @param {string} outputText
 * @param {{ expectedLanguage?: 'english' | 'non-english' | 'ambiguous' | null, inputText?: string, interest?: string }} options
 * @returns {boolean}
 */
export function isOutputLanguageMismatch(
  outputText,
  { expectedLanguage, inputText = '', interest = '' } = {}
) {
  if (typeof outputText !== 'string' || !outputText.trim() || !expectedLanguage) {
    return false;
  }

  const safeInputText = typeof inputText === 'string' ? inputText : '';
  const scrubbed = normalizeQuotesKeepLength(scrubInterestFromText(outputText.trim(), interest));
  const inputHasNonLatin = NON_LATIN_REGEX.test(safeInputText);

  if (expectedLanguage === 'english') {
    if (!inputHasNonLatin && NON_LATIN_REGEX.test(scrubbed)) {
      return true;
    }

    if (
      !INVERTED_SPANISH_PUNCTUATION_REGEX.test(safeInputText) &&
      INVERTED_SPANISH_PUNCTUATION_REGEX.test(scrubbed)
    ) {
      return true;
    }

    const normalizedInput = normalizeQuotesKeepLength(safeInputText);
    if (
      UNAMBIGUOUS_NON_ENGLISH_PHRASES_REGEX.test(scrubbed) &&
      !UNAMBIGUOUS_NON_ENGLISH_PHRASES_REGEX.test(normalizedInput)
    ) {
      return true;
    }

    const inputTokens = new Set(tokenizeLanguageText(normalizedInput));
    const {
      tokenCount,
      nonEnglishHits,
      englishHits,
      strongDiacriticTokens,
      generalDiacriticTokens,
      nonEnglishScore,
    } = analyzeLanguageSignals(scrubbed, { ignoreNonEnglishTokens: inputTokens });

    if (tokenCount === 0) {
      return false;
    }

    if (tokenCount <= 2) {
      if (nonEnglishHits >= 2) {
        return true;
      }
      if (nonEnglishHits >= 1 && (strongDiacriticTokens >= 1 || generalDiacriticTokens >= 1) && englishHits === 0) {
        return true;
      }
      return false;
    }

    if (englishHits >= 2 && nonEnglishHits < 2 && strongDiacriticTokens === 0) {
      return false;
    }

    return (
      (nonEnglishScore >= 2 && nonEnglishScore > englishHits) ||
      (nonEnglishHits >= 3 && nonEnglishHits >= englishHits)
    );
  }

  if (expectedLanguage === 'ambiguous') {
    return !inputHasNonLatin && NON_LATIN_REGEX.test(scrubbed);
  }

  if (expectedLanguage === 'non-english') {
    if (inputHasNonLatin) {
      const inputScripts = NON_LATIN_SCRIPT_PATTERNS.filter((pattern) => pattern.test(safeInputText));
      return !inputScripts.some((pattern) => pattern.test(outputText));
    }

    if (NON_LATIN_REGEX.test(scrubbed)) {
      return true;
    }

    const {
      englishHits,
      nonEnglishHits,
      strongDiacriticTokens,
      generalDiacriticTokens,
    } = analyzeLanguageSignals(scrubbed);

    return (
      englishHits >= 3 &&
      nonEnglishHits === 0 &&
      strongDiacriticTokens === 0 &&
      generalDiacriticTokens === 0 &&
      !INVERTED_SPANISH_PUNCTUATION_REGEX.test(scrubbed)
    );
  }

  return false;
}
