"""Founding Believer reveal (concept, 1080x1920 @ 30 fps, 200 frames ≈ 6.7 s).

  1–20     a sealed NEXT "Founding Edition" foil pack drops out of the dark
  34–63    it shakes harder and harder; the tear line along its top glows,
           sparks spit out of the seam
  64       RIP: the top tears off and spins away, light and sparks blast out
  64–93    the card shoots out face-down, spinning 1.5 turns, the pack falls away
  94       THE HIT: it lands face-front, spotlight snaps on, halo flares,
           sparks burst off the edges, the camera takes the impact
  94–200   the card floats: chrome-gold edge, holo foil face, light sweep,
           comets circling the rim, embers drifting past the lens

  blender-venv/bin/python fb_reveal.py -- --assets DIR [--preview|--gpu] [--frames a-b|--list ...] [--out DIR]
DIR holds fb-face.png and fb-back.png (fb_card.py).
"""
import math, os, random, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from next3d import *
from mathutils import Vector

random.seed(74)
END = 200
sc = init(END, samples=48, gpu_samples=160)
if arg('--pct'): sc.render.resolution_percentage = int(arg('--pct'))          # e.g. 67 -> 720x1280 for a CPU render
if arg('--samples') and not GPU: sc.cycles.samples = int(arg('--samples'))
S = lambda name: os.path.join(ASSETS, name)
RIP, HIT = 64, 94
FONT_BLACK = os.path.join(HERE, 'fonts', 'Inter-Black.ttf')
FONT_XB = os.path.join(HERE, 'fonts', 'Inter-ExtraBold.ttf')
GOLD = (1.0, 0.62, 0.22)

def keyed(socket, pairs):
    for f, v in pairs:
        socket.default_value = v; socket.keyframe_insert('default_value', frame=f)

def keyed_energy(light_obj, pairs):
    for f, v in pairs:
        light_obj.data.energy = v; light_obj.data.keyframe_insert('energy', frame=f)

# ================================================================ the card
face_img = load_image(S('fb-face.png')); back_img = load_image(S('fb-back.png'))
CW = 0.9; CH = CW * face_img.size[1] / face_img.size[0]
root = link(bpy.data.objects.new('CardRoot', None))
tilt = link(bpy.data.objects.new('CardTilt', None)); tilt.parent = root; tilt.rotation_euler = (math.radians(90), 0, 0)
gold_edge = principled('Chrome', (0.93, 0.9, 0.87), metallic=1.0, rough=0.11, aniso=0.4)   # the commercial's card edge
THK, BEV = 0.012, 0.008
body = rounded_slab('CardBody', CW + 0.02, CH + 0.02, 0.06, depth=THK, bevel=BEV, mat=gold_edge); body.parent = tilt
body.data.bevel_resolution = 6

