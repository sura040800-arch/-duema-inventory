'use strict';

const assert = require('node:assert/strict');
const { createCardIndex, validateDeck } = require('../engine/deck.js');
const { MODES, createMatchConfig } = require('../ai/agent-profiles.js');

const sample = [
  { id: 'a', name: 'テスト・ドラゴン', cost: '5' },
  { id: 'b', name: 'テスト・呪文', cost: '2' }
];
const index = createCardIndex(sample);

assert.equal(validateDeck(Array(40).fill('a'), index).valid, true);
assert.equal(validateDeck(Array(39).fill('a'), index).valid, false);
assert.equal(validateDeck(Array(41).fill('a'), index).valid, false);
assert.equal(validateDeck(['missing'], index).valid, false);
assert.equal(validateDeck([...Array(4).fill('a'), ...Array(36).fill('b')], index).valid, true);

const config = createMatchConfig({ playerA: MODES.COUNTER, playerB: MODES.DEVELOPER });
assert.equal(config.playerA.role, 'counter');
assert.equal(config.playerB.role, 'developer');
assert.equal(config.swapFirstPlayer, true);

assert.throws(() => createMatchConfig({ playerA: 'unknown' }));
process.stdout.write('AI Lab foundation smoke tests: OK\\n');
