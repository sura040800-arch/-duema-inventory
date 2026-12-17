# 公式ルール/Q&A監査 第6回：攻撃・ブロック・バトル・シールドブレイク

- 確認日：2026-12-17
- 正本：総合ゲームルール Ver.1.54（2026-11-06）
- 公式PDF：https://dm.takaratomy.co.jp/img/dm_rule_20261106.pdf
- 公式Q&A 45078：https://dm.takaratomy.co.jp/rule/qa/45078/
- 公式ルール変更（2026-07-23）：https://dm.takaratomy.co.jp/rule/rulechange/変化点2026-07-23/

## 公式条文の照合結果

### 507.1–507.2：ブロック/攻撃先変更
- 使用可能なブロッカー/ガードマン等を防御側が同時に選ぶ。適正な能力使用条件を満たさないクリーチャーは選べない。
- ブロック強制効果を受けたクリーチャーは必ず選択する。
- 選んだ能力を防御側が任意順で1つずつ解決し、最後に解決した能力で攻撃先を決める。
- 最後がブロッカー能力ならそのクリーチャーがブロッククリーチャー。最後がガードマン等ならブロッククリーチャーではない。
- 一度ブロックされた攻撃は、ブロッカーが後から攻撃から取り除かれてもblocked状態を維持。
- 実装基盤：engine/block-sequence.js、tests/block-sequence.test.js。合法性・カード能力の適用は未接続。

### 507.3：ブロック誘発
- 「このクリーチャーがブロックした時」は、そのカード自身がブロッククリーチャーに指定された場合に誘発。
- 特定特性条件は、ブロッククリーチャー/ブロックされたクリーチャーとなった時点で判定。後から特性が変化しても遡って誘発しない。
- 「ブロックされなかった時」はブロッククリーチャーが指定されなかった場合のみ。ブロッカーが後から攻撃から除かれても誘発しない。
- 宣言必須の誘発はターン・プレイヤーが先に宣言し、その後ターン側効果を解決、非ターン側宣言、非ターン側効果解決。非ターン側解決中にターン側が新たに誘発した場合、現在の効果後にターン側を優先。
- trigger-queueは1件解決ごとに残りを再評価するため、新規ターン側効果を優先可能。非ターン側解決中にターン側トリガーを追加する回帰テストを追加（run 49980213145 success）。カード別収集と実ゲーム接続は未実装。

### 115.2–115.3：バトル
- バトル開始時誘発を処理し、ターン・プレイヤーから解決。
- その後、双方が場に存在している場合にパワーを比較。開始時誘発でどちらかが破壊/戦闘から除外されていればバトルは行わない。
- 通常は高パワー側が勝ち、低パワー側が負ける。同値なら双方負け。負けたクリーチャーは破壊され墓地へ（状況起因処理）。
- 「バトルに勝つ」能力はパワー比較に優先。双方が勝つ能力を持つ場合、双方勝ちで負けたクリーチャーはいない。
- バトル結果誘発はターン・プレイヤーから解決。
- 実装基盤：engine/battle-sequence.js、tests/battle-sequence.test.js。パワー評価・勝利能力・置換・状況起因処理は未接続。

### 509.1：ダイレクトアタック
- 攻撃先が変更されておらず、非ターン・プレイヤーのシールドが0ならダイレクトアタック。
- 受けたプレイヤーの敗北は状況起因処理。
- 実装基盤：engine/direct-attack.js、tests/direct-attack.test.js。適正評価と敗北処理は検証済みアダプターに委譲。

### 509.2–509.6、113.6：シールドブレイク
- ブレイカー能力選択、シールド選択、ブレイク前誘発解決、選択済みシールドの同時ブレイク、S・トリガー/G・ストライク/S・バック宣言、シールド手札移動、サバキZ宣言、効果解決の順。
- 509.4c：ブレイク前効果で攻撃クリーチャーが離れても選択済みシールドをブレイク。
- 509.5：新しく加わったシールドをブレイク対象に補充できない。
- 113.6a–d：待機状態のシールドはシールド枚数に含まれない。S・トリガー付与判定は待機状態になる直前/後の該当タイミングを参照。シールドゾーンでの継続効果は宣言終了・手札移動直前まで継続。
- Q&A 45078：両プレイヤーの盾を同時にブレイクする場合、S・トリガー/G・ストライク/S・バック宣言はターン側→非ターン側、シールド手札移動、サバキZ宣言もターン側→非ターン側、宣言効果の解決はターン側が任意順で全て処理後に非ターン側、最後に新たな誘発をターン側→非ターン側。
- 2026-07-23変更101.4g：S・トリガー/S・バック/G・ストライク/サバキZの解決中に新たに同種効果が待機した場合、新たに待機した効果を先に解決。
- 実装基盤：engine/shield-break-sequence.js。Q&A 45078のプレイヤー順、S・バックの墓地移動、サバキZ宣言時点、101.4g優先をアダプター契約として明示。テストrun 49980522819 success。実カードの適正判定・ゾーン移動・置換・効果解決は未接続。

