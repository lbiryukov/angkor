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
# Правки, у которых источник только persee.fr, включены по решению владельца. Выключить: USE_PERSEE = False.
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
        # место дерева: снимки «Ta Prohm - Gopura IV E» на Commons и геометки снимков ещё двух авторов сходятся у ворот четвёртой ограды
        rep(o, "pts", "Восточный гопурам внутренних галерей, со стороны двора", "Восточный гопурам четвёртой ограды, сразу за Залом танцовщиц, со стороны храма")
    o = objs.get("preah-khan")
    if o:   # OpenStreetMap: дорога way/19728203 закрыта для машин и мотоциклов (правка по осмотру на месте, 18.09.2026), стоянка way/1575771316
        rep(o, "tips", "и договорись, чтобы водитель ждал у восточного входа.", "и договорись, чтобы водитель ждал на стоянке Большого круга, к северо-востоку от храма. К самим восточным воротам, судя по OpenStreetMap (осень 2026 года), машинам и тук-тукам нельзя: от ворот до стоянки около 650 м пешком по дороге на север.")
    o = objs.get("srah-srang")
    if o: rep(o, "l", "Кавиндраримантхана", "Кавиндрариматхана")
    o = objs.get("prei-monti")
    if o: o["king"] = None; o["open"], o["close"] = 450, 1050
    o = objs.get("phnom-bakheng")
    if o:   # лимит 300 человек официально не подтверждён
        rep(o, "s", "и число людей наверху ограничено", "и число людей наверху могут ограничить")
        rep(o, "l", "а число посетителей наверху ограничили тремя сотнями одновременно", "а число посетителей наверху, как пишут путеводители, ограничили тремя сотнями одновременно")
        rep(o, "tips", "когда наверху 300 человек, остальных ставят в очередь", "путеводители пишут о лимите в 300 человек, остальные ждут в очереди")
    second_pass(objs)
    by_photos(objs)
def para(o, old, extra):
    """Дописывает extra в конец абзаца, где встречается old."""
    for s in o["long"] if "long" in o else o["l"]:
        for i, p in enumerate(s["p"]):
            if old in p: s["p"][i] = p + " " + extra; return
    print("  ПРАВКА НЕ ЛЕГЛА", o["id"], "para", old[:40])
