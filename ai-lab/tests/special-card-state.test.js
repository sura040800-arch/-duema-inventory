'use strict';

const assert = require('node:assert/strict');
const { resolveGRDeparture, flipPsychicFace } = require('../engine/special-card-state.js');

const gr = { id: 'gr-1', isGRCreature: true, ownerId: 'A' };
let result = resolveGRDeparture(gr, 'graveyard');
assert.equal(result.status, 'redirected-by-game-rule');
assert.equal(result.destination, 'superGR');
assert.equal(result.position, 'bottom');
assert.equal(result.isReplacementEffect, false);
assert.equal(result.rule, '811.2b');
assert.equal(resolveGRDeparture(gr, 'battle').status, 'unchanged');
assert.equal(resolveGRDeparture({ id: 'normal', isGRCreature: false }, 'graveyard').destination, 'graveyard');

const psychic = {
  id: 'psychic-object-1', specialKind: 'psychic',
  faces: ['front', 'awakened'], activeFaceId: 'front',
  tapped: true, attack: { target: 'player-B', declared: true },
  ongoingEffects: [{ id: 'power-minus', amount: -2000 }],
  existedAtTurnStart: true
};
result = flipPsychicFace(psychic, 'awakened');
assert.equal(result.status, 'flipped');
assert.equal(result.permanent.id, 'psychic-object-1');
assert.equal(result.permanent.activeFaceId, 'awakened');
assert.equal(result.permanent.tapped, true);
assert.deepEqual(result.permanent.attack, psychic.attack);
assert.deepEqual(result.permanent.ongoingEffects, psychic.ongoingEffects);
assert.equal(result.sameCreature, true);
assert.equal(result.entersBattlefield, false);
assert.equal(result.triggersEnterBattlefield, false);
assert.equal(psychic.activeFaceId, 'front', 'input state must not be mutated');
assert.equal(flipPsychicFace(psychic, 'missing').status, 'invalid');

process.stdout.write('AI Lab special-card-state tests: OK\\n');