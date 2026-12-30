#!/usr/bin/env python3
"""Текст карточки → текст для диктора: числа, века и номера царей словами, латиница по-русски, ударения в именах.

    python3 tools/audio/say.py            # что на что заменено во всех коротких и средних текстах
    python3 tools/audio/say.py слова      # имена и редкие слова без ударения в say.json
    python3 tools/audio/say.py angkor-wat # готовый текст одного места

Правила покрывают обычные случаи. Всё остальное лежит в say.json:
  fix     — «как написано» → «как читать», подставляется до правил;
  stress  — основы слов с плюсом перед ударной гласной: «Ангк+ор» подойдёт и к «Ангкора»;
  words   — слова целиком, в которых голос Silero ставит ударение не туда: «втор+ой», «вор+от»;
  phrases — то же для слов, где ударение зависит от соседей: «вдоль стены» → «вдоль стен+ы».
Как голос расставит ударения сам, показывает `voice.py ударения`: после правки текстов просмотри этот список.
Если после правил в тексте осталась цифра или латинская буква, скрипт останавливается и показывает место:
значит, нужна новая запись в fix.
"""
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
CASE = {'n': 0, 'g': 1, 'd': 2, 'a': 3, 'i': 4, 'p': 5}   # именительный, родительный, дательный, винительный, творительный, предложный


def _w(s):
    return s.split()


def _soft(nom, stem):
    return [nom, stem + 'и', stem + 'и', nom, nom[:-1] + 'ью', stem + 'и']


UNITS = {
    1: _w('один одного одному один одним одном'), 2: _w('два двух двум два двумя двух'),
    3: _w('три трёх трём три тремя трёх'), 4: _w('четыре четырёх четырём четыре четырьмя четырёх'),
    5: _soft('пять', 'пят'), 6: _soft('шесть', 'шест'), 7: _soft('семь', 'сем'), 8: _soft('восемь', 'восьм'),
    9: _soft('девять', 'девят'), 10: _soft('десять', 'десят'), 11: _soft('одиннадцать', 'одиннадцат'),
    12: _soft('двенадцать', 'двенадцат'), 13: _soft('тринадцать', 'тринадцат'), 14: _soft('четырнадцать', 'четырнадцат'),
    15: _soft('пятнадцать', 'пятнадцат'), 16: _soft('шестнадцать', 'шестнадцат'), 17: _soft('семнадцать', 'семнадцат'),
    18: _soft('восемнадцать', 'восемнадцат'), 19: _soft('девятнадцать', 'девятнадцат'),
}
ONE_F = _w('одна одной одной одну одной одной')
ONE_N = _w('одно одного одному одно одним одном')
TENS = {
    2: _soft('двадцать', 'двадцат'), 3: _soft('тридцать', 'тридцат'), 4: _w('сорок сорока сорока сорок сорока сорока'),
    5: _w('пятьдесят пятидесяти пятидесяти пятьдесят пятьюдесятью пятидесяти'),
    6: _w('шестьдесят шестидесяти шестидесяти шестьдесят шестьюдесятью шестидесяти'),
    7: _w('семьдесят семидесяти семидесяти семьдесят семьюдесятью семидесяти'),
    8: _w('восемьдесят восьмидесяти восьмидесяти восемьдесят восемьюдесятью восьмидесяти'),
    9: _w('девяносто девяноста девяноста девяносто девяноста девяноста'),
}
HUND = {
    1: _w('сто ста ста сто ста ста'), 2: _w('двести двухсот двумстам двести двумястами двухстах'),
    3: _w('триста трёхсот трёмстам триста тремястами трёхстах'),
    4: _w('четыреста четырёхсот четырёмстам четыреста четырьмястами четырёхстах'),
    5: _w('пятьсот пятисот пятистам пятьсот пятьюстами пятистах'),
    6: _w('шестьсот шестисот шестистам шестьсот шестьюстами шестистах'),
    7: _w('семьсот семисот семистам семьсот семьюстами семистах'),
    8: _w('восемьсот восьмисот восьмистам восемьсот восемьюстами восьмистах'),
    9: _w('девятьсот девятисот девятистам девятьсот девятьюстами девятистах'),
}
TH_SG = _w('тысяча тысячи тысяче тысячу тысячей тысяче')
TH_PL = _w('тысячи тысяч тысячам тысячи тысячами тысячах')