def holo_face(name, img, holo=0.03, glow_keys=()):
    """Printed face with a lacquer coat and a holographic foil that shifts as the card turns."""
    m = bpy.data.materials.new(name); m.use_nodes = True
    fn = m.node_tree; fb = fn.nodes['Principled BSDF']
    tc = fn.nodes.new('ShaderNodeTexCoord'); tex = fn.nodes.new('ShaderNodeTexImage'); tex.image = img; tex.extension = 'CLIP'; tex.interpolation = 'Cubic'
    fn.links.new(tc.outputs['UV'], tex.inputs['Vector'])
    lw = fn.nodes.new('ShaderNodeLayerWeight'); lw.inputs['Blend'].default_value = 0.45
    nz = fn.nodes.new('ShaderNodeTexNoise'); nz.noise_dimensions = '4D'; nz.inputs['Scale'].default_value = 2.2; nz.inputs['Detail'].default_value = 1.0
    fn.links.new(tc.outputs['UV'], nz.inputs['Vector'])
    keyed(nz.inputs['W'], ((1, 0.0), (END, 1.8)))
    add = fn.nodes.new('ShaderNodeMath'); add.operation = 'ADD'
    fn.links.new(lw.outputs['Facing'], add.inputs[0]); fn.links.new(nz.outputs['Fac'], add.inputs[1])
    fr = fn.nodes.new('ShaderNodeMath'); fr.operation = 'FRACT'; fn.links.new(add.outputs[0], fr.inputs[0])
    ramp = fn.nodes.new('ShaderNodeValToRGB'); el = ramp.color_ramp.elements
    el[0].position, el[0].color = 0.0, (1.0, 0.35, 0.25, 1); el[1].position, el[1].color = 1.0, (1.0, 0.35, 0.25, 1)
    for pos, col in ((0.2, (1.0, 0.8, 0.3, 1)), (0.4, (0.45, 1.0, 0.6, 1)), (0.6, (0.35, 0.7, 1.0, 1)), (0.8, (0.85, 0.45, 1.0, 1))):
        e_ = el.new(pos); e_.color = col
    fn.links.new(fr.outputs[0], ramp.inputs['Fac'])
    # diagonal foil bands that slide as the card turns
    bn = fn.nodes.new('ShaderNodeTexNoise'); bn.noise_dimensions = '4D'; bn.inputs['Scale'].default_value = 1.6; bn.inputs['Detail'].default_value = 0.0
    mp = fn.nodes.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value = (1.0, 0.18, 1.0); mp.inputs['Rotation'].default_value = (0, 0, math.radians(32))
    fn.links.new(tc.outputs['UV'], mp.inputs['Vector']); fn.links.new(mp.outputs['Vector'], bn.inputs['Vector']); fn.links.new(lw.outputs['Facing'], bn.inputs['W'])
    band = fn.nodes.new('ShaderNodeMapRange'); band.inputs['From Min'].default_value = 0.56; band.inputs['From Max'].default_value = 0.72
    fn.links.new(bn.outputs['Fac'], band.inputs['Value'])
    amt = fn.nodes.new('ShaderNodeMath'); amt.operation = 'MULTIPLY'; amt.inputs[1].default_value = holo
    fn.links.new(band.outputs['Result'], amt.inputs[0])
    mix = fn.nodes.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'ADD'
    fn.links.new(amt.outputs[0], sock(mix.inputs, 'Factor', 'VALUE'))
    fn.links.new(tex.outputs['Color'], sock(mix.inputs, 'A', 'RGBA')); fn.links.new(ramp.outputs['Color'], sock(mix.inputs, 'B', 'RGBA'))
    fn.links.new(sock(mix.outputs, 'Result', 'RGBA'), fb.inputs['Emission Color'])
    fb.inputs['Base Color'].default_value = (0, 0, 0, 1)
    fb.inputs['Roughness'].default_value = 0.05
    fb.inputs['Coat Weight'].default_value = 1.0; fb.inputs['Coat Roughness'].default_value = 0.02
    keyed(fb.inputs['Emission Strength'], glow_keys or ((1, 0.55),))
    return m

face_m = holo_face('CardFace', face_img, 0.022, ((1, 0.3), (HIT - 1, 0.4), (HIT, 1.35), (HIT + 10, 1.0), (END, 1.0)))
back_m = holo_face('CardBackFace', back_img, 0.02, ((1, 0.9),))
face = rounded_mesh('CardFace', CW, CH, 0.05, mat=face_m); face.parent = tilt; face.location.z = THK + BEV + 0.0012
back = rounded_mesh('CardBack', CW, CH, 0.05, mat=back_m); back.parent = tilt; back.location.z = -(THK + BEV + 0.0012); back.rotation_euler.y = math.pi

# Inside the pack until the rip, then out face-down, spinning 1.5 turns onto its face on the hit, then floating.
PACK_Z = -0.12
keys(root, 'location', [(RIP - 1, (0, 0.02, PACK_Z + 0.1)), (RIP + 10, (0, -0.05, 0.55)), (HIT, (0, 0, 0.12)), (130, (0, 0, 0.16)), (165, (0, 0, 0.1)), (END, (0, 0, 0.14))])
keys(root, 'rotation_euler', [(RIP - 1, (0, 0, math.radians(900))), (RIP + 10, (math.radians(-14), 0, math.radians(610))),
                              (HIT, (0, 0, math.radians(-3))), (130, (math.radians(4), math.radians(1), math.radians(-11))),
                              (165, (math.radians(-2.5), math.radians(-0.8), math.radians(8))), (END, (math.radians(3), 0, math.radians(-5)))])
