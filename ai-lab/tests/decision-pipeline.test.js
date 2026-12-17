'use strict';

const assert = require('node:assert/strict');
const { createDecisionPipeline } = require('../ai/decision-pipeline');
const { CURRENT_RULE_VERSION } = require('../ai/rule-guard');

const state = { rulesVersion: CURRENT_RULE_VERSION, turn: 3 };
const stateFingerprint = 'sha256:state-3';
const evidence = actionId => ({
  actionId,
  ruleVersion: CURRENT_RULE_VERSION,
  status: 'verified',
  sections: ['100.2'],
  officialSources: ['https://dm.takaratomy.co.jp/img/dm_rule_20261106.pdf'],
  implementationStatus: 'implemented',
  testStatus: 'passed',
  edgeCasesStatus: 'passed'
});
const candidates = [
  { id: 'play-a', legality: 'legal', action: { type: 'play', cardId: 'a' }, ruleEvidence: evidence('play-a') },
  { id: 'attack-b', legality: 'legal', action: { type: 'attack', cardId: 'b' }, ruleEvidence: evidence('attack-b') }
];

function evaluator(actions = candidates, overrides = {}) {
  return () => ({
    status: 'verified',
    ruleVersion: CURRENT_RULE_VERSION,
    stateFingerprint,
    rulesEngineVersion: 'test-engine-1',
    actions,
    ...overrides
  });
}
function scorer(actionId = 'play-a') {
  return () => actionId;
}

{
  let seen = null;
  const decide = createDecisionPipeline({
    evaluateLegalActions: evaluator(),
    scoreLegalActions: input => {
      seen = input.legalActions.map(item => item.id);
      return 'attack-b';
    }
  });
  const result = decide({ profileId: 'developer', state, playerId: 'A', stateFingerprint });
  assert.equal(result.status, 'selected');
  assert.equal(result.selectedActionId, 'attack-b');
  assert.deepEqual(seen, ['play-a', 'attack-b']);
}

{
  let scorerCalled = false;
  const invalid = { ...candidates[1], ruleEvidence: { ...evidence('attack-b'), testStatus: 'pending' } };
  const decide = createDecisionPipeline({
    evaluateLegalActions: evaluator([candidates[0], invalid]),
    scoreLegalActions: input => {
      scorerCalled = true;
      assert.deepEqual(input.legalActions.map(item => item.id), ['play-a']);
      return 'play-a';
    }
  });
  const result = decide({ profileId: 'counter', state, playerId: 'A', stateFingerprint });
  assert.equal(result.status, 'selected');
  assert.equal(scorerCalled, true);
  assert.deepEqual(result.rejectedActions.map(item => item.actionId), ['attack-b']);
}

{
  let scorerCalled = false;
  const decide = createDecisionPipeline({
    evaluateLegalActions: evaluator([], { status: 'unsupported' }),
    scoreLegalActions: () => { scorerCalled = true; return 'play-a'; }
  });
  const result = decide({ profileId: 'free', state, playerId: 'A', stateFingerprint });
  assert.equal(result.status, 'unsupported');
  assert.equal(scorerCalled, false);
}

{
  const decide = createDecisionPipeline({
    evaluateLegalActions: evaluator(),
    scoreLegalActions: () => 'invented-action'
  });
  const result = decide({ profileId: 'developer', state, playerId: 'A', stateFingerprint });
  assert.equal(result.status, 'unsupported');
}

{
  const decide = createDecisionPipeline({
    evaluateLegalActions: evaluator(),
    scoreLegalActions: scorer()
  });
  const result = decide({ profileId: 'developer', state: { ...state, rulesVersion: '1.53' }, playerId: 'A', stateFingerprint });
  assert.equal(result.status, 'unsupported');
}

{
  const decide = createDecisionPipeline({
    evaluateLegalActions: evaluator(),
    scoreLegalActions: scorer()
  });
  const result = decide({ profileId: 'unknown', state, playerId: 'A', stateFingerprint });
  assert.equal(result.status, 'unsupported');
}

{
  const duplicate = [candidates[0], { ...candidates[1], id: candidates[0].id }];
  const decide = createDecisionPipeline({
    evaluateLegalActions: evaluator(duplicate),
    scoreLegalActions: scorer()
  });
  const result = decide({ profileId: 'developer', state, playerId: 'A', stateFingerprint });
  assert.equal(result.status, 'unsupported');
}

assert.throws(() => createDecisionPipeline({ evaluateLegalActions: evaluator() }));
console.log('AI official decision pipeline tests: OK');
