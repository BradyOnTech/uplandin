"""From sculpt to game: an even, quad-flowed low mesh over each piece, one atlas, and the sculpt baked onto it.

The body is retopologised in quads that run round the limbs, so elbows, knees,
hocks and neck bend on whole rings (phones get that same mesh, thinned); paws are swollen while that is worked out,
so toes get smaller quads. The head hardly bends, so it spends its triangles
where the face turns instead, and hanging hair is a mesh of its own over the
quads, so its hem stays broken. One half is worked and mirrored, sharing the
atlas; tangents carry the handedness.
"""
import math
import os
import subprocess
import tempfile
import bmesh
import bpy
import numpy as np
from mathutils.bvhtree import BVHTree
import build_dogs as D
import groom, sculpt
from build_dogs import A, F, mirror, smin, step, to_head, unit


def mesh_of(name, V, I, N=None):
    m = bpy.data.meshes.new(name); m.from_pydata(np.asarray(V, float).tolist(), [], [list(map(int, f)) for f in I]); m.polygons.foreach_set('use_smooth', [True] * len(m.polygons)); m.update()
    if N is not None: m.normals_split_custom_set_from_vertices(np.asarray(N, float).tolist())
    o = bpy.data.objects.new(name, m); bpy.context.scene.collection.objects.link(o); return o


def big_mesh(name, V, I, colour):
    """A mesh of millions, filled straight from the arrays."""
    m = bpy.data.meshes.new(name); m.vertices.add(len(V)); m.vertices.foreach_set('co', V.astype(F).ravel()); m.loops.add(I.size); m.loops.foreach_set('vertex_index', I.astype(np.int32).ravel())
    m.polygons.add(len(I)); m.polygons.foreach_set('loop_start', np.arange(0, I.size, 3, dtype=np.int32)); m.polygons.foreach_set('use_smooth', [True] * len(I)); m.update()
    c = m.color_attributes.new('hair', 'FLOAT_COLOR', 'POINT'); rgba = np.ones((len(V), 4), F); rgba[:, :3] = colour; c.data.foreach_set('color', rgba.ravel()); o = bpy.data.objects.new(name, m); bpy.context.scene.collection.objects.link(o); return o


def only(*objects):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects: o.select_set(True)
    bpy.context.view_layer.objects.active = objects[-1]


def read(o):
    m = o.data; m.calc_loop_triangles(); V = np.empty(len(m.vertices) * 3, F); m.vertices.foreach_get('co', V); return V.reshape(-1, 3), [tuple(p.vertices) for p in m.polygons]


def mend(o):
    """A clean surface: every edge shared by two faces, or one along the cut, and no pinched points."""
    b = bmesh.new(); b.from_mesh(o.data)
    for _ in range(3): bmesh.ops.remove_doubles(b, verts=b.verts, dist=.0004); bmesh.ops.dissolve_degenerate(b, edges=b.edges, dist=.0002)
    bmesh.ops.triangulate(b, faces=[f for f in b.faces if len(f.verts) > 3])
    for _ in range(6):
        bad = [v for v in b.verts if not v.link_faces or any(len(e.link_faces) > 2 for e in v.link_edges) or sum(e.is_boundary for e in v.link_edges) > 2]
        if not bad: break
        bmesh.ops.delete(b, geom=bad, context='VERTS'); bmesh.ops.holes_fill(b, edges=[e for e in b.edges if e.is_boundary], sides=8); bmesh.ops.triangulate(b, faces=[f for f in b.faces if len(f.verts) > 3])
    left = set(b.faces); keep = []
    while left:
        stack = [left.pop()]; piece = list(stack)
        while stack:
            for e in stack.pop().edges:
                for f in e.link_faces:
                    if f in left: left.remove(f); stack.append(f); piece.append(f)
        if len(piece) > len(keep): keep = piece
    keep = set(keep); bmesh.ops.delete(b, geom=[f for f in b.faces if f not in keep], context='FACES'); bmesh.ops.recalc_face_normals(b, faces=b.faces); b.to_mesh(o.data); b.free(); o.data.update()


