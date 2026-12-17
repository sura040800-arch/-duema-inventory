'use strict';

const assert = require('node:assert/strict');
const {
  createShieldBreakSequence, advanceShieldBreakSequence, createQueueBackedShieldBreakRules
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
  declarePreMoveShieldAbilities: ({ playerDeclarationOrder, allPlayersDeclareBeforeShieldMovement }) => {
    order.push('declare-ST-GS-SB');
    assert.deepEqual(playerDeclarationOrder, ['A', 'B'], 'active player declares before the non-active player');
    assert.equal(allPlayersDeclareBeforeShieldMovement, true);
    return { status: 'ok', declarations: ['A:ST', 'B:GS'], sBackDiscardedShieldIds: ['s2'], playerOrderApplied: true, allDeclarationsBeforeMovement: true, gameState: { waiting: true } };
  },
  moveShieldsToHand: ({ sBackDiscardedShieldIds }) => {
    order.push('move-hand');
    assert.deepEqual(sBackDiscardedShieldIds, ['s2']);
    return { status: 'ok', movedToHandIds: ['s1'], gameState: { hand: ['s1'], graveyard: ['s2'] } };
  },
  declareSabakiZ: ({ playerDeclarationOrder, declarationAfterHandMovement }) => {
    order.push('declare-sabakiZ');
    assert.deepEqual(playerDeclarationOrder, ['A', 'B']);
    assert.equal(declarationAfterHandMovement, true);
    return { status: 'ok', declarations: ['A:Z'], playerOrderApplied: true, afterHandMovement: true, gameState: { sabakiZ: true } };
  },
  resolveShieldEffects: ({ requiredRule, newlyWaitingShieldEffectsTakePriority, playerResolutionOrder, activePlayerEffectsBeforeNonActivePlayerEffects }) => {
    order.push('resolve-shield-effects');
    assert.equal(requiredRule, '101.4g');
    assert.equal(newlyWaitingShieldEffectsTakePriority, true);
    assert.deepEqual(playerResolutionOrder, ['A', 'B']);
    assert.equal(activePlayerEffectsBeforeNonActivePlayerEffects, true);
    return { status: 'ok', complete: true, rule101_4gApplied: true, playerResolutionOrderApplied: true, gameState: { resolved: true } };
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
assert.deepEqual(seq.sBackDiscardedShieldIds, ['s2']);
assert.deepEqual(seq.movedToHandIds, ['s1'], 'S-Back shield is discarded instead of entering hand');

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



// Shared trigger-queue integration: both players declare before shield
// movement; S-Back is discarded at declaration; Sabaki Z is declared only
// after hand movement; nested shield triggers preempt older waiting effects.
const queueOrder = [];
const queueRules = createQueueBackedShieldBreakRules({
  selectBreaker: () => ({ status: 'ok', breakCount: 2, breakerAbilityId: 'double' }),
  selectShields: () => ({ status: 'ok', availableShieldCount: 2, selectedShieldIds: ['s1', 's2'] }),
  resolvePreBreakEffects: () => ({ status: 'ok', complete: true, gameState: { stage: 'pre-break' } }),
  breakSelectedShields: ({ selectedShieldIds }) => ({
    status: 'ok', actuallyBrokenShieldIds: selectedShieldIds,
    gameState: { stage: 'broken', shields: selectedShieldIds }
  }),
  createShieldBreakEvent: () => ({ id: 'shield-break-evt', type: 'shield-break', occurred: true, replaced: false }),
  getShieldBreakEventSnapshots: () => ({ before: { shields: 2 }, after: { shields: 0 } }),
  getPreMoveDeclarations: ({ controllerId }) => ({
    status: 'ok',
    selectedIds: controllerId === 'A' ? ['A:ST'] : ['B:GS', 'B:SB'],
    sBackDiscardedShieldIds: controllerId === 'B' ? ['s2'] : []
  }),
  applySBackDiscards: ({ requestedShieldIds, gameState }) => ({
    status: 'ok', discardedShieldIds: requestedShieldIds,
    treatedAsDiscardedFromHand: true,
    gameState: { ...gameState, sBackDiscarded: requestedShieldIds }
  }),
  moveShieldsToHand: ({ actuallyBrokenShieldIds, sBackDiscardedShieldIds, gameState }) => ({
    status: 'ok',
    movedToHandIds: actuallyBrokenShieldIds.filter(id => !sBackDiscardedShieldIds.includes(id)),
    gameState: { ...gameState, handMovementDone: true }
  }),
  createShieldHandMovementEvent: () => ({ id: 'shield-to-hand-evt', type: 'shield-to-hand', occurred: true, replaced: false }),
  getShieldHandMovementSnapshots: () => ({ before: { handMovementDone: false }, after: { handMovementDone: true } }),
  getSabakiZDeclarations: ({ controllerId }) => ({
    status: 'ok', selectedIds: [controllerId + ':Z']
  }),
  collectTriggeredAbilities: ({ event }) => {
    if (event.type === 'shield-break') return [
      { id: 'A:ST', eventId: event.id, controllerId: 'A', requiresDeclaration: true, resolutionClass: 'shieldTrigger' },
      { id: 'B:GS', eventId: event.id, controllerId: 'B', requiresDeclaration: true, resolutionClass: 'shieldTrigger' },
      { id: 'B:SB', eventId: event.id, controllerId: 'B', requiresDeclaration: true, resolutionClass: 'shieldTrigger' }
    ];
    if (event.type === 'shield-to-hand') return [
      { id: 'A:Z', eventId: event.id, controllerId: 'A', requiresDeclaration: true, resolutionClass: 'shieldTrigger' },
      { id: 'B:Z', eventId: event.id, controllerId: 'B', requiresDeclaration: true, resolutionClass: 'shieldTrigger' }
    ];
    if (event.type === 'nested-shield-break') return [
      { id: 'A:ST-nested', eventId: event.id, controllerId: 'A', requiresDeclaration: false, resolutionClass: 'shieldTrigger' }
    ];
    return [];
  },
  evaluateDeclaration: () => ({ status: 'ok', eligible: true }),
  chooseOrder: ({ candidateIds }) => candidateIds,
  resolveTriggeredAbility: ({ ability, gameState }) => {
    queueOrder.push(ability.id);
    return {
      status: 'resolved',
      gameState: { ...gameState, lastResolved: ability.id },
      triggerEvents: ability.id === 'A:ST' ? [{
        event: { id: 'nested-shield-event', type: 'nested-shield-break', occurred: true, replaced: false, resolutionClass: 'shieldTrigger' },
        snapshots: { before: { nested: false }, after: { nested: true } }
      }] : []
    };
  }
}, {
  triggerQueue: require('../engine/trigger-queue.js').createTriggerQueueState(),
  gameState: { stage: 'start' }
});
assert.equal(queueRules.status, undefined);
let queued = createShieldBreakSequence({
  attackId: 'atk-queue-shield', attackerId: 'attacker',
  activePlayerId: 'A', defendingPlayerId: 'B'
}).sequence;
for (let i = 0; i < 8; i++) {
  const result = advanceShieldBreakSequence(queued, queueRules);
  assert.ok(['advanced', 'complete'].includes(result.status), result.reason);
  queued = result.sequence;
}
assert.equal(queued.completed, true);
assert.deepEqual(queued.sBackDiscardedShieldIds, ['s2']);
assert.deepEqual(queued.movedToHandIds, ['s1']);
assert.deepEqual(queueOrder, ['A:ST', 'A:ST-nested', 'A:Z', 'B:GS', 'B:SB', 'B:Z']);
assert.equal(queued.gameState.handMovementDone, true);

process.stdout.write('AI Lab shield break sequence tests: OK\\n');
