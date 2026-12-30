# Oakbloom: a STEP file as a mesh, for the 3D viewer only (2.143). Usage: oak_mesh.py part.step out.stl
# Run with the Python that Oakbloom's CadQuery uses. The part's own file is only read.
import os
import sys

try:                                                        # 2.202: on Windows, not on the slow cores (oak_speed.py)
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import oak_speed
    oak_speed.full_speed()
except Exception:
    pass
try:                                                        # 2.212: and keeps to its share of the memory (oak_limit.py)
    import oak_limit
    oak_limit.limit()
except Exception:
    pass
import cadquery as cq

shapes = [o for o in cq.importers.importStep(sys.argv[1]).vals() if isinstance(o, cq.Shape) and o.Faces()]
if not shapes:
    sys.exit('the STEP file holds no part')
part = shapes[0] if len(shapes) == 1 else cq.Compound.makeCompound(shapes)
part.exportStl(sys.argv[2], max(0.01, part.BoundingBox().DiagonalLength / 6000), 0.15)
