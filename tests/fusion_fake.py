"""Runs the add-in's own packing code against a stand-in for Fusion and prints what the page would get."""
import importlib.util, json, sys, types
from unittest.mock import MagicMock
class Base: pass
core, fus = MagicMock(), MagicMock()
for n in ('CommandCreatedEventHandler', 'ValidateInputsEventHandler', 'CommandEventHandler', 'HTMLEventHandler', 'CustomEventHandler'): setattr(core, n, type(n, (Base,), {}))
adsk = types.ModuleType('adsk'); adsk.core, adsk.fusion = core, fus
sys.modules.update({'adsk': adsk, 'adsk.core': core, 'adsk.fusion': fus})
spec = importlib.util.spec_from_file_location('wp', sys.argv[1]); wp = importlib.util.module_from_spec(spec); spec.loader.exec_module(wp)
# A 40 x 10 x 5 mm bar, in cm as Fusion gives it.
C = [(x, y, z) for x in (0, 4) for y in (0, 1) for z in (0, .5)]
Q = {'x0': (0, 1, 3, 2), 'x1': (4, 6, 7, 5), 'y0': (0, 4, 5, 1), 'y1': (2, 3, 7, 6), 'z0': (0, 2, 6, 4), 'z1': (1, 5, 7, 3)}
def thing(quads):
    m = MagicMock(); r = m.meshManager.createMeshCalculator().calculate()
    r.nodeCoordinatesAsFloat = [v for c in C for v in c]; r.nodeIndices = [i for a, b, c, d in quads for i in (a, b, c, a, c, d)]
    return m
body = thing(Q.values()); body.name = 'Bar'
held, push = thing([Q['x0']]), thing([Q['z1']]); held.body = push.body = body
wp.waiting = wp.study([held], [push], 2.0, '0,0,-1')
sent = []; wp.ui.palettes.itemById.return_value.sendInfoToHTML = lambda a, d: sent.append([a, d])
wp.Send().notify(None)
print(json.dumps(sent))
