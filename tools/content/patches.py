import os as _os; _os.chdir(_os.path.dirname(_os.path.abspath(__file__)))  # пути ниже считаются от папки скрипта
"""Правки поверх текстов субагентов: то, что я сверил сам (поиск, OpenStreetMap). Вызывается из merge.py."""
import re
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
def apply(objs):
    o = objs.get("angkor-wat")
    if o:
        rep(o, "tips", "Раньше его закрывали в буддийские святые дни, около четырёх раз в месяц.", "С июня 2026 года Бакан открыт каждый день, кроме второй половины дня 14-го и 28-го числа: в эти дни с 13:00 наверх не пускают, идёт консервация. Раньше его закрывали в буддийские святые дни.")
        drop_unc(o, r"^Бакан: по заголовку"); o["uncertain"].append("Порядок доступа на Бакан сверен по сообщению агентства AKP от 13 июня 2026 года; более поздних изменений не искал.")
        add_src(o, "AKP: ежедневный доступ на Бакан, июнь 2026", "https://akp.gov.kh/post/detail/372980")
    o = objs.get("ta-som")
    if o:
        rep(o, "s", "Он известен восточными воротами, которые оплёл корнями фикус-душитель.", "Он был известен восточными воротами, которые оплёл корнями фикус-душитель; к 2025 году дерево спилили, чтобы сберечь башню.")
        rep(o, "m", "крону могли с тех пор срезать", "к 2025 году дерево спилили")
        rep(o, "l", "На карте OpenStreetMap есть пометка, что фотогеничное дерево над этими воротами спилено. Путеводители 2025 года всё ещё описывают ворота с корнями.", "Дерево над этими воротами спилили: об этом пишут посетители с начала 2025 года, и так же отмечено на карте OpenStreetMap. Многие путеводители всё ещё показывают ворота с живым деревом.")
        for p in o.get("pts", []):
            if p.get("t") == "Восточные ворота с фикусом":
                p["t"] = "Восточные ворота, где росло дерево"
                p["d"] = p["d"].replace("Дерево могли подрезать или спилить; тогда ищи следы корней на камне и лица на башне.", "Дерево спилили; ищи следы корней на камне и лица на башне.")
        rep(o, "tips", "Если едешь только ради дерева, заранее посмотри свежие фотографии: по одной из пометок на карте, его спилили.", "Знаменитого дерева на восточных воротах больше нет: его спилили. Ворота с ликами стоит посмотреть и без него.")
        rep(o, "light", "Утром: восточные ворота с фикусом освещены снаружи.", "Утром восточные ворота освещены снаружи.")
        rep(o, "light", "После обеда дерево оказывается против света", "После обеда они оказываются против света")
        drop_unc(o, r"Состояние фикуса"); o["uncertain"].append("Дерево на восточных воротах спилено: это видно по отзывам посетителей за 2025 год и по пометке в OpenStreetMap. Точной даты и официального сообщения не нашёл.")
    o = objs.get("beng-mealea")
    if o:
        rep(o, "tips", "Храм входит в Angkor Pass с 2020 года, раньше здесь был свой билет; перед поездкой уточни это в кассе, потому что других касс рядом может не быть.", "Храм входит в Angkor Pass, отдельного билета не нужно. Пропуск купи заранее, в Сием-Рипе или онлайн.")
        drop_unc(o, r"^Билет:|Координаты|координаты"); o["uncertain"].append("То, что храм входит в Angkor Pass, сверено по странице helloangkor.com (обновлена в феврале 2026 года).")
        add_src(o, "Hello Angkor: цены на билеты, 2026", "https://helloangkor.com/angkor-ticket-prices/")
        o["lat"], o["lon"], o["coordSource"] = 13.47587, 104.22916, "OpenStreetMap"
    o = objs.get("koh-ker")
    if o:
        drop_unc(o, r"Цена билета|Координаты|координаты"); o["uncertain"].append("Цена 15 долларов сверена по двум сайтам за 2026 год; часы 7:30–17:30 не подтверждены.")
        o["lat"], o["lon"], o["coordSource"] = 13.78352, 104.53824, "OpenStreetMap"
    o = objs.get("phnom-kulen")
    if o:
        rep(o, "tips", "примерно до 11 пускают только вверх, после полудня только вниз", "вверх пускают с 7:00 до 11:00 (по другим данным, до 11:30), после полудня только вниз")
        drop_unc(o, r"Цена билета|Координаты|координаты"); o["uncertain"].append("Цена 20 долларов сверена по сайту kulenrevealed.org (октябрь 2026 года). Конец подъёма по дороге называют по-разному: 11:00 и 11:30. Часы посещения не подтверждены.")
        add_src(o, "Kulen Revealed: билет на Пном Кулен, 2026", "https://kulenrevealed.org/what-is-the-phnom-kulen-national-park-entrance-fee")
        o["lat"], o["lon"], o["coordSource"] = 13.5665, 104.109, "OpenStreetMap"
    o = objs.get("kbal-spean")
    if o: o.setdefault("uncertain", []).append("Часы сверены по helloangkor.com: тропа открывается в 7:30, последний вход в 15:00.")
    o = objs.get("west-mebon")
    if o: add_src(o, "Cambodianess: открытие Западного Мебона, ноябрь 2026", "https://www.cambodianess.com/index.php/article/west-mebon-restoration-opens-new-chapter-in-cambodia-france-heritage-cooperation")
    o = objs.get("khleangs")
    if o: o["lat"], o["lon"], o["r"] = 13.4458, 103.8608, 200
