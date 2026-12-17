'use strict';

const assert = require('node:assert/strict');
const {
  createTriggerQueueState, captureTriggeredAbilities, declareTriggeredAbilities, resolveNextTriggeredAbility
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


const declarationWindow = captureTriggeredAbilities(createTriggerQueueState(), event, { before, after }, {
  collectTriggeredAbilities: () => [
    { id: 'active-auto', eventId: event.id, controllerId: 'A' },
    { id: 'active-hidden', eventId: event.id, controllerId: 'A', requiresDeclaration: true },
    { id: 'nonactive-auto', eventId: event.id, controllerId: 'B' },
    { id: 'nonactive-hidden', eventId: event.id, controllerId: 'B', requiresDeclaration: true }
  ]
});
assert.deepEqual(declarationWindow.declarationCandidateIds, ['active-hidden', 'nonactive-hidden']);

const activeDeclared = declareTriggeredAbilities(
  declarationWindow.queueState,
  { controllerId: 'A', gameState: { stage: 'start' } },
  ['active-hidden'],
  { evaluateDeclaration: () => ({ status: 'ok', eligible: true }) }
);
assert.equal(activeDeclared.status, 'declared');
assert.deepEqual(activeDeclared.declaredIds, ['active-hidden']);

let phasedQueue = activeDeclared.queueState;
let phasedState = { stage: 'start' };
const activePhaseResolved = [];
for (;;) {
  const result = resolveNextTriggeredAbility(phasedQueue, {
    playerIds: ['A', 'B'], activePlayerId: 'A',
    onlyControllerId: 'A', gameState: phasedState
  }, {
    chooseOrder: ({ candidateIds }) => candidateIds,
    resolveTriggeredAbility: ({ ability, gameState: current }) => {
      activePhaseResolved.push(ability.id);
      return { status: 'resolved', gameState: { ...current, stage: 'activeDone' } };
    }
  });
  if (result.status === 'empty-for-controller') break;
  assert.equal(result.status, 'resolved');
  phasedQueue = result.queueState;
  phasedState = result.gameState;
}
assert.deepEqual(activePhaseResolved, ['active-auto', 'active-hidden']);
assert.equal(phasedQueue.pending.some(item => item.controllerId === 'B'), true,
  'non-active automatic triggers wait until after the non-active declaration window');

const nonactiveDeclared = declareTriggeredAbilities(
  phasedQueue,
  { controllerId: 'B', gameState: phasedState },
  ['nonactive-hidden'],
  { evaluateDeclaration: ({ gameState: current }) => ({
    status: 'ok', eligible: current.stage === 'activeDone'
  }) }
);
assert.equal(nonactiveDeclared.status, 'declared',
  'non-active declaration eligibility is checked after active-player effects resolve');

let afterNonactive = nonactiveDeclared.queueState;
const firstNonactive = resolveNextTriggeredAbility(afterNonactive, {
  playerIds: ['A', 'B'], activePlayerId: 'A', gameState: phasedState
}, {
  chooseOrder: ({ candidateIds }) => candidateIds,
  resolveTriggeredAbility: ({ ability, gameState: current }) => ({
    status: 'resolved', gameState: { ...current, lastResolved: ability.id }
  })
});
assert.equal(firstNonactive.status, 'resolved');
afterNonactive = firstNonactive.queueState;

const activeTriggerDuringNonactive = captureTriggeredAbilities(
  afterNonactive,
  { id: 'event-active-priority', type: 'active-trigger', occurred: true, replaced: false },
  { before, after: { field: ['source', 'new-active-trigger'] } },
  { collectTriggeredAbilities: () => [
    { id: 'active-priority-trigger', eventId: 'event-active-priority', controllerId: 'A' }
  ]}
);
assert.equal(activeTriggerDuringNonactive.status, 'captured');
const priorityAfterNonactive = resolveNextTriggeredAbility(activeTriggerDuringNonactive.queueState, {
  playerIds: ['A', 'B'], activePlayerId: 'A', gameState: firstNonactive.gameState
}, {
  chooseOrder: ({ candidateIds }) => candidateIds,
  resolveTriggeredAbility: ({ ability, gameState: current }) => ({
    status: 'resolved', gameState: { ...current, lastResolved: ability.id }
  })
});
assert.equal(priorityAfterNonactive.abilityId, 'active-priority-trigger',
  'new active-player trigger preempts remaining non-active waiting abilities');


const baseShieldEvent = {
  id: 'shield-event-base', type: 'shield-broken',
  occurred: true, replaced: false, resolutionClass: 'shieldTrigger'
};
const baseShieldQueue = captureTriggeredAbilities(createTriggerQueueState(), baseShieldEvent, { before, after }, {
  collectTriggeredAbilities: () => [
    { id: 'old-active-shield-trigger', eventId: baseShieldEvent.id, controllerId: 'A' },
    { id: 'old-nonactive-shield-trigger', eventId: baseShieldEvent.id, controllerId: 'B' }
  ]
});
assert.deepEqual(baseShieldQueue.queueState.pending.map(x => x.priorityLayer), [0, 0]);

const oldActiveResolved = resolveNextTriggeredAbility(baseShieldQueue.queueState, {
  playerIds: ['A', 'B'], activePlayerId: 'A', resolutionClass: 'shieldTrigger', gameState: state
}, {
  resolveTriggeredAbility: ({ ability }) => ({
    status: 'resolved', gameState: { lastResolved: ability.id }
  })
});
assert.equal(oldActiveResolved.abilityId, 'old-active-shield-trigger');

const nestedShieldEvent = {
  id: 'shield-event-nested', type: 'shield-broken',
  occurred: true, replaced: false, resolutionClass: 'shieldTrigger'
};
const nestedShieldQueue = captureTriggeredAbilities(oldActiveResolved.queueState, nestedShieldEvent, { before, after }, {
  collectTriggeredAbilities: () => [
    { id: 'new-active-shield-trigger', eventId: nestedShieldEvent.id, controllerId: 'A', priorityLayer: 0 },
    { id: 'new-nonactive-shield-trigger', eventId: nestedShieldEvent.id, controllerId: 'B', priorityLayer: 99 }
  ]
});
assert.equal(nestedShieldQueue.status, 'captured');
assert.deepEqual(nestedShieldQueue.queueState.pending.map(x => [x.id, x.priorityLayer]), [
  ['old-nonactive-shield-trigger', 0],
  ['new-active-shield-trigger', 1],
  ['new-nonactive-shield-trigger', 1]
]);

const nestedActive = resolveNextTriggeredAbility(nestedShieldQueue.queueState, {
  playerIds: ['A', 'B'], activePlayerId: 'A', resolutionClass: 'shieldTrigger', gameState: state
}, {
  resolveTriggeredAbility: ({ ability }) => ({ status: 'resolved', gameState: { lastResolved: ability.id } })
});
assert.equal(nestedActive.abilityId, 'new-active-shield-trigger',
  'new shield-trigger wave resolves before old waiting shield triggers');
const nestedNonactive = resolveNextTriggeredAbility(nestedActive.queueState, {
  playerIds: ['A', 'B'], activePlayerId: 'A', resolutionClass: 'shieldTrigger', gameState: state
}, {
  resolveTriggeredAbility: ({ ability }) => ({ status: 'resolved', gameState: { lastResolved: ability.id } })
});
assert.equal(nestedNonactive.abilityId, 'new-nonactive-shield-trigger');
const oldNonactive = resolveNextTriggeredAbility(nestedNonactive.queueState, {
  playerIds: ['A', 'B'], activePlayerId: 'A', resolutionClass: 'shieldTrigger', gameState: state
}, {
  resolveTriggeredAbility: ({ ability }) => ({ status: 'resolved', gameState: { lastResolved: ability.id } })
});
assert.equal(oldNonactive.abilityId, 'old-nonactive-shield-trigger',
  'older shield-trigger wave resumes only after the new wave completes');

process.stdout.write('AI Lab trigger queue tests: OK\\n');
