'use strict';

const assert = require('node:assert/strict');
const { createGameState } = require('../engine/game-state.js');
const { createTwinpactPlayIntent } = require('../engine/twinpact-intent.js');

const card = {
  id: 'intent-twin-001',
  twinpact: true,
  sides: [
    { id: 'creature', name: 'Example Creature', cardTypes: ['creature'], cost: '7', civilization: '光', power: '7000' },
    { id: 'spell', name: 'Example Spell', cardTypes: ['spell'], cost: '3', civilization: '闇', rulesText: 'Example' }
  ]
};
const state = createGameState({
  players: [
    { id: 'A', zones: { hand: [card] } },
    { id: 'B' }
  ],
  firstPlayerId: 'A'
});

const oneFaceLegal = ({ side }) => side.id === 'spell'
  ? { status: 'not-legal', reason: 'face-specific prohibition' }
  : { status: 'legal' };
const intent = createTwinpactPlayIntent(state, 'A', card, { evaluator: oneFaceLegal });
assert.equal(intent.status, 'intent-ready');
assert.equal(intent.selectedSide, 'creature');
assert.equal(intent.printedCost, 7);
assert.equal(intent.committed, false);
assert.equal(state.players[0].zones.hand.length, 1, 'intent creation must not move the physical card');

const bothLegal = () => ({ status: 'legal' });
assert.equal(createTwinpactPlayIntent(state, 'A', card, { evaluator: bothLegal }).status, 'choice-required');
assert.equal(createTwinpactPlayIntent(state, 'A', card, {
  evaluator: oneFaceLegal,
  chosenSide: 'spell'
}).status, 'not-legal');
assert.equal(createTwinpactPlayIntent(state, 'B', card, { evaluator: oneFaceLegal }).status, 'not-legal');
assert.equal(createTwinpactPlayIntent(state, 'A', card).status, 'unsupported');
assert.equal(createTwinpactPlayIntent(state, 'A', { ...card, id: 'not-in-hand' }, {
  evaluator: oneFaceLegal
}).status, 'not-legal');

process.stdout.write('AI Lab Twinpact intent tests: OK\\n');
