"""TryOn home GPU worker: pulls try-on jobs from the S3 bucket and runs FASHN VTON v1.5 on the local GPU.

Outbound HTTPS only (through the AWS CLI): nothing listens on a port at home.
Loop:
  1. list queue/ (oldest marker first),
  2. read jobs/<id>.json, mark it "processing", remove the marker,
  3. download the person + garment images, generate, upload result/<id>.jpg, mark the job "done"
     (or "failed" with a Thai message the web page shows),
  4. ask the local vision model (Ollama, qwen3.5:9b) to score the look and suggest a shop item,
     then save it as job.advice (the page shows the image first and the advice when it arrives).
While a job runs, job.progress {stage, step, total} is written by a background thread (newest value only,
never blocking the GPU), status/worker.json is a heartbeat every 30 s, and cancelled jobs are skipped
(spec: .kiro/specs/live-progress/design.md section 4).
shortcut: no atomic claim on S3, so run ONE worker only (see src/store/aws.js).

Uses the AWS CLI instead of boto3 so nothing new is installed into the ComfyUI Python.
Run (credentials from the AWS Academy profile; refresh with set-aws-creds.ps1 when they expire):
    $env:AWS_PROFILE='kiro-lab-deploy'; $env:BUCKET='tryon-images-837550402237'
    E:\\ComfyUI\\python_embeded\\python.exe -s worker\\tryon_worker_s3.py
"""
import base64
import io
import json
import os
import subprocess
import sys
import threading
import time
import traceback
from concurrent.futures import ThreadPoolExecutor

from PIL import Image

AWS = os.environ.get('AWS_CLI', r'C:\Program Files\Amazon\AWSCLIV2\aws.exe')
BUCKET = os.environ.get('BUCKET') or sys.exit('set BUCKET (the tryon-infra stack output)')
REGION = os.environ.get('AWS_REGION', 'us-east-1')
POLL_S = float(os.environ.get('POLL_SECONDS', 1))
# 16 steps: same seed vs 30 steps gives PSNR 45-46 dB (no visible difference) in about half the time
# (RTX 5060 Ti: 19 s vs 36 s; measured 2026-11-25 on hero-person + white shirt / floral dress).
STEPS = int(os.environ.get('STEPS', 16))
PROGRESS_EVERY_S = 3  # at most one progress write per 3 s, plus every stage change
HEARTBEAT_S = 30
JOB_LOCK = threading.Lock()  # guards the job dict shared by the main thread and the progress writer
# FASHN needs to know whether the garment photo is worn by a person ("model") or laid flat ("flat-lay").
PHOTO_TYPE = os.environ.get('GARMENT_PHOTO_TYPE', 'model')
FASHN_WEIGHTS = os.environ.get('FASHN_WEIGHTS', r'E:\fashn-vton-1.5\weights')
CATEGORY = {'top': 'tops', 'bottom': 'bottoms', 'one-piece': 'one-pieces'}


class UserError(Exception):
    """A problem the customer can fix; its message is shown on the page as is."""

    def __init__(self, message: str, code: str):
        super().__init__(message)
        self.code = code  # job.errorCode: the page picks the recovery action from it


class JobCancelled(Exception):
    """The customer cancelled the job before generation started."""


def now_ms() -> int:
    return int(time.time() * 1000)


def aws(*args, stdin: bytes | None = None) -> bytes:
    r = subprocess.run([AWS, *args, '--region', REGION], input=stdin, capture_output=True, timeout=120)
    if r.returncode != 0:
        raise RuntimeError(f'aws {args[0]} {args[1]}: {r.stderr.decode(errors="replace").strip()[-300:]}')
    return r.stdout


def s3_get(key: str) -> bytes:
    return aws('s3', 'cp', f's3://{BUCKET}/{key}', '-')


def s3_put(key: str, data: bytes, content_type: str):
    aws('s3', 'cp', '-', f's3://{BUCKET}/{key}', '--content-type', content_type, stdin=data)


def save_job(job: dict, **patch):
    with JOB_LOCK:
        job.update(patch, updatedAt=now_ms())
        body = json.dumps(job).encode()
    s3_put(f'jobs/{job["id"]}.json', body, 'application/json')


def stage(name: str, step: int | None = None, total: int | None = None) -> dict:
    return {'stage': name, 'step': step, 'total': total, 'updatedAt': now_ms()}


