# Makes `pose.bin`, `skin.bin` and `sample.json`

Needs Python 3 with torch, numpy and scipy, and about 5 GB of disk.

```sh
git clone https://github.com/meshula/cmu-mocap   # CMU's recordings as BVH
git clone https://github.com/naver/anny          # MakeHuman's body, CC0
cd scripts/make-pose
python3 prepare.py path/to/cmu-mocap/data all.npz    # what a watch and a phone would have measured
python3 train.py all.npz model.pt 42                 # minutes, on 4 processor cores
python3 check.py all.npz model.pt path/to/cmu-mocap/cmu-mocap-index-text.txt
python3 export.py all.npz model.pt path/to/anny ../../apps/api/public/body ../../apps/api/test/fixtures
```

- **In:** acceleration with the pull of the earth (m/s²) and turning (rad/s), 25 a second, from a left wrist with the crown towards the hand, and optionally from a phone in a pocket.
- **Out:** how each of 23 joints is turned from a T-pose, relative to where the hips face, 0.32 s late.

| Average distance of the joints, in cm         | Watch | Watch and phone | A body that never moves |
| --------------------------------------------- | ----- | --------------- | ----------------------- |
| Everything                                    | 7.9   | 7.4             | 10.7                    |
| Walking                                       | 6.1   | 5.6             | 9.0                     |
| Arm with the watch                            | 9.4   | 9.3             | 18.2                    |
| Knees and ankles                              | 12.8  | 11.4            | 15.2                    |
| Everything, with the watch's gyroscope silent | 8.6   |                 |                         |
| Sitting or squatting that it recognises       | 28%   | 57%             |                         |

Measured on the 14 of CMU's subject numbers in `TEST` in `train.py`, two hours that it never saw. The signals are computed, not from real sensors.
