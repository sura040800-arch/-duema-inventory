'use strict';
const assert = require('node:assert/strict');
const { createBlockTriggerWindow, advanceBlockTriggerWindow } = require('../engine/block-trigger-window.js');
const { createTriggerQueueState } = require('../engine/trigger-queue.js');

const start = createBlockTriggerWindow({
  attackId: 'atk-block-trigger', activePlayerId: 'A', nonActivePlayerId: 'B',
  triggerQueue: { pending: [], declarationCandidates: [] },
  gameState: { stage: 'block-declared' }
});
assert.equal(start.status, 'ok');
const order = [];
const rules = {
  captureBlockTriggers: ({ triggerQueue }) => {
    order.push('capture');
    return { status: 'ok', triggerQueue: { ...triggerQueue, pending: [{ id: 'auto-A', controllerId: 'A' }, { id: 'auto-B', controllerId: 'B' }] }, gameState: { stage: 'captured' } };
  },
  declareBlockTriggers: ({ controllerId, declarationPhase, triggerQueue }) => {
    order.push('declare-' + controllerId);
    assert.equal(declarationPhase, controllerId === 'A' ? 'declareActivePlayerTriggers' : 'declareNonActivePlayerTriggers');
    return { status: 'ok', triggerQueue: { ...triggerQueue, declaredFor: controllerId }, gameState: { stage: 'declared-' + controllerId } };
  },
  resolveBlockTriggers: ({ onlyControllerId, activePlayerPriority, recheckNewTriggersAfterEachResolution, triggerQueue }) => {
    order.push(onlyControllerId ? 'resolve-' + onlyControllerId : 'resolve-all');
    assert.equal(activePlayerPriority, true);
    assert.equal(recheckNewTriggersAfterEachResolution, true);
    return { status: 'ok', complete: true, triggerQueue, gameState: { stage: onlyControllerId ? 'active-resolved' : 'all-resolved' } };
  }
};
let window = start.window;
for (let i = 0; i < 5; i++) {
  const result = advanceBlockTriggerWindow(window, rules);
  assert.ok(['advanced', 'complete'].includes(result.status));
  window = result.window;
}
assert.equal(window.completed, true);
assert.deepEqual(order, ['capture', 'declare-A', 'resolve-A', 'declare-B', 'resolve-all']);

const missing = advanceBlockTriggerWindow(start.window, {});
assert.equal(missing.status, 'unsupported');
assert.equal(missing.window.phase, 'captureBlockTriggers');



// Concrete bridge: the block window now exercises the shared trigger queue,
// including newly emitted events with explicit snapshots.
const {
  createQueueBackedBlockTriggerRules
} = require('../engine/block-trigger-window.js');
const concreteOrder = [];
const concreteRules = createQueueBackedBlockTriggerRules({
  createBlockEvent: ({ attackId }) => ({
    id: attackId + '-block-event', type: 'block-declared',
    occurred: true, replaced: false
  }),
  getBlockEventSnapshots: () => ({
    before: { blocked: false }, after: { blocked: true }
  }),
  collectTriggeredAbilities: ({ event }) => event.type === 'block-declared'
    ? [
        { id: 'block-active-auto', eventId: event.id, controllerId: 'A' },
        { id: 'block-nonactive-declare', eventId: event.id, controllerId: 'B', requiresDeclaration: true }
      ]
    : [
        { id: 'nested-active-auto', eventId: event.id, controllerId: 'A' }
      ],
  evaluateDeclaration: () => ({ status: 'ok', eligible: true }),
  resolveTriggeredAbility: ({ ability, gameState }) => {
    concreteOrder.push(ability.id);
    return {
      status: 'resolved',
      gameState: { ...gameState, last: ability.id },
      triggerEvents: ability.id === 'block-active-auto' ? [{
        event: {
          id: 'block-nested-event', type: 'nested', occurred: true, replaced: false
        },
        snapshots: {
          before: { count: 0 }, after: { count: 1 }
        }
      }] : []
    };
  }
});
assert.equal(concreteRules.status, undefined, 'factory returns concrete adapter functions');
let concreteWindow = createBlockTriggerWindow({
  attackId: 'concrete-block',
  activePlayerId: 'A', nonActivePlayerId: 'B',
  triggerQueue: createTriggerQueueState(),
  gameState: { step: 'block' }
}).window;
let concreteResult = advanceBlockTriggerWindow(concreteWindow, concreteRules);
assert.equal(concreteResult.status, 'advanced');
concreteWindow = concreteResult.window;
concreteResult = advanceBlockTriggerWindow(concreteWindow, concreteRules, { selectedIds: [] });
assert.equal(concreteResult.status, 'advanced');
concreteWindow = concreteResult.window;
concreteResult = advanceBlockTriggerWindow(concreteWindow, concreteRules);
assert.equal(concreteResult.status, 'advanced');
concreteWindow = concreteResult.window;
assert.deepEqual(concreteOrder, ['block-active-auto', 'nested-active-auto'],
  'an event caused by a resolving trigger is captured and resolved before the non-active declaration window');
concreteResult = advanceBlockTriggerWindow(concreteWindow, concreteRules, {
  selectedIds: ['block-nonactive-declare']
});
assert.equal(concreteResult.status, 'advanced');
concreteWindow = concreteResult.window;
concreteResult = advanceBlockTriggerWindow(concreteWindow, concreteRules);
assert.equal(concreteResult.status, 'complete');
assert.deepEqual(concreteOrder, [
  'block-active-auto', 'nested-active-auto', 'block-nonactive-declare'
]);

// Newly created declaration-required abilities during a resolution have no
// modeled mid-resolution declaration window, so the bridge must stop safely.
const failClosedRules = createQueueBackedBlockTriggerRules({
  createBlockEvent: () => ({ id: 'fail-closed-start', type: 'start', occurred: true, replaced: false }),
  getBlockEventSnapshots: () => ({ before: {}, after: {} }),
  collectTriggeredAbilities: ({ event }) => event.type === 'start'
    ? [{ id: 'start-auto', eventId: event.id, controllerId: 'A' }]
    : [{ id: 'late-declaration', eventId: event.id, controllerId: 'A', requiresDeclaration: true }],
  evaluateDeclaration: () => ({ status: 'ok', eligible: true }),
  resolveTriggeredAbility: ({ gameState }) => ({
    status: 'resolved', gameState,
    triggerEvents: [{
      event: { id: 'late-event', type: 'late', occurred: true, replaced: false },
      snapshots: { before: {}, after: {} }
    }]
  })
});
let failClosedWindow = createBlockTriggerWindow({
  attackId: 'fail-closed-block', activePlayerId: 'A', nonActivePlayerId: 'B',
  triggerQueue: createTriggerQueueState(), gameState: {}
}).window;
failClosedWindow = advanceBlockTriggerWindow(failClosedWindow, failClosedRules).window;
failClosedWindow = advanceBlockTriggerWindow(failClosedWindow, failClosedRules, { selectedIds: [] }).window;
const failClosedResult = advanceBlockTriggerWindow(failClosedWindow, failClosedRules);
assert.equal(failClosedResult.status, 'unsupported');
assert.match(failClosedResult.reason, /declaration-required trigger/);

process.stdout.write('AI Lab block trigger window tests: OK\\n');