keys(root, 'scale', [(RIP - 1, (0.9, 0.9, 0.9)), (HIT - 1, (0.98, 0.98, 0.98)), (HIT + 1, (1.045, 1.045, 1.045)), (HIT + 8, (1, 1, 1))])
for fc in iter_fcurves(root.animation_data.action):
    for kp in fc.keyframe_points:
        if round(kp.co.x) == RIP - 1: kp.interpolation = 'EXPO'; kp.easing = 'EASE_OUT'
        if round(kp.co.x) == RIP + 10: kp.interpolation = 'CUBIC'; kp.easing = 'EASE_IN_OUT'
for ob in (root,):
    pass
for o in (body, face, back): visible(o, [(RIP - 1, END)])

# ================================================================ the pack
PW, PH, PT = 1.08, 1.66, 0.05
TOP_H = 0.27
SEAM_Z = PH / 2 - TOP_H            # in pack space (pack faces the camera, Z is up after the tilt)
pack = link(bpy.data.objects.new('Pack', None))
ptilt = link(bpy.data.objects.new('PackTilt', None)); ptilt.parent = pack; ptilt.rotation_euler = (math.radians(90), 0, 0)

foil = bpy.data.materials.new('Foil'); foil.use_nodes = True
fnt = foil.node_tree; fbd = fnt.nodes['Principled BSDF']
ftc = fnt.nodes.new('ShaderNodeTexCoord')
grad = fnt.nodes.new('ShaderNodeTexGradient'); gmap = fnt.nodes.new('ShaderNodeMapping'); gmap.inputs['Rotation'].default_value = (0, 0, math.radians(58))
gmap.inputs['Scale'].default_value = (0.9, 0.9, 0.9)
fnt.links.new(ftc.outputs['Object'], gmap.inputs['Vector']); fnt.links.new(gmap.outputs['Vector'], grad.inputs['Vector'])
wav = fnt.nodes.new('ShaderNodeMath'); wav.operation = 'SINE'
mul = fnt.nodes.new('ShaderNodeMath'); mul.operation = 'MULTIPLY'; mul.inputs[1].default_value = 9.0
fnt.links.new(grad.outputs['Fac'], mul.inputs[0]); fnt.links.new(mul.outputs[0], wav.inputs[0])
cr = fnt.nodes.new('ShaderNodeValToRGB'); ce = cr.color_ramp.elements
ce[0].position, ce[0].color = 0.0, (0.75, 0.2, 0.06, 1); ce[1].position, ce[1].color = 1.0, (1.0, 0.78, 0.42, 1)
e_ = ce.new(0.5); e_.color = (0.95, 0.32, 0.08, 1)
fnt.links.new(wav.outputs[0], cr.inputs['Fac']); fnt.links.new(cr.outputs['Color'], fbd.inputs['Base Color'])
fbd.inputs['Metallic'].default_value = 1.0; fbd.inputs['Roughness'].default_value = 0.26; fbd.inputs['Anisotropic'].default_value = 0.35
# crinkles
cn = fnt.nodes.new('ShaderNodeTexVoronoi'); cn.inputs['Scale'].default_value = 7.0
cn2 = fnt.nodes.new('ShaderNodeTexNoise'); cn2.inputs['Scale'].default_value = 9.0; cn2.inputs['Detail'].default_value = 6.0
bm1 = fnt.nodes.new('ShaderNodeBump'); bm1.inputs['Strength'].default_value = 0.07; bm1.inputs['Distance'].default_value = 0.02
bm2 = fnt.nodes.new('ShaderNodeBump'); bm2.inputs['Strength'].default_value = 0.12; bm2.inputs['Distance'].default_value = 0.01
fnt.links.new(ftc.outputs['Object'], cn.inputs['Vector']); fnt.links.new(ftc.outputs['Object'], cn2.inputs['Vector'])
fnt.links.new(cn.outputs['Distance'], bm1.inputs['Height']); fnt.links.new(cn2.outputs['Fac'], bm2.inputs['Height'])
fnt.links.new(bm1.outputs['Normal'], bm2.inputs['Normal']); fnt.links.new(bm2.outputs['Normal'], fbd.inputs['Normal'])

