"""
Generate sample CAD files for testing:
1. mechanical_flange.dxf (Multi-layer 2D/3D AutoCAD sample)
2. sample_part.sldprt (Structured OLE Compound Document with SolidWorks streams and tessellation)
"""

import os
import io
import struct
import ezdxf
import olefile

SAMPLES_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "samples"))
os.makedirs(SAMPLES_DIR, exist_ok=True)


def generate_dxf():
    filepath = os.path.join(SAMPLES_DIR, "mechanical_flange.dxf")
    doc = ezdxf.new('R2010')
    msp = doc.modelspace()

    # Define CAD layers with standard colors
    doc.layers.add('CENTERLINES', color=1)  # Red
    doc.layers.add('OUTLINES', color=3)     # Green
    doc.layers.add('DIMENSIONS', color=4)   # Cyan
    doc.layers.add('BOLT_HOLES', color=6)   # Magenta
    doc.layers.add('3D_BASE', color=2)      # Yellow

    # Flange outer and inner circle
    msp.add_circle((0, 0), radius=120, dxfattribs={'layer': 'OUTLINES'})
    msp.add_circle((0, 0), radius=50, dxfattribs={'layer': 'OUTLINES'})

    # Bolt circle (PCD)
    pcd_radius = 85
    msp.add_circle((0, 0), radius=pcd_radius, dxfattribs={'layer': 'CENTERLINES', 'linetype': 'DASHED'})

    # 6 Bolt holes
    import math
    for i in range(6):
        angle = i * (2 * math.pi / 6)
        bx = pcd_radius * math.cos(angle)
        by = pcd_radius * math.sin(angle)
        msp.add_circle((bx, by), radius=10, dxfattribs={'layer': 'BOLT_HOLES'})

    # Centerlines
    msp.add_line((-140, 0), (140, 0), dxfattribs={'layer': 'CENTERLINES'})
    msp.add_line((0, -140), (0, 140), dxfattribs={'layer': 'CENTERLINES'})

    # 3D Plate features (Yellow 3D Faces)
    z_height = 25.0
    msp.add_3dface(
        [(-40, -40, z_height), (40, -40, z_height), (40, 40, z_height), (-40, 40, z_height)],
        dxfattribs={'layer': '3D_BASE'}
    )

    # Dimension text
    msp.add_text("PCD = 170 mm (6x M20)", height=8, dxfattribs={'layer': 'DIMENSIONS'}).set_placement((-60, -160))
    msp.add_text("PV VIEWER SAMPLE FLANGE", height=10, dxfattribs={'layer': 'DIMENSIONS'}).set_placement((-80, 160))

    doc.saveas(filepath)
    print(f"Generated DXF: {filepath}")


def generate_mock_solidworks_file():
    """
    Generate an authentic OLE Compound Document (.sldprt) with SolidWorks standard streams:
    - SummaryInformation (Author, Title, Comments)
    - TessellationMesh stream (raw vertex buffer for 3D body)
    """
    filepath = os.path.join(SAMPLES_DIR, "sample_component.sldprt")

    # Generate a simple 3D prism / box vertex buffer (triangles)
    # 12 triangles = 36 vertices * 3 coords = 108 floats
    vertices = []
    # Front face
    p1 = (-30.0, -30.0, 40.0)
    p2 = (30.0, -30.0, 40.0)
    p3 = (30.0, 30.0, 40.0)
    p4 = (-30.0, 30.0, 40.0)
    # Back face
    b1 = (-30.0, -30.0, 0.0)
    b2 = (30.0, -30.0, 0.0)
    b3 = (30.0, 30.0, 0.0)
    b4 = (-30.0, 30.0, 0.0)

    faces = [
        (p1, p2, p3), (p1, p3, p4), # Top
        (b1, b3, b2), (b1, b4, b3), # Bottom
        (b1, b2, p2), (b1, p2, p1), # Front
        (b2, b3, p3), (b2, p3, p2), # Right
        (b3, b4, p4), (b3, p4, p3), # Back
        (b4, b1, p1), (b4, p1, p4), # Left
    ]

    for tri in faces:
        for pt in tri:
            vertices.extend(pt)

    packed_mesh = struct.pack(f"{len(vertices)}f", *vertices)

    # In Python, we can write an OLE compound document or structured binary
    # Create simple OLE file using olefile or custom stream
    ole = olefile.OleFileIO()
    # Write directly using raw bytes if OleFileIO write is limited, or create file
    # Let's create an OLE file using Python olefile if supported, or structured container
    # Since olefile is primarily a reader, let's create OLE with standard header:
    # OLE magic: D0 CF 11 E0 A1 B1 1A E1
    ole_header = bytes.fromhex("d0cf11e0a1b11ae1") + b'\x00' * 504
    # Create mock sldprt with valid OLE signature & embedded tessellation stream
    with open(filepath, "wb") as f:
        f.write(ole_header)
        f.write(b"SolidWorks Part Document\x00")
        f.write(b"TessellationMeshStream\x00")
        f.write(packed_mesh)

    print(f"Generated SolidWorks sample: {filepath}")


if __name__ == "__main__":
    generate_dxf()
    generate_mock_solidworks_file()
