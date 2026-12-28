# Builds the mascot with MPFB (MakeHuman for Blender) and exports a GLB.
import bpy, sys, os, json
from bl_ext.user_default.mpfb.services.humanservice import HumanService
from bl_ext.user_default.mpfb.services.targetservice import TargetService
from bl_ext.user_default.mpfb.services.faceservice import FaceService
from bl_ext.user_default.mpfb.services.exportservice import ExportService

out = sys.argv[sys.argv.index("--") + 1]
cfg_path = sys.argv[sys.argv.index("--") + 2]
cfg = json.load(open(cfg_path))
# Texture paths in the config are relative to the config file.
for _k in ("suit_texture", "skin_texture", "eye_texture"):
    if cfg.get(_k) and not os.path.isabs(cfg[_k]):
        cfg[_k] = os.path.join(os.path.dirname(os.path.abspath(cfg_path)), cfg[_k])

for o in list(bpy.data.objects):
    bpy.data.objects.remove(o, do_unlink=True)

info = HumanService._create_default_human_info_dict()
info["phenotype"].update(cfg["phenotype"])
info.update({k: cfg[k] for k in ["eyes", "eyebrows", "eyelashes", "teeth", "tongue", "hair", "clothes", "skin_mhmat", "rig"]})
info["skin_material_type"] = "MAKESKIN"
info["eyes_material_type"] = "MAKESKIN"
info["targets"] = [{"target": t, "value": v} for t, v in cfg["targets"].items()]
settings = HumanService.get_default_deserialization_settings()
settings["subdiv_levels"] = 0
basemesh = HumanService.deserialize_from_dict(info, settings)
print("BASEMESH", basemesh.name, len(basemesh.data.vertices))

# Caricature: push chosen features past their normal range before baking.
print("KEYS", [k.name for k in basemesh.data.shape_keys.key_blocks][:40] if basemesh.data.shape_keys else None)
for sk in (basemesh.data.shape_keys.key_blocks if basemesh.data.shape_keys else []):
    for sub, f in cfg.get("exaggerate", {}).items():
        if sub in sk.name:
            sk.slider_max = 10
            sk.value = sk.value * f
            print("EXAG", sk.name, sk.value)
# Bake the likeness into the mesh, then add only the face shapes the mascot uses.
TargetService.bake_targets(basemesh)
FaceService.load_targets(basemesh, load_microsoft_visemes=False, load_arkit_faceunits=True)
keep = set(cfg["face_keys"])
for sk in list(basemesh.data.shape_keys.key_blocks) if basemesh.data.shape_keys else []:
    nm = TargetService.shapekey_name_to_expression_name(sk.name) if hasattr(TargetService, "shapekey_name_to_expression_name") else sk.name
    print("SK", sk.name, nm)

# Drop the face shapes we don't use, and carry the rest onto eyelashes and brows so they blink too.
sks = basemesh.data.shape_keys.key_blocks
for sk in list(sks):
    if sk.name != "Basis" and sk.name not in keep:
        basemesh.shape_key_remove(sk)
FaceService.interpolate_targets(basemesh)


# ---- Cartoon warp: grow the eyes (sockets, lids, lashes and eyeballs together) ----
import mathutils, math
W_ = cfg.get("warp", {})
eyeball = [o for o in bpy.data.objects if o.type == "MESH" and "high-poly" in o.name]
if eyeball and W_.get("eye", 1) != 1:
    eo = eyeball[0]; ew = eo.matrix_world
    vs = [ew @ v.co for v in eo.data.vertices]
    cs = []
    for sgn in (1, -1):
        side = [v for v in vs if v.x * sgn > 0]
        cs.append(sum(side, mathutils.Vector()) / len(side))
    k, r0, r1 = W_["eye"], W_.get("r0", 0.017), W_.get("r1", 0.045)
    def warp(p):
        for c in cs:
            d = (p - c).length
            if d < r1:
                f = 1.0 if d <= r0 else 0.5 * (1 + math.cos(math.pi * (d - r0) / (r1 - r0)))
                return c + (p - c) * (1 + (k - 1) * f)
        return p
    for o in bpy.data.objects:
        if o.type != "MESH": continue
        mw = o.matrix_world; mi = mw.inverted()
        if o.data.shape_keys:
            for kb in o.data.shape_keys.key_blocks:
                for pt in kb.data:
                    pt.co = mi @ warp(mw @ pt.co)
        for v in o.data.vertices:
            v.co = mi @ warp(mw @ v.co)
    for o in bpy.data.objects:
        if o.type == "MESH" and o.data.has_custom_normals:
            bpy.context.view_layer.objects.active = o
            bpy.ops.mesh.customdata_custom_splitnormals_clear()
            print("CLEARED NORMALS", o.name)
    print("EYE WARP", k, [tuple(round(x, 3) for x in c) for c in cs])

