"""
Autodesk DWF / DWFX container parser.
DWF/DWFx files are ZIP archives containing:
- manifest.xml / [Content_Types].xml
- 2D sheets and W2D/XPS vector streams
- 3D W3D / glTF graphic streams
- Embedded thumbnail images
"""

import io
import zipfile
import xml.etree.ElementTree as ET
from typing import Dict, Any, List, Optional


class DwfProcessor:
    def __init__(self, content: bytes, filename: str = "drawing.dwf"):
        self.filename = filename
        self.content = content
        self.is_valid_zip = False
        self.file_list: List[str] = []
        self._check_zip()

    def _check_zip(self):
        try:
            with zipfile.ZipFile(io.BytesIO(self.content)) as z:
                self.file_list = z.namelist()
                self.is_valid_zip = True
        except Exception:
            self.is_valid_zip = False

    def extract_preview(self) -> Optional[bytes]:
        if not self.is_valid_zip:
            return None
        with zipfile.ZipFile(io.BytesIO(self.content)) as z:
            for name in self.file_list:
                low = name.lower()
                if any(ext in low for ext in ['.png', '.jpg', '.jpeg', '.bmp']) and 'thumb' in low or 'preview' in low:
                    return z.read(name)
        return None

    def process(self) -> Dict[str, Any]:
        sheets = []
        has_3d = False
        thumbnail_found = False

        if self.is_valid_zip:
            with zipfile.ZipFile(io.BytesIO(self.content)) as z:
                for name in self.file_list:
                    low = name.lower()
                    if 'w3d' in low or '3d' in low:
                        has_3d = True
                    if 'sheet' in low or 'page' in low or low.endswith('.w2d'):
                        sheets.append(name)
                    if 'thumb' in low or 'preview' in low:
                        thumbnail_found = True

        return {
            "filename": self.filename,
            "format": "dwfx" if self.filename.lower().endswith(".dwfx") else "dwf",
            "is_valid_container": self.is_valid_zip,
            "has_3d_model": has_3d,
            "sheet_count": len(sheets),
            "sheets": sheets,
            "has_thumbnail": thumbnail_found,
            "files_in_package": len(self.file_list)
        }
