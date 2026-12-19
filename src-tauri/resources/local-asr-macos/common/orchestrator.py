#!/usr/bin/env python3
"""全体制御 (macOS ネイティブ実行): diarize -> transcribe -> 出力"""
import json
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

        single_segment = [{
            "speaker": None,
            "start": 0.0,
            "end": duration_sec,
        }]
        with open(segments_json, "w", encoding="utf-8") as f:
            json.dump(single_segment, f, ensure_ascii=False, indent=2)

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