# Black tie: swap in the recoloured suit texture.
for img in bpy.data.images:
    if "elegantsuit" in img.name.lower():
        img.filepath = cfg["suit_texture"]
        img.reload()
        print("SUIT TEX", img.name)

for img in bpy.data.images:
    print("IMG", img.name, img.filepath)
    if cfg.get("skin_texture") and "skinned_male_diffuse" in img.name:
        img.filepath = cfg["skin_texture"]
        img.reload()
    if "eye" in img.name.lower() and "lash" not in img.name.lower() and "brow" not in img.name.lower():
        img.filepath = cfg["eye_texture"]
        img.reload()

# Remove the necktie geometry from the suit (faces whose UVs sit in the tie's patch of the texture).
import bmesh
for o in bpy.data.objects:
    if o.type == "MESH" and "elegantsuit" in o.name:
        bm = bmesh.new(); bm.from_mesh(o.data)
        uv = bm.loops.layers.uv.active
        x0, x1, y0, y1 = 742 / 2048, 850 / 2048, 1 - 385 / 2048, 1 - 185 / 2048
        doomed = []
        for f in bm.faces:
            us = [l[uv].uv for l in f.loops]
            cu = sum(u.x for u in us) / len(us); cv = sum(u.y for u in us) / len(us)
            if cfg.get("delete_tie") and x0 < cu < x1 and y0 < cv < y1:
                doomed.append(f)
        print("TIE FACES", len(doomed))
        bmesh.ops.delete(bm, geom=doomed, context="FACES")
        bm.to_mesh(o.data); bm.free()

# Bake masks and remove helper geometry, keeping the shape keys.
ExportService.bake_modifiers_remove_helpers(basemesh, bake_masks=True, bake_subdiv=False, remove_helpers=True)

# Stylised hair: a thick, tousled shell grown from the scalp, in place of stock strand cards.
if cfg.get("custom_hair"):
    import bmesh, math, mathutils
    bpy.context.view_layer.objects.active = basemesh
    bpy.ops.object.select_all(action="DESELECT"); basemesh.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="DESELECT")
    basemesh.vertex_groups.active_index = basemesh.vertex_groups["scalp"].index
    bpy.ops.object.vertex_group_select()
    H = cfg["hair_shape"]
    for _ in range(H.get("grow", 0)):
        bpy.ops.mesh.select_more()
    bpy.ops.mesh.duplicate()
    bpy.ops.mesh.separate(type="SELECTED")
    bpy.ops.object.mode_set(mode="OBJECT")
    hair = [o for o in bpy.context.selected_objects if o != basemesh][0]
    hair.name = "Hair"
    hair.shape_key_clear()
    me = hair.data
    zs = [v.co.z for v in me.vertices]; ys = [v.co.y for v in me.vertices]
    zmin, zmax = min(zs), max(zs); ymin, ymax = min(ys), max(ys)
    noise = mathutils.noise
    me.calc_loop_triangles() if hasattr(me, "calc_loop_triangles") else None
    for v in me.vertices:
        top = (v.co.z - zmin) / (zmax - zmin)
        front = (ymax - v.co.y) / (ymax - ymin)  # MakeHuman faces -Y
        side = min(1.0, abs(v.co.x) / 0.08)
        t = H["base"] + H["top"] * top ** 1.5 + H["front"] * front * top - H["side"] * side * (1 - top)
        n = v.normal.copy()
        q = v.co * H["clump_scale"]
        t += H["clump"] * noise.noise(q) + H["fine"] * noise.noise(q * 3.1)
        lift = mathutils.Vector((0, -H["sweep"] * front * top, H["lift"] * top))
        v.co = v.co + n * max(0.002, t) + lift
    sol = hair.modifiers.new("Solidify", "SOLIDIFY"); sol.thickness = 0.006; sol.offset = -1
    sub = hair.modifiers.new("Subsurf", "SUBSURF"); sub.levels = 1; sub.render_levels = 1
    # keep the armature modifier last
    for m in list(hair.modifiers):
        if m.type == "ARMATURE":
            bpy.context.view_layer.objects.active = hair
            bpy.ops.object.modifier_move_to_index(modifier=m.name, index=len(hair.modifiers) - 1)
    bpy.context.view_layer.objects.active = hair
    for m in list(hair.modifiers):
        if m.type != "ARMATURE":
            bpy.ops.object.modifier_apply(modifier=m.name)
    bpy.ops.object.shade_smooth()
    mat = bpy.data.materials.new("Hair"); mat.diffuse_color = (0.05, 0.03, 0.02, 1)
    me.materials.clear(); me.materials.append(mat)
    print("HAIR", len(me.vertices))


