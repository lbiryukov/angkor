#!/usr/bin/env python3
"""Начитывает название, короткий и средний тексты каждого места: → audio/<id>-<часть>-<свёртка>.mp3 и audio.js.

    python3 tools/audio/voice.py            # досинтезировать то, чего нет, убрать лишнее, пересобрать audio.js
    python3 tools/audio/voice.py список     # только показать, что устарело
    python3 tools/audio/voice.py сверка     # распознать готовые записи обратно в текст и сравнить
    python3 tools/audio/voice.py ударения   # как голос расставит ударения сам: спорные слова и полный список
    python3 tools/audio/voice.py проба байон.wav "Байон стоит в центре Ангкор-Тома."

Синтез идёт на этом компьютере, без облака и ключей. Движок и голос заданы в VOICE; сменил голос — все записи
получат новые имена и будут начитаны заново. Имя файла зависит от голоса и от текста для диктора (say.py),
а в audio.js рядом лежит свёртка исходного текста: по ней сайт понимает, что запись ещё годится.

Нужны: torch (хватает CPU), numpy, ffmpeg с libmp3lame; для Piper и сверки ещё sherpa-onnx младше второй версии.
Модели скачиваются в tools/audio/models/ (в git не хранятся).
"""
import difflib
import hashlib
import json
import os
import re
import subprocess
import sys
import urllib.request

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
os.chdir(HERE)
sys.path.insert(0, HERE)
import say  # noqa: E402

ROOT = os.path.join(HERE, '..', '..')
OUT = os.path.join(ROOT, 'audio')
MODELS = os.path.join(HERE, 'models')
UA = 'angkor-guide-audio/1.0 (static site build script)'

