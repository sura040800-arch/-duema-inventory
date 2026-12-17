'use strict';

// Shared safety boundary for every AI profile. Strategy may rank legal actions,
// but it may never invent rulings or admit unverified games into learning.
const CURRENT_RULE_VERSION = '1.54';
const OFFICIAL_RULES_URL = 'https://dm.takaratomy.co.jp/img/dm_rule_20261106.pdf';
const OFFICIAL_RULES_INDEX_URL = 'https://dm.takaratomy.co.jp/rule/rulechange/';

function deny(reason, details = {}) {
  return { allowed: false, status: 'unsupported', reason, details };
}

function isOfficialSourceUrl(value) {
  if (typeof value !== 'string' || !value) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' &&
      parsed.hostname === 'dm.takaratomy.co.jp' &&
      !parsed.username && !parsed.password &&
      !parsed.port;
  } catch (_) {
    return false;
  }
}

function authorizeDecision({ evidence, actionId = null } = {}) {
  if (!evidence || typeof evidence !== 'object') {
    return deny('official rule evidence is required', { actionId });
  }
  if (evidence.ruleVersion !== CURRENT_RULE_VERSION) {
    return deny('rule evidence version does not match the active official rules', {
      actionId, expectedRuleVersion: CURRENT_RULE_VERSION,
      actualRuleVersion: evidence.ruleVersion || null
    });
  }
  if (evidence.status !== 'verified') {
    return deny('the relevant rule interaction has not passed verification', {
      actionId, evidenceStatus: evidence.status || 'missing'
    });
  }
  if (!Array.isArray(evidence.sections) || evidence.sections.length === 0) {
    return deny('verified rule section references are required', { actionId });
  }
  if (!Array.isArray(evidence.officialSources) || evidence.officialSources.length === 0 ||
      evidence.officialSources.some(source => !isOfficialSourceUrl(source))) {
    return deny('every rule source must be a valid HTTPS URL on the official Takara Tomy Duel Masters domain', {
      actionId,
      officialSources: Array.isArray(evidence.officialSources) ? evidence.officialSources : null
    });
  }
  if (evidence.implementationStatus !== 'implemented' ||
      evidence.testStatus !== 'passed' ||
      evidence.edgeCasesStatus !== 'passed') {
    return deny('implementation, normal tests, and edge-case tests must all pass', {
      actionId,
      implementationStatus: evidence.implementationStatus || 'missing',
      testStatus: evidence.testStatus || 'missing',
      edgeCasesStatus: evidence.edgeCasesStatus || 'missing'
    });
  }
  return {
    allowed: true, status: 'verified', actionId,
    ruleVersion: CURRENT_RULE_VERSION,
    sections: [...evidence.sections],
    officialSources: [...evidence.officialSources]
  };
}

function authorizeLearningSample({ gameResult, actionEvidence } = {}) {
  if (!gameResult || gameResult.status !== 'completed') {
    return deny('only completed, supported games can enter learning');
  }
  if (gameResult.ruleVersion !== CURRENT_RULE_VERSION) {
    return deny('game result uses a different or missing official rule version', {
      expectedRuleVersion: CURRENT_RULE_VERSION,
      actualRuleVersion: gameResult.ruleVersion || null
    });
  }
  if (gameResult.unsupported === true || gameResult.hasUnverifiedInteraction === true) {
    return deny('games containing unsupported or unverified interactions cannot be learned from');
  }
  if (!Array.isArray(actionEvidence) || actionEvidence.length === 0) {
    return deny('per-action official rule evidence is required');
  }
  const checks = actionEvidence.map((evidence, index) =>
    authorizeDecision({ evidence, actionId: evidence && evidence.actionId || String(index) })
  );
  const rejected = checks.filter(check => !check.allowed);
  if (rejected.length) {
    return deny('one or more game actions failed official rule verification', {
      rejectedActions: rejected
    });
  }
  return {
    allowed: true, status: 'verified',
    ruleVersion: CURRENT_RULE_VERSION,
    verifiedActionCount: checks.length
  };
}

const api = {
  CURRENT_RULE_VERSION,
  OFFICIAL_RULES_URL,
  OFFICIAL_RULES_INDEX_URL,
  isOfficialSourceUrl,
  authorizeDecision,
  authorizeLearningSample
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAIRuleGuard = api;
