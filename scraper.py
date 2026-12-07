import os
import re
import json
import time
import threading
import unicodedata
import requests
from urllib.parse import quote, urljoin
from datetime import datetime, timezone, timedelta

from bs4 import BeautifulSoup
from concurrent.futures import ThreadPoolExecutor, as_completed
try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sync_playwright = None

try:
    from pykakasi import kakasi
    _kana_converter = kakasi()
except ImportError:
    _kana_converter = None


BASE_URL = "https://dm.takaratomy.co.jp"
SEARCH_URL = BASE_URL + "/card/"

DATA_DIR = "data"
CARDS_FILE = os.path.join(DATA_DIR, "cards.json")
IDS_FILE = os.path.join(DATA_DIR, "card_ids.json")

MAX_WORKERS = 6
TIMEOUT = 30
REQUEST_INTERVAL = 0.25
WIKI_BASE_URL = "https://dmwiki.net/"
WIKI_REQUEST_INTERVAL = 0.75
WIKI_MAX_WORKERS = 5
RUBY_RETRY_DAYS = 1
RUBY_RETRY_BATCH = 100

# 公式詳細ページにカード名が掲載されない特殊カードの確認済み名称。
# DMEX-08の22〜27番とPROMO-Y16 P61/Y16は同じ「ジョーカード」。
CARD_NAME_OVERRIDES = {
    "dmrp20-063": "神聖十二神騎:||",
    "dmrp07-002": "Ａ.Ｑ.Ｃ",
    "dmex08-022": "ジョーカード",
    "dmex08-023": "ジョーカード",
    "dmex08-024": "ジョーカード",
    "dmex08-025": "ジョーカード",
    "dmex08-026": "ジョーカード",
    "dmex08-027": "ジョーカード",
    "promoy16-061": "ジョーカード",
}

# DM Wikiで読みを確認できたカード名。機械生成の誤読を避けるため、同名版にも適用する。
CARD_RUBY_OVERRIDES = {
    "剛撃戦攻ドルゲーザ / ドンドン吸い込むナウ": "ごうげきせんこうどるげーざ / どんどんすいこむなう",
    "西虎の炎 ボルメテウス・イエロー / ボルメテウス・スパーク": "せいこのほのお ぼるめてうす・いえろー / ぼるめてうす・すぱーく",
    "北武の炎 ボルメテウス・ブラック / ボルメテウス・ソウル": "ほくぶのほのお ぼるめてうす・ぶらっく / ぼるめてうす・そうる",
    "南雀の炎 ボルメテウス・レッド / ボルメテウス・スクラッパー": "なんじゃくのほのお ぼるめてうす・れっど / ぼるめてうす・すくらっぱー",
    "青寂の精霊龍 カーネル / サイレント・ジェラシー": "せいじゃくのせいれいりゅう かーねる / さいれんと・じぇらしー",
}
_request_lock = threading.Lock()
_last_request_at = 0.0
_wiki_request_lock = threading.Lock()
_last_wiki_request_at = 0.0
_wiki_api_blocked = False
_wiki_api_block_lock = threading.Lock()
_wiki_direct_blocked_hosts = set()
_wiki_direct_block_lock = threading.Lock()

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (X11; Linux x86_64) "
        "AppleWebKit/537.36 "
        "(KHTML, like Gecko) "
        "Chrome/131.0.0.0 Safari/537.36"
    )
}


def clean_text(value):
    if not value:
        return ""

    value = value.replace("\xa0", " ")
    value = re.sub(r"\s+", " ", value)

    return value.strip()


def absolute_url(url):
    if not url:
        return ""

    if url.startswith("http"):
        return url

    return BASE_URL + url


def card_id_from_url(url):
    if not url:
        return None

    m = re.search(
        r"[?&]id=([^&#]+)",
        url
    )

    if not m:
        return None

    return m.group(1)


def extract_card_links(html):
    soup = BeautifulSoup(
        html,
        "html.parser"
    )

    result = []
    seen = set()

    for a in soup.select(
        'a[href*="/card/detail/"]'
    ):
        href = a.get(
            "href",
            ""
        )

        cid = card_id_from_url(href)

        if not cid:
            continue

        if cid in seen:
            continue

        seen.add(cid)

        result.append(
            (
                cid,
                absolute_url(href)
            )
        )

    return result


def get_page_count(html):
    """公式ページャーの最終ページを優先し、なければ実ページ件数から計算する。"""
    soup = BeautifulSoup(html, "html.parser")

    # WP-PageNaviに最終ページが明示されていれば、それが最も確実。
    for selector in (
        "#cardlist .wp-pagenavi a.last[data-page]",
        "#cardlist .wp-pagenavi a.last",
        "#cardlist .wp-pagenavi a[aria-label*='最後']",
    ):
        node = soup.select_one(selector)
        if node:
            raw = node.get("data-page")
            if raw and str(raw).isdigit():
                return int(raw)
            href = node.get("href", "")
            match = re.search(r"[?&](?:paged|page|pagenum)=([0-9]+)", href)
            if match:
                return int(match.group(1))

    total = get_total_card_count(html)
    first_page_count = len(extract_card_links(html))
    if total and first_page_count:
        return (total + first_page_count - 1) // first_page_count

    # 最終リンクが存在しないテーマ向けの保険。近傍リンク最大値を
    # 最終ページと誤認しないよう、総枚数がない場合は処理を止める。
    raise RuntimeError("公式カード一覧の最終ページ数を確定できませんでした")

def get_page_ids(page):
    links = page.locator(
        '#cardlist .wp-pagenavi a'
    ).evaluate_all(
        """
        els => els.map(a => ({
            page: a.getAttribute("data-page"),
            text: a.innerText
        }))
        """
    )

    return links
def open_official_search_page(page):
    """公式カード検索を開く。DOMContentLoaded待ちの停止を避け、カード一覧を確認する。"""
    print("公式カード検索へ接続しています...", flush=True)
    try:
        page.goto(SEARCH_URL, wait_until="commit", timeout=60000)
    except Exception as exc:
        # commit後の通知タイムアウトは、一覧が取得できれば回復可能。
        print(f"ページ遷移通知: {exc}", flush=True)

    page.wait_for_selector(
        '#cardlist a[href*="/card/detail/"]',
        state="attached",
        timeout=120000,
    )
    page.wait_for_timeout(1000)


