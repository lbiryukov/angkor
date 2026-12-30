import os as _os; _os.chdir(_os.path.dirname(_os.path.abspath(__file__)))  # пути ниже считаются от папки скрипта
"""Правки поверх текстов субагентов: то, что я сверил сам (поиск, OpenStreetMap). Вызывается из merge.py."""
import json, re
def rep(o, key, old, new, idx=None):
    """Заменяет подстроку в строковом поле или в элементе списка; печатает, если не нашла."""
    v = o.get(key)
    if isinstance(v, str):
        if old not in v: print("  ПРАВКА НЕ ЛЕГЛА", o["id"], key, old[:40]); return
        o[key] = v.replace(old, new)
    elif isinstance(v, list):
        hit = False
        for i, x in enumerate(v):
            if isinstance(x, str) and old in x: v[i] = x.replace(old, new); hit = True
            elif isinstance(x, dict):
                for kk, vv in x.items():
                    if isinstance(vv, str) and old in vv: x[kk] = vv.replace(old, new); hit = True
                    elif isinstance(vv, list):
                        for j, s in enumerate(vv):
                            if isinstance(s, str) and old in s: vv[j] = s.replace(old, new); hit = True
        if not hit: print("  ПРАВКА НЕ ЛЕГЛА", o["id"], key, old[:40])
def drop_unc(o, pat):
    o["uncertain"] = [u for u in o.get("uncertain", []) if not re.search(pat, u, re.I)]
def add_src(o, title, url):
    o.setdefault("sources", [])
    if not any(s.get("url") == url for s in o["sources"]): o["sources"].insert(0, {"title": title, "url": url})
# Сверка декабря 2026 года. verified.json: правки с источником и цитируемым фактом; unverified.json: что подтвердить не удалось.
# Правки, у которых источник только persee.fr, включены по решению владельца. Новых запросов туда не делать: robots.txt запрещает автоматический доступ. Выключить: USE_PERSEE = False.
USE_PERSEE = True
VER = json.load(open("verified.json", encoding="utf-8"))
STALE = re.compile(r"^Текст написан по знаниям модели|^Текст написан моделью")
HOURS_NOTE = "Часы 7:30–17:30 взяты по страницам APSARA и Angkor Enterprise для храмов парка. Часть путеводителей пишет 6:00–18:30, официально это не подтвердилось."
# места со своими официальными часами (минуты от полуночи)
HOURS = {"angkor-wat": (300, 1050), "srah-srang": (300, 1050), "pre-rup": (300, 1140), "phnom-bakheng": (300, 1140), "phnom-krom": (360, 1140),
         "preah-khan": (420, 1110), "beng-mealea": (360, 1110), "west-mebon": (390, 1050), "south-gate": (None, None)}
def sub(v, old, new):
    """Замена во всех строках вложенной структуры; возвращает (значение, число замен)."""
    if isinstance(v, str): return v.replace(old, new), v.count(old)
    if isinstance(v, list): r = [sub(x, old, new) for x in v]; return [x for x, _ in r], sum(n for _, n in r)
    if isinstance(v, dict): r = {k: sub(x, old, new) for k, x in v.items()}; return {k: x for k, (x, _) in r.items()}, sum(n for _, n in r.values())
    return v, 0
def verified(o, oid):
    """Накладывает правки из verified.json на объект (или на base.json при oid = "_base")."""
    for e in VER["edits"]:
        if e["id"] != oid or (e["persee"] and not USE_PERSEE): continue
        m = re.match(r'"(\w+)": ?(.*)$', e["new"], re.S) if re.match(r'"\w+":', e["old"]) else None
        if m and oid != "_base": o[m.group(1)] = json.loads(m.group(2)); continue
        if m: next(r for r in o["routes"] if r["id"] == "grand")[m.group(1)] = json.loads(m.group(2)); continue
        new, n = sub(o, e["old"], e["new"])
        if n != 1: print("  ПРАВКА НЕ ЛЕГЛА", oid, n, e["old"][:50])
        o.update(new)
def hours(o):
    if o["id"] in HOURS: o["open"], o["close"] = HOURS[o["id"]]
    elif (o.get("open"), o.get("close")) == (360, 1110): o["open"], o["close"] = 450, 1050; o["uncertain"].insert(1, HOURS_NOTE)
def status(o):
    """Первая строка «Спорного и непроверенного»: сколько утверждений сверено."""
    c = VER["stat"].get(o["id"], {}); n = sum(c.values())
    if not n: return
    unc = [u for u in o.get("uncertain", []) if not STALE.search(u)]
    o["uncertain"] = ["Текст написан моделью, в декабре 2026 года сверен по открытым источникам. Проверено утверждений: %d. Подтвердились %d, ошибочны или устарели %d, источники расходятся по %d, не удалось подтвердить %d." % (n, c.get("confirmed", 0), c.get("wrong", 0), c.get("disputed", 0), c.get("unverified", 0))] + unc
def routes(base):
    """Большой круг теперь начинается в 7:00, полчаса взяты из обеда, чтобы успеть на Бакхенг к 16:30."""
    st = next(r for r in base["routes"] if r["id"] == "grand")["stops"]
    next(s for s in st if s.get("label", "").startswith("Обед"))["min"] = 150
    b = next(s for s in st if s.get("id") == "phnom-bakheng"); b["note"] = "Подъём пешком занимает 15–20 минут. Число людей наверху могут ограничить."
