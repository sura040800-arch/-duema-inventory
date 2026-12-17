'use strict';

/**
 * Shield-break protocol for Comprehensive Rules 509.2–509.6 and 113.6.
 * Card-specific breaker choice, pre-break effects, replacement effects,
 * shield triggers and effect resolution are mandatory verified adapters.
 */
const {
  captureTriggeredAbilities,
  declareTriggeredAbilities,
  resolveNextTriggeredAbility
} = require('./trigger-queue.js');

function clone(value) { return JSON.parse(JSON.stringify(value)); }
function invoke(rules, name, args, sequence) {
  if (!rules || typeof rules[name] !== 'function') {
    return { status: 'unsupported', reason: 'verified shield-break adapter is required: ' + name, sequence: clone(sequence) };
  }
  let result;
  try { result = rules[name](clone(args)); }
  catch (error) {
    return { status: 'unsupported', reason: name + ' failed: ' + (error && error.message || String(error)), sequence: clone(sequence) };
  }
  if (!result || result.status !== 'ok') {
    return { status: 'unsupported', reason: result && result.reason || name + ' did not confirm a verified result', sequence: clone(sequence) };
  }
  return { status: 'ok', result };
}

function createShieldBreakSequence(input) {
  if (!input || typeof input.attackId !== 'string' || !input.attackId ||
      typeof input.attackerId !== 'string' || !input.attackerId ||
      typeof input.activePlayerId !== 'string' || !input.activePlayerId ||
      typeof input.defendingPlayerId !== 'string' || !input.defendingPlayerId ||
      input.activePlayerId === input.defendingPlayerId) {
    return { status: 'invalid', reason: 'attack, attacker and distinct active/defending players are required' };
  }
  return {
    status: 'ok',
    sequence: {
      schemaVersion: 1,
      rulesVersion: input.rulesVersion || '1.54',
      attackId: input.attackId,
      attackerId: input.attackerId,
      activePlayerId: input.activePlayerId,
      defendingPlayerId: input.defendingPlayerId,
      phase: 'selectBreaker',
      breakCount: null,
      breakerAbilityId: null,
      selectedShieldIds: [],
      actuallyBrokenShieldIds: [],
      preMoveDeclarations: [],
      movedToHandIds: [],
      sabakiZDeclarations: [],
      shieldEffectsResolved: false,
      completed: false
    }
  };
}