def _page_number_from_link(info):
    """ページ送りリンクからページ番号を推定する。"""
    raw = info.get("data_page")
    if raw and str(raw).isdigit():
        return int(raw)

    href = info.get("href") or ""
    for pattern in (
        r"[?&](?:paged|page|pagenum)=([0-9]+)",
        r"/page/([0-9]+)(?:/|$)",
    ):
        match = re.search(pattern, href, re.I)
        if match:
            return int(match.group(1))

    text = clean_text(info.get("text", ""))
    if text.isdigit():
        return int(text)
    return None


def browser_get_page(page, page_number, previous_ids):
    """ページ送りの実リンクを優先し、ページ番号属性がない場合もhrefから移動する。"""
    print(f"{page_number}ページ目へ移動...", flush=True)

    pager = page.locator("#cardlist .wp-pagenavi")
    if pager.count() == 0:
        raise RuntimeError("ページ送り(#cardlist .wp-pagenavi)が見つかりません")

    link_info = pager.locator("a").evaluate_all("""
        els => els.map((a, index) => ({
          index,
          data_page: a.getAttribute('data-page'),
          href: a.getAttribute('href') || '',
          text: (a.innerText || a.textContent || '').trim(),
          cls: String(a.className || ''),
          rel: String(a.getAttribute('rel') || ''),
          aria: String(a.getAttribute('aria-label') || ''),
          title: String(a.getAttribute('title') || '')
        }))
    """)

    target_info = next(
        (item for item in link_info if _page_number_from_link(item) == page_number),
        None,
    )

    next_info = next(
        (item for item in link_info if
         item["rel"].lower() == "next" or
         "next" in item["cls"].lower() or
         "次" in item["aria"] or "次" in item["title"] or
         re.search(r"^(次へ|next|›|»|→|＞|〉)$", clean_text(item["text"]), re.I)),
        None,
    )

    # exact page link is safest; otherwise follow the explicit next link.
    chosen = target_info or next_info
    anchors = pager.locator("a")
    if chosen is None:
        # Last fallback: choose the nearest numeric page greater than current.
        candidates = [
            (number, item) for item in link_info
            if (number := _page_number_from_link(item)) is not None
            and number > page_number - 1
        ]
        if candidates:
            chosen = min(candidates, key=lambda pair: pair[0])[1]

    if chosen is None:
        raise RuntimeError(
            f"{page_number}ページ目へのリンクが見つかりません。"
            f"ページ送りリンク情報: {link_info[:12]}"
        )

    href = chosen.get("href", "").strip()
    if href and not href.lower().startswith("javascript:") and href != "#":
        destination = urljoin(page.url or SEARCH_URL, href)
        try:
            page.goto(destination, wait_until="commit", timeout=60000)
        except Exception as exc:
            print(f"ページ移動通知: {exc}", flush=True)
    else:
        anchors.nth(chosen["index"]).click(timeout=20000)

    deadline = time.time() + 60
    while time.time() < deadline:
        try:
            links = extract_card_links(page.content())
            ids = [item[0] for item in links]
            if ids and ids != previous_ids:
                return links
        except Exception:
            pass
        time.sleep(0.5)

    raise RuntimeError(
        f"{page_number}ページ目へ移動しましたが、カード一覧が切り替わりませんでした"
    )


def get_total_card_count(html):
    """公式一覧に表示される総カード枚数を取得する。"""
    soup = BeautifulSoup(html, "html.parser")
    text = soup.get_text(" ", strip=True)
    matches = re.findall(r"([\d,]+)\s*枚", text)
    for value in matches:
        try:
            total = int(value.replace(",", ""))
            if total >= 1000:
                return total
        except ValueError:
            pass
    return None
def discover_all_cards():
    if sync_playwright is None:
        raise RuntimeError("全カード一覧の取得にはPlaywrightが必要です。依存関係をインストールしてください")

    """公式一覧を取得。Chromiumがクラッシュした場合は新しいブラウザで再開する。"""
    print()
    print("========================================")
    print("公式カード一覧を取得")
    print("========================================")

    all_links = {}
    release_order = {}
    browser = None
    context = None
    page = None

    def close_session():
        nonlocal browser, context, page
        for obj in (page, context, browser):
            if obj is not None:
                try:
                    obj.close()
                except Exception:
                    pass
        page = context = browser = None

    def start_session():
        nonlocal browser, context, page
        close_session()
        browser = p.chromium.launch(
            headless=True,
            args=["--disable-dev-shm-usage", "--no-sandbox"],
        )
        context = browser.new_context(
            user_agent=HEADERS["User-Agent"],
        )
        # 一覧取得に不要なカード画像・動画・フォントを読み込まず、
        # Chromiumのメモリ消費とクラッシュリスクを抑える。
        context.route(
            "**/*",
            lambda route: route.abort()
            if route.request.resource_type in ("image", "media", "font")
            else route.continue_(),
        )
        page = context.new_page()
        page.set_default_timeout(30000)
        open_official_search_page(page)
        links = extract_card_links(page.content())
        if not links:
            raise RuntimeError("1ページ目からカードを取得できませんでした")
        return links

    with sync_playwright() as p:
        # 初回起動もクラッシュ・読み込み失敗に備えて再試行する。
        first_links = None
        for startup_attempt in range(1, 4):
            try:
                first_links = start_session()
                break
            except Exception as exc:
                print(
                    f"初回接続失敗 {startup_attempt}/3: {exc}",
                    flush=True,
                )
                close_session()
                if startup_attempt == 3:
                    raise RuntimeError("公式カード検索を開けませんでした") from exc
                time.sleep(startup_attempt * 3)

        html = page.content()
        last_page = get_page_count(html)
        expected_total = get_total_card_count(html)

        print(f"1ページ目: {len(first_links)}枚", flush=True)
        print(f"最終ページ: {last_page}", flush=True)
        if expected_total:
            print(f"公式掲載総数: {expected_total}枚", flush=True)

        order = 0
        for cid, url in first_links:
            all_links[cid] = url
            release_order[cid] = order
            order += 1

        current_links = first_links

        for page_number in range(2, last_page + 1):
            success = False

            for attempt in range(1, 4):
                try:
                    previous_ids = [item[0] for item in current_links]
                    next_links = browser_get_page(page, page_number, previous_ids)

                    # ページが切り替わったことをID集合で確認してから保存。
                    next_ids = [item[0] for item in next_links]
                    if not next_ids or next_ids == previous_ids:
                        raise RuntimeError(
                            f"{page_number}ページ目の切り替わりを確認できませんでした"
                        )

                    current_links = next_links
                    new_count = 0
                    for cid, url in current_links:
                        if cid not in all_links:
                            all_links[cid] = url
                            release_order[cid] = order
                            order += 1
                            new_count += 1

                    print(
                        f"[{page_number}/{last_page}] "
                        f"{len(current_links)}枚 / "
                        f"新規{new_count}枚 / "
                        f"累計{len(all_links)}枚",
                        flush=True,
                    )
                    success = True
                    break

                except Exception as exc:
                    print(
                        f"{page_number}ページ目でエラー retry {attempt}/3: {exc}",
                        flush=True,
                    )
                    close_session()
                    time.sleep(attempt * 2)

                    # 新しいChromiumを起動し、1ページ目から失敗ページの直前まで復元。
                    try:
                        current_links = start_session()
                        for back in range(2, page_number):
                            previous_ids = [item[0] for item in current_links]
                            current_links = browser_get_page(page, back, previous_ids)
                        print(
                            f"{page_number}ページ目の直前まで復旧しました",
                            flush=True,
                        )
                    except Exception as recovery_exc:
                        print(
                            f"ブラウザ再起動・復旧失敗: {recovery_exc}",
                            flush=True,
                        )
                        close_session()
                        if attempt == 3:
                            break

            if not success:
                raise RuntimeError(
                    f"{page_number}ページ目の取得に失敗しました。"
                    "既存cards.jsonは更新していません。"
                )

        close_session()

    print()
    print("========================================")
    print(f"一覧取得完了: {len(all_links)}枚")
    print("========================================")

    if len(all_links) < 10000:
        raise RuntimeError(f"取得枚数が少なすぎます: {len(all_links)}")
    if expected_total and len(all_links) != expected_total:
        raise RuntimeError(
            f"公式掲載数と取得数が一致しません: 公式{expected_total}枚 / "
            f"取得{len(all_links)}枚。不完全な一覧でcards.jsonを上書きしないため中止します。"
        )

    return all_links, release_order


