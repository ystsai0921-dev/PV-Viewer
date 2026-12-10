"""
AutoCAD DXF / DWG / DWT / DWS processor using ezdxf.
Extracts:
1. Layers with colors and line styles
2. 2D/3D entities: LINE, CIRCLE, ARC, LWPOLYLINE, POLYLINE, 3DFACE, TEXT, MTEXT, SOLID, SPLINE, ELLIPSE, HATCH
3. Recursively decomposes INSERT (Block References), DIMENSION, LEADER
4. Bounding box, center, and comprehensive statistics
"""

import io
import os
import re
import math
import base64
import struct
import olefile
import ezdxf
from ezdxf import colors
from ezdxf import path as ezpath
from ezdxf.math import Matrix44, Vec3
from typing import Dict, Any, List, Optional


def aci_to_hex(aci: int) -> str:
    """Convert AutoCAD Color Index (ACI) to Hex string."""
    try:
        rgb = colors.aci2rgb(aci)
        return f"#{rgb[0]:02x}{rgb[1]:02x}{rgb[2]:02x}"
    except Exception:
        return "#ffffff"


def clean_cad_text(text: str) -> str:
    """Clean AutoCAD formatting escape codes from MTEXT and TEXT."""
    if not text:
        return ""
    s = re.sub(r'\\[Uu]\+([0-9A-Fa-f]{4})', lambda m: chr(int(m.group(1), 16)), text)
    # Line break and non-breaking space
    s = re.sub(r'\\P', '\n', s)
    s = s.replace('\\~', ' ')
    # Convert stacked text \Snum^den; -> num/den
    s = re.sub(r'\\S([^;\^]*)\^([^;]*);', r'\1/\2', s)
    # Remove font/style blocks: {\fFontName|...; or \fFontName|...;
    s = re.sub(r'\{\\[^;]*;', '', s)
    s = re.sub(r'\\[fFqQwWhHcCtTaApPoOlLkK][^;]*;', '', s)
    # Remove standalone formatting switches like \L, \l, \O, \o, \K, \k
    s = re.sub(r'\\[LlOoKk]', '', s)
    # Remove leftover braces
    s = re.sub(r'[\{\}]', '', s)
    # Convert special symbols
    s = s.replace('%%c', 'Ø').replace('%%C', 'Ø')
    s = s.replace('%%d', '°').replace('%%D', '°')
    s = s.replace('%%p', '±').replace('%%P', '±')
    # Remove other control codes like %%u (underline)
    s = re.sub(r'%%[a-zA-Z0-9]', '', s)
    return s.strip()


def _text_align_to_attachment(halign: int, valign: int) -> int:
    """Map DXF TEXT halign (0-5) & valign (0-3) to MTEXT attachment_point (1-9)."""
    # halign: 0=Left, 1=Center, 2=Right, 3=Aligned, 4=Middle, 5=Fit
    # valign: 0=Baseline, 1=Bottom, 2=Middle, 3=Top
    if halign == 4:
        return 5  # Middle-Center
    col = 1 if halign in (0, 3, 5) else (2 if halign == 1 else 3)
    row = 0 if valign == 3 else (3 if valign == 2 else 6)
    return row + col  # 1=TL, 2=TC, 3=TR, 4=ML, 5=MC, 6=MR, 7=BL, 8=BC, 9=BR