def card(n, c='n', g='m'):
    """Количественное числительное до 999 999 в падеже c; g — род для «один» и «два»."""
    k = CASE[c]
    if n == 0:
        return _w('ноль ноля нолю ноль нолём ноле')[k]
    out = []
    t, r = divmod(n, 1000)
    if t:
        if t != 1:
            out.append(card(t, c, 'f'))
        a, b = t % 10, t % 100
        if a == 1 and b != 11:
            out.append(TH_SG[k])
        elif c in 'na':
            out.append('тысячи' if a in (2, 3, 4) and b not in (12, 13, 14) else 'тысяч')
        else:
            out.append(TH_PL[k])
    h, r = divmod(r, 100)
    if h:
        out.append(HUND[h][k])
    if r >= 20:
        out.append(TENS[r // 10][k])
        r %= 10
    if r == 1 and g == 'f':
        out.append(ONE_F[k])
    elif r == 1 and g == 'n':
        out.append(ONE_N[k])
    elif r == 2 and g == 'f' and c in 'na':
        out.append('две')
    elif r:
        out.append(UNITS[r][k])
    return ' '.join(out)


ORD = {1: 'перв', 2: 'втор', 3: 'трет', 4: 'четвёрт', 5: 'пят', 6: 'шест', 7: 'седьм', 8: 'восьм', 9: 'девят', 10: 'десят',
       11: 'одиннадцат', 12: 'двенадцат', 13: 'тринадцат', 14: 'четырнадцат', 15: 'пятнадцат', 16: 'шестнадцат',
       17: 'семнадцат', 18: 'восемнадцат', 19: 'девятнадцат', 20: 'двадцат', 30: 'тридцат', 40: 'сороков', 50: 'пятидесят',
       60: 'шестидесят', 70: 'семидесят', 80: 'восьмидесят', 90: 'девяност', 100: 'сот', 200: 'двухсот', 300: 'трёхсот',
       400: 'четырёхсот', 500: 'пятисот', 600: 'шестисот', 700: 'семисот', 800: 'восьмисот', 900: 'девятисот',
       1000: 'тысячн', 2000: 'двухтысячн'}
ORD_END = {'s': _w('ый ого ому ый ым ом'), 'p': _w('ые ых ым ые ыми ых')}
ORD_3 = {'s': _w('ий ьего ьему ий ьим ьем'), 'p': _w('ьи ьих ьим ьи ьими ьих')}


def ordinal(n, c='n', num='s'):
    """Порядковое числительное мужского рода («седьмой», «в двенадцатом») или во множественном числе («шестидесятые»)."""
    k = CASE[c]
    if n % 1000 == 0:
        last = n
    elif n % 100 == 0:
        last = n % 1000
    elif n % 100 <= 20 or n % 10 == 0:
        last = n % 100
    else:
        last = n % 10
    if last not in ORD:
        raise ValueError('нет порядкового для %d' % n)
    head, stem = n - last, ORD[last]
    if stem == 'трет':
        end = ORD_3[num][k]
    else:
        end = ORD_END[num][k]
        if num == 's' and c in 'na' and last in (2, 6, 7, 8, 40):
            end = 'ой'
    return ((card(head) + ' ') if head else '') + stem + end


def roman(s):
    v, n = {'I': 1, 'V': 5, 'X': 10, 'L': 50}, 0
    for a, b in zip(s, s[1:] + ' '):
        n += -v[a] if b in v and v[b] > v[a] else v[a]
    return n


NOUN = {   # сокращения единиц: единственное число по падежам, множественное по падежам
    'м': (_w('метр метра метру метр метром метре'), _w('метры метров метрам метры метрами метрах')),
    'км': (_w('километр километра километру километр километром километре'), _w('километры километров километрам километры километрами километрах')),
}


def unit(n, c, u):
    sg, pl = NOUN[u]
    a, b = n % 10, n % 100
    one = a == 1 and b != 11
    if c in 'na':
        return sg[CASE[c]] if one else sg[1] if a in (2, 3, 4) and b not in (12, 13, 14) else pl[1]
    return (sg if one else pl)[CASE[c]]


# окончания, с которыми основа из stress ещё считается тем же словом
ENDS = 'ами|ями|ыми|ими|ого|его|ому|ему|ом|ем|ём|ой|ей|ою|ею|ам|ям|ах|ях|ов|ев|ью|ым|им|ых|их|ую|юю|ая|яя|ое|ее|ые|ие|ий|ый|а|я|у|ю|ы|и|е|о|й|ь'
CFG = json.load(open(os.path.join(HERE, 'say.json'), encoding='utf-8'))
FIX = sorted(CFG['fix'].items(), key=lambda kv: -len(kv[0]))
STRESS = []
for st in CFG['stress']:
    bare = st.replace('+', '')
    # основа и короткое окончание; имена с заглавной буквы только так и ищем, чтобы не задеть обычные слова
    head = re.escape(bare) if bare[0].isupper() else '[%s%s]%s' % (bare[0], bare[0].upper(), re.escape(bare[1:]))
    STRESS.append((re.compile(r'(?<![А-Яа-яёЁ+])%s(?=(?:%s)?(?![а-яё+]))' % (head, ENDS)), st))
STRESS.sort(key=lambda p: -len(p[1]))
WORDS = [(re.compile(r'(?<![А-Яа-яёЁ+])[%s%s]%s(?![а-яё+])' % (w.replace('+', '')[0], w.replace('+', '')[0].upper(), re.escape(w.replace('+', '')[1:]))), w) for w in CFG['words']]
PHRASES = sorted(CFG['phrases'].items(), key=lambda kv: -len(kv[0]))

LET = 'A-Za-zА-Яа-яёЁ'
MONTHS = 'января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря'
VEK = {'': 'n', 'а': 'g', 'ов': 'g', 'е': 'p', 'у': 'd', 'ом': 'i', 'ах': 'p', 'ам': 'd', 'ами': 'i'}
GEN = set(_w('около до от из с со больше более меньше менее свыше после без для у порядка позже выше ниже среди кроме'))
DASH = ' — '


def _prev(s, i, n=2):
    return re.findall(r'[а-яё]+', s[max(0, i - 40):i].lower())[-n:]


def _next(s, i, n=2):
    return re.findall(r'[а-яё]+', re.split(r'[.!?;]', s[i:i + 60])[0].lower())[:n]


def spoken(text, log=None):
    """Текст для диктора. log — список, куда складываются пары «было, стало»."""
    log = [] if log is None else log
    s = text.replace('\u00a0', ' ').replace('\u202f', ' ')

    def sub(pat, fn, s):
        def f(m):
            r = fn(m)
            if r is None or r == m.group(0):
                return m.group(0)
            log.append((m.group(0), r))
            return r
        return re.sub(pat, f, s)

    for a, b in FIX:
        if a in s:
            log.append((a, b))
            s = s.replace(a, b)

    # цари: «Джаявармана VII» → «Джаявармана седьмого»
    kc = {None: 'n', 'а': 'g', 'у': 'd', 'ом': 'i', 'е': 'p'}
    s = sub(r'([А-ЯЁ][а-яё]+варман)(а|у|ом|е)?\s+([IVX]+)(?![%s])' % LET,
            lambda m: m.group(1) + (m.group(2) or '') + ' ' + ordinal(roman(m.group(3)), kc[m.group(2)]), s)

    # века: падеж берём у ближайшего слова «век» в том же предложении
    def century(m):
        v = re.match(r'[^.!?;]*?(?<![а-яё])век(а|ов|е|у|ом|ах|ам|ами)?(?![а-яё])', m.string[m.end():m.end() + 60])
        if not v:
            return None
        c = VEK[v.group(1) or '']
        return DASH.join(ordinal(roman(x), c) for x in m.groups() if x)
    s = sub(r'(?<![%s])([IVX]+)(?:\s*[–-]\s*([IVX]+))?(?![%s])' % (LET, LET), century, s)

    # даты и годы
    s = sub(r'(?<!\d)(\d{1,2}) (%s)' % MONTHS, lambda m: ordinal(int(m.group(1)), 'g') + ' ' + m.group(2), s)
    s = sub(r'\b([Сс]) (\d{3,4}) по (\d{3,4}) (год)\b',
            lambda m: '%s %s по %s %s' % (m.group(1), ordinal(int(m.group(2)), 'g'), ordinal(int(m.group(3)), 'n'), m.group(4)), s)
    yc = {'годах': 'p', 'годов': 'g', 'годы': 'n', 'годам': 'd', 'годами': 'i', 'года': 'g', 'годом': 'i', 'год': 'n', 'годе': 'p'}
    s = sub(r'(?<!\d)(\d{3,4})\s*[–-]\s*(\d{3,4}) (годах|годов|годы|годам|годами)\b',
            lambda m: ordinal(int(m.group(1)), yc[m.group(3)]) + DASH + ordinal(int(m.group(2)), yc[m.group(3)]) + ' ' + m.group(3), s)

    def year(m):
        w = m.group(2)
        c = ('d' if _prev(m.string, m.start())[-1:] in (['к'], ['ко']) else 'p') if w == 'году' else yc[w]
        if w == 'году':
            w = 'год+у' if c == 'p' else 'г+оду'    # «в году́», но «к го́ду»: голос сам это путает
        return ordinal(int(m.group(1)), c) + ' ' + w
    s = sub(r'(?<![\d,])(\d{3,4}) (года|годом|году|годе|год)\b', year, s)

    def decade(m):
        n, e = int(m.group(1)), m.group(2)
        if e in ('м', 'ым'):
            to = _prev(m.string, m.start())[-1:] in (['к'], ['ко']) or m.string[m.end():].startswith(' годам')
            return ordinal(n, 'd', 'p') if n % 10 == 0 and to else ordinal(n, 'p')
        c, num = {'е': ('n', 'p'), 'ые': ('n', 'p'), 'х': ('g', 'p'), 'ых': ('g', 'p'), 'ми': ('i', 'p'), 'й': ('n', 's'), 'го': ('g', 's'), 'му': ('d', 's')}[e]
        return ordinal(n, c, num)
    s = sub(r'(?<!\d)(\d{3,4})-(ые|ых|ым|ми|го|му|е|х|м|й)(?![а-яё])', decade, s)

    s = s.replace('×', 'на')

    # количества: падеж по соседним словам, «м» и «км» разворачиваются в слово
    def count(m):
        a = int(re.sub(r'\D', '', m.group(1)))
        b = int(m.group(2)) if m.group(2) else None
        u = m.group(3)
        prev, nxt = _prev(m.string, m.start()), _next(m.string, m.end())
        c = 'n'
        if any(re.search(r'(ах|ях)$', w) and len(w) > 4 for w in nxt):
            c = 'p'
        elif any(re.search(r'(ами|ями)$', w) for w in nxt):
            c = 'i'
        elif prev and prev[-1] in GEN:
            c = 'g'
        elif prev and prev[-1] in ('к', 'ко'):
            c = 'd'
        elif prev and (prev[-1] in ('о', 'об', 'при') or (prev[-1] in ('в', 'во') and u)):
            c = 'p'
        last = b if b is not None else a
        g = 'm'
        if not u and nxt and last % 100 not in (11, 12):
            if last % 10 == 2 and nxt[0][-1] in 'ыи':
                g = 'f'
            elif last % 10 == 1 and nxt[0][-1] in 'ая':
                g = 'f'
            elif last % 10 == 1 and nxt[0][-1] in 'ое':
                g = 'n'
        out = card(a, c, g) if b is None else card(a, c, g) + DASH + card(b, c, g)
        return out + (' ' + unit(last, c, u) if u else '')
    s = sub(r'(?<![\d,:.])(\d{1,3}(?: \d{3})+|\d+)(?:\s*[–-]\s*(\d+))?(?![\d:]|,\d|-[а-яё])(?:\s*(км|м)(?![%s]))?' % LET, count, s)

    # знаки, которые диктору не нужны
    s = re.sub(r'[«»"]', '', s)
    s = re.sub(r'\s*\(', ', ', s)
    s = re.sub(r'\)(\s*[.,;:!?])', r'\1', s)
    s = s.replace(')', ',')
    s = re.sub(r'[ \t]+', ' ', s).strip()

    bad = re.search(r'[0-9A-Za-z]', s)
    if bad:
        raise ValueError('ОСТАЛАСЬ ЦИФРА ИЛИ ЛАТИНИЦА: …%s… — добавь запись в fix (say.json)' % s[max(0, bad.start() - 40):bad.end() + 30])

    for a, b in PHRASES:
        s = re.sub(r'(?<![А-Яа-яёЁ+])[%s%s]%s(?![а-яё+])' % (a[0], a[0].upper(), re.escape(a[1:])), lambda m: m.group(0)[0] + b[1:], s)
    for pat, st in WORDS + STRESS:
        s = pat.sub(lambda m: (st if m.group(0)[0] == st.replace('+', '')[0] else st[0].upper() + st[1:]) if st[0] != '+' else st, s)
    return s


def places():
    """Места из data.js: id, название, короткий и средний тексты."""
    js = open(os.path.join(HERE, '..', '..', 'data.js'), encoding='utf-8').read()
    d = json.loads(js[js.index('{'):js.rindex('}') + 1])
    return d['temples']


def parts(t):
    """Что читается для места: n — название, s — короткий текст, m — средний."""
    return {'n': t['name'] + '.', 's': t['s'], 'm': t['m']}


if __name__ == '__main__':
    arg = sys.argv[1] if len(sys.argv) > 1 else ''
    T = places()
    if arg and arg != 'слова':
        t = next(x for x in T if x['id'] == arg)
        for k, v in parts(t).items():
            print(k, '|', spoken(v))
        sys.exit()
    seen, words, errors = {}, {}, 0
    for t in T:
        for k, v in parts(t).items():
            log = []
            try:
                out = spoken(v, log)
            except ValueError as e:
                errors += 1
                print(t['id'], k, e)
                continue
            for a, b in log:
                seen.setdefault((a, b), []).append(t['id'])
            for w in re.findall(r'[А-Яа-яёЁ+]+', out):
                if '+' not in w and len(re.findall(r'[аеёиоуыэюя]', w.lower())) > 1:
                    words.setdefault(w, []).append(t['id'])
    if arg == 'слова':
        try:
            import pymorphy3
            known = pymorphy3.MorphAnalyzer().word_is_known
        except ImportError:
            known = lambda w: False
        for w in sorted(words, key=str.lower):
            if w[0].isupper() and not known(w.lower()) or not known(w):
                print('%3d  %s' % (len(words[w]), w))
    else:
        for (a, b), ids in sorted(seen.items(), key=lambda kv: kv[0][0]):
            print('%-34s → %s%s' % (a, b, '' if len(ids) == 1 else '   ×%d' % len(ids)))
    print('замен %d, ошибок %d' % (sum(len(v) for v in seen.values()), errors), file=sys.stderr)
    sys.exit(1 if errors else 0)
