#!/usr/bin/env python3
"""音声認識（Apple Silicon MPS / CPU 対応）— ReazonSpeech ESPnet"""
import argparse
import json
import os
import sys
from pydub import AudioSegment

from device_utils import release_device_memory, select_torch_device


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--segments", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--tmp", required=True)
    args = parser.parse_args()

    with open(args.segments, encoding="utf-8") as f:
        segments = json.load(f)

    import torch
    from pathlib import Path
    from huggingface_hub import snapshot_download
    from espnet2.bin.asr_inference import Speech2Text
    from reazonspeech.espnet.asr import transcribe, audio_from_path

    def _load_reazonspeech_model(target_device: str):
        model_dir = Path(snapshot_download("reazon-research/reazonspeech-espnet-v2"))
        cfg_candidates = sorted(
            model_dir.rglob("config.yaml"),
            key=lambda p: (0 if "asr_train" in str(p) else 1, str(p)),
        )
        pth_candidates = sorted(
            model_dir.rglob("*.pth"),
            key=lambda p: (0 if "asr_train" in str(p) else 1, str(p)),
        )
        if not cfg_candidates or not pth_candidates:
            raise FileNotFoundError(
                f"ReazonSpeech モデルファイルが見つかりません: {model_dir}"
            )
        prev_cwd = os.getcwd()
        os.chdir(model_dir)
        try:
            return Speech2Text(
                asr_train_config=str(cfg_candidates[0]),
                asr_model_file=str(pth_candidates[0]),
                lm_weight=0,
                device=target_device,
            )
        finally:
            os.chdir(prev_cwd)

    device, _ = select_torch_device(allow_mps=True)
    print(f"[INFO] reazonspeech device={device}", flush=True)
    try:
        model = _load_reazonspeech_model(str(device))
    except Exception as exc:
        if device.type == "mps":
            print(f"[WARN] ReazonSpeech MPS ロードに失敗したため CPU へフォールバックします: {exc}", flush=True)
            device = torch.device("cpu")
            model = _load_reazonspeech_model(str(device))
        else:
            raise

    wav_path = os.path.join(args.tmp, "input_16k.wav")
    audio = AudioSegment.from_wav(wav_path)

    results = []
    failed_count = 0
    for i, seg in enumerate(segments):
        start_ms = int(seg["start"] * 1000)
        end_ms = int(seg["end"] * 1000)
        chunk = audio[start_ms:end_ms]
        chunk_path = os.path.join(args.tmp, f"chunk_{i:04d}.wav")
        chunk.export(chunk_path, format="wav")

        try:
            audio_data = audio_from_path(chunk_path)
            ret = transcribe(model, audio_data)
            text = (ret.text or "").strip()
        except Exception as exc:
            failed_count += 1
            print(f"[WARN] セグメント {i} ASR失敗: {exc}", file=sys.stderr, flush=True)
            text = ""
        finally:
            if os.path.exists(chunk_path):
                os.remove(chunk_path)

        results.append({
            "speaker": seg["speaker"],
            "start": seg["start"],
            "end": seg["end"],
            "text": text,
        })

    if segments and failed_count == len(segments):
        raise RuntimeError("すべてのセグメントの音声認識に失敗しました")

    if failed_count:
        print(f"[WARN] {failed_count}/{len(segments)}セグメントの認識に失敗しました",
              file=sys.stderr, flush=True)

    with open(args.output, "w", encoding="utf-8") as f:
        json.dump(results, f, ensure_ascii=False, indent=2)

    del model
    release_device_memory(device)


if __name__ == "__main__":
    main()
