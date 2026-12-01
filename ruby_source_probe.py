"""公式カード検索の「読み」検索が返すデータ構造を小規模に検証する。\n\n検索語は読み専用フィールドへ送信し、結果HTML内の読み属性も記録する。\n"""
import json
import re
import requests
from bs4 import BeautifulSoup
from urllib.parse import urljoin

BASE = "https://dm.takaratomy.co.jp"
URL = BASE + "/card/"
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
    response = requests.get(
        URL, params={"v": json.dumps(state, ensure_ascii=False)},
        headers=HEADERS, timeout=30,
    )
    response.raise_for_status()
    soup = BeautifulSoup(response.text, "html.parser")
    container = soup.select_one("#cardlist")
    if not container:
        print(f"PROBE term={term!r}: #cardlistなし / title={soup.title}")
        print(response.text[:2500])
        return

    links = []
    for a in container.select('a[href*="/card/detail/"]'):
        href = urljoin(BASE, a.get("href", ""))
        label = a.get_text(" ", strip=True)
        if href not in [x["url"] for x in links]:
            links.append({"name": label, "url": href})
    count_text = container.get_text(" ", strip=True)
    ruby_nodes = container.select("ruby, rt, [data-card-ruby], [data-ruby], [data-reading]")
    print(
        f"PROBE term={term!r}: status={response.status_code}, "
        f"result_links={len(links)}, ruby_nodes={len(ruby_nodes)}, "
        f"container_text={count_text[:500]!r}"
    )
    for item in links[:12]:
        print(f"RESULT {item['name']!r} {item['url']}")
    for node in ruby_nodes[:12]:
        print(f"RUBY_HTML {str(node)[:500]}")


if __name__ == "__main__":
    for query in ("がいあ", "すまっしゃー", "ちゅりす"):
        try:
            run_probe(query)
        except Exception as exc:
            print(f"PROBE_ERROR term={query!r}: {type(exc).__name__}: {exc}")
