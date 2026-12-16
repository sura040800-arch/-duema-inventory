'use strict';

const assert = require('node:assert/strict');
const { createCardIndex, validateDeck } = require('../engine/deck.js');
const { MODES, createMatchConfig } = require('../ai/agent-profiles.js');

const sample = Array.from({ length: 10 }, (_, i) => ({
  id: 'card-' + i,
  name: 'テストカード-' + i,
  cost: String(i + 1)
}));
const index = createCardIndex(sample);
const legalForty = sample.flatMap(card => Array(4).fill(card.id));

assert.equal(validateDeck(legalForty, index).valid, true);
assert.equal(validateDeck(legalForty.slice(1), index).valid, false);
assert.equal(validateDeck([...legalForty, 'card-0'], index).valid, false);
assert.equal(validateDeck(['missing'], index).valid, false);
assert.equal(validateDeck(Array(5).fill('card-0').concat(Array(35).fill('card-1')), index).valid, false);

const config = createMatchConfig({ playerA: MODES.COUNTER, playerB: MODES.DEVELOPER });
assert.equal(config.playerA.role, 'counter');
assert.equal(config.playerB.role, 'developer');
assert.equal(config.swapFirstPlayer, true);
assert.throws(() => createMatchConfig({ playerA: 'unknown' }));

process.stdout.write('AI Lab foundation smoke tests: OK\\n');
