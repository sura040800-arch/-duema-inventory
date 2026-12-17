'use strict';
const assert = require('node:assert/strict');
const { createGameState } = require('../engine/game-state.js');
const { createTwinpactPlayIntent } = require('../engine/twinpact-intent.js');
const card = { id: 'intent-twin-001', twinpact: true, sides: [
  { id: 'creature', name: 'Example Creature', cardTypes: ['creature'], cost: '7', civilization: '光', power: '7000' },
  { id: 'spell', name: 'Example Spell', cardTypes: ['spell'], cost: '3', civilization: '闇', rulesText: 'Example' }
]};
const state = createGameState({ players: [{ id: 'A', zones: { hand: [card] } }, { id: 'B' }], firstPlayerId: 'A' });
const adapter = ({ selectedSide, action, context }) => {
  if (Number(selectedSide.cost) === Number(context.prohibitedCost) &&
      ((action === 'cast-spell' && selectedSide.cardTypes.includes('spell')) ||
       (action === 'summon-creature' && selectedSide.cardTypes.includes('creature')))) return { status: 'not-legal' };
  return { status: 'legal', evidence: 'QA-31716-test-adapter' };
};
const creatureIntent = createTwinpactPlayIntent(state, 'A', card, {
  evaluator: adapter, action: 'summon-creature', context: { prohibitedCost: 3 }
});
assert.equal(creatureIntent.status, 'intent-ready'); assert.equal(creatureIntent.selectedSide, 'creature');
assert.equal(creatureIntent.action, 'summon-creature'); assert.equal(creatureIntent.printedCost, 7);
assert.equal(creatureIntent.committed, false); assert.equal(state.players[0].zones.hand.length, 1);
assert.equal(createTwinpactPlayIntent(state, 'A', card, {
  evaluator: adapter, action: 'cast-spell', context: { prohibitedCost: 3 }
}).status, 'not-legal');
assert.equal(createTwinpactPlayIntent(state, 'A', card, {
  evaluator: adapter, action: 'summon-creature', chosenSide: 'spell'
}).status, 'not-legal');
assert.equal(createTwinpactPlayIntent(state, 'B', card, { evaluator: adapter, action: 'summon-creature' }).status, 'not-legal');
assert.equal(createTwinpactPlayIntent(state, 'A', card, { action: 'summon-creature' }).status, 'unsupported');
assert.equal(createTwinpactPlayIntent(state, 'A', { ...card, id: 'not-in-hand' }, {
  evaluator: adapter, action: 'summon-creature'
}).status, 'not-legal');
assert.equal(state.players[0].zones.hand.length, 1);
process.stdout.write('AI Lab Twinpact intent tests: OK\\n');
