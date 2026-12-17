'use strict';

/**
 * Attack declaration ordering protocol for rules 506.1–506.3 and official
 * Q&A 49834. This module does not implement legality, tapping, target-choice
 * effects, trigger discovery, or ability resolution. Those must be supplied
 * by verified rule adapters. Its only job is to enforce the documented order.
 */
const {
  captureTriggeredAbilities,
  declareTriggeredAbilities,
  resolveNextTriggeredAbility
} = require('./trigger-queue.js');

const PHASES = Object.freeze([
  'declareAttacker',
  'chooseAttackTarget',
  'captureAttackTriggers',
  'declareActivePlayerAbilities',
  'resolveActivePlayerAbilities',
  'declareNonActivePlayerAbilities',
  'resolveNonActivePlayerAbilities',
  'complete'
]);

const ADAPTERS = Object.freeze({
  declareAttacker: 'declareAttacker',
  chooseAttackTarget: 'chooseAttackTarget',
  captureAttackTriggers: 'captureAttackTriggers',
  declareActivePlayerAbilities: 'declareAbilities',
  resolveActivePlayerAbilities: 'resolveAbilities',
  declareNonActivePlayerAbilities: 'declareAbilities',
  resolveNonActivePlayerAbilities: 'resolveAbilities'
});

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function createAttackSequence(input) {
  if (!input || typeof input.attackId !== 'string' || !input.attackId ||
      typeof input.activePlayerId !== 'string' || !input.activePlayerId ||
      typeof input.nonActivePlayerId !== 'string' || !input.nonActivePlayerId ||
      input.activePlayerId === input.nonActivePlayerId ||
      typeof input.attackerId !== 'string' || !input.attackerId) {
    return { status: 'invalid', reason: 'attackId, attackerId, and two distinct player ids are required' };
  }
  return {
    status: 'ok',
    sequence: {
      schemaVersion: 1,
      rulesVersion: input.rulesVersion || '1.54',
      officialBasis: ['506.1', '506.3', 'Q&A 49834'],
      attackId: input.attackId,
      attackerId: input.attackerId,
      activePlayerId: input.activePlayerId,
      nonActivePlayerId: input.nonActivePlayerId,
      phaseIndex: 0,
      phase: PHASES[0],
      target: null,
      completedPhases: [],
      adapterResults: {}
    }
  };
}

function advanceAttackSequence(sequence, input, rules) {
  if (!sequence || sequence.status === 'invalid' ||
      !Number.isInteger(sequence.phaseIndex) ||
      sequence.phase !== PHASES[sequence.phaseIndex]) {
    return { status: 'invalid', reason: 'valid attack sequence is required' };
  }
  if (sequence.phase === 'complete') {
    return { status: 'complete', sequence: clone(sequence) };
  }
  const phase = sequence.phase;
  const adapterName = ADAPTERS[phase];
  if (!rules || typeof rules[adapterName] !== 'function') {
    return { status: 'unsupported', reason: 'verified adapter is required for phase: ' + phase, sequence: clone(sequence) };
  }

  let result;
  try {
    const controllerId = phase.includes('NonActivePlayer')
      ? sequence.nonActivePlayerId
      : sequence.activePlayerId;
    result = rules[adapterName]({
      phase,
      attackId: sequence.attackId,
      attackerId: sequence.attackerId,
      controllerId,
      activePlayerId: sequence.activePlayerId,
      nonActivePlayerId: sequence.nonActivePlayerId,
      target: clone(sequence.target),
      priorResults: clone(sequence.adapterResults),
      input: clone(input || {})
    });
  } catch (error) {
    return { status: 'unsupported', reason: 'attack phase adapter failed: ' + (error && error.message || String(error)), sequence: clone(sequence) };
  }
  if (!result || result.status !== 'ok') {
    return {
      status: result && result.status === 'choice-required' ? 'choice-required' : 'unsupported',
      reason: result && result.reason || 'attack phase adapter did not confirm a verified result',
      sequence: clone(sequence),
      details: result && result.details ? clone(result.details) : null
    };
  }
  if (phase === 'chooseAttackTarget' && !result.target) {
    return { status: 'unsupported', reason: 'target-selection adapter must return the selected target', sequence: clone(sequence) };
  }

  const next = clone(sequence);
  next.completedPhases.push(phase);
  next.adapterResults[phase] = result.result === undefined ? null : clone(result.result);
  if (phase === 'chooseAttackTarget') next.target = clone(result.target);
  next.phaseIndex += 1;
  next.phase = PHASES[next.phaseIndex];
  return { status: 'advanced', sequence: next, completedPhase: phase };
}