# --- low meshes

def swell(dog, P):
    """The paws grown about the ankle, to earn finer quads there."""
    P = P.copy(); y = P[:, 1]; w = step(.105, .035, y) * 1.1; fore = P[:, 2] > -.05; cz = np.where(fore, .226, dog.rear(-.292) + .012)
    P[:, 0] = .068 + (P[:, 0] - .068) * (1 + w); P[:, 2] = cz + (P[:, 2] - cz) * (1 + w); P[:, 1] = y - np.clip(.105 - y, 0, None) * 1.1 * step(.105, .05, y)
    # The tail thins to a finger's width and is grown the same way.
    path, _ = dog.tail_path(); path = np.array(path)[::-1]; t = step(path[-2, 2] - .02, path[-2, 2] - .10, P[:, 2]) * (1.8 if dog.setter or dog.pointer else .8); cy = np.interp(P[:, 2], path[:, 2], path[:, 1]); P[:, 0] *= 1 + t; P[:, 1] = cy + (P[:, 1] - cy) * (1 + t); return P


def gaps(V, polys):
    """Edges with a face on one side only, away from the two cuts that are meant to be open: the middle and the collar."""
    e = np.array([(f[k - 1], f[k]) for f in polys for k in range(len(f))]); e.sort(1); e, n = np.unique(e, axis=0, return_counts=True); e = e[n == 1]
    cut = (np.abs((V - D.COLLAR[0]) @ D.COLLAR[1]) < .012) & (V[:, 2] > .19); return e[~(((V[e, 0] == 0).all(1)) | cut[e].all(1))]


def missing(form, V, polys, slack):
    """How many points of the form the low mesh passes by: a limb left out is worse than any hole."""
    tree = BVHTree.FromPolygons(V.tolist(), [list(map(int, f)) for f in polys]); return [p for p in form[form[:, 1] > .030][::2].tolist() if tree.find_nearest(p, slack)[0] is None]


def close(V, polys):
    """Every hole filled, so a bending joint never shows daylight."""
    o = mesh_of('close', V, polys); b = bmesh.new(); b.from_mesh(o.data); b.verts.ensure_lookup_table()
    for _ in range(4):
        torn = [v for v in b.verts if any(len(e.link_faces) > 2 for e in v.link_edges)]
        if torn: bmesh.ops.delete(b, geom=list({f for v in torn for f in v.link_faces}), context='FACES')
        rim = lambda v: v.co.x == 0 or abs(float((np.array(v.co) - D.COLLAR[0]) @ D.COLLAR[1])) < .012 and v.co.z > .19
        open_ = [e for e in b.edges if e.is_boundary and not (rim(e.verts[0]) and rim(e.verts[1]))]
        if not open_: break
        # Along the middle a hole is closed by the middle itself.
        left = set(open_); 
        while left:
            chain = [left.pop()]; ends = list(chain[0].verts)
            for side in (0, 1):
                while True:
                    step_ = [e for e in ends[side].link_edges if e in left]
                    if not step_: break
                    left.discard(step_[0]); chain.append(step_[0]); ends[side] = step_[0].other_vert(ends[side])
            if ends[0] is not ends[1] and not b.edges.get(ends): chain.append(b.edges.new(ends))
            elif ends[0] is not ends[1]: chain.append(b.edges.get(ends))
            if len(chain) > 2: bmesh.ops.triangle_fill(b, use_beauty=True, use_dissolve=False, edges=list(set(chain)))
        bmesh.ops.delete(b, geom=[e for e in b.edges if not e.link_faces], context='EDGES'); bmesh.ops.delete(b, geom=[v for v in b.verts if not v.link_faces], context='VERTS')
    bmesh.ops.recalc_face_normals(b, faces=b.faces); b.to_mesh(o.data); b.free(); V, polys = read(o); bpy.data.objects.remove(o); return V, polys


