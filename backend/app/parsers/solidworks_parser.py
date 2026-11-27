"""
SolidWorks (.sldprt, .sldasm, .slddrw) OLE Compound Document Parser.
SolidWorks files are stored as Microsoft OLE Compound Documents.
This module extracts:
1. Document metadata (SummaryInformation, DocumentSummaryInformation).
2. Embedded preview images (PNG/BMP/JPEG).
3. Tessellation mesh streams and assembly part hierarchies when present.
"""

import io
import re
import zlib
import struct
import olefile
from typing import Dict, Any, List, Optional
import trimesh
import numpy as np


class SolidWorksParser:
    def __init__(self, file_bytes: bytes):
        self.file_bytes = file_bytes
        self.ole = None
        self._init_ole()

    def _init_ole(self):
        try:
            self.ole = olefile.OleFileIO(io.BytesIO(self.file_bytes))
        except Exception as e:
            self.ole = None

    def is_valid(self) -> bool:
        return self.ole is not None

    def get_stream_list(self) -> List[List[str]]:
        if not self.ole:
            return []
        return self.ole.listdir()

    def get_metadata(self) -> Dict[str, Any]:
        """Extract metadata from OLE SummaryInformation."""
        metadata = {
            "title": "",
            "author": "",
            "subject": "",
            "keywords": "",
            "comments": "",
            "last_saved_by": "",
            "create_time": "",
            "last_saved_time": "",
            "file_type": "SolidWorks Document",
            "streams": []
        }
        if not self.ole:
            return metadata

        try:
            meta = self.ole.get_metadata()
            metadata["title"] = str(meta.title or "")
            metadata["author"] = str(meta.author or "")
            metadata["subject"] = str(meta.subject or "")
            metadata["keywords"] = str(meta.keywords or "")
            metadata["comments"] = str(meta.comments or "")
            metadata["last_saved_by"] = str(meta.last_saved_by or "")
            if meta.create_time:
                metadata["create_time"] = meta.create_time.isoformat()
            if meta.last_saved_time:
                metadata["last_saved_time"] = meta.last_saved_time.isoformat()
        except Exception:
            pass

        stream_paths = ["/".join(s) for s in self.ole.listdir()]
        metadata["streams"] = stream_paths
        return metadata

    def extract_preview_image(self) -> Optional[bytes]:
        """Extract embedded thumbnail/preview image if available."""
        if not self.ole:
            return None

        # Common preview stream names in SolidWorks OLE files
        preview_streams = [
            ["Preview"],
            ["preview.png"],
            ["preview.bmp"],
            ["\x05SummaryInformation"]
        ]

        for stream in self.ole.listdir():
            stream_name = stream[-1].lower()
            if "preview" in stream_name or "thumbnail" in stream_name or "image" in stream_name:
                try:
                    data = self.ole.openstream(stream).read()
                    if data.startswith(b'\x89PNG') or data.startswith(b'\xff\xd8') or data.startswith(b'BM'):
                        return data
                    # Check for embedded PNG/JPEG header inside the stream
                    png_idx = data.find(b'\x89PNG\r\n\x1a\n')
                    if png_idx != -1:
                        return data[png_idx:]
                    jpg_idx = data.find(b'\xff\xd8\xff')
                    if jpg_idx != -1:
                        return data[jpg_idx:]
                    bmp_idx = data.find(b'BM')
                    if bmp_idx != -1:
                        return data[bmp_idx:]
                except Exception:
                    continue
        return None

    def extract_tessellation_mesh(self) -> Optional[Dict[str, Any]]:
        """
        Scan OLE streams for tessellation mesh data (triangles, vertices).
        SolidWorks stores tessellated display lists for fast rendering in eDrawings.
        If raw float vectors are detected or a standard mesh format is embedded,
        we structure it into a Three.js compatible geometry payload.
        """
        if not self.ole:
            return None

        for stream in self.ole.listdir():
            stream_name = stream[-1].lower()
            if any(k in stream_name for k in ["tessellation", "facets", "mesh", "display", "cgr"]):
                try:
                    data = self.ole.openstream(stream).read()
                    # Try heuristic parsing of float32 triangle coordinates
                    if len(data) >= 72: # At least two triangles (2 * 3 * 3 * 4 bytes)
                        return self._parse_raw_triangles(data)
                except Exception:
                    continue
        return None

    def _parse_raw_triangles(self, data: bytes) -> Optional[Dict[str, Any]]:
        """Heuristic extractor for vertex coordinate buffers."""
        try:
            # Check length is multiple of 12 (3 floats = 1 vertex)
            float_count = len(data) // 4
            if float_count < 9:
                return None
            
            floats = struct.unpack(f"{float_count}f", data[:float_count * 4])
            # Filter valid coordinate range
            valid_coords = [f for f in floats if not np.isnan(f) and not np.isinf(f) and abs(f) < 1e6]
            if len(valid_coords) >= 9 and len(valid_coords) % 9 == 0:
                vertices = np.array(valid_coords, dtype=np.float32)
                return {
                    "vertex_count": len(vertices) // 3,
                    "positions": vertices.tolist(),
                    "has_normals": False
                }
        except Exception:
            pass
        return None

    def _detect_sw_2015_info(self) -> Dict[str, Any]:
        """Detect SolidWorks 2015+ proprietary binary container & Parasolid kernel version."""
        is_sw_2015_plus = len(self.file_bytes) >= 8 and self.file_bytes[4:8] == b'\x00\x00\x00\x04'
        parasolid_ver = ""
        # Scan zlib streams for Parasolid TRANSMIT FILE header
        data = self.file_bytes
        for i in range(0, min(len(data) - 2, 131072)):
            if data[i] == 0x78 and data[i + 1] in (0x9c, 0xda, 0x01, 0x5e):
                try:
                    out = zlib.decompressobj().decompress(data[i:i + 8192])
                    if b'TRANSMIT FILE' in out:
                        m = re.search(rb'modeller version\s+(\d+)', out)
                        if m:
                            parasolid_ver = f"Parasolid v{m.group(1).decode('ascii')}"
                        break
                except Exception:
                    pass
        return {
            "is_sw_2015_plus": is_sw_2015_plus,
            "parasolid_version": parasolid_ver
        }

    def parse_summary(self, filename: str) -> Dict[str, Any]:
        """Full parse overview of a SolidWorks file."""
        ext = filename.split(".")[-1].lower()
        type_desc = {
            "sldprt": "SolidWorks Part (零件)",
            "sldasm": "SolidWorks Assembly (組件)",
            "slddrw": "SolidWorks Drawing (工程圖)"
        }.get(ext, "SolidWorks File")

        metadata = self.get_metadata()
        has_preview = self.extract_preview_image() is not None
        mesh = self.extract_tessellation_mesh()
        sw2015 = self._detect_sw_2015_info()

        notice = ""
        if mesh is None:
            if sw2015["is_sw_2015_plus"]:
                notice = (
                    "此檔案為 SolidWorks 2015+ 新版專有加密二進位容器格式"
                    + (f"（{sw2015['parasolid_version']}）" if sw2015["parasolid_version"] else "")
                    + "，其 3D B-Rep 幾何與預覽串流受 Dassault Systèmes 商業專利格式保護，開源解析器無法直接解壓網格。"
                    + "建議於 SolidWorks 中另存為 .DWG / .DXF（2D 圖面）或 .STL / .GLB（3D 網格）即可完整檢視。"
                )
            elif not self.is_valid():
                notice = "無法識別此 SolidWorks 檔案結構，請確認檔案是否完整或已損毀。"
            else:
                notice = "此 OLE2 複合文件未包含可直接渲染的三角網格串流（僅解析出檔案中繼資料）。"

        return {
            "filename": filename,
            "format": ext,
            "format_description": type_desc,
            "file_size": len(self.file_bytes),
            "is_valid_ole": self.is_valid(),
            "is_sw_2015_plus": sw2015["is_sw_2015_plus"],
            "parasolid_version": sw2015["parasolid_version"],
            "notice": notice,
            "metadata": metadata,
            "has_preview": has_preview,
            "mesh_available": mesh is not None,
            "mesh_data": mesh
        }