/**
 * Concrete 506.3 bridge to the shared trigger queue.
 * Event detection, snapshots, declaration checks and card effects remain
 * injected verified adapters. The bridge only enforces the official window.
 */
function createQueueBackedAttackRules(rules, options = {}) {
  const required = [
    'createAttackEvent', 'getAttackEventSnapshots',
    'collectTriggeredAbilities', 'evaluateDeclaration',
    'resolveTriggeredAbility', 'isAttackEnded'
  ];
  if (!rules || required.some(name => typeof rules[name] !== 'function')) {
    return { status: 'unsupported', reason: 'verified attack event, collector, declaration and resolver adapters are required' };
  }
  const initialQueue = options.triggerQueue;
  const initialGameState = options.gameState;
  if (!initialQueue || !Array.isArray(initialQueue.pending) ||
      !Array.isArray(initialQueue.declarationCandidates) ||
      !initialGameState || typeof initialGameState !== 'object') {
    return { status: 'unsupported', reason: 'initial triggerQueue and gameState are required' };
  }
  const maxResolutions = Number.isInteger(options.maxResolutions) && options.maxResolutions > 0
    ? options.maxResolutions : 100;

  function stateFrom(priorResults) {
    const keys = ['resolveNonActivePlayerAbilities', 'declareNonActivePlayerAbilities',
      'resolveActivePlayerAbilities', 'declareActivePlayerAbilities', 'captureAttackTriggers'];
    for (const key of keys) {
      const result = priorResults && priorResults[key];
      if (result && result.triggerQueue && result.gameState) return {
        triggerQueue: clone(result.triggerQueue), gameState: clone(result.gameState)
      };
    }
    return { triggerQueue: clone(initialQueue), gameState: clone(initialGameState) };
  }

  function captureEvent(queue, event, snapshots) {
    const result = captureTriggeredAbilities(queue, event, snapshots, rules);
    if (result.status !== 'captured') return {
      status: 'unsupported', reason: result.reason || 'attack trigger capture was not confirmed'
    };
    return { status: 'ok', triggerQueue: result.queueState };
  }

  function resolveWindow(queueInput, stateInput, activePlayerId, nonActivePlayerId, onlyControllerId) {
    let queue = clone(queueInput);
    let gameState = clone(stateInput);
    let resolved = 0;
    while (resolved < maxResolutions) {
      const result = resolveNextTriggeredAbility(queue, {
        playerIds: [activePlayerId, nonActivePlayerId],
        activePlayerId, onlyControllerId: onlyControllerId || undefined, gameState
      }, rules);
      if (['empty', 'empty-for-controller'].includes(result.status)) {
        return { status: 'ok', triggerQueue: queue, gameState };
      }
      if (!['resolved', 'no-op'].includes(result.status)) return {
        status: 'unsupported', reason: result.reason || 'attack trigger queue could not resolve the next ability'
      };
      queue = result.queueState;
      gameState = result.gameState;
      resolved += 1;
      for (const emitted of result.triggerEvents || []) {
        if (!emitted || !emitted.event || !emitted.snapshots) return {
          status: 'unsupported', reason: 'resolved attack effects must report actual events with before/after snapshots'
        };
        const captured = captureEvent(queue, emitted.event, emitted.snapshots);
        if (captured.status !== 'ok') return captured;
        queue = captured.triggerQueue;
      }
      const newlyDeclarable = queue.declarationCandidates.filter(item =>
        onlyControllerId
          ? item.controllerId === onlyControllerId
          : true);
      // During 506.3c, non-active declarations still have their later 506.3d
      // window. During 506.3e no new declaration window exists.
      if (onlyControllerId && newlyDeclarable.length) {
        const illegalNow = newlyDeclarable.some(item => item.controllerId === onlyControllerId);
        if (illegalNow) return {
          status: 'unsupported',
          reason: 'a new active-player declaration-required trigger appeared during 506.3c resolution; no verified declaration window is available'
        };
      } else if (!onlyControllerId && newlyDeclarable.length) {
        return {
          status: 'unsupported',
          reason: 'a declaration-required trigger appeared during 506.3e resolution; its declaration timing is not defined by this adapter'
        };
      }
    }
    return { status: 'unsupported', reason: 'attack-trigger resolution safety limit reached' };
  }

  return {
    captureAttackTriggers({ attackId, attackerId, target, priorResults }) {
      const state = stateFrom(priorResults);
      let event, snapshots;
      try {
        event = rules.createAttackEvent({
          attackId, attackerId, target: clone(target), gameState: clone(state.gameState)
        });
        snapshots = event && rules.getAttackEventSnapshots({
          event: clone(event), gameState: clone(state.gameState)
        });
      } catch (error) {
        return { status: 'unsupported', reason: 'attack event adapter failed: ' + (error && error.message || String(error)) };
      }
      if (!event || !snapshots) return {
        status: 'unsupported', reason: 'actual attack event and before/after snapshots are required'
      };
      const captured = captureEvent(state.triggerQueue, event, snapshots);
      return captured.status === 'ok'
        ? { status: 'ok', result: { triggerQueue: captured.triggerQueue, gameState: state.gameState } }
        : captured;
    },

    declareAbilities({ phase, attackId, controllerId, input, priorResults }) {
      const state = stateFrom(priorResults);
      if (phase === 'declareNonActivePlayerAbilities') {
        let ended;
        try {
          ended = rules.isAttackEnded({
            attackId, controllerId, gameState: clone(state.gameState)
          });
        } catch (error) {
          return { status: 'unsupported', reason: 'attack termination adapter failed: ' + (error && error.message || String(error)) };
        }
        if (!ended || ended.status !== 'ok' || typeof ended.ended !== 'boolean') {
          return { status: 'unsupported', reason: 'attack termination adapter must return a verified ended boolean' };
        }
        if (ended.ended) {
          // Rule 505.6a: already-waiting effects still resolve, but no new
          // 506.3d non-active-player declaration may be added.
          const skipped = declareTriggeredAbilities(state.triggerQueue, {
            controllerId, gameState: state.gameState
          }, [], rules);
          if (skipped.status !== 'declared') return {
            status: 'unsupported', reason: skipped.reason || 'non-active declarations could not be safely skipped after attack termination'
          };
          return {
            status: 'ok',
            result: {
              triggerQueue: skipped.queueState,
              gameState: state.gameState,
              declarationSkippedBy5056a: true
            }
          };
        }
      }
      const result = declareTriggeredAbilities(state.triggerQueue, {
        controllerId, gameState: state.gameState
      }, Array.isArray(input && input.selectedIds) ? input.selectedIds : [], rules);
      if (result.status !== 'declared') return {
        status: 'unsupported', reason: result.reason || 'attack declaration was not confirmed'
      };
      return { status: 'ok', result: { triggerQueue: result.queueState, gameState: state.gameState } };
    },

    resolveAbilities({ phase, activePlayerId, nonActivePlayerId, priorResults }) {
      const state = stateFrom(priorResults);
      const onlyControllerId = phase === 'resolveActivePlayerAbilities' ? activePlayerId : null;
      const resolved = resolveWindow(
        state.triggerQueue, state.gameState, activePlayerId, nonActivePlayerId, onlyControllerId
      );
      return resolved.status === 'ok'
        ? { status: 'ok', result: { triggerQueue: resolved.triggerQueue, gameState: resolved.gameState } }
        : resolved;
    }
  };
}

const api = { PHASES, createAttackSequence, advanceAttackSequence, createQueueBackedAttackRules };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAIAttackSequence = api;
