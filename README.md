# bodystream

Saves the raw sensor data of a Galaxy Watch on your own server. Each person has their own account and sees only their own data.

```
watch ── records, keeps blocks on the watch ──HTTPS──> server ──> Postgres (who, when, what)
                                                         │    └─> bucket   (the samples)
phone ── account, pairing, what arrived ─────────────────┘
```

| Folder               | What                                                                  | Made with                                                                                    |
| -------------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `apps/api`           | The server                                                            | NestJS, better-auth, Drizzle, Postgres, S3                                                   |
| `apps/phone`         | Account, pairing, overview, delete                                    | React Native (Expo)                                                                          |
| `apps/watch`         | Records and uploads. The phone app uses its `core` too                | Kotlin. Samsung's sensor SDK is a native Android library, so React Native can't do this part |
| `apps/normwear`      | Turns each day into numbers for training a model. Optional            | Python, PyTorch                                                                              |
| `packages/blocks`    | The file format, read and checked                                     | TypeScript                                                                                   |
| `packages/live`      | Plays live samples smoothly, in the phone app and in the browser      | TypeScript                                                                                   |
| `packages/breathing` | Works out the breathing rate, on the server and live in the phone app | TypeScript                                                                                   |

## What it records

| Stream              | Rate                           | Columns                                                                                    | From    |
| ------------------- | ------------------------------ | ------------------------------------------------------------------------------------------ | ------- |
| `ppg`               | 25 Hz                          | green, ir, red (raw light sensor counts), each with a status                               | Samsung |
| `accelerometer`     | 25 Hz                          | x, y, z raw. m/s² = value × 9.81 / 4095.94                                                 | Samsung |
| `heart_rate`        | 1 Hz                           | bpm, status                                                                                | Samsung |
| `beats`             | each beat                      | interval in ms, status. With the screen off, a whole batch has the time of its first point | Samsung |
| `skin_temperature`  | when the watch measures        | object (skin), ambient, status, in °C                                                      | Samsung |
| `gyroscope`         | 25 Hz                          | x, y, z in rad/s                                                                           | Android |
| `magnetometer`      | 5 Hz                           | x, y, z in µT                                                                              | Android |
| `pressure`, `light` | 1 Hz                           | hPa, lux                                                                                   | Android |
| `steps`, `worn`     | on change                      | steps since the watch started; 1 on the wrist, 0 off                                       | Android |
| `watch`             | on change                      | battery in %, charging, screen on, power saving (1 or 0 each), battery in °C               | Android |
| `ecg`               | 500 Hz, 30 s when you press it | mV, green light, lead off (0 = finger on the button), sequence                             | Samsung |
| `ppg_100hz`         | 100 Hz, 30 s when you press it | as `ppg`                                                                                   | Samsung |
| `oxygen`            | 30 s when you press it         | SpO₂ %, bpm, status (2 = done)                                                             | Samsung |

