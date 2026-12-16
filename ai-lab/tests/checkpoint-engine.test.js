'use strict';

const assert = require('node:assert/strict');
const { stabilizeState } = require('../engine/checkpoint-engine.js');

function makeRules(log) {
  return {
    recalculateContinuousEffects: state => ({ status: 'ok', state }),
    collectStaticActions: state => {
      const actions = [];
      const smax = state.battle.filter(card => card.isSmax === true);
      if (smax.length > 1) {
        for (const card of smax.slice(1)) actions.push({ id: 'smax-return-' + card.id, controllerId: card.controllerId, kind: 'return-smax' });
      }
      return actions;
    },
    applyStaticAction: (state, action) => {
      const id = action.id.replace('smax-return-', '');
      const index = state.battle.findIndex(card => card.id === id);
      if (index < 0) return { status: 'failed' };
      const [card] = state.battle.splice(index, 1);
      state.players.find(player => player.id === card.controllerId).hand.push(card.id);
      log.push('static:' + card.id);
      return { status: 'applied', state };
    },
    collectStateBasedActions: state => {
      const actions = [];
      for (const card of state.battle) {
        if (card.power <= 0) actions.push({ id: 'zero-power-' + card.id, kind: 'destroy', cardId: card.id });
      }
      return actions;
    },
    applyStateBasedBatch: (state, actions) => {
      log.push('sba-batch:' + actions.map(action => action.cardId).join(','));
      const ids = new Set(actions.map(action => action.cardId));
      const removed = state.battle.filter(card => ids.has(card.id));
      state.battle = state.battle.filter(card => !ids.has(card.id));
      for (const card of removed) state.players.find(player => player.id === card.controllerId).graveyard.push(card.id);
      return { status: 'applied', state };
    }
  };
}

const initial = {
  activePlayerId: 'A',
  players: [{ id: 'A', hand: [], graveyard: [] }, { id: 'B', hand: [], graveyard: [] }],
  battle: [
    { id: 'smax-1', controllerId: 'A', isSmax: true, power: 5000 },
    { id: 'smax-2', controllerId: 'A', isSmax: true, power: 0 },
    { id: 'zero-1', controllerId: 'B', isSmax: false, power: 0 },
    { id: 'zero-2', controllerId: 'B', isSmax: false, power: -1000 }
  ]
};
const log = [];
const result = stabilizeState(initial, makeRules(log));
assert.equal(result.status, 'stable');
assert.deepEqual(log, ['static:smax-2', 'sba-batch:zero-1,zero-2']);
assert.deepEqual(result.state.players[0].hand, ['smax-2']);
assert.deepEqual(result.state.players[1].graveyard, ['zero-1', 'zero-2']);
assert.equal(result.staticActionsApplied, 1);
assert.equal(result.stateBasedBatchesApplied, 1);
assert.equal(initial.battle.length, 4, 'input state must not be mutated');

const missing = stabilizeState(initial, {});
assert.equal(missing.status, 'unsupported', 'missing official adapters must fail closed');

const noProgressRules = makeRules([]);
noProgressRules.collectStaticActions = () => [{ id: 'loop', controllerId: 'A' }];
noProgressRules.applyStaticAction = state => ({ status: 'applied', state });
assert.equal(stabilizeState(initial, noProgressRules).status, 'unsupported');

const choiceRules = makeRules([]);
choiceRules.collectStaticActions = () => [
  { id: 'a1', controllerId: 'A' }, { id: 'a2', controllerId: 'A' }
];
assert.equal(stabilizeState(initial, choiceRules).status, 'choice-required');

// A persistent static condition may generate the same one-shot effect again
// after its first instance is replaced. Re-evaluate before state-based checks.
const repeatedLog = [];
const repeatedState = {
  activePlayerId: 'A',
  players: [{ id: 'A', hand: [], graveyard: [] }, { id: 'B', hand: [], graveyard: [] }],
  battle: [], shieldsA: 10, replacementAvailable: true, winnerId: null
};
const repeatedRules = {
  recalculateContinuousEffects: state => ({ status: 'ok', state }),
  collectStaticActions: state => state.shieldsA >= 10 && state.winnerId === null
    ? [{ id: 'alternate-win', controllerId: 'A', kind: 'win' }] : [],
  applyStaticAction: state => {
    if (state.replacementAvailable) {
      state.replacementAvailable = false;
      repeatedLog.push('win-replaced');
    } else {
      state.winnerId = 'A';
      repeatedLog.push('win-resolved');
    }
    return { status: 'applied', state };
  },
  collectStateBasedActions: state => state.winnerId === null ? [] : [{ id: 'would-check-loss', kind: 'loss-check' }],
  applyStateBasedBatch: state => ({ status: 'applied', state })
};
const repeated = stabilizeState(repeatedState, repeatedRules);
assert.equal(repeated.status, 'stable');
assert.deepEqual(repeatedLog, ['win-replaced', 'win-resolved']);
assert.equal(repeated.state.winnerId, 'A');
assert.equal(repeated.stateBasedBatchesApplied, 0, 'win is resolved before a subsequent loss check');
process.stdout.write('AI Lab checkpoint-engine tests: OK\\n');