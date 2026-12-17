'use strict';
const assert = require('node:assert/strict');
const {
  CURRENT_RULE_VERSION,
  authorizeDecision,
  authorizeLearningSample
} = require('../ai/rule-guard');

const verified = {
  ruleVersion: CURRENT_RULE_VERSION,
  status: 'verified',
  sections: ['608.4', '608.5'],
  officialSources: [
    'https://dm.takaratomy.co.jp/img/dm_rule_20261106.pdf',
    'https://dm.takaratomy.co.jp/rule/rulechange/316688/',
    'https://dm.takaratomy.co.jp/rule/qa/49544/'
  ],
  implementationStatus: 'implemented',
  testStatus: 'passed',
  edgeCasesStatus: 'passed',
  actionId: 'ability-ignore-loop'
};

assert.equal(authorizeDecision({ evidence: verified }).allowed, true);
assert.equal(authorizeDecision({ evidence: null }).allowed, false);
assert.equal(authorizeDecision({ evidence: { ...verified, status: 'unverified' } }).allowed, false);
assert.equal(authorizeDecision({ evidence: { ...verified, ruleVersion: '1.53' } }).allowed, false);
assert.equal(authorizeDecision({ evidence: { ...verified, officialSources: [] } }).allowed, false);
assert.equal(authorizeDecision({ evidence: { ...verified, edgeCasesStatus: 'pending' } }).allowed, false);

const gameResult = { status: 'completed', ruleVersion: CURRENT_RULE_VERSION };
assert.equal(authorizeLearningSample({ gameResult, actionEvidence: [verified] }).allowed, true);
assert.equal(authorizeLearningSample({
  gameResult: { ...gameResult, unsupported: true }, actionEvidence: [verified]
}).allowed, false);
assert.equal(authorizeLearningSample({
  gameResult, actionEvidence: [{ ...verified, testStatus: 'pending' }]
}).allowed, false);
assert.equal(authorizeLearningSample({
  gameResult: { status: 'completed' }, actionEvidence: [verified]
}).allowed, false);

console.log('AI Lab official rule guard tests: OK');
