'use strict';

/**
 * Triggered-ability capture and resolution queue (rules 603 / 605).
 *
 * This module deliberately does not parse card text. A versioned rules
 * adapter must identify abilities that triggered from the actual event and
 * its before/after snapshots. Replaced or unrealized events are rejected.
 */
function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function fail(status, reason, state, details = {}) {
  return { status, reason, state: clone(state), details: clone(details) };
}

function createTriggerQueueState(input = {}) {
  return {
    schemaVersion: 1,
    rulesVersion: input.rulesVersion || '1.54',
    pending: Array.isArray(input.pending) ? clone(input.pending) : [],
    resolvedIds: Array.isArray(input.resolvedIds) ? [...input.resolvedIds] : [],
    eventIds: Array.isArray(input.eventIds) ? [...input.eventIds] : []
  };
}

function captureTriggeredAbilities(queueState, event, snapshots, rules) {
  if (!queueState || !Array.isArray(queueState.pending) ||
      !Array.isArray(queueState.eventIds) || !Array.isArray(queueState.resolvedIds)) {
    return { status: 'invalid', reason: 'valid trigger queue state is required', queueState };
  }
  if (!event || typeof event.id !== 'string' || !event.id ||
      event.occurred !== true || event.replaced === true) {
    return { status: 'rejected-event', reason: 'only an actual, unreplaced event can cause triggers', queueState: clone(queueState) };
  }
  if (!snapshots || !snapshots.before || !snapshots.after) {
    return { status: 'unsupported', reason: 'before/after event snapshots are required', queueState: clone(queueState) };
  }
  if (!rules || typeof rules.collectTriggeredAbilities !== 'function') {
    return { status: 'unsupported', reason: 'verified trigger collector is required', queueState: clone(queueState) };
  }
  if (queueState.eventIds.includes(event.id)) {
    return { status: 'duplicate-event', reason: 'event was already inspected for triggers', queueState: clone(queueState) };
  }

  let candidates;
  try {
    candidates = rules.collectTriggeredAbilities({
      event: clone(event),
      before: clone(snapshots.before),
      after: clone(snapshots.after)
    });
  } catch (error) {
    return { status: 'unsupported', reason: 'trigger collection failed: ' + (error && error.message || String(error)), queueState: clone(queueState) };
  }
  if (!Array.isArray(candidates)) {
    return { status: 'unsupported', reason: 'trigger collector must return an array', queueState: clone(queueState) };
  }

  const next = clone(queueState);
  next.eventIds.push(event.id);
  const seen = new Set(next.pending.map(item => item.id).concat(next.resolvedIds));
  const added = [];
  for (const candidate of candidates) {
    if (!candidate || typeof candidate.id !== 'string' || !candidate.id ||
        typeof candidate.controllerId !== 'string' || !candidate.controllerId ||
        candidate.eventId !== event.id) {
      return { status: 'unsupported', reason: 'each trigger needs id, controllerId, and matching eventId', queueState: clone(queueState) };
    }
    if (seen.has(candidate.id)) {
      return { status: 'unsupported', reason: 'duplicate triggered ability instance id', queueState: clone(queueState), details: { abilityId: candidate.id } };
    }
    if (candidate.requiresDeclaration === true && candidate.declared !== true) {
      continue;
    }
    if (candidate.requiresDeclaration !== true && candidate.declared === false) {
      return { status: 'unsupported', reason: 'declaration state supplied for an ability that does not require declaration', queueState: clone(queueState), details: { abilityId: candidate.id } };
    }
    const pending = {
      id: candidate.id,
      eventId: event.id,
      controllerId: candidate.controllerId,
      abilityRef: candidate.abilityRef || null,
      resolutionConditionRef: candidate.resolutionConditionRef || null,
      sourceSnapshot: candidate.sourceSnapshot ? clone(candidate.sourceSnapshot) : null,
      capturedAt: candidate.capturedAt || null
    };
    next.pending.push(pending);
    added.push(pending.id);
    seen.add(candidate.id);
  }
  return { status: 'captured', queueState: next, addedIds: added };
}