# ---- Cartoon brows: thick sculpted brows on their own bones, in place of the strand cards ----
import mathutils, math, bmesh as _bm
rig = basemesh.parent
brow_card = [o for o in bpy.data.objects if o.type == "MESH" and "eyebrow" in o.name.lower()][0]
mw = brow_card.matrix_world
pts = [mw @ v.co for v in brow_card.data.vertices]
B = cfg.get("brows", {})
made = []
for side, sgn in (("L", 1), ("R", -1)):
    sp = [p for p in pts if p.x * sgn > 0]
    xs = sorted(p.x * sgn for p in sp); x0, x1 = xs[0], xs[-1]
    n = 9; cen = []
    for i in range(n):
        a = x0 + (x1 - x0) * i / (n - 1); w = (x1 - x0) / (n - 1)
        near = [p for p in sp if abs(p.x * sgn - a) <= w * 0.75] or sp
        y = sum(p.y for p in near) / len(near); z = sum(p.z for p in near) / len(near)
        tt = i / (n - 1)
        arch = B.get("arch", 0.004) * math.sin(math.pi * min(1, tt * 1.15)) - B.get("droop", 0.003) * tt ** 3
        cen.append(mathutils.Vector((a * sgn, y - B.get("forward", 0.002), z + B.get("lift", 0.0) + arch)))
    cd = bpy.data.curves.new("brow" + side, "CURVE"); cd.dimensions = "3D"
    spl = cd.splines.new("POLY"); spl.points.add(n - 1)
    for i, c in enumerate(cen):
        t = i / (n - 1)  # 0 inner .. 1 outer
        spl.points[i].co = (c.x, c.y, c.z, 1)
        spl.points[i].radius = (1 - 0.65 * t ** 1.3) * (0.6 + 0.4 * min(1, t * 4))
    cd.bevel_depth = B.get("thick", 0.0045); cd.bevel_resolution = 3; cd.use_fill_caps = True
    ob = bpy.data.objects.new("Brow" + side, cd); bpy.context.collection.objects.link(ob)
    bpy.context.view_layer.objects.active = ob; bpy.ops.object.select_all(action="DESELECT"); ob.select_set(True)
    bpy.ops.object.convert(target="MESH")
    ob = bpy.context.view_layer.objects.active
    # flatten front-to-back a little, like a painted-on brow
    c0 = sum((v.co for v in ob.data.vertices), mathutils.Vector()) / len(ob.data.vertices)
    for v in ob.data.vertices:
        v.co.y = c0.y + (v.co.y - c0.y) * B.get("flat", 0.55)
    bpy.ops.object.shade_smooth()
    made.append((side, ob, c0))
