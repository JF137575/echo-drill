import base64
import ctypes
import hashlib
import io
import json
import os
import sys
import time
import urllib.request
import wave
from contextlib import ExitStack, redirect_stdout
from pathlib import Path


MODEL = "kokoro-v1.0.onnx"
VOICES = "voices-v1.0.bin"
RELEASE = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/"
ASSETS = {
    MODEL: "7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5",
    VOICES: "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d",
}


def download_assets(directory):
    total_files = len(ASSETS)

    def emit(name, index, downloaded, total, cached=False):
        payload = {
            "type": "progress",
            "file": name,
            "index": index,
            "totalFiles": total_files,
            "downloaded": downloaded,
            "total": total,
            "cached": cached,
        }
        print(json.dumps(payload), flush=True)

    for index, (name, expected) in enumerate(ASSETS.items()):
        destination = directory / name
        if destination.is_file():
            with destination.open("rb") as saved:
                if hashlib.file_digest(saved, "sha256").hexdigest() == expected:
                    size = destination.stat().st_size
                    emit(name, index, size, size, cached=True)
                    continue
        temporary = destination.with_suffix(".part")
        digest = hashlib.sha256()
        try:
            with urllib.request.urlopen(RELEASE + name, timeout=60) as source, temporary.open("wb") as output:
                total = int(source.headers.get("Content-Length") or 0)
                downloaded = 0
                last_emit = 0.0
                emit(name, index, 0, total)
                while chunk := source.read(256 * 1024):
                    digest.update(chunk)
                    output.write(chunk)
                    downloaded += len(chunk)
                    now = time.monotonic()
                    if now - last_emit >= 0.15:
                        emit(name, index, downloaded, total)
                        last_emit = now
                emit(name, index, downloaded, total or downloaded)
            if digest.hexdigest() != expected:
                raise ValueError(f"Kokoro asset checksum mismatch: {name}")
            temporary.replace(destination)
        finally:
            temporary.unlink(missing_ok=True)


def cuda_dll_directory():
    stack = ExitStack()
    if sys.platform != "win32":
        return stack

    candidates = []
    cuda_home = os.getenv("CUDA_PATH") or os.getenv("CUDA_HOME")
    if cuda_home:
        candidates.extend([Path(cuda_home) / "bin" / "x64", Path(cuda_home) / "bin"])

    # Also include any pip-installed NVIDIA CUDA / cuDNN runtime bins inside the venv
    site_nvidia = Path(sys.prefix) / "Lib" / "site-packages" / "nvidia"
    if site_nvidia.is_dir():
        for bin_dir in site_nvidia.glob("*/bin"):
            candidates.append(bin_dir)

    seen = set()
    for d in candidates:
        resolved = str(d)
        if d.is_dir() and resolved not in seen:
            seen.add(resolved)
            stack.enter_context(os.add_dll_directory(resolved))
            os.environ["PATH"] = resolved + os.pathsep + os.environ.get("PATH", "")
    return stack


def cuda_version():
    for major in (13, 12):
        try:
            if sys.platform == "win32":
                ctypes.WinDLL(f"cudart64_{major}.dll", winmode=0)
            else:
                ctypes.CDLL(f"libcudart.so.{major}")
        except OSError:
            continue
        print(major)
        break


def serve(directory, cpu_only):
    import numpy as np
    import onnxruntime as ort
    from kokoro_onnx import Kokoro

    cpu = "CPUExecutionProvider"
    cuda = "CUDAExecutionProvider"

    def load(providers):
        session = ort.InferenceSession(str(directory / MODEL), providers=providers)
        return Kokoro.from_session(session, str(directory / VOICES))

    model = None
    device = "cpu"
    if not cpu_only and cuda in ort.get_available_providers():
        try:
            candidate = load([cuda, cpu])
            if cuda in candidate.sess.get_providers():
                candidate.sess.disable_fallback()
                candidate.create("Hello.", voice="af_heart", lang="en-us")
                model = candidate
                device = "cuda"
        except Exception as exc:
            print(f"Kokoro CUDA probe failed: {exc}", file=sys.stderr)

    if model is None:
        model = load([cpu])

    for line in sys.stdin:
        request = json.loads(line)
        response = {"id": request["id"]}
        try:
            if request["operation"] == "synthesize":
                voice = request["voice"]
                language = "en-gb" if voice.startswith("b") else "en-us"
                options = {"voice": voice, "lang": language, "speed": request["speed"]}
                try:
                    samples, sample_rate = model.create(request["text"], **options)
                except Exception as exc:
                    if device != "cuda":
                        raise
                    print(f"Kokoro CUDA synthesis failed: {exc}", file=sys.stderr)
                    model = load([cpu])
                    device = "cpu"
                    samples, sample_rate = model.create(request["text"], **options)

                if not samples.size:
                    raise ValueError("Kokoro produced no audio")
                audio = io.BytesIO()
                with wave.open(audio, "wb") as wav:
                    wav.setparams((1, 2, sample_rate, 0, "NONE", "not compressed"))
                    wav.writeframes((np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes())
                response["audio"] = base64.b64encode(audio.getvalue()).decode("ascii")
        except Exception as exc:
            response["error"] = str(exc)
        response["device"] = device
        print(json.dumps(response), file=protocol, flush=True)


if __name__ == "__main__":
    directory = Path(sys.argv[2])
    if sys.argv[1] == "download":
        download_assets(directory)
    elif sys.argv[1] == "cuda-version":
        with cuda_dll_directory():
            cuda_version()
    else:
        protocol = sys.stdout
        with redirect_stdout(sys.stderr), cuda_dll_directory():
            serve(directory, cpu_only="--cpu" in sys.argv[3:])
