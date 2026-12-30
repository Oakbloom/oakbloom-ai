# Scan to CAD (an add-on to Oakbloom AI): the scan.* commands of the app's CAD program. The app's core/cad/oak_cq.py hands them over
# to run(S, cmd, p). S is its Session: S.path(p) checks that a file may be written, S.as_built(info) marks the design's sizes as
# the scan's own, S.added_steps(text) and S.carry keep what the user added to a part that is built again.
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))


def run(S, cmd, p):
    from oak_cq_design import CadError                      # the app's
    if cmd == 'scan.structure':   # 2.87: how a STEP file is made up (faces, share of flat/round faces), for Oakbloom's choice
        import oak_levels
        return oak_levels.structure_of(S.path(p.get('step')))
    if cmd in ('scan.pick', 'scan.skin', 'scan.levels', 'scan.sides'):   # 2.84, Oakbloom's own build only (not offered to the model, not a design step)
        scan = p.get('scan')
        if not isinstance(scan, str) or not os.path.isfile(scan):
            raise CadError('scan: the full path of an STL or OBJ file')
        import oak_skin
        if cmd == 'scan.pick':
            return oak_skin.pick(scan, p.get('frame'))
        step, stl = S.path(p.get('step')), S.path(p.get('stl'))
        try:                                             # 2.205: what was added to the part this build writes over (see added_again)
            if p.get('design') and 'addsteps' not in os.environ.get('OAK_OFF', ''):
                with open(S.path(p['design']), encoding='utf-8') as f:
                    kept = S.added_steps(f.read())
                if kept:
                    S.carry[S.path(p['design'])] = kept
        except Exception:
            pass
        sc = p.get('solidcraft')       # 2.140: SolidCraft's own program, when connected: it builds the feature list first
        if isinstance(sc, str) and os.path.isfile(sc):
            os.environ['OAK_SOLIDCRAFT'] = sc
        else:
            os.environ.pop('OAK_SOLIDCRAFT', None)
        if cmd in ('scan.levels', 'scan.sides'):
            # 2.87: the part from real faces (flat levels, upright walls, round holes, rounds); 2.89: a part with
            # faces in more than one direction, as what its three sides agree on. 2.210: what the build read and
            # decided is kept next to the part, in <name>-build.log (why a face was left as it is was in no log)
            import oak_levels
            said = []
            try:
                return S.as_built(apart(scan, (oak_levels.build if cmd == 'scan.levels' else oak_levels.build_sides)(scan, step, stl, p.get('frame'), log=said.append, design=S.path(p['design']) if p.get('design') else None)))
            finally:
                try:
                    if 'buildlog' not in os.environ.get('OAK_OFF', ''):
                        with open(os.path.splitext(step)[0] + '-build.log', 'w', encoding='utf-8') as f:
                            f.write('\n'.join(str(x) for x in said) + '\n')
                except Exception:
                    pass
        return S.as_built(apart(scan, oak_skin.build(scan, step, stl, p.get('frame'), p.get('cell'), design=S.path(p['design']) if p.get('design') else None)))
    raise CadError(f'unknown command {cmd!r}')


def apart(scan, info):
    if isinstance(info, dict) and not info.get('err') and 'apart' not in os.environ.get('OAK_OFF', ''):
        import oak_skin                                   # 2.151: a scan of several separate parts says that one is built
        n = oak_skin.apart(scan)
        if n > 1:
            info['left_out'] = [f'the scan holds {n} separate parts: only the biggest is built'] + list(info.get('left_out') or [])
        k = oak_skin.inner_left_out(scan)                 # 2.161: hollows sealed inside the part are not built
        if k[1]:
            info['left_out'] = list(info.get('left_out') or []) + [f'{k[1]} closed hollow{"s" if k[1] > 1 else ""} sealed inside the part ({k[2]:.0f} mm3)']
    return info
