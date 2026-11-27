"""
3D CAD & Mesh processor for .step, .stp, .iges, .igs, .glb, .gltf, .stl.
Uses cascadio (OpenCASCADE) to tessellate STEP/IGES B-Rep models into GLB,
and trimesh to extract bounds and mesh statistics.
"""

import io
import base64
from typing import Dict, Any
import trimesh
import cascadio


class Mesh3DProcessor:
    def __init__(self, content: bytes, filename: str):
        self.content = content
        self.filename = filename
        self.ext = filename.split(".")[-1].lower() if "." in filename else ""

    def process(self) -> Dict[str, Any]:
        out_bytes = self.content
        mesh_format = self.ext

        # 1. Convert STEP / STP / IGES / IGS to GLB via OpenCASCADE (cascadio)
        if self.ext in ("step", "stp", "iges", "igs"):
            ftype = "step" if self.ext in ("step", "stp") else "iges"
            try:
                glb_bytes = cascadio.load(
                    self.content,
                    file_type=ftype,
                    tol_linear=0.02,
                    tol_angular=0.5,
                    tol_relative=True,
                    merge_primitives=True,
                    use_parallel=True,
                    include_materials=True,
                )
            except Exception as e:
                return {"error": f"STEP/IGES 幾何轉換失敗: {str(e)}"}

            if not glb_bytes:
                return {"error": "STEP/IGES 檔案未包含有效的 3D 實體幾何。"}

            out_bytes = glb_bytes
            mesh_format = "glb"

        # 2. Extract bounds and mesh statistics via trimesh
        min_pt = [-50.0, -50.0, -50.0]
        max_pt = [50.0, 50.0, 50.0]
        vertex_count = 0
        face_count = 0
        mesh_count = 1
        layers: Dict[str, Any] = {}

        try:
            loaded = trimesh.load(io.BytesIO(out_bytes), file_type=mesh_format, process=False)
            if isinstance(loaded, trimesh.Scene):
                if loaded.bounds is not None:
                    min_pt = [float(x) for x in loaded.bounds[0]]
                    max_pt = [float(x) for x in loaded.bounds[1]]
                mesh_count = len(loaded.geometry)
                for name, geom in loaded.geometry.items():
                    if hasattr(geom, "vertices"):
                        vertex_count += len(geom.vertices)
                    if hasattr(geom, "faces"):
                        face_count += len(geom.faces)
                    layers[name] = {
                        "name": name,
                        "color": "#38bdf8",
                        "is_on": True,
                        "is_locked": False
                    }
            elif isinstance(loaded, trimesh.Trimesh):
                if loaded.bounds is not None:
                    min_pt = [float(x) for x in loaded.bounds[0]]
                    max_pt = [float(x) for x in loaded.bounds[1]]
                vertex_count = len(loaded.vertices)
                face_count = len(loaded.faces)
                layers[self.filename] = {
                    "name": self.filename,
                    "color": "#38bdf8",
                    "is_on": True,
                    "is_locked": False
                }
        except Exception:
            layers[self.filename] = {
                "name": self.filename,
                "color": "#38bdf8",
                "is_on": True,
                "is_locked": False
            }

        if not layers:
            layers[self.filename] = {
                "name": self.filename,
                "color": "#38bdf8",
                "is_on": True,
                "is_locked": False
            }

        size_pt = [max_pt[i] - min_pt[i] for i in range(3)]
        center_pt = [(min_pt[i] + max_pt[i]) / 2.0 for i in range(3)]

        return {
            "filename": self.filename,
            "layers": layers,
            "bounds": {
                "min": min_pt,
                "max": max_pt,
                "center": center_pt,
                "size": size_pt,
            },
            "statistics": {
                "face3d_count": face_count,
                "layer_count": len(layers),
                "vertex_count": vertex_count,
                "mesh_count": mesh_count,
            },
            "entities": {},
            "mesh3dData": {
                "mesh_format": mesh_format,
                "data_b64": base64.b64encode(out_bytes).decode("ascii"),
                "vertex_count": vertex_count,
                "face_count": face_count,
                "mesh_count": mesh_count,
            },
        }
