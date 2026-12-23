"""멀티미터 시험 페이지용 로컬 서버 (/ask 말고는 파이썬 기본 기능만 씀).
실행: py serve.py  ->  크롬에서 http://localhost:8740

페이지 -> 서버:  POST /log     받은 값·답장을 frames.jsonl 에 한 줄씩 쌓음
서버 -> 페이지:  GET  /events  열어 둔 페이지로 명령을 실시간으로 흘려보냄 (SSE)
명령 넣기:       POST /cmd     본문(JSON 한 줄)을 열려 있는 모든 페이지로 보냄. 응답 = 받은 페이지 수
  예) curl -X POST localhost:8740/cmd --data-binary "{\"cmd\":\"info\"}"
  명령 종류는 README "원격 명령" 절.
자비스:          POST /ask     측정 이벤트(JSON)를 Claude 에 보내 소리로 읽을 답 {"text"} 를 돌려줌. 오간 것은 ask.jsonl
  "session" 이 있으면 그 세션의 앞 대화를 이어 붙이고, "images"(base64 JPEG 목록)는 asks/ 에 두고 같이 보냄 (bench.html)
받아쓰기:        POST /hear    폰이 보낸 말 토막(JSON {"pcm": base64})을 PC 음성 창구(127.0.0.1:8732 /hear)로 중계해 {"text"} 를 돌려줌. 저장 안 함
  폰(https://jinofbk.com)은 Tailscale 로 이 PC 에 붙는다: tailscale serve --bg 8740. 이 길만 anthropic 패키지가 필요함
"""
import base64
import functools
import http.server
import json
import os
import queue
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
LOG = HERE / "frames.jsonl"
ASK_LOG = HERE / "ask.jsonl"  # 회사 기판 핀 이름이 들어가니 저장소에 올리지 않음(.gitignore)
PORT = 8740  # 8765 는 encar MCP 몫(C:/Programming/PORTS.md)
ALLOWED_ORIGINS = {f"http://localhost:{PORT}", f"http://127.0.0.1:{PORT}"}
ASK_ORIGINS = ALLOWED_ORIGINS | {"https://jinofbk.com"}  # 폰 페이지는 /ask 만. /cmd·/log 는 PC 안에서만
ASK_IMG = HERE / "asks"  # bench.html 이 보낸 보드 사진. ask.jsonl 에는 경로만 (.gitignore)
MODEL = "claude-opus-5-5"
SYSTEM = (
    "너는 작업대에서 멀티미터로 기판을 재는 사람 옆의 조수다. 받은 JSON 은 방금 끝난 측정 이벤트이거나, "
    "사람이 한 말(question)과 그때의 계기 값(meter: 지금 값, recent: 최근 몇 초 값)이다. 사진이 오면 지금 재는 보드다. "
    "계기 HOLD 는 사람이 잰 값을 붙잡아 묻는 신호이니 풀라고 하지 않는다. "
    "사람은 두 손에 리드를 들고 있어 화면을 못 보고 귀로만 듣는다. "
    "한국어로 두세 문장, 소리 내어 읽기 좋게 답한다: 값이 무엇을 뜻하는지, 그리고 다음에 잴 곳 하나(사진에서 찾을 수 있게 위치로). "
    "핀 기능·넷 이름·사진에서 확인되지 않는 것은 추측이라고 말한다. 목록·기호·마크다운은 쓰지 않는다."
)
pages = []  # 열려 있는 페이지마다 명령 대기줄 하나
# bench.html 세션마다 오간 대화. session 없는 요청(map.html)은 한 번짜리
# ponytail: 메모리에만 둠. serve.py 를 다시 띄우면 대화가 비고(ask.jsonl 에는 남음), 이어 가려면 페이지에서 "새 보드" 후 사진부터
sessions = {}
ask_lock = threading.Lock()  # 한 사람이 쓰는 중계라 한 번에 하나만


def api_key():
    """credit.py 와 같은 자리: 환경 변수, 없으면 ~/.secrets/tokens.env. 값은 출력하지 않는다."""
    if os.environ.get("ANTHROPIC_API_KEY"):
        return os.environ["ANTHROPIC_API_KEY"]
    f = Path.home() / ".secrets" / "tokens.env"
    for line in f.read_text(encoding="utf-8").splitlines() if f.exists() else []:
        if line.startswith(("ANTHROPIC_API_KEY=", "CLAUDE_API_KEY=")):
            return line.split("=", 1)[1].strip().strip("\"'")
    raise RuntimeError("API 키 없음 (~/.secrets/tokens.env 의 ANTHROPIC_API_KEY)")


def save_images(imgs):
    """사진(base64 JPEG)을 asks/ 에 두고 파일 이름만 돌려줌 (장부가 MB 단위로 불지 않게)."""
    ASK_IMG.mkdir(exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    names = []
    for i, b in enumerate(imgs):
        (ASK_IMG / f"{stamp}-{i}.jpg").write_bytes(base64.b64decode(b, validate=True))
        names.append(f"{stamp}-{i}.jpg")
    return names


def ask(ev, imgs, sid):
    import anthropic  # /ask 를 쓸 때만 필요. 나머지 길은 기본 기능만
    content = [{"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": b}} for b in imgs]
    content.append({"type": "text", "text": json.dumps(ev, ensure_ascii=False)})
    msgs = sessions.get(sid, []) + [{"role": "user", "content": content}]
    r = anthropic.Anthropic(api_key=api_key()).beta.messages.create(
        model=MODEL, max_tokens=4000, system=SYSTEM, messages=msgs,
        cache_control={"type": "ephemeral"},  # 세션은 사진·앞 대화가 매번 같이 가니 캐시로 읽음
        # 귀로 듣는 짧은 답. 지도 훑기는 빠른 쪽, 사진 보며 이어 묻는 세션은 한 단계 더 생각
        output_config={"effort": "medium" if sid else "low"},
        betas=["server-side-fallback-2026-07-01"], extra_body={"fallbacks": "default"},  # 안전 분류기가 거절하면 다른 모델이 이어 받음
    )
    text = "".join(b.text for b in r.content if b.type == "text").strip()
    if r.stop_reason == "refusal" or not text:
        raise RuntimeError(f"답이 비었음 ({r.stop_reason})")
    if sid:  # 실패한 질문은 대화에 안 넣음(다시 물을 수 있게). 답은 받은 그대로 넣어야 다음 차례에 생각 블록이 이어짐
        sessions[sid] = msgs + [{"role": "assistant", "content": r.content}]
    return text, r


class Handler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path != "/events":
            return super().do_GET()
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        q = queue.Queue()
        pages.append(q)
        try:
            while True:
                try:
                    msg = "data: " + q.get(timeout=15) + "\n\n"
                except queue.Empty:
                    msg = ": ping\n\n"  # 끊긴 페이지를 알아채려고 15초마다 빈 줄
                self.wfile.write(msg.encode("utf-8"))
                self.wfile.flush()
        except OSError:
            pass
        finally:
            pages.remove(q)

    def do_POST(self):
        # 다른 웹사이트가 이 PC 브라우저를 통해 몰래 보내는 요청은 거절 (curl 은 Origin 이 없어 통과)
        origin = self.headers.get("Origin")
        if origin and origin not in (ASK_ORIGINS if self.path in ("/ask", "/hear") else ALLOWED_ORIGINS):
            return self.send_error(403)
        n = int(self.headers.get("Content-Length") or 0)
        if self.path not in ("/log", "/cmd", "/ask", "/hear") or not 0 < n <= (8 << 20 if self.path in ("/ask", "/hear") else 4096):  # /ask 는 사진, /hear 는 소리가 실려 옴
            return self.send_error(400)
        if self.path == "/ask":
            return self.answer(origin, self.rfile.read(n).decode("utf-8", "replace"))
        if self.path == "/hear":
            return self.hear(origin, self.rfile.read(n))
        line =self.rfile.read(n).decode("utf-8", "replace").replace("\r", " ").replace("\n", " ")
        if self.path == "/log":
            with LOG.open("a", encoding="utf-8") as f:
                f.write(line + "\n")
            self.send_response(204)
            self.end_headers()
        else:
            targets = list(pages)
            for q in targets:
                q.put(line)
            body = str(len(targets)).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    def hear(self, origin, body):
        """말 토막을 같은 PC 의 음성 창구로 넘기고 그 상태 코드·본문을 그대로 돌려줌. 소리는 저장하지 않음."""
        req = urllib.request.Request(
            "http://127.0.0.1:8732/hear", data=body, method="POST",
            headers={"Host": "127.0.0.1:8732", "Origin": "http://127.0.0.1:8732", "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                code, data = r.status, r.read()
        except urllib.error.HTTPError as e:
            code, data = e.code, e.read()
        except (urllib.error.URLError, ConnectionError, TimeoutError, OSError):
            code, data = 503, json.dumps({"error": "받아쓰기 서버(음성 창구 8732)가 안 떠 있어요"}, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        if origin:
            self.send_header("Access-Control-Allow-Origin", origin)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def answer(self, origin, body):
        t0 = time.time()
        rec = {"t": time.strftime("%Y-%m-%dT%H:%M:%S"), "model": MODEL, "request": body}
        try:
            ev = json.loads(body)
            if not isinstance(ev, dict):
                raise ValueError("본문이 JSON 객체가 아님")
            sid, imgs = ev.pop("session", None), ev.pop("images", [])
            rec |= {"session": sid, "request": ev, "images": save_images(imgs)}
            with ask_lock:
                text, r = ask(ev, imgs, sid)
            rec |= {"text": text, "response": r.to_dict()}
            code, out = 200, {"text": text}
        except Exception as e:
            rec["error"] = repr(e)
            code, out = 502, {"error": str(e)[:200]}
        rec["ms"] = round((time.time() - t0) * 1000)
        with ASK_LOG.open("a", encoding="utf-8") as f:
            f.write(json.dumps(rec, ensure_ascii=False, default=str) + "\n")
        data = json.dumps(out, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        if origin:
            self.send_header("Access-Control-Allow-Origin", origin)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    # ponytail: 페이지는 text/plain 으로 보내 사전 확인이 안 생기지만, 크롬의 사설망 접근 검사가 묻는 경우를 대비해 둠
    def do_OPTIONS(self):
        origin = self.headers.get("Origin")
        if self.path != "/ask" or origin not in ASK_ORIGINS:
            return self.send_error(403)
        self.send_response(204)
        for k, v in (("Access-Control-Allow-Origin", origin), ("Access-Control-Allow-Methods", "POST"),
                     ("Access-Control-Allow-Headers", "Content-Type"), ("Access-Control-Allow-Private-Network", "true")):
            self.send_header(k, v)
        self.end_headers()

    def log_message(self, *args):  # 값마다 한 줄씩 찍히는 접속 기록은 끔
        pass


if __name__ == "__main__":
    print(f"http://localhost:{PORT}  (끝낼 때 Ctrl+C)  기록 파일: {LOG}")
    handler = functools.partial(Handler, directory=str(HERE))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), handler)
    server.daemon_threads = True  # 열려 있는 /events 때문에 Ctrl+C 가 안 먹는 것 방지
    server.serve_forever()
