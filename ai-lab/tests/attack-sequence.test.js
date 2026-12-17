'use strict';

const assert = require('node:assert/strict');
const { PHASES, createAttackSequence, advanceAttackSequence, createQueueBackedAttackRules } = require('../engine/attack-sequence.js');
const { createTriggerQueueState } = require('../engine/trigger-queue.js');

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


const queueOrder = [];
const queueRules = createQueueBackedAttackRules({
  createAttackEvent: ({ attackId }) => ({
    id: attackId + '-event', type: 'attacker-declared', occurred: true, replaced: false
  }),
  getAttackEventSnapshots: () => ({ before: { tapped: false }, after: { tapped: true } }),
  collectTriggeredAbilities: ({ event }) => event.type === 'attacker-declared'
    ? [
        { id: 'A-auto', eventId: event.id, controllerId: 'A' },
        { id: 'B-auto-1', eventId: event.id, controllerId: 'B' },
        { id: 'B-auto-2', eventId: event.id, controllerId: 'B' },
        { id: 'B-declare', eventId: event.id, controllerId: 'B', requiresDeclaration: true }
      ]
    : [
        { id: 'A-nested', eventId: event.id, controllerId: 'A' }
      ],
  evaluateDeclaration: () => ({ status: 'ok', eligible: true }),
  isAttackEnded: () => ({ status: 'ok', ended: false }),
  chooseOrder: ({ candidateIds }) => candidateIds,
  resolveTriggeredAbility: ({ ability, gameState }) => {
    queueOrder.push(ability.id);
    return {
      status: 'resolved',
      gameState: { ...gameState, last: ability.id },
      triggerEvents: ability.id === 'B-auto-1' ? [{
        event: { id: 'nested-from-B', type: 'nested', occurred: true, replaced: false },
        snapshots: { before: { n: 0 }, after: { n: 1 } }
      }] : []
    };
  }
}, {
  triggerQueue: createTriggerQueueState(),
  gameState: { phase: 'attack' }
});
assert.equal(queueRules.status, undefined);

let queuedAttack = createAttackSequence({
  attackId: 'attack-queue', attackerId: 'attacker',
  activePlayerId: 'A', nonActivePlayerId: 'B'
}).sequence;
const queuedInputs = [
  {}, {}, {}, {}, {}, { selectedIds: ['B-declare'] }, {}
];
for (let i = 0; i < queuedInputs.length; i++) {
  const phaseRules = {
    declareAttacker: () => ({ status: 'ok' }),
    chooseAttackTarget: () => ({ status: 'ok', target: { kind: 'player', id: 'B' } }),
    ...queueRules
  };
  const result = advanceAttackSequence(queuedAttack, queuedInputs[i], phaseRules);
  assert.equal(result.status, 'advanced', result.reason);
  queuedAttack = result.sequence;
}
assert.equal(queuedAttack.phase, 'complete');
assert.deepEqual(queueOrder, ['A-auto', 'B-auto-1', 'A-nested', 'B-auto-2', 'B-declare'],
  'a new active-player trigger during 506.3e resolves immediately after the current non-active effect');

const declarationDuringResolveRules = createQueueBackedAttackRules({
  createAttackEvent: ({ attackId }) => ({ id: attackId + '-event', type: 'attack', occurred: true, replaced: false }),
  getAttackEventSnapshots: () => ({ before: {}, after: {} }),
  collectTriggeredAbilities: ({ event }) => event.type === 'attack'
    ? [{ id: 'A-first', eventId: event.id, controllerId: 'A' }]
    : [{ id: 'A-late-declare', eventId: event.id, controllerId: 'A', requiresDeclaration: true }],
  evaluateDeclaration: () => ({ status: 'ok', eligible: true }),
  isAttackEnded: () => ({ status: 'ok', ended: false }),
  resolveTriggeredAbility: ({ ability, gameState }) => ({
    status: 'resolved', gameState,
    triggerEvents: ability.id === 'A-first' ? [{
      event: { id: 'late-declaration-event', type: 'nested', occurred: true, replaced: false },
      snapshots: { before: {}, after: {} }
    }] : []
  })
}, { triggerQueue: createTriggerQueueState(), gameState: {} });
let blockedAttack = createAttackSequence({
  attackId: 'attack-late-declare', attackerId: 'attacker',
  activePlayerId: 'A', nonActivePlayerId: 'B'
}).sequence;
for (const phase of ['declareAttacker', 'chooseAttackTarget', 'captureAttackTriggers', 'declareActivePlayerAbilities']) {
  const result = advanceAttackSequence(blockedAttack, {}, {
    declareAttacker: () => ({ status: 'ok' }),
    chooseAttackTarget: () => ({ status: 'ok', target: { kind: 'player', id: 'B' } }),
    ...declarationDuringResolveRules
  });
  assert.equal(result.status, 'advanced');
  blockedAttack = result.sequence;
}
const stoppedAttack = advanceAttackSequence(blockedAttack, {}, {
  declareAttacker: () => ({ status: 'ok' }),
  chooseAttackTarget: () => ({ status: 'ok', target: { kind: 'player', id: 'B' } }),
  ...declarationDuringResolveRules
});
assert.equal(stoppedAttack.status, 'unsupported');
assert.match(stoppedAttack.reason, /declaration-required trigger/);


const endedAttackOrder = [];
const endedAttackRules = createQueueBackedAttackRules({
  createAttackEvent: ({ attackId }) => ({ id: attackId + '-event', type: 'attack', occurred: true, replaced: false }),
  getAttackEventSnapshots: () => ({ before: {}, after: {} }),
  collectTriggeredAbilities: ({ event }) => event.type === 'attack'
    ? [
        { id: 'A-ends-attack', eventId: event.id, controllerId: 'A' },
        { id: 'B-waiting-auto', eventId: event.id, controllerId: 'B' },
        { id: 'B-must-declare', eventId: event.id, controllerId: 'B', requiresDeclaration: true }
      ]
    : [],
  evaluateDeclaration: () => ({ status: 'ok', eligible: true }),
  isAttackEnded: ({ gameState }) => ({ status: 'ok', ended: gameState.attackEnded === true }),
  resolveTriggeredAbility: ({ ability, gameState }) => {
    endedAttackOrder.push(ability.id);
    return {
      status: 'resolved',
      gameState: ability.id === 'A-ends-attack' ? { ...gameState, attackEnded: true } : gameState
    };
  }
}, { triggerQueue: createTriggerQueueState(), gameState: {} });
let endedSequence = createAttackSequence({
  attackId: 'attack-ended-5056a', attackerId: 'attacker',
  activePlayerId: 'A', nonActivePlayerId: 'B'
}).sequence;
const endedInputs = [{}, {}, {}, {}, {}, { selectedIds: ['B-must-declare'] }, {}];
for (let i = 0; i < endedInputs.length; i++) {
  const result = advanceAttackSequence(endedSequence, endedInputs[i], {
    declareAttacker: () => ({ status: 'ok' }),
    chooseAttackTarget: () => ({ status: 'ok', target: { kind: 'player', id: 'B' } }),
    ...endedAttackRules
  });
  assert.equal(result.status, 'advanced', result.reason);
  endedSequence = result.sequence;
}
assert.equal(endedSequence.phase, 'complete');
assert.deepEqual(endedAttackOrder, ['A-ends-attack', 'B-waiting-auto'],
  '505.6a keeps already-waiting effects but prevents adding a new non-active declaration after the attack ends');

process.stdout.write('AI Lab attack sequence tests: OK\\n');
