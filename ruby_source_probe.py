"""公式カード検索の読み専用検索をブラウザ実行し、通信先と結果HTMLを調査する。\n実際の検索後にカード一覧と読み関連属性を確認する。"""
import json
from urllib.parse import urlencode
from playwright.sync_api import sync_playwright

BASE = "https://dm.takaratomy.co.jp/card/"
HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    )
}


def run_probe(term):
    state = {
        "suggest": "on",
        "keyword": term,
        "keyword_type": ["card_ruby"],
        "culture_cond": ["単色", "多色"],
        "pagenum": "1",
        "samename": "show",
        "sort": "release_new",
    }
    url = BASE + "?" + urlencode({"v": json.dumps(state, ensure_ascii=False)})
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=["--no-sandbox", "--disable-dev-shm-usage"])
        page = browser.new_page(user_agent=HEADERS["User-Agent"])
        requests = []
        page.on("request", lambda req: requests.append(req.url))
        page.goto(url, wait_until="domcontentloaded", timeout=60000)
        page.wait_for_timeout(5000)
        data = page.evaluate("""() => {
          const root = document.querySelector('#cardlist');
          const links = root ? [...root.querySelectorAll('a[href*="/card/detail/"]')].slice(0,15).map(a => ({
            text: (a.innerText || a.textContent || '').trim(),
            href: a.href,
            html: a.parentElement ? a.parentElement.outerHTML.slice(0,1200) : a.outerHTML.slice(0,1200)
          })) : [];
          return {
            title: document.title,
            body: root ? root.innerText.slice(0,1000) : 'NO_CARDLIST',
            links,
            scripts: [...document.scripts].map(s => s.src).filter(Boolean),
            ruby: root ? [...root.querySelectorAll('ruby,rt,[data-card-ruby],[data-ruby],[data-reading]')].map(x=>x.outerHTML) : []
          };
        }""")
        print(f"PROBE term={term!r} url={url}")
        print("NETWORK", json.dumps(requests, ensure_ascii=False))
        print("RESULT", json.dumps(data, ensure_ascii=False))
        browser.close()


if __name__ == "__main__":
    for query in ("がいあ", "すまっしゃー", "ちゅりす"):
        try:
            run_probe(query)
        except Exception as exc:
            print(f"PROBE_ERROR term={query!r}: {type(exc).__name__}: {exc}")
