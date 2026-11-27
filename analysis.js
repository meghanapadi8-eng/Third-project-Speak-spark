/* Shared heuristic scoring engine for browser and Node.js. */
(function (root) {
  'use strict';
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const wordsOf = value => value.toLowerCase().match(/[a-z]+(?:['’][a-z]+)?/g) || [];
  const mean = values => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
  const half = value => Math.round(clamp(value, 0, 9) * 2) / 2;
  const SpeechAnalyzer = {

    async analyzeSpeech(input) {

      const {text, seconds, allowed, confidence, pauses, topic} = input;
      const words = wordsOf(text);
      const fillers = (text.match(/\b(?:um+|uh+|erm|you know|i mean|sort of)\b|\blike\s*,/gi) || []).length;
      const rate = Math.round(words.length * 60 / seconds);
      const diversity = new Set(words).size / words.length;
      const sentences = text.match(/[^.!?\n]+/g)?.map(s => s.trim()).filter(Boolean) || [text];
      const commonErrors = [/\bi is\b/gi, /\b(?:he|she|it) are\b/gi, /\b(?:they|we) is\b/gi, /\b(?:he|she|it) go\b/gi,
        /\b(?:he|she|it) have\b/gi, /\bmore better\b/gi, /\bdiscuss about\b/gi, /\bdidn't went\b/gi];
      const errors = commonErrors.reduce((sum, pattern) => sum + (text.match(pattern) || []).length, 0);
      const linkers = (text.match(/\b(?:because|however|although|therefore|for example|as a result|whereas|while|in addition)\b/gi) || []).length;
      const clean = value => wordsOf(value).join(' ');
      const normalized = ' ' + words.join(' ') + ' ';
      const usedVocabulary = (topic?.vocabulary || []).map(([term]) => term).filter(term => normalized.includes(' ' + clean(term) + ' '));
      const stop = new Set('about how you your are and with that what which when where from who should would this does the for can someone there their'.split(' '));
      const relevant = [...new Set(wordsOf([topic?.title, topic?.focus].join(' ')))].filter(word => word.length > 2 && !stop.has(word));
      const matches = relevant.filter(word => words.some(term => term === word || term === word + 's' || word === term + 's')).length;
      const relevance = topic ? Math.round(100 * Math.min(1, (matches + usedVocabulary.length * .45) / Math.max(2, relevant.length * .48))) : null;
      const cap = words.length < 20 ? 5 : words.length < 45 ? 7 : 9;
      const sample = value => half(Math.min(cap, Math.max(1, value)));
      const scored = [
        sample(8.4 - Math.abs(rate - 135) / 42 - fillers * 18 / words.length - pauses * 11 / words.length + Math.min(.4, linkers * .12)),
        sample(4.8 + (diversity - .4) * 5 + Math.min(1.6, usedVocabulary.length * .4)),
        sample(5.1 + Math.min(2.3, linkers * .37) + Math.min(1, new Set(sentences.map(s => wordsOf(s)[0])).size * .18) - errors * 38 / words.length),
        confidence === null ? null : sample(2.5 + confidence * 6.3)
      ];
      const explanations = [
        rate + ' words/min, ' + fillers + ' fillers, ' + pauses + ' detected pauses.',
        Math.round(diversity * 100) + '% distinct words and ' + usedVocabulary.length + ' topic phrases.',
        linkers + ' linking phrases and ' + errors + ' possible grammar issues.',
        confidence === null ? 'Speech recognition confidence was unavailable.' : Math.round(confidence * 100) + '% recognition confidence. Accent and sound quality can affect this estimate.'
      ];
      const band = half(mean(scored.filter(value => value !== null)));
      const cefr = band >= 8.5 ? 'C2' : band >= 7 ? 'C1' : band >= 5.5 ? 'B2' : band >= 4 ? 'B1' : band >= 3 ? 'A2' : 'A1';
      const skillNames = ['Fluency & coherence', 'Lexical resource', 'Grammar', 'Pronunciation estimate'];
      const ranked = scored.map((value, index) => ({value, index})).filter(item => item.value !== null)
        .sort((a, b) => a.value - b.value);
      const weak = sentences.find(sentence => /\b(?:um|uh|erm|i is|he go|she go)\b/i.test(sentence)) || sentences[0];
      const edited = weak.replace(/\b(?:um+|uh+|erm)\b[, ]*/gi, '').replace(/\bi is\b/gi, 'I am')
        .replace(/\b(he|she|it) are\b/gi, '$1 is').replace(/\b(they|we) is\b/gi, '$1 are')
        .replace(/\b(he|she|it) go\b/gi, '$1 goes').replace(/\b(he|she|it) have\b/gi, '$1 has')
        .replace(/\bmore better\b/gi, 'better').replace(/\bdiscuss about\b/gi, 'discuss')
        .replace(/\bdidn't went\b/gi, "didn't go").trim();
      const rewrite = edited && edited !== weak ? edited[0].toUpperCase() + edited.slice(1) + '.' :
        (edited ? 'My first point is that ' + edited.replace(/^[A-HJ-Z](?=[a-z])/, char => char.toLowerCase()) + '. For example, [add one specific detail].' :
          'I would like to start with one specific example.');
      const tips = [
        fillers ? 'Repeat this response and replace each filler with a short silent pause.' :
          'Record a one-minute response and aim for an even pace from opening to conclusion.',
        usedVocabulary.length ? 'Reuse two topic phrases in different sentences and check that each fits the context.' :
          'Choose two words from the topic list and use each in an original example.',
        errors ? 'Rewrite one flagged sentence and read the corrected version aloud twice.' :
          'Connect two ideas with “although” and explain the contrast with a specific example.'
      ];
      return {band, cefr, scored, explanations, rate, fillers, pauses, seconds, allowed, relevance, usedVocabulary,
        strongest: skillNames[ranked.at(-1).index], weakest: skillNames[ranked[0].index], tips, weak, rewrite};
    }
  };

  if (typeof module === 'object' && module.exports) module.exports = SpeechAnalyzer;
  else root.SpeakSparkAnalysis = SpeechAnalyzer;
})(globalThis);
