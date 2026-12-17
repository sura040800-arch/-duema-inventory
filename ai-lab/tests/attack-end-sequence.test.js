'use strict';
const assert = require('node:assert/strict');
const { createAttackEndSequence, advanceAttackEndSequence } = require('../engine/attack-end-sequence.js');
const start = createAttackEndSequence({
  attackId: 'atk-end-1', activePlayerId: 'A', nonActivePlayerId: 'B',
  gameState: { attackBuff: true, blockBuff: true }
});
assert.equal(start.status, 'ok');
const order = [];
const rules = {
  captureAttackEndTriggers: () => { order.push('capture'); return { status: 'ok', triggerIds: ['end-a', 'end-b'] }; },
  resolveAttackEndTriggers: ({ activePlayerFirst }) => {
    order.push('resolve'); assert.equal(activePlayerFirst, true);
    return { status: 'ok', complete: true, gameState: { attackBuff: true, blockBuff: true } };
  },
  expireAttackAndBlockEffects: ({ expireAfterAttackEndTriggers }) => {
    order.push('expire'); assert.equal(expireAfterAttackEndTriggers, true);
    return { status: 'ok', gameState: { attackBuff: false, blockBuff: false }, attackEffectsExpired: true, blockEffectsExpired: true };
  }
};
let seq = start.sequence;
for (let i = 0; i < 3; i++) {
  const r = advanceAttackEndSequence(seq, rules);
  assert.ok(['advanced', 'complete'].includes(r.status)); seq = r.sequence;
}
assert.equal(seq.completed, true);
assert.deepEqual(order, ['capture', 'resolve', 'expire']);
assert.equal(seq.gameState.attackBuff, false);
assert.equal(seq.gameState.blockBuff, false);
assert.equal(advanceAttackEndSequence(start.sequence, {}).status, 'unsupported');
process.stdout.write('AI Lab attack end tests: OK\\n');