# Голос. Silero v5_ru: лицензия CC BY-NC-SA 4.0 (некоммерческое использование, с указанием авторов), ударения ставятся знаком «+».
# Piper (ruslan, irina, denis, dmitri): запасной движок, ударения из say.json не понимает.
VOICE = {'engine': 'silero', 'model': 'v5_ru', 'speaker': 'xenia', 'rate': 48000}
# VOICE = {'engine': 'piper', 'model': 'ruslan', 'speaker': 0, 'rate': 22050}
TAG = '%(engine)s %(model)s %(speaker)s' % VOICE
MP3 = ['-ar', '24000', '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '32k']   # речь, моно: около 240 КБ на минуту
TAIL = {'n': 0.45, 's': 0.7, 'm': 0.3}     # тишина в конце записи, секунд: пауза перед следующей частью
GAP = 0.22                                  # пауза между предложениями сверх той, что делает сам голос
LEVEL = 0.085                               # средняя громкость речи (RMS), одна на все записи


def text_hash(s):
    """Та же свёртка, что textHash в app.js: FNV-1a по кодам UTF-16, запись по основанию 36."""
    x = 2166136261
    b = s.encode('utf-16-le')
    for i in range(0, len(b), 2):
        x ^= b[i] | b[i + 1] << 8
        x = x * 16777619 & 0xFFFFFFFF
    out = ''
    while True:
        x, r = divmod(x, 36)
        out = '0123456789abcdefghijklmnopqrstuvwxyz'[r] + out
        if not x:
            return out


def fetch(url, path):
    if os.path.exists(path):
        return path
    os.makedirs(os.path.dirname(path), exist_ok=True)
    print('качаю', url, flush=True)
    req = urllib.request.Request(url, headers={'User-Agent': UA})
    with urllib.request.urlopen(req, timeout=120) as r, open(path + '.part', 'wb') as f:
        while True:
            chunk = r.read(1 << 20)
            if not chunk:
                break
            f.write(chunk)
    os.rename(path + '.part', path)
    return path


def sentences(text):
    return [x.strip() for x in re.split(r'(?<=[.!?…])\s+', text) if x.strip()]


class Silero:
    def __init__(self):
        import torch
        torch.set_num_threads(os.cpu_count() or 2)
        path = fetch('https://models.silero.ai/models/tts/ru/%s.pt' % VOICE['model'], os.path.join(MODELS, VOICE['model'] + '.pt'))
        self.m = torch.package.PackageImporter(path).load_pickle('tts_models', 'model')
        self.m.to(torch.device('cpu'))
        self.ok = set(getattr(self.m, 'symbols', '')) or None

    def clean(self, s):
        s = s.replace('—', '–').lower()        # голос знает только строчные буквы и свой набор знаков
        if self.ok:
            s = ''.join(ch for ch in s if ch in self.ok)
        return re.sub(r'\s+', ' ', s).strip()

    def accents(self, sentence):
        """Как голос сам расставит ударения там, где их нет в тексте."""
        return self.m.packages[0].accentor(self.clean(sentence), put_stress=True, put_stress_homo=True, put_yo=True, put_yo_homo=True, stress_single_vowel=False)

    def say(self, sentence):
        a = self.m.apply_tts(text=self.clean(sentence), speaker=VOICE['speaker'], sample_rate=VOICE['rate'])
        return a.numpy().astype(np.float32)


class Piper:
    def __init__(self):
        import sherpa_onnx
        name = 'vits-piper-ru_RU-%s-medium' % VOICE['model']
        d = os.path.join(MODELS, name)
        if not os.path.isdir(d):
            tar = fetch('https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/%s.tar.bz2' % name, d + '.tar.bz2')
            subprocess.run(['tar', 'xjf', tar, '-C', MODELS], check=True)
        cfg = sherpa_onnx.OfflineTtsConfig(model=sherpa_onnx.OfflineTtsModelConfig(vits=sherpa_onnx.OfflineTtsVitsModelConfig(
            model='%s/ru_RU-%s-medium.onnx' % (d, VOICE['model']), tokens=d + '/tokens.txt', data_dir=d + '/espeak-ng-data'), num_threads=os.cpu_count() or 2))
        self.t = sherpa_onnx.OfflineTts(cfg)

    def say(self, sentence):
        a = self.t.generate(sentence.replace('+', ''), sid=VOICE['speaker'], speed=1.0)
        return np.asarray(a.samples, dtype=np.float32)


_engine = None


def engine():
    global _engine
    if _engine is None:
        _engine = {'silero': Silero, 'piper': Piper}[VOICE['engine']]()
    return _engine


def trim(a, sr, pad=0.04):
    """Срезает тишину по краям фразы, оставляя pad секунд."""
    loud = np.flatnonzero(np.abs(a) > 0.012)
    if not len(loud):
        return a[:0]
    p = int(pad * sr)
    return a[max(0, loud[0] - p):loud[-1] + p]


def synth(spoken, tail):
    sr = VOICE['rate']
    gap, out = np.zeros(int(GAP * sr), np.float32), []
    for s in sentences(spoken):
        out += [trim(engine().say(s), sr), gap]
    a = np.concatenate(out[:-1] or [gap])
    voiced = a[np.abs(a) > 0.012]
    if len(voiced):
        a = a * min(LEVEL / float(np.sqrt(np.mean(voiced ** 2))), 0.97 / float(np.abs(a).max()))
    return np.concatenate([np.zeros(int(0.05 * sr), np.float32), a, np.zeros(int(tail * sr), np.float32)])


def encode(a, path):
    cmd = ['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(VOICE['rate']), '-ac', '1', '-i', '-'] + MP3 + ['-map_metadata', '-1', path]
    subprocess.run(cmd, input=a.astype('<f4').tobytes(), check=True)


def plan():
    """Все записи, какие должны быть: (id, часть, исходный текст, текст для диктора, имя файла)."""
    rows = []
    for t in say.places():
        for k, text in say.parts(t).items():
            sp = say.spoken(text)
            fh = hashlib.sha1((TAG + '|' + sp).encode('utf-8')).hexdigest()[:8]
            rows.append((t['id'], k, text, sp, '%s-%s-%s.mp3' % (t['id'], k, fh)))
    return rows


def build(dry):
    rows = plan()
    os.makedirs(OUT, exist_ok=True)
    todo = [r for r in rows if not os.path.exists(os.path.join(OUT, r[4]))]
    print('записей %d, начитать %d' % (len(rows), len(todo)), flush=True)
    if dry:
        for r in todo:
            print('  нет', r[4])
        return
    for i, (pid, k, text, sp, name) in enumerate(todo):
        a = synth(sp, TAIL[k])
        encode(a, os.path.join(OUT, name))
        print('%3d/%d %s %.0f с' % (i + 1, len(todo), name, len(a) / VOICE['rate']), flush=True)
    keep = {r[4] for r in rows}
    for f in sorted(os.listdir(OUT)):
        if f.endswith('.mp3') and f not in keep:
            os.remove(os.path.join(OUT, f))
            print('убрал', f)
    clips = {}
    for pid, k, text, sp, name in rows:
        clips.setdefault(pid, {})[k] = [name.rsplit('-', 1)[1][:-4], text_hash(text)]
    size = sum(os.path.getsize(os.path.join(OUT, r[4])) for r in rows)
    js = ('/* Записи рассказов: место → часть (n название, s короткий текст, m средний) → [свёртка в имени файла, свёртка текста].\n'
          '   Файл собран tools/audio/voice.py, руками не править. */\n'
          'window.ANGKOR_AUDIO = ' + json.dumps({'voice': TAG, 'dir': 'audio/', 'bytes': size, 'clips': clips}, ensure_ascii=False, separators=(',', ':')) + ';\n')
    open(os.path.join(ROOT, 'audio.js'), 'w', encoding='utf-8').write(js)
    secs = size * 8 / 32000
    print('голос %s: файлов %d, %.1f МБ, около %d мин' % (TAG, len(rows), size / 1e6, secs / 60))


def accents():
    """Слова, которым голос в разных местах ставит разное ударение, и все слова с ударениями: список для просмотра глазами."""
    import collections
    forms, ctx = collections.defaultdict(collections.Counter), {}
    for pid, k, text, sp, name in plan():
        for s in sentences(sp):
            ws = re.findall(r'[а-яё+]+', engine().accents(s))
            for i, w in enumerate(ws):
                if len(re.findall('[аеёиоуыэюя]', w)) > 1:
                    forms[w.replace('+', '')][w] += 1
                    ctx.setdefault(w, ' '.join(ws[max(0, i - 3):i + 3]).replace('+', ''))
    for b in sorted(forms):
        if len(forms[b]) > 1:
            print('  '.join('%s ×%d (%s)' % (w, n, ctx[w]) for w, n in forms[b].items()))
    print()
    print(' '.join(sorted(w for f in forms.values() for w in f)))


def words(s):
    return re.sub(r'[^а-яе ]', ' ', s.lower().replace('ё', 'е').replace('+', '')).split()


def distance(a, b):
    """Сколько слов надо заменить, вставить или убрать, чтобы из a получить b."""
    row = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        prev, row[0] = row[0], i
        for j, y in enumerate(b, 1):
            prev, row[j] = row[j], min(row[j] + 1, row[j - 1] + 1, prev + (x != y))
    return row[-1]


def check():
    """Обратное распознавание: ловит пропущенные и проглоченные слова. Ударения так не проверить."""
    import sherpa_onnx
    name = 'sherpa-onnx-nemo-ctc-giga-am-v2-russian-2025-04-19'
    d = os.path.join(MODELS, name)
    if not os.path.isdir(d):
        tar = fetch('https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/%s.tar.bz2' % name, d + '.tar.bz2')
        subprocess.run(['tar', 'xjf', tar, '-C', MODELS], check=True)
    rec = sherpa_onnx.OfflineRecognizer.from_nemo_ctc(model=d + '/model.int8.onnx', tokens=d + '/tokens.txt', num_threads=os.cpu_count() or 2)
    total = wrong = 0
    worst = []
    for pid, k, text, sp, name in plan():
        path = os.path.join(OUT, name)
        if not os.path.exists(path):
            print('нет записи', name)
            continue
        pcm = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-f', 'f32le', '-ar', '16000', '-ac', '1', '-'], capture_output=True, check=True).stdout
        a, got = np.frombuffer(pcm, '<f4'), []
        for i in range(0, len(a), 16000 * 25):       # кусками по 25 секунд: длинную запись распознаватель не берёт целиком
            st = rec.create_stream()
            st.accept_waveform(16000, a[max(0, i - 8000):i + 16000 * 25])
            rec.decode_stream(st)
            got.append(st.result.text)
        want, got = words(sp), words(' '.join(got))
        e = distance(want, got)
        total += len(want)
        wrong += e
        ops = difflib.SequenceMatcher(None, want, got, autojunk=False).get_opcodes()
        diff = '; '.join('%s → %s' % (' '.join(want[a:b]) or '∅', ' '.join(got[c:d]) or '∅') for op, a, b, c, d in ops if op != 'equal')
        worst.append((e / max(1, len(want)), k == 'n', name, diff))
    worst.sort(reverse=True)
    # названия распознаватель не знает и пишет как слышит; в текстах смотри на «→ ∅»: это пропавшие слова
    for short in (True, False):
        for w, n, name, diff in [x for x in worst if x[1] == short][:15]:
            print('%4.0f%%  %s  %s' % (w * 100, name, diff[:400]))
    print('слов %d, расхождений %d (%.1f%%)' % (total, wrong, 100 * wrong / max(1, total)))


if __name__ == '__main__':
    cmd = sys.argv[1] if len(sys.argv) > 1 else ''
    if cmd == 'сверка':
        check()
    elif cmd == 'ударения':
        accents()
    elif cmd == 'проба':
        a = synth(say.spoken(sys.argv[3]), 0.2)
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(VOICE['rate']), '-ac', '1', '-i', '-', os.path.join(os.getcwd(), sys.argv[2])], input=a.astype('<f4').tobytes(), check=True)
    else:
        build(cmd == 'список')