function getControllerOrder(queueState, activePlayerId, playerIds, chooseOrder) {
  if (!Array.isArray(playerIds) || playerIds.length !== 2 ||
      !playerIds.includes(activePlayerId) || playerIds[0] === playerIds[1]) {
    return { status: 'unsupported', reason: 'two distinct player ids and a valid active player are required' };
  }
  const order = [activePlayerId, playerIds.find(id => id !== activePlayerId)];
  for (const controllerId of order) {
    const group = queueState.pending.filter(item => item.controllerId === controllerId);
    if (group.length <= 1) continue;
    if (typeof chooseOrder !== 'function') {
      return { status: 'choice-required', reason: 'controller must choose the order of their waiting abilities', controllerId, candidateIds: group.map(item => item.id) };
    }
    const selected = chooseOrder({ controllerId, activePlayerId, candidateIds: group.map(item => item.id) });
    if (!Array.isArray(selected) || selected.length !== group.length ||
        new Set(selected).size !== group.length ||
        selected.some(id => !group.some(item => item.id === id))) {
      return { status: 'invalid-choice', reason: 'ability order must be a permutation of that controller’s waiting abilities', controllerId };
    }
    order.splice(order.indexOf(controllerId), 1, ...selected.map(id => controllerId + ':' + id));
  }
  const ordered = [];
  for (const item of order) {
    if (item.includes(':')) {
      const id = item.slice(item.indexOf(':') + 1);
      ordered.push(queueState.pending.find(pending => pending.id === id));
    } else {
      ordered.push(...queueState.pending.filter(pending => pending.controllerId === item));
    }
  }
  return { status: 'ok', ordered };
}

/**
 * Resolves exactly one waiting ability. Caller invokes this repeatedly,
 * re-checking game-state checkpoints between resolutions as required.
 */
function resolveNextTriggeredAbility(queueState, context, rules) {
  if (!queueState || !Array.isArray(queueState.pending) ||
      !Array.isArray(queueState.resolvedIds)) {
    return { status: 'invalid', reason: 'valid trigger queue state is required' };
  }
  if (!context || !Array.isArray(context.playerIds) ||
      !context.activePlayerId || !context.gameState) {
    return { status: 'invalid', reason: 'active player, player ids, and game state are required', queueState: clone(queueState) };
  }
  if (!rules || typeof rules.resolveTriggeredAbility !== 'function') {
    return { status: 'unsupported', reason: 'verified ability resolver is required', queueState: clone(queueState) };
  }
  if (queueState.pending.length === 0) {
    return { status: 'empty', queueState: clone(queueState) };
  }
  const ordered = getControllerOrder(queueState, context.activePlayerId, context.playerIds, rules.chooseOrder);
  if (ordered.status !== 'ok') return { ...ordered, queueState: clone(queueState) };
  const selected = ordered.ordered[0];
  let result;
  try {
    result = rules.resolveTriggeredAbility({
      ability: clone(selected),
      gameState: clone(context.gameState)
    });
  } catch (error) {
    return { status: 'unsupported', reason: 'triggered ability resolution failed: ' + (error && error.message || String(error)), queueState: clone(queueState), abilityId: selected.id };
  }
  if (!result || !['resolved', 'no-op'].includes(result.status) ||
      !result.gameState || typeof result.gameState !== 'object') {
    return { status: 'unsupported', reason: 'resolver must return resolved/no-op and a gameState; unknown effects cannot be guessed', queueState: clone(queueState), abilityId: selected.id };
  }
  const next = clone(queueState);
  next.pending = next.pending.filter(item => item.id !== selected.id);
  next.resolvedIds.push(selected.id);
  return {
    status: result.status,
    abilityId: selected.id,
    gameState: clone(result.gameState),
    queueState: next,
    resolutionLog: result.resolutionLog ? clone(result.resolutionLog) : null
  };
}

const api = {
  createTriggerQueueState,
  captureTriggeredAbilities,
  resolveNextTriggeredAbility
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAITriggers = api;
