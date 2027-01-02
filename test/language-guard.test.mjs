import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyInputLanguage,
  isNonEnglishText,
  isOutputLanguageMismatch,
  resolveExpectedOutputLanguage,
} from '../services/languageGuard.js';

test('isNonEnglishText detects Dutch, German, French, Spanish, Portuguese, Italian, Danish, Hebrew, and Chinese demands and declarative outputs', () => {
  const nonEnglishInputs = [
    // Dutch
    'Doe je schoenen aan',
    'Ruim je speelgoed op in je kamer',
    'Kom naar beneden en was je handen',
    'Stop met rennen in huis',
    'Stop met schreeuwen',
    'Je moet nu je tanden poetsen',
    'Ga naar bed',
    'Zet de tv uit',
    'Het is tijd om te eten',
    'Niet doen',

    // German
    'Zieh deine Schuhe an',
    'Räum dein Zimmer auf',
    'Hör auf zu schreien',
    'Es ist Zeit ins Bett zu gehen',
    'Mach den Fernseher aus',
    'Putz dir die Zähne',
    'Du musst jetzt deine Hausaufgaben machen',
    'Nicht rennen',

    // French
    'Mets tes chaussures',
    'Range ta chambre',
    'Arrête de crier',
    'Va te brosser les dents',
    "Il est temps d'aller au lit",
    'Éteins la télé',
    'Viens manger',
    'Ne cours pas dans la maison',
    "S'il te plaît range tes jouets",

    // Spanish
    'Por favor pon tus zapatos ahora',
    'Ponte los zapatos',
    'Recoge tus juguetes',
    'Deja de gritar',
    'Es hora de dormir',
    'Apaga la tele',
    'No corras en la casa',
    'Cepíllate los dientes',
    '¿Puedes bajar a cenar?',
    'Mochila y zapatos listos como dinosaurios.',
    'La mochila y los zapatos están listos para la escuela.',
    'Pasos de dinosaurio adentro.',

    // Portuguese
    'Coloque seus sapatos agora',
    'Por favor, lave as mãos antes de jantar',
    'Não corra dentro de casa',
    'A mochila e os sapatos estão prontos para a escola',

    // Italian
    'Metti le scarpe e prendi lo zaino',
    'Per favore, lavati le mani prima di cena',
    'Smetti di correre in casa',
    'Le scarpe e lo zaino sono pronti per la scuola',

    // Danish
    'Tag dine sko på',
    'Ryd op på dit værelse',
    'Stop med at råbe',
    'Gå ud og børst tænder',
    'Det er sengetid',
    'Sluk for fjernsynet',
    'Vask dine hænder',
    'Du skal lave dine lektier nu',
    'Ikke løbe indenfor',

    // Hebrew
    'תנעל את הנעליים עכשיו',
    'בוא לאכול ארוחת ערב',

    // Chinese
    '快去刷牙睡觉',
    '把玩具收起来',
  ];

  for (const input of nonEnglishInputs) {
    assert.equal(
      isNonEnglishText(input),
      true,
      `Expected non-English input to be detected: "${input}"`
    );
  }
});

test('isNonEnglishText returns false for English demands, declarative statements, short phrases, and proper nouns/loanwords', () => {
  const englishInputs = [
    '',
    '   ',
    '???',
    'constructor',
    'Stop',
    'Bedtime',
    'Shoes on',
    'Brush teeth',
    'In the car',
    'Clean up',
    'No hitting',
    'No running',
    'Eat dinner',
    'Stop yelling',
    'Max, stop',
    'Emma, shoes on',
    'Put your shoes on now',
    'Please come down and wash your hands. It is dinner time.',
    'Go upstairs, brush your teeth, and put your pajamas on',
    'Toothbrushes are waiting on the sink.',
    "Could you please put your shoes on when you're ready?",
    'I wonder if the blue shoes or the red shoes feel better today.',
    'It would be nice if the dishes were done before dinner',
    'The hallway feels pretty quiet this evening',
    'Socks by the front door before school',
    'Backpacks belong near the hallway bench',
    // Proper nouns and loanwords with diacritics inside English sentences
    'Put away your Pokémon cards',
    'Zoë, put your shoes on',
    'Søren, brush your teeth before bed',
    'We can stop by the café after school',
  ];

  for (const input of englishInputs) {
    assert.equal(
      isNonEnglishText(input),
      false,
      `Expected English input not to be flagged as non-English: "${input}"`
    );
  }
});

test('classifyInputLanguage and resolveExpectedOutputLanguage classify accurately and prefer unambiguous input text', () => {
  assert.equal(
    classifyInputLanguage('Get your backpack and get your shoes on so we can get ready for school'),
    'english'
  );
  assert.equal(classifyInputLanguage('Shoes on'), 'english');
  assert.equal(classifyInputLanguage('Doe je schoenen aan'), 'non-english');
  assert.equal(classifyInputLanguage('快去刷牙睡觉'), 'non-english');
  assert.equal(classifyInputLanguage(''), 'ambiguous');
  assert.equal(classifyInputLanguage('???'), 'ambiguous');
  assert.equal(classifyInputLanguage('Blorg'), 'ambiguous');

  // Variation mode: unambiguous English text overrides drifted Spanish sourceTranslation
  assert.equal(
    resolveExpectedOutputLanguage({
      mode: 'variation',
      text: 'Get your backpack and get your shoes on so we can get ready for school',
      sourceTranslation: 'La mochila y los zapatos están listos para la escuela.',
    }),
    'english'
  );

  // Variation mode: ambiguous text falls back to sourceTranslation classification
  assert.equal(
    resolveExpectedOutputLanguage({
      mode: 'variation',
      text: 'Blorg!',
      sourceTranslation: 'Je schoenen staan al klaar bij de deur.',
    }),
    'non-english'
  );
  assert.equal(
    resolveExpectedOutputLanguage({
      mode: 'variation',
      text: 'Blorg!',
      sourceTranslation: 'Shoes are waiting near the door.',
    }),
    'english'
  );
  assert.equal(
    resolveExpectedOutputLanguage({
      mode: 'translate',
      text: 'Blorg',
    }),
    'ambiguous'
  );
});