pbody = rounded_slab('PackBody', PW, PH - TOP_H, 0.04, depth=PT, bevel=0.012, mat=foil); pbody.parent = ptilt
pbody.location = (0, -TOP_H / 2, 0)
ptop = rounded_slab('PackTop', PW, TOP_H - 0.01, 0.04, depth=PT, bevel=0.012, mat=foil); ptop.parent = ptilt
ptop.location = (0, PH / 2 - TOP_H / 2, 0)
# crimped ends: ridged strips at the top and bottom
for nm, yy in (('CrimpTop', PH / 2 - 0.04), ('CrimpBot', -PH / 2 + 0.04)):
    for i in range(14):
        bpy.ops.mesh.primitive_cylinder_add(radius=0.006, depth=PW - 0.06, location=(0, yy - 0.006 * i * 0.9, PT + 0.004), rotation=(0, math.radians(90), 0))
        c = bpy.context.active_object; c.data.materials.append(foil); c.parent = ptop if nm == 'CrimpTop' else pbody
        c.location = (0, (0.11 - 0.006 * i * 1.0) if nm == 'CrimpTop' else (-(PH - TOP_H) / 2 + 0.03 + 0.006 * i), PT + 0.012)
# ink: the wordmark, the dot, the edition line (real 3D type on the foil)
ink = principled('Ink', PAPER, rough=0.3, coat=0.6)
word = text_obj('NEXT', FONT_BLACK, 0.33, ink, extrude=0.004, align='CENTER'); word.parent = pbody
word.location = (-0.04, 0.12, PT + 0.014)
dot_m, dot_e = emissive('PackDot', EMBER, 6.0)
bpy.ops.mesh.primitive_uv_sphere_add(radius=0.032, segments=32, ring_count=16)
pdot = bpy.context.active_object; pdot.data.materials.append(dot_m); pdot.parent = pbody; pdot.location = (0.43, 0.095, PT + 0.045); bpy.ops.object.shade_smooth()
ed = text_obj('FOUNDING EDITION', FONT_XB, 0.062, ink, extrude=0.002, align='CENTER'); ed.parent = pbody; ed.location = (0, -0.08, PT + 0.014)
ed.data.space_character = 1.35
one = text_obj('1 CARD  ·  NO. 2', FONT_XB, 0.045, ink, extrude=0.002, align='CENTER'); one.parent = pbody; one.location = (0, -0.6, PT + 0.014)
one.data.space_character = 1.3

# the tear line: glows hotter as the pack shakes, then blows open
seam_m, seam_e = glow_material('SeamM', (1.0, 0.78, 0.42), 0.0)
keyed(seam_e.inputs['Strength'], ((30, 0.0), (40, 3.0), (RIP - 6, 26.0), (RIP - 1, 60.0), (RIP, 160.0), (RIP + 4, 40.0), (RIP + 14, 0.0)))
bpy.ops.mesh.primitive_cube_add(size=1)
seam = bpy.context.active_object; seam.scale = (PW / 2 + 0.004, 0.007, PT + 0.016); seam.data.materials.append(seam_m)
seam.parent = ptilt; seam.location = (0, SEAM_Z - TOP_H / 2 + TOP_H / 2, 0)
seam.location = (0, PH / 2 - TOP_H, 0)
# light pouring out of the opening once it rips
pour_m, pour_e = glow_material('PourM', (1.0, 0.82, 0.55), 0.0)
keyed(pour_e.inputs['Strength'], ((RIP - 1, 0.0), (RIP, 70.0), (RIP + 8, 22.0), (RIP + 22, 0.0)))
pour = rounded_mesh('Pour', PW * 0.92, 0.09, 0.04, mat=pour_m); pour.parent = ptilt
pour.location = (0, PH / 2 - TOP_H + 0.01, 0); pour.rotation_euler = (math.radians(-90), 0, 0)
visible(pour, [(RIP, RIP + 24)])

# drop in → hover → shake → rip → fall away
keys(pack, 'location', [(1, (0.1, 0.4, 2.9)), (20, (0, 0, PACK_Z - 0.02)), (26, (0, 0, PACK_Z + 0.015)), (34, (0, 0, PACK_Z)),
                        (RIP, (0, 0, PACK_Z)), (RIP + 6, (0, 0.05, PACK_Z - 0.18)), (RIP + 26, (0.15, 0.6, PACK_Z - 3.2))])
