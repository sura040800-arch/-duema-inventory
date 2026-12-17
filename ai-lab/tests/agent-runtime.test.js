'use strict';

const assert = require('node:assert/strict');
const { createRuleBoundAgent } = require('../ai/agent-runtime');
const { CURRENT_RULE_VERSION } = require('../ai/rule-guard');

const fingerprint = 'integrated-state-1';
const engineVersion = 'verified-adapter-test-2';
function evidence(actionId, section = '100.2') {
  return {
    actionId, ruleVersion: CURRENT_RULE_VERSION, status: 'verified',
    sections: [section],
    officialSources: ['https://dm.takaratomy.co.jp/img/dm_rule_20261106.pdf'],
    implementationStatus: 'implemented', testStatus: 'passed', edgeCasesStatus: 'passed'
  };
}
const state = { rulesVersion: CURRENT_RULE_VERSION, step: 'main' };
const agent = createRuleBoundAgent({
  discoverRequiredDomains: () => ({
    status: 'verified', ruleVersion: CURRENT_RULE_VERSION,
    stateFingerprint: fingerprint, requiredDomains: ['deck-play'],
    coverageEvidence: evidence('required-domain-discovery', '500.1')
  }),
  domainEvaluators: {
    'deck-play': () => ({
      status: 'verified', completeness: 'complete',
      ruleVersion: CURRENT_RULE_VERSION, stateFingerprint: fingerprint,
      rulesEngineVersion: engineVersion,
      coverageEvidence: evidence('domain:deck-play'),
      actions: [{
        id: 'verified-play',
        legality: 'legal',
        action: { type: 'play', cardId: 'card-1' },
        ruleEvidence: evidence('verified-play', '100.2')
      }]
    })
  },
  rulesEngineVersion: engineVersion,
  scoreLegalActions: ({ legalActions }) => legalActions[0].id
});
const selected = agent.decide({
  profileId: 'developer', state, playerId: 'A', stateFingerprint: fingerprint
});
assert.equal(selected.status, 'selected');
assert.equal(selected.selectedActionId, 'verified-play');
assert.equal(selected.ruleVersion, CURRENT_RULE_VERSION);

const unsupportedAgent = createRuleBoundAgent({
  discoverRequiredDomains: () => ({
    status: 'verified', ruleVersion: CURRENT_RULE_VERSION,
    stateFingerprint: fingerprint, requiredDomains: ['attack'],
    coverageEvidence: evidence('required-domain-discovery', '500.1')
  }),
  domainEvaluators: {},
  rulesEngineVersion: engineVersion,
  scoreLegalActions: () => { throw new Error('strategy must not run'); }
});
const stopped = unsupportedAgent.decide({
  profileId: 'counter', state, playerId: 'A', stateFingerprint: fingerprint
});
assert.equal(stopped.status, 'unsupported');
assert.equal(stopped.selectedAction, null);
console.log('AI rule-bound agent runtime tests: OK');
