"""
AutoCAD DWG / DWT / DWS conversion pipeline.
Supports conversion to DXF via LibreDWG (dwg2dxf) or custom transcoders.
"""

import os
import shutil
import subprocess
import tempfile
from typing import Optional, Tuple


def find_dwg2dxf_binary() -> Optional[str]:
    """Check if dwg2dxf (LibreDWG) is available on the system PATH or common locations."""
    found = shutil.which("dwg2dxf")
    if found:
        return found
    # Check bundled local tools directory
    local_tool = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "tools", "libredwg", "dwg2dxf.exe"))
    if os.path.exists(local_tool):
        return local_tool

    common_paths = [
        r"D:\Antigravity\PV Viewer\backend\tools\libredwg\dwg2dxf.exe",
        r"C:\Program Files\LibreDWG\dwg2dxf.exe",
        r"C:\LibreDWG\dwg2dxf.exe",
        r"C:\tools\libredwg\dwg2dxf.exe"
    ]
    for p in common_paths:
        if os.path.exists(p):
            return p
    return None


class DwgConverter:
    def __init__(self, content: bytes, filename: str):
        self.content = content
        self.filename = filename

    def convert_to_dxf_bytes(self) -> Tuple[Optional[bytes], str]:
        """Convert DWG bytes into DXF bytes."""
        bin_path = find_dwg2dxf_binary()
        if not bin_path:
            return None, "系統尚未偵測到 LibreDWG (dwg2dxf) 執行檔。請在後端主機安裝 LibreDWG 以支援原生 DWG 二進位檔轉換。"

        with tempfile.TemporaryDirectory() as tmpdir:
            input_file = os.path.join(tmpdir, self.filename)
            output_file = os.path.join(tmpdir, "output.dxf")

            with open(input_file, "wb") as f:
                f.write(self.content)

            # Strategy: try standard, then minimal (-m), then r2000
            strategies = [
                [bin_path, "-y", "-o", output_file, input_file],
                [bin_path, "-y", "-m", "-o", output_file, input_file],
                [bin_path, "-y", "--as", "r2000", "-m", "-o", output_file, input_file]
            ]

            last_err = ""
            for cmd in strategies:
                try:
                    if os.path.exists(output_file):
                        os.remove(output_file)
                    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=120)
                    if os.path.exists(output_file) and os.path.getsize(output_file) > 64:
                        with open(output_file, "rb") as f_out:
                            data = f_out.read()
                        # Fast structural sanity check (avoid double full DXF parse!)
                        if b"SECTION" in data[:4096] and b"ENTITIES" in data:
                            return data, "轉換成功"
                    last_err = proc.stderr.decode('utf-8', errors='ignore')
                except Exception as e:
                    last_err = str(e)

            # If reached here, return best-effort dxf bytes if file was created
            if os.path.exists(output_file) and os.path.getsize(output_file) > 0:
                with open(output_file, "rb") as f_out:
                    return f_out.read(), "轉換完成 (容錯模式)"

            return None, f"轉檔失敗: {last_err or '無法解析此版本之 DWG 格式'}"
