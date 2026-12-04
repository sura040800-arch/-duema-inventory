# Development Status — デュエマコレクション

## Source of truth
- Repository: https://github.com/sura040800-arch/-duema-inventory
- Branch: `main`
- GitHubの現在の `main` を正本とする。古いチャット・古いコードを根拠に戻さない。

## Priority
1. カード名の正確なルビ取得・精度改善。
2. 公式カードページの読みを最優先で取得する。
3. 通称検索（例：「ドルガン」→「龍装チュリス」）を実データで検証する。
4. 自動更新と既存データ保持を確認する。
5. デッキメーカーのiPhone実機動作を確認する。

## Verified structure
- Main app: `index.html`
- Card data: `data/cards.json`
- Card acquisition and ruby processing: `scraper.py`
- Scheduled/update workflow: `.github/workflows/update-cards.yml`
- Card records include `name`, `card_ruby`, `ruby_checked`, and `ruby_source`.
- A small sample of `data/cards.json` was inspected; do not infer whole-dataset counts or accuracy from that sample.

## Latest code change
- `scraper.py` now marks readings parsed from official detail pages as `ruby_source=official`.
- Added `fetch_official_reading` to re-check existing generated readings using each card's saved official detail URL.
- Existing generated readings selected for retry are checked against the official page first; only misses fall back to the existing DM Wiki path.
- Commit: `00c3b121fb483403c8da2e38dd30e0ae6c27834d`
- GitHub Actions run triggered by the push: run ID `47309685923`. Check its status before claiming runtime validation.
- Existing `data/cards.json` was not directly edited by the code change.

## Strict lightweight workflow
- Never fetch or print the entire `data/cards.json`.
- Never fetch the entire `index.html` or `scraper.py` unless truly unavoidable.
- Use GitHub search or fetch only the exact file and narrow line range/function needed.
- Keep each investigation to one concrete question or task.
- Keep user-facing reports concise (target: 3–5 bullets).
- Do not paste large code blocks into chat; edit only the necessary file/function.
- Before editing, fetch the current target file and record its current SHA.
- Preserve existing features and data. Do not bulk-rewrite card data without a tested migration and backup/rollback plan.
- After edits, run the narrowest relevant test available and verify the resulting GitHub commit/file.
- Do not claim a test passed unless it was actually run.
- If context is becoming large, stop and create a short handoff based on this file.

## Next task
1. Check GitHub Actions run `47309685923` and its logs/results.
2. Confirm official lookup successes and failures on real cards.
3. Test special readings such as 「ドルガン」 without assuming a successful result.
4. Only then consider any bulk reading update or broader code change.
