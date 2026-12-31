import os as _os; _os.chdir(_os.path.dirname(_os.path.abspath(__file__)))  # пути ниже считаются от папки скрипта
"""Вежливый клиент Wikimedia Commons: одна сессия, один запрос за раз (и между запущенными рядом скриптами тоже), паузы по Retry-After, без повторов при отказе прокси."""
import fcntl, json, requests, tempfile, time, random, sys
from urllib.parse import urlsplit
UA = "AngkorGuide/0.1 (https://github.com/lbiryukov/angkor) python-requests"
TMP = _os.path.join(tempfile.gettempdir(), "angkor-wikimedia")
class OneAtATime(requests.Session):
    """Общий замок: пока один скрипт ждёт ответа, другой своего запроса не шлёт. Сервер попросил подождать — ждут все скрипты, а не только тот, кому он ответил."""
    def request(self, method, url, *a, **k):
        host = urlsplit(url).netloc
        while True:
            with open(TMP + ".lock", "w") as f:
                fcntl.flock(f, fcntl.LOCK_EX)
                try: until = json.load(open(TMP + ".json"))
                except (OSError, ValueError): until = {}
                left = until.get(host, 0) - time.time()
                if left <= 0:
                    r = super().request(method, url, *a, **k)
                    if r.status_code in (429, 503):
                        ra = r.headers.get("retry-after", "")
                        until[host] = time.time() + (float(ra) if ra.replace(".", "", 1).isdigit() else 5)
                        with open(TMP + ".json", "w") as g: json.dump(until, g)
                    return r
            time.sleep(min(left, 900) + random.random())   # ждём без замка: другой сервер ждать не просил
S = OneAtATime(); S.headers["User-Agent"] = UA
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
        time.sleep((float(ra) if ra.replace(".", "", 1).isdigit() else 5) + 1 + i + random.random())   # сколько просят, столько и ждём
    return None
def api(**params):
    params.update(format="json", formatversion=2)
    r = get("https://commons.wikimedia.org/w/api.php", params)
    try: return r.json() if r is not None else None
    except ValueError: return None
