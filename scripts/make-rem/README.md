# Makes `rem.json`

Needs Python 3 with numpy, pandas and scikit-learn, and about 3 GB of disk.

```sh
wget -r -N -c -np -nH --cut-dirs=3 -P sleep-accel https://physionet.org/files/sleep-accel/1.0.0/
cd scripts/make-rem
python3 prepare.py path/to/sleep-accel minutes.csv
python3 train.py minutes.csv ../../apps/api/public/night/rem.json ../../apps/api/test/fixtures/night.json
```

- **Data:** Walch, O. (2019). Motion and heart rate from a wrist-worn wearable and labeled sleep from polysomnography (1.0.0). PhysioNet. ODC Attribution License.
- **In:** for each minute, the average, lowest and highest pulse and the spread of the acceleration, and how these were over the last three hours. It only looks back, and starts two hours into the night, as the page does.
- **Out:** how likely the minute is dream sleep.
- **Checked** on people it wasn't trained on, ten times with another tenth left out. The settings in `player.ts` were chosen on the same 30 people, so expect a little less.