function advanceShieldBreakSequence(sequence, rules, input = {}) {
  if (!sequence || sequence.completed || typeof sequence.phase !== 'string') {
    return { status: 'invalid', reason: 'active shield-break sequence is required' };
  }
  const next = clone(sequence);
  const base = {
    attackId: sequence.attackId,
    attackerId: sequence.attackerId,
    activePlayerId: sequence.activePlayerId,
    defendingPlayerId: sequence.defendingPlayerId
  };

  if (sequence.phase === 'selectBreaker') {
    const r = invoke(rules, 'selectBreaker', { ...base, input: clone(input), sequence: clone(sequence) }, sequence);
    if (r.status !== 'ok') return r;
    const count = r.result.breakCount;
    if (!Number.isInteger(count) || count < 1 ||
        (r.result.breakerAbilityId !== null && typeof r.result.breakerAbilityId !== 'string')) {
      return { status: 'unsupported', reason: 'breaker adapter must return a positive integer breakCount and valid selected ability id', sequence: clone(sequence) };
    }
    if (r.result.multipleBreakerAbilities === true && !r.result.breakerAbilityId) {
      return { status: 'unsupported', reason: 'when multiple breaker abilities exist, one must be selected; do not silently default to one shield', sequence: clone(sequence) };
    }
    next.breakCount = count;
    next.breakerAbilityId = r.result.breakerAbilityId || null;
    next.phase = 'selectShields';
    return { status: 'advanced', sequence: next };
  }

  if (sequence.phase === 'selectShields') {
    const r = invoke(rules, 'selectShields', { ...base, breakCount: sequence.breakCount, sequence: clone(sequence) }, sequence);
    if (r.status !== 'ok') return r;
    const ids = r.result.selectedShieldIds;
    const available = r.result.availableShieldCount;
    if (!Array.isArray(ids) || !Number.isInteger(available) || available < 0 ||
        ids.some(id => typeof id !== 'string' || !id) ||
        new Set(ids).size !== ids.length ||
        ids.length !== Math.min(sequence.breakCount, available)) {
      return { status: 'unsupported', reason: 'shield selection must contain unique existing shield ids up to the lesser of break count and available shields', sequence: clone(sequence) };
    }
    next.selectedShieldIds = [...ids];
    next.phase = 'resolvePreBreakEffects';
    return { status: 'advanced', sequence: next };
  }

  if (sequence.phase === 'resolvePreBreakEffects') {
    const r = invoke(rules, 'resolvePreBreakEffects', {
      ...base, selectedShieldIds: sequence.selectedShieldIds, sequence: clone(sequence)
    }, sequence);
    if (r.status !== 'ok' || r.result.complete !== true || !r.result.gameState) return r.status !== 'ok' ? r : {
      status: 'unsupported', reason: 'pre-break effects must fully resolve before selected shields break', sequence: clone(sequence)
    };
    next.gameState = clone(r.result.gameState);
    next.phase = 'breakSelectedShields';
    return { status: 'advanced', sequence: next };
  }

  if (sequence.phase === 'breakSelectedShields') {
    const r = invoke(rules, 'breakSelectedShields', {
      ...base, gameState: clone(sequence.gameState),
      selectedShieldIds: sequence.selectedShieldIds, sequence: clone(sequence)
    }, sequence);
    if (r.status !== 'ok' || !Array.isArray(r.result.actuallyBrokenShieldIds) || !r.result.gameState) return r.status !== 'ok' ? r : {
      status: 'unsupported', reason: 'break adapter must return actual broken shield ids and updated gameState', sequence: clone(sequence)
    };
    const actual = r.result.actuallyBrokenShieldIds;
    if (actual.some(id => !sequence.selectedShieldIds.includes(id)) || new Set(actual).size !== actual.length) {
      return { status: 'unsupported', reason: 'only the previously selected shields may be broken; newly added shields cannot be substituted', sequence: clone(sequence) };
    }
    next.actuallyBrokenShieldIds = [...actual];
    next.gameState = clone(r.result.gameState);
    if (r.result.triggerQueue) next.triggerQueue = clone(r.result.triggerQueue);
    next.phase = 'declarePreMoveShieldAbilities';
    return { status: 'advanced', sequence: next };
  }

  if (sequence.phase === 'declarePreMoveShieldAbilities') {
    const r = invoke(rules, 'declarePreMoveShieldAbilities', {
      ...base, gameState: clone(sequence.gameState),
      actuallyBrokenShieldIds: sequence.actuallyBrokenShieldIds,
      playerDeclarationOrder: [sequence.activePlayerId, sequence.defendingPlayerId],
      declarationKinds: ['S-Trigger', 'G-Strike', 'S-Back'],
      allPlayersDeclareBeforeShieldMovement: true,
      sequence: clone(sequence), input: clone(input)
    }, sequence);
    if (r.status !== 'ok' || !Array.isArray(r.result.declarations) || !r.result.gameState ||
        r.result.playerOrderApplied !== true || r.result.allDeclarationsBeforeMovement !== true ||
        !Array.isArray(r.result.sBackDiscardedShieldIds)) return r.status !== 'ok' ? r : {
      status: 'unsupported', reason: 'S-Trigger/G-Strike/S-Back adapter must confirm active-player-first declarations before shield movement and return S-Back discarded shield ids', sequence: clone(sequence)
    };
    if (r.result.sBackDiscardedShieldIds.some(id => !sequence.actuallyBrokenShieldIds.includes(id)) ||
        new Set(r.result.sBackDiscardedShieldIds).size !== r.result.sBackDiscardedShieldIds.length) {
      return { status: 'unsupported', reason: 'S-Back may only discard a unique actually broken shield card', sequence: clone(sequence) };
    }
    next.sBackDiscardedShieldIds = clone(r.result.sBackDiscardedShieldIds);
    next.preMoveDeclarations = clone(r.result.declarations);
    next.gameState = clone(r.result.gameState);
    if (r.result.triggerQueue) next.triggerQueue = clone(r.result.triggerQueue);
    next.phase = 'moveShieldsToHand';
    return { status: 'advanced', sequence: next };
  }

  if (sequence.phase === 'moveShieldsToHand') {
    const r = invoke(rules, 'moveShieldsToHand', {
      ...base, gameState: clone(sequence.gameState),
      actuallyBrokenShieldIds: sequence.actuallyBrokenShieldIds,
      sBackDiscardedShieldIds: sequence.sBackDiscardedShieldIds || [],
      declarations: clone(sequence.preMoveDeclarations), sequence: clone(sequence)
    }, sequence);
    if (r.status !== 'ok' || !Array.isArray(r.result.movedToHandIds) || !r.result.gameState) return r.status !== 'ok' ? r : {
      status: 'unsupported', reason: 'shield movement adapter must return cards actually moved to hand and updated gameState', sequence: clone(sequence)
    };
    if (r.result.movedToHandIds.some(id => !sequence.actuallyBrokenShieldIds.includes(id) ||
        (sequence.sBackDiscardedShieldIds || []).includes(id)) ||
        new Set(r.result.movedToHandIds).size !== r.result.movedToHandIds.length) {
      return { status: 'unsupported', reason: 'only actually broken shields may move to hand, without duplicates', sequence: clone(sequence) };
    }
    next.movedToHandIds = [...r.result.movedToHandIds];
    next.gameState = clone(r.result.gameState);
    if (r.result.triggerQueue) next.triggerQueue = clone(r.result.triggerQueue);
    next.phase = 'declareSabakiZ';
    return { status: 'advanced', sequence: next };
  }

  if (sequence.phase === 'declareSabakiZ') {
    const r = invoke(rules, 'declareSabakiZ', {
      ...base, gameState: clone(sequence.gameState),
      movedToHandIds: sequence.movedToHandIds,
      playerDeclarationOrder: [sequence.activePlayerId, sequence.defendingPlayerId],
      declarationAfterHandMovement: true, sequence: clone(sequence), input: clone(input)
    }, sequence);
    if (r.status !== 'ok' || !Array.isArray(r.result.declarations) || !r.result.gameState ||
        r.result.playerOrderApplied !== true || r.result.afterHandMovement !== true) return r.status !== 'ok' ? r : {
      status: 'unsupported', reason: 'Sabaki Z declarations must occur after hand movement, active player first', sequence: clone(sequence)
    };
    next.sabakiZDeclarations = clone(r.result.declarations);
    next.gameState = clone(r.result.gameState);
    if (r.result.triggerQueue) next.triggerQueue = clone(r.result.triggerQueue);
    next.phase = 'resolveShieldEffects';
    return { status: 'advanced', sequence: next };
  }

  if (sequence.phase === 'resolveShieldEffects') {
    const r = invoke(rules, 'resolveShieldEffects', {
      ...base, gameState: clone(sequence.gameState),
      declarations: [...sequence.preMoveDeclarations, ...sequence.sabakiZDeclarations],
      requiredRule: '101.4g',
      newlyWaitingShieldEffectsTakePriority: true,
      playerResolutionOrder: [sequence.activePlayerId, sequence.defendingPlayerId],
      activePlayerEffectsBeforeNonActivePlayerEffects: true,
      sequence: clone(sequence)
    }, sequence);
    if (r.status !== 'ok' || r.result.complete !== true || !r.result.gameState ||
        r.result.rule101_4gApplied !== true || r.result.playerResolutionOrderApplied !== true) return r.status !== 'ok' ? r : {
      status: 'unsupported', reason: 'shield-effect resolver must complete with active-player-first order and 101.4g priority for newly waiting shield effects', sequence: clone(sequence)
    };
    next.gameState = clone(r.result.gameState);
    next.shieldEffectsResolved = true;
    next.phase = 'complete';
    next.completed = true;
    return { status: 'complete', sequence: next };
  }

  return { status: 'unsupported', reason: 'unknown shield-break phase: ' + sequence.phase, sequence: clone(sequence) };
}

