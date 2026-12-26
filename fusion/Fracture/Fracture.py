"""Fracture for Fusion: send a body to the strength checker and bring the stronger version back."""
import array
import base64
import json
import os
import tempfile
import traceback

import adsk.core
import adsk.fusion

# Where Fracture is running. Change this to the web address once it is hosted.
SITE = 'http://localhost:8080'

PALETTE, COMMAND, SEND, INSERT = 'fracturePalette', 'fractureCheck', 'fractureSend', 'fractureInsert'
PANELS = ('SolidScriptsAddinsPanel',)
PIECE = 200_000
DIRECTIONS = [('Down (-Z)', '0,0,-1'), ('Up (+Z)', '0,0,1'), ('Right (+X)', '1,0,0'), ('Left (-X)', '-1,0,0'),
              ('Back (+Y)', '0,1,0'), ('Front (-Y)', '0,-1,0'), ('Into the face', 'in'), ('Away from the face', 'out')]

app = adsk.core.Application.get()
ui = app.userInterface
handlers = []          # Fusion drops handlers that nothing refers to
waiting = None         # the study to send once the page is ready
incoming = []          # pieces of the model coming back from the page
incoming_name = 'Stronger version'
target = None          # component that owns the body being checked
events = []


def fail():
    ui.messageBox('Fracture had a problem:\n' + traceback.format_exc())


def triangles(thing):
    """Mesh of a body or a face as base64 floats in mm, nine per triangle."""
    calc = thing.meshManager.createMeshCalculator()
    calc.setQuality(adsk.fusion.TriangleMeshQualityOptions.HighQualityTriangleMesh)
    mesh = calc.calculate()
    xyz, out = list(mesh.nodeCoordinatesAsFloat), array.array('f')
    for i in mesh.nodeIndices:
        out.extend(v * 10 for v in xyz[i * 3:i * 3 + 3])   # Fusion works in cm
    return out


def packed(*meshes):
    joined = array.array('f')
    for m in meshes:
        joined.extend(m)
    return base64.b64encode(joined.tobytes()).decode()


def native(entity):
    """Use the component's own coordinates, so the result lands back in the right place."""
    return entity.nativeObject or entity


def study(held, pushed, kg, direction):
    body = held[0].body
    return {
        'name': body.name, 'positions': packed(triangles(body)), 'held': packed(*map(triangles, held)),
        'loads': [{'name': 'Load 1', 'faces': packed(*map(triangles, pushed)), 'kg': kg, 'dir': direction}],
    }


class Created(adsk.core.CommandCreatedEventHandler):
    def notify(self, args):
        try:
            cmd, inputs = args.command, args.command.commandInputs
            for key, name, tip in (('held', 'Held faces', 'Faces that cannot move, like the back of a wall hook.'), ('pushed', 'Pushed faces', 'Faces the load acts on.')):
                pick = inputs.addSelectionInput(key, name, tip)
                pick.addSelectionFilter('SolidFaces')
                pick.setSelectionLimits(1, 0)
            inputs.addStringValueInput('kg', 'Load (kg)', '1')
            menu = inputs.addDropDownCommandInput('dir', 'Direction', adsk.core.DropDownStyles.TextListDropDownStyle)
            for i, (name, _) in enumerate(DIRECTIONS):
                menu.listItems.add(name, i == 0)
            for event, handler in ((cmd.execute, Execute()), (cmd.validateInputs, Validate())):
                event.add(handler)
                handlers.append(handler)
        except Exception:
            fail()


def read(inputs):
    def faces(key):
        pick = inputs.itemById(key)
        return [native(adsk.fusion.BRepFace.cast(pick.selection(i).entity)) for i in range(pick.selectionCount)]
    held, pushed = faces('held'), faces('pushed')
    kg = float(inputs.itemById('kg').value)
    name = inputs.itemById('dir').selectedItem.name
    same = all(f.body == held[0].body for f in held + pushed)
    return held, pushed, kg, dict(DIRECTIONS)[name], same


class Validate(adsk.core.ValidateInputsEventHandler):
    def notify(self, args):
        try:
            held, pushed, kg, _, same = read(args.inputs)
            args.areInputsValid = bool(held and pushed and same and 0 < kg <= 5000)
        except Exception:
            args.areInputsValid = False


