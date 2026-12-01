"""公式カード検索のフォームを実際に送信し、読み検索結果を確認する。"""
import json
from urllib.parse import quote
from playwright.sync_api import sync_playwright

BASE = "https://dm.takaratomy.co.jp/card/"
HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    )
}


def run_probe(term):
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=["--no-sandbox", "--disable-dev-shm-usage"])
        page = browser.new_page(user_agent=HEADERS["User-Agent"])
        requests = []
        page.on("request", lambda req: requests.append({
            "url": req.url,
            "method": req.method,
            "post": req.post_data[:2000] if req.post_data else "",
        }))
        page.goto(BASE, wait_until="domcontentloaded", timeout=60000)
        page.locator('input[name="keyword"]').fill(term)
        page.evaluate("""() => {
          const boxes = [...document.querySelectorAll('#search_cond input[name="keyword_type[]"]')];
          for (const box of boxes) {
            box.checked = box.value === 'card_ruby';
            box.dispatchEvent(new Event('change', { bubbles: true }));
          }
          const form = document.querySelector('#search_cond');
          const submit = form.querySelector('input.submitBtn01');
          form.requestSubmit(submit);
        }""")
        page.wait_for_load_state("domcontentloaded", timeout=60000)
        page.wait_for_timeout(2500)
        data = page.evaluate("""() => {
          const root = document.querySelector('#cardlist');
          const links = root ? [...root.querySelectorAll('a[href*="/card/detail/"]')].map(a => ({
            href: a.href,
            id: new URL(a.href).searchParams.get('id'),
            html: a.parentElement ? a.parentElement.outerHTML.slice(0,700) : a.outerHTML
          })) : [];
          return {
            url: location.href,
            title: document.title,
            keyword: document.querySelector('input[name="keyword"]')?.value,
            checkedTypes: [...document.querySelectorAll('input[name="keyword_type[]"]:checked')].map(x=>x.value),
            count: links.length,
            links: links.slice(0,30),
            pageText: root ? root.innerText.slice(0,800) : 'NO_CARDLIST',
            ruby: root ? [...root.querySelectorAll('ruby,rt,[data-card-ruby],[data-ruby],[data-reading]')].map(x=>x.outerHTML) : []
          };
        }""")
        relevant = [x for x in requests if "/card/" in x["url"] and "google" not in x["url"]]
        print(f"PROBE term={term!r}")
        print("REQUESTS", json.dumps(relevant[-12:], ensure_ascii=False))
        print("RESULT", json.dumps(data, ensure_ascii=False))
        if term == "がいあ":
            wiki_title = "《大勇者「大地の猛攻」》"
            wiki_urls = [
                "https://m.dmwiki.net/" + quote(wiki_title, safe=""),
                "https://m.dmwiki.net/?cmd=read&page=" + quote(wiki_title, safe=""),
                "https://m.dmwiki.net/?cmd=source&page=" + quote(wiki_title, safe=""),
            ]
            for wiki_url in wiki_urls:
                try:
                    response = page.goto(wiki_url, wait_until="domcontentloaded", timeout=60000)
                    page.wait_for_timeout(500)
                    info = page.evaluate("""() => ({
                      url: location.href,
                      title: document.title,
                      h1: [...document.querySelectorAll('h1,h2,h3')].slice(0,8).map(x=>x.innerText),
                      body: document.body.innerText.slice(0,1800),
                      ruby: [...document.querySelectorAll('ruby,rt,[class*=ruby]')].slice(0,20).map(x=>x.outerHTML)
                    })""")
                    print("WIKI_PROBE", response.status if response else None, json.dumps(info, ensure_ascii=False))
                except Exception as exc:
                    print("WIKI_PROBE_ERROR", wiki_url, type(exc).__name__, str(exc))
        for link in data["links"][:3]:
            page.goto(link["href"], wait_until="domcontentloaded", timeout=60000)
            page.wait_for_timeout(500)
            detail = page.evaluate("""() => ({
              title: document.title,
              text: document.body.innerText.slice(0,1800),
              ruby: [...document.querySelectorAll('ruby, rt, [class*=\"ruby\"], [class*=\"name\"]')].slice(0,30).map(x=>x.outerHTML.slice(0,500))
            })""")
            print("DETAIL", link["id"], json.dumps(detail, ensure_ascii=False))
        browser.close()


if __name__ == "__main__":
    for query in ("がいあ", "すまっしゃー", "ちゅりす"):
        try:
            run_probe(query)
        except Exception as exc:
            print(f"PROBE_ERROR term={query!r}: {type(exc).__name__}: {exc}")