keys(pack, 'rotation_euler', [(1, (math.radians(-28), math.radians(14), math.radians(-30))), (20, (math.radians(3), 0, math.radians(2))),
                              (34, (0, 0, 0)), (RIP, (0, 0, 0)), (RIP + 26, (math.radians(35), math.radians(-20), math.radians(18)))])
for fc in iter_fcurves(pack.animation_data.action):
    for kp in fc.keyframe_points:
        if round(kp.co.x) == 1: kp.interpolation = 'BACK'; kp.easing = 'EASE_OUT'
        if round(kp.co.x) == RIP + 6: kp.interpolation = 'QUAD'; kp.easing = 'EASE_IN'
# the shake lives on the tilt node so it adds to the pack's motion
shake = []
for f in range(34, RIP):
    k = ((f - 34) / (RIP - 34)) ** 1.6
    amp = math.radians(0.6 + 6.5 * k)
    shake.append((f, (math.radians(90) + random.uniform(-amp, amp) * 0.5, random.uniform(-amp, amp), random.uniform(-amp, amp) * 0.8)))
keys(ptilt, 'rotation_euler', [(33, (math.radians(90), 0, 0))] + shake + [(RIP, (math.radians(90), 0, 0))], interp='LINEAR')
# the top tears off and spins away
keys(ptop, 'location', [(RIP - 1, (0, PH / 2 - TOP_H / 2, 0)), (RIP + 16, (1.4, PH / 2 + 1.5, -0.6))])
keys(ptop, 'rotation_euler', [(RIP - 1, (0, 0, 0)), (RIP + 16, (math.radians(70), math.radians(-40), math.radians(-160)))])
for fc in iter_fcurves(ptop.animation_data.action):
    for kp in fc.keyframe_points: kp.interpolation = 'CUBIC'; kp.easing = 'EASE_OUT'
for o in (ptop, seam): visible(o, [(1, RIP + 18)])
for o in [pbody, word, pdot, ed, one] + [c for c in pbody.children]: visible(o, [(1, RIP + 30)])
visible(ptop, [(1, RIP + 18)])

# ================================================================ rim energy, halo, glow (after the hit)
def rim_curve(name, strength_keys, mat_color=EMBER_HOT, radius=0.0045):
    c = bpy.data.curves.new(name, 'CURVE'); c.dimensions = '3D'; sp = c.splines.new('POLY')
    pts = rounded_rect_points(CW + 0.05, CH + 0.05, 0.08, 12); sp.points.add(len(pts))
    for i, (x, y) in enumerate(pts + pts[:1]): sp.points[i].co = (x, y, 0, 1)
    c.bevel_depth = radius; c.bevel_resolution = 3
    c.bevel_factor_mapping_start = c.bevel_factor_mapping_end = 'SPLINE'
    m, e = glow_material(name + 'M', mat_color, 0.0)
    ob = link(bpy.data.objects.new(name, c)); ob.data.materials.append(m); ob.parent = tilt
    keyed(e.inputs['Strength'], strength_keys)
    return ob, c
for k in range(2):
    comet, cc = rim_curve(f'Comet{k}', [(HIT, 0.0), (HIT + 6, 22.0), (END - 4, 22.0), (END, 10.0)], (1.0, 0.62, 0.3), 0.007)
    cc.bevel_factor_start = 0.0; cc.keyframe_insert('bevel_factor_start', frame=HIT)
    cc.bevel_factor_end = 0.1; cc.keyframe_insert('bevel_factor_end', frame=HIT)
    cc.bevel_factor_start = 0.86; cc.keyframe_insert('bevel_factor_start', frame=END)
    cc.bevel_factor_end = 0.96; cc.keyframe_insert('bevel_factor_end', frame=END)
    set_interp(cc, 'LINEAR')
    comet.rotation_euler.z = math.pi * k
    visible(comet, [(HIT, END)])
