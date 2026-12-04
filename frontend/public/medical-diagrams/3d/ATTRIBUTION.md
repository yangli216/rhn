# 3D Clinical Digital Twin Assets Attribution

1. **East Asian Body & Clinical Underwear Models (`female-body.glb`, `male-body.glb`, `child-body.glb`)**
   - Source: MakeHuman / MPFB2 (`base.obj`, `asian-*-young`, `asian-*-child`, `minweight`, `game_engine` rig & skin weights)
   - License: CC0 1.0 Universal (Public Domain Dedication)
   - Processing: Relaxed clinical standing pose via Dual Quaternion Skinning, Catmull-Clark subdivision, mouth-cavity removal for clean single-shell X-ray glass rendering, and solid 3D clinical garment shell generation.

2. **Anatomical Internal Organs (`organs.glb`)**
   - Source: NIH HuBMAP Human Reference Atlas (HRA) 3D Reference Organs (Visible Human Female / Allen Brain Atlas / SBU Colon)
   - License: CC BY 4.0 (Attribution 4.0 International) — https://humanatlas.io/
   - Processing: Outer anatomical capsules/lobes extracted, registered to the 1.72m East Asian body cavity, complemented with swept anatomical stomach/gallbladder/thyroid meshes, and simplified with `gltf-transform` (`meshoptimizer`).
