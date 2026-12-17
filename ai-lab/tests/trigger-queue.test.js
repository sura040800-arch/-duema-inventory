'use strict';

const assert = require('node:assert/strict');
const {
  createTriggerQueueState, captureTriggeredAbilities, resolveNextTriggeredAbility
} = require('../engine/trigger-queue.js');

const before = { field: ['source'] };
const after = { field: ['source', 'entered'] };
const event = { id: 'event-1', type: 'card-entered-battle', occurred: true, replaced: false };
const queue = createTriggerQueueState();
const collector = {
  collectTriggeredAbilities: ({ event: actual }) => [
    { id: 'a-trigger', eventId: actual.id, controllerId: 'A', abilityRef: 'ability-a' },
    { id: 'b-trigger', eventId: actual.id, controllerId: 'B', abilityRef: 'ability-b' },
    { id: 'hidden-not-declared', eventId: actual.id, controllerId: 'A', requiresDeclaration: true, declared: false }
  ]
};
const captured = captureTriggeredAbilities(queue, event, { before, after }, collector);
assert.equal(captured.status, 'captured');
assert.deepEqual(captured.addedIds, ['a-trigger', 'b-trigger']);
assert.equal(captureTriggeredAbilities(captured.queueState, event, { before, after }, collector).status, 'duplicate-event');
assert.equal(captureTriggeredAbilities(queue, { ...event, occurred: false }, { before, after }, collector).status, 'rejected-event');
assert.equal(captureTriggeredAbilities(queue, { ...event, replaced: true }, { before, after }, collector).status, 'rejected-event');

const declared = captureTriggeredAbilities(createTriggerQueueState(), event, { before, after }, {
  collectTriggeredAbilities: () => [
    { id: 'declared-hidden', eventId: event.id, controllerId: 'A', requiresDeclaration: true, declared: true }
  ]
});
assert.deepEqual(declared.addedIds, ['declared-hidden']);

const state = { turn: 4 };
const missingResolver = resolveNextTriggeredAbility(captured.queueState, {
  playerIds: ['A', 'B'], activePlayerId: 'A', gameState: state
}, {});
assert.equal(missingResolver.status, 'unsupported');

const unresolved = resolveNextTriggeredAbility(captured.queueState, {
  playerIds: ['A', 'B'], activePlayerId: 'A', gameState: state
}, { resolveTriggeredAbility: () => ({ status: 'unknown' }) });
assert.equal(unresolved.status, 'unsupported');

const orderRequired = resolveNextTriggeredAbility(
  captureTriggeredAbilities(createTriggerQueueState(), event, { before, after }, {
    collectTriggeredAbilities: () => [
      { id: 'a1', eventId: event.id, controllerId: 'A' },
      { id: 'a2', eventId: event.id, controllerId: 'A' },
      { id: 'b1', eventId: event.id, controllerId: 'B' }
    ]
  }).queueState,
  { playerIds: ['A', 'B'], activePlayerId: 'A', gameState: state },
  { resolveTriggeredAbility: () => ({ status: 'resolved', gameState: state }) }
);
assert.equal(orderRequired.status, 'choice-required');

const sequence = [];
let q = captured.queueState;
let gameState = state;
for (let i = 0; i < 2; i++) {
  const result = resolveNextTriggeredAbility(q, {
    playerIds: ['A', 'B'], activePlayerId: 'A', gameState
  }, {
    resolveTriggeredAbility: ({ ability, gameState: current }) => {
      sequence.push(ability.id);
      return { status: 'resolved', gameState: { ...current, last: ability.id } };
    }
  });
  assert.equal(result.status, 'resolved');
  q = result.queueState;
  gameState = result.gameState;
}
assert.deepEqual(sequence, ['a-trigger', 'b-trigger']);
assert.deepEqual(q.pending, []);
assert.deepEqual(q.resolvedIds, ['a-trigger', 'b-trigger']);
assert.deepEqual(state, { turn: 4 }, 'input game state remains unchanged');


const orderedQueue = captureTriggeredAbilities(createTriggerQueueState(), event, { before, after }, {
  collectTriggeredAbilities: () => [
    { id: 'a-first', eventId: event.id, controllerId: 'A' },
    { id: 'a-second', eventId: event.id, controllerId: 'A' },
    { id: 'b-only', eventId: event.id, controllerId: 'B' }
  ]
}).queueState;
const chosenOrder = [];
const chosen = resolveNextTriggeredAbility(orderedQueue, {
  playerIds: ['A', 'B'], activePlayerId: 'A', gameState: state
}, {
  chooseOrder: ({ candidateIds }) => [candidateIds[1], candidateIds[0]],
  resolveTriggeredAbility: ({ ability }) => {
    chosenOrder.push(ability.id);
    return { status: 'resolved', gameState: state };
  }
});
assert.equal(chosen.status, 'resolved');
assert.equal(chosen.abilityId, 'a-second', 'active player chooses the order of their own waiting abilities');


const dynamicQueue = captureTriggeredAbilities(createTriggerQueueState(), event, { before, after }, {
  collectTriggeredAbilities: () => [
    { id: 'defender-first', eventId: event.id, controllerId: 'B' },
    { id: 'defender-second', eventId: event.id, controllerId: 'B' }
  ]
}).queueState;
const dynamicOrder = [];
const firstResolution = resolveNextTriggeredAbility(dynamicQueue, {
  playerIds: ['A', 'B'], activePlayerId: 'A', gameState: state
}, {
  chooseOrder: ({ candidateIds }) => candidateIds,
  resolveTriggeredAbility: ({ ability }) => {
    dynamicOrder.push(ability.id);
    return { status: 'resolved', gameState: state };
  }
});
assert.equal(firstResolution.abilityId, 'defender-first');
const newlyActive = captureTriggeredAbilities(firstResolution.queueState,
  { id: 'event-active-new', type: 'new-active-trigger', occurred: true, replaced: false },
  { before, after: { field: ['source', 'entered', 'active-trigger'] } },
  { collectTriggeredAbilities: () => [
    { id: 'active-trigger-created-during-defender-resolution', eventId: 'event-active-new', controllerId: 'A' }
  ] });
assert.equal(newlyActive.status, 'captured');
const priorityResolution = resolveNextTriggeredAbility(newlyActive.queueState, {
  playerIds: ['A', 'B'], activePlayerId: 'A', gameState: state
}, {
  chooseOrder: ({ candidateIds }) => candidateIds,
  resolveTriggeredAbility: ({ ability }) => {
    dynamicOrder.push(ability.id);
    return { status: 'resolved', gameState: state };
  }
});
assert.equal(priorityResolution.abilityId, 'active-trigger-created-during-defender-resolution',
  'new active-player trigger resolves before remaining non-active-player triggers');
assert.deepEqual(dynamicOrder, ['defender-first', 'active-trigger-created-during-defender-resolution']);

process.stdout.write('AI Lab trigger queue tests: OK\\n');