def clean_card_name(value):
    """カード番号・商品情報などの末尾を除いたカード名。"""
    value = clean_text(value)
    value = re.sub(
        r"\s*[-|｜:]\s*(?:デュエル・マスターズ|カード詳細).*$",
        "",
        value,
    )
    value = re.sub(
        r"\s*[（(]\s*DM[A-Z0-9-]*\s+[^()（）]*?/[^()（）]*?[）)]\s*$",
        "",
        value,
        flags=re.I,
    )
    return value.strip()


def is_valid_card_name(value):
    """ページ見出しやカード番号付きメタデータを正式カード名として扱わない。"""
    # 検証時に先にclean_card_nameを通すと、異常な元タイトルを正常と誤判定し、
    # cards.json側にメタデータ付き文字列が残るため、必ず生の候補を検査する。
    value = clean_text(value)
    if not value or len(value) > 160:
        return False
    if any(marker in value for marker in ("デュエル・マスターズ", "カード詳細", "404 Not Found")):
        return False
    if re.search(
        r"[（(]\s*DM[A-Z0-9-]*\s+[^()（）]*?/[^()（）]*?[）)](?:\s*\|.*)?$",
        value,
        re.I,
    ):
        return False
    if re.fullmatch(r"[（(]?DM[A-Z0-9-]*\s+[^()（）]*?/[^()（）]*?[）)]?", value, re.I):
        return False
    if re.search(r"\s\|\s*(?:デュエル・マスターズ|カード詳細)", value):
        return False
    normalized = unicodedata.normalize("NFKC", value)
    return bool(re.search(r"[ぁ-ゖァ-ヺ一-龯々〆ヵヶA-Za-z0-9]", normalized))


def normalize_card_title(value):
    value = unicodedata.normalize("NFKC", str(value or "")).lower()
    return re.sub(r"[^0-9a-zぁ-ゖァ-ヺ一-龯々〆ヵヶ]", "", value)


def clean_reading_punctuation(value):
    """読み文字列に残るカード名用の括弧・引用符を取り除く。"""
    return re.sub(r"[《》「」『』“”‘’]", "", str(value or "")).strip()


def ruby_heading_text(node):
    """Wiki見出しのruby/括弧ルビを読みへ置換した文字列を返す。"""
    clone = BeautifulSoup(str(node), "html.parser")
    for ruby in clone.find_all("ruby"):
        rt = ruby.find("rt")
        rb = ruby.find("rb")
        reading = clean_text(rt.get_text("", strip=True)) if rt else ""
        base = clean_text(rb.get_text("", strip=True)) if rb else ""
        if reading:
            ruby.replace_with(reading)
        elif base:
            ruby.replace_with(base)
    for tag in clone.find_all(("rt", "rp")):
        tag.decompose()
    value = clean_text(clone.get_text("", strip=True))
    # Wiki側の表示形式が「漢字(かな)」のテキストになっている場合も処理。
    value = re.sub(
        r"([一-龯々〆ヵヶ]+[”’」』】〕]*)[（(]([ぁ-ゖァ-ヺー]+)[）)]",
        lambda m: m.group(2),
        value,
    )
    return re.sub(r"\[\s*編集\s*\]", "", clean_reading_punctuation(value))


def extract_wiki_card_reading(html, card_name):
    """DM Wikiのカード記事見出しから、カード名全体のルビ読みを抽出。"""
    soup = BeautifulSoup(html, "html.parser")

    # MediaWikiはh1、PukiWikiミラーはh2等で記事タイトルを出すため、
    # 見出しレベルを固定せず、正式カード名と一致する見出しを探す。
    headings = soup.select("h1, h2, h3, h4, h5, h6")
    for heading in headings:
        base = BeautifulSoup(str(heading), "html.parser")
        for tag in base.find_all(("rt", "rp")):
            tag.decompose()
        base_text = re.sub(
            r"\[\s*編集\s*\]",
            "",
            clean_text(base.get_text("", strip=True)),
        ).strip("《》")
        # 括弧ルビ形式も比較用に取り除く。
        base_text = re.sub(
            r"([一-龯々〆ヵヶ]+[”’」』】〕]*)[（(][ぁ-ゖァ-ヺー]+[）)]",
            r"\1",
            base_text,
        )
        if normalize_card_title(base_text) != normalize_card_title(card_name):
            continue

        has_ruby = bool(heading.find("ruby")) or bool(
            re.search(
                r"[一-龯々〆ヵヶ]+[”’」』】〕]*[（(][ぁ-ゖァ-ヺー]+[）)]",
                heading.get_text("", strip=True),
            )
        )
        if not has_ruby:
            continue
        reading = ruby_heading_text(heading)
        if reading and normalize_card_title(reading) != normalize_card_title(card_name):
            return clean_reading_punctuation(reading)

    return ""