class ProgressWriter:
    """Writes job.progress to S3 on its own thread. Keeps only the newest value, never blocks generation."""

    def __init__(self, job: dict):
        self.job = job
        self._cv = threading.Condition()
        self._latest = None       # (progress, job_patch) not yet written
        self._urgent = False      # stage changed: write now, don't wait for PROGRESS_EVERY_S
        self._last_stage = (job.get('progress') or {}).get('stage')
        self._last_write = 0.0
        self._closed = False
        self._thread = threading.Thread(target=self._run, daemon=True)
        self._thread.start()

    def set(self, name: str, step: int | None = None, total: int | None = None, **job_patch):
        if job_patch:  # e.g. category after classify(): the main thread needs it at once
            with JOB_LOCK:
                self.job.update(job_patch)
        with self._cv:
            prev_patch = self._latest[1] if self._latest else {}
            self._latest = (stage(name, step, total), {**prev_patch, **job_patch})
            if name != self._last_stage:
                self._urgent = True
            self._cv.notify()

    def close(self):
        with self._cv:
            self._closed = True
            self._latest = None
            self._cv.notify()
        self._thread.join()

    def _run(self):
        while True:
            with self._cv:
                while not self._closed and (self._latest is None or not self._urgent and
                                            time.time() - self._last_write < PROGRESS_EVERY_S):
                    wait = None if self._latest is None else PROGRESS_EVERY_S - (time.time() - self._last_write)
                    self._cv.wait(wait)
                if self._closed:
                    return
                progress, patch = self._latest
                self._latest, self._urgent = None, False
                self._last_stage = progress['stage']
                self._last_write = time.time()
            try:
                with JOB_LOCK:
                    self.job.update(patch, progress=progress, updatedAt=now_ms())
                    body = json.dumps(self.job).encode()
                s3_put(f'jobs/{self.job["id"]}.json', body, 'application/json')
            except Exception as e:  # noqa: BLE001 - progress is optional: generation goes on
                print('progress write failed:', e, flush=True)


class Heartbeat:
    """Overwrites status/worker.json every HEARTBEAT_S, and at once when busy changes. Never stops the worker."""

    def __init__(self):
        self.busy = False
        self.started = now_ms()
        self._wake = threading.Event()

    def start(self):
        threading.Thread(target=self._run, daemon=True).start()

    def set_busy(self, busy: bool):
        self.busy = busy
        self._wake.set()

    def _run(self):
        while True:
            self._wake.clear()
            try:
                body = {'updatedAt': now_ms(), 'busy': self.busy, 'startedAt': self.started, 'steps': STEPS}
                s3_put('status/worker.json', json.dumps(body).encode(), 'application/json')
            except Exception as e:  # noqa: BLE001 - a missed heartbeat only makes the page say "offline"
                print('heartbeat failed:', e, flush=True)
            self._wake.wait(HEARTBEAT_S)


class CancelProbe:
    """Reads the job once in the background (overlapping FASHN's pose/parsing) to see if it was cancelled."""

    def __init__(self, job_id: str):
        self.cancelled = False
        self._t = threading.Thread(target=self._run, args=(job_id,), daemon=True)
        self._t.start()

    def _run(self, job_id):
        for attempt in (1, 2):  # a read racing our own progress write can fail with PreconditionFailed
            try:
                self.cancelled = json.loads(s3_get(f'jobs/{job_id}.json')).get('status') == 'cancelled'
                return
            except Exception as e:  # noqa: BLE001 - unreadable: carry on, the customer may still be waiting
                if attempt == 2:
                    print('cancel check failed:', str(e)[-120:], flush=True)
                time.sleep(0.5)

    def raise_if_cancelled(self):
        self._t.join(timeout=5)
        if self.cancelled:
            raise JobCancelled()


def oldest_marker():
    out = aws('s3api', 'list-objects-v2', '--bucket', BUCKET, '--prefix', 'queue/', '--max-items', '1',
              '--query', 'Contents[0].Key', '--output', 'text').decode().strip()
    out = out.splitlines()[0].strip() if out else ''  # with more markers waiting, the CLI adds a NextToken line
    return None if out in ('', 'None') else out


def open_image(key: str) -> Image.Image:
    if key.endswith('.svg'):
        raise UserError('ชุดนี้ยังเป็นรูปตัวอย่าง ลองชุดด้วย AI ไม่ได้ กรุณาเลือกชุดที่มีรูปจริง', 'sample_image')
    return Image.open(io.BytesIO(s3_get(key))).convert('RGB')


_step_hook = {'fn': None}  # set by generate() for the current job only


