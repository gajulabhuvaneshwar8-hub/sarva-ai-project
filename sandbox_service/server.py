"""Standalone HTTP sandbox worker for SarvaAI multi-language code execution.

Supports: python, javascript (node), c (gcc), java (javac + java).

MUST run inside a hardened, unprivileged, internet-isolated container:
  --user 10002:10002
  --read-only
  --tmpfs /tmp:size=64m,nosuid,nodev,exec
  --cap-drop ALL
  --security-opt no-new-privileges
  --cpus 0.5
  --memory 256m
  --pids-limit 32
  Docker network with `internal: true` (zero outbound internet access)
"""

import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import re
import signal
import subprocess
import sys
import tempfile
import time
import uuid

SUPPORTED_LANGUAGES = ("python", "javascript", "c", "java")
MAX_CODE_BYTES = 32_768
MAX_TIMEOUT_SECONDS = int(os.environ.get("SANDBOX_MAX_TIMEOUT_SECONDS", "10"))
DEFAULT_MEMORY_MB = int(os.environ.get("SANDBOX_MAX_MEMORY_MB", "256"))
DEFAULT_OUTPUT_BYTES = int(os.environ.get("SANDBOX_MAX_OUTPUT_BYTES", "65536"))
DEFAULT_MAX_PROCS = int(os.environ.get("SANDBOX_MAX_PROCS", "16"))
DEFAULT_MAX_FILE_BYTES = int(os.environ.get("SANDBOX_MAX_FILE_BYTES", "1048576"))
AUTH_TOKEN = os.environ.get("SANDBOX_AUTH_TOKEN", "").strip()
PORT = int(os.environ.get("PORT", "8080"))

_PATH_SANITIZE_RE = re.compile(r"/tmp/sbx_[A-Za-z0-9_]+")
_JAVA_PUBLIC_CLASS_RE = re.compile(r"\bpublic\s+class\s+([A-Za-z_][A-Za-z0-9_]*)\b")
_JAVA_CLASS_RE = re.compile(r"\bclass\s+([A-Za-z_][A-Za-z0-9_]*)\b")


def _sanitize_output(raw: bytes, max_bytes: int) -> tuple[str, bool]:
    truncated = len(raw) > max_bytes
    clipped = raw[:max_bytes]
    text = clipped.decode("utf-8", errors="replace")
    text = _PATH_SANITIZE_RE.sub("<sandbox>", text)
    return text, truncated


def _make_rlimit_preexec(timeout_s: int, mem_mb: int, *, apply_as_limit: bool = True, max_procs: int = DEFAULT_MAX_PROCS):
    """Apply POSIX resource limits inside the isolated Linux child process."""

    def _apply() -> None:
        if sys.platform == "win32":
            return
        import resource

        # Soft limit sends SIGXCPU at timeout_s (distinguishable from SIGKILL OOM);
        # hard limit (+1s) remains as a backstop if user code ignores SIGXCPU.
        resource.setrlimit(resource.RLIMIT_CPU, (timeout_s, timeout_s + 1))
        if apply_as_limit:
            mem_bytes = mem_mb * 1024 * 1024
            resource.setrlimit(resource.RLIMIT_AS, (mem_bytes, mem_bytes))
        resource.setrlimit(resource.RLIMIT_FSIZE, (DEFAULT_MAX_FILE_BYTES, DEFAULT_MAX_FILE_BYTES))
        resource.setrlimit(resource.RLIMIT_NOFILE, (64, 64))
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        if hasattr(resource, "RLIMIT_NPROC"):
            resource.setrlimit(resource.RLIMIT_NPROC, (max_procs, max_procs))
        os.setsid()

    return _apply


def _kill_process_group(proc: subprocess.Popen | None) -> tuple[bytes, bytes]:
    if proc is None:
        return b"", b""
    try:
        if sys.platform != "win32":
            os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
        else:
            proc.kill()
    except ProcessLookupError:
        pass
    try:
        return proc.communicate(timeout=2)
    except Exception:
        return b"", b""