class Execute(adsk.core.CommandEventHandler):
    def notify(self, args):
        global waiting, target
        try:
            held, pushed, kg, direction, _ = read(args.command.commandInputs)
            waiting, target = study(held, pushed, kg, direction), held[0].body.parentComponent
            palette = ui.palettes.itemById(PALETTE)
            if palette:
                palette.isVisible = True
                app.fireCustomEvent(SEND)
                return
            palette = ui.palettes.add(PALETTE, 'Fracture', SITE, True, True, True, 1200, 800, True)
            handler = FromPage()
            palette.incomingFromHTML.add(handler)
            handlers.append(handler)
        except Exception:
            fail()


class FromPage(adsk.core.HTMLEventHandler):
    """Only takes notes. The work happens in custom events, after the page has its answer."""
    def notify(self, args):
        global incoming, incoming_name
        try:
            args.returnData = 'ok'
            if args.action == 'ready':
                app.fireCustomEvent(SEND)
            elif args.action == 'begin':
                incoming, incoming_name = [], str(json.loads(args.data).get('name') or 'Stronger version')[:80]
            elif args.action == 'piece':
                incoming.append(args.data)
            elif args.action == 'end':
                app.fireCustomEvent(INSERT)
        except Exception:
            fail()


class Send(adsk.core.CustomEventHandler):
    def notify(self, args):
        global waiting
        try:
            palette = ui.palettes.itemById(PALETTE)
            if not waiting or not palette:
                return
            text, waiting = json.dumps(waiting), None
            palette.sendInfoToHTML('begin', '{}')
            for i in range(0, len(text), PIECE):
                palette.sendInfoToHTML('piece', text[i:i + PIECE])
            palette.sendInfoToHTML('end', '{}')
        except Exception:
            fail()


class Insert(adsk.core.CustomEventHandler):
    def notify(self, args):
        global incoming
        path = None
        try:
            data, incoming = base64.b64decode(''.join(incoming)), []
            with tempfile.NamedTemporaryFile(suffix='.stl', delete=False) as f:
                f.write(data)
                path = f.name
            design = adsk.fusion.Design.cast(app.activeProduct)
            if not design:
                ui.messageBox('Open the design first, then try again.')
                return
            home = target if target and target.isValid else design.rootComponent
            units = adsk.fusion.MeshUnits.MillimeterMeshUnit
            if design.designType == adsk.fusion.DesignTypes.ParametricDesignType:
                base = home.features.baseFeatures.add()
                base.startEdit()
                try:
                    made = home.meshBodies.add(path, units, base)
                finally:
                    base.finishEdit()
            else:
                made = home.meshBodies.add(path, units)
            if made and made.count:
                made.item(0).name = incoming_name
            palette = ui.palettes.itemById(PALETTE)
            if palette:
                palette.sendInfoToHTML('note', 'Added to Fusion as a mesh body.' if made and made.count else 'Fusion could not add the model.')
        except Exception:
            fail()
        finally:
            if path and os.path.exists(path):
                os.remove(path)


def run(context):
    try:
        for name, handler in ((SEND, Send()), (INSERT, Insert())):
            app.unregisterCustomEvent(name)
            event = app.registerCustomEvent(name)
            event.add(handler)
            events.append(event)
            handlers.append(handler)
        old = ui.commandDefinitions.itemById(COMMAND)
        if old:
            old.deleteMe()
        button = ui.commandDefinitions.addButtonDefinition(COMMAND, 'Check strength', 'See where this part will break when it is 3D printed.')
        handler = Created()
        button.commandCreated.add(handler)
        handlers.append(handler)
        for panel in PANELS:
            ui.allToolbarPanels.itemById(panel).controls.addCommand(button)
    except Exception:
        fail()


def stop(context):
    try:
        palette = ui.palettes.itemById(PALETTE)
        if palette:
            palette.deleteMe()
        for panel in PANELS:
            control = ui.allToolbarPanels.itemById(panel).controls.itemById(COMMAND)
            if control:
                control.deleteMe()
        button = ui.commandDefinitions.itemById(COMMAND)
        if button:
            button.deleteMe()
        for name in (SEND, INSERT):
            app.unregisterCustomEvent(name)
        handlers.clear()
        events.clear()
    except Exception:
        fail()
