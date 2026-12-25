# Credits

**The body** (`female.bin`, `male.bin`): MakeHuman's base mesh, shapes and arm weights, released under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) by the MakeHuman team, as packed in [Anny](https://github.com/naver/anny).

**The organs** (`organs.bin`): the CCF 3D Reference Object Library v1.2 of the Human BioMolecular Atlas Program ([HuBMAP](https://hubmapconsortium.github.io/ccf/pages/ccf-3d-reference-library.html)), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The male heart, lungs, airways, liver, kidneys and arteries of the trunk come from the Visible Human Project's data, and the brain from the Allen Institute's.

Changed here: only some parts are used, with fewer triangles, moved and scaled to fit the body. The arteries of the arms, legs and head are not from HuBMAP. They are a sketch.

**The model that guesses the pose** (`pose.bin`) and the pieces of recordings for the demo (`sample.json`): made from the [CMU Graphics Lab Motion Capture Database](https://mocap.cs.cmu.edu), free for research and commercial use, in Bruce Hahne's BVH version. The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.

**Which bones move the skin** (`skin.bin`): MakeHuman's weights for CMU's skeleton, also CC0, as packed in Anny.