def _run_step(
    cmd: list[str],
    *,
    cwd: str,
    env: dict[str, str],
    timeout_s: int,
    mem_mb: int,
    max_output_bytes: int,
    apply_as_limit: bool = True,
    max_procs: int = DEFAULT_MAX_PROCS,
) -> tuple[int | None, str, str, bool, bool]:
    """Run a single sandboxed subprocess step.

    Returns (exit_code, stdout, stderr, truncated, timed_out).
    """
    proc: subprocess.Popen | None = None
    try:
        proc = subprocess.Popen(
            cmd,
            cwd=cwd,
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            preexec_fn=_make_rlimit_preexec(
                timeout_s, mem_mb, apply_as_limit=apply_as_limit, max_procs=max_procs
            )
            if sys.platform != "win32"
            else None,
        )
        raw_out, raw_err = proc.communicate(timeout=timeout_s)
        stdout, out_trunc = _sanitize_output(raw_out, max_output_bytes)
        stderr, err_trunc = _sanitize_output(raw_err, max_output_bytes)
        return proc.returncode, stdout, stderr, (out_trunc or err_trunc), False
    except subprocess.TimeoutExpired:
        raw_out, raw_err = _kill_process_group(proc)
        stdout, out_trunc = _sanitize_output(raw_out, max_output_bytes)
        stderr, err_trunc = _sanitize_output(raw_err, max_output_bytes)
        return None, stdout, stderr or f"Execution exceeded timeout limit ({timeout_s}s).", (out_trunc or err_trunc), True


def _classify_exit(exit_code: int | None, stderr: str, *, timed_out: bool, compile_step: bool = False) -> str:
    sigxcpu = getattr(signal, "SIGXCPU", None)
    if timed_out or (sigxcpu is not None and exit_code == -sigxcpu):
        return "timeout"
    if exit_code == 0:
        return "completed"
    if compile_step:
        return "syntax_error"
    if "MemoryError" in stderr or "OutOfMemoryError" in stderr or "heap out of memory" in stderr.lower() or exit_code == -9:
        return "memory_limit"
    if "SyntaxError" in stderr:
        return "syntax_error"
    return "runtime_error"


def _base_safe_env(tmpdir: str) -> dict[str, str]:
    return {
        "HOME": tmpdir,
        "TMPDIR": tmpdir,
        "PATH": "/usr/local/bin:/usr/bin:/bin",
        "LANG": "C.UTF-8",
    }


def _result_payload(
    exec_id: str,
    language: str,
    status: str,
    stdout: str,
    stderr: str,
    exit_code: int | None,
    start: float,
    truncated: bool,
) -> dict:
    return {
        "execution_id": exec_id,
        "status": status,
        "stdout": stdout,
        "stderr": stderr,
        "exit_code": exit_code,
        "execution_time_ms": int((time.perf_counter() - start) * 1000),
        "language": language,
        "truncated": truncated,
    }


def execute_python_isolated(
    code: str,
    timeout_s: int,
    mem_mb: int,
    max_output_bytes: int,
) -> dict:
    exec_id = str(uuid.uuid4())
    start = time.perf_counter()
    with tempfile.TemporaryDirectory(prefix="sbx_") as tmpdir:
        script_path = os.path.join(tmpdir, "main.py")
        with open(script_path, "w", encoding="utf-8") as handle:
            handle.write(code)
        env = {
            **_base_safe_env(tmpdir),
            "PYTHONDONTWRITEBYTECODE": "1",
            "PYTHONNOUSERSITE": "1",
            "PYTHONUNBUFFERED": "1",
        }
        exit_code, stdout, stderr, trunc, timed_out = _run_step(
            [sys.executable, "-I", "-S", script_path],
            cwd=tmpdir,
            env=env,
            timeout_s=timeout_s,
            mem_mb=mem_mb,
            max_output_bytes=max_output_bytes,
            apply_as_limit=True,
        )
        status = _classify_exit(exit_code, stderr, timed_out=timed_out)
        if status == "timeout" and not stderr:
            stderr = f"Execution exceeded timeout limit ({timeout_s}s)."
        return _result_payload(exec_id, "python", status, stdout, stderr, None if timed_out else exit_code, start, trunc)


