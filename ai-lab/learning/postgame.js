'use strict';

/**
 * Evidence-first post-game analysis primitives.
 * This module does not itself infer strategic mistakes or train a policy.
 * It validates records, builds reviewable decision summaries, and gates updates.
 */

const { CURRENT_RULE_VERSION, authorizeLearningSample } = require('../ai/rule-guard');

const VALID_RESULTS = new Set(['win', 'loss', 'draw']);
const VALIDATION_STATUSES = new Set(['valid', 'invalid', 'unsupported', 'diverged']);

function validateMatchRecord(match) {
  const errors = [];
  if (!match || typeof match !== 'object') {
    return { eligible: false, status: 'invalid', errors: ['match must be an object'] };
  }
  if (!match.matchId) errors.push('matchId is required');
  if (!VALID_RESULTS.has(match.result)) errors.push('result must be win, loss, or draw');
  if (!match.rulesEngineVersion) errors.push('rulesEngineVersion is required');
  if (match.ruleVersion !== CURRENT_RULE_VERSION) errors.push('match must identify the current official rule version');
  if (!match.cardDataVersion) errors.push('cardDataVersion is required');
  if (!Array.isArray(match.decks) || match.decks.length !== 2) errors.push('exactly two decks are required');
  if (!Array.isArray(match.events)) errors.push('events must be an array');
  if (!Array.isArray(match.decisions)) errors.push('decisions must be an array');

  const replay = match.replay || {};
  if (replay.status && !VALIDATION_STATUSES.has(replay.status)) {
    errors.push('unknown replay status');
  }
  if (replay.status !== 'valid') {
    errors.push('match replay has not been confirmed valid');
  }
  if (match.unsupportedMechanics && match.unsupportedMechanics.length) {
    errors.push('match contains unsupported mechanics');
  }
  if (match.invalidState === true) errors.push('match contains an invalid game state');

  const ruleGate = authorizeLearningSample({
    gameResult: {
      status: replay.status === 'valid' ? 'completed' : replay.status,
      ruleVersion: match.ruleVersion,
      unsupported: Boolean(match.unsupportedMechanics && match.unsupportedMechanics.length),
      hasUnverifiedInteraction: match.hasUnverifiedInteraction === true
    },
    actionEvidence: match.actionRuleEvidence
  });
  if (!ruleGate.allowed) errors.push('official rule gate rejected match: ' + ruleGate.reason);

  return {
    eligible: errors.length === 0,
    status: errors.length === 0 ? 'eligible' : 'quarantined',
    errors
  };
}

function summarizeDecision(decision) {
  if (!decision || typeof decision !== 'object') {
    throw new TypeError('decision must be an object');
  }
  const alternatives = Array.isArray(decision.legalAlternatives)
    ? decision.legalAlternatives
    : [];
  return {
    turn: Number.isInteger(decision.turn) ? decision.turn : null,
    playerId: decision.playerId || null,
    observationId: decision.observationId || null,
    chosenAction: decision.chosenAction || null,
    legalAlternatives: alternatives,
    rationaleFeatures: Array.isArray(decision.rationaleFeatures)
      ? decision.rationaleFeatures
      : [],
    outcomeEvidence: decision.outcomeEvidence || null
  };
}

function buildReview(match, findings = []) {
  const validation = validateMatchRecord(match);
  if (!validation.eligible) {
    return {
      matchId: match && match.matchId || null,
      status: 'quarantined',
      eligibleForLearning: false,
      result: match && match.result || null,
      validationErrors: validation.errors,
      findings: []
    };
  }

  return {
    matchId: match.matchId,
    status: 'reviewable',
    eligibleForLearning: true,
    result: match.result,
    rulesEngineVersion: match.rulesEngineVersion,
    ruleVersion: match.ruleVersion,
    cardDataVersion: match.cardDataVersion,
    findings: findings.map((finding) => ({
      category: finding.category || 'unclassified',
      decision: finding.decision || null,
      evidence: finding.evidence || null,
      estimatedImpact: finding.estimatedImpact || 'unknown',
      confidence: Number.isFinite(finding.confidence)
        ? Math.max(0, Math.min(1, finding.confidence))
        : null,
      proposedTest: finding.proposedTest || null
    }))
  };
}

function canPromotePolicyUpdate(candidate) {
  const reasons = [];
  if (!candidate || typeof candidate !== 'object') {
    return { allowed: false, reasons: ['candidate is required'] };
  }
  if (candidate.rulesValid !== true) reasons.push('rules validation has not passed');
  if (candidate.officialRuleGatePassed !== true) reasons.push('official rule gate has not passed');
  if (candidate.ruleVersion !== CURRENT_RULE_VERSION) reasons.push('candidate must use the current official rule version');
  if (candidate.replayable !== true) reasons.push('candidate results are not replayable');
  if (candidate.heldOutEvaluationPassed !== true) reasons.push('held-out evaluation has not passed');
  if (candidate.baselineCompared !== true) reasons.push('baseline comparison is missing');
  if (candidate.regressionFree !== true) reasons.push('regression checks have not passed');
  if (!Number.isInteger(candidate.sampleMatches) || candidate.sampleMatches < 1) {
    reasons.push('sampleMatches must be a positive integer');
  }
  return { allowed: reasons.length === 0, reasons };
}

const api = {
  validateMatchRecord,
  summarizeDecision,
  buildReview,
  canPromotePolicyUpdate
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAIPostgame = api;
