#!/usr/bin/env python3
"""話者分離（Apple Silicon MPS / CPU 対応）"""
import argparse
import json
import os
import subprocess
from pathlib import Path

import torch
from torch.serialization import add_safe_globals
from torch.torch_version import TorchVersion
from pyannote.audio.core.task import Specifications, Problem, Resolution
from pyannote.audio import Pipeline

from device_utils import release_device_memory, select_torch_device

add_safe_globals([
    TorchVersion,
    Specifications,
    Problem,
    Resolution,
])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--tmp", required=True)
    args = parser.parse_args()

    wav_path = os.path.join(args.tmp, "input_16k.wav")
    subprocess.run([
        "ffmpeg", "-y", "-i", args.input,
        "-ar", "16000", "-ac", "1", wav_path
    ], check=True, capture_output=True)

    device, _ = select_torch_device(allow_mps=True)
    print(f"[INFO] diarize device={device}", flush=True)

    hf_token = os.environ["HF_TOKEN"]
    num_speakers = os.environ.get("NUM_SPEAKERS", "").strip()
    pipeline = Pipeline.from_pretrained(
        "pyannote/speaker-diarization-3.1",
        use_auth_token=hf_token,
    )
    try:
        pipeline.to(device)
    except Exception as exc:
        if device.type == "mps":
            print(f"[WARN] pyannote MPS 転送に失敗したため CPU へフォールバックします: {exc}", flush=True)
            device = torch.device("cpu")
            pipeline.to(device)
        else:
            raise

    ns = int(num_speakers) if num_speakers and num_speakers not in ("auto", "", "none") else None
    diarization = pipeline(wav_path, num_speakers=ns)

    segments = []
    for turn, _, speaker in diarization.itertracks(yield_label=True):
        segments.append({
            "speaker": speaker,
            "start": turn.start,
            "end": turn.end,
        })

    if not segments:
        raise RuntimeError("話者分離結果が0件でした")

    with open(args.output, "w", encoding="utf-8") as f:
        json.dump(segments, f, ensure_ascii=False, indent=2)

    print(f"[OK] 話者分離完了: {len(segments)}セグメント", flush=True)

    del pipeline
    release_device_memory(device)


if __name__ == "__main__":
    main()