def reporting_tqdm(iterable, *args, **kwargs):
    """Stand-in for fashn_vton.pipeline.tqdm: counts the real loop and reports each finished step."""
    items = list(iterable)  # zip of a few dozen timestep pairs: cheap, and gives the real length
    total = len(items)
    hook = _step_hook['fn']

    def steps():
        if hook:
            hook(0, total)  # entering the loop = end of "preparing"
        for i, item in enumerate(items, 1):
            yield item  # the loop body runs between two yields
            if hook:
                hook(i, total)  # step i has finished

    return steps()


def load_model():
    import fashn_vton.pipeline as fashn_pipeline
    from fashn_vton import TryOnPipeline
    import torch
    torch.backends.cudnn.benchmark = True  # fixed input size: let cuDNN pick its fastest kernels once
    pipe = TryOnPipeline(weights_dir=FASHN_WEIGHTS)
    fashn_pipeline.tqdm = reporting_tqdm

    def generate(person, garment, category, on_step=None):
        _step_hook['fn'] = on_step
        try:
            return pipe(person_image=person, garment_image=garment, category=CATEGORY[category],
                        garment_photo_type=PHOTO_TYPE, num_timesteps=STEPS, seed=42).images[0]
        finally:
            _step_hook['fn'] = None

    return generate


POOL = ThreadPoolExecutor(max_workers=3)  # S3 downloads / marker removal run side by side


def process(marker: str, generate, heartbeat: Heartbeat):
    job_id = marker[-36:]  # queue/<ms>-<uuid>: a uuid is 36 characters
    try:
        job = json.loads(s3_get(f'jobs/{job_id}.json'))
    except RuntimeError:  # job file gone (expired or deleted): drop the orphan marker, don't retry it forever
        print(f'skip orphan marker {marker}', flush=True)
        aws('s3', 'rm', f's3://{BUCKET}/{marker}')
        return
    if job.get('status') == 'cancelled':  # cancel check 1: cancelled while still in the queue
        print(f'skip cancelled {job_id}', flush=True)
        aws('s3', 'rm', f's3://{BUCKET}/{marker}')
        return
    save_job(job, status='processing', startedAt=now_ms(), progress=stage('loading'))
    t0 = time.time()
    # status first, marker second (as before); the removal now overlaps the image downloads
    rm = POOL.submit(aws, 's3', 'rm', f's3://{BUCKET}/{marker}')
    heartbeat.set_busy(True)
    writer = ProgressWriter(job)
    try:
        person_f = POOL.submit(open_image, job['personKey'])
        garment_f = POOL.submit(open_image, job['garmentKey'])
        person, garment = person_f.result(), garment_f.result()
        rm.result()
        if job['category'] == 'auto':
            writer.set('classifying')
            cat = classify(garment)
            print(f'  garment looks like: {cat}', flush=True)
            writer.set('preparing', category=cat)
        else:
            writer.set('preparing')
        probe = CancelProbe(job_id)  # cancel check 2: read while FASHN detects pose / parses the body

        def on_step(i, n):
            if i == 0:
                probe.raise_if_cancelled()
            writer.set('generating', i, n)

        result = generate(person, garment, job['category'], on_step)
        writer.set('uploading', STEPS, STEPS)
        buf = io.BytesIO()
        result.convert('RGB').save(buf, 'JPEG', quality=92)
        result_key = f'result/{job_id}.jpg'
        s3_put(result_key, buf.getvalue(), 'image/jpeg')
        writer.close()
        save_job(job, status='done', resultKey=result_key, adviceStatus='pending', progress=stage('advice'))
        print(f'done {job_id} in {time.time() - t0:.1f}s', flush=True)
    except JobCancelled:
        writer.close()
        heartbeat.set_busy(False)
        print(f'cancelled {job_id}', flush=True)  # no job write: keep the status 'cancelled' the server set
        return
    except Exception as e:  # noqa: BLE001 - any failure closes the job so the page stops waiting
        traceback.print_exc()
        writer.close()
        code = e.code if isinstance(e, UserError) else 'generate_failed'
        msg = str(e) if isinstance(e, UserError) else 'สร้างภาพไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'
        save_job(job, status='failed', error=msg, errorCode=code)
        heartbeat.set_busy(False)
        return
    # The image is already on the page; the stylist's opinion follows a few seconds later.
    t1 = time.time()
    try:
        save_job(job, adviceStatus='done', advice=advise(result, job))
        print(f'advice {job_id} in {time.time() - t1:.1f}s', flush=True)
    except Exception:  # noqa: BLE001 - advice is optional: the try-on result stays
        traceback.print_exc()
        save_job(job, adviceStatus='failed')
    heartbeat.set_busy(False)


