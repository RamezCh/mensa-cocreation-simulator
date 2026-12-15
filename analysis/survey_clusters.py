"""Survey clustering helper (separate from the simulation code).

Finds groups of similar respondents in each survey on its own, then in both surveys together, and draws them:

  1. BHT Mensa survey      (data/bht_mensa_survey.csv)  - all its questions
  2. TU hub survey         (data/hackathon_survey.csv)  - all its questions
  3. both surveys together - only the questions both surveys ask (group size, time per activity, arrival time,
                             how long people look for a seat, where they like to sit)

For each: answers -> numbers (minutes, days, choices as 0/1), scaled, PCA to two dimensions for the picture,
k-means with the number of groups that separates best (silhouette score, 2-4 groups for ~20 answers each).

Output in analysis/output/: per run the PCA picture, what PC1/PC2 are made of (variance and loadings), the
elbow curve with silhouette scores, what makes each group different, and report.md with all the numbers. With about 20 answers per survey, groups are a way to look at the data, not proof.

Run:  pip install -r analysis/requirements.txt
      python analysis/survey_clusters.py
"""
from __future__ import annotations

import re
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from sklearn.cluster import KMeans
from sklearn.decomposition import PCA
from sklearn.metrics import silhouette_score
from sklearn.preprocessing import StandardScaler

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
OUT = Path(__file__).resolve().parent / "output"
SEED = 0
# colour-blind safe (Okabe-Ito); groups also get their own marker so colour is never the only cue
COLOURS = ["#0072B2", "#E69F00", "#009E73", "#CC79A7", "#56B4E9", "#D55E00"]
MARKERS = ["o", "s", "^", "D", "v", "P"]


# --------------------------------------------------------------------------------------------- answers to numbers
def _key(s: str) -> str:
    return re.sub(r"[^a-z0-9+]", "", s.lower())


MINUTES = {"idontdothis": 0, "under20min": 15, "2040min": 30, "4060min": 50, "over60min": 75, "12h": 90, "2+hours": 150}
SEAT_SEARCH = {"idleaverightaway": 0.5, "leavingrightaway": 0.5, "13min": 2, "35min": 4, "under5min": 3, "510min": 7.5,
               "over10min": 12}
QUEUE_WAIT = SEAT_SEARCH
GROUP = {"alone": 1, "1": 1, "inapair": 2, "2": 2, "inasmallgroup34people": 3.5, "34": 3.5,
         "inalargegroup5ormore": 5.5, "over4": 5.5}
BHT_FREQ = {"45daysperweek": 4.5, "3daysperweek": 3, "2daysperweek": 2, "1dayperweek": 1, "every23weeks": 0.4,
            "aboutonceamonth": 0.25, "neveralmostneverlessthanonceamonth": 0.1}
TU_FREQ = {"3ormoredaysperweek": 3.5, "12daysperweek": 1.5, "lessthanonceaweek": 0.5, "probablynever": 0}
EVENING = {"3ormoretimesaweek": 3.5, "12timesaweek": 1.5, "lessthanonceaweek": 0.5, "never": 0}
BHT_ARRIVE = {"10001100": 10.5, "11001145": 11.4, "11451230": 12.1, "12301330": 13.0, "after1330": 14.0}
TU_ARRIVE = {"1012": 11, "1214": 13, "1416": 15, "1618": 17}
# where people like to sit, in words both surveys share
SEAT_PLACE = {"aquietareaattheback": "quiet", "quietarea": "quiet", "alongawallorwindow": "wall_window",
              "nexttowallwindow": "wall_window", "anywhereitdoesntmatter": "anywhere", "nopreference": "anywhere",
              "neartheexit": "entrance_exit", "neartheentranceexit": "entrance_exit", "neartheentrance": "entrance_exit",
              "closetothefoodcounters": "food", "coucharea": "couch", "chairs": "chairs"}
ACTIVITIES = {"eat": "eating", "studying": "study_alone", "group": "group_work", "coffee": "coffee_social",
              "phone": "calls", "events": "events"}


def picks(cell) -> list[str]:
    return [x.strip() for x in str(cell).split(";") if x.strip() and str(cell) != "nan"]


