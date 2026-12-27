"""How a STEP file is built, next to how close it is to the scan (2.87).
  python cad_structure.py <ours.step> [<true.step>]
Prints one JSON line: faces, the share of the surface on simple faces (plane, cylinder, cone, sphere, torus), the share
on free-form ones, the file's size, and with a true model its face count and the ratio ours / true.
"Within 0.5 mm of the scan" alone rewards a copy of the scan; someone who wants CAD from a scan wants few faces of the
simplest kinds, as the part was designed."""
import collections
import json
import os
import sys

SIMPLE = ('PLANE', 'CYLINDER', 'CONE', 'SPHERE', 'TORUS')


def structure(path):
    import cadquery as cq
    s = cq.importers.importStep(path).val()
    area, count = collections.Counter(), collections.Counter()
    for f in s.Faces():
        k = f.geomType()
        area[k] += f.Area()
        count[k] += 1
    tot = sum(area.values()) or 1.0
    return {'faces': sum(count.values()), 'simple_faces': sum(count[k] for k in SIMPLE),
            'simple_area': round(100 * sum(area[k] for k in SIMPLE) / tot, 1),
            'kinds': {k: [count[k], round(100 * area[k] / tot, 1)] for k, _ in area.most_common()},
            'solids': len(s.Solids()), 'mb': round(os.path.getsize(path) / 1e6, 2)}


if __name__ == '__main__':
    out = structure(sys.argv[1])
    if len(sys.argv) > 2:
        t = structure(sys.argv[2])
        out['true'] = {k: t[k] for k in ('faces', 'simple_faces', 'simple_area', 'mb')}
        out['face_ratio'] = round(out['faces'] / max(1, t['faces']), 2)
    print(json.dumps(out))