bpy.ops.mesh.primitive_torus_add(major_radius=0.62, minor_radius=0.009, major_segments=128, minor_segments=8)
halo = bpy.context.active_object; halo.rotation_euler = (math.radians(90), 0, 0); halo.location = (0, 0.7, 0.14)
hm, he = glow_material('HaloM', EMBER_HOT, 0.0); halo.data.materials.append(hm)
for f, s_, st in ((HIT - 1, 0.7, 0.0), (HIT, 0.85, 16.0), (HIT + 14, 1.2, 3.0), (END, 1.32, 2.0)):
    halo.scale = (s_, s_, s_); halo.keyframe_insert('scale', frame=f)
    he.inputs['Strength'].default_value = st; he.inputs['Strength'].keyframe_insert('default_value', frame=f)
visible(halo, [(HIT - 1, END)])
disc = rounded_mesh('HaloDisc', 3.6, 3.6, 1.79)
dm = bpy.data.materials.new('HaloDiscM'); dm.use_nodes = True; dn = dm.node_tree; dn.nodes.clear()
dtc = dn.nodes.new('ShaderNodeTexCoord'); dgr = dn.nodes.new('ShaderNodeTexGradient'); dgr.gradient_type = 'SPHERICAL'
dmp = dn.nodes.new('ShaderNodeMapping'); dmp.inputs['Scale'].default_value = (0.6, 0.6, 0.6)
dpw = dn.nodes.new('ShaderNodeMath'); dpw.operation = 'POWER'; dpw.inputs[1].default_value = 2.5
dmu = dn.nodes.new('ShaderNodeMath'); dmu.operation = 'MULTIPLY'
keyed(dmu.inputs[1], ((1, 0.0), (RIP - 1, 0.04), (RIP, 0.7), (RIP + 12, 0.12), (HIT - 1, 0.12), (HIT, 1.0), (HIT + 14, 0.34), (END, 0.3)))
dem = dn.nodes.new('ShaderNodeEmission'); dem.inputs['Color'].default_value = (*EMBER, 1); dout = dn.nodes.new('ShaderNodeOutputMaterial')
dn.links.new(dtc.outputs['Object'], dmp.inputs['Vector']); dn.links.new(dmp.outputs['Vector'], dgr.inputs['Vector'])
dn.links.new(dgr.outputs['Fac'], dpw.inputs[0]); dn.links.new(dpw.outputs[0], dmu.inputs[0]); dn.links.new(dmu.outputs[0], dem.inputs['Strength'])
dn.links.new(dem.outputs[0], dout.inputs['Surface']); disc.data.materials.append(dm)
disc.rotation_euler = (math.radians(90), 0, 0); disc.location = (0, 1.3, 0.1)

# ================================================================ particles
def seam_points(n, frame):
    sc.frame_set(frame); bpy.context.view_layer.update()
    mw = seam.matrix_world
    return [mw @ Vector((random.uniform(-1, 1), random.uniform(-1, 1), random.uniform(-1, 1))) for _ in range(n)]
def card_edge_points(n, frame):
    sc.frame_set(frame); bpy.context.view_layer.update()
    mw = face.matrix_world; out = []
    for _ in range(n):
        u, sign = random.random(), random.choice((-1, 1))
        p = Vector(((u - 0.5) * CW, sign * CH / 2, 0)) if random.random() < 0.45 else Vector((sign * CW / 2, (u - 0.5) * CH, 0))
        out.append(mw @ p)
    return out
# sparks spitting out of the seam while it shakes
sp_ = seam_points(500, 50)
particles('SeamSpit', sp_, [p + Vector((random.uniform(-0.5, 0.5), -random.uniform(0.1, 0.6), random.uniform(0.05, 0.5))) for p in sp_],
          [Vector((0, 0, 0.05)) for _ in sp_], [44 + random.uniform(0, RIP - 48) for _ in sp_], 44, settle=8,
          base=0.0012, fly=0.0022, noise_amp=0.15, appear=44, vanish=(RIP + 2, RIP + 10), glow=0.5)
# the rip: a blast out of the opening
bl = seam_points(2600, RIP)
particles('RipBlast', bl, [p + Vector((random.gauss(0, 0.9), -random.uniform(0.0, 1.2), random.uniform(0.2, 2.0))) for p in bl],
          [Vector((random.gauss(0, 0.2), 0, 0.15)) for _ in bl], [RIP + random.uniform(0, 5) for _ in bl], RIP, settle=16,
          base=0.0018, fly=0.0036, noise_amp=0.3, appear=RIP, vanish=(RIP + 18, RIP + 36), glow=0.55)