def apply(objs):
    for i, x in objs.items():
        verified(x, i); status(x); hours(x)
    o = objs.get("angkor-wat")
    if o:
        rep(o, "tips", "Раньше его закрывали в буддийские святые дни, около четырёх раз в месяц.", "С июня 2026 года Бакан открыт каждый день, кроме второй половины дня 14-го и 28-го числа: в эти дни с 13:00 наверх не пускают, идёт консервация. Раньше его закрывали в буддийские святые дни.")
        drop_unc(o, r"^Бакан: по заголовку"); o["uncertain"].append("Порядок доступа на Бакан сверен по сообщению агентства AKP от 13 июня 2026 года; более поздних изменений не искал.")
        add_src(o, "AKP: ежедневный доступ на Бакан, июнь 2026", "https://akp.gov.kh/post/detail/372980")
    o = objs.get("beng-mealea")
    if o:
        drop_unc(o, r"^Билет:|Координаты|координаты"); o["uncertain"].append("Билет: Angkor Enterprise продаёт на этот храм отдельный за 10 долларов (проверено 30 декабря 2026 года), а helloangkor.com в феврале 2026 года писал, что хватает Angkor Pass.")
        add_src(o, "Angkor Enterprise: виды билетов", "https://www.angkorenterprise.gov.kh/en/available-tickets")
        o["lat"], o["lon"], o["coordSource"] = 13.47587, 104.22916, "OpenStreetMap"
    o = objs.get("koh-ker")
    if o:
        drop_unc(o, r"Цена билета|Координаты|координаты"); o["uncertain"].append("Цена 15 долларов сверена по сайту Angkor Enterprise (30 декабря 2026 года). Часы там двух видов: 6:00–18:30 у билета и 7:00–18:30 на страницах храмов. В карточке осторожные 7:30–17:30.")
        o["uncertain"].append("В марте 2024 года на пирамиду временно не пускали из-за ремонта лестницы. Открыта ли она сейчас, не подтверждено: спроси в кассе.")
        add_src(o, "Angkor Enterprise: виды билетов", "https://www.angkorenterprise.gov.kh/en/available-tickets")
        o["lat"], o["lon"], o["coordSource"] = 13.78352, 104.53824, "OpenStreetMap"
    o = objs.get("phnom-kulen")
    if o:
        rep(o, "tips", "примерно до 11 пускают только вверх, после полудня только вниз", "вверх пускают с 7:00 до 11:00 (по другим данным, до 11:30), после полудня только вниз")
        drop_unc(o, r"Цена билета|Координаты|координаты"); o["uncertain"].append("Цена 20 долларов сверена по сайту kulenrevealed.org (октябрь 2026 года). Конец подъёма по дороге называют по-разному: 11:00 и 11:30. Часы посещения не подтверждены.")
        add_src(o, "Kulen Revealed: билет на Пном Кулен, 2026", "https://kulenrevealed.org/what-is-the-phnom-kulen-national-park-entrance-fee")
        o["lat"], o["lon"], o["coordSource"] = 13.5665, 104.109, "OpenStreetMap"
    o = objs.get("kbal-spean")
    if o:
        o["ticket"] = "separate"
        rep(o, "tips", "Нужен тот же Angkor Pass, его проверяют внизу.", "Angkor Enterprise продаёт сюда отдельный билет за 5 долларов. Хватит ли Angkor Pass, на сайте не сказано: спроси в кассе.")
        drop_unc(o, r"^Часы 7:30")
        o["uncertain"].append("Часы расходятся: APSARA пишет 7:30–15:00, Angkor Enterprise 6:00–18:30 у билета и 7:00–18:30 на странице места. Последний вход в 15:00 указывает и helloangkor.com.")
        add_src(o, "Angkor Enterprise: виды билетов", "https://www.angkorenterprise.gov.kh/en/available-tickets")
    o = objs.get("west-mebon")
    if o: add_src(o, "Cambodianess: открытие Западного Мебона, ноябрь 2026", "https://www.cambodianess.com/index.php/article/west-mebon-restoration-opens-new-chapter-in-cambodia-france-heritage-cooperation")
    o = objs.get("khleangs")
    if o: o["lat"], o["lon"], o["r"] = 13.4458, 103.8608, 200
    o = objs.get("ta-prohm")
    if o:
        rep(o, "light", "С 6:00 до 7:30 или после 16:00", "Сразу после открытия, в 7:30, или после 16:00")
        rep(o, "tips", "Храм открывается в 6:00.", "По сайту APSARA, храмы открываются в 7:30.")
    o = objs.get("srah-srang")
    if o: rep(o, "l", "Кавиндраримантхана", "Кавиндрариматхана")
    o = objs.get("prei-monti")
    if o: o["king"] = None; o["open"], o["close"] = 450, 1050
    o = objs.get("phnom-bakheng")
    if o:   # лимит 300 человек официально не подтверждён
        rep(o, "s", "и число людей наверху ограничено", "и число людей наверху могут ограничить")
        rep(o, "l", "а число посетителей наверху ограничили тремя сотнями одновременно", "а число посетителей наверху, как пишут путеводители, ограничили тремя сотнями одновременно")
        rep(o, "tips", "когда наверху 300 человек, остальных ставят в очередь", "путеводители пишут о лимите в 300 человек, остальные ждут в очереди")
