'use strict';

const assert = require('node:assert/strict');
const { createLegalActionEvaluator } = require('../engine/legal-action-engine');
const { CURRENT_RULE_VERSION } = require('../ai/rule-guard');

const fingerprint = 'state-fingerprint-001';
const engineVersion = 'dm-rules-adapter-test-1';
function evidence(actionId, section = '100.2') {
  return {
    actionId,
    ruleVersion: CURRENT_RULE_VERSION,
    status: 'verified',
    sections: [section],
    officialSources: ['https://dm.takaratomy.co.jp/img/dm_rule_20261106.pdf'],
    implementationStatus: 'implemented',
    testStatus: 'passed',
    edgeCasesStatus: 'passed'
  };
}
function discovery(domains = ['deck-play', 'attack']) {
  return {
    status: 'verified',
    ruleVersion: CURRENT_RULE_VERSION,
    stateFingerprint: fingerprint,
    requiredDomains: domains,
    coverageEvidence: evidence('required-domain-discovery', '500.1')
  };
}
function domainResult(domain, actions = []) {
  return {
    status: 'verified',
    completeness: 'complete',
    ruleVersion: CURRENT_RULE_VERSION,
    stateFingerprint: fingerprint,
    rulesEngineVersion: engineVersion,
    coverageEvidence: evidence('domain:' + domain, '100.2'),
    actions
  };
}
const state = { rulesVersion: CURRENT_RULE_VERSION, step: 'main' };
const playerId = 'A';

{
  const evaluators = {
    'deck-play': () => domainResult('deck-play', [{
      id: 'play-1', legality: 'legal', action: { type: 'play', cardId: 'c1' },
      ruleEvidence: evidence('play-1', '100.2')
    }]),
    attack: () => domainResult('attack', [{
      id: 'attack-1', legality: 'legal', action: { type: 'attack', attackerId: 'c2' },
      ruleEvidence: evidence('attack-1', '506.1')
    }])
  };
  const evaluate = createLegalActionEvaluator({
    discoverRequiredDomains: () => discovery(),
    domainEvaluators: evaluators,
    rulesEngineVersion: engineVersion
  });
  const result = evaluate({ state, playerId, stateFingerprint: fingerprint, ruleVersion: CURRENT_RULE_VERSION });
  assert.equal(result.status, 'verified');
  assert.deepEqual(result.actions.map(item => item.id), ['play-1', 'attack-1']);
  assert.equal(result.domainAudit.length, 2);
}

{
  let attackCalled = false;
  const evaluate = createLegalActionEvaluator({
    discoverRequiredDomains: () => discovery(['deck-play', 'attack']),
    domainEvaluators: {
      'deck-play': () => domainResult('deck-play', []),
      attack: () => { attackCalled = true; return domainResult('attack', []); }
    },
    rulesEngineVersion: engineVersion
  });
  const result = evaluate({ state, playerId, stateFingerprint: fingerprint, ruleVersion: CURRENT_RULE_VERSION });
  assert.equal(result.status, 'unsupported');
  assert.equal(attackCalled, false);
}

{
  const evaluate = createLegalActionEvaluator({
    discoverRequiredDomains: () => discovery(['shield-break']),
    domainEvaluators: {},
    rulesEngineVersion: engineVersion
  });
  assert.equal(evaluate({ state, playerId, stateFingerprint: fingerprint, ruleVersion: CURRENT_RULE_VERSION }).status, 'unsupported');
}

{
  const evaluate = createLegalActionEvaluator({
    discoverRequiredDomains: () => ({ ...discovery(), stateFingerprint: 'wrong' }),
    domainEvaluators: {
      'deck-play': () => domainResult('deck-play', []),
      attack: () => domainResult('attack', [])
    },
    rulesEngineVersion: engineVersion
  });
  assert.equal(evaluate({ state, playerId, stateFingerprint: fingerprint, ruleVersion: CURRENT_RULE_VERSION }).status, 'unsupported');
}

{
  const evaluate = createLegalActionEvaluator({
    discoverRequiredDomains: () => discovery(['deck-play']),
    domainEvaluators: {
      'deck-play': () => ({ ...domainResult('deck-play', []), completeness: 'partial' })
    },
    rulesEngineVersion: engineVersion
  });
  assert.equal(evaluate({ state, playerId, stateFingerprint: fingerprint, ruleVersion: CURRENT_RULE_VERSION }).status, 'unsupported');
}

{
  const evaluate = createLegalActionEvaluator({
    discoverRequiredDomains: () => discovery(['deck-play']),
    domainEvaluators: {
      'deck-play': () => domainResult('deck-play', [{
        id: 'bad-action', legality: 'legal', action: { type: 'play' },
        ruleEvidence: { ...evidence('bad-action'), testStatus: 'pending' }
      }])
    },
    rulesEngineVersion: engineVersion
  });
  assert.equal(evaluate({ state, playerId, stateFingerprint: fingerprint, ruleVersion: CURRENT_RULE_VERSION }).status, 'unsupported');
}

{
  const evaluate = createLegalActionEvaluator({
    discoverRequiredDomains: () => discovery(['deck-play', 'deck-play']),
    domainEvaluators: {
      'deck-play': () => domainResult('deck-play', [])
    },
    rulesEngineVersion: engineVersion
  });
  assert.equal(evaluate({ state, playerId, stateFingerprint: fingerprint, ruleVersion: CURRENT_RULE_VERSION }).status, 'unsupported');
}

assert.throws(() => createLegalActionEvaluator({
  discoverRequiredDomains: () => discovery(), domainEvaluators: {}
}));
console.log('AI legal-action engine aggregation tests: OK');
