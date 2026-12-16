'use strict';

const assert = require('node:assert/strict');
const { reconstructEvolutionStack } = require('../engine/card-stack.js');

const stack = [
  { id: 'top-nonpermanent', kind: 'cell' },
  { id: 'next-invalid', kind: 'marker' },
  { id: 'first-valid', kind: 'creature', tapped: false, existedAtTurnStart: true },
  { id: 'under-card', kind: 'creature' }
];
const rules = {
  rulesVersion: '1.54',
  canExistAlone: card => card.kind === 'creature',
  getBattlefieldKind: card => card.kind === 'creature' ? 'creature' : 'other'
};

let result = reconstructEvolutionStack(stack, { id: 'evolved-top', phase: 'tapped' }, rules);
assert.equal(result.status, 'reconstructed');
assert.equal(result.survivorId, 'first-valid');
assert.deepEqual(result.graveyard.map(card => card.id), ['top-nonpermanent', 'next-invalid']);
assert.deepEqual(result.battlefieldStack.map(card => card.id), ['first-valid', 'under-card']);
assert.equal(result.phaseRule, 'inherit-departing-element');
assert.equal(result.entersBattlefield, false);
assert.equal(result.enterBattlefieldTriggers, false);
assert.equal(result.preserveExistingEffects, true);
assert.equal(result.preserveTurnPresenceHistory, true);

result = reconstructEvolutionStack([{ id: 'field', kind: 'field' }], { id: 'top', phase: 'tapped' }, {
  canExistAlone: () => true, getBattlefieldKind: () => 'other'
});
assert.equal(result.phaseRule, 'upright');

result = reconstructEvolutionStack([{ id: 'x', kind: 'cell' }], { id: 'top' }, {
  canExistAlone: () => false, getBattlefieldKind: () => 'other'
});
assert.equal(result.status, 'no-survivor');
assert.deepEqual(result.graveyard.map(card => card.id), ['x']);

assert.equal(reconstructEvolutionStack(stack, { id: 'top' }).status, 'unsupported');
assert.equal(reconstructEvolutionStack([{ id: 'x' }], { id: 'top' }, {
  canExistAlone: () => 'maybe', getBattlefieldKind: () => 'other'
}).status, 'unsupported');

process.stdout.write('AI Lab card-stack tests: OK\\n');