def _wiki_get(url, params=None):
    """Wikiへのアクセスを全ワーカーで共有レート制限する。"""
    global _last_wiki_request_at
    with _wiki_request_lock:
        now = time.monotonic()
        wait = WIKI_REQUEST_INTERVAL - (now - _last_wiki_request_at)
        if wait > 0:
            time.sleep(wait)
        _last_wiki_request_at = time.monotonic()
    response = requests.get(
        url,
        params=params,
        headers={**HEADERS, "Referer": "https://dmwiki.net/"},
        timeout=TIMEOUT,
    )
    response.raise_for_status()
    return response


def fetch_wiki_reading(card_name):
    """DM Wikiのカード記事から読みを取得。URL直引きに失敗した場合はMediaWiki APIも使う。"""
    global _wiki_api_blocked
    title = f"《{card_name}》"
    encoded_title = quote(title, safe="")
    urls = (
        WIKI_BASE_URL + encoded_title,
        "https://m.dmwiki.net/" + encoded_title,
    )
    hosts = ("dmwiki.net", "m.dmwiki.net")
    with _wiki_direct_block_lock:
        direct_blocked = set(_wiki_direct_blocked_hosts)

    # 既に両ホストが403/429で拒否している場合、全カードで同じ要求を繰り返さない。
    if len(direct_blocked) < len(hosts):
        for url, host in zip(urls, hosts):
            if host in direct_blocked:
                continue
            try:
                response = _wiki_get(url)
                reading = extract_wiki_card_reading(response.text, card_name)
                if reading:
                    return reading
            except requests.RequestException as exc:
                print(f"Wiki読み取得失敗: {card_name}: {exc}", flush=True)
                response = getattr(exc, "response", None)
                if response is not None and response.status_code in (403, 429):
                    with _wiki_direct_block_lock:
                        _wiki_direct_blocked_hosts.add(host)
                        direct_blocked = set(_wiki_direct_blocked_hosts)
                    continue
            except Exception as exc:
                print(f"Wiki読み解析失敗: {card_name}: {exc}", flush=True)

        # 直URLが拒否されてもAPI/別取得経路の検証を妨げない。

    # 直接URLで記事が見つからない場合は、通常版・ミラー版のAPIを順に試す。
    # 片方でも403/429を返した場合はアクセス制限と判断し、全カードで同じ失敗を
    # 繰り返さない。通常版が制限されていてもミラー版は一度だけ確認する。
    with _wiki_api_block_lock:
        if _wiki_api_blocked:
            return ""

    api_urls = (
        "https://dmwiki.net/api.php",
        "https://m.dmwiki.net/api.php",
    )
    title_candidates = (title, card_name)
    for api_url in api_urls:
        endpoint_blocked = False
        for candidate in title_candidates:
            try:
                response = _wiki_get(api_url, {
                    "action": "parse", "page": candidate, "prop": "text",
                    "format": "json", "formatversion": 2,
                })
                payload = response.json()
                html = payload.get("parse", {}).get("text", "")
                if html:
                    reading = extract_wiki_card_reading(html, card_name)
                    if reading:
                        return reading
            except requests.RequestException as exc:
                print(f"Wiki API読み取得失敗: {card_name}: {exc}", flush=True)
                response = getattr(exc, "response", None)
                if response is not None and response.status_code in (403, 429):
                    endpoint_blocked = True
                    break
            except (ValueError, TypeError, AttributeError) as exc:
                print(f"Wiki API読み解析失敗: {card_name}: {exc}", flush=True)
        if endpoint_blocked:
            # ミラーAPIも一度だけ試す。両方拒否されたら今回の実行では停止。
            if api_url == api_urls[-1]:
                with _wiki_api_block_lock:
                    _wiki_api_blocked = True
            continue

    return ""



def fetch_search_reading(card_name):
    """検索エンジンのインデックスに残るDM Wiki見出しから、カード名と一致するルビだけを取得する。"""
    query = f'site:dmwiki.net "{card_name}"'
    url = "https://www.bing.com/search"
    try:
        response = requests.get(
            url,
            params={"format": "rss", "q": query},
            headers={**HEADERS, "Accept": "application/rss+xml, application/xml"},
            timeout=TIMEOUT,
        )
        response.raise_for_status()
        soup = BeautifulSoup(response.content, "xml")
        for item in soup.find_all("item"):
            title = clean_text(item.title.get_text(" ", strip=True)) if item.title else ""
            description = clean_text(item.description.get_text(" ", strip=True)) if item.description else ""
            source_text = " ".join((title, description))
            # 検索結果内の「《カード名(ルビ)》」形式だけを対象にする。
            for bracketed in re.findall(r"《([^《》]{1,120})》", source_text):
                base = re.sub(r"[（(][ぁ-ゖァ-ヺー]+[）)]", "", bracketed)
                if normalize_card_title(base) != normalize_card_title(card_name):
                    continue
                readings = re.findall(
                    r"[一-龯々〆ヵヶ]+[”’」』】〕]*[（(]([ぁ-ゖァ-ヺー]+)[）)]",
                    bracketed,
                )
                if readings:
                    reading = "".join(readings)
                    if re.fullmatch(r"[ぁ-ゖァ-ヺー]+", reading):
                        print(f"検索インデックスでルビ確認: {card_name} -> {reading}", flush=True)
                        return reading
    except Exception as exc:
        print(f"検索インデックス取得失敗: {card_name}: {exc}", flush=True)
    return ""

def ruby_attempt_is_recent(card, now=None):
    """Wiki等の確定読みは保持し、機械生成読みは定期的に再照合する。"""
    source = card.get("ruby_source", "")
    if card.get("card_ruby") and source not in ("generated", "fallback"):
        return True
    stamp = card.get("ruby_attempted_at")
    if not stamp:
        return False
    try:
        attempted = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
        if attempted.tzinfo is None:
            attempted = attempted.replace(tzinfo=timezone.utc)
        now = now or datetime.now(timezone.utc)
        return now - attempted < timedelta(days=RUBY_RETRY_DAYS)
    except Exception:
        return False


def extract_ruby_base_text(node):
    """ruby注釈(rt/rp)や括弧ルビを除いた正式名称を返す。"""
    clone = BeautifulSoup(str(node), "html.parser")
    for tag in clone.find_all(("rt", "rp")):
        tag.decompose()
    value = clean_text(clone.get_text("", strip=True))
    return re.sub(
        r"([一-龯々〆ヵヶ]+[”’」』】〕]*)[（(]([ぁ-ゖァ-ヺー]+)[）)]",
        r"\1",
        value,
    )


