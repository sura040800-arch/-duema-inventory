# Development Status — デュエマコレクション

## Source of truth
- Repository: https://github.com/sura040800-arch/-duema-inventory
- Branch: `main`
- GitHubの現在の `main` を正本とする。古いチャット・古いコードを根拠に戻さない。

## Priority
1. カード名の正確なルビ取得・精度改善。
2. 公式カードページ／公式検索の読みデータ取得方法を優先して調査する。
3. 通称検索（例：「ドルガン」→「龍装チュリス」）を実データで検証する。
4. 自動更新と既存データ保持を確認する。
5. デッキメーカーのiPhone実機動作を確認する。

## Verified structure / observations
- Main app: `index.html`
- Card data: `data/cards.json`
- Card acquisition and ruby processing: `scraper.py`
- Scheduled/update workflow: `.github/workflows/update-cards.yml`
- `data/cards.json` records include fields such as `name`, `card_ruby`, `ruby_checked`, and `ruby_source`.
- `scraper.py` contains multiple reading-source paths, including official-page parsing, Wiki lookup, and generated readings. Verify exact current implementation in the relevant function before editing.
- A small sample of `data/cards.json` was inspected; do not infer whole-dataset counts or accuracy from that sample.

## Strict lightweight workflow (important)
- Never fetch or print the entire `data/cards.json`.
- Never fetch the entire `index.html` or `scraper.py` unless truly unavoidable.
- Use GitHub search or fetch only the exact file and narrow line range/function needed.
- Keep each investigation to one concrete question or task.
- Keep user-facing progress/final reports concise (target: 3–5 bullets).
- Do not paste large code blocks into chat; edit only the necessary file/function.
- Before editing, fetch the current target file and record its current SHA.
- Preserve existing features and data. Do not bulk-rewrite card data without a tested migration and backup/rollback plan.
- After edits, run the narrowest relevant test available and verify the resulting GitHub commit/file.
- Do not claim a test passed unless it was actually run.
- If context is becoming large, stop and create a short handoff based on this file.

## Current next task
Inspect only the official-reading acquisition path in `scraper.py` and identify:
1. how official card-page reading data is requested/parsing is performed;
2. why official readings are not populated for every eligible card (if confirmed);
3. the smallest safe improvement and a focused test plan.

Do not change application code until the cause and test case are established.