# the hit: sparks thrown off the card's edges
eh = card_edge_points(1150, HIT)
c0 = face.matrix_world.translation.copy()
particles('HitSparks', eh, [p + (p - c0).normalized() * random.uniform(0.4, 1.5) + Vector((0, -random.uniform(0, 0.7), 0)) for p in eh],
          [Vector((0, 0, 0.08)) for _ in eh], [HIT + random.uniform(0, 4) for _ in eh], HIT, settle=12,
          base=0.0018, fly=0.0034, noise_amp=0.2, appear=HIT, vanish=(HIT + 18, HIT + 36), glow=0.5)
# embers drifting the whole time (some between the lens and the card)
amb = [Vector((random.uniform(-2.2, 2.2), random.uniform(-2.4, 2.4), random.uniform(-1.6, 1.4))) for _ in range(700)]
particles('Drift', amb, [a_ + Vector((random.uniform(-0.1, 0.1), 0, random.uniform(0.5, 0.9))) for a_ in amb], [Vector((0, 0, 0))] * len(amb),
          [END] * len(amb), 1, settle=10, base=0.0021, fly=0.0, noise_amp=0.25, appear=1, glow=0.3)

# ================================================================ set & light
fl = floor(-1.25, grid=0.07)
fl.data.materials[0].node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = 0.08
bg = rounded_mesh('Back', 30, 30, 1)
gm = bpy.data.materials.new('BackM'); gm.use_nodes = True; gn = gm.node_tree; gn.nodes.clear()
gtc = gn.nodes.new('ShaderNodeTexCoord'); ggr = gn.nodes.new('ShaderNodeTexGradient'); ggr.gradient_type = 'SPHERICAL'
gmp = gn.nodes.new('ShaderNodeMapping'); gmp.inputs['Scale'].default_value = (0.2, 0.2, 0.2)
gem = gn.nodes.new('ShaderNodeEmission'); gem.inputs['Color'].default_value = (*EMBER, 1)
gpw = gn.nodes.new('ShaderNodeMath'); gpw.operation = 'POWER'; gpw.inputs[1].default_value = 3.0
gmu = gn.nodes.new('ShaderNodeMath'); gmu.operation = 'MULTIPLY'
keyed(gmu.inputs[1], ((1, 0.02), (RIP - 1, 0.03), (RIP, 0.12), (RIP + 10, 0.05), (HIT, 0.1), (END, 0.09)))
go = gn.nodes.new('ShaderNodeOutputMaterial')
gn.links.new(gtc.outputs['Object'], gmp.inputs['Vector']); gn.links.new(gmp.outputs['Vector'], ggr.inputs['Vector'])
gn.links.new(ggr.outputs['Fac'], gpw.inputs[0]); gn.links.new(gpw.outputs[0], gmu.inputs[0]); gn.links.new(gmu.outputs[0], gem.inputs['Strength'])
gn.links.new(gem.outputs[0], go.inputs['Surface'])
bg.data.materials.append(gm); bg.location = (0, 8, 0.4); bg.rotation_euler = (math.radians(90), 0, 0)

# the pack: a warm key and two rims that catch the foil's crinkles
pkey = look_light('PackKey', (1.2, -2.6, 1.6), (0, 0, PACK_Z), 2.4, 0.0, color=(1.0, 0.9, 0.8), size_y=1.2)
keyed_energy(pkey, [(1, 170.0), (RIP, 190.0), (RIP + 14, 0.0)])
# big soft panels the foil can reflect (a metal surface is only as bright as what it mirrors)
for nm, loc, e_ in (('FoilL', (-2.2, -2.2, 0.4), 95.0), ('FoilTop', (0.2, -1.6, 2.6), 75.0)):
    fp = look_light(nm, loc, (0, 0, PACK_Z), 2.6, 0.0, color=(1.0, 0.86, 0.7), size_y=1.4)
    fp.visible_camera = False
    keyed_energy(fp, [(1, e_), (RIP + 4, e_), (RIP + 16, 0.0)])
