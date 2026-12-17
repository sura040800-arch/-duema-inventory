'use strict';

const assert = require('node:assert/strict');
const { prepareTwinpactPlay, parseCost, parseCivilizations } = require('../engine/twinpact-play.js');

const card = {
  id: 'official-twin-001',
  twinpact: true,
  sides: [
    { id: 'creature', name: 'Example Creature', cardTypes: ['creature'], cost: '7', civilization: '光/水', power: '7000' },
    { id: 'spell', name: 'Example Spell', cardTypes: ['spell'], cost: '3', civilization: '闇', rulesText: 'Example effect' }
  ]
};

assert.equal(prepareTwinpactPlay(card).status, 'choice-required');
assert.equal(prepareTwinpactPlay(card, { requiredCardType: 'spell' }).selectedSide, 'spell', 'a unique type-matching face is deterministic');
const spell = prepareTwinpactPlay(card, { chosenSide: 'spell' });
assert.equal(spell.status, 'prepared');
assert.equal(spell.cost, 3);
assert.deepEqual(spell.civilizations, ['闇']);
assert.equal(spell.selectedSide, 'spell');
assert.equal('power' in spell.characteristics, false);

const creature = prepareTwinpactPlay(card, { chosenSide: 'creature', requiredCardType: 'creature' });
assert.equal(creature.status, 'prepared');
assert.equal(creature.cost, 7);
assert.deepEqual(creature.civilizations, ['光', '水']);
assert.equal(prepareTwinpactPlay(card, { chosenSide: 'spell', requiredCardType: 'creature' }).status, 'not-legal');
assert.equal(prepareTwinpactPlay(card, { chosenSide: 'missing' }).status, 'not-legal');
assert.equal(prepareTwinpactPlay({
  ...card, sides: [{ ...card.sides[0], cost: 'X' }, card.sides[1]]
}, { chosenSide: 'creature' }).status, 'unsupported');
assert.equal(parseCost('０'), null);
assert.equal(parseCost('5'), 5);
assert.deepEqual(parseCivilizations('火／自然'), ['火', '自然']);
process.stdout.write('AI Lab Twinpact play selection tests: OK\\n');