test('isOutputLanguageMismatch catches wrong-language outputs for English screenshot case while allowing foreign interests and loanwords', () => {
  const inputText = 'Get your backpack and get your shoes on so we can get ready for school';
  const mismatchedOutputs = [
    'La mochila y los zapatos están listos para la aventura de dinosaurios hacia la escuela.',
    'Mochila y zapatos listos como dinosaurios.',
    'Pasos de dinosaurio adentro.',
    '¿Qué dinosaurio va a llevar la mochila hoy?',
    'Your backpack and your zapatos están listos para la escuela.',
    'Ton sac à dos et tes chaussures sont prêts pour aller à la escuela.',
    'Dein Rucksack und deine Schuhe stehen bereit für die Schule.',
    'Je rugzak en je schoenen staan klaar voor school.',
    'A mochila e os sapatos estão prontos para a escola.',
    'Lo zaino e le scarpe sono pronti per la scuola.',
    '书包和鞋子已经准备好去学校了。',
    'התיק והנעליים מוכנים לבית הספר.',
  ];

  for (const output of mismatchedOutputs) {
    assert.equal(
      isOutputLanguageMismatch(output, {
        expectedLanguage: 'english',
        inputText,
        interest: 'Dinosaurs',
      }),
      true,
      `Expected mismatch for English input on output: "${output}"`
    );
  }

  const validEnglishOutputs = [
    'The backpack and shoes are waiting by the door, ready for a dinosaur-sized school morning.',
    'I wonder which steps come first—backpack or shoes—before heading out like a dinosaur expedition.',
    'Your Pokémon backpack and shoes are waiting near the front door.',
    'Maybe the shoes and backpack line up like a La Liga pregame before school.',
    'We can stop by the café after school once shoes and backpack are ready.',
    'Søren, the backpack and shoes are ready by the door.',
    'Zoë, shoes and backpack are set for school.',
  ];

  for (const output of validEnglishOutputs) {
    assert.equal(
      isOutputLanguageMismatch(output, {
        expectedLanguage: 'english',
        inputText: 'Zoë and Søren, put away your Pokémon cards and grab your backpack and shoes before the café stop.',
        interest: output.includes('La Liga') ? 'La Liga' : 'Dinosaurs',
      }),
      false,
      `Expected valid English output not to be flagged: "${output}"`
    );
  }
});

test('isOutputLanguageMismatch checks non-English same-language/script preservation and ambiguous script jumps', () => {
  // Dutch Latin non-English
  assert.equal(
    isOutputLanguageMismatch('Je schoenen staan al bij de deur klaar.', {
      expectedLanguage: 'non-english',
      inputText: 'Doe je schoenen aan',
    }),
    false
  );
  assert.equal(
    isOutputLanguageMismatch('Your shoes are waiting right by the front door.', {
      expectedLanguage: 'non-english',
      inputText: 'Doe je schoenen aan',
    }),
    true
  );
  assert.equal(
    isOutputLanguageMismatch('你的鞋子已经在门口了。', {
      expectedLanguage: 'non-english',
      inputText: 'Doe je schoenen aan',
    }),
    true
  );

  // Non-Latin scripts: Hebrew and Chinese
  assert.equal(
    isOutputLanguageMismatch('הנעליים מחכות ליד הדלת.', {
      expectedLanguage: 'non-english',
      inputText: 'תנעל את הנעליים עכשיו',
    }),
    false
  );
  assert.equal(
    isOutputLanguageMismatch('The shoes are waiting by the door.', {
      expectedLanguage: 'non-english',
      inputText: 'תנעל את הנעליים עכשיו',
    }),
    true
  );
  assert.equal(
    isOutputLanguageMismatch('鞋子已经在门口等着了。', {
      expectedLanguage: 'non-english',
      inputText: '快去刷牙睡觉',
    }),
    false
  );
  assert.equal(
    isOutputLanguageMismatch('신발이 문 앞에 준비되어 있어요.', {
      expectedLanguage: 'non-english',
      inputText: '快去刷牙睡觉',
    }),
    true
  );

  // Ambiguous inputs allow unsupported Latin languages (e.g. Polish) and catch non-Latin jumps
  assert.equal(
    isOutputLanguageMismatch('Buty czekają przy drzwiach przed szkołą.', {
      expectedLanguage: 'ambiguous',
      inputText: 'Buty!',
    }),
    false
  );
  assert.equal(
    isOutputLanguageMismatch('靴は玄関にあります。', {
      expectedLanguage: 'ambiguous',
      inputText: 'Buty!',
    }),
    true
  );
});