### 510：攻撃終了
- 「攻撃の終わりに」誘発をターン・プレイヤーから処理した後、「攻撃中」「ブロック中」効果を消滅。
- 実装基盤：engine/attack-end-sequence.js、tests/attack-end-sequence.test.js。期限効果の実管理は未接続。

## CI検証
- ブロック順序：run 49979650740 success
- 新規ターン側誘発の優先：run 49980213145 success
- バトル/シールド/ダイレクトアタック/攻撃終了：run 49980389385 success
- シールドの両プレイヤー宣言順テスト：run 49980522819 success
- これらはオーケストレーション/契約テストであり、公式ルール全体やカード別効果の完全実装を証明しない。

## 誘発キューの宣言窓テスト（2026-12-17）
- trigger-queue.js now retains declaration-required abilities as declarationCandidates rather than dropping them.
- declareTriggeredAbilities re-evaluates eligibility at the actual declaration phase using the current game state.
- resolveNextTriggeredAbility supports onlyControllerId so the active player's waiting effects can be resolved before the non-active player's declaration window.
- Regression test proves: active player's automatic + declared effects resolve first; non-active declaration is evaluated after that; a newly triggered active-player effect preempts remaining non-active effects.
- CI: run 49980772749 success. This is queue-level orchestration only; card-specific detection and full game integration remain incomplete.

## 101.4g shield-trigger priority layer
- trigger-queue assigns shield-trigger events a priority layer above already waiting shield-trigger effects.
- resolveNextTriggeredAbility with resolutionClass='shieldTrigger' resolves the highest waiting layer first; within that layer, active-player-first ordering and per-controller ordering remain in force.
- Nested shield break test: after an older active-player shield trigger resolves and creates a new shield break, both new shield-trigger effects resolve before the older non-active-player shield trigger. CI run 49981063604 success.
- This is queue-level priority ordering; real event detection, declaration, shield movement and full game-state integration remain incomplete.

## 未完了
- 507.3のカード別誘発検出と実際のゲーム状態への接続。
- 115のパワー/勝利能力計算、破壊置換、状況起因処理。
- 509の盾特性/待機状態/付与効果/置換/各能力のカード別処理。
- 101.4gを含む盾効果の再帰的な優先処理をtrigger-queueと接続し、実イベントの統合テストを作成。
- 505.6攻撃終了即時移行と待機効果の扱い、510/511/512との接続。


## 101.4g priority-layer hardening (2026-12-17)
- Review found that a trigger collector could supply an arbitrary `priorityLayer`, potentially placing a newly captured shield-trigger effect into an older layer or skipping ahead of the queue's own event ordering.
- Fixed `engine/trigger-queue.js`: the queue now assigns the layer itself from the highest currently waiting shield-trigger layer + 1. Collector-provided layer values are ignored.
- Regression test deliberately supplies layer 0 and 99 for the same nested event; both are normalized to the next queue-assigned layer, and the nested wave resolves before older waiting effects.
- CI run 49982950611 success (commit `dc6438640a0cb7934be737e5451a86b1a8569ef3`).
- Scope remains queue-level ordering only; it does not establish full 101.4g card-effect or game-state integration.


