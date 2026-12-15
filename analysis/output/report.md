# Survey groups

Made by `analysis/survey_clusters.py`. About 20 answers per survey: read the groups as a way to look at the answers, not as proof.

## BHT Mensa survey

22 answers, 58 questions or answer options. Best number of groups: **2** (silhouette 2: 0.11, 3: 0.06, 4: 0.07; above 0.25 the groups are reasonably apart, below that they overlap). PC1 and PC2 show 24 % of the differences.

![PCA](bht_pca.png)

### How the PCA picture is made

Each answer option is scaled to mean 0 and standard deviation 1 first, so every question counts equally. A component is a weighted sum of all of them; the weight of each is its **loading** (from -1 to 1, the squares of one component's loadings add up to 1). A large positive loading moves a person to the right (PC1) or up (PC2) when they gave that answer or a high value; a large negative loading moves them left or down. **Explained variance** is how much of all the differences between people that component shows.

![PCA parts](bht_pca_parts.png)

| Component | Explained variance | Cumulative | Eigenvalue |
|---|---|---|---|
| PC1 | 12.9 % | 12.9 % | 7.85 |
| PC2 | 11.0 % | 23.9 % | 6.68 |
| PC3 | 10.0 % | 33.9 % | 6.10 |
| PC4 | 8.1 % | 42.0 % | 4.92 |
| PC5 | 6.8 % | 48.9 % | 4.15 |
| PC6 | 6.4 % | 55.3 % | 3.90 |
| PC7 | 5.8 % | 61.0 % | 3.50 |
| PC8 | 5.0 % | 66.0 % | 3.02 |

22 components in total; 12 are needed for 80 % of the differences. Components with an eigenvalue above 1 explain more than one question on its own would (17 here).

**PC1: top 10 loadings** (12.9 % of the differences)

| Question / answer option | Loading | Share of the component |
|---|---|---|
| role: Staff / Faculty | +0.279 | 7.8 % |
| diet: Halal or kosher only | -0.267 | 7.1 % |
| diet: Anything | +0.249 | 6.2 % |
| picks dish by: Fits my dietary needs (vegan, halal, etc.) | -0.241 | 5.8 % |
| gets: Nothing, I bring my own food | -0.239 | 5.7 % |
| spends EUR | +0.230 | 5.3 % |
| gets: A main dish | +0.229 | 5.2 % |
| rating: Ease of finding a seat | +0.227 | 5.2 % |
| picks dish by: Healthy / light meal | +0.209 | 4.4 % |
| rating: Length of queues | +0.197 | 3.9 % |
| *these 10 together* | | 56.6 % |

**PC2: top 10 loadings** (11.0 % of the differences)

| Question / answer option | Loading | Share of the component |
|---|---|---|
| gets: Yoghurt | +0.306 | 9.4 % |
| no suitable food: Eat somewhere else | -0.303 | 9.2 % |
| sits: quiet | +0.281 | 7.9 % |
| card balance: Rarely (less than 1 in 5 visits) | -0.228 | 5.2 % |
| no suitable food: Stay with my friends without food | +0.213 | 4.5 % |
| picks dish by: Low price | +0.205 | 4.2 % |
| leaves early because: Too loud / distracting | +0.191 | 3.6 % |
| minutes: coffee_social | +0.189 | 3.6 % |
| role: Staff / Faculty | -0.185 | 3.4 % |
| minutes: study_alone | -0.183 | 3.3 % |
| *these 10 together* | | 54.3 % |

All loadings for PC1–PC8: `bht_loadings.csv`.

### How many groups? Elbow curve and silhouette

**Inertia** is the sum of squared distances of every person to the centre of their group: it always falls when you add a group, so look for the **elbow**, where an extra group stops removing much. The **silhouette** (from -1 to 1) says how much closer people are to their own group than to the next one; the number of groups used is the one with the best silhouette (2-4). Elbow here: **5**, used: **2**.

![Elbow](bht_elbow.png)

| Groups (k) | Inertia | Removed by this extra group | Silhouette |
|---|---|---|---|
| 1 | 1276.0 |  |  |
| 2 | 1137.6 | 10.8 % | 0.112 |
| 3 | 1024.9 | 8.8 % | 0.061 |
| 4 | 941.0 | 6.6 % | 0.066 |
| 5 | 838.1 | 8.1 % | 0.084 |
| 6 | 778.8 | 4.6 % | 0.070 |
| 7 | 717.6 | 4.8 % | 0.067 |
| 8 | 637.8 | 6.3 % | 0.075 |

A smooth curve with no clear elbow and silhouettes below 0.25 mean the answers do not fall into clearly separate groups; the groups are still useful to describe typical answer patterns.

![Groups](bht_groups.png)

**Group 1** (19 people), most different in:
- role: Staff / Faculty: average 0.00 (-0.4 SD)
- group size: average 3.11 (+0.2 SD)
- rating: Length of queues: average 2.21 (-0.2 SD)
- diet: Halal or kosher only: average 0.79 (+0.2 SD)
- picks dish by: Healthy / light meal: average 0.21 (-0.2 SD)
- sits: food: average 0.00 (-0.2 SD)

**Group 2** (3 people), most different in:
- role: Staff / Faculty: average 1.00 (+2.5 SD)
- group size: average 1.00 (-1.5 SD)
- rating: Length of queues: average 3.33 (+1.5 SD)
- picks dish by: Healthy / light meal: average 1.00 (+1.4 SD)
- diet: Halal or kosher only: average 0.00 (-1.4 SD)
- sits: food: average 0.33 (+1.4 SD)

## TU hub survey

20 answers, 63 questions or answer options. Best number of groups: **4** (silhouette 2: 0.05, 3: 0.05, 4: 0.07; above 0.25 the groups are reasonably apart, below that they overlap). PC1 and PC2 show 24 % of the differences.

![PCA](tu_pca.png)

### How the PCA picture is made

Each answer option is scaled to mean 0 and standard deviation 1 first, so every question counts equally. A component is a weighted sum of all of them; the weight of each is its **loading** (from -1 to 1, the squares of one component's loadings add up to 1). A large positive loading moves a person to the right (PC1) or up (PC2) when they gave that answer or a high value; a large negative loading moves them left or down. **Explained variance** is how much of all the differences between people that component shows.

![PCA parts](tu_pca_parts.png)

| Component | Explained variance | Cumulative | Eigenvalue |
|---|---|---|---|
| PC1 | 12.7 % | 12.7 % | 8.41 |
| PC2 | 11.5 % | 24.2 % | 7.61 |
| PC3 | 10.2 % | 34.4 % | 6.77 |
| PC4 | 8.7 % | 43.1 % | 5.78 |
| PC5 | 7.8 % | 50.9 % | 5.15 |
| PC6 | 7.2 % | 58.0 % | 4.75 |
| PC7 | 6.6 % | 64.6 % | 4.40 |
| PC8 | 5.4 % | 70.1 % | 3.60 |

20 components in total; 11 are needed for 80 % of the differences. Components with an eigenvalue above 1 explain more than one question on its own would (18 here).

**PC1: top 10 loadings** (12.7 % of the differences)

| Question / answer option | Loading | Share of the component |
|---|---|---|
| would use for: Meeting people or taking a break | +0.251 | 6.3 % |
| uses space as: Eat/drink + Socialise | +0.243 | 5.9 % |
| minutes: calls | -0.215 | 4.6 % |
| missing: Creative workshop space | -0.206 | 4.3 % |
| sits: anywhere | -0.204 | 4.2 % |
| interested in: Student-led talks or discussions | -0.203 | 4.1 % |
| colour: Greys / Beiges | +0.198 | 3.9 % |
| minutes: eating | +0.195 | 3.8 % |
| needs: Large shared tables for group work | +0.188 | 3.6 % |
| between classes: Outdoor space on campus | +0.184 | 3.4 % |
| *these 10 together* | | 44.1 % |

**PC2: top 10 loadings** (11.5 % of the differences)

| Question / answer option | Loading | Share of the component |
|---|---|---|
| missing: Informal lounge area | +0.271 | 7.3 % |
| uses space as: Study/work → Eat/drink | +0.262 | 6.8 % |
| needs: Whiteboards or other writable surfaces | -0.258 | 6.7 % |
| between classes: I usually leave campus or don’t have breaks there | +0.252 | 6.4 % |
| interested in: Repair café | +0.240 | 5.8 % |
| interested in: Social events such as game or film nights | +0.223 | 5.0 % |
| sits: entrance_exit | +0.219 | 4.8 % |
| missing: Quiet spaces for individual working, studying / phone or video calls | +0.207 | 4.3 % |
| colour: Green | -0.196 | 3.8 % |
| needs: Large shared tables for group work | -0.185 | 3.4 % |
| *these 10 together* | | 54.3 % |

All loadings for PC1–PC8: `tu_loadings.csv`.

### How many groups? Elbow curve and silhouette

**Inertia** is the sum of squared distances of every person to the centre of their group: it always falls when you add a group, so look for the **elbow**, where an extra group stops removing much. The **silhouette** (from -1 to 1) says how much closer people are to their own group than to the next one; the number of groups used is the one with the best silhouette (2-4). Elbow here: **2**, used: **4**.

![Elbow](tu_elbow.png)

| Groups (k) | Inertia | Removed by this extra group | Silhouette |
|---|---|---|---|
| 1 | 1260.0 |  |  |
| 2 | 1125.1 | 10.7 % | 0.052 |
| 3 | 1031.4 | 7.4 % | 0.049 |
| 4 | 912.2 | 9.5 % | 0.070 |
| 5 | 827.9 | 6.7 % | 0.071 |
| 6 | 739.5 | 7.0 % | 0.079 |
| 7 | 666.9 | 5.8 % | 0.074 |
| 8 | 581.5 | 6.8 % | 0.094 |

A smooth curve with no clear elbow and silhouettes below 0.25 mean the answers do not fall into clearly separate groups; the groups are still useful to describe typical answer patterns.

![Groups](tu_groups.png)

**Group 1** (4 people), most different in:
- interested in: Social events such as game or film nights: average 1.00 (+1.7 SD)
- between classes: I usually leave campus or don’t have breaks there: average 1.00 (+1.5 SD)
- needs: Outdoor tables and seating: average 0.50 (+1.3 SD)
- sits: entrance_exit: average 0.50 (+1.3 SD)
- missing: Informal lounge area: average 1.00 (+1.2 SD)
- colour: Orange: average 0.75 (+1.1 SD)

**Group 2** (10 people), most different in:
- missing: Informal lounge area: average 0.10 (-0.6 SD)
- sits: quiet: average 0.30 (-0.6 SD)
- colour: Greys / Beiges: average 0.00 (-0.6 SD)
- would use for: Meeting people or taking a break: average 0.20 (-0.5 SD)
- university: UdK: average 0.00 (-0.5 SD)
- uses space as: Study/work → Eat/drink: average 0.10 (-0.4 SD)

**Group 3** (3 people), most different in:
- between classes: Faculty common room: average 1.00 (+2.3 SD)
- university: UdK: average 1.00 (+1.9 SD)
- colour: Greys / Beiges: average 1.00 (+1.7 SD)
- uses space as: Study/work → Eat/drink: average 1.00 (+1.5 SD)
- missing: Informal lounge area: average 1.00 (+1.2 SD)
- interested in: Peer study sessions or skill-sharing: average 0.00 (-1.2 SD)

**Group 4** (3 people), most different in:
- needs: Large shared tables for group work: average 1.00 (+2.3 SD)
- university: BHT: average 0.67 (+1.8 SD)
- needs: Whiteboards or other writable surfaces: average 1.00 (+1.5 SD)
- minutes: eating: average 31.67 (+1.1 SD)
- would use for: Meeting people or taking a break: average 1.00 (+1.1 SD)
- uses space as: Eat/drink + Socialise: average 1.00 (+1.0 SD)

## Both surveys, shared questions

42 answers, 12 questions or answer options. Best number of groups: **2** (silhouette 2: 0.17, 3: 0.14, 4: 0.13; above 0.25 the groups are reasonably apart, below that they overlap). PC1 and PC2 show 35 % of the differences.

![PCA](combined_pca.png)

### How the PCA picture is made

Each answer option is scaled to mean 0 and standard deviation 1 first, so every question counts equally. A component is a weighted sum of all of them; the weight of each is its **loading** (from -1 to 1, the squares of one component's loadings add up to 1). A large positive loading moves a person to the right (PC1) or up (PC2) when they gave that answer or a high value; a large negative loading moves them left or down. **Explained variance** is how much of all the differences between people that component shows.

![PCA parts](combined_pca_parts.png)

| Component | Explained variance | Cumulative | Eigenvalue |
|---|---|---|---|
| PC1 | 19.9 % | 19.9 % | 2.45 |
| PC2 | 14.9 % | 34.8 % | 1.83 |
| PC3 | 12.6 % | 47.4 % | 1.55 |
| PC4 | 10.6 % | 58.1 % | 1.30 |
| PC5 | 9.4 % | 67.4 % | 1.15 |
| PC6 | 9.3 % | 76.8 % | 1.15 |
| PC7 | 6.8 % | 83.6 % | 0.84 |
| PC8 | 5.2 % | 88.9 % | 0.65 |

12 components in total; 7 are needed for 80 % of the differences. Components with an eigenvalue above 1 explain more than one question on its own would (6 here).

**PC1: top 10 loadings** (19.9 % of the differences)

| Question / answer option | Loading | Share of the component |
|---|---|---|
| minutes: group_work | +0.562 | 31.5 % |
| minutes: calls | +0.549 | 30.1 % |
| minutes: study_alone | +0.366 | 13.4 % |
| arrival hour | +0.357 | 12.7 % |
| minutes: coffee_social | +0.288 | 8.3 % |
| minutes: eating | -0.149 | 2.2 % |
| group size | -0.093 | 0.9 % |
| sits: entrance_exit | -0.057 | 0.3 % |
| seat search min | +0.048 | 0.2 % |
| sits: wall_window | -0.044 | 0.2 % |
| *these 10 together* | | 99.9 % |

**PC2: top 10 loadings** (14.9 % of the differences)

| Question / answer option | Loading | Share of the component |
|---|---|---|
| sits: anywhere | +0.507 | 25.7 % |
| group size | -0.429 | 18.4 % |
| sits: quiet | -0.375 | 14.0 % |
| minutes: eating | -0.320 | 10.3 % |
| minutes: coffee_social | -0.317 | 10.1 % |
| seat search min | -0.299 | 8.9 % |
| sits: entrance_exit | -0.226 | 5.1 % |
| minutes: calls | +0.147 | 2.2 % |
| sits: wall_window | -0.138 | 1.9 % |
| minutes: group_work | -0.133 | 1.8 % |
| *these 10 together* | | 98.4 % |

All loadings for PC1–PC8: `combined_loadings.csv`.

### How many groups? Elbow curve and silhouette

**Inertia** is the sum of squared distances of every person to the centre of their group: it always falls when you add a group, so look for the **elbow**, where an extra group stops removing much. The **silhouette** (from -1 to 1) says how much closer people are to their own group than to the next one; the number of groups used is the one with the best silhouette (2-4). Elbow here: **2**, used: **2**.

![Elbow](combined_elbow.png)

| Groups (k) | Inertia | Removed by this extra group | Silhouette |
|---|---|---|---|
| 1 | 504.0 |  |  |
| 2 | 429.1 | 14.9 % | 0.169 |
| 3 | 384.0 | 8.9 % | 0.135 |
| 4 | 343.7 | 8.0 % | 0.133 |
| 5 | 308.8 | 6.9 % | 0.143 |
| 6 | 277.0 | 6.3 % | 0.152 |
| 7 | 249.8 | 5.4 % | 0.151 |
| 8 | 225.2 | 4.9 % | 0.169 |

A smooth curve with no clear elbow and silhouettes below 0.25 mean the answers do not fall into clearly separate groups; the groups are still useful to describe typical answer patterns.

![Groups](combined_groups.png)

Answers per group and survey:

| Group | BHT Mensa | TU hub |
|---|---|---|
| 1 | 21 | 9 |
| 2 | 1 | 11 |

**Group 1** (30 people), most different in:
- minutes: group_work: average 15.00 (-0.5 SD)
- minutes: calls: average 1.00 (-0.4 SD)
- arrival hour: average 12.06 (-0.3 SD)
- minutes: coffee_social: average 14.50 (-0.3 SD)
- minutes: study_alone: average 23.33 (-0.3 SD)
- seat search min: average 3.17 (-0.1 SD)

**Group 2** (12 people), most different in:
- minutes: group_work: average 63.33 (+1.2 SD)
- minutes: calls: average 27.08 (+1.0 SD)
- arrival hour: average 13.73 (+0.8 SD)
- minutes: coffee_social: average 28.75 (+0.7 SD)
- minutes: study_alone: average 64.17 (+0.7 SD)
- seat search min: average 4.08 (+0.3 SD)
