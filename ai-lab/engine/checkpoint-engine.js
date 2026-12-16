'use strict';

/**
 * Checkpoint scheduler for Comprehensive Rules 604.4 and 703.
 *
 * This is an orchestration primitive, not a card-rules database. The caller
 * must inject versioned continuous-effect, static-action, and state-based
 * rule adapters. Static one-shot effects are applied one at a time and
 * re-evaluated; all currently applicable state-based actions are handed to
 * one batch adapter for simultaneous processing.
 */
function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function fail(status, reason, state, details = {}) {
  return { status, reason, state: clone(state), details: clone(details) };
}

function orderStaticCandidates(actions, activePlayerId, orderStaticActions) {
  const groups = new Map();
  for (const action of actions) {
    if (!action || typeof action.id !== 'string' || !action.id ||
        typeof action.controllerId !== 'string' || !action.controllerId) {
      return { status: 'unsupported', reason: 'static action requires id and controllerId' };
    }
    if (!groups.has(action.controllerId)) groups.set(action.controllerId, []);
    groups.get(action.controllerId).push(action);
  }
  const controllerIds = [...groups.keys()].sort((a, b) => {
    if (a === activePlayerId) return -1;
    if (b === activePlayerId) return 1;
    return a.localeCompare(b);
  });
  const ordered = [];
  for (const controllerId of controllerIds) {
    const group = groups.get(controllerId);
    if (group.length === 1) {
      ordered.push(group[0]);
      continue;
    }
    if (typeof orderStaticActions !== 'function') {
      return {
        status: 'choice-required',
        reason: 'the controller must order multiple static one-shot effects',
        controllerId,
        candidateIds: group.map(action => action.id)
      };
    }
    const selectedIds = orderStaticActions({
      controllerId,
      activePlayerId,
      candidateIds: group.map(action => action.id)
    });
    if (!Array.isArray(selectedIds) || selectedIds.length !== group.length ||
        new Set(selectedIds).size !== group.length ||
        selectedIds.some(id => !group.some(action => action.id === id))) {
      return { status: 'invalid-choice', reason: 'static action order must be a permutation of candidate ids', controllerId };
    }
    for (const id of selectedIds) ordered.push(group.find(action => action.id === id));
  }
  return { status: 'ok', actions: ordered };
}

function stabilizeState(initialState, rules, options = {}) {
  if (!initialState || typeof initialState !== 'object' || !Array.isArray(initialState.players)) {
    return { status: 'invalid', reason: 'a game state with players is required' };
  }
  if (!rules || typeof rules.recalculateContinuousEffects !== 'function' ||
      typeof rules.collectStaticActions !== 'function' ||
      typeof rules.applyStaticAction !== 'function' ||
      typeof rules.collectStateBasedActions !== 'function' ||
      typeof rules.applyStateBasedBatch !== 'function') {
    return fail('unsupported', 'all five verified rule adapters are required; refusing to guess rule processing', initialState);
  }
  const maxIterations = Number.isInteger(options.maxIterations) && options.maxIterations > 0
    ? options.maxIterations : 64;
  let state = clone(initialState);
  let iterations = 0;
  let staticActionsApplied = 0;
  let stateBasedBatchesApplied = 0;

  while (iterations < maxIterations) {
    iterations += 1;
    let continuous;
    try {
      continuous = rules.recalculateContinuousEffects(clone(state));
    } catch (error) {
      return fail('unsupported', 'continuous-effect recalculation failed: ' + (error && error.message || String(error)), state);
    }
    if (!continuous || continuous.status !== 'ok' || !continuous.state || typeof continuous.state !== 'object') {
      return fail('unsupported', 'continuous-effect adapter did not return {status: ok, state}', state);
    }
    state = clone(continuous.state);

    let staticActions;
    try { staticActions = rules.collectStaticActions(clone(state)); }
    catch (error) { return fail('unsupported', 'static-action check failed: ' + (error && error.message || String(error)), state); }
    if (!Array.isArray(staticActions)) return fail('unsupported', 'static-action adapter must return an array', state);

    if (staticActions.length > 0) {
      const ordered = orderStaticCandidates(staticActions, state.activePlayerId, rules.orderStaticActions);
      if (ordered.status !== 'ok') return { ...ordered, state: clone(state) };
      const action = ordered.actions[0];
      let applied;
      try { applied = rules.applyStaticAction(clone(state), clone(action)); }
      catch (error) { return fail('unsupported', 'static one-shot effect failed: ' + (error && error.message || String(error)), state, { actionId: action.id }); }
      if (!applied || applied.status !== 'applied' || !applied.state || typeof applied.state !== 'object') {
        return fail('unsupported', 'static one-shot effect was not applied with a verified state transition', state, { actionId: action.id });
      }
      const nextState = clone(applied.state);
      if (JSON.stringify(nextState) === JSON.stringify(state)) {
        return fail('unsupported', 'static one-shot effect made no state progress; possible infinite reapplication', state, { actionId: action.id });
      }
      state = nextState;
      staticActionsApplied += 1;
      continue;
    }

    let stateBasedActions;
    try { stateBasedActions = rules.collectStateBasedActions(clone(state)); }
    catch (error) { return fail('unsupported', 'state-based check failed: ' + (error && error.message || String(error)), state); }
    if (!Array.isArray(stateBasedActions)) return fail('unsupported', 'state-based adapter must return an array', state);
    if (stateBasedActions.length === 0) {
      return {
        status: 'stable',
        state,
        iterations,
        staticActionsApplied,
        stateBasedBatchesApplied,
        note: 'Triggered abilities are not collected or resolved by this scheduler.'
      };
    }

    for (const action of stateBasedActions) {
      if (!action || typeof action.id !== 'string' || !action.id) {
        return fail('unsupported', 'every state-based action requires an id', state);
      }
    }
    let batch;
    try { batch = rules.applyStateBasedBatch(clone(state), clone(stateBasedActions)); }
    catch (error) { return fail('unsupported', 'simultaneous state-based batch failed: ' + (error && error.message || String(error)), state); }
    if (!batch || batch.status !== 'applied' || !batch.state || typeof batch.state !== 'object') {
      return fail('unsupported', 'state-based adapter must apply the complete batch simultaneously', state, { actionIds: stateBasedActions.map(action => action.id) });
    }
    const nextState = clone(batch.state);
    if (JSON.stringify(nextState) === JSON.stringify(state)) {
      return fail('unsupported', 'state-based batch made no state progress', state, { actionIds: stateBasedActions.map(action => action.id) });
    }
    state = nextState;
    stateBasedBatchesApplied += 1;
  }
  return fail('unsupported', 'checkpoint iteration limit reached; refusing to continue an unstable game state', state, { maxIterations, staticActionsApplied, stateBasedBatchesApplied });
}

const api = { stabilizeState };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAICheckpoints = api;