def envelope(dog, name):
    """The outside of the sculpt with its locks run together."""
    if name == 'body': return dog.bare_field
    if name == 'hair':
        hung = dog.locks['body']; return lambda P: smin(np.minimum(*dog.feathering(P)), hung.field(mirror(P)) + .0002, .005)
    locks = dog.locks[name]; core = {'jaw': dog.jaw_field, 'head': dog.body_field}[name]
    return lambda P: smin(core(P), locks.field(mirror(P)) + .0002, .006 if len(locks.path) else .0001)


def corner(V, polys, field):
    """Where the collar's cut meets the middle, thinning rounds the corner off: it is drawn back up to the cut."""
    for e in gaps(V, polys):
        if not (V[e, 0] == 0).any() or (V[e, 2] < .15).any(): continue
        for m in e:
            s = float((V[m] - D.COLLAR[0]) @ D.COLLAR[1])
            if abs(s) > .05: continue
            x = V[m, 0]; V[m:m + 1] = D.settle(field, V[m:m + 1] - (s - .004) * D.COLLAR[1], 5, .008); V[m, 0] = x and V[m, 0]; V[m] -= (float((V[m] - D.COLLAR[0]) @ D.COLLAR[1]) - .004) * D.COLLAR[1]


def low_piece(dog, name, faces):
    """(V, polygons, field) of one half piece. The quad flow now and then leaves a hole: the soundest of a few tries is kept, then closed."""
    if name != 'body':
        V, polys, field = low_try(dog, name, faces); n = 0 if name == 'hair' else len(gaps(V, polys))
        if n: V, polys = close(V, polys); print('dog', dog.breed, name, 'open edges', n, 'then', len(gaps(V, polys)), flush=True)
        return V, polys, field
    if faces < 2000:
        # At a phone's density the quad flow loses limbs, so the sound mesh is thinned instead, sparing the joints.
        V, polys, field = dog.quads; y = V[:, 1]; bend = np.zeros(len(V), F)
        for fore in (True, False):
            for height, _ in dog.joints(fore)[1:3]: bend = np.maximum(bend, np.where((V[:, 2] > 0) == fore, 1 - np.abs(y - height) / .045, 0))
        I = triangles(V, polys); form = V; V, I = D.thin(V, I, faces * 2, np.clip(np.maximum(.25 + .55 * bend, .45 * (y < .06)), 0, 1)); V[(V[:, 0] < .0016) & (V[:, 1] > .25), 0] = 0; polys = [tuple(f) for f in I]; corner(V, polys, field)
        if len(gaps(V, polys)): V, polys = close(V, polys)
        n, lost = len(gaps(V, polys)), len(missing(form, V, polys, .008)); print('dog', dog.breed, 'thinned: open edges', n, 'missing', lost, flush=True)
        if n or lost > 6: raise RuntimeError(f'{dog.breed}: no sound thin mesh of the body')
        return V, polys, field
    best = None; form, _ = sculpt.half(dog, name, envelope(dog, name), .0060); slack = .006
    for k, flow in enumerate(flows(dog, faces)):
        V, polys, field = low_try(dog, name, faces, flow); n = len(gaps(V, polys)); lost = len(missing(form, V, polys, slack)); print('dog', dog.breed, 'quads try', k, 'open edges', n, 'missing', lost, flush=True)
        if best is None or (lost, n) < best[0]: best = (lost, n), V, polys, field
        if not n and lost < 3: break
    _, V, polys, field = best
    corner(V, polys, field)
    if len(gaps(V, polys)): V, polys = close(V, polys)
    n, away = len(gaps(V, polys)), missing(form, V, polys, slack); lost = len(away); print('dog', dog.breed, 'missing at', np.round(away[:8], 3).tolist()); print('dog', dog.breed, 'quads kept: open edges', n, 'missing', lost, flush=True)
    if n or lost > 6: raise RuntimeError(f'{dog.breed}: no sound quad mesh of the body at {faces} faces')
    dog.quads = V, polys, field; return V, polys, field


