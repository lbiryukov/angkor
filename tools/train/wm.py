import os as _os; _os.chdir(_os.path.dirname(_os.path.abspath(__file__)))  # пути ниже считаются от папки скрипта
"""Вежливый клиент Wikimedia Commons: одна сессия, один запрос за раз, паузы по Retry-After, без повторов при отказе прокси."""
import requests, time, random, sys
UA = "AngkorGuide/0.1 (https://github.com/lbiryukov/angkor) python-requests"
S = requests.Session(); S.headers["User-Agent"] = UA
class Blocked(Exception): pass
def get(url, params=None, tries=15, pause=1.0):
    for i in range(tries):
        time.sleep(pause)
        try:
            r = S.get(url, params=params, timeout=60)
        except requests.exceptions.ProxyError as e:
            raise Blocked(str(e)[:200])
        except requests.RequestException as e:
            time.sleep(5 + 5 * i); continue
        if r.status_code == 200: return r
        if r.status_code in (400, 403, 404): return None
        ra = r.headers.get("retry-after", "")
        time.sleep(min(90, (float(ra) if ra.replace(".", "", 1).isdigit() else 5) + 1 + i + random.random()))
    return None
def api(**params):
    params.update(format="json", formatversion=2)
    r = get("https://commons.wikimedia.org/w/api.php", params)
    try: return r.json() if r is not None else None
    except ValueError: return None