Status 0 is normal, except for `heart_rate`, where it is 1. A missing number is -2147483648, a missing decimal is NaN. Samsung explains the other status values in its [API reference](https://developer.samsung.com/health/sensor/api-reference/overview-summary.html).

The streams from Android have gaps while the watch sleeps. On a Galaxy Watch Ultra worn for 14 hours, about half of `gyroscope`, `magnetometer` and `pressure` arrived, and all of what comes from Samsung. **Keep awake** in the watch app holds the processor on for them and costs battery.

**On the charger** the sensors rest, because they would measure the charger. The watch app says **Paused while it charges**, still records the `watch` stream, and goes on by itself when you take the watch off the charger, unless you had pressed **Stop**.

Samsung allows ECG, 100 Hz light and oxygen only for 30 seconds, one at a time, with the app on screen. Continuous readings during those 30 seconds may be off. Left out: body composition (needs your height, weight, age and sex), sweat loss, and skin conductance, which starts with the Watch8.

This is for fitness and wellness only. It is not a medical device.

## Real time

While the phone app is open, the watch sends every sample several times a second, and the server passes them on without storing them. The recording doesn't depend on it: a slow network only loses live samples, and the same samples still arrive in their block.

`GET /v1/live/stream`, with the login of a person, stays open and sends [server-sent events](https://html.spec.whatwg.org/multipage/server-sent-events.html). Lines that start with `:` are signs of life. The server closes it after ten minutes and when it restarts, so connect again. Each message is one piece from one watch:

```
data: {"watch":"<id>","sentAt":1766673600500,"clock":-12.5,"streams":{"heart_rate":[[1766673600100,61,1]],"accelerometer":[[1766673600060,12,-40,4096],[1766673600100,14,-38,4090]]}}
```

- `streams` has the new samples of each stream since the last message, oldest first. A sample is its time and then the columns from the table above, in that order. A missing value is `null`. A stream without new samples is left out, so don't expect all of them in each message.
- Times are Unix milliseconds by the watch's clock, the same as in the recording. `sentAt` is when the watch sent the piece, by the same clock.
- `clock` is what to add to a watch time to get the server's time, or `null` while the watch doesn't know it yet.
- Pieces arrive unevenly. To move smoothly, play a little behind the newest sample. `packages/live` does that.

- **To save the watch's battery,** ask for `/v1/live/stream?every=5000`, in milliseconds from 250 to 5,000. The watch then sends that seldom, but still every sample. If somebody else listens too, the most impatient one decides.
- **To make the watch vibrate,** `POST /v1/live/vibrate` with `{"strength":80}`, from 1 to 255. It goes out with the answer to the watch's next live samples, so somebody has to be listening. `{"arrived":true}` means that the watch got it.

## Night

**Night**, in the phone app's settings, is an experiment: a guess from pulse and movement when you're probably in dream sleep (REM), and then a soft sound that pulses 40 times a second, or a vibration of the watch. It is a page of the server, which also opens in a browser as `https://YOUR-SERVER/night/`. `/night/?demo` shows it with made-up values, without a login.

**Whether 40 Hz does anything to dreams, nobody knows.** The sleeping brain follows such a sound ([Hayat et al., 2022](https://pmc.ncbi.nlm.nih.gov/articles/PMC9276533/)). Electric stimulation at 40 Hz made dreams more lucid in [one study](https://www.nature.com/articles/nn.3719) and not in [another](https://www.sciencedirect.com/science/article/abs/pii/S1053810019305070). So the page is a test: each night gets the sound, the vibration or nothing, by chance, and you find out at the end which it was. It takes 20 nights of each, and even then finds only a big difference: lucid dreams on 6 nights of 10 instead of 1, or 3 points more vivid out of 10. The page compares what you wrote down in the mornings, and says how often luck alone makes such a difference.

| On nights it never saw, of 30 people ([sleep-accel](https://physionet.org/content/sleep-accel/1.0.0/)) |                            |
| ------------------------------------------------------------------------------------------------------ | -------------------------- |
| Minutes with sound that were dream sleep                                                               | 69% (60 to 78), chance 30% |
| Minutes with sound that they were awake                                                                | 6%                         |
| Dream sleep that got sound                                                                             | 39%                        |

They wore another watch, so how good it is on yours is not known.

- **The sound** is a 500 Hz tone that swells and fades 40 times a second. A plain 40 Hz tone is too deep for a phone's speaker. It fades in over 30 seconds, plays for 15 minutes at most and 90 in a night, and stops when your wrist moves or the data stops coming.
- **How loud:** 15 dB above what you just barely hear. Below that the brain hardly follows it ([Ross et al., 2000](https://scispace.com/pdf/a-high-precision-magnetoencephalographic-study-of-human-leibg2498j.pdf)). From about 35 dB in the room, sound starts to disturb sleep ([WHO](https://www.who.int/europe/publications/i/item/9789289041737)).
- **Leave it out** if you have epilepsy or ever had a seizure, or if your ears ring. Trials of 40 Hz sound and light leave such people out, and [in one](https://www.medrxiv.org/content/10.1101/2023.03.23.23287637v1), 15% of the people with it got ringing ears and 22% headaches.
- **Battery:** the watch sends live from two hours after you start, and the page stops at 25%.
- **Your answers** stay in the app or the browser where you wrote them. The server doesn't get them, and they go when you delete the app.

`scripts/make-rem` trained the model (`apps/api/public/night/rem.json`) on [Walch, 2019](https://physionet.org/content/sleep-accel/1.0.0/), which is free under the [ODC Attribution License](https://physionet.org/content/sleep-accel/view-license/1.0.0/).

## Breathing rate

The watch doesn't measure breathing. `packages/breathing` works it out from what the watch records anyway: with each breath the light signal rises and falls, the pulse gets stronger and weaker and faster and slower, and the wrist moves a little. If those agree on one rate, that's the answer. It's an estimate, not a medical measurement.

| Tested on                                                                                                                    | Off by, on average   | Within 2 breaths | Had an answer                     |
| ---------------------------------------------------------------------------------------------------------------------------- | -------------------- | ---------------- | --------------------------------- |
| Wrist against a chest belt, 8 people by day ([PPG-DaLiA](https://archive.ics.uci.edu/dataset/495/ppg+dalia))                 | 0.7 breaths a minute | 92%              | 25% of the time the arm was still |
| Finger against chest and belly belts, 10 people asleep ([CAP Sleep Database](https://physionet.org/content/capslpdb/1.0.0/)) | 1.1 breaths a minute | 84%              | 44% of the time                   |

It wasn't tuned on these people, but on others from the same recordings. None of them wore this watch, so how far off it is on yours is not known. To check, sit still for three minutes, count your breaths for the last one, and compare.

- **No answer** while the arm moves, off the wrist, across a gap in the data, or where the signs disagree. It never fills those in. By day that is most of the time.
- **It needs a minute:** an answer is made from 62 seconds, so the live value starts after that, and a sudden change shows late.
- **From 8 to 30 a minute.** Slower breathing, as in some breathing exercises, gives no answer, or sometimes a rate that is too high. If you hold your breath now and then, it shows the rate between the holds.
- **The rotation sensor** isn't used, because half of it is missing at night.

## The phone app

- **Now:** your body in 3D, and a card for each metric. A green dot means that the value is from this moment. Without one it's the last value of today, with its time. The watch sends every sample only while this page is open.
- **History:** a chart for each metric, for a day or a week. Touch a chart to read one place. Drag across it to mark a time, and give it a label or a note; **Look closer** shows the marked time in more detail, where your finger is more exact. Where there is no data, the chart stays empty. A day also has its phone use and what the server stored.
- **Settings:** your watches, SparkyFitness, what this phone adds, and your account.

## Your body in 3D

The first page of the phone app, or `https://YOUR-SERVER/body/` in a browser, shows a 3D body in your shape with what the watch measures at that moment. `https://YOUR-SERVER/body/?demo` shows it with made-up values, without a login.

| Measured by the watch                                | Where you see it                                         |
| ---------------------------------------------------- | -------------------------------------------------------- |
| Heart rate, and each beat if the watch sends `beats` | The heart contracts and a pulse runs through the vessels |
| Light signal (`ppg`)                                 | The wave, and the green light under the watch            |
| Skin temperature                                     | The color of the skin around the watch, and only there   |
| Acceleration                                         | Rings around the wrist                                   |
| Room light                                           | How bright the skin is lit                               |

**Guessed from the wrist:** [the pose](#how-the-body-moves).

**Only drawn:** the organs, the vessels, the breathing (at your [estimated rate](#breathing-rate) while there is one, and otherwise at 14 a minute) and the speed of the pulse, which is slowed down about five times so that you can see it. None of this is a medical measurement.

- **Your shape** comes from what you type: gender, height, weight, age and, if you know it, body fat. The body gets exactly that height, and a volume that fits your weight. It can't know your proportions or your face.
- **From SparkyFitness:** connect your own [SparkyFitness](https://github.com/CodeWithCJ/SparkyFitness) (1.8 or newer) in the phone app, and the body takes the newest weight, height and body fat from it each time you open the app. What SparkyFitness doesn't have stays as you typed it. Make a **Read-only** key for this. In a browser the body has the measures from the last time you opened it on the phone.
- **Trained muscles** glow violet, by the working sets of the last 7 days in SparkyFitness, and the most from 10 sets on. It counts the main muscle of each exercise. Where they lie is a sketch. Only the phone app shows them, and this server never gets them. If your workouts come from Hevy, SparkyFitness has to have synced them first.
- **Body fat** is calculated if you leave it empty, from the other four ([Deurenberg, 1991](https://pubmed.ncbi.nlm.nih.gov/2043597/)), give or take 4 points. It's too high for very muscular people. Other gets the male body and the male formula.

The page is `apps/api/browser` (three.js, no bundler). In the phone app it gets the values from the app, so your login never goes into the page. `scripts/make-body/make.py` made the models in `apps/api/public/body`.

### How the body moves

A small model guesses the whole pose from the movement of the wrist, and the body takes it about half a second later than the other values.

- **Measured:** how the forearm with the watch is tilted. On the whole screen, the number is under the body.
- **Guessed:** everything else about the pose. Which way you face and how high you are, nobody can tell from a watch: the body always faces you and stands on the floor.
- **How good:** on 14 subjects of Carnegie Mellon's recordings that it never saw, with signals computed from the recordings, the joints are 8 cm off on average. A body that never moves is 11 cm off. Walking is best (6 cm). It recognises 28% of sitting and squatting, and mostly misses lying.
- **Your watch:** under **Edit**, choose the wrist, and where the side with the buttons points. Let the arm hang: the forearm has to point down. If it points up, choose the other side.
- **Without the gyroscope**, which goes quiet while the watch sleeps, it goes on with the accelerometer.
- **Without live samples** the body just stands. An older watch app, which sends one value every few seconds, only lifts the forearm.

The model (`apps/api/public/body/pose.bin`, 1.3 million numbers) runs in the page. `scripts/make-pose` trained it on [CMU's motion capture database](https://mocap.cs.cmu.edu), which is free for any use, in 42 minutes without a graphics card. It has learned to use a phone in a pocket too, but the page doesn't do that yet.

## Run it on your computer

Needs Node 22.13+, pnpm and Docker.

```sh
pnpm install
docker compose up -d
cp apps/api/.env.example apps/api/.env
pnpm build
cd apps/api && DATABASE_URL=postgres://postgres:postgres@localhost:5432/bodystream pnpm db:migrate && cd ../..
pnpm dev
```

- **Tests:** `DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres pnpm test`. They make and drop their own databases.
- **Phone app:** `cp apps/phone/.env.example apps/phone/.env`, then `pnpm --filter @bodystream/phone android`.
- **Watch app without a watch:** `pnpm --filter @bodystream/watch install:demo` puts a version with made-up signals on a Wear OS emulator. An emulator counts as charging, so run `adb shell dumpsys battery unplug`.

## Put it on your phone

[Obtainium](https://github.com/ImranR98/Obtainium) installs the app from this repo's [releases](https://github.com/yogevlahyani/bodystream/releases) and tells you when there is a new one. It needs a 64-bit Android phone.

1. Install Obtainium.
2. On the phone, open **[Add Bodystream to Obtainium](https://apps.obtainium.imranr.dev/redirect?r=obtainium://add/https://github.com/yogevlahyani/bodystream)**. Or press **Add App** in Obtainium and paste `https://github.com/yogevlahyani/bodystream`.
3. Install it, and let Obtainium install apps when Android asks.
4. In Bodystream, type the address of your server, which has to start with `https://`. For a new account you also need that server's sign-up code.

The app has no server built in, so one download works with anyone's server.

Obtainium runs on the phone and can't install or update the watch app. The next section covers that one.

## Put it on your watch

1. Download the Samsung Health Sensor SDK (1.4.1) from [Samsung](https://developer.samsung.com/health/sensor/overview.html) and copy its `.aar` file to `apps/watch/app/libs/`, under any name. Without it the build stops. Git ignores it, because Samsung's licence covers it.
2. On the watch, open Settings, Apps, Health Sensor Service, tap its title about ten times and turn on **Developer mode**. Without a Samsung partnership the SDK works only that way.
3. Turn on developer options and wireless debugging on the watch, and connect with `adb pair` and `adb connect`.
4. Install: `cd apps/watch && ./gradlew :app:installSamsungDebug -Pbodystream.server=https://YOUR-SERVER`
5. On the watch, open **Bodystream**, press **Pair with phone** and type the code into the phone app. Then press **Record** and allow the sensors, choosing "all the time" when it asks.

To update the watch app, `git pull` and do step 4 again. Then open **Bodystream** on the watch and check that it says **Recording**. If it closes at once, restart the watch: Android can get stuck on closing the old version. The pairing and what still waits to be sent stay.

![The watch app: pairing code, recording, an ECG and the settings](docs/watch.png)

If a sensor gives nothing, the watch says why under **Recording**, and so does the phone.

While the phone app is open, the watch sends every sample as it comes, which uses more battery. **Behind your watch** in the phone app shows how late they arrive; tap it to see how much of that is the watch and how much is the way. The recordings go every half hour, whether anyone is looking or not.

Anyone can have an account, but each watch needs steps 1 to 4. The releases have no watch app, because Samsung has to approve and sign off an app with its SDK before anyone hands it out.

## What the phone can add

All of this is off until you turn it on under **Settings** in the app (Android only). It uses the same clock as the watch.

| What      | What the server gets                                                                                      | Permission it needs                     |
| --------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| Phone use | The name of the app in front and when the screen was on, from when to when. Never what is in the app      | **Usage access**, in Android's settings |
| Places    | The names you give to places, and when you were there. The locations stay on the phone and are never sent | **Location, all the time**              |
| Notes     | What you write, and the time it is about                                                                  | None                                    |
| Motion    | How the phone moves, turns and lies, all day                                                              | **Notifications**, to show it records   |

- **Restricted setting:** if Android won't let you turn on usage access, open the app's info, press the three dots and choose **Allow restricted settings**.
- **Battery:** only **Motion** runs all the time. For the others, Android itself keeps the record of phone use and watches the places. The app reads and sends it every few hours, and when you open it. It then also checks once where the phone is, because Android can miss that you left a place.
- **Accuracy:** Android can notice a place some minutes late. A place is a circle of 120 m.
- **Turning it off:** the switch stops it. **Delete motion** and **Delete phone use and places** remove what the server has. Signing out turns everything off, forgets the places on that phone and first sends the motion that still waits.

### Motion

With the phone in your pocket, this shows what your legs do, which a watch can't see. The files come in the same way as the watch's, under their own names:

| Stream                | Rate  | Columns                                                       |
| --------------------- | ----- | ------------------------------------------------------------- |
| `phone_accelerometer` | 50 Hz | x, y, z in m/s², with the pull of the earth                   |
| `phone_gyroscope`     | 50 Hz | x, y, z in rad/s                                              |
| `phone_orientation`   | 50 Hz | x, y, z, w: a quaternion from the phone to east, north and up |

- **Lying still:** after 30 seconds without a movement it keeps one sample a second, because the rest would say the same. Still means that no axis changed by more than 0.3 m/s². When the phone moves again, it keeps everything from 2 seconds before. A gap of more than about a second means that samples are missing.
- **With the screen off:** some phones have sensors that wake the processor in time. On the others the app keeps it awake while the phone moves, which costs more battery. There the start of a movement can be missing if the phone's own detector notices it late. The app says under the switch which kind yours is, and how much is missing.
- **Sending:** on Wi-Fi, once an hour. Until then it waits on the phone, up to 1 GB.
- **Size:** calculated from made-up signals, about 5 MB for an hour of walking, 2.6 MB for an hour in the pocket of someone who sits but keeps moving a little, and next to nothing lying still.
- **The clock:** each device stamps its samples with its own, in Unix time. A Galaxy Watch [takes its time from the phone](https://www.samsung.com/us/support/answer/ANS10003362/) while they are connected, but how close the two stay isn't measured. To line them up exactly, compare the steps, which show in both.
- **If it stops:** set the battery use of Bodystream to **Unrestricted** in Android's settings.
- **Left out:** it doesn't know which pocket the phone is in, or whether it's in a bag or a hand. Use a label for that.

## Connect Claude to it

The server speaks [MCP](https://modelcontextprotocol.io), so an assistant can answer questions about your data and compare it with what your other connectors know.

1. In Claude, add a custom connector with the address `https://YOUR-SERVER/mcp`. Leave the advanced settings empty.
2. Press **Connect**, sign in with your Bodystream account and press **Allow**.

| It can ask for    | What it gets                                                                                  |
| ----------------- | --------------------------------------------------------------------------------------------- |
| `get_status`      | First and newest data, whether the watch records, the metrics and the names of labels         |
| `get_averages`    | Average, lowest and highest per minute, 5 or 15 minutes, hour or day, up to 31 days at a time |
| `compare_periods` | The same as one line for each workout, night or label, up to 50                               |
| `list_labels`     | Your labels                                                                                   |
| `list_activity`   | Your notes, when you were at the places you named, and when the phone's screen was on         |

| It can also                                  | What that does                                                       |
| -------------------------------------------- | -------------------------------------------------------------------- |
| `save_label`, `change_label`, `delete_label` | Saves what you told it about a time, and fixes or removes that again |

The metrics are heart rate, heart rate variability, breathing rate, movement, rotation, steps, skin and ambient temperature, light, air pressure and blood oxygen. The server makes the per-minute numbers when a file arrives, and for older files after it starts.

- **Missing data stays missing:** every average of a steady sensor comes with `coverage`, the share of the time that has usable data. An empty stretch is `null`, never a guess. Steps, light and temperatures arrive only now and then, so they have no coverage of their own.
- **Movement** is the spread of the acceleration within a minute, in milli-g. **Variability** is RMSSD from the watch's own beat intervals, without jumps of more than a fifth. Trust it at rest, not while moving.
- **It gets** no raw samples, and not which apps you use.
- **It changes only labels that it saved itself.** One that you made in the watch or phone app is out of its reach, and so is one of Claude's as soon as you change it in the app.
- **A no counts too:** ask Claude to guess when you coughed, and answer. A yes becomes the label `Cough`, with the place on the body and the strength if you say them, and a no becomes `No cough`. A time that nobody asked about has no label.
- **Connected before Claude could save labels?** It goes on reading. To let it save too, press **Disconnect** and **Connect** for the connector in Claude, and **Allow** again.
- **To end it,** open `https://YOUR-SERVER/connect`, sign in and press **Disconnect**. It works at once.

## Deploy

The server is one container (`apps/api/Dockerfile`, built from the repo root). It needs Postgres and an S3 bucket.

- **Before each release:** `node dist/migrate.js`
- **Health check:** `/health`
- **Variables:** see `apps/api/.env.example`

On Railway: a Postgres, a bucket and this repo in one project, with **Wait for CI** on, so that `main` goes live only after the tests pass.

**Who can sign up:** only people who know `SIGNUP_CODE`. Change it at any time. Empty means nobody. Connecting an app needs an account and never makes one.

### Forgotten passwords

**Forgot password?** in the phone app and on `/connect` mails a link that sets a new password. The server sends it through [Resend](https://resend.com), whose free plan is enough:

1. In Resend, verify a domain of yours and leave click tracking off for it.
2. Make an API key with **Sending access** for that domain.
3. Give the server both variables: `RESEND_API_KEY`, and `MAIL_FROM` with a sender at that domain, like `Bodystream <bodystream@example.com>`.

Without them everything else works, and **Forgot password?** says that this server can't send email. Whoever runs it can still set a password with this command, inside the server's container and in a terminal. It asks for the email and the new password, and shows nothing while you type the password.

```sh
railway ssh -- node /app/dist/set-password.js                # on Railway, in the linked project
docker exec -it YOUR-CONTAINER node /app/dist/set-password.js  # anywhere else
```

Both ways sign out every phone and browser of that account. Paired watches keep recording and uploading, and connected apps stay connected.

## Release the phone app

Every change to the phone app on `main` becomes a signed release by itself (`.github/workflows/release-phone.yml`). It needs a key, made once:

1. In a clone of this repo, with [`gh`](https://cli.github.com) signed in, run `scripts/make-signing-key.sh`. It makes the key on your computer and puts it in the repo's secrets as `RELEASE_KEY` and `RELEASE_KEY_PASSWORD`.
2. Keep a copy of both in your password manager. Android takes updates only from the same key, so without it everyone has to remove the app and install it again.
3. In **Actions**, run **Phone release**. From then on it runs by itself.

A fork needs its own key, and its own app id in `apps/phone/app.json`.

## Get your data out

```python
import gzip, json, numpy as np, requests

URL = "https://YOUR-SERVER"
login = requests.post(f"{URL}/api/auth/sign-in/email", json={"email": "...", "password": "..."})
me = {"Authorization": f"Bearer {login.headers['set-auth-token']}"}

def read(raw):
    raw = gzip.decompress(raw)
    size = int.from_bytes(raw[4:8], "little")
    at, streams = 8 + size, {}
    for s in json.loads(raw[8:at])["streams"]:
        streams[s["name"]] = columns = {}
        for name, kind in s["columns"]:
            columns[name] = np.frombuffer(raw, {"i64": "<i8", "i32": "<i4", "f32": "<f4"}[kind], s["count"], at)
            at += columns[name].nbytes
    return streams

after = 0  # keep the last id somewhere, and next time you get only what is new
while blocks := requests.get(f"{URL}/v1/blocks", headers=me, params={"after": after}).json()["blocks"]:
    for block in blocks:
        streams = read(requests.get(f"{URL}/v1/blocks/{block['id']}", headers=me).content)
        print(block["startsAt"], {name: len(c["t"]) for name, c in streams.items()})
        after = block["id"]
```

`t` is Unix time in milliseconds. `GET /v1/blocks` gives up to 500 at a time and also takes `from` and `to`.

### Averages

`GET /v1/averages?from=…&to=…&every=15` gives every metric in rows of 15 minutes, up to 31 days and 400 rows at a time. `rows[i]` starts `i * every` minutes after `from`, and is `[average, lowest, highest]`, or `null` if there is no usable data. Steps have only a sum, and heart rate variability only one value. `whole` is the same for the whole time, and `waiting` counts files whose averages aren't made yet. The units are in [`minutes.ts`](apps/api/src/minutes.ts).

### Labels, for training a model

Press **Label** on the watch when something starts, pick a name, and press again when it ends. On the phone you can name, fix and delete labels, and make new ones by dragging across a chart under **History**. A label that nobody ended gets no end, and you can add it on the phone. Labels use the same clock as the samples, so this gives each one with everything the sensors recorded meanwhile:

```python
from datetime import datetime

def ms(text):
    return datetime.fromisoformat(text).timestamp() * 1000

for label in requests.get(f"{URL}/v1/labels", headers=me).json()["labels"]:
    if not label["name"] or not label["endsAt"]:
        continue
    start, end, parts = ms(label["startsAt"]), ms(label["endsAt"]), {}
    during = {"from": label["startsAt"], "to": label["endsAt"]}
    for block in requests.get(f"{URL}/v1/blocks", headers=me, params=during).json()["blocks"]:
        for name, c in read(requests.get(f"{URL}/v1/blocks/{block['id']}", headers=me).content).items():
            keep = (c["t"] >= start) & (c["t"] < end)
            parts.setdefault(name, []).append({k: v[keep] for k, v in c.items()})
    samples = {name: {k: np.concatenate([p[k] for p in ps]) for k in ps[0]} for name, ps in parts.items()}
    print(label["name"], {name: len(c["t"]) for name, c in samples.items()})
```

A connected app can save labels too, and they come out here with the rest. `Cough` has `No cough` as its opposite: someone was asked about that time and said no. Take only those as examples without it, because time without a label is time that nobody said anything about. `place` (words, like `chest`) and `strength` (1 to 10) are there if the person said them, and otherwise `null`.

### NormWear, for training on your labels

`apps/normwear` is a job that runs once a day. It shows your raw light signal and movement to [NormWear](https://github.com/Mobile-Sensing-and-UbiComp-Laboratory/NormWear), a model that other people trained on body signals, and keeps what comes out: a list of numbers for each minute that says what the signals looked like. By themselves they mean nothing: a small classifier has to learn from your labels what they stand for.

- **One look a minute,** 15.6 seconds long. Minutes off the wrist, on the charger or with a gap are left out: it needs a good pulse reading no more than 2 minutes away.
- **What it writes:** `USER/normwear/2026-03-01.npz` in the bucket, one for each day in UTC. Deleting the account deletes them too.
- **It catches up:** each run does all days that are over and have no result, or got more data since. To make a day again, delete its file.
- **It only reads** the database, and never touches the recordings.

| In the file       | What                                                                                                             |
| ----------------- | ---------------------------------------------------------------------------------------------------------------- |
| `t`               | When each look starts, in Unix milliseconds, by the same clock as the samples and your labels                    |
| `numbers`         | 768 for each look and channel                                                                                    |
| `average`, `size` | The average and the strength of each channel in raw units, which NormWear doesn't see: how the arm lay and moved |
| `channels`        | `ppg` (the green light), then `x`, `y` and `z` of the accelerometer                                              |

**Is it worth it?** A little, so far. Telling 8 everyday activities apart (sitting, stairs, table soccer, cycling, driving, lunch, walking, working) in people it never saw, with the signals thinned out to what this watch records:

| F1, averaged over the activities, higher is better | All labels | 10 labels each |
| -------------------------------------------------- | ---------- | -------------- |
| NormWear's numbers, with `average` and `size`      | 0.75       | 0.56           |
| Simple statistics of the same 15.6 seconds         | 0.69       | 0.53           |
| Both                                               | 0.76       | 0.58           |

That is one look a minute of 15 people ([PPG-DaLiA](https://archive.ics.uci.edu/dataset/495/ppg+dalia)), three left out at a time, with ridge regression. They wore another watch. A random forest on the simple statistics got 0.73 with all labels. So always compare with simple statistics, too.

To get the numbers of a label, take those with `t` between its start and end:

```python
day = np.load("2026-03-01.npz")
during = (day["t"] >= start) & (day["t"] < end)  # as in the loop above
numbers, average, size = (day[name][during] for name in ("numbers", "average", "size"))
x = np.concatenate([numbers.reshape(len(numbers), -1), average, np.log(np.maximum(size, 1e-6))], 1)
```

**On Railway:** add a second service from this repo to the same project, with the root directory `apps/normwear`, the cron schedule `30 1 * * *`, the restart policy **Never**, and `DATABASE_URL` and the `S3_…` variables of the server. A day with 18 hours on the wrist took it 42 minutes with 4 processors and 1.1 GB of memory, which costs about 6 cents, and 6 MB in the bucket.

`GET /v1/activity` gives phone use, places and notes, oldest first, up to 5,000 at a time. It takes `kind` (`app`, `screen`, `place` or `note`), `from` and `to`.

## How it keeps data safe

- **From other users:** every query takes the user from the login, never from the request. The database also refuses a block whose user doesn't own the device. `apps/api/test/api.test.ts` checks that one person can't see, change or upload into another's data.
- **On the watch, and on a phone that records its motion:** it holds a token that can only upload, for that device only. **Remove** in the phone app ends it. The server keeps only its hash.
- **From apps:** an app signs in with OAuth, never with your password. Its token opens only `/mcp`, and only your data. There it reads, and with your permission it saves labels and changes or deletes the ones that it saved. No app can register itself: the server accepts only those in `MCP_CLIENTS`, which is Claude unless you change it. `apps/api/test/mcp.test.ts` checks this.
- **From loss:** samples become a file every 5 minutes, and a file leaves the watch only after the server has stored it. Without a network it keeps up to 1 GB, about two weeks. A crash loses the last minutes.
- **What the server can see:** everything. The samples, labels, notes, app names and place names are not encrypted against whoever runs the server or the bucket.
- **Your shape:** height, weight, age, gender and body fat are health data too. They go only to your own account, and never into a log. A SparkyFitness key stays in the phone's key store: the phone reads from SparkyFitness itself, and this server never sees the key.
- **Deleting an account** removes its files and rows.
- **A forgotten password:** the link goes only to the account's own email, works once and ends after an hour. The answer is the same whether the email has an account or not. An account gets at most 3 links an hour. See [Forgotten passwords](#forgotten-passwords).
- **Blocks that wait on a watch** go to the account it is paired with at that moment. Upload before you hand the watch to someone else.

## License

[MIT](LICENSE), except the 3D models: the body is from MakeHuman (CC0) and the organs are from HuBMAP ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). [Credits](apps/api/public/body/CREDITS.md). NormWear's weights, which the job downloads when it is built, are under [Apache 2.0](https://github.com/Mobile-Sensing-and-UbiComp-Laboratory/NormWear/blob/main/LICENSE). Samsung's SDK is not part of this repo and has its own terms. This project has no connection to Samsung.
