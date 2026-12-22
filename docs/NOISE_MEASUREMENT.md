# Measuring the noise in the BHT Mensa

The simulation's noise numbers (how loud the hall gets, who leaves because of it) are estimates until they are checked against a real measurement. One lunchtime with a phone is enough to calibrate them.

## What you need

- A phone with a sound level app that shows **dB(A)** and an **average over time (Leq)**, for example *NIOSH SLM* (iPhone, free) or *Sound Meter* / *Decibel X* (Android). Phone microphones are good to about ±2–3 dB, which is fine for this.
- If the app can be calibrated, leave it at the factory setting; use the same phone for all readings.
- 30 minutes before you start: check that the app reads roughly 30–40 dB in a quiet room and 60–65 dB at normal talking distance from someone speaking.

## How to measure

1. **Pick 2–3 spots** in the seating area: the middle of the hall, near the windows, and one near the food counters. Not right next to the dish return or a counter (the model's level is the average over all seats, not the loudest corner). Spread the spots over areas where people sit; the stairs and the serving area do not count.
2. Hold the phone at **chest height, at arm's length**, microphone free, not next to your own table's conversation.
3. At each spot, record the **average over 2 minutes (Leq)**, not the maximum.
4. **When:** every 30 minutes from 10:30 to 14:00, and especially at the lecture breaks (around 11:30, 12:15 and 13:15). More times give a better fit; at least 4 times with people in the hall.
5. **One reading with the hall (almost) empty**, after closing or before opening: this is the background level (ventilation, kitchen). Mark it `empty`.
6. If you can, note roughly how many people are in the hall (`people` column: a number, or `empty`).
7. A normal semester day, not an exam week or a holiday.

## The file

Copy `data/bht_noise_measurements_template.csv` to `data/bht_noise_measurements.csv` and fill in one row per reading:

```csv
date,time,spot,dba,people,note
2027-01-12,11:30,middle,63.5,120,
2027-01-12,11:32,window,61.0,120,
2027-01-12,12:15,middle,70.2,300,lecture break
2027-01-12,15:00,middle,44.0,empty,after closing
```

| Column | Meaning |
|---|---|
| `date` | day of the measurement |
| `time` | clock time in the middle of the 2-minute reading (HH:MM) |
| `spot` | where in the hall (free text) |
| `dba` | the 2-minute average in dB(A) |
| `people` | rough number of people, or `empty` for the background reading |
| `note` | anything unusual (event, music, exam week …) |

Readings within the same few minutes at different spots are averaged (as sound energy, not as plain numbers).

## Run the calibration

```bash
cd backend
python scripts/calibrate_bht_noise.py            # about 1-3 minutes
```

It does three things and repeats the last two once, because they affect each other (people who stay longer make the hall louder):

1. **Background level** of the room = your `empty` readings.
2. **How quickly sound fades with distance** (`absorption_gamma`, lower = louder hall) is tuned until the simulated level (average over all seats) at your measured times matches your readings on average.
3. **The visitors' noise limits** are shifted up or down together until as many people leave because of noise as in the survey (6 of 22 answers name "too loud" as a reason to leave early, 27 %). Until then the limits are 5 dB above the first estimate, which gives that 27 % with the assumed loudness of the hall; the measurement replaces this value.

The result is saved in `backend/app/data/calibration_bht_mensa.json` (with a table of measured vs simulated level per time) and the BHT Mensa layout and visitors are rebuilt with it. Commit that file and the measurement CSV together.

`--seeds 8` makes the fit steadier (and slower).

## What it does not change

- The TU hub (no measurement there yet; the same steps would work with its own file).
- How loud each activity is (eating in a group, talking, calls): the measurement fits the hall as a whole. If the fit table shows the model too loud at some times and too quiet at others (more than about 3 dB either way), the activity levels themselves may be off; that needs readings at more times.
