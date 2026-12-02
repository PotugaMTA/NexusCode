"""Drive the interactive TUI through a Windows pseudo-terminal.

Used during development to check the prompt, streaming, slash commands and exit
path without a human at the keyboard. Not part of the test suite.
"""

import re
import sys
import threading
import time

import winpty

ANSI = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]")


def clean(text: str) -> str:
    return ANSI.sub("", text).replace("\r", "")


class Terminal:
    def __init__(self, command: str, cwd: str, cols: int = 120, rows: int = 45):
        self.proc = winpty.PtyProcess.spawn(
            command,
            dimensions=(rows, cols),
            cwd=cwd,
            env={
                **__import__("os").environ,
                "FORCE_COLOR": "3",
                "NO_COLOR": "",
                "TERM": "xterm-256color",
            },
        )
        self.buffer = ""
        self.lock = threading.Lock()
        self.done = False
        self.thread = threading.Thread(target=self._reader, daemon=True)
        self.thread.start()

    def _reader(self) -> None:
        while not self.done:
            try:
                data = self.proc.read(4096)
            except (EOFError, OSError):
                self.done = True
                break
            if not data:
                self.done = True
                break
            with self.lock:
                self.buffer += data

    def text(self) -> str:
        with self.lock:
            return clean(self.buffer)

    def send(self, keys: str) -> None:
        self.proc.write(keys)

    def wait_for(self, needle: str, timeout: float = 10.0) -> bool:
        end = time.time() + timeout
        while time.time() < end:
            if needle in self.text():
                return True
            if self.done:
                return needle in self.text()
            time.sleep(0.1)
        return False

    def settle(self, seconds: float = 0.8) -> None:
        time.sleep(seconds)

    def alive(self) -> bool:
        return self.proc.isalive()

    def stop(self) -> None:
        self.done = True
        try:
            self.proc.terminate(force=True)
        except Exception:
            pass


def main() -> None:
    # The banner and boxes use box-drawing characters; the Windows console
    # defaults to cp1252 and dies printing them.
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    repo = r"C:\Users\music\Desktop\Projetos\IA\NexusCode"
    term = Terminal("node dist/cli.js --mock", repo)
    try:
        assert term.wait_for("Welcome back", timeout=20), "no banner"
        print("banner: ok")
        assert term.wait_for("❯", timeout=10), "no prompt"
        print("prompt: ok")

        term.send("hello there\r")
        assert term.wait_for("Mock backend online", timeout=20), "no mock reply"
        print("reply: ok")
        assert term.wait_for("hello there", timeout=5)
        print("echo of user text: ok")

        term.send("/cost\r")
        assert term.wait_for("context", timeout=10), "no /cost output"
        print("/cost: ok")

        term.send("/help\r")
        assert term.wait_for("Commands", timeout=10), "no /help output"
        print("/help: ok")

        term.send("/quit\r")
        for _ in range(60):
            if not term.alive():
                break
            time.sleep(0.1)
        assert not term.alive(), "process did not exit on /quit"
        print("exit: ok")
        tail = term.text()[-400:]
        print("--- tail ---")
        print(tail)
    finally:
        term.stop()


if __name__ == "__main__":
    main()
