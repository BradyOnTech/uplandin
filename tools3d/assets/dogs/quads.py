"""One try at an even quad mesh: blender -b --python quads.py -- form.npz out.npz faces seed. bake.py runs several and keeps the soundest."""
import sys
import bpy
import numpy as np

source, out, faces, seed = sys.argv[sys.argv.index('--') + 1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
with np.load(source) as form: V, I = form['V'], form['I']
mesh = bpy.data.meshes.new('form'); mesh.from_pydata(V.tolist(), [], I.tolist()); mesh.update()
o = bpy.data.objects.new('form', mesh); bpy.context.scene.collection.objects.link(o); o.select_set(True); bpy.context.view_layer.objects.active = o
bpy.ops.object.quadriflow_remesh(target_faces=int(faces), use_preserve_boundary=True, use_mesh_symmetry=False, smooth_normals=False, mode='FACES', seed=int(seed))
Q = np.empty(len(o.data.vertices) * 3, np.float32); o.data.vertices.foreach_get('co', Q)
np.savez(out, Q=Q.reshape(-1, 3), F=np.array([(list(f.vertices) + [-1])[:4] for f in o.data.polygons], np.int32))