## 507.3 shared trigger-queue integration (2026-12-17)
- Added `createQueueBackedBlockTriggerRules` to `engine/block-trigger-window.js`. It binds the block-trigger phase protocol to the shared `trigger-queue.js` functions for event capture, declaration eligibility, and one-at-a-time resolution.
- Trigger resolvers can return `triggerEvents`; each must include an actual event plus before/after snapshots. The bridge captures those events immediately and re-enters the queue, allowing newly created active-player automatic triggers to preempt remaining non-active-player effects.
- Regression test exercises active automatic trigger → nested event → nested active trigger → non-active declaration → non-active resolution.
- Safety boundary: if a new declaration-required trigger appears during effect resolution, the bridge returns unsupported rather than inventing a mid-resolution declaration window. Event collectors and card-effect resolvers remain verified injected adapters.
- CI run 49985902622 success (commit `f02db0a146b597e81e87eff158d9a44c8163efba`). Earlier run 49985890687 failed because the new test omitted its queue-state import; corrected immediately and the subsequent run passed.


## 506.3 shared trigger-queue integration (2026-12-17)
- Added `createQueueBackedAttackRules` to `engine/attack-sequence.js`. Attack event capture, declaration eligibility and one-at-a-time resolution now use the shared `trigger-queue.js` primitives.
- The bridge preserves the 506.3 order: active-player declaration, active-player pending-effect resolution, non-active-player declaration, then non-active-player resolution.
- Resolver-reported actual events require before/after snapshots and are immediately recaptured. During 506.3e, a newly triggered active-player automatic ability is selected before remaining non-active-player abilities by the shared queue.
- Regression coverage includes nested active-player trigger priority during non-active-player resolution, explicit same-controller ordering, and fail-closed handling for a new declaration-required trigger that appears during resolution.
- The adapter keeps card-specific event detection, declaration checks, effect execution, and complete game-state updates injected. It does not implement attack legality or all 505.6a attack-termination transitions.
- CI run 49989365961 success, commit `642521c234b5f86920c1d9aedb12f8d6e113c1b0`.
- Official basis: Ver.1.54 rules 506.1–506.3, 505.6a, 603.2e; Q&A 49834. Attack target selection remains before D・D・D/革命チェンジ declarations.


## 505.6a attack termination / declaration cutoff (2026-12-17)
- Added a required `isAttackEnded` adapter to `createQueueBackedAttackRules`.
- Before the 506.3d non-active-player declaration phase, the bridge now checks the verified attack state. If the attacker or attack target has left the attack as defined by 505.6a, it closes that player's declaration candidates without declaring them, while retaining already-pending automatic effects for the following resolution phase.
- Regression test: active-player effect ends the attack; previously waiting non-active automatic effect still resolves, but the non-active declaration-required ability is not added.
- CI run 49989583948 success, commit `9ebde27c91d16823a4885e11935198cf69d95daf`.
- The adapter must supply a verified attack-ended predicate. This does not implement the complete attack state transition or 505.6a immediate movement to attack-end step.


## 509.5 / 113.6 / 101.4g shared shield-trigger queue integration (2026-12-17)
- Added `createQueueBackedShieldBreakRules` to `engine/shield-break-sequence.js`.
- Actual shield-break and shield-to-hand events are captured with before/after snapshots. The 509.5a–c declaration window uses the shared queue in active-player-first order for S-Trigger/G-Strike/S-Back; S-Back discard is a required verified adapter and must confirm the card is treated as discarded from hand.
- Shield cards move only after both players' pre-movement declarations. The subsequent hand-movement event is captured, then Sabaki Z declarations are evaluated active player first, after the cards are in hand (509.5d / Q&A 45078).
- Both declaration groups are resolved through the shared queue. Shield-trigger candidates are tagged `resolutionClass: 'shieldTrigger'`; the queue supports same-wave capture for all declarations belonging to one break, and a higher layer only for shield-trigger effects newly captured during resolution (101.4g). Ordinary triggers captured from the break wait until the shield-trigger effects finish.
- Regression test covers both players' pre-move declarations, S-Back discard, movement before Sabaki Z, nested shield-trigger priority, and final active/non-active resolution order.
- CI for the queue bridge was successful at run 49990606470, commit `69a201783830b0228061bc2b75c26fe07808eeee`; subsequent S-Back semantic assertion and final docs are tracked by later CI runs.
- Scope limits: all card-specific eligibility, actual zone movement/replacements, S-Back identification, Sabaki Z detection, and effect execution are injected verified adapters. If a new declaration-required ability appears during effect resolution without a supported nested declaration window, the bridge stops as unsupported. This is not a complete shield-break or full game engine.
- Official references: Comprehensive Rules Ver.1.54 §§101.4b, 101.4g, 113.6, 509.5; Q&A 45078 and 44311; 2026-07-23 rule update.
