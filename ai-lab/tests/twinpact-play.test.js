'use strict';
const assert = require('node:assert/strict');
const { prepareTwinpactPlay, resolveTwinpactCostReference, evaluateTwinpactPlayLegality, parseCost, parseCivilizations } = require('../engine/twinpact-play.js');
const card = { id: 'official-twin-001', twinpact: true, sides: [
  { id: 'creature', name: 'Example Creature', cardTypes: ['creature'], cost: '7', civilization: '光/水', power: '7000' },
  { id: 'spell', name: 'Example Spell', cardTypes: ['spell'], cost: '3', civilization: '闇', rulesText: 'Example effect' }
]};
assert.equal(prepareTwinpactPlay(card).status, 'choice-required');
assert.equal(prepareTwinpactPlay(card, { requiredCardType: 'spell' }).selectedSide, 'spell');
const spell = prepareTwinpactPlay(card, { chosenSide: 'spell', requiredCardType: 'spell' });
assert.equal(spell.status, 'prepared'); assert.equal(spell.cost, 3);
assert.deepEqual(spell.civilizations, ['闇']); assert.equal('power' in spell.characteristics, false);
const creature = prepareTwinpactPlay(card, { chosenSide: 'creature', requiredCardType: 'creature' });
assert.equal(creature.status, 'prepared'); assert.equal(creature.cost, 7);
assert.deepEqual(creature.civilizations, ['光', '水']);
assert.equal(prepareTwinpactPlay(card, { chosenSide: 'spell', requiredCardType: 'creature' }).status, 'not-legal');
assert.equal(prepareTwinpactPlay(card, { chosenSide: 'missing' }).status, 'not-legal');
assert.equal(prepareTwinpactPlay({ ...card, sides: [{ ...card.sides[0], cost: 'X' }, card.sides[1]] },
  { chosenSide: 'creature', requiredCardType: 'creature' }).status, 'unsupported');
assert.equal(parseCost('０'), null); assert.equal(parseCost('5'), 5);
assert.deepEqual(parseCivilizations('火／自然'), ['火', '自然']);
assert.equal(resolveTwinpactCostReference(card).status, 'unsupported');
const costChoice = resolveTwinpactCostReference(card, { chooserRole: 'effect-user' });
assert.equal(costChoice.status, 'choice-required'); assert.deepEqual(costChoice.options.map(x => x.cost), [7, 3]);
assert.deepEqual(resolveTwinpactCostReference(card, { chooserRole: 'effect-user', chosenSide: 'spell' }),
  { status: 'resolved', physicalCardId: card.id, chooserRole: 'effect-user', selectedSide: 'spell', cost: 3 });
assert.equal(resolveTwinpactCostReference(card, { chooserRole: 'revealing-player', chosenSide: 'creature' }).cost, 7);
assert.equal(resolveTwinpactCostReference(card, { chooserRole: 'effect-user', chosenSide: 'missing' }).status, 'invalid-choice');

// Official Q&A 31716: restriction is action/type+cost scoped, not a ban on
// the physical Twinpact object as a whole.
const luckyNumberAdapter = ({ physicalCard, selectedSide, action, context }) => {
  assert.equal(physicalCard.id, card.id); assert.equal(physicalCard.twinpact, true);
  if (Number(selectedSide.cost) === Number(context.prohibitedCost) &&
      ((action === 'cast-spell' && selectedSide.cardTypes.includes('spell')) ||
       (action === 'summon-creature' && selectedSide.cardTypes.includes('creature')))) {
    return { status: 'not-legal', reason: 'matching-cost action is prohibited' };
  }
  return { status: 'legal', evidence: 'official-QA-31716' };
};
assert.equal(evaluateTwinpactPlayLegality(card, { action: 'cast-spell', chosenSide: 'spell',
  evaluator: luckyNumberAdapter, context: { prohibitedCost: 3 }}).status, 'not-legal');
const creaturePlay = evaluateTwinpactPlayLegality(card, { action: 'summon-creature', chosenSide: 'creature',
  evaluator: luckyNumberAdapter, context: { prohibitedCost: 3 }});
assert.equal(creaturePlay.status, 'legal'); assert.equal(creaturePlay.physicalCardId, card.id);
assert.equal(creaturePlay.selectedSide, 'creature');
assert.equal(evaluateTwinpactPlayLegality(card, { action: 'summon-creature', chosenSide: 'spell',
  evaluator: luckyNumberAdapter }).status, 'not-legal');
assert.equal(evaluateTwinpactPlayLegality(card, { action: 'unknown', evaluator: luckyNumberAdapter }).status, 'unsupported');
assert.equal(evaluateTwinpactPlayLegality(card, { action: 'cast-spell', chosenSide: 'spell' }).status, 'unsupported');
assert.equal(evaluateTwinpactPlayLegality(card, { action: 'cast-spell', evaluator: luckyNumberAdapter }).status, 'legal');
process.stdout.write('AI Lab Twinpact action-legality tests: OK\\n');
