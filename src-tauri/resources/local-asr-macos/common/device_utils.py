"""Apple Silicon (MPS / CPU) デバイス選択とメモリ管理ヘルパー"""
import gc
import os
import torch


def select_torch_device(allow_mps: bool = True) -> tuple[torch.device, torch.dtype]:
    """実行環境に応じた最適デバイスと推奨 dtype を返す。"""
    force_cpu = os.environ.get("ASR_FORCE_CPU", "0") == "1"
    if not force_cpu:
        if torch.cuda.is_available():
            return torch.device("cuda"), torch.float16
        if allow_mps and hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
            # MPS では float16 で一部演算が不安定になるモデルがあるため float32 を既定とし、
            # 必要時のみ環境変数 ASR_MPS_DTYPE=float16 で切り替える
            dtype = (
                torch.float16
                if os.environ.get("ASR_MPS_DTYPE", "").lower() == "float16"
                else torch.float32
            )
            return torch.device("mps"), dtype
    return torch.device("cpu"), torch.float32


def release_device_memory(device: torch.device) -> None:
    """実行デバイスに応じたキャッシュ解放を行う。"""
    gc.collect()
    if device.type == "cuda" and torch.cuda.is_available():
        torch.cuda.empty_cache()
    elif device.type == "mps" and hasattr(torch, "mps"):
        try:
            torch.mps.empty_cache()
        except Exception:
            pass
