'use strict';

const assert = require('node:assert/strict');
const {
  validateMatchRecord,
  summarizeDecision,
  buildReview,
  canPromotePolicyUpdate
} = require('../learning/postgame.js');

const validMatch = {
  matchId: 'match-001',
  result: 'loss',
  rulesEngineVersion: 'rules-test-1',
  cardDataVersion: 'cards-test-1',
  decks: [['a'], ['b']],
  events: [],
  decisions: [],
  replay: { status: 'valid' },
  unsupportedMechanics: [],
  invalidState: false
};

assert.equal(validateMatchRecord(validMatch).eligible, true);
assert.equal(buildReview(validMatch, [{ category: 'timing', confidence: 1.4 }]).findings[0].confidence, 1);
assert.equal(buildReview({ ...validMatch, replay: { status: 'diverged' } }).eligibleForLearning, false);
assert.equal(buildReview({ ...validMatch, unsupportedMechanics: ['unknown-effect'] }).status, 'quarantined');

const decision = summarizeDecision({
  turn: 4,
  chosenAction: 'hold-removal',
  legalAlternatives: ['use-removal', 'develop-board']
});
assert.equal(decision.turn, 4);
assert.equal(decision.legalAlternatives.length, 2);

assert.equal(canPromotePolicyUpdate({
  rulesValid: true,
  replayable: true,
  heldOutEvaluationPassed: true,
  baselineCompared: true,
  regressionFree: true,
  sampleMatches: 50
}).allowed, true);
assert.equal(canPromotePolicyUpdate({ sampleMatches: 0 }).allowed, false);

process.stdout.write('AI Lab post-game tests: OK\\n');