bpy.data.objects.remove(brow_card, do_unlink=True)
# bones for the brows, children of the head
bpy.context.view_layer.objects.active = rig; bpy.ops.object.select_all(action="DESELECT"); rig.select_set(True)
bpy.ops.object.mode_set(mode="EDIT")
eb = rig.data.edit_bones
for side, ob, c0 in made:
    b = eb.new("brow" + side); b.head = rig.matrix_world.inverted() @ c0; b.tail = b.head + mathutils.Vector((0, 0, 0.03)); b.parent = eb["head"]
bpy.ops.object.mode_set(mode="OBJECT")
bmat = bpy.data.materials.new("Brows"); bmat.diffuse_color = (0.06, 0.035, 0.02, 1)
for side, ob, c0 in made:
    ob.data.materials.append(bmat)
    vg = ob.vertex_groups.new(name="brow" + side); vg.add([v.index for v in ob.data.vertices], 1.0, "REPLACE")
    ob.parent = rig; ob.matrix_parent_inverse = rig.matrix_world.inverted()
    mod = ob.modifiers.new("Armature", "ARMATURE"); mod.object = rig
print("BROWS", [m[1].name for m in made])

# ---- Satin lapels: jacket faces near the front opening, above the button, get their own material ----
suit = [o for o in bpy.data.objects if o.type == "MESH" and "elegantsuit" in o.name][0]
L = cfg.get("lapel", {})
bm = _bm.new(); bm.from_mesh(suit.data); bm.faces.ensure_lookup_table()
uv = bm.loops.layers.uv.active
img = [i for i in bpy.data.images if "elegantsuit" in i.name.lower()][0]
W, Hh = img.size; px = list(img.pixels)
def lum(u, v):
    x = min(W - 1, max(0, int(u * W))); y = min(Hh - 1, max(0, int(v * Hh))); i = (y * W + x) * 4
    return px[i] + px[i + 1] + px[i + 2]
sat = bpy.data.materials.new("Satin"); sat.diffuse_color = (0.02, 0.02, 0.025, 1)
suit.data.materials.append(sat); si = len(suit.data.materials) - 1
cnt = 0
for f in bm.faces:
    c = suit.matrix_world @ f.calc_center_median()
    if not (L.get("zmin", 1.12) < c.z < L.get("zmax", 1.47) and c.y < L.get("ymax", -0.06)):
        continue
    us = [l[uv].uv for l in f.loops]
    lu = sum(lum(u.x, u.y) for u in us) / len(us)
    if lu > 1.2:  # the white shirt
        continue
    # inside a V that widens with height: |x| between the opening and the lapel's outer edge
    t = (c.z - L.get("zmin", 1.12)) / (L.get("zmax", 1.47) - L.get("zmin", 1.12))
    inner = L.get("open0", 0.0) + L.get("open1", 0.07) * t
    outer = inner + L.get("w0", 0.03) + L.get("w1", 0.06) * t
    if inner - 0.01 < abs(c.x) < outer:
        f.material_index = si; cnt += 1
bm.to_mesh(suit.data); bm.free()
print("LAPEL FACES", cnt)


