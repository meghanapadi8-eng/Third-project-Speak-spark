(() => {
  'use strict';
  const levels = ['Basic', 'Intermediate', 'Advanced'];
  const topics = [
    [
      ['be-verbs', 'Be verbs'],
      ['plurals', 'Plurals'],
      ['articles', 'A, an, the'],
      ['simple-present', 'Simple present'],
      ['simple-past', 'Simple past'],
      ['prepositions', 'Prepositions']
    ],
    [
      ['present-continuous', 'Present continuous'],
      ['present-perfect', 'Present perfect vs simple past'],
      ['future-forms', 'Future forms'],
      ['modals', 'Modals'],
      ['comparatives', 'Comparatives'],
      ['countable-nouns', 'Countable and uncountable nouns']
    ],
    [
      ['conditionals', 'Conditionals'],
      ['passive-voice', 'Passive voice'],
      ['relative-clauses', 'Relative clauses'],
      ['reported-speech', 'Reported speech']
    ]
  ].flatMap((group, i) => group.map(([slug, title], j) => ({
    id: 'g-' + slug, level: levels[i], order: j + 1, title
  })));
  // Each line supplies the sentence, the missing word and a plausible error.
  function lesson(index, content, lines, explain) {
    const topic = topics[index];
    const questions = lines.trim().split('\n').map((line, i) => {
      const [q, answer, wrong] = line.trim().split('|');
      return {id: topic.id + '-' + i, q, answer, options: [answer, wrong],
        why: explain(answer, wrong, q)};
    });
    Object.assign(topic, content, {questions});
  }

  lesson(0, {
    scene: '🎙️', titleLine: 'You’re live on the radio',
    mission: 'Introduce yourself and your guests before the music starts.',
    rule: 'Match the verb to the person speaking or being described. Use am with I, is with he, she, it or one name, and are with you, we, they or several names.',
    demos: [['I', 'am', 'your host'], ['Mira', 'is', 'our singer'], ['Mira and Ravi', 'are', 'our guests']],
    examples: ['I am ready.', 'They are here.'],
    mistake: {wrong: 'You is on air.', right: 'You are on air.'}
  }, `
    I ___ excited.|am|is
    The microphone ___ ready.|is|are
    We ___ live.|are|is
    Mira ___ nervous.|is|am
    You ___ early.|are|is
    The lights ___ bright.|are|is
    I ___ the presenter.|am|are
    It ___ midnight.|is|are
    Ravi and I ___ friends.|are|am
    She ___ our producer.|is|are
    They ___ backstage.|are|is
    I ___ on air.|am|are
    The studio ___ quiet.|is|are
    Our guests ___ musicians.|are|is
    He ___ a drummer.|is|am
    We ___ ready.|are|am
    The song ___ short.|is|are
    You ___ our winner.|are|am
    I ___ proud.|am|is
    Both singers ___ here.|are|is
  `, (a, w, q) => '“' + q.split(' ___')[0] + '” takes “' + a + '” in the present tense.');

  lesson(1, {
    scene: '🧺', titleLine: 'Pack a picnic',
    mission: 'Check the shopping list before your friends arrive.',
    rule: 'For more than one, usually add s. Add es after s, sh, ch or x. After a consonant, change a final y to ies. Some words change completely, like child → children.',
    demos: [['One', 'box', 'of fruit'], ['Two', 'boxes', 'of fruit'], ['Six', 'berries', 'for dessert']],
    examples: ['We need three cups.', 'I packed two sandwiches.'],
    mistake: {wrong: 'We have two boxs.', right: 'We have two boxes.'}
  }, `
    Bring three ___.|apples|apple
    Pack two ___ today.|sandwiches|sandwich
    We need four ___.|plates|plate
    Wash six ___.|peaches|peach
    I bought five ___.|cherries|cherry
    Two ___ arrived.|children|child
    Fill three ___.|glasses|glass
    Take two ___.|blankets|blanket
    Four ___ came.|families|family
    Open both ___.|boxes|box
    Pack five ___.|spoons|spoon
    Three ___ are hungry.|children|child
    We brought two ___.|baskets|basket
    Slice four ___.|radishes|radish
    I see three ___.|butterflies|butterfly
    Bring six ___.|napkins|napkin
    Wash both ___.|dishes|dish
    Two ___ are empty.|bottles|bottle
    Pick ten ___.|berries|berry
    We shared two ___.|cakes|cake
  `, (a, w) => a === 'children' ? 'Children is the irregular plural of child.'
    : a.endsWith('ies') ? 'Change the final y in ' + w + ' to ies after a consonant.'
    : 'Add “' + a.slice(w.length) + '” to “' + w + '” for more than one.');

  lesson(2, {
    scene: '🔎', titleLine: 'Solve the museum mystery',
    mission: 'Describe each clue so your partner knows which object you mean.',
    rule: 'Use a before a consonant sound and an before a vowel sound when introducing one thing. Use the when your listener knows which thing you mean. Listen to the first sound, even when the spelling surprises you.',
    demos: [['I found', 'a', 'key'], ['I found', 'an', 'envelope'], ['I kept', 'the', 'key I found']],
    examples: ['I saw an owl.', 'The owl flew away.'],
    mistake: {wrong: 'We waited a hour.', right: 'We waited an hour.'}
  }, `
    I found ___ umbrella.|an|a
    She spotted ___ coin.|a|an
    We opened ___ envelope.|an|a
    He wore ___ uniform.|a|an
    We saw a map. ___ map was torn.|The|A
    It took ___ hour.|an|a
    I heard ___ noise.|a|an
    She carried ___ orange bag.|an|a
    We visited ___ museum.|a|an
    I saw a clock. ___ same clock rang twice.|The|A
    I heard ___ echo.|an|a
    We need ___ torch.|a|an
    He drew ___ arrow.|an|a
    I met ___ honest guard.|an|a
    We followed ___ guide.|a|an
    I saw a vase. ___ same vase is missing.|The|A
    They found ___ old diary.|an|a
    It was ___ useful clue.|a|an
    She saw ___ statue.|a|an
    He hid ___ emerald.|an|a
  `, (a, w, q) => a === 'The' ? 'Use the to refer back to the object already mentioned.'
    : '“' + q.split('___ ')[1].split(/[ .]/)[0] + '” begins with a ' +
      (a === 'an' ? 'vowel' : 'consonant') + ' sound, so use “' + a + '”.');

  window.SpeakSparkGrammarData = {levels, topics};
})();