def extract_ruby_reading(node):
    """ruby注釈を読みへ置き換えた名称を返す。"""
    clone = BeautifulSoup(str(node), "html.parser")
    for ruby in clone.find_all("ruby"):
        rt = ruby.find("rt")
        rb = ruby.find("rb")
        reading = clean_text(rt.get_text("", strip=True)) if rt else ""
        base = clean_text(rb.get_text("", strip=True)) if rb else ""
        if reading:
            ruby.replace_with(reading)
        elif base:
            ruby.replace_with(base)
    for tag in clone.find_all(("rt", "rp")):
        tag.decompose()
    value = clean_text(clone.get_text("", strip=True))
    return re.sub(
        r"([一-龯々〆ヵヶ]+[”’」』】〕]*)[（(]([ぁ-ゖァ-ヺー]+)[）)]",
        lambda m: m.group(2),
        value,
    )


def extract_card_ruby(soup, title=""):
    """公式カード詳細HTMLからカード名の読み（ruby/rt等）を抽出する。

    カード名見出しにあるルビを最優先し、補助的にdata属性・埋め込みJSONを確認する。
    見出し以外のページ内ruby（ナビゲーション等）を誤って読みとして採用しない。
    """
    heading = soup.find("h1")
    if heading:
        ruby_nodes = heading.find_all("ruby")
        if ruby_nodes:
            value = extract_ruby_reading(heading)
            if value:
                return value
        heading_text = clean_text(heading.get_text("", strip=True))
        if re.search(r"[一-龯々〆ヵヶ]+[”’」』】〕]*[（(][ぁ-ゖァ-ヺー]+[）)]", heading_text):
            value = extract_ruby_reading(heading)
            if value:
                return value

    # 公式ページのHTML属性に読みが保持されている場合
    for node in (heading, *soup.select("[data-card-ruby], [data-ruby], [data-reading], [data-yomi]")):
        if not node:
            continue
        for attr in ("data-card-ruby", "data-ruby", "data-reading", "data-yomi", "aria-label"):
            value = node.get(attr)
            if isinstance(value, str):
                value = clean_text(value)
                if value and (attr != "aria-label" or (title and title in value)):
                    return value

    # WordPress側の埋め込みJSON/JSにある公式読みキー
    patterns = (
        r'["\'](?:card_ruby|cardRuby|ruby|reading|yomi)["\']\s*:\s*["\']([^"\']+)["\']',
    )
    for script in soup.find_all("script"):
        raw = script.string or script.get_text("", strip=True)
        if not raw or not any(k in raw.lower() for k in ("card_ruby", "cardruby", "reading", "yomi")):
            continue
        for pattern in patterns:
            match = re.search(pattern, raw, re.I)
            if match:
                value = clean_text(match.group(1))
                if value:
                    return value

    return ""


def parse_detail(
    cid,
    url,
    html,
    release_order
):

    soup = BeautifulSoup(
        html,
        "html.parser"
    )

    h1 = soup.find("h1")
    card_ruby = extract_card_ruby(soup)

    # h1がページ共通タイトル等に化けている場合は、OGP/Twitter/titleも順に確認。
    title_candidates = []
    if h1:
        # rubyのrt（読み）を正式カード名に混ぜない。
        title_candidates.append(extract_ruby_base_text(h1))
    for selector in ('meta[property="og:title"]', 'meta[name="twitter:title"]'):
        meta = soup.select_one(selector)
        if meta and meta.get("content"):
            title_candidates.append(meta.get("content"))
    if soup.title:
        title_candidates.append(soup.title.get_text(" ", strip=True))

    name = ""
    for candidate in title_candidates:
        candidate = clean_card_name(candidate)
        candidate = re.sub(
            r"\s*[-|｜:]\s*(?:デュエル・マスターズ|カード詳細).*$",
            "",
            candidate,
        ).strip()
        if "(" in candidate:
            candidate = candidate.split("(", 1)[0].strip()
        if is_valid_card_name(candidate):
            name = candidate
            break

    image_url = ""

    image = soup.select_one(
        'img[src*="/cardimage/"], img[data-src*="/cardimage/"], '
        'img[data-original*="/cardimage/"], img[data-lazy-src*="/cardimage/"]'
    )

    if not image:
        image = soup.select_one("main img")

    if image:
        raw_image = ""
        for attr in ("src", "data-src", "data-original", "data-lazy-src"):
            value = image.get(attr, "")
            if value:
                raw_image = value
                break
        if not raw_image:
            raw_image = (image.get("srcset", "").split(",")[0].strip().split(" ")[0])
        image_url = absolute_url(raw_image)

    if not image_url:
        og_image = soup.select_one('meta[property="og:image"], meta[name="twitter:image"]')
        if og_image and og_image.get("content"):
            image_url = absolute_url(og_image.get("content"))

    # Keep a deterministic official URL as a last-resort fallback for older cards.
    if not image_url and cid:
        image_url = absolute_url(
            f"/wp-content/card/cardimage/{cid}.jpg"
        )

    text = soup.get_text(
        "\n",
        strip=True
    )

    lines = [
        clean_text(x)
        for x in text.splitlines()
    ]

    def get_after(label):

        for i, line in enumerate(lines):

            if line == label:

                if i + 1 < len(lines):
                    return lines[i + 1]

        return ""

    ability = ""

    if "特殊能力" in text:

        part = text.split(
            "特殊能力",
            1
        )[1]

        if "フレーバー" in part:

            part = part.split(
                "フレーバー",
                1
            )[0]

        ability = clean_text(
            part
        )

    flavor = ""

    if "フレーバー" in text:

        flavor = clean_text(
            text.split(
                "フレーバー",
                1
            )[1]
        )

    return {
        "id": cid,
        "name": name,
        "card_ruby": card_ruby,
        "ruby_checked": bool(card_ruby),
        "ruby_source": "official" if card_ruby else "",
        "number": cid,
        "type": get_after("カードの種類"),
        "civilization": get_after("文明"),
        "rarity": get_after("レアリティ"),
        "power": get_after("パワー"),
        "cost": get_after("コスト"),
        "mana": get_after("マナ"),
        "race": get_after("種族"),
        "illustrator": get_after("イラストレーター"),
        "abilities": [x.strip() for x in re.split(r"\n+", ability) if x.strip()],
        "text": ability,
        "flavor": flavor,
        "sides": [{
            "type": get_after("カードの種類"),
            "civilization": get_after("文明"),
            "rarity": get_after("レアリティ"),
            "power": get_after("パワー"),
            "cost": get_after("コスト"),
            "mana": get_after("マナ"),
            "race": get_after("種族"),            "illustrator": get_after("イラストレーター"),
            "abilities": [x.strip() for x in re.split(r"\n+", ability) if x.strip()],
            "flavor": flavor
        }],
        "image": image_url,
        "url": url,
        "release_order": release_order
    }


