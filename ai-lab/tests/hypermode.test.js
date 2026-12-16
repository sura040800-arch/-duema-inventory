'use strict';

const assert = require('node:assert/strict');
const { getHypermodeView, checkHyperizeTiming } = require('../engine/hypermode.js');

const card = {
  id: 'hyper-1', zone: 'battle', hasHypermode: true, hyperModeReleased: false,
  normalPower: 4000, hyperPower: 9000,
  normalAbilities: ['blocker'], hyperAbilities: ['double-breaker']
};
let view = getHypermodeView(card);
assert.equal(view.status, 'ok');
assert.equal(view.active, false);
assert.equal(view.power, 4000);
assert.deepEqual(view.abilities, ['blocker']);

view = getHypermodeView({ ...card, hyperModeReleased: true });
assert.equal(view.active, true);
assert.equal(view.power, 9000);
assert.deepEqual(view.abilities, ['blocker', 'double-breaker']);

view = getHypermodeView({ ...card, zone: 'hand', hyperModeReleased: true });
assert.equal(view.active, false, 'hypermode is inactive outside the battle zone');
assert.equal(view.power, 4000);
assert.deepEqual(view.abilities, ['blocker']);

assert.equal(checkHyperizeTiming(card, { step: 'main', pendingEffectsCount: 0 }).allowed, true);
assert.equal(checkHyperizeTiming(card, { step: 'main', pendingEffectsCount: 1 }).allowed, false);
assert.equal(checkHyperizeTiming(card, { step: 'main', pendingEffectsCount: 0, isResolvingEffect: true }).allowed, false);
assert.equal(checkHyperizeTiming(card, { step: 'attack', pendingEffectsCount: 0 }).allowed, false);
assert.equal(checkHyperizeTiming(card, { step: 'main' }).allowed, false, 'unknown pending effects must fail closed');
assert.equal(checkHyperizeTiming({ ...card, hyperModeReleased: true }, { step: 'main', pendingEffectsCount: 0 }).allowed, false);

process.stdout.write('AI Lab hypermode tests: OK\\n');