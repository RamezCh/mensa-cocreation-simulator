# User guide: the Mensa Co-Creation Simulator

This guide is for everyone: architects, students, Mensa staff, decision makers. No programming knowledge needed.

**Contents:** [1 What is this](#1-what-is-this-in-one-paragraph) · [2 Starting the app](#2-starting-the-app) · [3 How a visit works](#3-how-a-visit-works) · [4 Design](#4-design-drawing-your-mensa) · [5 Running a simulation](#5-running-a-simulation-simulate-a-day-right-panel) · [6 Live view](#6-live-view-watch-and-replay-the-day) · [7 Results](#7-results-the-numbers) · [8 Compare](#8-compare-which-layout-is-better) · [9 Personas](#9-personas-who-visits-the-mensa) · [10 Menu](#10-menu-what-the-counters-serve) · [11 Good questions to try](#11-good-questions-to-try) · [12 Good to know](#12-good-to-know)

---

## 1. What is this, in one paragraph?

You draw a Mensa (the room, the counters, the tables) and the app plays a normal day in it, many times over. Hundreds of virtual students, PhDs, staff, professors and guests arrive, queue, pay, look for a seat, eat, study or talk, and leave. You can **watch one of those days live** on the floor plan, and the app measures what everyone experienced: **how long they queued, whether they found a seat and how loud it was where they sat.** Change the layout, run it again and compare. That way you can test ideas such as "a fourth cashier", "a quiet study corner" or "sound-absorbing ceiling panels" before moving a single real table.

---

## 2. Starting the app

1. Run the start script once (see the README): `start.ps1` on Windows, `bash start.sh` on Mac/Linux.
2. Open **http://127.0.0.1:8000** in your browser.
3. The app opens in **Architect** with the TU Co-Creation Hub:
   - **Pick a setup** in the list at the top: *Co-working*, *Empty room*, one of the five **architect's scenarios** (quiet and active, live music, group and focused work, games and recreation, talks and presentations), the comparisons *Co-working (modular chairs)*, *Quiet and active (modular chairs)*, *Quiet and active (modular sofa and cross)*, *Quiet and active (modular desks)* and *Live music (modular sofas)*, the BHT Mensa or one of your own plans. With nothing selected, the right panel shows the architect's description of the setup. The architect's drawings for the five scenarios, which the setups follow:

     | Quiet and active | Live music | Group and focused work | Games and recreation | Talks and presentations |
     |---|---|---|---|---|
     | ![Quiet and active](architect_visuals/web/layout_quiet_active.jpg) | ![Live music](architect_visuals/web/layout_live_music.jpg) | ![Group and focused work](architect_visuals/web/layout_collab_work.jpg) | ![Games and recreation](architect_visuals/web/layout_games.jpg) | ![Talks and presentations](architect_visuals/web/layout_talks.jpg) |

   - **Areas:** in the same panel, switch loud and calm areas on or off. In a calm area nobody makes calls or talks in groups and people speak more quietly; in a loud area teams and talkers prefer to sit. Areas the setup is meant to have are on already.
   - **Simulate** runs 20 simulated days and opens the **Live** tab: the replay of one day, and under it a summary of how full it gets, whether people find a seat, how calm it feels, how well the space is used, the wait for food, who gave up and whether the spiral stairs become a bottleneck, with an hour-by-hour chart. **Results** has the detailed numbers and maps.
   - The floor plan zooms with the mouse wheel, by pinching or with **+ / − / Fit**; drag the floor to move around. A scale bar shows the real size. Labels that don't fit their box at the current zoom are hidden and appear when you zoom in (hover shows the full name).

The tabs at the top follow the order you work in: **Architect → Live → Results**, plus **Compare**, **Menu** and **Personas**. For BHT, this week's menu is loaded automatically.

**The TU hub is a co-creation and co-working space, not a canteen.** There is no food counter, no cashier and no menu. The old steel serving counter stays (it can't be removed) as a low wall, with a curtain on the lounge side against the noise of the hall. Behind it is a **lounge** with two snack machines, a free water fountain and a coffee machine; snack and coffee machines take cash, coins or card, so people pay at the machine and nobody needs a card top-up. A second machine corner stands in the hall by the main entrance, against the outside of the lounge wall: two coffee machines and a snack machine (coffee is what people buy most). In total: 3 coffee machines, 3 snack machines, 1 water fountain. The storage room cannot be walked through, but it holds 16 spare stacking chairs (an assumption): a group that finds no table with enough chairs, and no free chair nearby to pull up, fetches chairs from there (*Chairs fetched from the storage room* in *All numbers*); they go back when the group leaves. The lounge furniture depends on the setup (sofas for co-working, table soccer for games, table tennis for the hackathon). The **storage room** behind the lounge, with its two doors, stays empty. All TU setups share this base room; each setup only adds its own furniture. **Opening hours and visitors:** the hub is open **08:00–20:00** (TU setups pick *Closes at 20:00* automatically). It has its own visitors, built from the Sustain.ALL Hub student survey (20 answers, December 2026) instead of the Mensa personas: *Solo studier* (quiet work and calls, needs a socket, sits by the wall or in a quiet spot), *Project team* (groups of 3–4), *Break between classes* (eat, coffee, talk), *Lounge time* (own food, reading, the sofas) and *Evening meetup* (language café, game night, after 17:30). Their share of visitors, arrival times, group sizes, time per activity, seat preferences and patience come from the survey; the number of visitors per day (about 230) and noise tolerance are assumptions. To change them, open **Personas**, load the set **tu_hub**, edit and save it under the same name: TU runs then use your version. In the live view the visitor journey is shorter (*At the machines → Finding a seat → Eating / Studying / Talking*), and the Results cards show *Coffee & snack purchases* and *Wait at the machines* instead of meal waits.

**Modular high-back chair:** one seat, 60 × 60 cm, seat height 40 cm, with a 2 m high back that closes two sides like an L (the other two stay open) and a socket in the armrest. Groups turn and pull neighbouring modular chairs together (a pair, a cross of four, a circle of up to six), so a group of 3 or 4 can sit together on modular chairs that stand close to each other; the live view outlines them like tables pushed together and turns the chairs towards each other. Chairs borrowed from a nearby table or fetched from the storage room are shown being carried over (orange), and back when the group leaves. The high back blocks about 6 dB of sound (an assumption: less than a 10 dB curtain, because two sides stay open). *Quiet and active* is shown as the architect drew it; *Quiet and active (modular chairs)* is the same plan with its 3 nook desks and 6 informal chairs as modular chairs. In *Group and focused work* (study nooks, each with a small side table), *Games and recreation* (lounge chairs) and *Live music* (the two groups of four far from the stage; the chairs near the stage stay low so people behind can see) the single seats are modular chairs. In the library (*Furniture*) you find the single chair and two ready-made arrangements: **Modular sofa (2 chairs)**, two chairs with their L sides together, so the backs form one long back with closed ends and two people sit side by side; and **Modular cross (4 single seats)**, four chairs with all the L backs meeting in the middle and the seats facing outwards, four separate private seats that a group does not take together. A modular chair can also be **laid down as a table**: the small L side rests on the floor and the big L side is the desk top (2.0 × 0.6 m, 60 cm high), for 1 or 2 people. One long side is closed by the panel on the floor (drawn as a dark strip), so chairs only go on the open side where the legs fit. Joined tables are in the library too: **back to back** (closed sides in the middle, 4 people facing each other), **in a row** (4 people on the open side, closed side against a wall) and **big table** (4 chairs, 8 people). The pieces of an arrangement move and turn together; in the live view they keep their shape. **Modular desk (1 table + 2 chairs)** is made only of modular chairs: one laid down as a table (a surface, no seats of its own) and two chairs on its open side, so 3 modules give 2 seats at a desk instead of 3 seats without one. The top is low for a desk (60 cm, with 40 cm seats). *Quiet and active (modular desks)* turns each group of three informal chairs of the modular version into such a desk (same 9 modules, 7 seats instead of 9). People who study or work in a group prefer a seat with a surface within reach (at a table, or a side table, desk or laid-down chair next to the seat; a low coffee table counts half); eating, talking and calls don't need one.

---

## 3. How a visit works

Every visitor who buys food follows the same journey. The live view counts people at every step and uses the same colours:

0. *(if their card balance is too low)* **Top up the card** at one of the two top-up machines
1. **Take a tray** at a tray cart
2. **Food queue** at the counter that serves the dish they chose (the shortest queue if two counters serve it)
3. *(optional)* **Extras**: salad, dessert, coffee, croissants, or the salad/fruit/yoghurt/cake stop inside a cashier lane
4. **Cashier**
5. **Cutlery & napkins**
6. **Find a seat**
7. **Eat, study or talk** (some do several things in a row)
8. **Return the tray** at the dish return
9. **Exit**

**Opening hours:** the Mensa opens at 08:00. **Before 11:00 there is no hot food**: people pick up croissants, pastries and coffee instead (tray → croissant counter → cashier → napkins). Hot food is served from 11:00. Coffee-only visitors skip the tray and the food queue.

**Real menus and choosing a dish:** with a menu (see section 9b), every person picks their own dish. It has to fit their diet (vegan, vegetarian, halal / kosher, no pork or anything) and their budget, and it should be something they like. Friends who want dishes from different counters **split up**, each queues at their own counter and pays, and then they **meet again at a table**. The first one back finds a table big enough for everyone, the others walk over (some wander around for a minute looking for their friends). If someone finds nothing they want or can afford: alone, they leave the Mensa or buy a snack instead; in a group, they come along and sit with their friends without food. Soup is served at a counter, alone or next to a dish.

**Self-service food counters:** people fill their own plates, so how long a counter takes depends on the visitor: how much they put on the plate (*plate size*) and how quickly they scoop (*scooping speed*). Hungry Bachelor students pile it high, staff know exactly what they want, and external guests take their time.

**Paying with the Mensa card:** every visitor has money on their card. If it is less than the price of what they want (students, staff and guests pay different prices), they first queue at a **top-up machine**. The machines take **banknotes only**: no coins, no bank cards. Someone alone without notes cannot pay and leaves; in a group a friend covers them. Some people forget to check: they find out at the cashier, go to a top-up machine with their full tray and then queue at the cashier again.

**Not everyone goes through all the steps:** people who only study, read or work on a laptop never buy anything and leave without returning a tray. Some bring their own lunch (set per persona: *Brings own lunch*): they go straight to a seat and straight out. Half of the snack buyers (coffee in a paper cup, a croissant in a bag) also have nothing to return.

**Cashiers** differ only in speed (see *Cashier staff* in section 9): a fast cashier shortens the queue, a trainee makes it grow.

**Where people sit:** each group picks a preference for this visit: near the exit, near the entrance, near the food, a quiet spot at the back, along a wall, the sofas, or just anywhere. Each persona has its own mix (professors prefer quiet corners, external guests stay near the entrance, the coffee crowd likes the sofas), so the whole hall gets used.

**Movement:** no furniture can be walked on: tables, chairs, stools, benches, sofas, counters, columns and stairs all block the floor. In the live view people walk along real paths through the aisles, keeping a little distance from table edges, at their own walking speed, groups walk in single file, everyone stands in a line when queueing, and nobody shares a spot: every seated person has their own chair.

**Who sits where:** tables get chairs around them (or benches on their long sides, or stools at a high table), and people sit on the chairs, never on the table. Sofas, armchairs, benches and phone pods are seats themselves: they are drawn with a backrest and one cushion per seat, and people sit on the cushions. The app guesses the type from the name; select an item and use **Seating** in the right panel to set it yourself.

**Chairs move:** every table shows its chairs. When a bigger group (3+) finds no table that is big enough, it often pulls one or two chairs over from free seats at nearby tables. In the live view those borrowed chairs turn orange and the table they came from has fewer chairs until the group leaves. Benches, sofas and the tall table's stools cannot be carried around (but a bench table can get an extra chair at its end).

**Tables are pushed together:** small tables marked **Joinable** (the TU cafeteria's 2-seat tables) are used one by one by people alone or in pairs. A party that does not fit one table takes the free tables that touch it (up to six) and sits together. The live view draws a dashed blue outline around tables that are pushed together right now. Select a table and tick **Joinable** in the right panel to allow this; tick **All chairs on one side** for a table with its chairs along one long side only (turn it 180° for the other side).

People give up and leave if the queue looks too long, if they find no seat within a few minutes, or if it stays too loud for them at their table.

---

## 4. Design: drawing your Mensa

### The floor plan
- The big drawing in the middle is the floor plan, seen from above. Each grid square is 1 × 1 m. The scale bar at the bottom shows 5 m.
- **Click** anything to select it; its settings appear on the right.
- **Drag** to move it. It snaps to half-metre steps; hold **Alt** for finer steps.
- **Keyboard:** `R` rotates by 90°, `Shift+R` by 15°, `Delete` removes the item, `Ctrl+D` duplicates it, `Ctrl+Z` undoes, arrow keys nudge it.

### Editing the plan on the canvas (for architects)
Open the plan in **Architect**. Above the plan there are two modes:

**Furniture & parts** (default)
- Click a table, sofa, counter, door, stair, column or area to select it. A dashed blue frame appears with its size in metres.
- **Move:** drag it.
- **Resize:** drag one of the white squares. The opposite side stays put. Sizes snap to 5 cm; hold **Alt** for 1 cm. Round things (columns, round tables, spiral stairs, round areas) have one square for the size.
- **Turn:** drag the blue dot above it. It snaps to 15°; hold **Alt** to turn freely. Doors and counters without a set rotation follow their wall.
- **What it does:** the right panel shows everything else: name, seats, which activities are allowed at which time of day (modes), power, whiteboard, acoustic shielding; for building parts the service time, queue, stairs capacity, and for areas whether it is *calm*, *loud* or just a floor finish.
- **Window walls:** drag either end.
- Moving a spiral stair also moves its landing (where people step on and off).

**Drawing an interior wall (tool L, the angled-line icon)**
- Click the corners of the wall one by one; double-click or press **Enter** to finish, **Esc** to cancel, **Backspace** to take back the last corner. Click the first corner again to close it into a room.
- Corners snap onto other walls, curtains and the room outline (a ring shows the snap), so a new wall meets an existing one exactly. Lines within a few degrees of straight snap straight; **Shift** keeps 45° steps, **Alt** turns snapping off.
- The wall is 15 cm thick; change its thickness and sound reduction in the right panel. Leave a gap for a door.
- To change a wall later, select it: drag a corner (it snaps onto other walls too), drag a small middle dot to add a corner, double-click a corner to remove it.

**Room walls (tool W)**
- Every corner of the room outline gets an orange dot, and every wall shows its length.
- **Move a wall:** drag a corner. It snaps to 10 cm and lines up with its neighbouring corners, so straight walls stay straight; hold **Alt** for 1 cm. Arrow keys nudge the selected corner.
- **Add a corner:** drag one of the small dots in the middle of a wall.
- **Remove a corner:** double-click it, or select it and press **Delete**.
- The right panel shows the selected corner's exact position and the length of its two walls; type a number to place it exactly.
- People only ever walk inside the outline. Furniture left outside is flagged in red.

**Saving:** **Save** keeps your changes under the same name. **Reset to original** brings the original back. **Save as…** stores it as a new plan, which appears in the setup list at the top.

### Adding furniture (left panel)
Click a piece of furniture in the **Furniture palette** to drop it in the middle of the room, then drag it where you want: standard, square (6-seat), round, two-seat and long tables, sofas, armchairs, whiteboard tables, acoustic dividers and phone pods.

Want something special? Open **Create custom furniture**, type the size, tick what it offers (power socket, whiteboard, …) and choose its **time-based modes**, for example "2 laptop seats until 11:00, then 4 lunch seats".

### Adding the fixed parts of the room (right panel, when nothing is selected)
Click an empty spot on the plan, then use the buttons:

| Button | What it is | What it does in the simulation |
|---|---|---|
| **+ Stairs** (choose *entrance* / *exit*) | a staircase | where people come in and leave |
| **+ Spiral stairs** | a narrow spiral stair used both ways | people going up and down share it and slow each other down |
| **+ Loud area** / **+ Calm area** | an area on the floor | loud: group work and calls allowed; calm: quiet study, no calls, softer talking |
| **+ Door** | a level door | where people come in and leave; step-free access |
| **+ Elevator** | a lift | step-free access (the app warns you if a floor only has stairs) |
| **Card top-up** | top-up machine (notes only) | visitors whose balance is too low top up here first; forgetful ones are sent back from the cashier |
| **+ Tray station** | tray cart | step 1: everyone with a meal takes a tray at the nearest free cart |
| **+ Food line** | a serving counter | people queue here for hot food (from 11:00); lines with the same *offering*, such as "main", are interchangeable |
| **+ Cashier lane** | a lane ending at a till | everyone pays here; can include a salad/fruit/yoghurt/cake stop |
| **Cutlery & napkins** | self-service station | picked up right after paying |
| **Croissants & pastries** | self-service counter | breakfast before 11:00 |
| **Coffee / Cake / Dessert / Yoghurt / Fruit / Salad / Soup** | self-service stations | optional extras before paying |
| **Water refill** | self-service station | after paying |
| **+ Dish return** | tray/dish conveyor | people return their tray here before leaving |
| **+ Outlet** | power socket | laptop users need one within 3 m |
| **+ Column** | pillar | an obstacle |
| **+ Window wall** | glass façade | drawing only |
| **+ Floor zone** | e.g. a round wooden "island" floor | drawing only |

Select any of these to change its size, name, opening times, how fast it serves, or how many people fit in its queue area.

**Where people queue:** every counter, station, tray cart and the dish return shows a dotted line of circles on the plan: that is where people stand in line, and the small arrow points to the counter. Select it and use **Where people queue** in the right panel: the arrows ↑ ← → ↓ turn the line, **auto** sends it straight out from the counter, or type any angle (0° = right, 90° = down, 180° = left, 270° = up). Lines are always a single line, never a double row. **Then turns** sets where a long line continues once it reaches **people before the line turns** (for example: the top-up machines hold 3 people towards the cutlery spot, then the line turns left, away from the cashiers). **Start side** puts the line along one side of a long counter: the tray return has the start side *up* and the direction *left*, so people stand in the gap between return counter and exit stairs, starting at the exit end. For a **cashier lane**, *People queue* chooses whether people walk inside the lane or beside it (at BHT: beside the lane, above it, because the lane is where you slide your tray). The live view uses exactly these spots.

### Room settings (right panel)
- **Layout name / Save / Save as…**: saved layouts stay available after restarting the app.
- **Room template** or **Set rectangle**: change the room shape.
- **Acoustics**: how echoey the room is (γ) and whether it has sound-absorbing ceiling panels.
- **demand ×**: more or fewer visitors overall.

### The live check (badge above the plan)
While you edit, the app keeps checking the layout:
- **Collisions**: furniture overlapping walls, columns, counters or each other (red outline).
- **Power**: laptop tables more than 3 m from a socket.
- **Step-free access**: warns if only stairs lead in.

Click a message in the list under the plan to jump to the problem.

---

## 5. Running a simulation ("Simulate a day", right panel)

| Setting | Meaning | Tip |
|---|---|---|
| **How busy?** | visitor volume (the sample layouts come with a realistic value) | +25 % ≈ a busy exam week |
| **repetitions (days)** | how many virtual days to play | 20 gives steady numbers; 4 is enough for a quick look |
| **closes at** | 14:30 or 18:00 (open for study in the afternoon) | |
| **food served / day** | a real menu and the weekday to simulate, or *fixed offering per counter* | BHT and TU load their own menu automatically (TU: the cafeteria chalkboard); compare a meat-heavy day with a vegan day |
| **Sound-absorbing ceiling panels** | makes the room less echoey | switch on/off and compare |
| *Advanced settings* | random seed, absorption γ, telemetry file, live recording | usually leave as is |

Press **▶ Run simulation**. A run takes a few seconds, then the app opens the **Live view**.

---

## 6. Live view: watch and replay the day

- Press **▶ Play**. Each dot is one person.
- **Speed:** *Real time* (one simulated second per second, the clock shows seconds), *10×*, *1 min/s*, *5 min/s* or *15 min/s* (the whole day in under 30 seconds).
- **Replay any moment:** drag the timeline, type a time into **Go to** (for example 12:47), step with **−10 min / −1 min / +1 min / +10 min**, or use the quick buttons (08:30 breakfast, 11:00 hot food opens, 12:15 lunch peak, 13:30). You can pause, jump and play again as often as you like.
- **Heatmap** (under the controls):
  - **Traffic (last 15 min)**: where people walked and queued in the 15 minutes before the clock time. Pale yellow = a few people, red/purple = many.
  - **Noise right now**: a sound map of the whole room at that moment, in four bands: quiet (up to 55 dB, like a library), conversation (55–62), busy (62–68, like a busy restaurant) and loud (above 68). Tables use the same colours.
  - **Traffic + noise**: both at once: the noise colours underneath, busy walkways shaded purple on top.
  - **None**: just the people.
- **Dot colours** show the journey step (tray, food queue, cashier, eating, …). Switch to **Who (persona)** to colour by visitor type instead.
- **Table colours** show how loud it is at each table right now: pale green is quiet, yellow is lively, red is loud.
- The panel on the right shows the clock, people inside, the room sound level, whether hot food or only croissants are served, and a live headcount for every journey step.

The live view shows one simulated day. The numbers on **Results** are averages over all repetitions.

---

## 7. Results: the numbers

### The headline numbers (top row)
- **Balking rate**: share of visitors who gave up (no seat, or the queue was too long). *Lower is better.*
- **Noise early-exit rate**: share of visitors who left early because it was too loud for them. *Lower is better.*
- **Co-creation & study hours**: total hours people spent studying or working in groups. *Higher is better.*
- **Peak lunch throughput**: the most diners seated within one hour.
- **Circularity score**: share of furniture marked as reused.
- **Mean meal wait**: average time from joining the queue until paying.
- **Peak queue overflow**: the most people standing outside the marked queue areas, in walkways.

Each number shows "± …": the range you can expect, because every simulated day is a bit different.

### What people ate (below the chart, when a menu was used)
- **Dish table**: how many of each dish were sold per day, its share, its diet and which counter served it.
- **Counters**: what each counter served, how many people it served, its longest queue and how busy it was. A busy single counter next to an idle pair means the menu is badly spread over the counters: fix dishes to other counters in the **Menu** tab and run again.
- **By diet**: for vegans, vegetarians, halal / kosher eaters, people avoiding pork and everyone else: how many found a meal, how many found nothing for them, how many left the Mensa, and how long they waited.
- **Why people found nothing**: no dish for their diet, nothing within their budget, the queue was too long for every dish they would eat, or they didn't fancy any dish.
- **Who ate what**: each persona against each dish, plus what they spent on average and how many left because nothing fit them.

**All numbers** (folded away at the bottom of the right panel) adds *Left: nothing on the menu for them*, *Bought a snack instead of a meal*, *Came along with friends, no food*, *Groups that split up to buy food*, *Time until a split group is together again* and *Turnover*.

### The coloured floor plan
Pick a time of day next to the questions: *Morning*, *Lunch*, *Afternoon* or *Whole day* (all opening hours together). Choose a question above the plan. The legend sits right above the plan, and the colours stay inside the walls.
- **How full are the seats?** Table colour and the number on it = share of seats used (morning or lunch).
- **Where do people walk?** A traffic heatmap: how many people pass through each square metre per hour, averaged over all simulated days (morning or lunch). Purple shows the busiest walkways and queue areas.
- **Walking + noise**: the noise map with the traffic shaded purple on top, to see where busy walkways run through loud areas.
- **How loud is it?** A noise map in the same four bands as the live view (quiet, conversation, busy, loud); the number on each table is the average level there, and dark dots mark where people left because of noise.
- **How long are the queues?** Every point that had a queue, with a label *longest queue / people the marked area holds*. A red label means the queue spills into the walkway.
- **Where did people give up?** Tables shaded purple by how many people per day wanted a seat there but found it full or too loud; the number is people per day.

Click a table to see its numbers on the right. The right panel lists every service point (longest queue, how busy, people served) and, under **Who had a good day?**, every persona: visitors, how many gave up, how many left because it was too loud, the average level they heard against the most they put up with, and their wait.

### The chart
It shows how many people are doing what through the day, plus the room sound level (dark red line). **By persona** shows who is in the room when, for example whether the master students studying in the morning leave when the 12:15 lecture-break rush arrives. **Queues** shows queue lengths over time.

---

## 8. Compare: which layout is better?

Every run is saved. **Compare layouts** shows the runs side by side, by default the latest run of each layout. The best value in each row is highlighted green. Tick or untick runs at the bottom to choose what to compare, download the minute-by-minute log, or delete old runs.

---

## 9. Personas: who visits the Mensa?

**The BHT Mensa and the TU hub use visitors built from student surveys** (sets *bht_mensa* and *tu_hub*). For the BHT Mensa (22 answers): *Student – lunch, then study or group work*, *Bachelor student – lunch with friends*, *Master student – lunch* and *Staff / faculty – lunch break*, with arrival times, group sizes, time per activity, diets, what they buy, budgets and patience taken from the answers. The number of visitors and the noise limits are assumptions. To change them, open **Personas**, load the set, edit and save it under the same name. The ten personas below are the original seed set, used by your own plans.

A **persona** is a type of visitor. The app comes with ten:

| Persona | Who | Typical day |
|---|---|---|
| Bachelor student – lunch between lectures | Bachelor | arrives in lecture breaks (11:30, 12:15, 13:15) in groups of 2–5, eats ~25 min, sometimes stays to chat |
| Bachelor student – croissant before the lecture | Bachelor | 08:30–10:30, croissant & coffee, sometimes studies a bit |
| Bachelor project team (laptops) | Bachelor | groups of 3–5, need sockets and a table to work on |
| Master student – lunch | Master | 11:15–12:45, sometimes studies after eating |
| Master student – study session | Master | arrives early, studies for hours with a laptop, needs it quiet |
| PhD researcher – lunch with the lab | PhD | 12:00–13:00 with colleagues, often coffee afterwards |
| University staff – lunch break | Staff | 11:30–13:00, ~30 min, little patience for queues |
| Professor – lunch meeting | Professor | alone or with 1–2 guests, ~40 min, sensitive to noise |
| External guest / visitor | External | 11:30–13:30, does not know the room, searches a bit longer |
| Coffee break (students & staff) | Mixed | mid-morning and early afternoon, coffee and cake |

Change them or add your own:

1. Go to **Personas**, then **+ Add persona** (or **Duplicate** an existing one).
2. Fill in the form:
   - **Who**: Bachelor student, Master student, PhD, Staff, Professor, External, or your own label.
   - **When they arrive**: time windows. Several are allowed.
   - **Group size**: how likely they come alone, in pairs, and so on.
   - **What they do**: a sequence such as "eat 25 min, then study 40 min". Steps can be optional ("chance") and say what they buy (a meal, a snack, nothing).
   - **Comfort & needs**: how much noise they tolerate, how long they search for a seat or wait in a queue, whether they need a socket or whiteboard, their **plate size**, their **speed at counters & machines** and their **walking speed**.
   - **Card & money**: typical card balance, which price they pay (student, staff, guest), how likely they carry banknotes and how often they forget to top up.
   - **Where they like to sit**: weights for near the exit, near the entrance, near the food, quiet at the back, along a wall, sofas, anywhere.
   - **Food: diet, budget and taste**: the mix of diets among this persona's visitors, how much they spend at most per lunch, how much a higher price puts them off, how much they like fast food, pasta, curry & asian, hearty, light & healthy, sweet mains and meat, how likely they take soup, how picky they are, and whether they leave or buy a snack when nothing fits. (Without a menu, the old weights per offering are used.) Also how likely they are to grab extras at the self-service stations.
3. Press **Save personas**.

**Nothing gets lost:**
- Saved personas are stored on the server and used by every future run, even after you restart the app.
- **Save as set…** stores the current personas under a name, for example "Survey WS 26/27" or "Exam week". **Load persona set…** switches back at any time.
- **Export / Import JSON** moves personas between computers or shares them with your team.
- Every run remembers which personas it used, so old results stay reproducible.
- **Reset to seed** brings back the original ten. Do this once if you saved personas with an older version of the app.

## 10. Menu: what the counters serve

The **Menu** tab holds real Mensa menus from the studierendenWERK BERLIN website. A built-in week for BHT and for TU Hardenbergstraße is included, plus the TU cafeteria's chalkboard dishes (from photos, December 2026); **⤓ Load current BHT menu** / **⤓ Load current TU menu** fetch the latest two weeks (this needs internet on the computer running the app).

- **Day tabs** switch between the weekdays. The day you look at here is also the day the next run simulates.
- **Counter cards** show which dishes each counter serves for this layout. At BHT the six counters form four: **A** (the two top counters), **B** (the two bottom counters), **C** and **D** (the two in the middle). Which counters belong together is set per food line in the Design tab (*Counter*).
- **The dish table**: name, kind (main, special, soup, topping), diet (vegan, vegetarian, fish, meat), whether it contains pork, the three prices (students, staff, guests), popularity and tags (fast food, pasta, asian, hearty, healthy, sweet). All of it can be edited.
- **Counter letters**: dashed = placed automatically (the most popular dishes go to the double counters, soup where it is quietest); click a letter to fix the dish to that counter, click again to release it.
- **Save changes** keeps your edits; **Download JSON** exports the menu.

The app reads diet labels from the website. Fish and pork are recognised from the dish name (Seelachs, Schwein, Speck, Currywurst, …). There is no halal label, so halal / kosher eaters choose vegan, vegetarian or fish dishes.

### Cashier staff

Below the personas is the **Cashier staff** table. Each row is a type of cashier: a name, a **speed** (× the lane's normal time: 0.75 = fast, 1.3 = slow) and a **share** (how often this type works a till). Every simulated day each cashier lane gets one of them, drawn by share; the live view lists who is on duty. To always put the same profile on one lane, select the lane on the plan and type the profile id (for example `FAST`). Press **Save staff**; **Reset to defaults** brings back the four defaults (fast, average, slow, trainee).

---

## 11. Good questions to try

- What happens to the lunch queues if BHT gets a fourth cashier? Add a cashier lane, run, then compare.
- Where do the queues spill into the walkways at 12:15? Watch the live view, then check **How long are the queues?**
- Do ceiling panels keep the master students studying after 11:00? Run with and without the panels.
- Is the vegan dish a bottleneck? Run a day with only one vegan dish and look at **By diet** and **Counters**.
- Thursday has duck leg and turkey: how many halal / kosher and vegetarian visitors find nothing, compared with a fully vegan Monday?
- Which counter should get the fries or the burger? Fix it to another counter in the Menu tab and compare the queues.
- What if prices rise by 50 cents? Edit the prices, run, and check *Found no dish within budget* and turnover.
- How does an exam week feel? Raise **How busy?** by 25 %.

---

## 12. Good to know

- The **TU Mensa Cafeteria** (room 070, the hub) follows the architect's plans (1 grid cell = 0.625 m), checked against the 1:100 floor plan and photos:
  - Only the public area is drawn: the kitchen behind the counter, the back corridor and store room 070A are left out.
  - The room sits on a platform about one storey above the street. You come in through the glass vestibule on the east side (from the building, outer and inner double doors) or up the **spiral staircase** from the street, which stands outside the south-west door. The store room with its two doors and the area behind the counter are part of the plan; interior walls block walking and sound, door gaps let people through.
  - The spiral stairs are narrow and used in both directions: people going up and down slow each other down, and at busy times they queue. The live view shows how many wait to go up and down, and people waiting to go down stand at the top of the stairs.
  - One counter along the kitchen, walked from east to west: trays & plates, the warm counter (chalkboard dishes), the cold display (salads & snacks), the coffee machine, the cashier at the west end.
  - Cutlery at the west end of the counter next to the cashier, tray trolleys in the passage east of the counter.
  - 24 small blue-frame tables, each with two chairs on one side, set face to face in pairs and pushed into two rows parallel to the counter (48 seats). People alone or in pairs take one table; bigger parties take the touching tables next to it. One concrete column at the north glass.
  - Seven setups share the same room: **Co-working** (the tables above), **Empty room**, and the architect's five scenarios, measured from the drawings: **1 Quiet and active** (a small stage with 24 event chairs, three curtained study nooks, informal chairs), **2 Live music** (a 6 × 5 module stage, two social circles, audience chairs), **3 Group and focused work** (a 6-seat and a 12-seat table, five curtained study nooks), **4 Games and recreation** (table tennis, a curtained small-group corner, lounge chairs) and **5 Talks and presentations** (a 5 × 6 module stage with 23 audience chairs). Wavy lines on the plans are curtains: people can push through them but prefer to walk around, and they take about 10 dB off the sound passing through (an acoustic curtain; about half as loud). In the curtain's properties you can switch between light (5 dB), acoustic (10 dB) and heavy (20 dB) curtains. People in a group sit on neighbouring chairs.
  - The menu: Currywurst and Curry-Boulette with potato salad (5 €), Kentucky rib steak roll (4 €), big mixed salads (6 €). The boards show one price, so it is used for everyone. Whether the meat dishes contain pork is assumed (yes).

  Kitchen depth, counter order and table positions are estimated from the photos.
- The **BHT layout** was traced from its floor plan: the room outline, columns, staircases and lifts follow the plan. The serving area follows a student's description:
  - There are no doors: you come up the entrance stairs and leave down the exit stairs.
  - At the top of the entrance stairs you face the food counters; three tray stacks are right beside you, croissants & coffee just under the stairs, the lifts on the top wall above them.
  - Six food counters on the east wall: two pairs with the same dishes and two different ones in the middle.
  - Three cashier lanes between the two staircases, each with a tray cart at its start; yoghurt, cake, crème and water before the bottom lane.
  - After the cashiers: two cutlery & napkin spots, with a card top-up machine just above the upper one and just below the lower one.
  - A tall white table for about 20 people in the middle of the hall.
  - The long tray & dish return with Restmüll right before the exit stairs; its queue stands in the gap between them.

  Exact positions, the furniture and the serving speeds are estimates. If you know better, correct them in the editor and save. The technical documentation lists exactly what is estimated.
- The app simulates **one floor**. Galleries and upper rooms are not included.
- It is a **model**: use it to compare options ("A is better than B"), not to predict exact minutes.
