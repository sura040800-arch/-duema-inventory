'use strict';

const assert = require('node:assert/strict');
const { createCardIndex, getDeckBuildingName, validateDeck, validateDeckSections } = require('../engine/deck.js');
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

const twinParts = createCardIndex([
  { id: 'twin-creature', name: 'ツイン上面名' },
  { id: 'twin-spell', name: 'ツイン下面名' }
]);
const deckNamePolicy = { deckBuildingNameForCard: () => 'ツイン上面名 / ツイン下面名' };
assert.equal(getDeckBuildingName(twinParts.get('twin-creature'), deckNamePolicy), 'ツイン上面名/ツイン下面名');
assert.equal(validateDeck(Array(5).fill('twin-creature').concat(Array(35).fill('twin-spell')), twinParts, deckNamePolicy).valid, false,
  'deck construction name policy must combine counts across matching twin-part names');

const validSections = {
  mainDeck: legalForty,
  superDimensional: ['card-0', 'card-0', 'card-1', 'card-1'],
  superGR: sample.slice(0, 6).flatMap(card => [card.id, card.id])
};
assert.equal(validateDeckSections(validSections, index).valid, true);
assert.equal(validateDeckSections({ ...validSections, superGR: ['card-0'] }, index).valid, false,
  'a used super GR section must contain exactly 12 cards');
assert.equal(validateDeckSections({ ...validSections, superDimensional: Array(9).fill('card-0') }, index).valid, false,
  'super dimensional section must not exceed 8 cards');
assert.equal(validateDeckSections({ ...validSections, superGR: Array(12).fill('card-0') }, index).valid, false,
  'GR same-name limit is 2 by default');

const config = createMatchConfig({ playerA: MODES.COUNTER, playerB: MODES.DEVELOPER });
assert.equal(config.playerA.role, 'counter');
assert.equal(config.playerB.role, 'developer');
assert.equal(config.swapFirstPlayer, true);
assert.throws(() => createMatchConfig({ playerA: 'unknown' }));

process.stdout.write('AI Lab foundation smoke tests: OK\\n');