def second_pass(objs):
    """Второй проход 30 декабря 2026 года: The Star, Cambodianess, Kulen Revealed, PLOS ONE. Каждая правка сверена по прочитанной странице."""
    star = "https://www.thestar.com.my/aseanplus/aseanplus-news/"
    camb = "https://www.cambodianess.com/index.php/article/"
    note = HOURS_NOTE + " В августе 2024 года премьер-министр утвердил новые часы, но The Star называет только Ангкор-Ват, Пном Бакхенг, Пре Руп и Пном Кром."
    for x in objs.values(): x["uncertain"] = [note if u == HOURS_NOTE else u for u in x["uncertain"]]
    o = objs.get("phnom-kulen")
    if o:
        rep(o, "tips", "вверх пускают с 7:00 до 11:00 (по другим данным, до 11:30), после полудня только вниз", "вверх пускают с 7:00 до 11:00, вниз примерно с 11:45")
        rep(o, "tips", "Билет отдельный, 20 долларов для иностранцев; Angkor Pass не действует.", "Билет отдельный, 20 долларов для иностранцев, оплата только наличными; Angkor Pass не действует. В городе, в офисе парка при City Angkor Hotel, билет продают со скидкой.")
        o["tips"].append("С Бенг Меалеа гору связывает новая дорога с двусторонним движением: около 25 км, минут сорок. Там расписания подъёма нет.")
        drop_unc(o, r"^Цена 20 долларов"); o["uncertain"].append("Цена, расписание дороги и время в пути сверены по одному источнику: сайту местного туроператора Kulen Revealed (октябрь 2026 года). Часы посещения самой горы не подтверждены.")
        add_src(o, "Kulen Revealed: как доехать до Пном Кулена, 2026", "https://kulenrevealed.org/how-to-get-to-phnom-kulen-mountain/")
    o = objs.get("beng-mealea")
    if o:
        o["tips"].append("Больше всего людей с 9 до 11 часов. С Пном Куленом храм связывает новая дорога, около сорока минут на машине.")
        add_src(o, "The Star: три храма в стороне от Ангкор-Вата, декабрь 2026", star + "2026/12/03/beyond-angkor-wat-three-remarkable-temples-worth-exploring-in-siem-reap")
    o = objs.get("west-mebon")
    if o:
        rep(o, "l", "затем в Миннеаполисе. В октябре 2026 года он был на выставке в Сан-Франциско, последней перед возвращением домой.", "затем в Миннеаполисе и Вашингтоне. Последняя выставка перед возвращением домой идёт в Сан-Франциско до 25 января 2027 года.")
        rep(o, "tips", "В Пномпене спроси в Национальном музее, вернулся ли бронзовый Вишну с зарубежных выставок.", "Бронзового Вишну в Пномпене пока нет: до 25 января 2027 года он в Сан-Франциско. Потом спроси о нём в Национальном музее.")
        drop_unc(o, r"^Вернулся ли Вишну")
        rep(o, "uncertain", "То, что нужен Angkor Pass, следует из общих правил Angkor Enterprise, отдельной страницы о храме там нет.", "Что нужен Angkor Pass и его проверяют, пишет The Star 3 декабря 2026 года.")
        add_src(o, "Cambodianess: Вишну в Сан-Франциско, октябрь 2026", "https://cambodianess.com/article/the-reclining-vishnu-on-display-in-san-francisco-before-returning-home")
    o = objs.get("leper-king")
    if o:
        para(o, "Правая рука раньше, вероятно, держала", "Национальный музей Камбоджи датирует её концом VIII века: она намного старше террасы. В ночь на 15 марта 1967 года статуе пытались отпилить голову, после этого подлинник увезли в музей.")
        add_src(o, "Cambodianess: статуя Ямы, текст Национального музея", "https://cambodianess.com/article/statue-of-yama-known-as-the-leper-king")
    o = objs.get("phnom-krom")
    if o:
        para(o, "Шива стоит в середине как главный бог династии", "Статуи всех трёх богов нашёл здесь в 1938 году Морис Глез. Голову Шивы после 1975 года украли, она попала в нью-йоркский Метрополитен-музей, и в 1997 году её вернули. Теперь Шива в Национальном музее в Пномпене, а в башнях остались резные постаменты.")
        add_src(o, "Cambodianess: Пном Кром, май 2026", camb + "phnom-krom-temple-three-towers-three-hindu-deities")
    o = objs.get("leak-neang")
    if o:
        para(o, "Дверная рама и перемычка сделаны из песчаника", "На обоих косяках вырезана древняя надпись. Башня на вид слегка клонится к северу.")
        add_src(o, "Cambodianess: Леак Неанг, июль 2025", camb + "leak-neang-temple-a-small-gem-hidden-in-plain-sight-among-large-temples-photo-story")
    o = objs.get("chau-srei-vibol")
    if o:
        rep(o, "l", "Больших реставраций не было.", "Больших реставраций не было, но в 2022 году восстановили западный вход. От него наверх идёт лестница длиной около 150 метров, её ступени вырублены в скале.")
        o["tips"].append("Заходи с запада. Восточный склон крутой, камни на нём скользкие.")
        add_src(o, "Cambodianess: Чау Срей Вибол, январь 2026", camb + "chau-srei-vibol-temple-an-ancient-khmer-vestige-of-secrets")
    o = objs.get("koh-ker")
    if o:
        rep(o, "pts", "Внутри стояла огромная статуя танцующего Шивы, разбитая на куски; её обломки собирают реставраторы.", "Внутри стояла пятиметровая статуя танцующего Шивы, разбитая на 10 тысяч кусков. К марту 2026 года её собрали заново; пока она в Сием-Рипе, потом её вернут сюда.")
        add_src(o, "AKP: танцующий Шива из Кох Кера собран, март 2026", "https://akp.gov.kh/post/detail/365279")
    o = objs.get("baphuon")
    if o:
        rep(o, "uncertain", "Есть радиоуглеродное исследование железных скоб храма, его выводы не прочитаны.", "Радиоуглеродный анализ железных скоб (PLOS ONE, 2015) дал для переделки 1416–1452 годы, а для одной из скоб постройки 984–1028 годы.")
        add_src(o, "PLOS ONE, 2015: датировка железных скоб Бапуона", "https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0141052")
    o = objs.get("bayon")
    if o:
        rep(o, "uncertain", "прямо нигде не сказано.", "прямо нигде не сказано. The Star в 2020 и 2024 годах писала о закрытии и о ремонте юго-западного угла, но не об открытии.")
        # терраса, скорее всего, закрыта (см. tips и uncertain): говорим об этом и в самих пунктах
        for rest in ("башни вокруг центральной", "середина", "стены центральной башни и простенки"):
            rep(o, "pts", "Верхняя терраса, " + rest, "Верхняя терраса (возможно, закрыта), " + rest)
        rep(o, "pts", "На соседних башнях сравни подбородки и губы, они разные.", "На соседних башнях сравни подбородки и губы, они разные. Если терраса закрыта, лики хорошо видны снизу, с северной стороны храма.")
