# User guide: the Mensa Co-Creation Simulator

This guide is for everyone: architects, students, Mensa staff, decision makers. No programming knowledge needed.

---

## 1. What is this, in one paragraph?

You draw a Mensa (the room, the counters, the tables) and the app "plays" a normal day in it many times over. Hundreds of virtual students arrive, queue for food, pay, look for a seat, eat, study, make calls or chat, and leave. Along the way the app measures what they experience: **how long they queue, whether they find a seat, how loud it is where they sit, whether it is bright enough, and whether the sun blinds them.** Change the layout, run it again, and compare. That way you can test ideas such as "more cashiers", "a quiet study corner" or "acoustic panels" before moving a single real table.

---

## 2. Starting the app

1. Ask whoever set it up to run the start script once (see the README), or double-click/run `start.ps1` (Windows) or `start.sh` (Mac/Linux).
2. Open **http://127.0.0.1:8000** in your browser.
3. The app opens the **BHT Mensa** layout. Pick another one in the drop-down at the top left: TU Mensa, or the two concept layouts.

The top bar has four tabs: **Design**, **Results**, **Compare**, **Personas**.

---

## 3. Design: drawing your Mensa

### The floor plan
- The big drawing in the middle is the floor plan, seen from above. Each grid square is 1 × 1 m. The scale bar at the bottom shows 5 m.
- **Click** anything to select it; its settings appear on the right.
- **Drag** to move it. It snaps to half-metre steps; hold **Alt** for finer steps.
- **Keyboard:** `R` rotates by 90°, `Shift+R` by 15°, `Delete` removes the item, `Ctrl+D` duplicates it, `Ctrl+Z` undoes, arrow keys nudge it.

### Adding furniture (left panel)
Click a piece of furniture in the **Furniture palette** to drop it in the middle of the room, then drag it where you want. You'll find standard, square (6-seat), round, two-seat and long tables, sofas, armchairs, whiteboard tables, acoustic dividers and phone pods.

Want something special? Open **Create custom furniture**, type the size, tick what it offers (power socket, whiteboard, …) and choose its **time-based modes**. For example, "2 laptop seats until 11:00, then 4 lunch seats".

### Adding fixed parts of the room (right panel, when nothing is selected)
Click an empty spot on the plan, then use the buttons:

| Button | What it is | What it does in the simulation |
|---|---|---|
| **+ Door** | a level entrance | escape route and step-free access |
| **+ Stairs** (choose *entrance* / *exit*) | a staircase | where people come in and leave; also an escape route |
| **+ Elevator** | a lift | step-free access (the app warns you if a floor only has stairs) |
| **+ Window wall** | glass façade | daylight and sun glare; window seats are popular |
| **+ Light** | ceiling or pendant lamp | adds light around it |
| **+ Outlet** | power socket | laptop users need one within 3 m |
| **+ Column** | pillar | an obstacle |
| **+ Food line** | a serving counter | people queue here for their meal; lines with the same *offering* (e.g. "main") are interchangeable |
| **+ Cashier lane** | a lane ending at a till | everyone pays here; can include a salad/dessert stop |
| **+ Tray station** | tray & cutlery carts | marks where trays are picked up |
| **+ Dish return** | tray/dish conveyor | people queue here to return trays before leaving |
| **Yoghurt / Cake / Dessert / Coffee / Fruit / Salad / Soup / Water refill** | self-service stations | people stop here before paying (water: after paying), and small queues can form |
| **+ Floor zone** | e.g. a wooden "island" floor | visual only |

Select any of these to change its size, name, opening times, how fast it serves, or how many people fit in its queue area.

### Room settings (right panel)
- **Layout name / Save / Save as…**: saved layouts stay available after restarting the app.
- **Room template** or **Set rectangle**: change the room shape.
- **Acoustics**: how echoey the room is (γ) and whether it has ceiling sound panels (baffles).
- **Light & sun**: general lighting level (lux) and which compass direction the top of your plan faces. This decides where the sun comes in.
- **demand ×**: more or fewer visitors overall.

### The live check (badge above the plan)
While you edit, the app constantly checks the layout:
- **Collisions**: furniture overlapping walls, columns, counters or each other (red outline).
- **Fire escape**: every table must be near a continuous **1.2 m wide** walkway to a door or staircase. Click **Egress check** to see the walkways in green.
- **Power**: laptop tables more than 3 m from a socket.
- **Step-free access**: warns if only stairs lead in.

Click any message in the list under the plan to jump to the problem.

---

## 4. Running a simulation (right panel, top)

