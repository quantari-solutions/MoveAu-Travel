"""
Builds the opening's traveller: a realistic adult body from MakeHuman's CC0
assets (base mesh, shape targets, default skeleton and weights), cut down to
the 37 bones a walk needs, and written as one skinned glTF binary.

Run with Blender as a Python module (pip install bpy):
  python build_traveller.py <makehuman data dir> <out.glb>

The body is the plain mesh; the suit, helmet and light lines are drawn by
the app's shaders, so the file holds no textures.
"""
import json
import sys
from pathlib import Path

import bpy
from mathutils import Vector

DATA = Path(sys.argv[-2])
OUT = Path(sys.argv[-1])
SCALE = 0.1  # MakeHuman units are decimetres

# An athletic young adult: half average, half muscular, the three ethnic shapes blended, a little taller.
TARGETS = {
    'macrodetails/universal-male-young-averagemuscle-averageweight.target': 0.45,
    'macrodetails/universal-male-young-maxmuscle-averageweight.target': 0.55,
    'macrodetails/african-male-young.target': 1 / 3,
    'macrodetails/asian-male-young.target': 1 / 3,
    'macrodetails/caucasian-male-young.target': 1 / 3,
}

KEEP = [
    'root', 'spine05', 'spine04', 'spine03', 'spine02', 'spine01', 'neck01', 'neck02', 'neck03', 'head',
    *[f'{b}.{s}' for s in 'LR' for b in (
        'clavicle', 'shoulder01', 'upperarm01', 'upperarm02', 'lowerarm01', 'lowerarm02', 'wrist',
        'pelvis', 'upperleg01', 'upperleg02', 'lowerleg01', 'lowerleg02', 'foot')],
]


def read_obj(path):
    verts, faces, group = [], [], None
    for line in open(path):
        if line.startswith('v '):
            verts.append([float(x) for x in line.split()[1:4]])
        elif line.startswith('g '):
            group = line.split()[1]
        elif line.startswith('f ') and group == 'body':
            faces.append([int(p.split('/')[0]) - 1 for p in line.split()[1:]])
    return verts, faces


def apply_target(verts, path, weight):
    for line in open(path):
        if not line.strip() or line.startswith('#'):
            continue
        i, dx, dy, dz = line.split()
        v = verts[int(i)]
        v[0] += weight * float(dx)
        v[1] += weight * float(dy)
        v[2] += weight * float(dz)


def to_blender(v):
    # MakeHuman is y-up facing +z; Blender is z-up. The glTF exporter turns it back to y-up.
    return Vector((v[0] * SCALE, -v[2] * SCALE, v[1] * SCALE))


def main():
    verts, faces = read_obj(DATA / '3dobjs/base.obj')
    for rel, weight in TARGETS.items():
        apply_target(verts, DATA / 'targets' / rel, weight)
    skel = json.loads((DATA / 'rigs/default.mhskel').read_text())
    weights = json.loads((DATA / 'rigs/default_weights.mhw').read_text())['weights']

    def joint(name):
        ids = skel['joints'][name]
        c = Vector((0, 0, 0))
        for i in ids:
            c += to_blender(verts[i])
        return c / len(ids)

    used = sorted({i for f in faces for i in f})
    remap = {old: new for new, old in enumerate(used)}
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mesh = bpy.data.meshes.new('traveller')
    mesh.from_pydata([to_blender(verts[i]) for i in used], [], [[remap[i] for i in f] for f in faces])
    mesh.validate()
    for poly in mesh.polygons:
        poly.use_smooth = True
    body = bpy.data.objects.new('traveller', mesh)
    bpy.context.collection.objects.link(body)

    arm_data = bpy.data.armatures.new('skeleton')
    rig = bpy.data.objects.new('skeleton', arm_data)
    bpy.context.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    bones = skel['bones']
    for name in KEEP:
        eb = arm_data.edit_bones.new(name)
        eb.head = joint(bones[name]['head'])
        eb.tail = joint(bones[name]['tail'])
        if (eb.tail - eb.head).length < 1e-4:
            eb.tail = eb.head + Vector((0, 0, 0.02))
    for name in KEEP:
        parent = bones[name]['parent']
        while parent and parent not in KEEP:
            parent = bones[parent]['parent']
        if parent:
            arm_data.edit_bones[name].parent = arm_data.edit_bones[parent]
    bpy.ops.object.mode_set(mode='OBJECT')

    # Every MakeHuman bone's weights go to the nearest kept bone above it: fingers to the wrist, toes to the foot, the face to the head.
    def kept(name):
        while name not in KEEP:
            name = bones[name]['parent']
        return name

    groups = {name: body.vertex_groups.new(name=name) for name in KEEP}
    merged = {}
    for bone, pairs in weights.items():
        target = kept(bone)
        for i, w in pairs:
            if i in remap:
                key = (remap[i], target)
                merged[key] = merged.get(key, 0.0) + w
    for (i, name), w in merged.items():
        groups[name].add([i], w, 'REPLACE')
    body.parent = rig
    mod = body.modifiers.new('skin', 'ARMATURE')
    mod.object = rig
    bpy.context.view_layer.objects.active = body
    body.select_set(True)
    bpy.ops.object.vertex_group_limit_total(limit=4)
    bpy.ops.object.vertex_group_normalize_all(lock_active=False)

    bpy.ops.export_scene.gltf(
        filepath=str(OUT), export_format='GLB', export_yup=True, export_skins=True, export_animations=False,
        export_materials='NONE', export_texcoords=False, export_normals=True, export_apply=False,
    )
    print('verts', len(used), 'faces', len(faces), 'bones', len(KEEP), 'height', max(v.co.z for v in mesh.vertices) - min(v.co.z for v in mesh.vertices))


main()
