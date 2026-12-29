#!/usr/bin/env python3
"""全体制御 (macOS ネイティブ実行): diarize -> transcribe -> 出力"""
import json
import math
import os
import subprocess
import sys
from pathlib import Path

COMMON_DIR = Path(__file__).resolve().parent
ROOT_DIR = COMMON_DIR.parent

WORK_SOURCE = os.environ.get("WORK_SOURCE") or os.environ["ASR_SOURCE_DIR"]
WORK_OUTPUT = os.environ.get("WORK_OUTPUT") or os.environ["ASR_OUTPUT_DIR"]
WORK_TMP = os.environ.get("WORK_TMP") or os.environ["ASR_TMP_DIR"]
INPUT_FILENAME = os.environ["INPUT_FILENAME"]
ASR_ENGINE = os.environ.get("ASR_ENGINE", "reazonspeech")


def load_valid_reference_segments(ref_path, work_tmp, duration_sec):
    """WORK_TMP 配下の参照セグメントJSONを検証・クランプ・重複除外して返す。"""
    if not ref_path or not isinstance(duration_sec, (int, float)) or not math.isfinite(duration_sec) or duration_sec <= 0:
        return None
    try:
        real_tmp = os.path.realpath(work_tmp)
        real_ref = os.path.realpath(ref_path)
        if os.path.commonpath([real_tmp, real_ref]) != real_tmp:
            return None
        if not os.path.isfile(real_ref):
            return None
        with open(real_ref, encoding="utf-8") as f:
            raw = json.load(f)
    except Exception:
        return None
    if not isinstance(raw, list) or not raw:
        return None

    cleaned = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        start = item.get("start")
        end = item.get("end")
        if isinstance(start, bool) or isinstance(end, bool):
            continue
        if not isinstance(start, (int, float)) or not isinstance(end, (int, float)):
            continue
        if not math.isfinite(start) or not math.isfinite(end):
            continue
        c_start = max(0.0, min(float(duration_sec), float(start)))
        c_end = max(0.0, min(float(duration_sec), float(end)))
        if c_end <= c_start:
            continue
        speaker = item.get("speaker")
        if speaker is not None and not isinstance(speaker, str):
            speaker = None
        cleaned.append({"speaker": speaker, "start": c_start, "end": c_end})

    if not cleaned:
        return None
    cleaned.sort(key=lambda s: (s["start"], s["end"]))
    deduped = []
    seen = set()
    for seg in cleaned:
        key = (seg["start"], seg["end"])
        if key in seen:
            continue
        seen.add(key)
        deduped.append(seg)
    return deduped or None


def main():
    input_path = os.path.join(WORK_SOURCE, INPUT_FILENAME)
    if not os.path.exists(input_path):
        print(f"[ERROR] 入力ファイルが見つかりません: {input_path}", file=sys.stderr)
        sys.exit(1)

    stem = os.path.splitext(INPUT_FILENAME)[0]
    segments_json = os.path.join(WORK_TMP, f"{stem}_segments.json")
    transcript_json = os.path.join(WORK_TMP, f"{stem}_transcript.json")

    os.makedirs(WORK_OUTPUT, exist_ok=True)
    os.makedirs(WORK_TMP, exist_ok=True)

    enable_diarization = os.environ.get("ENABLE_DIARIZATION", "1") == "1"
    wav_path = os.path.join(WORK_TMP, "input_16k.wav")

    if enable_diarization:
        print("[1/4] 話者分離中...", flush=True)
        subprocess.run([
            sys.executable, str(COMMON_DIR / "diarize.py"),
            "--input", input_path,
            "--output", segments_json,
            "--tmp", WORK_TMP,
        ], check=True)
    else:
        print("[1/4] 話者分離スキップ（音声変換中）...", flush=True)
        subprocess.run([
            "ffmpeg", "-y", "-i", input_path,
            "-ar", "16000", "-ac", "1", wav_path
        ], check=True, capture_output=True)

        from pydub import AudioSegment
        audio = AudioSegment.from_wav(wav_path)
        duration_sec = len(audio) / 1000.0

        ref_segments = load_valid_reference_segments(
            os.environ.get("REFERENCE_SEGMENTS_JSON"),
            WORK_TMP,
            duration_sec,
        )
        if ref_segments:
            print(f"[INFO] 参照セグメント境界を使用します（{len(ref_segments)}区間）", flush=True)
            segments_payload = ref_segments
        else:
            segments_payload = [{
                "speaker": None,
                "start": 0.0,
                "end": duration_sec,
            }]
        with open(segments_json, "w", encoding="utf-8") as f:
            json.dump(segments_payload, f, ensure_ascii=False, indent=2)

    print("[2/4] 音声認識中...", flush=True)
    transcribe_script = ROOT_DIR / ASR_ENGINE / "transcribe.py"
    subprocess.run([
        sys.executable, str(transcribe_script),
        "--segments", segments_json,
        "--output", transcript_json,
        "--tmp", WORK_TMP,
    ], check=True)

    print("[3/4] 結果を出力中...", flush=True)
    from output_writer import parse_output_formats, write_outputs
    with open(transcript_json, encoding="utf-8") as f:
        results = json.load(f)

    formats = parse_output_formats(os.environ.get("OUTPUT_FORMATS", "txt,vtt"))
    generated = write_outputs(results, WORK_OUTPUT, stem, formats, always_write_txt=True)

    print(f"[4/4] 完了。{len(results)}セグメントを出力しました。", flush=True)
    print(f"[OK] 出力ファイル: {[str(p.name) for p in generated]}", flush=True)


if __name__ == "__main__":
    main()