# ---------------------------------------------------------------- AI stylist (local Ollama, vision model)
OLLAMA = os.environ.get('OLLAMA_URL', 'http://localhost:11434')
ADVICE_MODEL = os.environ.get('ADVICE_MODEL', 'qwen3.5:9b')
CATEGORY_TH = {'top': 'เสื้อ', 'bottom': 'กางเกง/กระโปรง', 'one-piece': 'ชุดเดรส'}
_catalog = {'at': 0.0, 'items': []}


def catalog():
    """Shop items, cached for 5 minutes (each read is one AWS CLI call)."""
    if time.time() - _catalog['at'] > 300:
        out = aws('s3api', 'list-objects-v2', '--bucket', BUCKET, '--prefix', 'catalog/items/',
                  '--query', 'Contents[].Key', '--output', 'json').decode()
        keys = json.loads(out) or []
        _catalog['items'] = [json.loads(s3_get(k)) for k in keys]
        _catalog['at'] = time.time()
    return _catalog['items']


def ask_vision(prompt: str, img: Image.Image, timeout=180) -> dict:
    import requests  # present in the ComfyUI Python
    img = img.convert('RGB')
    img.thumbnail((768, 768))
    buf = io.BytesIO()
    img.save(buf, 'JPEG', quality=88)
    r = requests.post(f'{OLLAMA}/api/chat', timeout=timeout, json={
        'model': ADVICE_MODEL, 'stream': False, 'think': False, 'format': 'json', 'keep_alive': '30m',
        'options': {'temperature': 0.2, 'num_ctx': 4096},
        'messages': [{'role': 'user', 'content': prompt,
                      'images': [base64.b64encode(buf.getvalue()).decode()]}]})
    r.raise_for_status()
    return json.loads(r.json()['message']['content'])


def classify(garment: Image.Image) -> str:
    """What kind of garment is the uploaded photo? -> top | bottom | one-piece."""
    prompt = """Look at the main garment in this product photo (worn by a model, or laid flat).
Classify it for a virtual try-on system:
- "top": shirt, t-shirt, blouse, sweater, jacket, coat (upper body only)
- "bottom": trousers, jeans, shorts, skirt (lower body only)
- "one-piece": dress, jumpsuit, overalls, or a full matching outfit that covers upper and lower body as one look
If the model wears a separate top and bottom, the product is the piece the photo is about: the one with
more detail, texture, buttons, collar or print, styled to be noticed. Plain basics (plain trousers, plain
tee) are styling filler. When both are equally plain, a shirt or jacket with buttons/collar is the product.
Answer JSON only: {"product": "short description of the product piece", "category": "top" | "bottom" | "one-piece"}"""
    try:
        cat = str(ask_vision(prompt, garment, timeout=120).get('category', '')).strip()
    except Exception as e:  # noqa: BLE001
        print('classify failed:', e, flush=True)
        cat = ''
    if cat not in CATEGORY:
        raise UserError('ระบบดูประเภทชุดไม่ออก กรุณาเลือกเองว่าเป็นเสื้อ กางเกง/กระโปรง หรือชุดเดรส', 'classify_failed')
    return cat


def clamp(v, lo=1, hi=10):
    try:
        return max(lo, min(hi, int(round(float(v)))))
    except (TypeError, ValueError):
        return None


def strings(v, n):
    return [str(x).strip() for x in (v if isinstance(v, list) else []) if str(x).strip()][:n]


def worn_item_ids(job: dict) -> set:
    """Shop items already in this look: this job's piece plus the pieces of the earlier looks it was layered on."""
    ids = {job.get('itemId')}
    base = job.get('baseJobId')
    for _ in range(10):  # a look has a few layers at most; the cap stops a bad chain
        if not base:
            break
        try:
            prev = json.loads(s3_get(f'jobs/{base}.json'))
        except RuntimeError:  # earlier job expired: suggest from what we know
            break
        ids.add(prev.get('itemId'))
        base = prev.get('baseJobId')
    ids.discard(None)
    return ids


