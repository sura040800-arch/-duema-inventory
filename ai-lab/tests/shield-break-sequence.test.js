'use strict';

const assert = require('node:assert/strict');
const {
  createShieldBreakSequence, advanceShieldBreakSequence
} = require('../engine/shield-break-sequence.js');

const start = createShieldBreakSequence({
  attackId: 'atk-shield-1', attackerId: 'attacker',
  activePlayerId: 'A', defendingPlayerId: 'B'
});
assert.equal(start.status, 'ok');

const order = [];
const rules = {
  selectBreaker: () => { order.push('breaker'); return { status: 'ok', breakCount: 2, breakerAbilityId: 'double', multipleBreakerAbilities: true }; },
  selectShields: () => { order.push('select'); return { status: 'ok', availableShieldCount: 3, selectedShieldIds: ['s1', 's2'] }; },
  resolvePreBreakEffects: () => { order.push('pre-break'); return { status: 'ok', complete: true, gameState: { attackerPresent: true } }; },
  breakSelectedShields: ({ selectedShieldIds }) => {
    order.push('break');
    return { status: 'ok', actuallyBrokenShieldIds: selectedShieldIds, gameState: { attackerPresent: false } };
  },
  declarePreMoveShieldAbilities: () => { order.push('declare-ST-GS-SB'); return { status: 'ok', declarations: ['st1', 'gs1'], gameState: { waiting: true } }; },
  moveShieldsToHand: () => { order.push('move-hand'); return { status: 'ok', movedToHandIds: ['s1', 's2'], gameState: { hand: ['s1', 's2'] } }; },
  declareSabakiZ: () => { order.push('declare-sabakiZ'); return { status: 'ok', declarations: ['z1'], gameState: { sabakiZ: true } }; },
  resolveShieldEffects: ({ requiredRule, newlyWaitingShieldEffectsTakePriority }) => {
    order.push('resolve-shield-effects');
    assert.equal(requiredRule, '101.4g');
    assert.equal(newlyWaitingShieldEffectsTakePriority, true);
    return { status: 'ok', complete: true, rule101_4gApplied: true, gameState: { resolved: true } };
  }
};

let seq = start.sequence;
for (let i = 0; i < 8; i++) {
  const r = advanceShieldBreakSequence(seq, rules);
  assert.ok(['advanced', 'complete'].includes(r.status));
  seq = r.sequence;
}
assert.equal(seq.completed, true);
assert.deepEqual(order, [
  'breaker', 'select', 'pre-break', 'break',
  'declare-ST-GS-SB', 'move-hand', 'declare-sabakiZ', 'resolve-shield-effects'
]);
assert.deepEqual(seq.selectedShieldIds, ['s1', 's2'], 'locked shield identities persist even if attacker leaves before break');

const ambiguousBreaker = advanceShieldBreakSequence(start.sequence, {
  selectBreaker: () => ({ status: 'ok', breakCount: 1, multipleBreakerAbilities: true })
});
assert.equal(ambiguousBreaker.status, 'unsupported', 'must not silently ignore multiple breaker abilities');

const cannotReplace = {
  selectBreaker: () => ({ status: 'ok', breakCount: 2 }),
  selectShields: () => ({ status: 'ok', availableShieldCount: 3, selectedShieldIds: ['s1', 's3'] }),
  resolvePreBreakEffects: () => ({ status: 'ok', complete: true, gameState: {} }),
  breakSelectedShields: () => ({ status: 'ok', actuallyBrokenShieldIds: ['s1', 'new-shield'], gameState: {} })
};
let c = start.sequence;
for (let i = 0; i < 3; i++) c = advanceShieldBreakSequence(c, cannotReplace).sequence;
assert.equal(advanceShieldBreakSequence(c, cannotReplace).status, 'unsupported',
  'newly added shield cannot be substituted for a selected shield');

process.stdout.write('AI Lab shield break sequence tests: OK\\n');