def execute_javascript_isolated(
    code: str,
    timeout_s: int,
    mem_mb: int,
    max_output_bytes: int,
) -> dict:
    exec_id = str(uuid.uuid4())
    start = time.perf_counter()
    heap_mb = max(32, min(mem_mb // 2, 128))
    with tempfile.TemporaryDirectory(prefix="sbx_") as tmpdir:
        script_path = os.path.join(tmpdir, "main.js")
        with open(script_path, "w", encoding="utf-8") as handle:
            handle.write(code)
        env = {
            **_base_safe_env(tmpdir),
            "NODE_OPTIONS": "",
        }
        # Node/V8 reserves virtual address space >256MB, so enforce strict V8 heap cap
        # via --max-old-space-size alongside the container cgroup mem_limit.
        exit_code, stdout, stderr, trunc, timed_out = _run_step(
            ["node", f"--max-old-space-size={heap_mb}", script_path],
            cwd=tmpdir,
            env=env,
            timeout_s=timeout_s,
            mem_mb=mem_mb,
            max_output_bytes=max_output_bytes,
            apply_as_limit=False,
            max_procs=32,
        )
        status = _classify_exit(exit_code, stderr, timed_out=timed_out)
        if status == "timeout" and not stderr:
            stderr = f"Execution exceeded timeout limit ({timeout_s}s)."
        return _result_payload(exec_id, "javascript", status, stdout, stderr, None if timed_out else exit_code, start, trunc)


def execute_c_isolated(
    code: str,
    timeout_s: int,
    mem_mb: int,
    max_output_bytes: int,
) -> dict:
    exec_id = str(uuid.uuid4())
    start = time.perf_counter()
    with tempfile.TemporaryDirectory(prefix="sbx_") as tmpdir:
        src_path = os.path.join(tmpdir, "main.c")
        bin_path = os.path.join(tmpdir, "main")
        with open(src_path, "w", encoding="utf-8") as handle:
            handle.write(code)
        env = _base_safe_env(tmpdir)

        # Compile step (relaxed AS limit so gcc/cc1 can run inside container cgroup).
        c_exit, c_out, c_err, c_trunc, c_to = _run_step(
            ["gcc", "-O1", "-std=c11", "-Wall", "-o", bin_path, src_path, "-lm"],
            cwd=tmpdir,
            env=env,
            timeout_s=timeout_s,
            mem_mb=mem_mb,
            max_output_bytes=max_output_bytes,
            apply_as_limit=False,
            max_procs=32,
        )
        if c_to or c_exit != 0:
            status = _classify_exit(c_exit, c_err, timed_out=c_to, compile_step=True)
            return _result_payload(exec_id, "c", status, c_out, c_err, None if c_to else c_exit, start, c_trunc)

        remaining_s = max(1, timeout_s - int(time.perf_counter() - start))
        r_exit, r_out, r_err, r_trunc, r_to = _run_step(
            [bin_path],
            cwd=tmpdir,
            env=env,
            timeout_s=remaining_s,
            mem_mb=mem_mb,
            max_output_bytes=max_output_bytes,
            apply_as_limit=True,
        )
        status = _classify_exit(r_exit, r_err, timed_out=r_to)
        return _result_payload(exec_id, "c", status, r_out, r_err, None if r_to else r_exit, start, r_trunc)


def _extract_java_class_name(code: str) -> str:
    pub_match = _JAVA_PUBLIC_CLASS_RE.search(code)
    if pub_match:
        return pub_match.group(1)
    cls_match = _JAVA_CLASS_RE.search(code)
    if cls_match:
        return cls_match.group(1)
    return "Main"


def execute_java_isolated(
    code: str,
    timeout_s: int,
    mem_mb: int,
    max_output_bytes: int,
) -> dict:
    exec_id = str(uuid.uuid4())
    start = time.perf_counter()
    class_name = _extract_java_class_name(code)
    heap_mb = max(32, min(mem_mb // 2, 128))
    with tempfile.TemporaryDirectory(prefix="sbx_") as tmpdir:
        src_path = os.path.join(tmpdir, f"{class_name}.java")
        with open(src_path, "w", encoding="utf-8") as handle:
            handle.write(code)
        env = _base_safe_env(tmpdir)

        # JVM reserves >1GB virtual address space; bound heap/metaspace explicitly
        # alongside container cgroup mem_limit.
        c_exit, c_out, c_err, c_trunc, c_to = _run_step(
            ["javac", "-J-Xmx128m", "-J-XX:ActiveProcessorCount=1", src_path],
            cwd=tmpdir,
            env=env,
            timeout_s=timeout_s,
            mem_mb=mem_mb,
            max_output_bytes=max_output_bytes,
            apply_as_limit=False,
            max_procs=32,
        )
        if c_to or c_exit != 0:
            status = _classify_exit(c_exit, c_err, timed_out=c_to, compile_step=True)
            return _result_payload(exec_id, "java", status, c_out, c_err, None if c_to else c_exit, start, c_trunc)

        remaining_s = max(1, timeout_s - int(time.perf_counter() - start))
        r_exit, r_out, r_err, r_trunc, r_to = _run_step(
            [
                "java",
                f"-Xmx{heap_mb}m",
                "-XX:CompressedClassSpaceSize=32m",
                "-XX:MaxMetaspaceSize=64m",
                "-XX:ActiveProcessorCount=1",
                "-cp",
                tmpdir,
                class_name,
            ],
            cwd=tmpdir,
            env=env,
            timeout_s=remaining_s,
            mem_mb=mem_mb,
            max_output_bytes=max_output_bytes,
            apply_as_limit=False,
            max_procs=32,
        )
        status = _classify_exit(r_exit, r_err, timed_out=r_to)
        return _result_payload(exec_id, "java", status, r_out, r_err, None if r_to else r_exit, start, r_trunc)


def execute_code_isolated(
    language: str,
    code: str,
    timeout_s: int,
    mem_mb: int,
    max_output_bytes: int,
) -> dict:
    if language == "python":
        return execute_python_isolated(code, timeout_s, mem_mb, max_output_bytes)
    if language == "javascript":
        return execute_javascript_isolated(code, timeout_s, mem_mb, max_output_bytes)
    if language == "c":
        return execute_c_isolated(code, timeout_s, mem_mb, max_output_bytes)
    if language == "java":
        return execute_java_isolated(code, timeout_s, mem_mb, max_output_bytes)
    raise ValueError(f"Unsupported language: {language}")


def _parse_bounded_int(
    payload: dict,
    field_name: str,
    default: int,
    *,
    min_val: int,
    max_val: int,
) -> int:
    """Strictly parse and bound an optional integer execution parameter."""
    if field_name not in payload:
        return default
    raw = payload[field_name]
    if raw is None or isinstance(raw, bool) or not isinstance(raw, int):
        raise ValueError(f"'{field_name}' must be an integer between {min_val} and {max_val}.")
    if raw < min_val or raw > max_val:
        raise ValueError(f"'{field_name}' must be between {min_val} and {max_val}.")
    return raw


class SandboxHandler(BaseHTTPRequestHandler):
    # Applied by StreamRequestHandler.setup() to every accepted client connection.
    timeout = 5

    def log_message(self, format: str, *args) -> None:  # noqa: A002
        # Suppress default request logging to avoid leaking submitted code or tokens
        return

    def _drain_small_body(self) -> bool:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return True
        if 0 < length <= MAX_CODE_BYTES + 4096:
            try:
                self.rfile.read(length)
            except (TimeoutError, OSError):
                self.close_connection = True
                return False
        return True

    def _send_json(self, code: int, payload: dict) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Connection", "close")
        self.close_connection = True
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:  # noqa: N802
        if self.path == "/health":
            self._send_json(200, {"status": "ok", "languages": list(SUPPORTED_LANGUAGES)})
            return
        self._send_json(404, {"error": "Not found"})

    def do_POST(self) -> None:  # noqa: N802
        if self.path != "/execute":
            if not self._drain_small_body():
                return
            self._send_json(404, {"error": "Not found"})
            return

        if not AUTH_TOKEN:
            if not self._drain_small_body():
                return
            self._send_json(503, {"error": "Sandbox authentication is not configured."})
            return

        auth_header = self.headers.get("Authorization", "")
        expected = f"Bearer {AUTH_TOKEN}"
        if not hmac.compare_digest(auth_header, expected):
            if not self._drain_small_body():
                return
            self._send_json(401, {"error": "Unauthorized"})
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send_json(400, {"error": "Invalid Content-Length"})
            return

        if length <= 0 or length > MAX_CODE_BYTES + 4096:
            self._send_json(413, {"error": "Payload too large or empty"})
            return

        try:
            raw_body = self.rfile.read(length)
        except (TimeoutError, OSError):
            self.close_connection = True
            return

        try:
            payload = json.loads(raw_body.decode("utf-8"))
        except Exception:
            self._send_json(400, {"error": "Invalid JSON body"})
            return

        language = str(payload.get("language", "")).strip().lower()
        code = payload.get("code")
        if language not in SUPPORTED_LANGUAGES:
            allowed = ", ".join(SUPPORTED_LANGUAGES)
            self._send_json(400, {"error": f"Unsupported language. Allowed: {allowed}."})
            return
        if not isinstance(code, str) or not code.strip():
            self._send_json(400, {"error": "Code must be a non-empty string."})
            return
        if len(code.encode("utf-8")) > MAX_CODE_BYTES:
            self._send_json(413, {"error": f"Code exceeds {MAX_CODE_BYTES} byte limit."})
            return

        try:
            timeout_s = _parse_bounded_int(
                payload, "timeout_seconds", MAX_TIMEOUT_SECONDS, min_val=1, max_val=MAX_TIMEOUT_SECONDS
            )
            mem_mb = _parse_bounded_int(
                payload, "max_memory_mb", DEFAULT_MEMORY_MB, min_val=64, max_val=DEFAULT_MEMORY_MB
            )
            max_out = _parse_bounded_int(
                payload, "max_output_bytes", DEFAULT_OUTPUT_BYTES, min_val=1024, max_val=DEFAULT_OUTPUT_BYTES
            )
        except ValueError as exc:
            self._send_json(400, {"error": str(exc)})
            return

        result = execute_code_isolated(language, code, timeout_s, mem_mb, max_out)
        self._send_json(200, result)


def main() -> None:
    server = ThreadingHTTPServer(("0.0.0.0", PORT), SandboxHandler)
    server.serve_forever()


if __name__ == "__main__":
    main()