def flows(dog, faces):
    """Quad meshes to choose from, as they are asked for. The quad flow can hang or lose a limb, so each try is a Blender of its own with a time limit, four at once."""
    V, I = sculpt.half(dog, 'body', envelope(dog, 'body'), .0036); o = mesh_of('flow', V, I); mend(o); V, I = read(o); I = np.array(I); W = swell(dog, V); bpy.data.objects.remove(o); script = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'quads.py')
    with tempfile.TemporaryDirectory() as box:
        source = os.path.join(box, 'form.npz'); np.savez(source, V=W, I=I)
        for scale in (1, 1.04, .92, 1.08, .86):
            runs = [(os.path.join(box, f'{scale}-{seed}.npz'), seed) for seed in (3, 1, 7, 12)]
            runs = [(out, subprocess.Popen([bpy.app.binary_path, '-b', '--factory-startup', '--python', script, '--', source, out, str(round(faces * scale)), str(seed)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)) for out, seed in runs]
            for out, run in runs:
                try: run.wait(45)
                except subprocess.TimeoutExpired: run.kill(); run.wait()
            for out, _ in runs:
                if os.path.exists(out):
                    with np.load(out) as got: yield V, I, W, got['Q'], [tuple(int(v) for v in f if v >= 0) for f in got['F']]


def low_try(dog, name, faces, flow=None):
    field = envelope(dog, name)
    if name == 'body':
        V, I, W, Q, polys = flow; tree = BVHTree.FromPolygons(W.tolist(), I.tolist()); out = np.empty((len(Q), 3), F)
        for k, q in enumerate(Q.tolist()):
            at, _, f, _ = tree.find_nearest(q); a, b, c = W[I[f]]; e0, e1, e2 = b - a, c - a, np.array(at) - a; d00, d01, d11, d20, d21 = e0 @ e0, e0 @ e1, e1 @ e1, e2 @ e0, e2 @ e1; den = max(d00 * d11 - d01 * d01, 1e-18); v, w = (d11 * d20 - d01 * d21) / den, (d00 * d21 - d01 * d20) / den
            out[k] = V[I[f]].T @ np.array([1 - v - w, v, w])
        mid = (out[:, 0] < .0020) & (Q[:, 0] < .0030) & (out[:, 1] > .25); out[mid, 0] = 0
    else:
        V, I = sculpt.half(dog, name, field, {'hair': .0028, 'head': .0021, 'jaw': .0016}[name])
        # Loose tips of locks are crumbs at this size.
        if name != 'hair': V, I = D.compact(V, D.islands(V, I, 240))
        p = to_head(V)
        if name == 'head':
            found = dog.body_field(V, True)[1]; want = np.maximum(step(.026, .012, np.linalg.norm(p - dog.eye()[0], axis=1)) * .8, step(dog.z(.134), dog.z(.146), p[:, 2]) * step(-.055, -.045, p[:, 1]) * .62); want = np.maximum(want, .35 * step(.03, .06, p[:, 2])); want = np.maximum(np.maximum(want, .40 * dog.pick(1, 1, 1, 1.5) * dog.on_ear(V, found)), .20)
        elif name == 'hair':
            # Only what stands clear of the skin; its roots sink into the quads beneath.
            V, I = D.compact(V, I[(dog.bare_field(V)[I] > -.0015).any(1)]); V, I = D.compact(V, D.islands(V, I, 60)); want = np.full(len(V), .2, F)
        else: want = np.full(len(V), .2, F)
        out, polys = D.thin(V, I, faces, want); out[out[:, 0] < .0012, 0] = 0; polys = [tuple(f) for f in polys]; mid = out[:, 0] == 0
    flat = [f for f in polys if len(set(f)) == len(f) and not (name != 'hair' and all(mid[list(f)]))]; loose = out.copy(); out = D.settle(field, out, 2, .0025); out[mid, 0] = 0
    # The rim that hides under the collar stays where it was cut.
    if name in ('body', 'head'): rim = np.abs((loose - D.COLLAR[0]) @ D.COLLAR[1]) < .011; near = loose[:, 2] > .2; out[rim & near] = loose[rim & near]
    # Points that settled into one another become one.
    _, first, back = np.unique(np.round(out / 6e-5).astype(int), axis=0, return_index=True, return_inverse=True); back = back.ravel(); out = out[first]; done, seen = [], set()
    for f in flat:
        g = []
        for v in back[list(f)].tolist():
            if v not in g: g.append(v)
        if len(g) < 3 or frozenset(g) in seen: continue
        # A sliver with no area still holds its neighbours together, so it stays.
        done.append(tuple(g)); seen.add(frozenset(g))
    return out, done, field


def triangles(V, polys):
    """Quads cut along their shorter diagonal."""
    out = []
    for f in polys:
        if len(f) == 3: out.append(f)
        elif len(f) == 4:
            a, b, c, d = f; out += [(a, b, c), (a, c, d)] if ((V[a] - V[c]) ** 2).sum() <= ((V[b] - V[d]) ** 2).sum() else [(a, b, d), (b, c, d)]
    return np.array(out, dtype=np.int64)


# --- atlas and bake

DENSE = {'body': 1., 'hair': 1., 'head': 2.0, 'jaw': 1.9}


def atlas(objects):
    """One shared unwrap: the head is given twice the body's texels."""
    for name, o in objects.items():
        only(o); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.smart_project(angle_limit=math.radians(72), island_margin=0, area_weight=.4, correct_aspect=False, scale_to_bounds=False); bpy.ops.object.mode_set(mode='OBJECT')
    only(*objects.values()); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.average_islands_scale(); bpy.ops.object.mode_set(mode='OBJECT')
    for name, o in objects.items():
        uv = o.data.uv_layers.active.data; c = np.empty(len(uv) * 2, F); uv.foreach_get('uv', c); uv.foreach_set('uv', c * DENSE[name] * .1)
    only(*objects.values()); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.pack_islands(margin=.0035, margin_method='FRACTION', rotate=True, shape_method='CONCAVE'); bpy.ops.object.mode_set(mode='OBJECT')


def light(highs):
    """Each sculpt's own crevices, worked out on itself, and the material that hands its hair to the atlas."""
    sc = bpy.context.scene; sc.render.engine = 'CYCLES'; sc.cycles.samples = 1; sc.view_settings.view_transform = 'Raw' if 'Raw' in {v.identifier for v in sc.view_settings.bl_rna.properties['view_transform'].enum_items} else 'Standard'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    for kind in ('OPTIX', 'CUDA'):
        try: prefs.compute_device_type = kind; prefs.get_devices(); [setattr(d, 'use', d.type == kind) for d in prefs.devices]; sc.cycles.device = 'GPU'; break
        except TypeError: continue
    world = bpy.data.worlds.new('w'); sc.world = world; world.light_settings.distance = .030
    lit = bpy.data.materials.new('hair'); lit.use_nodes = True; t = lit.node_tree; t.nodes.clear(); a = t.nodes.new('ShaderNodeVertexColor'); a.layer_name = 'hair'; e = t.nodes.new('ShaderNodeEmission'); out = t.nodes.new('ShaderNodeOutputMaterial'); s = t.nodes.new('ShaderNodeSeparateColor'); c = t.nodes.new('ShaderNodeCombineColor'); b = t.nodes.new('ShaderNodeVertexColor'); b.layer_name = 'open'; t.links.new(a.outputs[0], s.inputs[0]); t.links.new(b.outputs[0], c.inputs[0]); t.links.new(s.outputs[0], c.inputs[1]); t.links.new(s.outputs[1], c.inputs[2]); t.links.new(c.outputs[0], e.inputs[0]); t.links.new(e.outputs[0], out.inputs[0])
    for name, o in highs.items():
        for n, other in highs.items(): other.hide_render = n != name
        layer = o.data.color_attributes.new('open', 'FLOAT_COLOR', 'POINT'); o.data.color_attributes.active_color = layer; o.data.attributes.active_color = layer; o.data.materials.append(lit); sc.cycles.samples = 32
        only(o); bpy.ops.object.bake(type='AO', target='VERTEX_COLORS', use_selected_to_active=False)


def bake(lows, highs, size):
    """(normal, hair) pictures of the sculpt on the atlas, bottom row first."""
    sc = bpy.context.scene; pictures = {}
    for kind in ('NORMAL', 'EMIT'):
        image = bpy.data.images.new(kind, size, size, float_buffer=True); image.colorspace_settings.name = 'Non-Color'; image.generated_color = (.5, .5, 1, 1) if kind == 'NORMAL' else (1, .5, 1, 1); sc.cycles.samples = 4
        for o in lows.values():
            o.data.materials.clear(); m = bpy.data.materials.new('low'); m.use_nodes = True; node = m.node_tree.nodes.new('ShaderNodeTexImage'); node.image = image; m.node_tree.nodes.active = node; o.data.materials.append(m)
        for name in lows:
            source = 'body' if name == 'hair' else name
            for n, o in highs.items(): o.hide_render = n != source
            for n, o in lows.items():
                o.hide_render = n != name
            only(highs[source], lows[name]); reach = {'body': .012, 'hair': .007, 'head': .007, 'jaw': .007}[name]
            bpy.ops.object.bake(type=kind, use_selected_to_active=True, cage_extrusion=reach, max_ray_distance=reach * 2.2, margin=6, margin_type='EXTEND', use_clear=False, target='IMAGE_TEXTURES')
        px = np.empty(size * size * 4, F); image.pixels.foreach_get(px); pictures[kind] = px.reshape(size, size, 4)[..., :3].copy()
    return pictures


def corners(o):
    """Vertices split where the atlas is cut: (source vertex, uv, tangent with handedness, triangles)."""
    m = o.data; m.calc_tangents(); m.calc_loop_triangles(); L = len(m.loops); at = np.empty(L, np.int32); m.loops.foreach_get('vertex_index', at); uv = np.empty(L * 2, F); m.uv_layers.active.data.foreach_get('uv', uv); uv = uv.reshape(-1, 2)
    t = np.empty(L * 3, F); m.loops.foreach_get('tangent', t); sign = np.empty(L, F); m.loops.foreach_get('bitangent_sign', sign); tri = np.empty(len(m.loop_triangles) * 3, np.int32); m.loop_triangles.foreach_get('loops', tri)
    key = np.stack([at, np.round(uv[:, 0] * 16384).astype(int), np.round(uv[:, 1] * 16384).astype(int), (sign > 0).astype(int)], 1); _, first, back = np.unique(key, axis=0, return_index=True, return_inverse=True); back = back.ravel(); T = np.zeros((len(first), 3), F); np.add.at(T, back, t.reshape(-1, 3))
    return at[first], uv[first], np.concatenate([unit(T), sign[first][:, None]], 1), back[tri].reshape(-1, 3)


def facing(V, I, field):
    """Normals of the low mesh, taken from the form itself where its own faces cancel out."""
    N = sculpt.normals(V, I); lost = np.linalg.norm(N, axis=1) < .5
    if lost.any(): N[lost] = D.gradient(field, V[lost], .002)
    N[np.linalg.norm(N, axis=1) < .5] = (0, 1, 0); return N


def level(T, N):
    """Tangents square to their normals, and never without a direction."""
    T = T - N * (T * N).sum(1)[:, None]; lost = np.linalg.norm(T, axis=1) < 1e-3; T[lost] = np.cross(N[lost], A(.31, .57, .76)); return unit(T)


def build(dog, highs, faces, size):
    """(whole low dog, pictures) for one quality."""
    lows, fields = {}, {}
    for name in ('body', 'hair', 'head', 'jaw'):
        if name == 'hair' and not len(dog.locks['body'].path): continue
        V, polys, field = low_piece(dog, name, faces[name]); I = triangles(V, polys); I = D.face_out(V, I, D.gradient(field, V, .0015)); V, I = D.compact(V, I); lows[name] = mesh_of('low-' + name, V, I, facing(V, I, field)); fields[name] = field
        print('dog', dog.breed, 'low', name, len(V), 'half vertices', len(polys), 'faces', sum(len(f) == 4 for f in polys), 'quads', flush=True)
    atlas(lows); pictures = bake(lows, highs, size); parts = []
    for name, o in lows.items():
        source, uv, tangent, I = corners(o); V, polys = read(o); whole = triangles(V, polys); N = facing(V, whole, fields[name])[source]; tangent[:, :3] = level(tangent[:, :3], N); weighed = {}
        if name != 'jaw':
            # Weights are softened over the unbroken mesh, both halves together, so nothing tears along a seam of the atlas or the middle.
            both = np.concatenate([V, V * A(-1, 1, 1)]); W = dog.weights(both, dog.body_field(both, True)[1])
            if name in ('body', 'hair'): W[:, [D.B['ear-left'], D.B['ear-right']]] = 0; W /= np.maximum(W.sum(1, keepdims=True), 1e-6)
            middle = np.nonzero(V[:, 0] == 0)[0]; join = np.concatenate([whole, np.where(np.isin(whole, middle), whole, whole + len(V))[:, ::-1]]); W = D.even(W, join, 2); W[middle + len(V)] = W[middle]; weighed = {1: W[:len(V)][source], -1: W[len(V):][source]}
        V = V[source]
        for sign in (1, -1):
            flip = A(sign, 1, 1); P, M = V * flip, N * flip; J = I if sign > 0 else I[:, ::-1]; T = tangent * A(sign, 1, 1, sign)
            if name == 'jaw':
                d, tongue, teeth = dog.jaw_field(P, True)[1]; p = to_head(P); below = dog.lip_line(p, .0012) - p[:, 1]; hairy = step(.004, .009, below) if dog.griffon else 0; wet = np.maximum(tongue < d + .0008, step(.0020, .0006, below) * (np.abs(d) < .003) * step(dog.z(.153), dog.z(.145), p[:, 2])).astype(F); tooth = (teeth < np.minimum(d, tongue) + .0004).astype(F); lip = step(.0075, .0030, below) * (1 - wet) * .7
                parts.append(D.Part(P, M, J, D.rigid(len(P), 'jaw'), unit(np.tile(A(0, -.6, -1), (len(P), 1))), bare=np.maximum(lip, tooth), mouth=np.maximum(wet, tooth), length=hairy, uv=uv, tangent=T))
            else:
                found = dog.body_field(P, True)[1]; bare, mouth, _, ear = dog.surface(P, M, found); hang = np.full(len(P), float(name == 'hair'), F) if name != 'head' or not len(dog.locks[name].path) else step(.0060, .0005, dog.locks[name].field(mirror(P)))
                if name != 'head': ear = 0
                parts.append(D.Part(P, M, J, weighed[sign], dog.lie(P, M, found), bare=bare * (1 - hang), mouth=mouth * (1 - hang), length=hang, ear=ear, uv=uv, tangent=T))
    for o in lows.values(): bpy.data.objects.remove(o)
    return parts, pictures
