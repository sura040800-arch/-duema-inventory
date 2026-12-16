# Post-game analysis and learning

## Purpose

Every completed, rules-valid match produces a structured review. The agents learn from both wins and losses; a win is not automatically treated as good play, and a loss is not automatically treated as bad play.

This module evaluates decisions against the information available at the time they were made. It must not use hidden opponent information that the agent could not legally know.

## Required match record

Store an immutable, replayable record for each match:

- match ID, rules-engine version, card-data version, deck lists and deck-list hashes
- starting player, turn-by-turn public game states and legal-action sets
- each agent's observation, chosen action, available alternatives and action rationale/features
- random seed and random outcomes where applicable
- trigger/stack/choice resolutions, rule citations or rule-test identifiers
- final result and termination reason
- unsupported mechanics, engine warnings, or invalid-state flags

Private information is recorded separately with access controls. During analysis, each agent receives only the information it was entitled to observe at that decision point.

## Analysis pipeline

1. **Validate**: replay the match with the same rules-engine version. If replay diverges, an effect is unsupported, or the state is invalid, quarantine the match. Never use it as a normal win/loss training sample.
2. **Reconstruct**: identify meaningful decision points and the legal actions available at each point.
3. **Evaluate**: estimate each action's expected outcome from that state, using repeated simulations or a validated evaluator. Keep estimates and confidence intervals; do not present guesses as facts.
4. **Attribute**: identify decisions that materially improved or reduced the chance of winning. Separate direct causes from correlation and unavoidable variance.
5. **Explain**: produce a concise report with evidence: turn/state, decision, alternatives, observed consequence, estimated impact, confidence, and a better option if supported.
6. **Learn**: update strategy parameters or candidate deck lists in a sandbox. Preserve the previous agent and deck as a baseline.
7. **Verify**: run controlled matches against the baseline and a varied opponent pool. Promote a change only when the improvement is repeatable and does not rely on unsupported rules or a narrow matchup exploit.

## What the agent must learn

- card-use decisions: play now, hold, or do not use
- timing, targets, modes, attack/block choices, resource and mana planning
- hand, shield, board and graveyard management
- matchup-specific plans and side-by-side deck performance where the format supports it
- sequencing, risk management, lethal calculation, and recovery lines
- deck construction: weak cards, redundant roles, missing answers, curve, consistency and win conditions

## Win review

A win review must still look for:
- unnecessary risk or inefficient resource use
- decisions that nearly lost the game
- whether the win depended on opponent mistakes or favorable randomness
- which lines are reproducible against competent opponents
- whether the deck has structural weaknesses hidden by the result

## Loss review

A loss review must distinguish:
- strategic error (wrong plan or matchup approach)
- tactical error (wrong card, timing, target or sequence)
- deck-building weakness (missing answer, poor curve, inconsistent plan)
- rules/engine issue (quarantine; do not train strategy from it)
- variance or opponent execution (not necessarily an agent mistake)

For every proposed correction, record the supporting match evidence, expected benefit, trade-offs, confidence, and a test that could disprove the hypothesis.

## Learning safeguards

- Never change official rules, card text, or rulings through strategy learning.
- Never reward an illegal action or a match with unresolved rules processing.
- Do not optimize on win rate alone. Track decision quality, matchup coverage, consistency, and robustness.
- Avoid overfitting: use held-out decks/opponents, multiple seeds, and repeated matches.
- Keep a versioned history of agent policy, deck candidates, evaluation results, and promotion decisions. Every change must be reversible.
- Keep the two agents' learning histories attributable, while allowing shared, validated strategic knowledge when configured.
- Do not claim that an agent has learned from a match unless the match passed validation and a learning update was actually saved.

## Example report shape

```json
{
  "matchId": "match-id",
  "validation": "valid",
  "result": "loss",
  "summary": "Midgame removal was spent before the opponent's key threat appeared.",
  "findings": [
    {
      "turn": 5,
      "category": "resource_timing",
      "decision": "used_removal",
      "alternatives": ["hold_removal", "develop_board"],
      "evidence": "The opponent's finisher resolved next turn with no answer remaining.",
      "estimatedImpact": "negative",
      "confidence": 0.72,
      "proposedTest": "Compare hold-vs-use policy over 200 seeded matchup games."
    }
  ],
  "deckReview": [],
  "policyUpdate": "pending_validation"
}
```

The example is a data contract, not a claim that the evaluator or learning algorithm is already implemented.
