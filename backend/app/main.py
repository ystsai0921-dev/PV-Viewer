import os
import io
import json
import gzip
import hashlib
import asyncio
from fastapi import FastAPI, File, UploadFile, HTTPException, Query, Response, Body
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
import ezdxf

from app.parsers.dxf_processor import DxfProcessor
from app.parsers.fast_dxf_parser import FastDxfParser
from app.parsers.solidworks_parser import SolidWorksParser
from app.parsers.dwf_processor import DwfProcessor
from app.parsers.dwg_converter import DwgConverter
from app.parsers.mesh_3d_processor import Mesh3DProcessor

app = FastAPI(
    title="PV Viewer CAD API",
    description="Web CAD Viewer Backend for AutoCAD (.dwg, .dxf, .dwf, .dwfx, .dws, .dwt) and SolidWorks (.sldasm, .slddrw, .sldprt)",
    version="1.0.0"
)

# Compress large CAD JSON payloads (e.g. 7MB -> ~1MB)
app.add_middleware(GZipMiddleware, minimum_size=1000)

# CORS setup for Web Viewer Frontend
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Disk cache for parsed CAD payloads (keyed by parser version + file content SHA-256)
_CACHE_VERSION = "v4"
_CACHE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".cache"))
os.makedirs(_CACHE_DIR, exist_ok=True)


def _fast_json_response(payload: dict, status_code: int = 200) -> Response:
    """Bypass FastAPI's slow recursive jsonable_encoder for huge CAD entity payloads."""
    body = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    return Response(content=body, status_code=status_code, media_type="application/json")


def _parse_dxf_fast(dxf_bytes: bytes, filename: str, source_dir: str = None) -> dict:
    """Try ultra-fast streaming ASCII DXF parser first; fallback to ezdxf if needed."""
    try:
        fast = FastDxfParser(dxf_bytes, filename, source_dir=source_dir)
        res = fast.process()
        if res and "error" not in res:
            stats = res.get("statistics", {})
            total = (
                stats.get("line_count", 0)
                + stats.get("circle_count", 0)
                + stats.get("arc_count", 0)
                + stats.get("polyline_count", 0)
                + stats.get("face3d_count", 0)
                + stats.get("text_count", 0)
                + stats.get("hatch_count", 0)
                + len(res.get("entities", {}).get("ole_images", []))
            )
            if total > 0:
                return res
    except Exception:
        pass
    processor = DxfProcessor(dxf_bytes, filename, source_dir=source_dir)
    return processor.process()


@app.get("/api/health")
def health_check():
    return {
        "status": "healthy",
        "service": "PV Viewer CAD Backend",
        "supported_formats": {
            "autocad": [".dwg", ".dxf", ".dwf", ".dwfx", ".dws", ".dwt"],
            "solidworks": [".sldasm", ".slddrw", ".sldprt"],
            "mesh_3d": [".step", ".stp", ".iges", ".igs", ".glb", ".gltf", ".stl"]
        }
    }