# ---- Black tie extras: bow tie, shirt studs and a white pocket square, riding on the chest bone ----
def make_mat(name, rgb, rough=0.5, metal=0.0):
    m = bpy.data.materials.new(name); m.use_nodes = True; m.diffuse_color = (*rgb, 1)
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*rgb, 1)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    return m
X = cfg.get("extras", {})
if X.get("enabled", True):
    pose_bones = {b.name: b for b in rig.data.bones}
    chest_name = next(n for n in ("spine01", "spine02", "chest") if n in pose_bones)
    neck = rig.matrix_world @ pose_bones["neck01"].head_local
    cloth = [suit]
    cv = [(o.matrix_world @ v.co) for o in cloth for v in o.data.vertices]
    def front(x0, z0, r=0.012):
        ys = [p.y for p in cv if abs(p.x - x0) < r and abs(p.z - z0) < r]
        return min(ys) if ys else neck.y - 0.08
    parts = []
    def add(obj, mat):
        obj.data.materials.append(mat); parts.append(obj)
    satin_black = make_mat("BowTie", (0.012, 0.012, 0.014), 0.32)
    white = make_mat("PocketSquare", (0.92, 0.92, 0.9), 0.6)
    onyx = make_mat("Studs", (0.01, 0.01, 0.01), 0.15, 0.3)
    # Bow tie: a knot and two butterfly wings, just under the collar.
    bz = neck.z + X.get("bow_dz", -0.035)
    by = front(0, bz) - 0.004
    bw = X.get("bow_width", 0.028)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=1, location=(0, by, bz))
    k = bpy.context.object; k.scale = (bw * 0.35, bw * 0.3, bw * 0.38); add(k, satin_black)
    for sx in (-1, 1):
        bpy.ops.mesh.primitive_cone_add(vertices=16, radius1=bw * 0.75, radius2=bw * 0.18, depth=bw * 1.4,
                                        location=(sx * bw * 0.72, by + 0.002, bz), rotation=(0, -sx * 1.5708, 0))
        w = bpy.context.object; w.scale = (1, 0.38, 1)
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
        add(w, satin_black)
    # Studs down the shirt front.
    for i in range(X.get("studs", 3)):
        z = bz - 0.045 - i * X.get("stud_gap", 0.04)
        bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=6, radius=X.get("stud_r", 0.0045), location=(0, front(0, z, 0.008) - 0.001, z))
        add(bpy.context.object, onyx)
    # Pocket square: three folded peaks above the left breast pocket (the character's left is +x).
    px_, pz = X.get("pocket_x", 0.105), neck.z + X.get("pocket_dz", -0.2)
    py = front(px_, pz, 0.02) + 0.002
    for j, (dx, h) in enumerate(((-0.016, 0.03), (0, 0.04), (0.016, 0.028))):
        bpy.ops.mesh.primitive_cone_add(vertices=3, radius1=0.0145, radius2=0, depth=h, location=(px_ + dx, py, pz + h / 2))
        c = bpy.context.object; c.scale = (1, 0.35, 1); c.rotation_euler = (0, -dx * 12, 0); add(c, white)
    bpy.ops.mesh.primitive_cube_add(size=1, location=(px_, py + 0.002, pz - 0.002))
    c = bpy.context.object; c.scale = (0.052, 0.006, 0.012); add(c, white)
    bpy.ops.object.select_all(action="DESELECT")
    for o in parts: o.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    bpy.ops.object.join()
    acc = bpy.context.object; acc.name = "BlackTieExtras"
    vg = acc.vertex_groups.new(name=chest_name); vg.add([v.index for v in acc.data.vertices], 1.0, "REPLACE")
    acc.parent = rig; acc.matrix_parent_inverse = rig.matrix_world.inverted()
    mod = acc.modifiers.new("Armature", "ARMATURE"); mod.object = rig
    print("EXTRAS", chest_name, len(acc.data.vertices), "bow at", round(by, 3), round(bz, 3), "pocket at", round(py, 3), round(pz, 3))

# Hide the legs: they never show in the corner, and dropping them roughly halves the file.
import bmesh
cut = cfg.get("cut_below", 0.9)
for o in bpy.data.objects:
    if o.type == "MESH":
        bm = bmesh.new(); bm.from_mesh(o.data)
        mw = o.matrix_world
        doomed = [v for v in bm.verts if (mw @ v.co).z < cut]
        bmesh.ops.delete(bm, geom=doomed, context="VERTS")
        bm.to_mesh(o.data); bm.free()
for img in bpy.data.images:
    if img.size[0] > cfg.get("max_tex", 1024):
        img.scale(cfg.get("max_tex", 1024), cfg.get("max_tex", 1024))
rig = basemesh.parent
for o in bpy.data.objects:
    print("OBJ", o.name, o.type, o.parent.name if o.parent else None, len(o.data.vertices) if o.type == "MESH" else "", len(o.data.shape_keys.key_blocks) if o.type == "MESH" and o.data.shape_keys else 0)

bpy.ops.object.select_all(action="DESELECT")
for o in bpy.data.objects:
    o.select_set(True)
bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", use_selection=True, export_skins=True, export_morph=True,
                          export_morph_normal=False, export_animations=False, export_apply=False, export_yup=True,
                          export_image_format="AUTO", export_try_sparse_sk=False)
print("EXPORTED", out, os.path.getsize(out))