def by_photos(objs):
    """Правки 31 декабря 2026 года: где текст расходился со снимками Commons, отобранными для карточек. Каждый снимок просмотрен крупно, названия в комментариях."""
    o = objs.get("chau-say-tevoda")
    if o:   # Chau Say (9716295898).jpg, Chau Say (9713110617).jpg: обезьяны на восточном фронтоне северной библиотеки
        rep(o, "pts", "Южные ворота, фронтоны", "Северная библиотека, восточный фронтон, у самого верха")
        rep(o, "l", "На южных воротах есть эпизоды «Рамаяны», среди них бой братьев-обезьян Валина и Сугривы.", "На восточном фронтоне северной библиотеки, у самого верха, вырезан эпизод «Рамаяны»: бой братьев-обезьян Валина и Сугривы.")
        rep(o, "uncertain", "Сцена с Валином и Сугривой привязана к южным воротам по памяти.", "Где вырезаны Валин и Сугрива, определено по снимкам на Wikimedia Commons. Глез, судя по выдержкам, помещает такой бой и на южной стороне восточных ворот.")
    o = objs.get("prasat-bei")
    if o:   # Prasat Bei (9716906892).jpg — центральная башня, Prasat Bei (9713676505).jpg — южная
        rep(o, "pts", "Бог сидит на трёхголовом Айравате, в стороны расходится гирлянда с листьями.", "Бог сидит на слоне Айравате, в стороны расходится гирлянда с листьями. На центральной башне у слона три головы, средняя отбита. На южной голова одна, и её держат два льва.")
    o = objs.get("phnom-bakheng")
    if o:   # Angkor Wat at evening.jpg, Angkor Wat desde Phnom Bakheng 1.jpg и ещё шесть: видны три башни
        rep(o, "pts", "Пять башен над лесом.", "Башни над лесом. Отсюда их видно три, а не пять: храм повёрнут к холму углом, и две угловые сливаются со средней.")
    o = objs.get("thma-bay-kaek")
    if o:   # Angkor Thom Südtor 01.jpg, 2016 Angkor, Thma Bay Kaek (01).jpg
        rep(o, "pts", "Восточная сторона", "Меньшая развалина справа от главной, если смотреть с дороги")
        o["uncertain"].append("На снимках 2015 и 2016 годов здесь две кирпичные развалины, рама стоит в меньшей. Какая из них башня с кладом, выяснить не удалось.")
    o = objs.get("hospital-chapel")
    if o:   # Small Shrine near Ta Keo Angkor1324.jpg: ярусы крыши стоят
        rep(o, "pts", "Одиночное святилище из песчаника без верхних ярусов.", "Одиночное святилище из песчаника. Ярусы крыши сильно разрушены, но верх башни стоит.")
        rep(o, "l", "Верх обрушился.", "Верх сильно разрушен.")
    o = objs.get("thommanon")
    if o:   # Angkor-Thommanon-08-2007-gje.jpg, Angkor-Thommanon-06-2007-gje.jpg
        rep(o, "pts", "Посмотри на фронтоны, на них сцены с Вишну.", "На южном фронтоне сидит бородатый отшельник, над ним многорукий бог, по бокам апсары. На других ищи сцены с Вишну.")
    o = objs.get("tep-pranam")
    if o:   # Prikaz Bude u Kraljevini Kambodži.jpg
        rep(o, "pts", "Фигура поменьше, с поднятой ладонью.", "Фигура поменьше, подняты обе ладони.")
    o = objs.get("bakong")
    if o:   # Bakong (9719345479).jpg, Bakong temple (24724783075).jpg: берег зарос, видна только верхушка
        rep(o, "pts", "С берега видна вся пирамида с отражением.", "С берега над деревьями видна верхняя башня и её отражение.")
    o = objs.get("elephants")
    if o:   # 2016 Angkor, Angkor Thom, Taras Słoni (11).jpg и (12).jpg, снято у южной лестницы (13.44434, 103.8592)
        rep(o, "pts", "По бокам лестничных выступов, ищи начиная с середины террасы", "По бокам лестничных выступов, первые уже у южной лестницы")
    o = objs.get("baphuon")
    if o:   # Baphuon restoration.jpg (2008), Baphuon (6201946101).jpg (2011), 20191210 Baphuon Temple exterior-16.jpg: новые камни темнеют
        rep(o, "pts", "Гладкие светлые вставки поставлены реставраторами на место утраченных, потемневшие с остатками резьбы относятся к XI веку.", "Гладкие вставки поставлены реставраторами на место утраченных: сначала они были почти белыми, теперь потемнели и выделяются слабее. Камни с остатками резьбы относятся к XI веку.")
