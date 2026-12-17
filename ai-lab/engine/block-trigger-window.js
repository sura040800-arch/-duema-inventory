'use strict';

const {
  captureTriggeredAbilities,
  declareTriggeredAbilities,
  resolveNextTriggeredAbility
} = require('./trigger-queue.js');

/**
 * Rule 507.3 block-trigger window.
 * Adapters must use the shared trigger queue and verified card-specific
 * collectors/resolvers. This module fixes the order of declaration windows.
 */
function clone(value) { return JSON.parse(JSON.stringify(value)); }

function createBlockTriggerWindow(input) {
  if (!input || typeof input.attackId !== 'string' || !input.attackId ||
      typeof input.activePlayerId !== 'string' || !input.activePlayerId ||
      typeof input.nonActivePlayerId !== 'string' || !input.nonActivePlayerId ||
      input.activePlayerId === input.nonActivePlayerId ||
      !input.triggerQueue) {
    return { status: 'invalid', reason: 'attack id, two players and trigger queue are required' };
  }
  return { status: 'ok', window: {
    schemaVersion: 1, rulesVersion: input.rulesVersion || '1.54',
    attackId: input.attackId, activePlayerId: input.activePlayerId,
    nonActivePlayerId: input.nonActivePlayerId,
    phase: 'captureBlockTriggers', triggerQueue: clone(input.triggerQueue),
    gameState: input.gameState ? clone(input.gameState) : {}, completed: false
  } };
}

function callAdapter(rules, name, args, window) {
  if (!rules || typeof rules[name] !== 'function') return {
    status: 'unsupported', reason: 'verified block-trigger adapter is required: ' + name, window: clone(window)
  };
  let result;
  try { result = rules[name](clone(args)); }
  catch (error) { return {
    status: 'unsupported', reason: name + ' failed: ' + (error && error.message || String(error)), window: clone(window)
  }; }
  if (!result || result.status !== 'ok') return {
    status: result && result.status || 'unsupported',
    reason: result && result.reason || name + ' did not confirm a verified result',
    window: clone(window)
  };
  return { status: 'ok', result };
}

function advanceBlockTriggerWindow(window, rules, input = {}) {
  if (!window || window.completed) return { status: 'invalid', reason: 'active block-trigger window is required' };
  const next = clone(window);
  const base = {
    attackId: window.attackId,
    activePlayerId: window.activePlayerId,
    nonActivePlayerId: window.nonActivePlayerId,
    triggerQueue: clone(window.triggerQueue),
    gameState: clone(window.gameState)
  };

  if (window.phase === 'captureBlockTriggers') {
    const r = callAdapter(rules, 'captureBlockTriggers', base, window);
    if (r.status !== 'ok' || !r.result.triggerQueue || !r.result.gameState) return r.status !== 'ok' ? r : {
      status: 'unsupported', reason: 'block trigger capture must return updated queue and gameState', window: clone(window)
    };
    next.triggerQueue = clone(r.result.triggerQueue);
    next.gameState = clone(r.result.gameState);
    next.phase = 'declareActivePlayerTriggers';
    return { status: 'advanced', window: next };
  }

  if (window.phase === 'declareActivePlayerTriggers' ||
      window.phase === 'declareNonActivePlayerTriggers') {
    const controllerId = window.phase === 'declareActivePlayerTriggers'
      ? window.activePlayerId : window.nonActivePlayerId;
    const r = callAdapter(rules, 'declareBlockTriggers', {
      ...base, controllerId, selectedIds: clone(input.selectedIds || []),
      declarationPhase: window.phase
    }, window);
    if (r.status !== 'ok' || !r.result.triggerQueue || !r.result.gameState) return r.status !== 'ok' ? r : {
      status: 'unsupported', reason: 'declaration adapter must return updated queue and gameState', window: clone(window)
    };
    next.triggerQueue = clone(r.result.triggerQueue);
    next.gameState = clone(r.result.gameState);
    next.phase = window.phase === 'declareActivePlayerTriggers'
      ? 'resolveActivePlayerTriggers' : 'resolveAllBlockTriggers';
    return { status: 'advanced', window: next, controllerId };
  }

  if (window.phase === 'resolveActivePlayerTriggers' ||
      window.phase === 'resolveAllBlockTriggers') {
    const onlyControllerId = window.phase === 'resolveActivePlayerTriggers'
      ? window.activePlayerId : null;
    const r = callAdapter(rules, 'resolveBlockTriggers', {
      ...base, onlyControllerId,
      activePlayerPriority: true,
      recheckNewTriggersAfterEachResolution: true
    }, window);
    if (r.status !== 'ok' || !r.result.complete || !r.result.triggerQueue || !r.result.gameState) return r.status !== 'ok' ? r : {
      status: 'unsupported', reason: 'trigger resolver must finish the specified window and return queue/gameState', window: clone(window)
    };
    next.triggerQueue = clone(r.result.triggerQueue);
    next.gameState = clone(r.result.gameState);
    if (window.phase === 'resolveActivePlayerTriggers') {
      next.phase = 'declareNonActivePlayerTriggers';
      return { status: 'advanced', window: next };
    }
    next.phase = 'complete';
    next.completed = true;
    return { status: 'complete', window: next };
  }

  return { status: 'unsupported', reason: 'unknown block-trigger phase: ' + window.phase, window: clone(window) };
}


