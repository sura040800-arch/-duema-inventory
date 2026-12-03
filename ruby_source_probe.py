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
        page.goto(BASE, wait_until="commit", timeout=60000)
        page.wait_for_selector('#search_cond input[name="keyword"]', state="attached", timeout=120000)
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
        selected_types = page.locator('#search_cond input[name="keyword_type[]"]:checked').evaluate_all(
            "els => els.map(el => el.value)"
        )
        if selected_types != ["card_ruby"]:
            raise RuntimeError(f"読み検索の選択に失敗: {selected_types}")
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
        for link in data["links"][:3]:
            page.goto(link["href"], wait_until="commit", timeout=60000)
            page.wait_for_selector("h3.card-name", state="attached", timeout=60000)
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
            print(f"PROBE_ERROR term={query!r}: {type(exc).__name__}: {exc}", flush=True)
            raise
