'use strict';

const assert = require('node:assert/strict');
const { createBattleSequence, advanceBattleSequence } = require('../engine/battle-sequence.js');

const start = createBattleSequence({
  attackId: 'atk-battle-1', activePlayerId: 'A',
  attackerId: 'creature-A', defenderId: 'creature-B'
});
assert.equal(start.status, 'ok');

const order = [];
const rules = {
  captureBattleStartTriggers: () => { order.push('capture-start'); return { status: 'ok', triggerIds: ['start-1'] }; },
  resolvePendingTriggers: ({ stage, gameState }) => {
    order.push('resolve-' + stage);
    return { status: 'ok', complete: true, gameState: { ...(gameState || {}), stage } };
  },
  inspectCombatants: () => { order.push('inspect'); return { status: 'ok', attackerPresent: true, defenderPresent: true }; },
  compareBattle: () => { order.push('compare'); return { status: 'ok', winners: 'attacker', losers: ['creature-B'] }; },
  applyBattleLosses: () => { order.push('apply-losses'); return { status: 'ok', gameState: { defenderDestroyed: true } }; },
  captureBattleResultTriggers: () => { order.push('capture-result'); return { status: 'ok', triggerIds: ['result-1'] }; }
};
let seq = start.sequence;
for (let i = 0; i < 7; i++) {
  const result = advanceBattleSequence(seq, rules);
  assert.ok(['advanced', 'complete'].includes(result.status));
  seq = result.sequence;
}
assert.equal(seq.completed, true);
assert.deepEqual(order, [
  'capture-start', 'resolve-battleStart', 'inspect', 'compare',
  'apply-losses', 'capture-result', 'resolve-battleResult'
]);

const missing = advanceBattleSequence(start.sequence, {});
assert.equal(missing.status, 'unsupported');
assert.equal(missing.sequence.phase, 'captureBattleStartTriggers');

const absent = createBattleSequence({
  attackId: 'atk-battle-2', activePlayerId: 'A',
  attackerId: 'creature-A', defenderId: 'creature-B'
}).sequence;
const noBattle = {
  captureBattleStartTriggers: () => ({ status: 'ok', triggerIds: [] }),
  resolvePendingTriggers: () => ({ status: 'ok', complete: true, gameState: {} }),
  inspectCombatants: () => ({ status: 'ok', attackerPresent: false, defenderPresent: true })
};
let n = absent;
for (let i = 0; i < 3; i++) n = advanceBattleSequence(n, noBattle).sequence;
assert.equal(n.completed, true);
assert.equal(n.battleResult.occurred, false, 'battle does not happen if either combatant is gone after start triggers');

process.stdout.write('AI Lab battle sequence tests: OK\\n');