def advise(result: Image.Image, job: dict) -> dict:
    worn = worn_item_ids(job)
    items = [i for i in catalog() if i.get('id') not in worn]
    menu = '\n'.join(f'{n}. {i["name"]} ({CATEGORY_TH.get(i["category"], "")})' for n, i in enumerate(items, 1))
    garment = job.get('garmentName') or 'ชุดที่ลูกค้าอัปโหลด'
    prompt = f"""คุณคือสไตลิสต์แฟชั่นมืออาชีพ พูดไทยเป็นกันเองแต่สุภาพ
ในรูปคือคนที่เพิ่งลองใส่ "{garment}" ({CATEGORY_TH.get(job['category'], '')}) ชิ้นอื่นในรูปคือของที่เขาใส่อยู่เดิม
ประเมินทั้งลุคที่เห็นในรูปจริง ๆ (เสื้อ, กางเกงหรือกระโปรง, รองเท้า) ห้ามเดาสิ่งที่ไม่เห็น
ให้คะแนน 1-10:
- body: ชิ้นที่ลองเข้ากับตัวคนนี้แค่ไหน (โทนสีกับสีผิว, ทรงกับรูปร่าง, ความยาว)
- match: ชิ้นที่ลองเข้ากับชิ้นอื่นที่ใส่อยู่แค่ไหน (สี, สไตล์, สัดส่วน)
- shoes: รองเท้าที่ใส่อยู่เข้ากับลุคนี้แค่ไหน
- overall: ภาพรวมทั้งลุค
เรียกชื่อชิ้นผ้าให้ถูกประเภท ใช้คำง่าย ๆ ประโยคสั้น

ชุดในร้านที่แนะนำได้ (เลือกได้ 1 ชิ้นที่จะทำให้ลุคนี้ดีขึ้นมากที่สุด เช่นชิ้นที่เข้ากับของที่ใส่อยู่ หรือ 0 ถ้าไม่มีชิ้นไหนช่วย):
{menu or '(ไม่มี)'}

ตอบเป็น JSON เท่านั้น:
{{"overall": 1-10, "body": 1-10, "match": 1-10, "shoes": 1-10,
"verdict": "สรุปลุคนี้ 1 ประโยค",
"good": ["จุดที่เข้ากัน", "...สูงสุด 3"],
"improve": ["จุดที่ควรปรับ", "...สูงสุด 2"],
"shoes_tip": "รองเท้าแบบไหนจะเข้ากับลุคนี้ 1 ประโยค",
"better": "ถ้าจะให้เหมาะกว่านี้ ชิ้นที่ลองควรเป็นสี/ทรง/ความยาวแบบไหน 1 ประโยค",
"occasions": ["โอกาสที่เหมาะใส่", "...สูงสุด 3"],
"suggest": เลขชุดจากรายการหรือ 0, "suggest_reason": "ทำไมชิ้นนั้นถึงเข้ากับลุคนี้ 1 ประโยค"}}"""
    a = ask_vision(prompt, result)
    scores = {k: clamp(a.get(k)) for k in ('overall', 'body', 'match', 'shoes')}
    if scores['overall'] is None:
        raise ValueError(f'no overall score: {a}')
    pick = clamp(a.get('suggest'), 0, len(items))
    suggestion = None
    if pick:
        i = items[pick - 1]
        suggestion = {'itemId': i['id'], 'name': i['name'], 'category': i['category'],
                      'reason': str(a.get('suggest_reason') or '').strip()}
    return {
        'scores': scores,
        'verdict': str(a.get('verdict') or '').strip(),
        'good': strings(a.get('good'), 3),
        'improve': strings(a.get('improve'), 2),
        'shoesTip': str(a.get('shoes_tip') or '').strip(),
        'better': str(a.get('better') or '').strip(),
        'occasions': strings(a.get('occasions'), 3),
        'suggestion': suggestion,
    }


def main():
    print('loading model…', flush=True)
    generate = load_model()
    warm = os.path.join(os.path.dirname(__file__), '..', 'assets', 'catalog')
    try:  # the first run pays for CUDA/cuDNN setup (~45 s vs ~30 s): pay it now, not on a customer's job
        t = time.time()
        generate(Image.open(os.path.join(warm, 'hero-person.jpg')).convert('RGB'),
                 Image.open(os.path.join(warm, 'top-white-shirt.jpg')).convert('RGB'), 'top')
        print(f'warm-up done in {time.time() - t:.1f}s', flush=True)
    except Exception as e:  # noqa: BLE001 - warm-up is optional
        print('warm-up skipped:', e, flush=True)
    heartbeat = Heartbeat()
    heartbeat.start()  # after the model loaded: "online" means the worker can take a job now
    print(f'ready: polling s3://{BUCKET}/queue/ every {POLL_S}s, {STEPS} steps', flush=True)
    while True:
        try:
            marker = oldest_marker()
            if not marker:
                time.sleep(POLL_S)
                continue
            process(marker, generate, heartbeat)
        except Exception as e:  # noqa: BLE001 - network / expired credentials: keep the worker alive
            print('error:', e, flush=True)
            time.sleep(10)


if __name__ == '__main__':
    main()
