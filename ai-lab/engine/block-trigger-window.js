'use strict';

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

const api = { createBlockTriggerWindow, advanceBlockTriggerWindow };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAIBlockTriggerWindow = api;
