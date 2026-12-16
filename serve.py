"""멀티미터 시험 페이지용 로컬 서버 (파이썬 기본 기능만 씀).
실행: py serve.py  ->  크롬에서 http://localhost:8740

페이지 -> 서버:  POST /log     받은 값·답장을 frames.jsonl 에 한 줄씩 쌓음
서버 -> 페이지:  GET  /events  열어 둔 페이지로 명령을 실시간으로 흘려보냄 (SSE)
명령 넣기:       POST /cmd     본문(JSON 한 줄)을 열려 있는 모든 페이지로 보냄. 응답 = 받은 페이지 수
  예) curl -X POST localhost:8740/cmd --data-binary "{\"cmd\":\"info\"}"
  명령 종류는 README "원격 명령" 절.
"""
import functools
import http.server
import queue
from pathlib import Path

HERE = Path(__file__).resolve().parent
LOG = HERE / "frames.jsonl"
PORT = 8740  # 8765 는 encar MCP 몫(C:/Programming/PORTS.md)
ALLOWED_ORIGINS = {f"http://localhost:{PORT}", f"http://127.0.0.1:{PORT}"}
pages = []  # 열려 있는 페이지마다 명령 대기줄 하나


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
        if origin and origin not in ALLOWED_ORIGINS:
            return self.send_error(403)
        n = int(self.headers.get("Content-Length") or 0)
        if self.path not in ("/log", "/cmd") or not 0 < n <= 4096:
            return self.send_error(400)
        line = self.rfile.read(n).decode("utf-8", "replace").replace("\r", " ").replace("\n", " ")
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

    def log_message(self, *args):  # 값마다 한 줄씩 찍히는 접속 기록은 끔
        pass


if __name__ == "__main__":
    print(f"http://localhost:{PORT}  (끝낼 때 Ctrl+C)  기록 파일: {LOG}")
    handler = functools.partial(Handler, directory=str(HERE))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), handler)
    server.daemon_threads = True  # 열려 있는 /events 때문에 Ctrl+C 가 안 먹는 것 방지
    server.serve_forever()