class DxfProcessor:
    def __init__(self, content: bytes, filename: str = "drawing.dxf", source_dir: Optional[str] = None):
        self.filename = filename
        self.source_dir = source_dir
        self.doc = None
        self.error = None
        self._pdf_path_cache: Dict[str, Optional[str]] = {}
        self._load(content)

    def _resolve_pdf_path(self, ref_path: str) -> Optional[str]:
        if ref_path in self._pdf_path_cache:
            return self._pdf_path_cache[ref_path]

        base = os.path.basename(ref_path)
        samples_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "samples"))

        candidates = [ref_path]
        if self.source_dir:
            candidates.append(os.path.join(self.source_dir, base))
        candidates.append(os.path.join(samples_dir, base))

        for c in candidates:
            if c and os.path.isfile(c):
                self._pdf_path_cache[ref_path] = c
                return c

        # Search D:\Project (up to 3 levels deep) for exact filename
        project_root = r"D:\Project"
        if os.path.isdir(project_root):
            for root, dirs, files in os.walk(project_root):
                depth = root[len(project_root):].count(os.sep)
                if depth >= 3:
                    dirs[:] = []
                if base in files:
                    found = os.path.join(root, base)
                    self._pdf_path_cache[ref_path] = found
                    return found

        # Fallback: fuzzy match in source_dir or samples_dir (e.g. 電表接線箱結構圖)
        for search_dir in [d for d in (self.source_dir, samples_dir) if d and os.path.isdir(d)]:
            for f in os.listdir(search_dir):
                if f.lower().endswith(".pdf") and ("電表接線箱結構圖" in f or "電表接線箱" in f) and "電表接線箱" in base:
                    found = os.path.join(search_dir, f)
                    self._pdf_path_cache[ref_path] = found
                    return found

        self._pdf_path_cache[ref_path] = None
        return None

    def _load(self, content: bytes):
        from ezdxf import recover
        try:
            # 1. First try robust recovery parser (handles empty 310 codes, duplicate handles, etc.)
            self.doc, _ = recover.read(io.BytesIO(content))
            return
        except Exception:
            pass

        try:
            # 2. Fallback to standard reader with various encodings
            text = None
            for encoding in ['utf-8', 'cp950', 'big5', 'cp1252', 'gbk', 'latin1']:
                try:
                    text = content.decode(encoding)
                    break
                except UnicodeDecodeError:
                    continue

            if text:
                self.doc = ezdxf.read(io.StringIO(text))
            else:
                self.doc = ezdxf.read(io.BytesIO(content))
        except Exception as e:
            self.error = str(e)

    def process(self) -> Dict[str, Any]:
        if not self.doc:
            return {"error": self.error or "無法讀取 DXF 格式"}

        msp = self.doc.modelspace()

        # 1. Parse Layers
        layers = {}
        for layer in self.doc.layers:
            aci_color = layer.color
            hex_color = aci_to_hex(abs(aci_color))
            layers[layer.dxf.name] = {
                "name": layer.dxf.name,
                "color": hex_color,
                "is_on": layer.is_on(),
                "is_locked": layer.is_locked(),
                "linetype": layer.dxf.linetype
            }

        # 2. Collect Entities
        lines: List[Dict[str, Any]] = []
        circles: List[Dict[str, Any]] = []
        arcs: List[Dict[str, Any]] = []
        polylines: List[Dict[str, Any]] = []
        faces_3d: List[Dict[str, Any]] = []
        texts: List[Dict[str, Any]] = []
        hatches: List[Dict[str, Any]] = []
        ole_images: List[Dict[str, Any]] = []
        pdf_doc_cache: Dict[str, Any] = {}

        min_x, min_y, min_z = float('inf'), float('inf'), float('inf')
        max_x, max_y, max_z = float('-inf'), float('-inf'), float('-inf')

        def update_bounds(x: float, y: float, z: float = 0.0):
            nonlocal min_x, min_y, min_z, max_x, max_y, max_z
            try:
                fx, fy, fz = float(x), float(y), float(z)
                if not (math.isnan(fx) or math.isnan(fy) or math.isnan(fz)):
                    min_x = min(min_x, fx)
                    min_y = min(min_y, fy)
                    min_z = min(min_z, fz)
                    max_x = max(max_x, fx)
                    max_y = max(max_y, fy)
                    max_z = max(max_z, fz)
            except Exception:
                pass

        entity_counter = 0

        def get_entity_color(e, parent_color=None, layer_name="0") -> str:
            if hasattr(e.dxf, 'color') and e.dxf.color is not None:
                c = e.dxf.color
                if c == 0:  # ByBlock
                    return parent_color or layers.get(layer_name, {}).get("color", "#ffffff")
                elif c != 256:  # Not ByLayer
                    return aci_to_hex(abs(c))
            return layers.get(layer_name, {}).get("color", "#ffffff")

        def extract_ole2frame_image(ole_entity, m44: Optional[Matrix44] = None, fallback_layer: str = "0"):
            nonlocal entity_counter
            try:
                bdata = ole_entity.binary_data() if hasattr(ole_entity, 'binary_data') else None
                if not bdata or len(bdata) < 16:
                    return

                # 1. Extract 4 corners from AutoCAD OLE2FRAME 128-byte header (bytes 2..98 = 12 doubles)
                corners: List[Vec3] = []
                if len(bdata) >= 98 and bdata[0:2] == b'\x80\x55':
                    vals = struct.unpack('<12d', bdata[2:98])
                    if all(math.isfinite(v) and abs(v) < 1e9 for v in vals):
                        for ci in range(4):
                            corners.append(Vec3(vals[ci * 3], vals[ci * 3 + 1], vals[ci * 3 + 2]))

                if not corners:
                    bbox = ole_entity.bbox()
                    if bbox and bbox.has_data:
                        corners = [Vec3(bbox.extmin.x, bbox.extmin.y, bbox.extmin.z),
                                   Vec3(bbox.extmax.x, bbox.extmax.y, bbox.extmax.z)]
                if not corners:
                    return

                if m44 is not None:
                    corners = [m44.transform(c) for c in corners]

                xs = [c.x for c in corners]
                ys = [c.y for c in corners]
                zs = [c.z for c in corners]
                omin_x, omax_x = float(min(xs)), float(max(xs))
                omin_y, omax_y = float(min(ys)), float(max(ys))
                oz = float(zs[0])
                if omax_x - omin_x <= 0 or omax_y - omin_y <= 0:
                    return

                # 2. Extract embedded raster image (BMP / PNG / JPEG) from OLE2 payload
                img_bytes = None
                mime_type = None
                ole_offset = bdata.find(b'\xd0\xcf\x11\xe0')
                if ole_offset != -1 and olefile.isOleFile(io.BytesIO(bdata[ole_offset:])):
                    ole = olefile.OleFileIO(io.BytesIO(bdata[ole_offset:]))
                    for st in ole.listdir():
                        sdata = ole.openstream(st).read()
                        # Check Ole10Native (4-byte length prefix + BMP/PNG/JPEG)
                        if st[-1] == '\x01Ole10Native' and len(sdata) > 10:
                            payload = sdata[4:]
                            if payload.startswith(b'BM'):
                                img_bytes, mime_type = payload, 'image/bmp'
                                break
                            elif payload.startswith(b'\x89PNG'):
                                img_bytes, mime_type = payload, 'image/png'
                                break
                            elif payload.startswith(b'\xff\xd8\xff'):
                                img_bytes, mime_type = payload, 'image/jpeg'
                                break
                        # Scan stream for embedded image signatures
                        for sig, mt in [(b'\x89PNG\r\n\x1a\n', 'image/png'), (b'BM', 'image/bmp')]:
                            idx = sdata.find(sig)
                            if idx != -1:
                                img_bytes, mime_type = sdata[idx:], mt
                                break
                        if img_bytes:
                            break
                    ole.close()

                if not img_bytes:
                    for sig, mt in [(b'\x89PNG\r\n\x1a\n', 'image/png'), (b'BM', 'image/bmp')]:
                        idx = bdata.find(sig, 128)
                        if idx != -1:
                            img_bytes, mime_type = bdata[idx:], mt
                            break

                if not img_bytes or not mime_type:
                    return

                update_bounds(omin_x, omin_y, oz)
                update_bounds(omax_x, omax_y, oz)
                entity_counter += 1
                b64 = base64.b64encode(img_bytes).decode('ascii')
                olayer = getattr(ole_entity.dxf, 'layer', fallback_layer)
                ole_images.append({
                    "id": f"ole_{entity_counter}",
                    "type": "OLE_IMAGE",
                    "layer": olayer,
                    "color": "#ffffff",
                    "min": [omin_x, omin_y, oz],
                    "max": [omax_x, omax_y, oz],
                    "data_url": f"data:{mime_type};base64,{b64}"
                })
            except Exception:
                pass

        def walk_block_ole2frames(insert_entity, parent_m44: Optional[Matrix44] = None, depth: int = 0):
            if depth > 5:
                return
            try:
                blk = insert_entity.block()
                if blk is None:
                    return
                m44 = insert_entity.matrix44()
                if parent_m44 is not None:
                    m44 = m44 * parent_m44
                for be in blk:
                    bt = be.dxftype()
                    if bt == "OLE2FRAME":
                        extract_ole2frame_image(be, m44=m44, fallback_layer=getattr(insert_entity.dxf, 'layer', '0'))
                    elif bt == "INSERT":
                        walk_block_ole2frames(be, parent_m44=m44, depth=depth + 1)
            except Exception:
                pass

        def walk_entity(e, parent_color=None, depth=0):
            nonlocal entity_counter
            if depth > 5:
                return

            etype = e.dxftype()
            layer_name = getattr(e.dxf, 'layer', '0')
            entity_color = get_entity_color(e, parent_color, layer_name)
            entity_counter += 1
            eid = f"e_{entity_counter}"

            try:
                if etype == "LINE":
                    start = [float(e.dxf.start.x), float(e.dxf.start.y), float(e.dxf.start.z)]
                    end = [float(e.dxf.end.x), float(e.dxf.end.y), float(e.dxf.end.z)]
                    update_bounds(start[0], start[1], start[2])
                    update_bounds(end[0], end[1], end[2])
                    lines.append({
                        "id": eid,
                        "type": "LINE",
                        "layer": layer_name,
                        "color": entity_color,
                        "start": start,
                        "end": end
                    })

                elif etype == "CIRCLE":
                    center = [float(e.dxf.center.x), float(e.dxf.center.y), float(e.dxf.center.z)]
                    r = float(e.dxf.radius)
                    update_bounds(center[0] - r, center[1] - r, center[2])
                    update_bounds(center[0] + r, center[1] + r, center[2])
                    circles.append({
                        "id": eid,
                        "type": "CIRCLE",
                        "layer": layer_name,
                        "color": entity_color,
                        "center": center,
                        "radius": r
                    })

                elif etype == "ARC":
                    center = [float(e.dxf.center.x), float(e.dxf.center.y), float(e.dxf.center.z)]
                    r = float(e.dxf.radius)
                    s_deg = float(e.dxf.start_angle)
                    e_deg = float(e.dxf.end_angle)
                    s_rad = math.radians(s_deg)
                    e_rad = math.radians(e_deg)
                    update_bounds(center[0] + r * math.cos(s_rad), center[1] + r * math.sin(s_rad), center[2])
                    update_bounds(center[0] + r * math.cos(e_rad), center[1] + r * math.sin(e_rad), center[2])
                    two_pi = math.pi * 2.0
                    sw = e_rad - s_rad
                    if sw < 0:
                        sw = sw % two_pi
                    if sw >= two_pi:
                        update_bounds(center[0] - r, center[1] - r, center[2])
                        update_bounds(center[0] + r, center[1] + r, center[2])
                    else:
                        s_norm = s_rad % two_pi
                        for card in (0.0, math.pi * 0.5, math.pi, math.pi * 1.5):
                            delta = (card - s_norm) % two_pi
                            if 0.0 < delta < sw:
                                update_bounds(center[0] + r * math.cos(card), center[1] + r * math.sin(card), center[2])
                    arcs.append({
                        "id": eid,
                        "type": "ARC",
                        "layer": layer_name,
                        "color": entity_color,
                        "center": center,
                        "radius": r,
                        "start_angle": s_deg,
                        "end_angle": e_deg
                    })

                elif etype in ("LWPOLYLINE", "POLYLINE"):
                    pts = []
                    if etype == "LWPOLYLINE" and getattr(e, 'has_arc', False):
                        try:
                            p_obj = ezpath.make_path(e)
                            for p in p_obj.flattening(0.5):
                                pts.append([float(p.x), float(p.y), float(getattr(p, 'z', 0.0))])
                                update_bounds(p.x, p.y, getattr(p, 'z', 0.0))
                        except Exception:
                            for p in e.get_points(format='xy'):
                                pts.append([float(p[0]), float(p[1]), 0.0])
                                update_bounds(p[0], p[1], 0.0)
                    elif etype == "LWPOLYLINE":
                        elev = float(getattr(e.dxf, 'elevation', 0.0))
                        for p in e.get_points(format='xy'):
                            pts.append([float(p[0]), float(p[1]), elev])
                            update_bounds(p[0], p[1], elev)
                    else:
                        for p in e.points():
                            pts.append([float(p[0]), float(p[1]), float(p[2]) if len(p) > 2 else 0.0])
                            update_bounds(p[0], p[1], p[2] if len(p) > 2 else 0.0)

                    if pts:
                        is_cl = bool(e.is_closed)
                        if is_cl and len(pts) >= 2 and pts[0] != pts[-1]:
                            pts.append(list(pts[0]))
                        polylines.append({
                            "id": eid,
                            "type": etype,
                            "layer": layer_name,
                            "color": entity_color,
                            "is_closed": is_cl,
                            "points": pts
                        })

                elif etype == "SPLINE":
                    pts = []
                    if hasattr(e, 'flattening'):
                        for p in e.flattening(distance=1.0):
                            pts.append([float(p[0]), float(p[1]), float(p[2]) if len(p) > 2 else 0.0])
                            update_bounds(p[0], p[1], p[2] if len(p) > 2 else 0.0)
                    elif hasattr(e, 'control_points'):
                        for p in e.control_points:
                            pts.append([float(p[0]), float(p[1]), float(p[2]) if len(p) > 2 else 0.0])
                            update_bounds(p[0], p[1], p[2] if len(p) > 2 else 0.0)
                    if pts:
                        polylines.append({
                            "id": eid,
                            "type": "POLYLINE",
                            "layer": layer_name,
                            "color": entity_color,
                            "is_closed": bool(getattr(e, 'closed', False)),
                            "points": pts
                        })

                elif etype == "ELLIPSE":
                    # Approximate ellipse into polyline points
                    center = e.dxf.center
                    major_axis = e.dxf.major_axis
                    ratio = e.dxf.ratio
                    start_param = getattr(e.dxf, 'start_param', 0.0)
                    end_param = getattr(e.dxf, 'end_param', math.pi * 2)
                    pts = []
                    steps = 36
                    param_range = end_param - start_param
                    if param_range < 0:
                        param_range += math.pi * 2
                    for i in range(steps + 1):
                        theta = start_param + (i / steps) * param_range
                        vx = math.cos(theta) * major_axis.x - math.sin(theta) * major_axis.y * ratio
                        vy = math.cos(theta) * major_axis.y + math.sin(theta) * major_axis.x * ratio
                        x = center.x + vx
                        y = center.y + vy
                        pts.append([float(x), float(y), float(center.z)])
                        update_bounds(x, y, center.z)
                    polylines.append({
                        "id": eid,
                        "type": "POLYLINE",
                        "layer": layer_name,
                        "color": entity_color,
                        "is_closed": abs(param_range - math.pi * 2) < 1e-3,
                        "points": pts
                    })

                elif etype in ("3DFACE", "SOLID", "TRACE"):
                    pts = []
                    if etype == "3DFACE":
                        pts = [
                            [float(e.dxf.vtx0.x), float(e.dxf.vtx0.y), float(e.dxf.vtx0.z)],
                            [float(e.dxf.vtx1.x), float(e.dxf.vtx1.y), float(e.dxf.vtx1.z)],
                            [float(e.dxf.vtx2.x), float(e.dxf.vtx2.y), float(e.dxf.vtx2.z)],
                            [float(e.dxf.vtx3.x), float(e.dxf.vtx3.y), float(e.dxf.vtx3.z)]
                        ]
                    else:  # SOLID / TRACE
                        pts = [
                            [float(e.dxf.vtx0.x), float(e.dxf.vtx0.y), float(getattr(e.dxf.vtx0, 'z', 0.0))],
                            [float(e.dxf.vtx1.x), float(e.dxf.vtx1.y), float(getattr(e.dxf.vtx1, 'z', 0.0))],
                            [float(e.dxf.vtx2.x), float(e.dxf.vtx2.y), float(getattr(e.dxf.vtx2, 'z', 0.0))],
                            [float(e.dxf.vtx3.x), float(e.dxf.vtx3.y), float(getattr(e.dxf.vtx3, 'z', 0.0))]
                        ]
                    for p in pts:
                        update_bounds(p[0], p[1], p[2])
                    faces_3d.append({
                        "id": eid,
                        "type": "3DFACE",
                        "layer": layer_name,
                        "color": entity_color,
                        "vertices": pts
                    })

                elif etype in ("TEXT", "MTEXT"):
                    raw_text = e.plain_text() if hasattr(e, 'plain_text') else getattr(e.dxf, 'text', '')
                    cleaned = clean_cad_text(raw_text)
                    if cleaned:
                        if etype == "MTEXT":
                            ins = [float(e.dxf.insert.x), float(e.dxf.insert.y), float(e.dxf.insert.z)]
                            h = float(getattr(e.dxf, 'char_height', None) or getattr(e.dxf, 'height', 2.5))
                            try:
                                rot = float(e.get_rotation()) if hasattr(e, 'get_rotation') else float(getattr(e.dxf, 'rotation', 0.0))
                            except Exception:
                                rot = float(getattr(e.dxf, 'rotation', 0.0))
                            align = int(getattr(e.dxf, 'attachment_point', 1))
                            box_width = float(getattr(e.dxf, 'width', 0.0))
                            width_factor = 1.0
                        else:
                            halign = int(getattr(e.dxf, 'halign', 0))
                            valign = int(getattr(e.dxf, 'valign', 0))
                            ap = getattr(e.dxf, 'align_point', None)
                            if (halign != 0 or valign != 0) and ap is not None and (ap.x != 0 or ap.y != 0 or ap.z != 0):
                                ins = [float(ap.x), float(ap.y), float(ap.z)]
                            else:
                                ins = [float(e.dxf.insert.x), float(e.dxf.insert.y), float(e.dxf.insert.z)]
                            h = float(getattr(e.dxf, 'height', 2.5))
                            rot = float(getattr(e.dxf, 'rotation', 0.0))
                            align = _text_align_to_attachment(halign, valign)
                            width_factor = float(getattr(e.dxf, 'width', 1.0)) or 1.0
                            box_width = 0.0

                        update_bounds(ins[0], ins[1], ins[2])
                        texts.append({
                            "id": eid,
                            "type": etype,
                            "layer": layer_name,
                            "color": entity_color,
                            "insert": ins,
                            "height": h,
                            "rotation": rot,
                            "align": align,
                            "width_factor": width_factor,
                            "box_width": box_width,
                            "text": cleaned
                        })

                elif etype == "INSERT":
                    # 1. Extract block attributes (ATTRIB)
                    if hasattr(e, 'attribs'):
                        for at in e.attribs:
                            raw_at = getattr(at.dxf, 'text', '')
                            cleaned_at = clean_cad_text(raw_at)
                            if cleaned_at:
                                halign = int(getattr(at.dxf, 'halign', 0))
                                valign = int(getattr(at.dxf, 'valign', 0))
                                ap = getattr(at.dxf, 'align_point', None)
                                if (halign != 0 or valign != 0) and ap is not None and (ap.x != 0 or ap.y != 0 or ap.z != 0):
                                    at_ins = [float(ap.x), float(ap.y), float(ap.z)]
                                else:
                                    at_ins = [float(at.dxf.insert.x), float(at.dxf.insert.y), float(at.dxf.insert.z)]
                                at_h = float(getattr(at.dxf, 'height', 2.5))
                                at_rot = float(getattr(at.dxf, 'rotation', 0.0))
                                at_align = _text_align_to_attachment(halign, valign)
                                at_wf = float(getattr(at.dxf, 'width', 1.0)) or 1.0
                                at_layer = getattr(at.dxf, 'layer', layer_name)
                                at_color = get_entity_color(at, entity_color, at_layer)
                                update_bounds(at_ins[0], at_ins[1], at_ins[2])
                                entity_counter += 1
                                texts.append({
                                    "id": f"attrib_{entity_counter}",
                                    "type": "TEXT",
                                    "layer": at_layer,
                                    "color": at_color,
                                    "insert": at_ins,
                                    "height": at_h,
                                    "rotation": at_rot,
                                    "align": at_align,
                                    "width_factor": at_wf,
                                    "box_width": 0.0,
                                    "text": cleaned_at
                                })

                    # 2. Decompose virtual entities (recursively in world coordinates)
                    try:
                        for ve in e.virtual_entities():
                            walk_entity(ve, parent_color=entity_color, depth=depth + 1)
                    except Exception:
                        pass

                    # 3. Extract OLE2FRAME entities inside block (skipped by virtual_entities)
                    if depth == 0:
                        walk_block_ole2frames(e)

                elif etype == "OLE2FRAME":
                    extract_ole2frame_image(e, fallback_layer=layer_name)

                elif etype == "LEADER":
                    try:
                        lpts = [[float(v.x), float(v.y), float(getattr(v, 'z', 0.0))] for v in e.vertices]
                        for p in lpts:
                            update_bounds(p[0], p[1], p[2])
                        if len(lpts) >= 2:
                            polylines.append({
                                "id": eid,
                                "type": "POLYLINE",
                                "layer": layer_name,
                                "color": entity_color,
                                "is_closed": False,
                                "points": lpts
                            })
                    except Exception:
                        pass

                elif etype in ("DIMENSION", "MULTILEADER"):
                    try:
                        for ve in e.virtual_entities():
                            walk_entity(ve, parent_color=entity_color, depth=depth + 1)
                    except Exception:
                        pass

                elif etype == "HATCH":
                    # Extract all hatch paths (PolylinePath & EdgePath) via ezdxf.path.from_hatch
                    try:
                        subpaths = list(ezpath.from_hatch(e))
                        hatch_paths = []
                        is_solid = bool(getattr(e.dxf, 'solid_fill', 0) == 1)
                        for hp in subpaths:
                            pts = []
                            for p in hp.flattening(0.25):
                                pt = [float(p.x), float(p.y), float(getattr(p, 'z', 0.0))]
                                pts.append(pt)
                                update_bounds(pt[0], pt[1], pt[2])
                            if len(pts) >= 3:
                                hatch_paths.append(pts)
                                if not is_solid:
                                    polylines.append({
                                        "id": f"{eid}_b",
                                        "type": "POLYLINE",
                                        "layer": layer_name,
                                        "color": entity_color,
                                        "is_closed": True,
                                        "points": pts
                                    })
                        if hatch_paths and is_solid:
                            hatches.append({
                                "id": eid,
                                "type": "HATCH",
                                "layer": layer_name,
                                "color": entity_color,
                                "solid_fill": True,
                                "paths": hatch_paths
                            })
                    except Exception:
                        pass

                elif etype == "PDFUNDERLAY":
                    try:
                        ins = [float(e.dxf.insert.x), float(e.dxf.insert.y), float(e.dxf.insert.z)]
                        scale_x = float(getattr(e.dxf, 'scale_x', 1.0))
                        scale_y = float(getattr(e.dxf, 'scale_y', 1.0))
                        udef = e.get_underlay_def() if hasattr(e, 'get_underlay_def') else None
                        ref_file = getattr(udef.dxf, 'filename', '') if udef else ''
                        page_str = str(getattr(udef.dxf, 'name', '1')) if udef else '1'
                        try:
                            page_idx = max(0, int(page_str) - 1)
                        except ValueError:
                            page_idx = 0

                        resolved_pdf = self._resolve_pdf_path(ref_file) if ref_file else None
                        rendered = False
                        world_w = scale_x * 8.27
                        world_h = scale_y * 11.69

                        if resolved_pdf:
                            try:
                                import pypdfium2 as pdfium
                                if resolved_pdf not in pdf_doc_cache:
                                    pdf_doc_cache[resolved_pdf] = pdfium.PdfDocument(resolved_pdf)
                                pdf_doc = pdf_doc_cache[resolved_pdf]
                                if 0 <= page_idx < len(pdf_doc):
                                    page = pdf_doc[page_idx]
                                    w_pt, h_pt = page.get_size()
                                    world_w = (w_pt / 72.0) * scale_x
                                    world_h = (h_pt / 72.0) * scale_y

                                    bitmap = page.render(scale=2.0)
                                    pil_img = bitmap.to_pil()
                                    buf = io.BytesIO()
                                    pil_img.save(buf, format="PNG", optimize=True)
                                    b64 = base64.b64encode(buf.getvalue()).decode("ascii")

                                    entity_counter += 1
                                    ole_images.append({
                                        "id": f"pdf_{entity_counter}",
                                        "type": "OLE_IMAGE",
                                        "layer": layer_name,
                                        "color": "#ffffff",
                                        "min": [ins[0], ins[1], ins[2]],
                                        "max": [ins[0] + world_w, ins[1] + world_h, ins[2]],
                                        "data_url": f"data:image/png;base64,{b64}"
                                    })
                                    rendered = True
                            except Exception:
                                pass

                        rect_pts = [
                            [ins[0], ins[1], ins[2]],
                            [ins[0] + world_w, ins[1], ins[2]],
                            [ins[0] + world_w, ins[1] + world_h, ins[2]],
                            [ins[0], ins[1] + world_h, ins[2]],
                            [ins[0], ins[1], ins[2]]
                        ]
                        for p in rect_pts:
                            update_bounds(p[0], p[1], p[2])
                        polylines.append({
                            "id": eid,
                            "type": "LWPOLYLINE",
                            "layer": layer_name,
                            "color": "#475569" if rendered else "#64748b",
                            "is_closed": True,
                            "points": rect_pts
                        })
                    except Exception:
                        pass

                elif etype == "IMAGE":
                    # Add placeholder rectangle for raster image
                    try:
                        ins = [float(e.dxf.insert.x), float(e.dxf.insert.y), float(e.dxf.insert.z)]
                        sx = float(getattr(e.dxf, 'scale_x', 1.0)) * 10
                        sy = float(getattr(e.dxf, 'scale_y', 1.0)) * 10
                        rect_pts = [
                            [ins[0], ins[1], ins[2]],
                            [ins[0] + sx, ins[1], ins[2]],
                            [ins[0] + sx, ins[1] + sy, ins[2]],
                            [ins[0], ins[1] + sy, ins[2]],
                            [ins[0], ins[1], ins[2]]
                        ]
                        for p in rect_pts:
                            update_bounds(p[0], p[1], p[2])
                        polylines.append({
                            "id": eid,
                            "type": "LWPOLYLINE",
                            "layer": layer_name,
                            "color": "#64748b",
                            "is_closed": True,
                            "points": rect_pts
                        })
                    except Exception:
                        pass

            except Exception:
                pass

        # Execute walk across all modelspace entities
        for e in msp:
            walk_entity(e, depth=0)

        for pdf_obj in pdf_doc_cache.values():
            try:
                pdf_obj.close()
            except Exception:
                pass
        pdf_doc_cache.clear()

        # Fallback bounds if empty
        if min_x == float('inf'):
            min_x, min_y, min_z = -10.0, -10.0, 0.0
            max_x, max_y, max_z = 10.0, 10.0, 0.0

        return {
            "filename": self.filename,
            "dxf_version": self.doc.dxfversion,
            "layers": layers,
            "bounds": {
                "min": [float(min_x), float(min_y), float(min_z)],
                "max": [float(max_x), float(max_y), float(max_z)],
                "center": [float((min_x + max_x) / 2), float((min_y + max_y) / 2), float((min_z + max_z) / 2)],
                "size": [float(max_x - min_x), float(max_y - min_y), float(max_z - min_z)]
            },
            "statistics": {
                "line_count": len(lines),
                "circle_count": len(circles),
                "arc_count": len(arcs),
                "polyline_count": len(polylines),
                "face3d_count": len(faces_3d),
                "text_count": len(texts),
                "hatch_count": len(hatches),
                "layer_count": len(layers)
            },
            "entities": {
                "lines": lines,
                "circles": circles,
                "arcs": arcs,
                "polylines": polylines,
                "faces_3d": faces_3d,
                "texts": texts,
                "hatches": hatches,
                "ole_images": ole_images
            }
        }