def one_hot(series: pd.Series, prefix: str, min_count: int = 2) -> pd.DataFrame:
    """A 0/1 column per answer option (single or multi choice). Options picked by fewer than min_count people
    are left out: with ~20 answers one person's free-text option would otherwise get a whole dimension."""
    rows = [picks(v) for v in series]
    opts = pd.Series([o for r in rows for o in r]).value_counts()
    keep = [o for o, n in opts.items() if n >= min_count]
    return pd.DataFrame({f"{prefix}: {o}": [int(o in r) for r in rows] for o in keep}, index=series.index)


def mapped(series: pd.Series, table: dict, how: str = "mean") -> pd.Series:
    def f(v):
        vals = [table[_key(p)] for p in picks(v) if _key(p) in table]
        if not vals:
            return np.nan
        return float(np.mean(vals)) if how == "mean" else float(max(vals))
    return series.map(f)


def col(df: pd.DataFrame, *words: str) -> str:
    for c in df.columns:
        if all(w.lower() in c.lower() for w in words):
            return c
    raise KeyError(words)


def activity_minutes(df: pd.DataFrame) -> pd.DataFrame:
    out = {}
    for c in df.columns:
        m = re.search(r"\[(.+?)\]", c)
        if not m or "time" not in c.lower():
            continue
        name = next((v for k, v in ACTIVITIES.items() if k in m.group(1).lower()), None)
        if name:
            out[f"minutes: {name}"] = mapped(df[c], MINUTES)
    return pd.DataFrame(out, index=df.index)


def seat_places(series: pd.Series) -> pd.DataFrame:
    rows = [{SEAT_PLACE.get(_key(p), "other") for p in picks(v)} for v in series]
    places = sorted({p for r in rows for p in r} - {"other"})
    return pd.DataFrame({f"sits: {p}": [int(p in r) for r in rows] for p in places}, index=series.index)


def load(name: str) -> pd.DataFrame:
    return pd.read_csv(DATA / name, encoding="utf-8-sig", dtype=str).fillna("")


def bht_features(df: pd.DataFrame) -> pd.DataFrame:
    f = pd.concat([
        one_hot(df[col(df, "primary role")], "role", 1),
        mapped(df[col(df, "how often do you usually visit")], BHT_FREQ).rename("visits per week"),
        mapped(df[col(df, "when do you usually arrive")], BHT_ARRIVE).rename("arrival hour"),
        mapped(df[col(df, "how do you most often arrive")], GROUP).rename("group size"),
        activity_minutes(df),
        one_hot(df[col(df, "what do you usually get")], "gets"),
        one_hot(df[col(df, "dietary")], "diet"),
        one_hot(df[col(df, "what matters most")], "picks dish by"),
        pd.to_numeric(df[col(df, "usually spend per")], errors="coerce").rename("spends EUR"),
        pd.to_numeric(df[col(df, "most you would pay")], errors="coerce").rename("would pay up to EUR"),
        one_hot(df[col(df, "nothing on today")], "no suitable food"),
        one_hot(df[col(df, "run out of balance")], "card balance"),
        (df[col(df, "banknotes")].str.strip() == "Yes").astype(int).rename("carries banknotes"),
        mapped(df[col(df, "wait in the food queue")], QUEUE_WAIT).rename("queue patience min"),
        mapped(df[col(df, "look for a free seat")], SEAT_SEARCH).rename("seat search min"),
        seat_places(df[col(df, "where do you prefer")]),
        pd.to_numeric(df[col(df, "sensitive")], errors="coerce").rename("noise sensitivity 1-5"),
        one_hot(df[col(df, "leave earlier")], "leaves early because"),
        mapped(df[col(df, "stayed open in the evening")], EVENING).rename("evening visits per week"),
        *[pd.to_numeric(df[c].str.split(";").str[0], errors="coerce").rename(f"rating: {re.search(r'\[(.+?):?\]', c).group(1)}")
          for c in df.columns if c.lower().startswith("how would you rate")],
    ], axis=1)
    return f