rimL = look_light('RimL', (-1.9, 0.9, 0.6), (0, 0, 0), 0.15, 0.0, color=EMBER, size_y=3.0)
rimR = look_light('RimR', (1.9, 0.9, -0.2), (0, 0, 0), 0.15, 0.0, color=(1.0, 0.78, 0.55), size_y=3.0)
for l in (rimL, rimR):
    keyed_energy(l, [(1, 40.0), (RIP - 1, 70.0), (RIP, 260.0), (RIP + 12, 90.0), (HIT - 1, 90.0), (HIT, 280.0), (HIT + 12, 160.0), (END, 150.0)])
# the light inside the pack: leaks as it shakes, floods out on the rip
inner = bpy.data.lights.new('Inner', 'POINT'); inner.color = (1.0, 0.78, 0.5); inner.shadow_soft_size = 0.2
inn = link(bpy.data.objects.new('Inner', inner)); inn.parent = pack; inn.location = (0, 0.0, PH / 2 - TOP_H + 0.05)
keyed_energy(inn, [(30, 0.0), (RIP - 1, 40.0), (RIP, 900.0), (RIP + 10, 200.0), (RIP + 24, 0.0)])
spot_d = bpy.data.lights.new('Spot', 'SPOT'); spot_d.spot_size = math.radians(34); spot_d.spot_blend = 0.35; spot_d.shadow_soft_size = 0.15
spot = link(bpy.data.objects.new('Spot', spot_d)); spot.location = (0.25, -0.7, 3.4)
spot.rotation_euler = (Vector((0, 0, 0.12)) - spot.location).to_track_quat('-Z', 'Y').to_euler()
keyed_energy(spot, [(1, 0.0), (HIT - 1, 0.0), (HIT, 2800.0), (HIT + 12, 1400.0), (END, 1400.0)])
sweep = look_light('Sweep', (-2.6, -2.0, 0.9), (0, 0, 0), 0.45, 0.0, size_y=2.6)
keyed_energy(sweep, [(118, 0.0), (128, 3.4), (172, 3.4), (182, 0.0)])
keys(sweep, 'location', [(118, (-2.6, -2.0, 0.9)), (182, (2.6, -2.0, 0.9))], interp='SINE', easing='EASE_IN_OUT')
for nm, loc, e_ in (('SoftL', (-1.7, -2.3, 0.7), 80.0), ('SoftR', (1.8, -1.9, -0.2), 60.0)):
    sb = look_light(nm, loc, (0, 0, 0), 0.3, 0.0, color=(1.0, 0.93, 0.86), size_y=3.2)
    sb.visible_camera = False
    keyed_energy(sb, [(RIP, 0.0), (RIP + 10, e_ * 0.5), (HIT - 1, e_ * 0.5), (HIT, e_), (END, e_)])

# ================================================================ camera
cam = Camera(lens=40, fstop=2.8)
cam.key(1, (0.3, -5.4, 0.3), (0, 0, 0.1), (0, 0, PACK_Z))
cam.key(34, (0.12, -4.6, 0.02), (0, 0, PACK_Z), (0, 0, PACK_Z))
cam.key(RIP - 1, (0.05, -4.05, 0.0), (0, 0, PACK_Z + 0.05), (0, 0, PACK_Z))
cam.key(RIP + 10, (0.0, -4.7, 0.25), (0, 0, 0.35), (0, -0.05, 0.5))
cam.key(HIT, (0.08, -4.5, 0.12), (0, 0, 0.12), (0, 0, 0.12))
cam.key(END, (-0.16, -4.15, 0.0), (0, 0, -0.06), (0, 0, 0.14))
cam.smooth()
def lerp(a_, b_, t): return a_ + (b_ - a_) * t
for f, (dx, dz) in ((HIT + 1, (0.018, -0.014)), (HIT + 3, (-0.012, 0.01)), (HIT + 5, (0.006, -0.005)), (HIT + 7, (-0.002, 0.002))):
    base_z = 0.12
    cam.target.location = (dx, 0, base_z + dz); cam.target.keyframe_insert('location', frame=f)
cam.bind(1)
render(os.path.join(HERE, 'frames_fb_reveal'))
