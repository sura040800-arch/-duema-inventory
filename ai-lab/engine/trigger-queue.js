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
    declarationCandidates: Array.isArray(input.declarationCandidates) ? clone(input.declarationCandidates) : [],
    resolvedIds: Array.isArray(input.resolvedIds) ? [...input.resolvedIds] : [],
    eventIds: Array.isArray(input.eventIds) ? [...input.eventIds] : []
  };
}

function captureTriggeredAbilities(queueState, event, snapshots, rules, options = {}) {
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
  const seen = new Set(next.pending.map(item => item.id)
    .concat(next.declarationCandidates.map(item => item.id), next.resolvedIds));
  const shieldLayers = next.pending.concat(next.declarationCandidates)
    .filter(item => item.resolutionClass === 'shieldTrigger' && Number.isInteger(item.priorityLayer))
    .map(item => item.priorityLayer);
  const currentShieldLayer = shieldLayers.length ? Math.max(...shieldLayers) : 0;
  const nextShieldLayer = options.shieldTriggerPriority === 'same'
    ? currentShieldLayer
    : (shieldLayers.length ? currentShieldLayer + 1
      : (options.shieldTriggerPriority === 'next' ? 1 : 0));
  const added = [];
  const declarationCandidateIds = [];
  for (const candidate of candidates) {
    if (!candidate || typeof candidate.id !== 'string' || !candidate.id ||
        typeof candidate.controllerId !== 'string' || !candidate.controllerId ||
        candidate.eventId !== event.id) {
      return { status: 'unsupported', reason: 'each trigger needs id, controllerId, and matching eventId', queueState: clone(queueState) };
    }
    if (seen.has(candidate.id)) {
      return { status: 'unsupported', reason: 'duplicate triggered ability instance id', queueState: clone(queueState), details: { abilityId: candidate.id } };
    }
    const resolutionClass = candidate.resolutionClass || event.resolutionClass || 'normal';
    if (resolutionClass !== 'normal' && resolutionClass !== 'shieldTrigger') {
      return { status: 'unsupported', reason: 'unknown trigger resolution class: ' + resolutionClass, queueState: clone(queueState), details: { abilityId: candidate.id } };
    }
    // Shield-trigger priority is assigned by the queue from the currently
    // waiting wave. A collector/card adapter must not be able to inject an
    // older or arbitrarily higher layer and bypass rule 101.4g ordering.
    const priorityLayer = resolutionClass === 'shieldTrigger' ? nextShieldLayer : 0;
    if (!Number.isInteger(priorityLayer) || priorityLayer < 0) {
      return { status: 'unsupported', reason: 'trigger priority layer must be a non-negative integer', queueState: clone(queueState), details: { abilityId: candidate.id } };
    }
    if (candidate.requiresDeclaration === true && candidate.declared !== true) {
      next.declarationCandidates.push({
        id: candidate.id, eventId: event.id, controllerId: candidate.controllerId,
        abilityRef: candidate.abilityRef || null,
        resolutionConditionRef: candidate.resolutionConditionRef || null,
        sourceSnapshot: candidate.sourceSnapshot ? clone(candidate.sourceSnapshot) : null,
        capturedAt: candidate.capturedAt || null,
        resolutionClass,
        priorityLayer
      });
      declarationCandidateIds.push(candidate.id);
      seen.add(candidate.id);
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
      capturedAt: candidate.capturedAt || null,
      resolutionClass,
      priorityLayer
    };
    next.pending.push(pending);
    added.push(pending.id);
    seen.add(candidate.id);
  }
  return { status: 'captured', queueState: next, addedIds: added, declarationCandidateIds };
}


/**
 * Opens and closes one player's declaration window. Candidates are retained
 * from the triggering event, but their current declaration condition is
 * re-evaluated at the exact rules-defined declaration time.
 */