def tu_features(df: pd.DataFrame) -> pd.DataFrame:
    return pd.concat([
        one_hot(df[col(df, "which university")], "university"),
        one_hot(df[col(df, "spend time on campus")], "between classes"),
        mapped(df[col(df, "usual group size")], GROUP).rename("group size"),
        one_hot(df[col(df, "how do you usually use")], "uses space as"),
        one_hot(df[col(df, "missing the most")], "missing"),
        mapped(df[col(df, "how often would you expect")], TU_FREQ).rename("expected days per week"),
        one_hot(df[col(df, "mainly use it for")], "would use for"),
        mapped(df[col(df, "what time would you arrive")], TU_ARRIVE).rename("arrival hour"),
        one_hot(df[col(df, "furniture or equipment")], "needs"),
        one_hot(df[col(df, "activities would you be interested")], "interested in"),
        activity_minutes(df),
        mapped(df[col(df, "look for a free seat")], SEAT_SEARCH).rename("seat search min"),
        seat_places(df[col(df, "where do you prefer")]),
        one_hot(df[col(df, "preferred main color")], "colour"),
    ], axis=1)


SHARED = ["group size", "arrival hour", "seat search min", "minutes: eating", "minutes: study_alone",
          "minutes: group_work", "minutes: coffee_social", "minutes: calls",
          "sits: quiet", "sits: wall_window", "sits: anywhere", "sits: entrance_exit"]


# --------------------------------------------------------------------------------------------------- analysis
def prepare(f: pd.DataFrame) -> pd.DataFrame:
    f = f.apply(pd.to_numeric, errors="coerce")
    f = f.fillna(f.median()).fillna(0)          # an unanswered question takes the typical answer
    return f.loc[:, f.std() > 0]                # a question everyone answered the same says nothing


def cluster(X: np.ndarray, kmax: int = 4) -> tuple[np.ndarray, int, dict]:
    scores = {}
    for k in range(2, min(kmax, len(X) - 1) + 1):
        lab = KMeans(k, n_init=50, random_state=SEED).fit_predict(X)
        scores[k] = silhouette_score(X, lab)
    k = max(scores, key=scores.get)
    return KMeans(k, n_init=50, random_state=SEED).fit_predict(X), k, scores


def elbow(name: str, title: str, X: np.ndarray, chosen: int, kmax: int = 8) -> str:
    """Elbow curve: within-group sum of squares (inertia) for 1..kmax groups, next to the silhouette score.
    The 'elbow' is where adding a group stops paying off; it is read from the drop per extra group."""
    ks = list(range(1, min(kmax, len(X) - 1) + 1))
    inertia, sil = [], []
    for k in ks:
        km = KMeans(k, n_init=50, random_state=SEED).fit(X)
        inertia.append(km.inertia_)
        sil.append(silhouette_score(X, km.labels_) if k > 1 else np.nan)
    drop = [np.nan] + [(inertia[i - 1] - inertia[i]) / inertia[0] * 100 for i in range(1, len(ks))]
    # elbow: the last k whose extra group still removes clearly more than the following one (second difference)
    d2 = [drop[i] - drop[i + 1] for i in range(1, len(ks) - 1)]
    elbow_k = ks[1 + int(np.nanargmax(d2))] if d2 else chosen

    fig, ax = plt.subplots(figsize=(7, 4.2))
    ax.plot(ks, inertia, marker="o", color="#0072B2", lw=1.8, label="within-group sum of squares (inertia)")
    ax.scatter([elbow_k], [inertia[ks.index(elbow_k)]], s=160, facecolor="none", edgecolor="#D55E00", lw=2,
               zorder=3, label=f"elbow: {elbow_k} groups")
    ax.set_xlabel("number of groups (k)"); ax.set_ylabel("inertia (lower = tighter groups)")
    ax.set_xticks(ks)
    ax2 = ax.twinx()
    ax2.plot(ks[1:], sil[1:], marker="s", ls="--", color="#009E73", lw=1.5, label="silhouette (higher = more apart)")
    ax2.set_ylabel("silhouette score", color="#009E73"); ax2.tick_params(axis="y", colors="#009E73")
    ax2.axvline(chosen, color="#999", lw=0.8, ls=":")
    ax2.text(chosen, ax2.get_ylim()[1], f" used: {chosen}", va="top", fontsize=8, color="#555")
    h1, l1 = ax.get_legend_handles_labels(); h2, l2 = ax2.get_legend_handles_labels()
    ax.legend(h1 + h2, l1 + l2, fontsize=8, frameon=False, loc="upper right")
    ax.set_title(f"{title}: elbow curve", loc="left", fontsize=11)
    for a in (ax, ax2):
        a.spines["top"].set_visible(False)
    fig.tight_layout()
    fig.savefig(OUT / f"{name}_elbow.png", dpi=160)
    plt.close(fig)

    rows = ["### How many groups? Elbow curve and silhouette", "",
            "**Inertia** is the sum of squared distances of every person to the centre of their group: it always "
            "falls when you add a group, so look for the **elbow**, where an extra group stops removing much. The "
            "**silhouette** (from -1 to 1) says how much closer people are to their own group than to the next one; "
            f"the number of groups used is the one with the best silhouette (2-4). Elbow here: **{elbow_k}**, used: "
            f"**{chosen}**.", "", f"![Elbow]({name}_elbow.png)", "",
            "| Groups (k) | Inertia | Removed by this extra group | Silhouette |", "|---|---|---|---|"]
    rows += [f"| {k} | {i:.1f} | {'' if np.isnan(d) else f'{d:.1f} %'} | {'' if np.isnan(sv) else f'{sv:.3f}'} |"
             for k, i, d, sv in zip(ks, inertia, drop, sil)]
    rows += ["", "A smooth curve with no clear elbow and silhouettes below 0.25 mean the answers do not fall into "
             "clearly separate groups; the groups are still useful to describe typical answer patterns.", ""]
    return "\n".join(rows)


