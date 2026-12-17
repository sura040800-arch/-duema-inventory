'use strict';

const assert = require('node:assert/strict');
const { PHASES, createAttackSequence, advanceAttackSequence } = require('../engine/attack-sequence.js');

const made = createAttackSequence({
  attackId: 'attack-1', attackerId: 'creature-1',
  activePlayerId: 'A', nonActivePlayerId: 'B'
});
assert.equal(made.status, 'ok');
assert.deepEqual(PHASES, [
  'declareAttacker', 'chooseAttackTarget', 'captureAttackTriggers',
  'declareActivePlayerAbilities', 'resolveActivePlayerAbilities',
  'declareNonActivePlayerAbilities', 'resolveNonActivePlayerAbilities', 'complete'
]);

let sequence = made.sequence;
const calls = [];
const rules = {
  declareAttacker: () => { calls.push('attacker'); return { status: 'ok' }; },
  chooseAttackTarget: () => { calls.push('target'); return { status: 'ok', target: { kind: 'player', id: 'B' } }; },
  captureAttackTriggers: () => { calls.push('capture'); return { status: 'ok' }; },
  declareAbilities: ({ phase, controllerId }) => {
    calls.push(phase + ':' + controllerId);
    return { status: 'ok' };
  },
  resolveAbilities: ({ phase, controllerId }) => {
    calls.push(phase + ':' + controllerId);
    return { status: 'ok' };
  }
};

for (let i = 0; i < PHASES.length - 1; i++) {
  const next = advanceAttackSequence(sequence, {}, rules);
  assert.equal(next.status, 'advanced');
  sequence = next.sequence;
}
assert.equal(sequence.phase, 'complete');
assert.deepEqual(calls, [
  'attacker', 'target', 'capture',
  'declareActivePlayerAbilities:A',
  'resolveActivePlayerAbilities:A',
  'declareNonActivePlayerAbilities:B',
  'resolveNonActivePlayerAbilities:B'
]);

const noTarget = createAttackSequence({
  attackId: 'attack-2', attackerId: 'creature-2',
  activePlayerId: 'A', nonActivePlayerId: 'B'
}).sequence;
const attackerDeclared = advanceAttackSequence(noTarget, {}, {
  declareAttacker: () => ({ status: 'ok' })
});
assert.equal(attackerDeclared.status, 'advanced');
const invalidTarget = advanceAttackSequence(attackerDeclared.sequence, {}, {
  chooseAttackTarget: () => ({ status: 'ok' })
});
assert.equal(invalidTarget.status, 'unsupported');
assert.equal(invalidTarget.sequence.phase, 'chooseAttackTarget', 'failed adapter must not advance the sequence');

const blocked = advanceAttackSequence(noTarget, {}, {});
assert.equal(blocked.status, 'unsupported', 'missing verified rules adapter must fail closed');

process.stdout.write('AI Lab attack sequence tests: OK\\n');