function declareTriggeredAbilities(queueState, context, selectedIds, rules) {
  if (!queueState || !Array.isArray(queueState.pending) ||
      !Array.isArray(queueState.declarationCandidates) ||
      !Array.isArray(queueState.resolvedIds)) {
    return { status: 'invalid', reason: 'valid trigger queue state is required', queueState };
  }
  if (!context || typeof context.controllerId !== 'string' || !context.controllerId ||
      !context.gameState || !Array.isArray(selectedIds)) {
    return { status: 'invalid', reason: 'controller, current gameState and selected ability ids are required', queueState: clone(queueState) };
  }
  if (!rules || typeof rules.evaluateDeclaration !== 'function') {
    return { status: 'unsupported', reason: 'verified declaration-condition evaluator is required', queueState: clone(queueState) };
  }
  const candidates = queueState.declarationCandidates.filter(item => item.controllerId === context.controllerId);
  if (new Set(selectedIds).size !== selectedIds.length ||
      selectedIds.some(id => !candidates.some(item => item.id === id))) {
    return { status: 'invalid-choice', reason: 'selected declarations must be unique candidates controlled by this player', queueState: clone(queueState) };
  }
  const eligible = new Set();
  for (const candidate of candidates) {
    let result;
    try {
      result = rules.evaluateDeclaration({
        candidate: clone(candidate),
        controllerId: context.controllerId,
        gameState: clone(context.gameState)
      });
    } catch (error) {
      return { status: 'unsupported', reason: 'declaration evaluation failed: ' + (error && error.message || String(error)), queueState: clone(queueState), abilityId: candidate.id };
    }
    if (!result || result.status !== 'ok' || typeof result.eligible !== 'boolean') {
      return { status: 'unsupported', reason: 'declaration evaluator must return verified eligible boolean', queueState: clone(queueState), abilityId: candidate.id };
    }
    if (result.eligible) eligible.add(candidate.id);
  }
  if (selectedIds.some(id => !eligible.has(id))) {
    return { status: 'invalid-choice', reason: 'a selected triggered ability is not currently eligible for declaration', queueState: clone(queueState) };
  }
  const next = clone(queueState);
  const selected = candidates.filter(item => selectedIds.includes(item.id));
  next.pending.push(...selected);
  next.declarationCandidates = next.declarationCandidates.filter(item => item.controllerId !== context.controllerId);
  return {
    status: 'declared',
    queueState: next,
    declaredIds: selected.map(item => item.id),
    declinedIds: candidates.filter(item => !selectedIds.includes(item.id)).map(item => item.id)
  };
}

function getControllerOrder(queueState, activePlayerId, playerIds, chooseOrder, onlyControllerId, resolutionClass) {
  if (!Array.isArray(playerIds) || playerIds.length !== 2 ||
      !playerIds.includes(activePlayerId) || playerIds[0] === playerIds[1]) {
    return { status: 'unsupported', reason: 'two distinct player ids and a valid active player are required' };
  }
  let eligible = queueState.pending.filter(item => !resolutionClass || item.resolutionClass === resolutionClass);
  if (resolutionClass === 'shieldTrigger' && eligible.length) {
    const topLayer = Math.max(...eligible.map(item => Number.isInteger(item.priorityLayer) ? item.priorityLayer : 0));
    eligible = eligible.filter(item => (Number.isInteger(item.priorityLayer) ? item.priorityLayer : 0) === topLayer);
  }
  const controllerOrder = [activePlayerId, playerIds.find(id => id !== activePlayerId)];
  const ordered = [];
  for (const controllerId of controllerOrder) {
    const group = eligible.filter(item => item.controllerId === controllerId &&
      (!onlyControllerId || item.controllerId === onlyControllerId));
    if (group.length <= 1) {
      ordered.push(...group);
      continue;
    }
    if (typeof chooseOrder !== 'function') {
      return { status: 'choice-required', reason: 'controller must choose the order of their waiting abilities', controllerId, candidateIds: group.map(item => item.id) };
    }
    const selected = chooseOrder({ controllerId, activePlayerId, candidateIds: group.map(item => item.id) });
    if (!Array.isArray(selected) || selected.length !== group.length ||
        new Set(selected).size !== group.length ||
        selected.some(id => !group.some(item => item.id === id))) {
      return { status: 'invalid-choice', reason: 'ability order must be a permutation of that controller’s waiting abilities', controllerId };
    }
    ordered.push(...selected.map(id => group.find(item => item.id === id)));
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
  if (context.onlyControllerId && !context.playerIds.includes(context.onlyControllerId)) {
    return { status: 'invalid', reason: 'onlyControllerId must be one of the two players', queueState: clone(queueState) };
  }
  const ordered = getControllerOrder(queueState, context.activePlayerId, context.playerIds, rules.chooseOrder, context.onlyControllerId, context.resolutionClass);
  if (ordered.status !== 'ok') return { ...ordered, queueState: clone(queueState) };
  if (ordered.ordered.length === 0) return {
    status: context.onlyControllerId ? 'empty-for-controller' : (context.resolutionClass ? 'empty-for-class' : 'empty'),
    queueState: clone(queueState)
  };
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
    resolutionClass: selected.resolutionClass || 'normal',
    gameState: clone(result.gameState),
    queueState: next,
    resolutionLog: result.resolutionLog ? clone(result.resolutionLog) : null,
    // The resolver may report actual, timestamped events caused by this
    // resolution. A caller must capture each with before/after snapshots;
    // the queue never infers triggers from card text or state diffs.
    triggerEvents: Array.isArray(result.triggerEvents) ? clone(result.triggerEvents) : []
  };
}

const api = {
  createTriggerQueueState,
  captureTriggeredAbilities,
  declareTriggeredAbilities,
  resolveNextTriggeredAbility
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAITriggers = api;
