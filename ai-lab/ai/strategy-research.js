'use strict';

// Open-ended strategy research. Proposals may be novel or unconventional;
// they remain hypotheses until a current-version official simulator verifies
// every step and its rule evidence. Novelty never grants legality.
const { CURRENT_RULE_VERSION, authorizeDecision } = require('./rule-guard');

const RESEARCH_TYPES = Object.freeze(['deck', 'combo', 'tactical-line', 'counter-plan']);

function clone(value) { return JSON.parse(JSON.stringify(value)); }

function normalizeResearchProposal(proposal) {
  if (!proposal || typeof proposal !== 'object' || Array.isArray(proposal)) {
    throw new TypeError('research proposal must be an object');
  }
  if (!RESEARCH_TYPES.includes(proposal.type)) {
    throw new Error('unsupported research proposal type');
  }
  if (typeof proposal.id !== 'string' || !proposal.id.trim()) {
    throw new Error('proposal id is required');
  }
  if (typeof proposal.hypothesis !== 'string' || !proposal.hypothesis.trim()) {
    throw new Error('a clear research hypothesis is required');
  }
  const cardIds = Array.isArray(proposal.cardIds) ? [...new Set(proposal.cardIds)] : [];
  if (cardIds.some(id => typeof id !== 'string' || !id.trim())) {
    throw new Error('cardIds must contain non-empty card identifiers');
  }
  const steps = Array.isArray(proposal.steps) ? proposal.steps.map(step => clone(step)) : [];
  if (steps.some(step => !step || typeof step !== 'object' || Array.isArray(step))) {
    throw new Error('research steps must be structured objects');
  }
  return {
    id: proposal.id,
    type: proposal.type,
    hypothesis: proposal.hypothesis,
    cardIds,
    steps,
    novelty: Number.isFinite(proposal.novelty)
      ? Math.max(0, Math.min(1, proposal.novelty))
      : null,
    status: 'hypothesis',
    rulesVersion: CURRENT_RULE_VERSION
  };
}

async function verifyResearchProposal(proposal, { simulate } = {}) {
  const normalized = normalizeResearchProposal(proposal);
  if (typeof simulate !== 'function') {
    return {
      status: 'unsupported', accepted: false,
      reason: 'official-rule-simulator-required',
      proposal: normalized
    };
  }

  let result;
  try {
    result = await simulate(clone(normalized), {
      ruleVersion: CURRENT_RULE_VERSION,
      requireCompleteCoverage: true,
      requireDeterministicReplay: true
    });
  } catch (error) {
    return {
      status: 'unsupported', accepted: false,
      reason: 'official-rule-simulation-failed',
      details: error && error.message || String(error),
      proposal: normalized
    };
  }

  if (!result || result.status === 'unsupported' || result.status === 'unknown' ||
      result.completeCoverage !== true) {
    return {
      status: 'unsupported', accepted: false,
      reason: result && result.reason || 'official-rule-coverage-incomplete',
      proposal: normalized
    };
  }
  if (result.status !== 'verified' ||
      result.ruleVersion !== CURRENT_RULE_VERSION ||
      typeof result.rulesEngineVersion !== 'string' || !result.rulesEngineVersion ||
      result.deterministicReplay !== true ||
      typeof result.replayDigest !== 'string' || !result.replayDigest ||
      !Array.isArray(result.actionEvidence) || result.actionEvidence.length === 0) {
    return {
      status: 'rejected', accepted: false,
      reason: 'simulation-did-not-prove-current-rules-and-deterministic-replay',
      proposal: normalized
    };
  }

  const checks = result.actionEvidence.map((evidence, index) => {
    const actionId = evidence && evidence.actionId;
    if (typeof actionId !== 'string' || !actionId) {
      return { allowed: false, reason: 'action-evidence-id-missing', index };
    }
    return authorizeDecision({ evidence, actionId });
  });
  const rejected = checks.filter(check => !check.allowed);
  if (rejected.length) {
    return {
      status: 'rejected', accepted: false,
      reason: 'one-or-more-actions-failed-official-rule-verification',
      rejectedEvidence: rejected,
      proposal: normalized
    };
  }

  return {
    status: 'verified',
    accepted: true,
    proposal: { ...normalized, status: 'verified' },
    rulesVersion: CURRENT_RULE_VERSION,
    rulesEngineVersion: result.rulesEngineVersion,
    replayDigest: result.replayDigest,
    verifiedActionCount: checks.length,
    actionEvidence: clone(result.actionEvidence),
    measuredResults: result.measuredResults ? clone(result.measuredResults) : null
  };
}

function rankResearchFindings(findings) {
  return [...(findings || [])].sort((a, b) => {
    const verified = Number(b.status === 'verified') - Number(a.status === 'verified');
    if (verified) return verified;
    const noveltyA = Number.isFinite(a.proposal && a.proposal.novelty) ? a.proposal.novelty : -1;
    const noveltyB = Number.isFinite(b.proposal && b.proposal.novelty) ? b.proposal.novelty : -1;
    if (noveltyA !== noveltyB) return noveltyB - noveltyA;
    return String(a.proposal && a.proposal.id || '').localeCompare(String(b.proposal && b.proposal.id || ''));
  });
}

const api = {
  RESEARCH_TYPES,
  normalizeResearchProposal,
  verifyResearchProposal,
  rankResearchFindings
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAIStrategyResearch = api;