/**
 * Builds concrete adapters for the 507.3 window on top of the shared queue.
 * Card-specific event detection, declaration eligibility and effect execution
 * remain injected, verified rule adapters. Events emitted by an effect must
 * include their own before/after snapshots; otherwise processing halts.
 */
function createQueueBackedBlockTriggerRules(rules, options = {}) {
  const required = [
    'createBlockEvent', 'getBlockEventSnapshots',
    'collectTriggeredAbilities', 'evaluateDeclaration',
    'resolveTriggeredAbility'
  ];
  if (!rules || required.some(name => typeof rules[name] !== 'function')) {
    return { status: 'unsupported', reason: 'verified block event, collector, declaration and resolver adapters are required' };
  }
  const maxResolutions = Number.isInteger(options.maxResolutions) && options.maxResolutions > 0
    ? options.maxResolutions : 100;

  function captureEvent(queueState, event, snapshots) {
    const result = captureTriggeredAbilities(queueState, event, snapshots, rules);
    if (result.status !== 'captured') return {
      status: 'unsupported',
      reason: result.reason || 'block-trigger event capture was not confirmed'
    };
    return { status: 'ok', triggerQueue: result.queueState };
  }

  return {
    captureBlockTriggers({ attackId, gameState, triggerQueue }) {
      let event, snapshots;
      try {
        event = rules.createBlockEvent({ attackId, gameState: clone(gameState) });
        snapshots = event && rules.getBlockEventSnapshots({
          event: clone(event), gameState: clone(gameState)
        });
      } catch (error) {
        return { status: 'unsupported', reason: 'block event adapter failed: ' + (error && error.message || String(error)) };
      }
      if (!event || !snapshots) return { status: 'unsupported', reason: 'actual block event and before/after snapshots are required' };
      const captured = captureEvent(triggerQueue, event, snapshots);
      return captured.status === 'ok'
        ? { status: 'ok', triggerQueue: captured.triggerQueue, gameState: clone(gameState) }
        : captured;
    },

    declareBlockTriggers({ controllerId, selectedIds, triggerQueue, gameState }) {
      const result = declareTriggeredAbilities(triggerQueue, {
        controllerId, gameState: clone(gameState)
      }, selectedIds, rules);
      if (result.status !== 'declared') return {
        status: 'unsupported', reason: result.reason || 'block-trigger declaration was not confirmed'
      };
      return { status: 'ok', triggerQueue: result.queueState, gameState: clone(gameState) };
    },

    resolveBlockTriggers({
      activePlayerId, nonActivePlayerId, onlyControllerId,
      triggerQueue, gameState
    }) {
      let queue = clone(triggerQueue);
      let currentState = clone(gameState);
      let resolved = 0;
      while (resolved < maxResolutions) {
        const result = resolveNextTriggeredAbility(queue, {
          playerIds: [activePlayerId, nonActivePlayerId],
          activePlayerId,
          onlyControllerId: onlyControllerId || undefined,
          gameState: currentState
        }, rules);
        if (result.status === 'empty' || result.status === 'empty-for-controller') {
          return { status: 'ok', complete: true, triggerQueue: queue, gameState: currentState };
        }
        if (!['resolved', 'no-op'].includes(result.status)) {
          return { status: 'unsupported', reason: result.reason || 'trigger queue could not resolve the next ability' };
        }
        queue = result.queueState;
        currentState = result.gameState;
        resolved += 1;

        for (const emitted of result.triggerEvents || []) {
          if (!emitted || !emitted.event || !emitted.snapshots) {
            return { status: 'unsupported', reason: 'resolved effects must report each actual event with before/after snapshots' };
          }
          const captured = captureEvent(queue, emitted.event, emitted.snapshots);
          if (captured.status !== 'ok') return captured;
          queue = captured.triggerQueue;
        }

        // The current protocol has no mid-resolution declaration window.
        // Stop rather than silently discard a newly triggered ability that
        // requires a declaration by a player.
        const newlyDeclarable = queue.declarationCandidates.filter(item =>
          onlyControllerId ? item.controllerId === onlyControllerId : true);
        if (newlyDeclarable.length) return {
          status: 'unsupported',
          reason: 'a new declaration-required trigger appeared during resolution; its official timing window must be implemented before continuing'
        };
      }
      return {
        status: 'unsupported',
        reason: 'block-trigger resolution safety limit reached; possible loop or unbounded event chain'
      };
    }
  };
}

const api = { createBlockTriggerWindow, advanceBlockTriggerWindow, createQueueBackedBlockTriggerRules };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAIBlockTriggerWindow = api;
