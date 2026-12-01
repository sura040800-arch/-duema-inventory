"""公式カード検索の読み専用検索をブラウザ実行し、検索JSと結果HTMLを調査する。"""
import json
import re
from urllib.parse import urlencode
from playwright.sync_api import sync_playwright

BASE = "https://dm.takaratomy.co.jp/card/"
SEARCH_JS = "https://dm.takaratomy.co.jp/common/js/search.js"
HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    )
}


def run_probe(term):
    state = {
        "suggest": "on", "keyword": term, "keyword_type": ["card_ruby"],
        "culture_cond": ["単色", "多色"], "pagenum": "1",
        "samename": "show", "sort": "release_new",
    }
    url = BASE + "?" + urlencode({"v": json.dumps(state, ensure_ascii=False)})
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=["--no-sandbox", "--disable-dev-shm-usage"])
        page = browser.new_page(user_agent=HEADERS["User-Agent"])
        requests = []
        page.on("request", lambda req: requests.append(req.url))
        page.goto(url, wait_until="domcontentloaded", timeout=60000)
        page.wait_for_timeout(3000)
        js = page.request.get(SEARCH_JS, timeout=30000).text()
        for pattern in ("keyword_type", "card_ruby", "cardlist", "pagenum", "ajax", "search"):
            matches = [m.start() for m in re.finditer(pattern, js, re.I)]
            for pos in matches[:5]:
                print(f"JS_SNIP {pattern}: {js[max(0,pos-450):pos+900]}")
        data = page.evaluate("""() => ({
          forms: [...document.forms].map(f=>({action:f.action,method:f.method,html:f.outerHTML.slice(0,5000)})),
          inputs: [...document.querySelectorAll('input')].map(x=>({name:x.name,id:x.id,type:x.type,value:x.value,checked:x.checked,outer:x.outerHTML})),
          buttons: [...document.querySelectorAll('button,input[type=submit],a')].filter(x=>/検索/.test(x.innerText||x.value||'')).map(x=>x.outerHTML),
          cards: [...document.querySelectorAll('#cardlist a[href*="/card/detail/"]')].slice(0,5).map(a=>({href:a.href,html:a.parentElement.outerHTML.slice(0,700)})),
          body: document.querySelector('#cardlist')?.innerText.slice(0,500) || 'NO_CARDLIST'
        })""")
        print(f"PROBE term={term!r} url={url}")
        print("NETWORK", json.dumps([x for x in requests if "card" in x or "search" in x], ensure_ascii=False))
        print("DOM", json.dumps(data, ensure_ascii=False))
        browser.close()


if __name__ == "__main__":
    run_probe("がいあ")