def fetch_card(item):
    """新規カード詳細を最大3回取得。失敗カードを黙って欠落させない。"""
    global _last_request_at
    cid, url, release_order = item
    last_error = None

    for attempt in range(1, 4):
        try:
            with _request_lock:
                now = time.monotonic()
                wait = REQUEST_INTERVAL - (now - _last_request_at)
                if wait > 0:
                    time.sleep(wait)
                _last_request_at = time.monotonic()

            response = requests.get(url, headers=HEADERS, timeout=TIMEOUT)
            response.raise_for_status()
            card = parse_detail(cid, url, response.text, release_order)
            if not is_valid_card_name(card.get("name")):
                raise RuntimeError("有効な正式カード名を抽出できません")
            return card
        except Exception as exc:
            last_error = exc
            print(f"詳細取得失敗 {cid} retry {attempt}/3: {exc}", flush=True)
            if attempt < 3:
                time.sleep(attempt * 2)

    print(f"詳細取得を断念: {cid}: {last_error}", flush=True)
    return None



def fetch_official_reading(item):
    """既存カードの公式詳細ページからカード名の読みだけを取得する。"""
    global _last_request_at
    card_name, url = item
    if not url:
        return ""

    try:
        with _request_lock:
            now = time.monotonic()
            wait = REQUEST_INTERVAL - (now - _last_request_at)
            if wait > 0:
                time.sleep(wait)
            _last_request_at = time.monotonic()

        response = requests.get(url, headers=HEADERS, timeout=TIMEOUT)
        response.raise_for_status()
        soup = BeautifulSoup(response.text, "html.parser")
        return extract_card_ruby(soup, card_name) or ""
    except Exception as exc:
        print(f"公式ルビ取得失敗: {card_name}: {exc}", flush=True)
        return ""


def generate_fallback_reading(card_name):
    """確定ルビが見つからないカード向けの読み仮名フォールバック。

    pykakasiは一般的な漢字読みを生成する。特殊な当て字・固有読みはDM Wikiの
    ルビを優先し、機械生成した読みにはruby_source=generatedを付けて区別する。
    """
    if not card_name:
        return ""
    if _kana_converter is None:
        return ""
    try:
        parts = _kana_converter.convert(card_name)
        reading = "".join(str(part.get("hira", part.get("orig", ""))) for part in parts)
        return clean_text(reading) or card_name
    except Exception as exc:
        print(f"読み仮名フォールバック失敗: {card_name}: {exc}", flush=True)
        return card_name