def _parse_cad_bytes(content: bytes, filename: str, source_dir: str = None):
    ext = filename.split(".")[-1].lower() if "." in filename else ""

    # Check content-hash disk cache for CAD formats (excludes PDFUNDERLAY source_dir dependency by hashing source_dir too)
    cache_path = None
    if ext in ("dwg", "dxf", "dwt", "dws", "step", "stp", "iges", "igs"):
        h = hashlib.sha256(content)
        if source_dir:
            h.update(source_dir.encode("utf-8", errors="ignore"))
        cache_path = os.path.join(_CACHE_DIR, f"{_CACHE_VERSION}_{h.hexdigest()}_{ext}.json.gz")
        if os.path.isfile(cache_path):
            try:
                with gzip.open(cache_path, "rb") as cf:
                    cached = json.loads(cf.read().decode("utf-8"))
                if isinstance(cached, dict) and cached.get("success"):
                    if "data" in cached and isinstance(cached["data"], dict):
                        cached["data"]["filename"] = filename
                    return cached
            except Exception:
                pass

    out_payload = None

    # 1. DXF parsing
    if ext == "dxf":
        result = _parse_dxf_fast(content, filename, source_dir=source_dir)
        if "error" in result:
            return JSONResponse(status_code=400, content=result)
        out_payload = {
            "success": True,
            "category": "autocad",
            "format": ext,
            "data": result
        }

    # 2. DWG, DWT, DWS parsing
    elif ext in ("dwg", "dwt", "dws"):
        converter = DwgConverter(content, filename)
        dxf_bytes, msg = converter.convert_to_dxf_bytes()
        if dxf_bytes:
            result = _parse_dxf_fast(dxf_bytes, filename, source_dir=source_dir)
            out_payload = {
                "success": True,
                "category": "autocad",
                "format": ext,
                "converted": True,
                "message": msg,
                "data": result
            }
        else:
            return {
                "success": False,
                "category": "autocad",
                "format": ext,
                "converted": False,
                "message": msg,
                "file_size": len(content)
            }

    # 3. DWF, DWFX parsing
    elif ext in ("dwf", "dwfx"):
        dwf_proc = DwfProcessor(content, filename)
        result = dwf_proc.process()
        return {
            "success": True,
            "category": "autocad_package",
            "format": ext,
            "data": result
        }

    # 4. SolidWorks (.sldprt, .sldasm, .slddrw) parsing
    elif ext in ("sldprt", "sldasm", "slddrw"):
        sw_proc = SolidWorksParser(content)
        summary = sw_proc.parse_summary(filename)
        return {
            "success": True,
            "category": "solidworks",
            "format": ext,
            "data": summary
        }

    # 5. 3D CAD & Mesh (.step, .stp, .iges, .igs, .glb, .gltf, .stl)
    elif ext in ("step", "stp", "iges", "igs", "glb", "gltf", "stl"):
        mesh_proc = Mesh3DProcessor(content, filename)
        result = mesh_proc.process()
        if "error" in result:
            return JSONResponse(status_code=400, content={"success": False, "message": result["error"]})
        out_payload = {
            "success": True,
            "category": "mesh_3d",
            "format": ext,
            "data": result
        }

    else:
        raise HTTPException(
            status_code=400,
            detail=f"不支援的檔案格式: .{ext}。支援格式包含 AutoCAD (.dwg, .dxf, .dwf, .dwfx, .dws, .dwt)、SolidWorks (.sldasm, .slddrw, .sldprt) 與 3D 模型 (.step, .stp, .glb, .gltf, .stl)"
        )

    if out_payload is not None and cache_path:
        try:
            raw_json = json.dumps(out_payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
            with gzip.open(cache_path, "wb", compresslevel=1) as cf:
                cf.write(raw_json)
        except Exception:
            pass

    return out_payload


def _open_windows_file_dialog() -> str:
    import tkinter as tk
    from tkinter import filedialog
    root = tk.Tk()
    root.withdraw()
    root.attributes("-topmost", True)
    file_path = filedialog.askopenfilename(
        title="開啟 CAD / 3D 圖檔",
        filetypes=[
            ("所有支援格式", "*.dwg *.dxf *.dwf *.dwfx *.dws *.dwt *.sldasm *.slddrw *.sldprt *.step *.stp *.iges *.igs *.glb *.gltf *.stl"),
            ("3D 模型 / CAD 交換檔", "*.step *.stp *.iges *.igs *.glb *.gltf *.stl"),
            ("AutoCAD 圖檔", "*.dwg *.dxf *.dwf *.dwfx *.dws *.dwt"),
            ("SolidWorks 圖檔", "*.sldasm *.slddrw *.sldprt"),
            ("所有檔案", "*.*")
        ]
    )
    root.destroy()
    return os.path.normpath(file_path) if file_path else ""


@app.post("/api/open-dialog")
async def open_native_dialog():
    selected_path = await asyncio.to_thread(_open_windows_file_dialog)
    if not selected_path:
        return {"success": False, "cancelled": True}
    if not os.path.isfile(selected_path):
        raise HTTPException(status_code=404, detail=f"找不到檔案: {selected_path}")
    with open(selected_path, "rb") as f:
        content = f.read()
    filename = os.path.basename(selected_path)
    res = await asyncio.to_thread(_parse_cad_bytes, content, filename, os.path.dirname(selected_path))
    if isinstance(res, dict):
        res["file_path"] = selected_path
        return _fast_json_response(res)
    return res


@app.post("/api/open-path")
async def open_by_path(payload: dict = Body(...)):
    target_path = os.path.normpath(str(payload.get("path", "")).strip().strip('"'))
    if not target_path or not os.path.isfile(target_path):
        raise HTTPException(status_code=404, detail=f"找不到檔案: {target_path}")
    with open(target_path, "rb") as f:
        content = f.read()
    filename = os.path.basename(target_path)
    res = await asyncio.to_thread(_parse_cad_bytes, content, filename, os.path.dirname(target_path))
    if isinstance(res, dict):
        res["file_path"] = target_path
        return _fast_json_response(res)
    return res


@app.post("/api/parse")
async def parse_cad_file(file: UploadFile = File(...)):
    filename = file.filename or "unknown"
    content = await file.read()
    res = await asyncio.to_thread(_parse_cad_bytes, content, filename)
    if isinstance(res, dict):
        return _fast_json_response(res)
    return res


@app.post("/api/preview")
async def extract_file_preview(file: UploadFile = File(...)):
    """Extract embedded thumbnail/preview image from SolidWorks or DWF."""
    filename = file.filename or "unknown"
    ext = filename.split(".")[-1].lower() if "." in filename else ""
    content = await file.read()

    if ext in ("sldprt", "sldasm", "slddrw"):
        sw_proc = SolidWorksParser(content)
        img_bytes = sw_proc.extract_preview_image()
        if img_bytes:
            media_type = "image/png"
            if img_bytes.startswith(b'BM'):
                media_type = "image/bmp"
            elif img_bytes.startswith(b'\xff\xd8'):
                media_type = "image/jpeg"
            return Response(content=img_bytes, media_type=media_type)
        else:
            raise HTTPException(status_code=404, detail="檔案中無內嵌預覽圖像")

    elif ext in ("dwf", "dwfx"):
        dwf_proc = DwfProcessor(content, filename)
        img_bytes = dwf_proc.extract_preview()
        if img_bytes:
            return Response(content=img_bytes, media_type="image/png")
        else:
            raise HTTPException(status_code=404, detail="DWF 檔案中無預覽圖像")
    else:
        raise HTTPException(status_code=400, detail="此格式不支援提取預覽圖")


@app.get("/api/samples/demo-dxf")
def generate_demo_dxf():
    """Generate a sample CAD DXF model for instant browser testing."""
    doc = ezdxf.new('R2010')
    msp = doc.modelspace()

    # Create layers
    doc.layers.add('CENTERLINES', color=1) # Red
    doc.layers.add('OUTLINES', color=3)    # Green
    doc.layers.add('DIMENSIONS', color=4)  # Cyan
    doc.layers.add('SOLIDS', color=2)      # Yellow

    # Mechanical flange example
    # Outer circle
    msp.add_circle((0, 0), radius=100, dxfattribs={'layer': 'OUTLINES'})
    # Inner hole
    msp.add_circle((0, 0), radius=40, dxfattribs={'layer': 'OUTLINES'})

    # 4 bolt holes
    for x, y in [(60, 60), (-60, 60), (-60, -60), (60, -60)]:
        msp.add_circle((x, y), radius=12, dxfattribs={'layer': 'OUTLINES'})

    # Centerlines
    msp.add_line((-120, 0), (120, 0), dxfattribs={'layer': 'CENTERLINES'})
    msp.add_line((0, -120), (0, 120), dxfattribs={'layer': 'CENTERLINES'})

    # Rectangular bracket
    msp.add_lwpolyline(
        [(150, -80), (250, -80), (250, 80), (150, 80)],
        close=True,
        dxfattribs={'layer': 'OUTLINES'}
    )
    msp.add_circle((200, 0), radius=25, dxfattribs={'layer': 'OUTLINES'})

    # 3D Face feature (demonstrates 3D CAD support)
    msp.add_3dface(
        [(-50, -50, 30), (50, -50, 30), (50, 50, 30), (-50, 50, 30)],
        dxfattribs={'layer': 'SOLIDS'}
    )

    # Texts
    msp.add_text("PV VIEWER DEMO FLANGE", height=10, dxfattribs={'layer': 'DIMENSIONS'}).set_placement((-80, -140))

    out = io.StringIO()
    doc.write(out)
    dxf_content = out.getvalue().encode('utf-8')

    processor = DxfProcessor(dxf_content, "mechanical_flange_sample.dxf")
    return {
        "success": True,
        "sample_name": "機械法蘭範例 (Mechanical Flange Sample)",
        "data": processor.process()
    }


@app.post("/api/export-pdf")
async def export_pdf(payload: dict = Body(...)):
    import base64
    from PIL import Image

    data_url = str(payload.get("image_data_url", ""))
    if "," in data_url:
        data_url = data_url.split(",", 1)[1]
    if not data_url:
        raise HTTPException(status_code=400, detail="缺少影像資料")

    img_bytes = base64.b64decode(data_url)
    img = Image.open(io.BytesIO(img_bytes)).convert("RGB")

    paper_size = str(payload.get("paper_size", "A4")).upper()
    orientation = str(payload.get("orientation", "auto")).lower()
    if orientation == "auto":
        orientation = "landscape" if img.width >= img.height else "portrait"

    if paper_size in ("A3", "A4"):
        # 300 DPI standard CAD print page dimensions (in pixels)
        # A4 = 8.27 x 11.69 in -> 2480 x 3508 px
        # A3 = 11.69 x 16.54 in -> 3508 x 4961 px
        short_px, long_px = (2480, 3508) if paper_size == "A4" else (3508, 4961)
        page_w, page_h = (long_px, short_px) if orientation == "landscape" else (short_px, long_px)
        margin = 90  # ~7.6mm margin at 300 DPI
        avail_w = page_w - margin * 2
        avail_h = page_h - margin * 2

        scale = min(avail_w / img.width, avail_h / img.height)
        new_w = max(1, int(round(img.width * scale)))
        new_h = max(1, int(round(img.height * scale)))
        resized = img.resize((new_w, new_h), Image.Resampling.LANCZOS)

        page_img = Image.new("RGB", (page_w, page_h), (255, 255, 255))
        paste_x = (page_w - new_w) // 2
        paste_y = (page_h - new_h) // 2
        page_img.paste(resized, (paste_x, paste_y))
        out_img = page_img
    else:
        out_img = img

    pdf_buf = io.BytesIO()
    out_img.save(pdf_buf, format="PDF", resolution=300.0)
    pdf_bytes = pdf_buf.getvalue()

    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": 'attachment; filename="pv_viewer_export.pdf"'}
    )
