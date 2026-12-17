'use strict';

const assert = require('node:assert/strict');
const { prepareTwinpactPlay, resolveTwinpactCostReference, evaluateTwinpactFaceLegality, parseCost, parseCivilizations } = require('../engine/twinpact-play.js');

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

assert.equal(resolveTwinpactCostReference(card).status, 'unsupported', 'the chooser role must never be guessed');
const effectCost = resolveTwinpactCostReference(card, { chooserRole: 'effect-user' });
assert.equal(effectCost.status, 'choice-required');
assert.deepEqual(effectCost.options.map(option => option.cost), [7, 3]);
assert.deepEqual(
  resolveTwinpactCostReference(card, { chooserRole: 'effect-user', chosenSide: 'spell' }),
  { status: 'resolved', physicalCardId: 'official-twin-001', chooserRole: 'effect-user', selectedSide: 'spell', cost: 3 }
);
const judgeCost = resolveTwinpactCostReference(card, { chooserRole: 'revealing-player', chosenSide: 'creature' });
assert.equal(judgeCost.chooserRole, 'revealing-player');
assert.equal(judgeCost.cost, 7);
assert.equal(resolveTwinpactCostReference(card, { chooserRole: 'effect-user', chosenSide: 'missing' }).status, 'invalid-choice');


const faceOnlyBan = evaluateTwinpactFaceLegality(card, {
  evaluator: ({ side }) => side.id === 'spell'
    ? { status: 'not-legal', reason: 'verified spell-side prohibition' }
    : { status: 'legal' }
});
assert.equal(faceOnlyBan.status, 'legal');
assert.equal(faceOnlyBan.chosenSide, 'creature', 'a prohibition on one face must not prohibit the other face');
assert.equal(evaluateTwinpactFaceLegality(card, {
  evaluator: ({ side }) => side.id === 'spell'
    ? { status: 'not-legal', reason: 'spell side prohibited' }
    : { status: 'legal' },
  chosenSide: 'spell'
}).status, 'not-legal');
assert.equal(evaluateTwinpactFaceLegality(card, {
  evaluator: () => ({ status: 'unsupported' })
}).status, 'unsupported', 'unknown rule coverage must stop the play');
assert.equal(evaluateTwinpactFaceLegality(card).status, 'unsupported', 'no verified evaluator means no guessed legality');
assert.equal(evaluateTwinpactFaceLegality(card, {
  evaluator: () => ({ status: 'legal' })
}).status, 'choice-required', 'if both faces are legal, the owner must choose');

process.stdout.write('AI Lab Twinpact play selection tests: OK\\n');