| Setting | Meaning | Tip |
|---|---|---|
| **seeds** | how many virtual days to play | 20 is a good default; more gives steadier numbers |
| **absorption γ / ceiling baffles** | how much the room swallows sound | try baffles on/off to see the effect of acoustic panels |
| **closing** | 14:30 or 18:00 (extended co-creation) | |
| **demand ×** | visitor volume | 1.5 = a busy exam week |
| **weather** | sunny, partly cloudy, overcast, rainy | changes daylight, glare and how many people stay inside |
| **month** | the time of year | changes how high the sun is |
| **telemetry** | keep a minute-by-minute log for experts | |

Press **Run**. A typical run takes a few seconds, and the app switches to **Results**.

---

## 5. Reading the results

### The headline numbers (top row)
- **Balking rate**: share of visitors who gave up, either because they found no seat or the queue was too long. *Lower is better.*
- **Noise early-exit rate**: share of visitors who left early because it was too loud for them. *Lower is better.*
- **Co-creation & study hours**: total hours people spent studying or working in groups. *Higher is better.*
- **Peak lunch throughput**: the most diners seated within one hour.
- **Circularity score**: share of furniture marked as reused.
- **Mean meal wait**: average time from joining a food queue until paying.
- **Peak queue overflow**: the most people standing outside the marked queue areas, in walkways.

Each number shows "± …": the range you can expect, because every simulated day is a bit different.

### The coloured floor plan
Switch the view with the buttons above the plan:
- **Occupancy heatmap**: how full each table was (morning vs lunch).
- **Acoustic stress**: a noise map; red dots mark where people left because of noise.
- **Light & glare**: how bright each seat was (numbers in lux); orange dots mark seats where the sun dazzles.
- **Balking map**: which seats people wanted but could not get.
- **Queues**: each counter, station and cashier, with its longest queue compared with the space it has. A red ring means the queue spills into the walkway.

Click a table to see all its numbers on the right.

### The chart
It shows how many people are doing what through the day: studying, eating, queueing and so on, plus the noise level (dark red line). Use **By persona** to see, for example, whether the early studiers are pushed out when the 11:30 lunch wave arrives. **Queues** shows queue lengths over time.

### How much light is enough?
Rule of thumb: about 200 lux is fine for eating, while reading and laptop work need about 500 lux. Seats near windows easily get 1,000+ lux on a bright day, while seats deep inside a winter hall may only get the ceiling lighting.

---

## 6. Compare: which layout is better?

Every run is saved. On **Compare** you see the runs side by side, by default the latest run of each layout. The best value in each row is highlighted green. Tick or untick runs at the bottom to choose what to compare, download the minute-by-minute log, or delete old runs.

---

## 7. Personas: who visits the Mensa?

A **persona** is a type of visitor, for example "Early Morning Deep-Work Student" or "Post-Lecture Master Student". The app comes with six, and you can change them or add your own:

1. Go to **Personas**, then **+ Add persona** (or **Duplicate** an existing one).
2. Fill in the form:
   - **When they arrive**: time windows. Several are allowed, for example morning and afternoon.
   - **Group size**: how likely they come alone, in pairs, and so on.
   - **What they do**: a sequence such as "study 3 h, then eat 25 min". You can make a step optional ("chance") and say what they buy.
   - **Comfort & needs**: how much noise they tolerate, how long they search for a seat or wait in a queue, how much light they need, whether they need a socket or whiteboard, whether sun glare bothers them.
   - **Food choices**: which counters they prefer and how likely they are to grab yoghurt, cake, coffee, water and so on.
3. Press **Save personas**.

**Nothing gets lost:**
- Saved personas are stored on the server and used by every future run, even after you close and restart the app.
- **Save as set…** stores the current personas under a name, for example "Survey WS 26/27" or "Exam week". **Load persona set…** switches back at any time.
- **Export / Import JSON** moves personas between computers or shares them with your team.
- Every run remembers which personas it used, so old results stay reproducible.
- **Reset to seed** brings back the original six.

---

## 8. Good questions to try

- What happens to queues if we add a fourth cashier? Add a cashier lane, run, then compare.
- Do ceiling panels keep the studiers in after 11:30? Run with and without baffles.
- Which seats are too dark in December? Set the month to Dec and weather to overcast, then use **Light & glare**.
- Is the veg line a bottleneck? Use **Queues** and look for a red ring at Line 5.
- How does a rainy exam week feel? Set weather to rainy and demand × to 1.3.

---

## 9. Good to know

- The **BHT and TU layouts** are approximations based on descriptions and public photos: room sizes, table counts, counter positions and serving speeds are estimates. If you know better, correct them in the editor and save. The technical documentation lists exactly what is estimated.
- The app simulates **one floor**. Galleries and upper rooms are not included.
- It is a **model**: use it to compare options ("A is better than B"), not to predict exact minutes.