/**
 * Connects the 509.5/113.6 shield declaration windows and 101.4g resolution
 * to the shared trigger queue. Card-specific eligibility, zone changes and
 * effect execution remain mandatory verified adapters.
 */
function createQueueBackedShieldBreakRules(rules, options = {}) {
  const required = [
    'createShieldBreakEvent', 'getShieldBreakEventSnapshots',
    'createShieldHandMovementEvent', 'getShieldHandMovementSnapshots',
    'collectTriggeredAbilities', 'evaluateDeclaration', 'resolveTriggeredAbility',
    'getPreMoveDeclarations', 'applySBackDiscards', 'getSabakiZDeclarations'
  ];
  if (!rules || required.some(name => typeof rules[name] !== 'function')) {
    return { status: 'unsupported', reason: 'verified shield event, declaration, movement and effect adapters are required' };
  }
  const initialQueue = options.triggerQueue;
  const initialGameState = options.gameState;
  if (!initialQueue || !Array.isArray(initialQueue.pending) ||
      !Array.isArray(initialQueue.declarationCandidates) ||
      !initialGameState || typeof initialGameState !== 'object') {
    return { status: 'unsupported', reason: 'initial triggerQueue and gameState are required' };
  }
  const maxResolutions = Number.isInteger(options.maxResolutions) && options.maxResolutions > 0
    ? options.maxResolutions : 200;

  function queueFrom(sequence) {
    return sequence.triggerQueue ? clone(sequence.triggerQueue) : clone(initialQueue);
  }
  function capture(queue, event, snapshots, priorityMode = 'same') {
    const result = captureTriggeredAbilities(queue, event, snapshots, rules, {
      shieldTriggerPriority: priorityMode
    });
    if (result.status !== 'captured') return {
      status: 'unsupported', reason: result.reason || 'shield event trigger capture was not confirmed'
    };
    return { status: 'ok', triggerQueue: result.queueState };
  }
  function declarationsFor(queue, gameState, controllerId, kind, sequence, input) {
    let request;
    try {
      request = kind === 'preMove'
        ? rules.getPreMoveDeclarations({
            controllerId, gameState: clone(gameState),
            actuallyBrokenShieldIds: clone(sequence.actuallyBrokenShieldIds),
            input: clone(input || {})
          })
        : rules.getSabakiZDeclarations({
            controllerId, gameState: clone(gameState),
            movedToHandIds: clone(sequence.movedToHandIds),
            input: clone(input || {})
          });
    } catch (error) {
      return { status: 'unsupported', reason: 'shield declaration adapter failed: ' + (error && error.message || String(error)) };
    }
    if (!request || request.status !== 'ok' || !Array.isArray(request.selectedIds)) {
      return { status: 'unsupported', reason: 'shield declaration adapter must return verified selectedIds' };
    }
    const declared = declareTriggeredAbilities(queue, {
      controllerId, gameState
    }, request.selectedIds, rules);
    if (declared.status !== 'declared') return {
      status: 'unsupported', reason: declared.reason || 'shield ability declaration was not confirmed'
    };
    const selected = queue.declarationCandidates.filter(item =>
      item.controllerId === controllerId && request.selectedIds.includes(item.id));
    if (selected.some(item => item.resolutionClass !== 'shieldTrigger')) return {
      status: 'unsupported', reason: 'S-Trigger/G-Strike/S-Back/Sabaki Z declarations must be tagged as shieldTrigger for 101.4g ordering'
    };
    let nextGameState = clone(gameState);
    let discarded = [];
    if (kind === 'preMove') {
      let sideEffects;
      try {
        sideEffects = rules.applySBackDiscards({
          controllerId,
          declaredIds: [...request.selectedIds],
          requestedShieldIds: clone(request.sBackDiscardedShieldIds || []),
          actuallyBrokenShieldIds: clone(sequence.actuallyBrokenShieldIds),
          gameState: clone(nextGameState)
        });
      } catch (error) {
        return { status: 'unsupported', reason: 'S-Back discard adapter failed: ' + (error && error.message || String(error)) };
      }
      if (!sideEffects || sideEffects.status !== 'ok' ||
          !Array.isArray(sideEffects.discardedShieldIds) || !sideEffects.gameState ||
          sideEffects.treatedAsDiscardedFromHand !== true) {
        return { status: 'unsupported', reason: 'S-Back discard adapter must confirm the discard is treated as from hand and return actual discarded shield ids and gameState' };
      }
      discarded = sideEffects.discardedShieldIds;
      if (discarded.some(id => !sequence.actuallyBrokenShieldIds.includes(id)) ||
          new Set(discarded).size !== discarded.length ||
          discarded.some(id => !(request.sBackDiscardedShieldIds || []).includes(id))) {
        return { status: 'unsupported', reason: 'S-Back may discard only selected, actually broken shield cards' };
      }
      nextGameState = clone(sideEffects.gameState);
    }
    return {
      status: 'ok', queueState: declared.queueState, gameState: nextGameState,
      declarations: request.selectedIds.map(id => ({ id, controllerId })),
      discardedShieldIds: discarded
    };
  }

  function resolveAll(queueInput, gameStateInput, activePlayerId, defendingPlayerId) {
    let queue = clone(queueInput);
    let gameState = clone(gameStateInput);
    let resolvedCount = 0;
    while (resolvedCount < maxResolutions) {
      // 101.4g: always exhaust the newest waiting shield-trigger layer before
      // older shield-trigger effects; ordinary triggers wait until the
      // shield-trigger queue is empty.
      let result = resolveNextTriggeredAbility(queue, {
        playerIds: [activePlayerId, defendingPlayerId],
        activePlayerId, gameState, resolutionClass: 'shieldTrigger'
      }, rules);
      if (['empty-for-class', 'empty'].includes(result.status)) {
        result = resolveNextTriggeredAbility(queue, {
          playerIds: [activePlayerId, defendingPlayerId],
          activePlayerId, gameState, resolutionClass: 'normal'
        }, rules);
      }
      if (['empty-for-class', 'empty'].includes(result.status)) {
        return { status: 'ok', queueState: queue, gameState };
      }
      if (!['resolved', 'no-op'].includes(result.status)) return {
        status: 'unsupported', reason: result.reason || 'shield effect resolution could not continue'
      };
      queue = result.queueState;
      gameState = result.gameState;
      resolvedCount += 1;
      for (const emitted of result.triggerEvents || []) {
        if (!emitted || !emitted.event || !emitted.snapshots) return {
          status: 'unsupported', reason: 'shield effect resolver must report actual events with before/after snapshots'
        };
        const captured = capture(
          queue, emitted.event, emitted.snapshots,
          result.resolutionClass === 'shieldTrigger' ? 'next' : 'same'
        );
        if (captured.status !== 'ok') return captured;
        queue = captured.triggerQueue;
      }
      if (queue.declarationCandidates.length) return {
        status: 'unsupported', reason: 'a new declaration-required ability appeared during shield-effect resolution without a verified declaration window'
      };
    }
    return { status: 'unsupported', reason: 'shield-effect resolution safety limit reached' };
  }

  return {
    selectBreaker(args) {
      return typeof rules.selectBreaker === 'function'
        ? rules.selectBreaker(args)
        : { status: 'unsupported', reason: 'verified breaker selection adapter is required' };
    },
    selectShields(args) {
      return typeof rules.selectShields === 'function'
        ? rules.selectShields(args)
        : { status: 'unsupported', reason: 'verified shield selection adapter is required' };
    },
    resolvePreBreakEffects(args) {
      return typeof rules.resolvePreBreakEffects === 'function'
        ? rules.resolvePreBreakEffects(args)
        : { status: 'unsupported', reason: 'verified pre-break effect adapter is required' };
    },
    breakSelectedShields(args) {
      let result;
      try {
        result = rules.breakSelectedShields && rules.breakSelectedShields(args);
      } catch (error) {
        return { status: 'unsupported', reason: 'shield break adapter failed: ' + (error && error.message || String(error)) };
      }
      if (!result || result.status !== 'ok' || !result.gameState) return result || {
        status: 'unsupported', reason: 'verified shield break adapter is required'
      };
      let event, snapshots;
      try {
        event = rules.createShieldBreakEvent({
          ...args, actuallyBrokenShieldIds: clone(result.actuallyBrokenShieldIds),
          gameState: clone(result.gameState)
        });
        snapshots = event && rules.getShieldBreakEventSnapshots({
          event: clone(event), gameState: clone(result.gameState)
        });
      } catch (error) {
        return { status: 'unsupported', reason: 'shield-break event snapshot adapter failed: ' + (error && error.message || String(error)) };
      }
      if (!event || !snapshots) return {
        status: 'unsupported', reason: 'actual shield-break event and before/after snapshots are required'
      };
      const captured = capture(queueFrom(args.sequence || {}), event, snapshots);
      if (captured.status !== 'ok') return captured;
      return { ...result, triggerQueue: captured.triggerQueue, shieldBreakEvent: event };
    },
    declarePreMoveShieldAbilities(args) {
      let queue = queueFrom(args.sequence || {});
      let gameState = clone(args.gameState);
      const declarations = [];
      const discarded = [];
      for (const controllerId of args.playerDeclarationOrder) {
        const result = declarationsFor(queue, gameState, controllerId, 'preMove', args.sequence, args.input);
        if (result.status !== 'ok') return result;
        queue = result.queueState;
        gameState = result.gameState;
        declarations.push(...result.declarations);
        discarded.push(...result.discardedShieldIds);
      }
      return {
        status: 'ok', declarations, sBackDiscardedShieldIds: discarded,
        playerOrderApplied: true, allDeclarationsBeforeMovement: true,
        gameState, triggerQueue: queue
      };
    },
    moveShieldsToHand(args) {
      let result;
      try {
        result = rules.moveShieldsToHand && rules.moveShieldsToHand(args);
      } catch (error) {
        return { status: 'unsupported', reason: 'shield hand movement adapter failed: ' + (error && error.message || String(error)) };
      }
      if (!result || result.status !== 'ok' || !result.gameState) return result || {
        status: 'unsupported', reason: 'verified shield hand movement adapter is required'
      };
      let event, snapshots;
      try {
        event = rules.createShieldHandMovementEvent({
          ...args, movedToHandIds: clone(result.movedToHandIds),
          gameState: clone(result.gameState)
        });
        snapshots = event && rules.getShieldHandMovementSnapshots({
          event: clone(event), gameState: clone(result.gameState)
        });
      } catch (error) {
        return { status: 'unsupported', reason: 'shield hand-movement snapshot adapter failed: ' + (error && error.message || String(error)) };
      }
      if (!event || !snapshots) return {
        status: 'unsupported', reason: 'actual shield hand-movement event and snapshots are required'
      };
      const captured = capture(queueFrom(args.sequence || {}), event, snapshots);
      if (captured.status !== 'ok') return captured;
      return { ...result, triggerQueue: captured.triggerQueue, shieldHandMovementEvent: event };
    },
    declareSabakiZ(args) {
      let queue = queueFrom(args.sequence || {});
      let gameState = clone(args.gameState);
      const declarations = [];
      for (const controllerId of args.playerDeclarationOrder) {
        const result = declarationsFor(queue, gameState, controllerId, 'sabakiZ', args.sequence, args.input);
        if (result.status !== 'ok') return result;
        queue = result.queueState;
        gameState = result.gameState;
        declarations.push(...result.declarations);
      }
      return {
        status: 'ok', declarations, playerOrderApplied: true,
        afterHandMovement: true, gameState, triggerQueue: queue
      };
    },
    resolveShieldEffects(args) {
      const resolved = resolveAll(
        queueFrom(args.sequence || {}), args.gameState,
        args.activePlayerId, args.defendingPlayerId
      );
      return resolved.status === 'ok'
        ? { status: 'ok', complete: true, rule101_4gApplied: true,
            playerResolutionOrderApplied: true,
            gameState: resolved.gameState, triggerQueue: resolved.queueState }
        : resolved;
    }
  };
}

const api = { createShieldBreakSequence, advanceShieldBreakSequence, createQueueBackedShieldBreakRules };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAIShieldBreak = api;
