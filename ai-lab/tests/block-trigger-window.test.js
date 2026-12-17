'use strict';
const assert = require('node:assert/strict');
const { createBlockTriggerWindow, advanceBlockTriggerWindow } = require('../engine/block-trigger-window.js');

const start = createBlockTriggerWindow({
  attackId: 'atk-block-trigger', activePlayerId: 'A', nonActivePlayerId: 'B',
  triggerQueue: { pending: [], declarationCandidates: [] },
  gameState: { stage: 'block-declared' }
});
assert.equal(start.status, 'ok');
const order = [];
const rules = {
  captureBlockTriggers: ({ triggerQueue }) => {
    order.push('capture');
    return { status: 'ok', triggerQueue: { ...triggerQueue, pending: [{ id: 'auto-A', controllerId: 'A' }, { id: 'auto-B', controllerId: 'B' }] }, gameState: { stage: 'captured' } };
  },
  declareBlockTriggers: ({ controllerId, declarationPhase, triggerQueue }) => {
    order.push('declare-' + controllerId);
    assert.equal(declarationPhase, controllerId === 'A' ? 'declareActivePlayerTriggers' : 'declareNonActivePlayerTriggers');
    return { status: 'ok', triggerQueue: { ...triggerQueue, declaredFor: controllerId }, gameState: { stage: 'declared-' + controllerId } };
  },
  resolveBlockTriggers: ({ onlyControllerId, activePlayerPriority, recheckNewTriggersAfterEachResolution, triggerQueue }) => {
    order.push(onlyControllerId ? 'resolve-' + onlyControllerId : 'resolve-all');
    assert.equal(activePlayerPriority, true);
    assert.equal(recheckNewTriggersAfterEachResolution, true);
    return { status: 'ok', complete: true, triggerQueue, gameState: { stage: onlyControllerId ? 'active-resolved' : 'all-resolved' } };
  }
};
let window = start.window;
for (let i = 0; i < 5; i++) {
  const result = advanceBlockTriggerWindow(window, rules);
  assert.ok(['advanced', 'complete'].includes(result.status));
  window = result.window;
}
assert.equal(window.completed, true);
assert.deepEqual(order, ['capture', 'declare-A', 'resolve-A', 'declare-B', 'resolve-all']);

const missing = advanceBlockTriggerWindow(start.window, {});
assert.equal(missing.status, 'unsupported');
assert.equal(missing.window.phase, 'captureBlockTriggers');

process.stdout.write('AI Lab block trigger window tests: OK\\n');
