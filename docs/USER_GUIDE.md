# User guide: the Mensa Co-Creation Simulator

This guide is for everyone: architects, students, Mensa staff, decision makers. No programming knowledge needed.

**Contents:** [1 What is this](#1-what-is-this-in-one-paragraph) · [2 Starting the app](#2-starting-the-app) ([2.1 Setups](#21-the-setups) · [2.2 TU hub](#22-the-tu-hub-a-co-working-space-not-a-canteen) · [2.3 Modular chair](#23-the-modular-high-back-chair) · [2.4 Plan by time of day](#24-furniture-plan-by-time-of-day)) · [3 How a visit works](#3-how-a-visit-works) · [4 Design](#4-design-drawing-your-mensa) · [5 Running a simulation](#5-running-a-simulation-right-panel-simulation-tab) · [6 Live view](#6-live-view-watch-and-replay-the-day) · [7 Results](#7-results-the-numbers) · [8 Compare](#8-compare-which-layout-is-better) · [9 Personas](#9-personas-who-visits-the-mensa) · [10 Menu](#10-menu-what-the-counters-serve) · [11 Good questions to try](#11-good-questions-to-try) · [12 Good to know](#12-good-to-know)

---

## 1. What is this, in one paragraph?

You draw a Mensa (the room, the counters, the tables) and the app plays a normal day in it, many times over. Hundreds of virtual students, PhDs, staff, professors and guests arrive, queue, pay, look for a seat, eat, study or talk, and leave. You can **watch one of those days live** on the floor plan, and the app measures what everyone experienced: **how long they queued, whether they found a seat and how loud it was where they sat.** Change the layout, run it again and compare. That way you can test ideas such as "a fourth cashier", "a quiet study corner" or "sound-absorbing ceiling panels" before moving a single real table.

---

## 2. Starting the app

1. Run the start script once (see the README): `start.ps1` on Windows, `bash start.sh` on Mac/Linux.
2. Open **http://127.0.0.1:8000** in your browser.
3. The app opens in **Architect** with the TU Co-Creation Hub. **Pick a setup** in the list at the top (section 2.1).
4. Press **Simulate** (above the plan, or **Run simulation** in the right panel's *Simulation* tab). The app plays 20 days and opens the **Live** tab: the replay of one day, and under it a summary of how full it gets, whether there is still a free seat, whether it is quiet enough, how well the space is used, the wait for food, who gave up and whether the spiral stairs become a bottleneck, with an hour-by-hour chart. **Results** has the detailed numbers and maps.

The tabs at the top follow the order you work in: **Architect → Live → Results**, plus **Compare**, **Menu** and **Personas**. For BHT, this week's menu is loaded automatically.

**Getting around the plan:** zoom with the mouse wheel, by pinching or with **+ / − / Fit**; drag the floor to move around. A scale bar shows the real size. Labels that don't fit their box at the current zoom are hidden and appear when you zoom in (hover shows the full name).

### 2.1 The setups

| Group | Setups |
|---|---|
| TU hub, basic | *Co-working*, *Empty room* |
| TU hub, the architect's five scenarios | *Quiet and active*, *Live music*, *Group and focused work*, *Games and recreation*, *Talks and presentations* |
| TU hub, modular-chair comparisons | *Co-working (modular chairs)*, *Quiet and active (modular chairs)*, *Quiet and active (modular sofa and cross)*, *Quiet and active (modular desks)*, *Live music (modular sofas)* |
| TU hub, test of a furniture plan by time of day | *Quiet and active (furniture plan by time of day)* (section 2.4) |
| BHT | *BHT Mensa* |

Your own saved plans appear in the same list. With nothing selected, the right panel shows the architect's description of the setup. The architect's drawings for the five scenarios, which the setups follow:

| Quiet and active | Live music | Group and focused work | Games and recreation | Talks and presentations |
|---|---|---|---|---|
| ![Quiet and active](architect_visuals/web/layout_quiet_active.jpg) | ![Live music](architect_visuals/web/layout_live_music.jpg) | ![Group and focused work](architect_visuals/web/layout_collab_work.jpg) | ![Games and recreation](architect_visuals/web/layout_games.jpg) | ![Talks and presentations](architect_visuals/web/layout_talks.jpg) |

**Areas:** in the same panel, switch loud and calm areas on or off. In a calm area nobody makes calls or talks in groups and people speak more quietly; in a loud area teams and talkers prefer to sit. Areas the setup is meant to have are on already.

### 2.2 The TU hub: a co-working space, not a canteen

- **No food service:** no food counter, no cashier, no menu. The old steel serving counter stays (it can't be removed) as a low wall, with a curtain on the lounge side against the noise of the hall.
- **Machines:** behind the counter is a **lounge** with two snack machines, a free water fountain and a coffee machine. A second machine corner stands in the hall by the main entrance: two coffee machines and a snack machine (coffee is what people buy most). In total 3 coffee machines, 3 snack machines and 1 water fountain. Snack and coffee machines take cash, coins or card, so nobody needs a card top-up.
- **Storage room** (behind the lounge, two staff doors): visitors cannot walk through it. It holds 16 spare stacking chairs (an assumption): a group that finds no table with enough chairs, and no free chair nearby to pull up, fetches chairs from there (*Chairs fetched from the storage room* in *All numbers*); they go back when the group leaves. In the setup with a furniture plan by time of day it also stores furniture (section 2.4).
- **Shared base room:** all TU setups share the room; each only adds its own furniture (sofas for co-working, table soccer for games, table tennis for the hackathon).
- **Opening hours:** **08:00–20:00** (TU setups pick *Closes at 20:00* automatically).
- **Visitors**, built from the Sustain.ALL Hub student survey (20 answers, December 2026) instead of the Mensa personas:

  | Visitor type | What they do |
  |---|---|
  | *Solo studier* | quiet work and calls, needs a socket, sits by the wall or in a quiet spot |
  | *Project team* | groups of 3–4 working together |
  | *Break between classes* | eat, coffee, talk |
  | *Lounge time* | own food, reading, the sofas |
  | *Evening meetup* | language café, game night, after 17:30 |

  Their share, arrival times, group sizes, time per activity, seat preferences and patience come from the survey; the number of visitors per day (about 230) and noise tolerance are assumptions. To change them, open **Personas**, load the set **tu_hub**, edit and save it under the same name: TU runs then use your version.
- **In the live view** the visitor journey is shorter (*At the machines → Finding a seat → Eating / Studying / Talking*), and the Results cards show *Coffee & snack purchases* and *Wait at the machines* instead of meal waits.

### 2.3 The modular high-back chair

One seat, 60 × 60 cm, seat height 40 cm, with a 1.8 m high back that closes two sides like an L (the other two stay open) and a socket in the armrest. The high back blocks about 6 dB of sound (an assumption: less than a 10 dB curtain, because two sides stay open).

**How it can be set up** (all in the library, under *Furniture*; the pieces of an arrangement move and turn together):

| Arrangement | Pieces | What it gives |
|---|---|---|
| Single chair | 1 | one seat |
| **Modular sofa** | 2 chairs, L sides together | one long back with closed ends, two people side by side |
| **Modular cross** | 4 chairs, backs meeting in the middle | four separate private seats facing outwards (a group does not take them together) |
| **Laid down as a table** | 1 | the small L side rests on the floor, the big L side is the top (1.8 × 0.6 m, 60 cm high); one long side is closed by the panel on the floor (drawn dark), so chairs only go on the open side |
| **Modular desk** | 1 laid down + 2 chairs at its open side | 2 seats at a desk instead of 3 seats without one; the top is low for a desk (60 cm, with 40 cm seats) |
| Joined tables: **back to back**, **in a row**, **big table** | 2–4 laid down, with ordinary chairs | 4 people facing each other; 4 on the open side (closed side to a wall); 8 people |

**Where the setups use it:** *Quiet and active* is shown as the architect drew it; *Quiet and active (modular chairs)* is the same plan with its 3 nook desks and 6 informal chairs as modular chairs. *Quiet and active (modular desks)* turns each group of three informal chairs into a desk (same 9 modules, 7 seats instead of 9). In *Group and focused work* (study nooks, each with a small side table), *Games and recreation* (lounge chairs) and *Live music* (the two groups of four far from the stage; the chairs near the stage stay low so people behind can see) the single seats are modular chairs.

**What people do with it, in every layout:**
- **Pull chairs together:** groups turn and pull neighbouring modular chairs together (a pair, a cross of four, a circle of up to six). The live view outlines them like tables pushed together and turns the chairs towards each other.
- **Stand one up when seats are short:** a group with too few seats stands up a modular chair that lies as a table. A group of 3 at a desk for 2 uses the table as the third chair.
- **Lay one down for a desk:** people who study or work together lay a free modular chair next to them down as their table, where it fits and they sit at its open side. It never overlaps furniture, walls or doors, and keeps a way past one end.
- **Put it back:** when they leave, they put it back as they found it (unless someone sitting at it still uses it).
- **Surfaces:** people who study or work in a group prefer a seat with a surface within reach (at a table, or a side table, desk or laid-down chair next to the seat; a low coffee table counts half). Eating, talking and calls don't need one.
- The live view redraws each piece as it changes and shows how many modular chairs stand as chairs and lie as tables right now. Chairs borrowed from a nearby table or fetched from the storage room are shown being carried over (orange), and back when the group leaves.

### 2.4 Furniture plan by time of day

Staff can arrange the furniture differently over the day. The test setup *Quiet and active (furniture plan by time of day)* does this:

| From | Plan | What staff do |
|---|---|---|
| 08:00 | Morning: quiet study | put the back two rows of event chairs in the storage room (3 stacks of 4 along its north wall, keeping an aisle between its two doors) and turn the two groups of informal modular chairs into desks |
| 11:30 | Lunch: breaks and talking | turn the desks back into groups of chairs for people taking a break |
| 15:00 | Afternoon and evening: event | bring all 24 event chairs back out for the evening event |

- Furniture in the storage room has no seats and takes up room there; furniture on the floor takes up room on the floor.
- Furniture that is about to be moved takes no new guests for the last 15 minutes; anyone still sitting on it moves on to find another seat (*People asked to move when staff rearranged*).
- **In the live view** the card *Furniture plan by time of day* lists each time, what staff change and what is in the storage room right now. Click a time to watch it: furniture that will move is outlined in dashed orange, staff carry it over, and what they set up is outlined in green; stacks show ×4.
- **To make or change a plan**, see *Planning the furniture by time of day* in section 4.
- In this test setup, storing the event chairs from 08:00 to 15:00 costs seats at the busiest time (10:00–14:00), so fewer visitors find a seat than without the plan. That is the kind of trade-off the plan makes visible.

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

**Real menus and choosing a dish:** with a menu (see section 10), every person picks their own dish. It has to fit their diet (vegan, vegetarian, halal / kosher, no pork or anything) and their budget, and it should be something they like. Friends who want dishes from different counters **split up**, each queues at their own counter and pays, and then they **meet again at a table**. The first one back finds a table big enough for everyone, the others walk over (some wander around for a minute looking for their friends). If someone finds nothing they want or can afford: alone, they leave the Mensa or buy a snack instead; in a group, they come along and sit with their friends without food. Soup is served at a counter, alone or next to a dish.

**Self-service food counters:** people fill their own plates, so how long a counter takes depends on the visitor: how much they put on the plate (*plate size*) and how quickly they scoop (*scooping speed*). Hungry Bachelor students pile it high, staff know exactly what they want, and external guests take their time.

**Paying with the Mensa card:** every visitor has money on their card. If it is less than the price of what they want (students, staff and guests pay different prices), they first queue at a **top-up machine**. The machines take **banknotes only**: no coins, no bank cards. Someone alone without notes cannot pay and leaves; in a group a friend covers them. Some people forget to check: they find out at the cashier, go to a top-up machine with their full tray and then queue at the cashier again.

**Not everyone goes through all the steps:** people who only study, read or work on a laptop never buy anything and leave without returning a tray. Some bring their own lunch (set per persona: *Brings own lunch*): they go straight to a seat and straight out. Half of the snack buyers (coffee in a paper cup, a croissant in a bag) also have nothing to return.

**Cashiers** differ only in speed (see *Cashier staff* in section 9): a fast cashier shortens the queue, a trainee makes it grow.

**Where people sit:** each group picks a preference for this visit: near the exit, near the entrance, near the food, a quiet spot at the back, along a wall, the sofas, or just anywhere. Each persona has its own mix (professors prefer quiet corners, external guests stay near the entrance, the coffee crowd likes the sofas), so the whole hall gets used. People who study or work in groups also prefer a seat with something to put a laptop on. And not everyone takes the single best seat: a group sometimes sits in the second or third best place, as real people do who don't know the room or follow a friend.

**Friends are not glued together (TU hub):** whoever wants a coffee or a snack goes alone, to the machine where it is quickest, and sometimes brings one back for a friend. The others look for seats meanwhile, or stay at the table. In a group of three or more, somebody sometimes says goodbye earlier and the rest stay. Friends sit next to and opposite each other. While they wait for a seat they stand in a small circle, out of the way.

**Movement:** people don't all walk the exact shortest line: some keep a little to the left or right of it, some make a small detour; the heatmaps count the same walks the live view shows. No furniture can be walked on: tables, chairs, stools, benches, sofas, counters, columns and stairs all block the floor. In the live view people walk along real paths through the aisles, keeping a little distance from table edges, at their own walking speed, groups walk in single file, everyone stands in a line when queueing, and nobody shares a spot: every seated person has their own chair.

**Who sits where:** tables get chairs around them (or benches on their long sides, or stools at a high table), and people sit on the chairs, never on the table. Sofas, armchairs, benches and phone pods are seats themselves: they are drawn with a backrest and one cushion per seat, and people sit on the cushions. The app guesses the type from the name; select an item and use **Seating** in the right panel to set it yourself.

**Chairs move:** every table shows its chairs. When a bigger group (3+) finds no table that is big enough, it often pulls one or two chairs over from free seats at nearby tables. In the live view those borrowed chairs turn orange and the table they came from has fewer chairs until the group leaves. Benches, sofas and the tall table's stools cannot be carried around (but a bench table can get an extra chair at its end).

**Tables are pushed together:** small tables marked **Joinable** (the TU cafeteria's 2-seat tables) are used one by one by people alone or in pairs. A party that does not fit one table takes the free tables that touch it (up to six) and sits together. The live view draws a dashed blue outline around tables that are pushed together right now. Select a table and tick **Joinable** in the right panel to allow this; tick **All chairs on one side** for a table with its chairs along one long side only (turn it 180° for the other side).

People give up and leave if the queue looks too long or if they find no seat within a few minutes. If it stays too loud for them at their table, they first look around for a free seat that is quiet enough and move there (once per visit); if there is none, they leave.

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
Click a piece of furniture in the **Library** to drop it in the middle of the room (or drag it onto the plan), then drag it where you want: standard, square (6-seat), round, two-seat and long tables, sofas, armchairs, whiteboard tables, acoustic dividers, phone pods, and the modular chair with its arrangements (section 2.3).

Want something special? Open **Create custom furniture**, type the size, tick what it offers (power socket, whiteboard, …) and choose its **time-based modes**, for example "2 laptop seats until 11:00, then 4 lunch seats".

### Planning the furniture by time of day
The **Furniture plan** bar above the canvas shows **Layout** (the furniture as drawn) and one button per time slot.

1. **+ Time slot** adds a slot, as a copy of the one shown. Set the time it starts (**from**) and its name; **Delete slot** removes it.
2. Pick a slot: the plan shows the furniture as it stands then. **Drag or turn** a piece (mouse, arrow keys, `R`, or the fields on the right) to place it for this slot only; the layout and the other slots stay as they are.
3. **Select a piece** and use the panel above its settings:
   - **In the storage room**: no seats in this slot; drag it into the storage room (it still takes up the floor where it stands, so keep an aisle free).
   - **Chair / Laid down as a table** for a modular chair.
   - **Same as in the layout** undoes the slot's changes to this piece.
4. With nothing selected the panel shows a **note** for the live view and the list of what staff change at that time.

Adding or deleting furniture, resizing it and changing the room are only possible in **Layout**. The plan is saved with the layout.

### Planning talks and music on the stage
If the layout has a stage (the low platform in front of the rows of chairs), an **On the stage** bar appears above the canvas.

- **+ Talk** or **+ Music** adds an event; set start, end, title and loudness (66 dB is a raised voice, 76 dB acoustic music). **×** removes it.
- **During an event** the chairs facing the stage are its audience: people there listen and stay to the end, and the sound reaches the rest of the room.
- **The rest of the day** nothing is special about them: people sit there to work, eat or talk.

Try it with and without the evening talk: the difference shows what an event costs the people who study. The times that come with the setups are examples, not a real programme.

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

## 5. Running a simulation (right panel, *Simulation* tab)

| Setting | Meaning | Tip |
|---|---|---|
| **How busy?** | visitor volume (the sample layouts come with a realistic value) | +25 % ≈ a busy exam week |
| **repetitions (days)** | how many virtual days to play | 20 gives steady numbers; 4 is enough for a quick look |
| **closes at** | 14:30, 18:00 or 20:00 | TU setups pick 20:00 automatically |
| **food served / day** | a real menu and the weekday to simulate, or *fixed offering per counter* | BHT and TU load their own menu automatically (TU: the cafeteria chalkboard); compare a meat-heavy day with a vegan day |
| **Sound-absorbing ceiling panels** | makes the room less echoey | switch on/off and compare |
| *Advanced settings* | random seed, absorption γ, telemetry file, live recording, the noise-tolerance check | usually leave as is |

Press **Run simulation** (or **Simulate** above the plan). A run takes a few seconds, then the app opens the **Live** tab.

---

## 6. Live view: watch and replay the day

- The day waits at opening time (08:00). Press **▶ Play**. Each dot is one person.
- **Speed:** *Real time* (one simulated second per second, the clock shows seconds), *3×*, *10×*, *1 min/s*, *5 min/s* or *15 min/s* (the whole day in under 30 seconds).
- **Replay any moment:** drag the timeline, type a time into **Go to** (for example 12:47), step with **−10 min / −1 min / +1 min / +10 min**, or use the quick buttons (08:30 breakfast, 11:00 hot food opens, 12:15 lunch peak, 13:30). You can pause, jump and play again as often as you like.
- **Heatmap** (under the controls):
  - **Traffic (last 15 min)**: where people walked and queued in the 15 minutes before the clock time, along the same paths the dots take. Pale yellow = a few people, red/purple = many.
  - **Noise right now**: a sound map of the whole room at that moment, in four bands: quiet (up to 55 dB, like a library), conversation (55–62), busy (62–68, like a busy restaurant) and loud (above 68). Tables use the same colours.
  - **Traffic + noise**: both at once: the noise colours underneath, busy walkways shaded purple on top.
  - **None**: just the people.
- **Dot colours** show the journey step (tray, food queue, cashier, eating, …). Switch to **Who (persona)** to colour by visitor type instead.
- **Table and seat colours** show how loud it is there right now, in the same four bands (modular chairs too).
- The panel on the right shows the clock, people inside, the noise at the seats (average over all seats), whether hot food or only croissants are served, and a live headcount for every journey step.
- **Modular chairs**: how many stand as chairs and lie as tables right now (section 2.3).
- **Furniture plan by time of day** (setups with a plan): each time, what staff change, what is in the storage room; click a time to watch the rearrangement (section 2.4).

### The room in 3D

![The hub in 3D](screenshots/live_3d.png)

Press **3D room** next to *2D plan*. It shows the same day, minute and heatmaps as the plan, with one figure per person. The app slows down to 3× so you can follow people; your choice of view is remembered.

| You want to | Do this |
|---|---|
| Turn, move, zoom | drag · right-drag (or two fingers) · mouse wheel |
| Jump to a view | **Overview**, **From above** or **Eye level** (standing in the room) |
| Follow someone | click them: the camera goes along, and a card says who they are, what they are doing, whether it is too loud for them and what they hear most (people talking, a queue, the stage). Click the floor or ✕ to stop |
| See the real walls | untick **Cut walls away** (otherwise walls between you and the room fade out and only their foot stays) |

**What you can watch:** people come up the stairs or through the doors, queue, carry trays, walk around looking for a free seat, pull out a chair and sit down, eat, talk, phone, play table tennis or table soccer. They slow down for each other and step aside. Someone gets up to fetch coffee and comes back with a cup, someone else waves goodbye and leaves. Someone in a big group fetches a chair from another table or the storage room and brings it back later. A modular chair is turned to its place, tipped over its edge into a desk and stood up again. People who work alone use a laptop, read, take notes, draw or hold a tablet; without a table rarely a laptop. Teams work around a big sheet with notes on it, and now and then one stands up for it. Friends talk, play cards or a board game, draw together or look at a phone. In the setup with a furniture plan, staff (dark shirts) carry the furniture at 11:30 and 15:00. **During a talk** (in *Quiet and active* at 17:30; click it under *On the stage today*) someone walks in, steps on the stage and presents in front of a screen, and the rows listen, take notes, ask questions in the last three minutes and applaud. In *Live music* two people play.

**Colours** are the same as in the plan: shirts show the journey step (or the persona), tables and seats the noise. Untick *Colour tables by how loud it is there* for natural colours.

**What is decided and what is staged:** where everyone is each minute, what they do and which furniture moves comes from the simulation. When an event takes place and who listens also comes from the simulation. The presenter and musicians, which person of a group carries the chair, the exact second, gestures, faces and clothes are illustration, and so is whether somebody who works reads or types, or friends who talk also play cards: the simulation knows only the activity and how loud it is.

If *3D room* is greyed out, the browser has no 3D graphics (WebGL) switched on. The BHT Mensa with 300 people needs a reasonably modern computer.

### The summary under the plan

It answers the main questions with a traffic-light status, averaged over all simulated days:

| Card | What it says | Good | OK |
|---|---|---|---|
| **How full does it get?** | seats taken at the busiest moment | up to 80 % | up to 95 % |
| **Is there still a free seat?** | share of the day with at least 1 in 10 seats free, anywhere in the room | 90 % or more | 70 % or more |
| **Is it quiet enough?** | share of seated time in which the noise stays within what the people sitting there put up with | 90 % or more | 75 % or more |
| **Is the space well used?** | share of all seat time that is used | 40–85 % | 25–95 % |
| **How long is the wait …?** | minutes until served | up to 3 | up to 6 |
| **Did anyone give up and leave?** | visitors who found no seat, or for whom the queue was too long | up to 3 % | up to 10 % |
| **Is the staircase a bottleneck?** | people waiting at the worst moment | up to 3 | up to 8 |

*Free seats* and *giving up* can both be high: a free seat that is too loud, does not allow the activity or is too small for the group helps nobody.

The chart below shows, hour by hour, how full it is (bars) and which share of the seated time is quiet enough (the row under the bars).

The plan shows one simulated day. The summary and the numbers on **Results** are averages over all repetitions.

---

## 7. Results: the numbers

### The headline numbers (top row)
- **Found a seat**: share of visitors who got a seat. The others gave up: no suitable seat, or the queue was too long. *Higher is better.*
- **Left because it was too loud**: share of visitors who sat down but left early because of the noise. *Lower is better.*
- **Seated time within people's own noise limit**: how much of all the time people sat there was quiet enough for them. *Higher is better.*
- **Hours of use**: all the time people spent seated. It is the fairest single number, because it goes down both when people are turned away and when they leave early. *Higher is better.*
- **Study & group-work hours**: the part of it spent studying or working together. *Higher is better.*
- **Wait**: at the machines (TU hub) or from joining the queue until paying (BHT). *Lower is better.*

The other numbers (queues, furniture, reused material, food) are under **All numbers** and in **Compare**.

"±" is the 95 % interval: how far the average could still be off because only a limited number of days were simulated. It does not cover wrong assumptions; for those see the next section.

### How much the results rest on assumptions
Under the plan:
- **Warnings** name visitor types who come but (almost) never find a seat, and why. For example, in a set-up where no seat allows group work, every project team is turned away; that is a rule of the layout, not a lack of seats.
- **How sure is this?** How much noise visitors put up with was never measured. Every run is repeated (6 days) with all visitors standing 5 dB less and 5 dB more, and the chart shows the range for the main numbers: one dot for *stand less noise*, one *as assumed*, one *stand more*. A wide range means the number depends on that assumption. A layout that beats another at both ends most likely does so whatever the true value is. (Switch it off under *Advanced settings* for a faster run.)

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
- **How loud is it?** A noise map in the same four bands as the live view (quiet, conversation, busy, loud); the number on each table is the average level there (for a furniture plan by time of day, with the furniture where it stood at each time), and dark dots mark where people left because of noise.
- **How long are the queues?** Every point that had a queue, with a label *longest queue / people the marked area holds*. A red label means the queue spills into the walkway.
- **Where did people give up?** Tables shaded purple by how many people per day wanted a seat there but found it full or too loud; the number is people per day.

Click a table to see its numbers on the right. The right panel lists every service point (longest queue, how busy, people served) and, under **Who had a good day?**, every persona: a bar with the share that stayed as planned (green), left because it was too loud (orange) and gave up (purple), then the numbers: visitors, how many gave up, how many left because it was too loud, the average level they heard against the most they put up with, and their wait.

### The chart
It shows how many people are doing what through the day, plus the noise at the seats (dark red line). **By persona** shows who is in the room when, for example whether the master students studying in the morning leave when the 12:15 lecture-break rush arrives. **Queues** shows queue lengths over time.

---

## 8. Compare: which layout is better?

Every run is saved. **Compare** shows the runs side by side, by default the latest run of each layout.

![Compare: the trade-off chart and the table](screenshots/compare.png)

**The trade-off chart** on top puts the two ways of losing visitors against each other: to the right, people who gave up (no seat); upwards, people who left because it was too loud. The best corner is bottom left. A bigger circle means more hours of use, and the crosses show the 95 % interval. Layouts that only swap one problem for the other move from the top left to the bottom right.

**The table** groups the numbers by question: *Do people find a place? · Is it quiet enough? · How is the space used? · Waiting · Furniture · Food and paying*. Rows in which nothing happens are left out.
- Under each value is its difference to **the column you compare against** (the first one; press **Compare against this** to choose another).
- The difference is taken **day by day**: runs with the same seed play the same visitors on the same days, so most of the day-to-day ups and downs cancel out.
- Green is better and red is worse, but only when the difference is larger than chance. *no real difference* means the simulated days cannot tell the two apart.
- **best** appears only when a layout leads all the others by more than chance.

With many rows, about 1 in 20 differences looks real by luck alone, so look for a pattern rather than a single coloured number. Runs made before 22 December 2026 use older noise measures: run those layouts again first.

 Tick or untick runs at the bottom to choose what to compare, download the minute-by-minute log, or delete old runs. To delete several at once, tick them in the first column (the box in its header selects all) and press **Delete selected**.

---

## 9. Personas: who visits the Mensa?

**The BHT Mensa and the TU hub use visitors built from student surveys** (sets *bht_mensa* and *tu_hub*). For the BHT Mensa (22 answers): *Student – lunch, then study or group work*, *Bachelor student – lunch with friends*, *Master student – lunch* and *Staff / faculty – lunch break*, with arrival times, group sizes, time per activity, diets, what they buy, budgets and patience taken from the answers. The number of visitors is an assumption. The noise limits are set so that about as many people leave because of noise as the survey suggests (27 %). To change them, open **Personas**, load the set, edit and save it under the same name. The ten personas below are the original seed set, used by your own plans.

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
  - All TU setups share the same room (section 2.1); the original seven are: **Co-working** (the tables above), **Empty room**, and the architect's five scenarios, measured from the drawings: **1 Quiet and active** (a small stage with 24 event chairs, three curtained study nooks, informal chairs), **2 Live music** (a 6 × 5 module stage, two social circles, audience chairs), **3 Group and focused work** (a 6-seat and a 12-seat table, five curtained study nooks), **4 Games and recreation** (table tennis, a curtained small-group corner, lounge chairs) and **5 Talks and presentations** (a 5 × 6 module stage with 23 audience chairs). Wavy lines on the plans are curtains: people can push through them but prefer to walk around, and they take about 10 dB off the sound passing through (an acoustic curtain; about half as loud). In the curtain's properties you can switch between light (5 dB), acoustic (10 dB) and heavy (20 dB) curtains. People in a group sit on neighbouring chairs.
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
