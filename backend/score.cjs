'use strict';

const {readFileSync} = require('node:fs');
const {analyzeSpeech} = require('../analysis.js');

async function main() {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  const feedback = await analyzeSpeech({...input, confidence: null});
  feedback.cefr = 'Not assessed';
  feedback.explanations[3] = 'Pronunciation was not assessed.';
  process.stdout.write(JSON.stringify(feedback));
}

main().catch(() => { process.exitCode = 1; });
