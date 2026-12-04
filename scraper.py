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