def main():
    if _kana_converter is None:
        raise RuntimeError("読み仮名生成に必要な pykakasi がありません。依存パッケージをインストールしてください")
    os.makedirs(DATA_DIR, exist_ok=True)

    old_cards = {}
    if os.path.exists(CARDS_FILE):
        try:
            with open(CARDS_FILE, "r", encoding="utf-8") as f:
                old_data = json.load(f)
            if isinstance(old_data, list):
                for card in old_data:
                    cid = card.get("id")
                    if cid:
                        old_cards[cid] = card
        except Exception as exc:
            # 既存データを読めない状態で空のカード一覧を作って上書きしない。
            raise RuntimeError(f"既存cards.jsonを安全に読み込めません。上書きを中止します: {exc}") from exc
        if not isinstance(old_data, list):
            raise RuntimeError("既存cards.jsonが配列形式ではありません。上書きを中止します")

    ruby_only = os.environ.get("RUBY_ONLY") == "1"
    if ruby_only:
        # 既存データだけを使い、Playwrightで公式一覧全ページを巡回せずルビ処理へ進む。
        all_links = {
            cid: card.get("url", "")
            for cid, card in old_cards.items()
            if card.get("official_listed") is not False
        }
        release_order = {
            cid: card.get("release_order", index)
            for index, (cid, card) in enumerate(old_cards.items())
            if cid in all_links
        }
        if not all_links:
            raise RuntimeError("ルビ専用モードですが、対象カードがありません。既存cards.jsonを保持します")
        print("ルビ専用モード: 公式カード一覧の巡回をスキップ", flush=True)
    else:
        all_links, release_order = discover_all_cards()

    print(f"既存カード: {len(old_cards)}枚", flush=True)
    new_targets = [
        (cid, url, release_order[cid])
        for cid, url in all_links.items()
        if cid not in old_cards
    ]
    print(f"新規カード詳細取得対象: {len(new_targets)}枚", flush=True)

    new_cards = []
    if new_targets:
        with ThreadPoolExecutor(max_workers=MAX_WORKERS) as executor:
            futures = {executor.submit(fetch_card, item): item for item in new_targets}
            for index, future in enumerate(as_completed(futures), 1):
                card = future.result()
                if card:
                    new_cards.append(card)
                if index % 100 == 0 or index == len(futures):
                    print(f"新規カード詳細取得: {index}/{len(futures)}", flush=True)

    # 既存カードの情報を保持し、一覧側で変わったURL/発売順だけ更新。
    cards_by_id = {}
    for cid, url in all_links.items():
        if cid in old_cards:
            card = old_cards[cid]
            card["release_order"] = release_order[cid]
            card["url"] = url
            cards_by_id[cid] = card
    for card in new_cards:
        cid = card.get("id")
        if cid:
            card["official_listed"] = True
            cards_by_id[cid] = card

    # 公式検索から一時的に消えた既存カードも削除しない。
    # 所持カード・デッキの参照切れを防ぎ、一覧復帰時は通常データへ戻す。
    archived_count = 0
    for cid, card in old_cards.items():
        if cid not in cards_by_id:
            card["official_listed"] = False
            cards_by_id[cid] = card
            archived_count += 1
    for cid in all_links:
        if cid in cards_by_id:
            cards_by_id[cid]["official_listed"] = True

    # 既存データ内の空欄名・ページタイトル等を、公式詳細ページから少数ずつ修復する。
    # 正式名が確認できた場合だけ反映し、失敗時は元レコードを保持する。
    repaired_count = 0
    normalized_name_count = 0
    # 公式ページのtitle文字列がそのまま保存されたレコードは、既存文字列から
    # ページ共通の末尾情報・カード番号だけを除去する。新規通信は不要。
    for current in cards_by_id.values():
        raw_name = clean_text(current.get("name", ""))
        if raw_name and not is_valid_card_name(raw_name):
            normalized_name = clean_card_name(raw_name)
            if is_valid_card_name(normalized_name):
                current["name"] = normalized_name
                normalized_name_count += 1

    # 詳細ページにカード名がないことを確認済みの特殊カードは、再通信せず名称を補完。
    for cid, name in CARD_NAME_OVERRIDES.items():
        current = cards_by_id.get(cid)
        if current and not is_valid_card_name(current.get("name", "")):
            current["name"] = name
            current["card_ruby"] = name
            current["ruby_checked"] = True
            current["ruby_source"] = "verified_override"
            current["name_source"] = "verified_reference"
            repaired_count += 1
            print(f"確認済み名称を適用 {cid}: {name}", flush=True)

    all_repair_targets = [
        (cid, card.get("url") or all_links.get(cid, ""), card.get("release_order", 999999999))
        for cid, card in cards_by_id.items()
        if cid not in CARD_NAME_OVERRIDES
        and card.get("official_listed") is not False
        and not is_valid_card_name(card.get("name", ""))
        and (card.get("url") or all_links.get(cid))
    ]
    # 1回の実行での再取得は最大25枚。残りは次回の定期実行に回し、長時間化を防ぐ。
    repair_targets = all_repair_targets[:25]
    deferred_repairs = max(0, len(all_repair_targets) - len(repair_targets))
    print(
        f"異常カード名の公式再取得対象: {len(repair_targets)}枚 / 次回へ繰越: {deferred_repairs}枚",
        flush=True,
    )
    if repair_targets:
        with ThreadPoolExecutor(max_workers=min(MAX_WORKERS, 4)) as executor:
            futures = {executor.submit(fetch_card, item): item for item in repair_targets}
            for index, future in enumerate(as_completed(futures), 1):
                cid, _, _ = futures[future]
                try:
                    refreshed = future.result()
                except Exception as exc:
                    print(f"カード名修復失敗 {cid}: {exc}", flush=True)
                    refreshed = None
                current = cards_by_id[cid]
                if refreshed and is_valid_card_name(refreshed.get("name", "")):
                    for key, value in refreshed.items():
                        if value not in (None, "", []):
                            current[key] = value
                    repaired_count += 1
                elif cid in CARD_NAME_OVERRIDES:
                    # 公式詳細に見出しが存在しない特殊カードは、照合済み名称を採用。
                    current["name"] = CARD_NAME_OVERRIDES[cid]
                    current["card_ruby"] = CARD_NAME_OVERRIDES[cid]
                    current["ruby_checked"] = True
                    current["ruby_source"] = "verified_override"
                    current["name_source"] = "dmwiki_verified"
                    repaired_count += 1
                    print(f"確認済み名称を適用 {cid}: {current['name']}", flush=True)
                if index % 10 == 0 or index == len(futures):
                    print(f"異常カード名の修復: {index}/{len(futures)} / 成功{repaired_count}", flush=True)
    print(f"ページ末尾情報の一括除去: {normalized_name_count}枚", flush=True)
    print(f"異常カード名の修復成功: {repaired_count}/{len(repair_targets)}枚", flush=True)

    missing_ids = set(all_links) - set(cards_by_id)
    if missing_ids:
        sample = ", ".join(sorted(missing_ids)[:10])
        raise RuntimeError(
            f"新規カード詳細の取得漏れが{len(missing_ids)}枚あります（例: {sample}）。"
            "不完全なカードデータで既存cards.jsonを上書きしないため中止します。"
        )

    # 読み取得は印刷版ごとではなく、同じ正式カード名ごとに1回だけ行う。
    groups = {}
    for card in cards_by_id.values():
        card_name = clean_card_name(card.get("name", ""))
        if not card_name:
            continue
        groups.setdefault(card_name, []).append(card)

    now = datetime.now(timezone.utc)
    wiki_targets = []
    retry_candidates = []
    # 新規カードは毎回読み取得を実施。既存の機械生成読みも7日ごとに再照合し、
    # 取得元の復旧や別ソース追加後に、より正確な読みへ自動更新できるようにする。
    # 1回の実行での再照合は最大100種類に制限し、長時間化とアクセス集中を防ぐ。
    new_card_names = {
        clean_card_name(card.get("name", ""))
        for card in new_cards
        if clean_card_name(card.get("name", ""))
    }
    for card_name, group in groups.items():
        verified_reading = CARD_RUBY_OVERRIDES.get(card_name)
        if verified_reading:
            for card in group:
                card["card_ruby"] = verified_reading
                card["ruby_checked"] = True
                card["ruby_source"] = "verified_override"
                card["ruby_attempted_at"] = now.isoformat(timespec="seconds")
            continue

        existing_reading = next((
            c.get("card_ruby") for c in group
            if c.get("card_ruby") and c.get("ruby_source") not in ("generated", "fallback")
        ), "")
        if existing_reading:
            for card in group:
                card["card_ruby"] = existing_reading
                card["ruby_checked"] = True
                card["ruby_source"] = card.get("ruby_source") or "existing"
            continue

        if not re.search(r"[一-龯々〆ヵヶ]", card_name):
            for card in group:
                card["card_ruby"] = card_name
                card["ruby_checked"] = True
                card["ruby_source"] = "identity"
            continue

        if card_name in new_card_names:
            wiki_targets.append(card_name)
            continue

        # 既存の機械生成読みは期限が来たものだけ再照合候補にする。
        if any(c.get("card_ruby") for c in group):
            force_retry = os.environ.get("RUBY_FORCE_RETRY") == "1"
            if any(
                c.get("ruby_source") in ("generated", "fallback")
                and (force_retry or not ruby_attempt_is_recent(c, now))
                for c in group
            ):
                retry_candidates.append(card_name)
            continue

        fallback = generate_fallback_reading(card_name)
        attempted_at = now.isoformat(timespec="seconds")
        for card in group:
            card["card_ruby"] = fallback
            card["ruby_checked"] = bool(fallback)
            card["ruby_source"] = "generated" if fallback else "not_found"
            card["ruby_attempted_at"] = attempted_at

    retry_candidates.sort()
    retry_batch = int(os.environ.get("RUBY_RETRY_BATCH", str(RUBY_RETRY_BATCH)))
    official_retry_targets = retry_candidates[:retry_batch]
    print(f"機械生成ルビの再照合候補: {len(retry_candidates)}種類", flush=True)

    # 既存の機械生成読みは、まず保存済みの公式カードURLから読みを再取得する。
    # 公式で確認できなかったカードだけ、従来どおりDM Wikiへ進む。
    official_results = {}
    if official_retry_targets:
        print(
            f"公式ルビ再確認対象: {len(official_retry_targets)}種類",
            flush=True,
        )
        with ThreadPoolExecutor(max_workers=MAX_WORKERS) as executor:
            futures = {}
            for card_name in official_retry_targets:
                representative = next(
                    (card for card in groups[card_name] if card.get("url")),
                    groups[card_name][0],
                )
                futures[executor.submit(
                    fetch_official_reading,
                    (card_name, representative.get("url", "")),
                )] = card_name

            for index, future in enumerate(as_completed(futures), 1):
                card_name = futures[future]
                try:
                    official_results[card_name] = future.result() or ""
                except Exception as exc:
                    print(f"公式ルビ再確認エラー {card_name}: {exc}", flush=True)
                    official_results[card_name] = ""
                if index % 25 == 0 or index == len(futures):
                    found = sum(bool(value) for value in official_results.values())
                    print(
                        f"公式ルビ再確認: {index}/{len(futures)} / 成功{found}",
                        flush=True,
                    )

    attempted_at = now.isoformat(timespec="seconds")
    for card_name, reading in official_results.items():
        if reading:
            for card in groups[card_name]:
                card["card_ruby"] = reading
                card["ruby_checked"] = True
                card["ruby_source"] = "official"
                card["ruby_attempted_at"] = attempted_at
        else:
            wiki_targets.append(card_name)

    wiki_targets = list(dict.fromkeys(wiki_targets))
    print(f"DM Wiki読み取得対象: {len(wiki_targets)}種類", flush=True)
    wiki_results = {}
    if wiki_targets:
        with ThreadPoolExecutor(max_workers=WIKI_MAX_WORKERS) as executor:
            futures = {executor.submit(fetch_wiki_reading, name): name for name in wiki_targets}
            for index, future in enumerate(as_completed(futures), 1):
                card_name = futures[future]
                try:
                    wiki_results[card_name] = future.result() or ""
                except Exception as exc:
                    print(f"Wiki取得エラー {card_name}: {exc}", flush=True)
                    wiki_results[card_name] = ""
                if index % 100 == 0 or index == len(futures):
                    found = sum(bool(v) for v in wiki_results.values())
                    print(f"読み取得: {index}/{len(futures)} / 成功{found}", flush=True)

    # Wiki本体へのアクセスが拒否された場合、検索エンジンに残る記事見出しを
    # 少数ずつ確認する。カード名の一致を厳密に検証できた読みだけ採用する。
    search_results = {}
    search_targets = [name for name in wiki_targets if not wiki_results.get(name)]
    search_batch = int(os.environ.get("RUBY_SEARCH_BATCH", "30"))
    search_targets = search_targets[:search_batch]
    if search_targets:
        print(f"検索インデックス照合対象: {len(search_targets)}種類", flush=True)
        with ThreadPoolExecutor(max_workers=2) as executor:
            futures = {executor.submit(fetch_search_reading, name): name for name in search_targets}
            for index, future in enumerate(as_completed(futures), 1):
                name = futures[future]
                try:
                    search_results[name] = future.result() or ""
                except Exception as exc:
                    print(f"検索インデックス照合エラー {name}: {exc}", flush=True)
                    search_results[name] = ""
                if index % 10 == 0 or index == len(futures):
                    print(f"検索インデックス照合: {index}/{len(futures)} / 成功{sum(bool(v) for v in search_results.values())}", flush=True)

    attempted_at = now.isoformat(timespec="seconds")
    for card_name, group in groups.items():
        if card_name in wiki_results:
            reading = wiki_results[card_name] or search_results.get(card_name, "")
            for card in group:
                card["ruby_attempted_at"] = attempted_at
                if wiki_results[card_name]:
                    card["card_ruby"] = reading
                    card["ruby_checked"] = True
                    card["ruby_source"] = "dmwiki"
                elif reading:
                    card["card_ruby"] = reading
                    card["ruby_checked"] = True
                    card["ruby_source"] = "search_index"
                else:
                    fallback = generate_fallback_reading(card_name)
                    card["card_ruby"] = fallback
                    card["ruby_checked"] = bool(fallback)
                    card["ruby_source"] = "generated" if fallback else "not_found"
        elif any(c.get("card_ruby") and c.get("ruby_source") not in ("generated", "fallback") for c in group):
            reading = next(c["card_ruby"] for c in group if c.get("card_ruby") and c.get("ruby_source") not in ("generated", "fallback"))
            for card in group:
                card["card_ruby"] = reading
                card["ruby_checked"] = True
                card["ruby_source"] = card.get("ruby_source") or "existing"
        elif any(re.search(r"[一-龯々〆ヵヶ]", card_name) for _ in (0,)):
            fallback = generate_fallback_reading(card_name)
            for card in group:
                card["card_ruby"] = fallback
                card["ruby_checked"] = bool(fallback)
                card["ruby_source"] = "generated" if fallback else "not_found"

    cards = list(cards_by_id.values())
    cards.sort(key=lambda x: x.get("release_order", 999999999))

    # 一時ファイルへ完全に書き込んでから置換し、途中失敗でJSONを壊さない。
    cards_tmp = CARDS_FILE + ".tmp"
    ids_tmp = IDS_FILE + ".tmp"
    with open(cards_tmp, "w", encoding="utf-8") as f:
        json.dump(cards, f, ensure_ascii=False, indent=2)
    with open(ids_tmp, "w", encoding="utf-8") as f:
        json.dump(list(all_links.keys()), f, ensure_ascii=False, indent=2)
    os.replace(cards_tmp, CARDS_FILE)
    os.replace(ids_tmp, IDS_FILE)

    found_unique = sum(1 for group in groups.values() if any(c.get("card_ruby") for c in group))
    wiki_unique = sum(1 for group in groups.values() if any(c.get("ruby_source") == "dmwiki" for c in group))
    generated_unique = sum(1 for group in groups.values() if any(c.get("ruby_source") == "generated" for c in group))
    missing_ruby = len(groups) - found_unique
    print("========================================", flush=True)
    print(f"カード数: {len(cards)}枚", flush=True)
    print(f"新規取得: {len(new_cards)}枚", flush=True)
    print(f"異常カード名の修復: {repaired_count}枚", flush=True)
    print(f"ページ末尾情報の一括除去: {normalized_name_count}枚", flush=True)
    print(f"公式一覧外として保持: {archived_count}枚", flush=True)
    print(f"読みあり: {found_unique}/{len(groups)}種類", flush=True)
    print(f"Wiki確認ルビ: {wiki_unique}種類", flush=True)
    print(f"機械生成ルビ: {generated_unique}種類", flush=True)
    print(f"読み未取得: {missing_ruby}種類（7日後に再試行）", flush=True)
    print("========================================", flush=True)


if __name__ == "__main__":
    main()