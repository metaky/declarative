import assert from 'node:assert/strict';
import test from 'node:test';
import { detectInputLanguage, isNonEnglishText } from '../services/languageGuard.js';

test('isNonEnglishText detects Dutch, German, French, Spanish, Danish, Hebrew, and Chinese demands', () => {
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

test('detectInputLanguage classifies English, non-English, and unknown inputs with short-ASCII English fallback', () => {
  const englishCases = [
    'No dessert until you eat',
    'Turn off the iPad right now',
    'Put on your coat',
    'Put on your kindergarten backpack',
    'Shoes on',
    'Brush teeth',
    'Bedtime',
    'Put away your Pokémon cards',
    'Zoë, put your shoes on',
    'Søren, brush your teeth before bed',
    // Telegraphic English caregiver phrases
    'No hitting',
    'No biting',
    'No screens',
    'Bath time',
    'Coat on',
    'Seatbelt on',
    'Pajamas on',
    'Be gentle',
    'Inside voice',
    'Car seat',
    // Ambiguous 1-2 word plain-ASCII inputs default to English
    'Stop',
    'Pause',
    'Attention',
    'Snack',
    'Max, stop',
  ];
  for (const input of englishCases) {
    assert.equal(detectInputLanguage(input), 'english', `Expected 'english' for: "${input}"`);
  }

  const nonEnglishCases = [
    'Doe je schoenen aan',
    'Niet doen',
    'Zieh deine Schuhe an',
    'Nicht rennen',
    'Mets tes chaussures',
    'Viens manger',
    'Por favor pon tus zapatos ahora',
    'Tag dine sko på',
    'Ryd op',
    'תנעל את הנעליים עכשיו',
    '快去刷牙睡觉',
  ];
  for (const input of nonEnglishCases) {
    assert.equal(detectInputLanguage(input), 'non_english', `Expected 'non_english' for: "${input}"`);
  }

  const unknownCases = [
    '',
    '   ',
    '???',
    'Lavati i denti',
    'Come sei bravo',
    'Smetti di correre',
    'Sluta springa inne',
  ];
  for (const input of unknownCases) {
    assert.equal(detectInputLanguage(input), 'unknown', `Expected 'unknown' for: "${input}"`);
  }
});

test('isNonEnglishText flags reproduced German/French outputs and allows English loanwords/diacritics', () => {
  const driftedOutputs = [
    'Das Essen steht auf dem Tisch, und der Nachtisch wartet danach im Kühlschrank.',
    'Wir können überlegen, wie viel von dem Essen für dich heute passt, und der Nachtisch ist auch schon da.',
    'Das iPad hat heute wirklich eine Menge geleistet, der Akku fängt auch schon an zu schwächeln.',
    "Le sac à dos de la maternelle est posé là, un peu comme la boîte de briques qui attend d'être emboîtée pour le départ.",
    "Le manteau va sur le corps un peu comme les grosses briques qui s'emboîtent pour tenir chaud.",
    'On peut empiler les couches comme des briques Lego pour la sortie.',
  ];
  for (const output of driftedOutputs) {
    assert.equal(isNonEnglishText(output), true, `Expected drifted output to be flagged: "${output}"`);
  }

  const englishOutputsWithLoanwords = [
    'Your Pokémon cards have a spot waiting on the shelf.',
    'Søren, toothbrushes are waiting on the sink.',
    "Zoë's coat is right by the door.",
    'We can stop by the café after school.',
    'The kindergarten backpack is ready by the door.',
    'Lego bricks wait while the coat goes on.',
  ];
  for (const output of englishOutputsWithLoanwords) {
    assert.equal(isNonEnglishText(output), false, `Expected English output not to be flagged: "${output}"`);
  }
});