def profile(f: pd.DataFrame, labels: np.ndarray, top: int = 6) -> dict[int, list[tuple[str, float, float]]]:
    """Per group: the questions where it differs most from everyone (in standard deviations), with the group's
    average answer."""
    z = (f - f.mean()) / f.std()
    out = {}
    for g in sorted(set(labels)):
        d = z[labels == g].mean().sort_values(key=abs, ascending=False).head(top)
        out[g] = [(c, float(d[c]), float(f.loc[labels == g, c].mean())) for c in d.index]
    return out


def pca_tables(name: str, f: pd.DataFrame, full: PCA, top: int = 10) -> str:
    """What the PCA picture is made of: variance per component (table + scree plot), and the loadings of PC1
    and PC2 (table + bar chart). All loadings go to <name>_loadings.csv."""
    ev = full.explained_variance_ratio_ * 100
    n = min(8, len(ev))
    load = pd.DataFrame(full.components_[:n].T, index=f.columns, columns=[f"PC{i + 1}" for i in range(n)])
    load.round(4).to_csv(OUT / f"{name}_loadings.csv", index_label="question / answer option")

    # scree plot + loadings bars in one picture
    fig, axes = plt.subplots(1, 3, figsize=(15, 5.2), gridspec_kw={"width_ratios": [1, 1.4, 1.4]})
    ax = axes[0]
    ax.bar(range(1, n + 1), ev[:n], color=["#0072B2"] * 2 + ["#9bb8d3"] * (n - 2))
    ax.plot(range(1, n + 1), np.cumsum(ev[:n]), color="#D55E00", marker="o", lw=1.5, label="cumulative")
    for i in range(n):
        ax.text(i + 1, ev[i] + 1, f"{ev[i]:.0f}%", ha="center", fontsize=8)
    ax.set_xticks(range(1, n + 1), [f"PC{i}" for i in range(1, n + 1)], fontsize=8)
    ax.set_ylabel("% of the differences explained"); ax.set_ylim(0, 105)
    ax.set_title("Variance per component (PC1, PC2 = the picture)", loc="left", fontsize=10)
    ax.legend(frameon=False, fontsize=8)
    for pc, ax in zip(("PC1", "PC2"), axes[1:]):
        t = load[pc].reindex(load[pc].abs().sort_values(ascending=False).index).head(top)[::-1]
        ax.barh([c[:44] for c in t.index], t.values, color=["#0072B2" if v > 0 else "#D55E00" for v in t.values])
        ax.axvline(0, color="#999", lw=0.8)
        ax.set_title(f"{pc} ({ev[int(pc[2]) - 1]:.0f} %): top {top} loadings", loc="left", fontsize=10)
        ax.set_xlabel("loading (blue: pushes right/up, orange: left/down)", fontsize=8)
        ax.tick_params(labelsize=7.5)
    for ax in axes:
        for s_ in ("top", "right"):
            ax.spines[s_].set_visible(False)
    fig.tight_layout()
    fig.savefig(OUT / f"{name}_pca_parts.png", dpi=160)
    plt.close(fig)

    rows = ["### How the PCA picture is made", "",
            "Each answer option is scaled to mean 0 and standard deviation 1 first, so every question counts equally. "
            "A component is a weighted sum of all of them; the weight of each is its **loading** (from -1 to 1, the "
            "squares of one component's loadings add up to 1). A large positive loading moves a person to the right "
            "(PC1) or up (PC2) when they gave that answer or a high value; a large negative loading moves them left "
            "or down. **Explained variance** is how much of all the differences between people that component shows.",
            "", f"![PCA parts]({name}_pca_parts.png)", "",
            "| Component | Explained variance | Cumulative | Eigenvalue |", "|---|---|---|---|"]
    cum = np.cumsum(ev)
    rows += [f"| PC{i + 1} | {ev[i]:.1f} % | {cum[i]:.1f} % | {full.explained_variance_[i]:.2f} |" for i in range(n)]
    k80 = int(np.searchsorted(cum, 80) + 1)
    rows += ["", f"{len(ev)} components in total; {k80} are needed for 80 % of the differences. Components with an "
             f"eigenvalue above 1 explain more than one question on its own would ({int((full.explained_variance_ > 1).sum())} here).", ""]
    for pc in ("PC1", "PC2"):
        t = load[pc].reindex(load[pc].abs().sort_values(ascending=False).index).head(top)
        rows += [f"**{pc}: top {top} loadings** ({ev[int(pc[2]) - 1]:.1f} % of the differences)", "",
                 "| Question / answer option | Loading | Share of the component |", "|---|---|---|"]
        rows += [f"| {c} | {v:+.3f} | {v * v * 100:.1f} % |" for c, v in t.items()]
        rows += [f"| *these {top} together* | | {(t ** 2).sum() * 100:.1f} % |", ""]
    rows += [f"All loadings for PC1–PC{n}: `{name}_loadings.csv`.", ""]
    return "\n".join(rows)


