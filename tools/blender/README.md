# The opening's traveller

`build_traveller.py` builds `apps/web/public/intro/traveller.glb`, the realistic figure in the opening, from
[MakeHuman](https://github.com/makehumancommunity/makehuman)'s assets (base mesh, macro shape targets, default
skeleton and skin weights), which are released under CC0 1.0. The script needs Blender as a Python module:

```bash
python3 -m venv blendenv && blendenv/bin/pip install bpy
git clone --depth 1 --filter=blob:none --sparse https://github.com/makehumancommunity/makehuman.git
cd makehuman && git sparse-checkout set makehuman/data/3dobjs makehuman/data/rigs makehuman/data/targets/macrodetails && cd ..
blendenv/bin/python tools/blender/build_traveller.py makehuman/makehuman/data apps/web/public/intro/traveller.glb
```

It keeps the body group only (no eyes, teeth, hair or clothing helpers), blends the young adult shapes, keeps 36
bones (spine, neck, head, each arm to the wrist, each leg to the foot) and gives every finer bone's weights to the
nearest kept one, so the file skins at most four bones a vertex. The suit, helmet and light lines are shaders in
`apps/web/src/introTraveller.ts`, so the file carries no materials or textures.
