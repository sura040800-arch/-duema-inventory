#!/usr/bin/env node
'use strict';
// Keep this workflow fast and independent from the Python/Playwright scraper job.
const fs = require('node:fs');
const vm = require('node:vm');
const cards = JSON.parse(fs.readFileSync('data/cards.json', 'utf8'));
const aliasData = JSON.parse(fs.readFileSync('data/card_aliases.json', 'utf8'));
const source = fs.readFileSync('search-index.js', 'utf8');
const appSource = fs.readFileSync('index.html', 'utf8');
const scraperSource = fs.readFileSync('scraper.py', 'utf8');
const rubyUpdateSource = fs.readFileSync('ruby_update.py', 'utf8');
const sandbox = { window: {}, setTimeout };
vm.runInNewContext(source, sandbox, { filename: 'search-index.js' });
const SearchIndex = sandbox.window.DuemaSearchIndex;
function norm(s) {
  return String(s || '').toLowerCase().normalize('NFKC')
    .replace(/[\s　・･\-‐-–—ー_「」『』【】〔〕（）()\[\]“”‘’"'’]/g, '')
    .replace(/[ぁ-ゖ]/g, ch => String.fromCharCode(ch.charCodeAt(0) + 96));
}
function split(v) {
  if (Array.isArray(v)) return v.flatMap(split);
  if (v && typeof v === 'object') return Object.values(v).flatMap(split);
  return typeof v === 'string' || typeof v === 'number' ? String(v).split(/[／\\/,、;；\\n\\r]+/).map(x => x.trim()).filter(Boolean) : [];
}
const readingKeys = ['card_ruby','cardRuby','ruby','reading','yomi','furigana','kana','kana_name','kanaName','読み','読み仮名','ルビ'];
const nestedContainers = ['data','detail','details','card','cardData','card_data','metadata','info','attributes'];
function values(c, key) {
  const out = [];
  const faces = Array.isArray(c?.sides) && c.sides.length ? c.sides : [c];
  for (const face of [...new Set([c, ...faces])]) {
    const roots = [face];
    for (let i = 0; i < roots.length; i++) {
      const root = roots[i];
      if (!root || typeof root !== 'object') continue;
      const value = root[key];
      if (value != null && value !== '') out.push(...(Array.isArray(value) ? value : [value]));
      if (i === 0) for (const container of nestedContainers) {
        if (root[container] && typeof root[container] === 'object') roots.push(root[container]);
      }
    }
  }
  return out;
}
function readings(c) {
  return [...new Set(readingKeys.flatMap(k => values(c, k).flatMap(split)).filter(Boolean))];
}
function names(c) {
  const nested = Array.isArray(c.sides) ? c.sides : [];
  return [c.name,c.cardName,c.card_name,c._name,c.title,c.displayName,c.display_name,
    ...nested.flatMap(f => [f && f.name,f && f.cardName,f && f.card_name,f && f.title])]
    .filter(v => typeof v === 'string' && v.trim());
}
const aliasMap = new Map(aliasData.entries.map(e => [norm(e.canonical_name), e]));
function canonicalMatches(c, canonical) {
  return names(c).some(n => norm(n).includes(canonical));
}
function searchText(c) {
  const ns = names(c);
  const text = [...ns, ...readings(c)];
  for (const [canonical, entry] of aliasMap) {
    if (ns.some(n => norm(n).includes(canonical))) text.push(...entry.aliases);
  }
  return norm(text.join(' '));
}
(async () => {
  if (!Array.isArray(cards) || cards.length < 10000) throw new Error('カードデータが不完全: ' + cards.length);
  if (!Array.isArray(aliasData.entries) || !aliasData.entries.length) throw new Error('通称辞書が空です');
  const namesWithPageMetadata = cards.filter(c =>
    typeof c.name === 'string' && /\s*[-|｜:]\s*(?:デュエル・マスターズ|カード詳細)/.test(c.name)
  ).length;
  const namesWithCardNumberSuffix = cards.filter(c =>
    typeof c.name === 'string' && /[（(]\s*DM[A-Z0-9-]*\s+[^()（）]*?\/[^()（）]*?[）)]\s*$/.test(c.name)
  ).length;
  const index = await SearchIndex.build(cards, searchText);
  const failures = [];
  // Wiki must never be contacted by the automatic reading/update path.
  const liveWikiForbidden = [
    'WIKI_BASE_URL',
    'fetch_wiki_reading',
    'fetch_search_reading',
    'dmwiki.net',
    'dmwiki.com'
  ];
  for (const marker of liveWikiForbidden) {
    if (scraperSource.toLowerCase().includes(marker.toLowerCase()) ||
        rubyUpdateSource.toLowerCase().includes(marker.toLowerCase())) {
      failures.push('自動更新コードにWikiへのライブ依存が残っています: ' + marker);
    }
  }

  const inventorySearchBlock = appSource.slice(
    appSource.indexOf('function searchText(c){'),
    appSource.indexOf('// デッキメーカーのカード名検索')
  );
  const deckSearchBlock = appSource.slice(
    appSource.indexOf('function deckNameTerms(c){'),
    appSource.indexOf('function image(c){')
  );
  const inventoryRenderBlock = appSource.slice(
    appSource.indexOf('function renderInventory('),
    appSource.indexOf('function renderFav()')
  );
  const inventoryLoadBlock = appSource.slice(
    appSource.indexOf('function loadMoreInventory()'),
    appSource.indexOf('function renderFav()')
  );
  const deckPickerBlock = appSource.slice(appSource.indexOf('// Deck Maker picker loads 100 card groups'), appSource.indexOf("document.querySelectorAll('.dcard[data-deck-card]')"));
  if (!appSource.includes('id="deckPickerLoadMore"') || !deckPickerBlock.includes('resultGroups.slice(pickerShown,pickerShown+100)') || !deckPickerBlock.includes('picker.insertAdjacentHTML') || !deckPickerBlock.includes('new IntersectionObserver') || !deckPickerBlock.includes("rootMargin:'300px 0px'")) {
    failures.push('デッキメーカーのカード一覧が100種類ずつ追加読み込みされません');
  }
  if (!inventoryLoadBlock.includes('slice(start,end)') || !inventoryLoadBlock.includes('start+150')) {
    failures.push('所持カード一覧が150種類ずつ追加されません');
  }
  if (!inventoryLoadBlock.includes('IntersectionObserver') || !inventoryLoadBlock.includes('rootMargin')) {
    failures.push('所持カード一覧が末尾到達時に自動追加読み込みされません');
  }
  if (!inventoryLoadBlock.includes("appendChild(template.content)")) {
    failures.push('追加読み込みが既存一覧へ差分追加されません');
  }
  if (!appSource.includes("if(e.target.closest('#invLoadMore')){loadMoreInventory();return}")) {
    failures.push('自動読み込み非対応環境向けの追加読み込み操作がありません');
  }
  if (appSource.includes('groups.slice(0,150)')) {
    failures.push('所持カード一覧が先頭150種類に固定されています');
  }
  if (!appSource.includes("dy<-32&&Math.abs(dy)>Math.abs(dx)*1.15") || !appSource.includes("ignoreGestureClickUntil=Date.now()+550;e.preventDefault();add(id0)")) {
    failures.push('デッキメーカーの上スワイプ追加操作がありません');
  }
  if (!appSource.includes("dy>32&&Math.abs(dy)>Math.abs(dx)*1.15") || !appSource.includes("ignoreGestureClickUntil=Date.now()+550;e.preventDefault();remove(id0)")) {
    failures.push('デッキメーカーの下スワイプ削除操作がありません');
  }

  // Deck editing must update counts immediately and persist additions/removals safely.
  const deckAddBlock = appSource.slice(
    appSource.indexOf('function add(k){'),
    appSource.indexOf('let ignoreGestureClickUntil')
  );
  if (!deckAddBlock.includes("if(zoneMax()!==Infinity&&zoneTotal()>=zoneMax())return") ||
      !deckAddBlock.includes("if(S.zone==='main'&&cur>=4)return")) {
    failures.push('デッキ追加時のゾーン上限・同名4枚制限がありません');
  }
  if (!deckAddBlock.includes('z[k]=cur+1;saveDecksOnly();refreshDeckAfterAdd(k,cur)')) {
    failures.push('カード追加時に枚数更新・保存・差分描画が行われません');
  }
  if (!deckAddBlock.includes('z[k]--;if(z[k]<=0)delete z[k];saveDecksOnly();refreshDeckEditorLight()')) {
    failures.push('カード削除時に枚数更新・保存・差分描画が行われません');
  }
  const deckSaveBlock = appSource.slice(
    appSource.indexOf('function flushDeckSave()'),
    appSource.indexOf('function faces(c)')
  );
  if (!deckSaveBlock.includes("localStorage.setItem('duema_decks_v3'") ||
      !deckSaveBlock.includes('setTimeout(flushDeckSave,120)')) {
    failures.push('デッキ変更の遅延保存またはページ離脱時保存がありません');
  }
  if (!appSource.includes("$('decks').querySelectorAll('[data-rename]')") || !appSource.includes("prompt('新しいデッキ名を入力してください'")) {
    failures.push('デッキ名の変更操作がありません');
  }
  const twinPactDetector = appSource.slice(appSource.indexOf('function isTwinPact('), appSource.indexOf('function image(c)'));
  if (!twinPactDetector.includes('faces(c).length>1')) failures.push('ツインパクトの複数面データを画像判定できません');
  if (!appSource.includes("const cardImage=e.target.closest('.card img[data-detail]')") || !appSource.includes('showCardDetail(cardImage.dataset.detail)')) {
    failures.push('所持カード一覧の画像タップで拡大表示されません');
  }
  if (!appSource.includes("const deckImage=e.target.closest('.dcard img[data-detail]')") || !appSource.includes('showCardDetail(deckImage.dataset.detail)')) {
    failures.push('デッキに追加したカード画像のタップで拡大表示されません');
  }
  const imageHelperStart = appSource.indexOf('function imageCandidates(');
  const imageHelperEnd = appSource.indexOf('function img(c,');
  const imageHelperBlock = imageHelperStart >= 0 && imageHelperEnd > imageHelperStart
    ? appSource.slice(imageHelperStart, imageHelperEnd)
    : '';
  if (!imageHelperBlock.includes('function imageUrls(c)') ||
      !imageHelperBlock.includes('vals(c,k)') ||
      !imageHelperBlock.includes('imageCandidates(root?.[k])')) {
    failures.push('画像URL取得が入れ子データを参照していません');
  }
  if (!imageHelperBlock.includes("twin?[x+'a.jpg',x+'.jpg',x+'.png']")) failures.push('ツインパクト画像で公式の合成画像を優先し、存在しない裏面候補を連続取得しない設定がありません');
  if (!imageHelperBlock.includes('function imageIds(c)') ||
      !/number.*id.*cardId.*card_id/.test(imageHelperBlock)) {
    failures.push('画像URLのカードIDフォールバックがありません');
  }
  const initialHelperBlock = appSource.slice(
    appSource.indexOf('function printingDate(c){'),
    appSource.indexOf('function renderInventory(){')
  );
  if (!initialHelperBlock.includes('bo-ao')) {
    failures.push('初期版選定が公式一覧の古い掲載順を優先していません');
  }
  if (!initialHelperBlock.includes('versions.some(v=>!isPromoPrinting(v))')) {
    failures.push('プロモ版しかないカードを初期版として表示しない判定がありません');
  }

  const rubyOverrideStart = scraperSource.indexOf('CARD_RUBY_OVERRIDES = {');
const rubyOverrideEnd = scraperSource.indexOf('}', rubyOverrideStart);
const rubyOverrideBlock = scraperSource.slice(rubyOverrideStart, rubyOverrideEnd + 1);
for (const required of ['ごうげきせんこうどるげーざ','せいこのほのお','ほくぶのほのお','なんじゃくのほのお','せいじゃくのせいれいりゅう']) {
  if (!rubyOverrideBlock.includes(required)) failures.push('確認済み読みの補正がありません: ' + required);
}

const verifiedReadingCases = [
  ['剛撃戦攻ドルゲーザ / ドンドン吸い込むナウ', 'ごうげきせんこう'],
  ['西虎の炎 ボルメテウス・イエロー / ボルメテウス・スパーク', 'せいこ'],
  ['北武の炎 ボルメテウス・ブラック / ボルメテウス・ソウル', 'ほくぶ'],
  ['南雀の炎 ボルメテウス・レッド / ボルメテウス・スクラッパー', 'なんじゃく'],
  ['青寂の精霊龍 カーネル / サイレント・ジェラシー', 'せいじゃく']
];
for (const [name, reading] of verifiedReadingCases) {
  const found = cards.some(c => c.name === name && readings(c).some(r => norm(r).startsWith(norm(reading))));
  if (!found) failures.push('確認済み読みがカードデータへ反映されていません: ' + name + ' -> ' + reading);
}
const doruganAlias = aliasData.entries.find(e => e.aliases.some(a => norm(a) === norm('ドルガン')));
if (!doruganAlias || !cards.some(c => canonicalMatches(c, norm(doruganAlias.canonical_name)))) {
  failures.push('ドルガンの通称検索先がカードデータに存在しません');
}

if (!inventorySearchBlock.includes('...readingTerms(c)') || !inventorySearchBlock.includes('cached=norm(a.join')) {
    failures.push('所持カード検索の読み参照または検索文字列の正規化がありません');
  }
  if (!appSource.includes('if(targets.length&&matchesAliasTarget(c,targets))return true;')) {
    failures.push('通称完全一致時に通常のカード名部分一致も検索する処理がありません');
  }
  if (!appSource.includes('if(exactTargets.length&&matchesAliasTarget(c,exactTargets))return true;')) {
    failures.push('デッキメーカーで通称完全一致時のカード名部分一致が維持されません');
  }
  if (!deckSearchBlock.includes('readingTerms(c).map(norm)') || !deckSearchBlock.includes('deckNameTerms(c).some')) {
    failures.push('デッキメーカー検索の読み参照がありません');
  }
  if (!appSource.includes('const deckCandidates=deckQuery&&S.inventorySearchIndex?S.inventorySearchIndex.candidates(deckQuery):null') || !appSource.includes('const deckSource=deckCandidates?deckCandidates.map(i=>S.cards[i]):S.cards')) {
    failures.push('デッキメーカー検索で軽量インデックスが使われていません');
  }
  if (namesWithPageMetadata) failures.push('カード名に公式ページ末尾情報が残っています: ' + namesWithPageMetadata + '件');
  if (namesWithCardNumberSuffix) failures.push('カード名にカード番号の末尾情報が残っています: ' + namesWithCardNumberSuffix + '件');
  for (const entry of aliasData.entries) {
    const canonical = norm(entry.canonical_name);
    const expected = cards.filter(c => canonicalMatches(c, canonical));
    if (!expected.length) {
      failures.push('正式名がカードデータに存在しない: ' + entry.canonical_name);
      continue;
    }
    for (const alias of entry.aliases) {
      const q = norm(alias);
      const candidateIndexes = index.candidates(q);
      // Short queries intentionally fall back to scanning all cards.
      const candidates = candidateIndexes === null ? cards : candidateIndexes.map(i => cards[i]);
      const matched = candidates.filter(c => canonicalMatches(c, canonical));
      if (!matched.length) failures.push('検索インデックスから対象カードに到達できない: ' + alias + ' -> ' + entry.canonical_name);
      // Alias candidates must be narrowed to the registered canonical card only.
      const exactResults = candidates.filter(c => canonicalMatches(c, canonical));
      if (exactResults.length !== expected.length) failures.push('通称の完全一致展開で誤候補/候補漏れ: ' + alias + ' -> ' + entry.canonical_name + ' expected=' + expected.length + ' actual=' + exactResults.length);
    }
  }
  const readingTermsByPrefix = new Map();
  const readingCards = new Set();
  for (let i = 0; i < cards.length; i++) {
    for (const reading of readings(cards[i])) {
      const normalized = norm(reading);
      if (!normalized.length) continue;
      readingCards.add(i);
      if (normalized.length < 3) continue;
      const prefix = normalized.slice(0, 3);
      if (!readingTermsByPrefix.has(prefix)) readingTermsByPrefix.set(prefix, new Set());
      readingTermsByPrefix.get(prefix).add(i);
    }
  }
  if (!readingCards.size) failures.push('検索可能な読みデータがありません');
  // A nickname must never resolve to two different canonical cards.
  const aliasOwners = new Map();
  for (const entry of aliasData.entries) {
    const canonical = norm(entry.canonical_name);
    for (const alias of entry.aliases) {
      const key = norm(alias);
      const previous = aliasOwners.get(key);
      if (previous && previous !== canonical) {
        failures.push('同じ通称が複数カードに割り当てられています: ' + alias + ' -> ' + previous + ' / ' + canonical);
      } else {
        aliasOwners.set(key, canonical);
      }
    }
  }
  // Check every card's reading prefix, grouped by unique prefix to keep this fast.
  for (const [term, expectedIndexes] of readingTermsByPrefix) {
    const candidates = index.candidates(term) || [];
    const candidateSet = new Set(candidates);
    for (const expectedIndex of expectedIndexes) {
      if (!candidateSet.has(expectedIndex)) {
        failures.push('読み検索インデックスの候補漏れ: ' + term + ' -> card index ' + expectedIndex);
        break;
      }
    }
  }
  const readingSourceCounts = {};
  const missingReadingCards = [];
  const identityReadingCards = [];
  for (let i = 0; i < cards.length; i++) {
    const card = cards[i];
    const sourceName = card.name || card.cardName || card.card_name || '';
    const cardReadings = readings(card);
    const source = card.ruby_source || 'unspecified';
    readingSourceCounts[source] = (readingSourceCounts[source] || 0) + 1;
    // 1〜2文字の読みも検索時は全件fallbackで照合するため有効な検索語として数える。
    if (!cardReadings.some(value => norm(value).length >= 1)) {
      missingReadingCards.push({
        id: card.id ?? null,
        name: sourceName,
        card_ruby: card.card_ruby ?? null,
        ruby_source: source,
        ruby_checked: card.ruby_checked ?? null,
        number: card.number ?? null,
        url: card.url ?? null,
        image: card.image ?? null,
        sideNames: Array.isArray(card.sides) ? card.sides.map(side => side?.name || side?.cardName || '').filter(Boolean) : []
      });
    }
    if (cardReadings.some(value => norm(value) === norm(sourceName) && norm(sourceName))) {
      identityReadingCards.push({id: card.id ?? null, name: sourceName, ruby_source: source});
    }
  }
  // Every one of the 24k catalog records must have at least one searchable name reading.
  // A nonzero count is a release blocker, not merely a diagnostic.
  if (missingReadingCards.length) {
    failures.push('読み検索に対応していないカードがあります: ' + missingReadingCards.length + '件');
  }
  const imageUrlFieldKeys = ['image','imageUrl','image_url','cardImage','card_image','img','thumbnail','thumbnailUrl','thumbnail_url'];
  const cardsWithStoredImageUrl = cards.filter(card =>
    imageUrlFieldKeys.some(key => card[key] || (Array.isArray(card.sides) && card.sides.some(side => side?.[key])))
  ).length;
  const cardsWithoutStoredImageUrl = cards.length - cardsWithStoredImageUrl;
  const cardsWithoutStableImageId = cards.filter(card => !(card.number || card.id)).length;
  const cardsNeedingGeneratedImageUrl = cards.filter(card =>
    !imageUrlFieldKeys.some(key => card[key] || (Array.isArray(card.sides) && card.sides.some(side => side?.[key]))) &&
    (card.number || card.id)
  );
  // Probe a broader deterministic sample without flooding the official site.
  const imageProbeTarget = Math.min(100, cardsNeedingGeneratedImageUrl.length);
  const imageProbeSamples = Array.from({length: imageProbeTarget}, (_, i) =>
    cardsNeedingGeneratedImageUrl[Math.floor(i * (cardsNeedingGeneratedImageUrl.length - 1) / Math.max(1, imageProbeTarget - 1))]
  );
  const imageProbeResults = new Array(imageProbeSamples.length);
  let imageProbeCursor = 0;
  async function probeImageSample() {
    while (imageProbeCursor < imageProbeSamples.length) {
      const index = imageProbeCursor++;
      const card = imageProbeSamples[index];
      const cardId = String(card.number || card.id);
      const suffixes = ['.jpg', '-a.jpg', '-b.jpg', 'a.jpg', 'b.jpg', '.png'];
      const attempts = [];
      for (const suffix of suffixes) {
        const url = 'https://dm.takaratomy.co.jp/wp-content/card/cardimage/' + encodeURIComponent(cardId + suffix);
        try {
          const response = await fetch(url, {headers: {Range: 'bytes=0-0'}, signal: AbortSignal.timeout(8000)});
          const type = response.headers.get('content-type') || '';
          await response.body?.cancel();
          attempts.push({suffix, status: response.status, image: type.startsWith('image/')});
          if ((response.status === 200 || response.status === 206) && type.startsWith('image/')) {
            imageProbeResults[index] = {id: cardId, workingSuffix: suffix, attempts};
            break;
          }
        } catch (error) {
          attempts.push({suffix, error: String(error.message || error)});
        }
      }
      if (!imageProbeResults[index]) imageProbeResults[index] = {id: cardId, attempts};
    }
  }
  await Promise.all(Array.from({length: Math.min(4, imageProbeSamples.length)}, () => probeImageSample()));
  const imageProbeFailures = imageProbeResults.filter(result => !result.workingSuffix);
  // Also audit records that already contain an image URL: stale or malformed stored URLs
  // can fail even when ID-based fallback works.
  const cardsWithImageCandidates = cards.filter(card =>
    imageUrlFieldKeys.some(key => values(card, key).some(value => String(value || '').trim()))
  );
  const storedImageProbeTarget = Math.min(40, cardsWithImageCandidates.length);
  const storedImageProbeSamples = Array.from({length: storedImageProbeTarget}, (_, i) =>
    cardsWithImageCandidates[Math.floor(i * (cardsWithImageCandidates.length - 1) / Math.max(1, storedImageProbeTarget - 1))]
  );
  const storedImageProbeResults = new Array(storedImageProbeSamples.length);
  let storedImageProbeCursor = 0;
  async function probeStoredImageSample() {
    while (storedImageProbeCursor < storedImageProbeSamples.length) {
      const index = storedImageProbeCursor++;
      const card = storedImageProbeSamples[index];
      const rawUrls = imageUrlFieldKeys.flatMap(key => values(card, key))
        .map(value => String(value || '').trim().split(/\s+/)[0].replace(/,.*$/, ''))
        .filter(Boolean)
        .map(value => value.startsWith('//') ? 'https:' + value :
          value.startsWith('/') ? 'https://dm.takaratomy.co.jp' + value :
          value.startsWith('wp-content/') ? 'https://dm.takaratomy.co.jp/' + value : value);
      const urls = [...new Set(rawUrls.filter(url => url.startsWith('http://') || url.startsWith('https://')))];
      const attempts = [];
      let workingUrl = null;
      for (const url of urls.slice(0, 1)) {
        try {
          const response = await fetch(url, {headers: {Range: 'bytes=0-0'}, signal: AbortSignal.timeout(5000)});
          const type = response.headers.get('content-type') || '';
          await response.body?.cancel();
          attempts.push({url, status: response.status, image: type.startsWith('image/')});
          if ((response.status === 200 || response.status === 206) && type.startsWith('image/')) {
            workingUrl = url;
            break;
          }
        } catch (error) {
          attempts.push({url, error: String(error.message || error)});
        }
      }
      storedImageProbeResults[index] = {id: String(card.number || card.id || ''), urlCount: urls.length, workingUrl, attempts};
    }
  }
  await Promise.all(Array.from({length: Math.min(4, storedImageProbeSamples.length)}, () => probeStoredImageSample()));
  const storedImageProbeFailures = storedImageProbeResults.filter(result => !result.workingUrl);

  const printingGroups = new Map();
  for (const card of cards) {
    const key = norm(String(card.name || card.cardName || '').replace(/\s*[（(]\s*DM[A-Z0-9-]*\s+[^()（）]*?\/[^()（）]*?[）)]\s*$/i, ''));
    if (!key) continue;
    if (!printingGroups.has(key)) printingGroups.set(key, []);
    printingGroups.get(key).push(card);
  }
  let multiPrintingGroups = 0;
  let groupsMissingReleaseOrder = 0;
  let promoOnlyGroups = 0;
  for (const group of printingGroups.values()) {
    if (group.length < 2) continue;
    multiPrintingGroups++;
    const regular = group.filter(card => {
      const raw = [card.number, card.id, card.rarity, card.rare, card.set, card.setName, card['収録弾']]
        .flat(Infinity).filter(Boolean).join(' ').normalize('NFKC').toLowerCase();
      return !/プロモ|プロモーション|promotional|promo/.test(raw) &&
        !/(?:^|[\\s/_-])(?:p|pr)(?:[\\s/_-]|\\d|$)/i.test(raw);
    });
    if (!regular.length) promoOnlyGroups++;
    if (regular.length > 1 && regular.some(card => !Number.isFinite(Number(card.release_order)))) {
      groupsMissingReleaseOrder++;
    }
  }
  console.log(JSON.stringify({
    cards: cards.length,
    multiPrintingGroups,
    groupsMissingReleaseOrder,
    promoOnlyGroups,
    cardsWithStoredImageUrl,
    cardsWithoutStoredImageUrl,
    cardsWithoutStableImageId,
    imageProbeCount: imageProbeResults.length,
    imageProbeFailures,
    storedImageProbeCount: storedImageProbeResults.length,
    storedImageProbeFailures,
    namesWithPageMetadata,
    namesWithCardNumberSuffix,
    aliases: aliasData.entries.length,
    aliasTerms: aliasData.entries.reduce((n,e)=>n+e.aliases.length,0),
    readingCards: readingCards.size,
    cardsWithoutSearchableReading: missingReadingCards.length,
    missingReadingSamples: missingReadingCards.slice(0, 30),
    readingSourceCounts,
    readingSameAsPrintedName: identityReadingCards.length,
    identityReadingSamples: identityReadingCards.slice(0, 20),
    uniqueReadingPrefixes: readingTermsByPrefix.size,
    failures
  }, null, 2));
  if (failures.length) process.exitCode = 1;
})().catch(e => { console.error(e); process.exitCode = 1; });