def run(name: str, title: str, f: pd.DataFrame, source: pd.Series | None = None) -> str:
    f = prepare(f)
    X = StandardScaler().fit_transform(f)
    labels, k, scores = cluster(X)
    full = PCA(random_state=SEED).fit(X)          # all components, for the variance table and scree plot
    pca = PCA(2, random_state=SEED).fit(X)
    P = pca.transform(X)
    var = pca.explained_variance_ratio_ * 100
    pca_md = pca_tables(name, f, full)
    elbow_md = elbow(name, title, X, k)
    prof = profile(f, labels)

    # --- PCA picture: colour and marker = group; in the combined run, filled = BHT, hollow = TU
    fig, ax = plt.subplots(figsize=(7.5, 6))
    for g in range(k):
        m = labels == g
        if source is None:
            ax.scatter(P[m, 0], P[m, 1], s=70, color=COLOURS[g], marker=MARKERS[g], label=f"Group {g + 1} ({m.sum()})",
                       edgecolor="white", linewidth=0.8)
        else:
            for s, filled in (("BHT Mensa", True), ("TU hub", False)):
                ms = m & (source.values == s)
                if ms.any():
                    ax.scatter(P[ms, 0], P[ms, 1], s=70, marker=MARKERS[g], linewidth=1.5,
                               facecolor=COLOURS[g] if filled else "white", edgecolor=COLOURS[g],
                               label=f"Group {g + 1} · {s} ({ms.sum()})")
    # the 3 strongest questions along each axis, as arrows
    load = pd.DataFrame(pca.components_.T, index=f.columns, columns=["pc1", "pc2"])
    strong = (load.pc1.abs() + load.pc2.abs()).sort_values(ascending=False).head(6).index
    sx = np.abs(P).max(axis=0) * 0.9 / np.abs(load.loc[strong].values).max()
    for c in strong:
        x, y = load.loc[c, "pc1"] * sx[0], load.loc[c, "pc2"] * sx[1]
        ax.annotate("", (x, y), (0, 0), arrowprops=dict(arrowstyle="->", color="#555", lw=0.9))
        ax.text(x * 1.06, y * 1.06, c, fontsize=7.5, color="#333", ha="center")
    tips = np.array([[load.loc[c, "pc1"] * sx[0], load.loc[c, "pc2"] * sx[1]] for c in strong])
    lo, hi = np.minimum(P.min(0), tips.min(0) * 1.15), np.maximum(P.max(0), tips.max(0) * 1.15)
    ax.set_xlim(lo[0] - 0.3, hi[0] + 0.3); ax.set_ylim(lo[1] - 0.3, hi[1] + 0.3)   # keep arrow labels inside
    ax.axhline(0, color="#ddd", lw=0.8, zorder=0); ax.axvline(0, color="#ddd", lw=0.8, zorder=0)
    ax.set_xlabel(f"PC1 ({var[0]:.0f} % of the differences)")
    ax.set_ylabel(f"PC2 ({var[1]:.0f} % of the differences)")
    ax.set_title(f"{title}: {len(f)} answers in {k} groups", loc="left", fontsize=12)
    ax.legend(fontsize=8, frameon=False, loc="best")
    for s in ("top", "right"):
        ax.spines[s].set_visible(False)
    fig.tight_layout()
    fig.savefig(OUT / f"{name}_pca.png", dpi=160)
    plt.close(fig)

    # --- what makes each group different: bars in standard deviations from everyone's average
    fig, axes = plt.subplots(1, k, figsize=(4.2 * k, 3.6), sharex=True)
    for g, ax in zip(range(k), np.atleast_1d(axes)):
        items = prof[g][::-1]
        ax.barh([c[:38] for c, _, _ in items], [d for _, d, _ in items], color=COLOURS[g])
        ax.axvline(0, color="#999", lw=0.8)
        ax.set_title(f"Group {g + 1} ({(labels == g).sum()} people)", fontsize=10, loc="left")
        ax.tick_params(labelsize=7.5)
        for s in ("top", "right"):
            ax.spines[s].set_visible(False)
    fig.supxlabel("difference from the average of everyone (standard deviations)", fontsize=9)
    fig.tight_layout()
    fig.savefig(OUT / f"{name}_groups.png", dpi=160)
    plt.close(fig)

    # --- report
    lines = [f"## {title}", "",
             f"{len(f)} answers, {f.shape[1]} questions or answer options. Best number of groups: **{k}** "
             f"(silhouette {', '.join(f'{kk}: {v:.2f}' for kk, v in scores.items())}; above 0.25 the groups are "
             f"reasonably apart, below that they overlap). PC1 and PC2 show {var.sum():.0f} % of the differences.", "",
             f"![PCA]({name}_pca.png)", "", pca_md, elbow_md, f"![Groups]({name}_groups.png)", ""]
    if source is not None:
        ct = pd.crosstab(labels + 1, source.values)
        lines += ["Answers per group and survey:", "", "| Group | " + " | ".join(ct.columns) + " |",
                  "|---|" + "---|" * len(ct.columns)]
        lines += [f"| {g} | " + " | ".join(str(v) for v in ct.loc[g]) + " |" for g in ct.index] + [""]
    for g in range(k):
        lines.append(f"**Group {g + 1}** ({(labels == g).sum()} people), most different in:")
        lines += [f"- {c}: average {avg:.2f} ({'+' if d > 0 else ''}{d:.1f} SD)" for c, d, avg in prof[g]]
        lines.append("")
    pd.DataFrame({"group": labels + 1, "pc1": P[:, 0], "pc2": P[:, 1],
                  **({"survey": source.values} if source is not None else {})}).to_csv(OUT / f"{name}_groups.csv", index=False)
    return "\n".join(lines)


def main():
    OUT.mkdir(exist_ok=True)
    bht, tu = load("bht_mensa_survey.csv"), load("hackathon_survey.csv")
    fb, ft = bht_features(bht), tu_features(tu)
    both = pd.concat([fb.reindex(columns=SHARED), ft.reindex(columns=SHARED)], ignore_index=True)
    source = pd.Series(["BHT Mensa"] * len(fb) + ["TU hub"] * len(ft))
    report = ["# Survey groups", "",
              "Made by `analysis/survey_clusters.py`. About 20 answers per survey: read the groups as a way to look at "
              "the answers, not as proof.", "",
              run("bht", "BHT Mensa survey", fb),
              run("tu", "TU hub survey", ft),
              run("combined", "Both surveys, shared questions", both, source)]
    (OUT / "report.md").write_text("\n".join(report), encoding="utf-8")
    print("written to", OUT)


if __name__ == "__main__":
    main()
