from __future__ import annotations

import json
import re
import unicodedata
from typing import Dict, List, Optional

DIET_TYPES = ["anything", "no_pork", "halal_kosher", "vegetarian", "vegan"]
DIET_LABELS = {
    "anything": "Eats anything",
    "no_pork": "No pork",
    "halal_kosher": "Halal / kosher (vegan, vegetarian or fish)",
    "vegetarian": "Vegetarian",
    "vegan": "Vegan",
}
DISH_DIETS = ["vegan", "vegetarian", "fish", "meat"]
CATEGORIES = ["main", "special", "soup", "extra"]
TAGS = ["junk", "pasta", "sweet", "asian", "hearty", "healthy"]
PRICE_GROUPS = ["student", "staff", "guest"]
COUNTER_CATEGORIES = {"main", "special", "soup"}

FISH_WORDS = ("fisch", "lachs", "seelachs", "kabeljau", "thunfisch", "garnele", "shrimp", "hering", "forelle",
              "pangasius", "scholle", "dorsch", "makrele", "tilapia", "zander", "calamari", "tintenfisch", "sardine")
PORK_WORDS = ("schwein", "speck", "schinken", "bacon", "salami", "currywurst", "bratwurst", "kassler", "leberkäse",
              "mett", "chorizo", "pancetta", "spanferkel", "eisbein", "rippchen", "wiener", "bockwurst")
MEAT_WORDS = ("rind", "huhn", "hühn", "hähnchen", "pute", "turkey", "chicken", "ente", "lamm", "kalb", "hack",
              "boulette", "gulasch", "wurst", "fleisch", "beef", "steak", "schnitzel vom", "köttbullar", "döner")
TAG_WORDS = {
    "junk": ("pizza", "burger", "pommes", "fries", "currywurst", "flammkuchen", "schnitzel", "nugget", "wrap",
             "döner", "bagel", "fischstäbchen", "loaded", "hot dog", "frikadelle", "boulette", "bällchen"),
    "pasta": ("pasta", "nudel", "fusili", "fusilli", "spaghetti", "penne", "linguine", "lasagne", "gnocchi",
              "tortellini", "ravioli", "pad thai", "mie ", "maultasche", "spätzle", "rigatoni", "tagliatelle"),
    "sweet": ("milchreis", "grießbrei", "germknödel", "milchnudeln", "pfannkuchen", "kaiserschmarrn", "waffel",
              "dampfnudel", "zimt, zucker", "zucker, zimt", "milch-reis", "mohnzucker", "eierkuchen"),
    "asian": ("curry", "wok", "pad thai", "pho", "tom kha", "tikka", "soja", "glasnudel", "kokos", "teriyaki",
              "sushi", "ramen", "luk chin", "bami", "nasi", "masala", "dal"),
    "hearty": ("eintopf", "roulade", "boulette", "braten", "keule", "gulasch", "auflauf", "kartoffel", "klöße",
               "knödel", "kohl", "püree", "polenta", "paella", "risotto", "schnitzel"),
    "healthy": ("bowl", "salat", "pfanne", "gemüse", "linsen", "bohnen", "quinoa", "bulgur", "couscous", "falafel",
                "mujadara", "hummus", "tofu", "brokkoli", "spinat"),
}
HALF_RE = re.compile(r"^\s*(1/2|½|halbe portion|kleine portion)\s+", re.I)
SECTION_CATEGORY = {"essen": "main", "aktionen": "special", "aktion": "special", "suppen": "soup", "suppe": "soup"}
BASE_POPULARITY = {"main": 1.0, "special": 1.0, "soup": 0.15, "extra": 0.0}
SIDE_LIKE_PRICE = 2.0
WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
KNOWN_MENSAS = {
    "bht": ("Mensa BHT Luxemburger Straße",
            "https://www.stw.berlin/mensen/einrichtungen/berliner-hochschule-f%C3%BCr-technik/mensa-bht.html"),
    "tu": ("Mensa TU Hardenbergstraße",
           "https://www.stw.berlin/mensen/einrichtungen/technische-universit%C3%A4t-berlin/mensa-tu-hardenbergstra%C3%9Fe.html"),
}


def _norm(s: str) -> str:
    return unicodedata.normalize("NFC", s or "").lower()


def slugify(s: str) -> str:
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "_", s).strip("_")[:48] or "dish"


def detect_diet(name: str, labels: List[str]) -> str:
    lab = {l.lower() for l in labels}
    if "vegan" in lab:
        return "vegan"
    if "vegetarian" in lab or "vegetarisch" in lab:
        return "vegetarian"
    n = _norm(name)
    if any(w in n for w in FISH_WORDS):
        return "fish"
    return "meat"


def detect_pork(name: str, diet: str) -> bool:
    if diet in ("vegan", "vegetarian"):
        return False
    n = _norm(name)
    return any(w in n for w in PORK_WORDS)


def detect_tags(name: str, diet: str, category: str) -> List[str]:
    n = _norm(name) + " "
    tags = [t for t, words in TAG_WORDS.items() if any(w in n for w in words)]
    if "sweet" in tags:
        tags = [t for t in tags if t not in ("hearty", "healthy")]
    if "junk" in tags and "healthy" in tags:
        tags.remove("healthy")
    return tags


def default_popularity(category: str, diet: str, tags: List[str]) -> float:
    p = BASE_POPULARITY.get(category, 1.0)
    if category == "soup" or p == 0:
        return p
    if "junk" in tags:
        p += 0.6
    if "pasta" in tags:
        p += 0.3
    if "sweet" in tags:
        p -= 0.35
    if diet in ("vegan", "vegetarian"):
        p += 0.2
    return round(max(0.1, p), 2)


def make_dish(name: str, section: str, prices: List[float], labels: List[str], used: set) -> Optional[dict]:
    name = re.sub(r"\s+", " ", (name or "").strip())
    if not name or len(prices) < 3:
        return None
    cat = SECTION_CATEGORY.get(_norm(section).strip())
    if cat is None:
        return None
    if cat in ("main", "special") and prices[0] < 1.0:
        cat = "extra"
    diet = detect_diet(name, labels)
    half = HALF_RE.match(name)
    tags = detect_tags(name, diet, cat)
    did = slugify(name)
    k, base = 2, did
    while did in used:
        did = f"{base}_{k}"
        k += 1
    used.add(did)
    return {
        "dish_id": did,
        "name": name,
        "category": cat,
        "diet": diet,
        "pork": detect_pork(name, diet),
        "prices": {"student": float(prices[0]), "staff": float(prices[1]), "guest": float(prices[2])},
        "tags": tags,
        "popularity": round(default_popularity(cat, diet, tags) * (0.35 if half else 1.0)
                            * (0.35 if cat == "special" and prices[0] < SIDE_LIKE_PRICE else 1.0), 2),
        "portion": 0.5 if half else 1.0,
        "half_of": HALF_RE.sub("", name).strip().lower() if half else None,
        "counters": [],
    }


def link_half_portions(dishes: List[dict]):
    by_name = {d["name"].strip().lower(): d["dish_id"] for d in dishes if not d.get("half_of")}
    by_id = {d["dish_id"]: d for d in dishes}
    for d in dishes:
        h = d.get("half_of")
        if h:
            target = by_name.get(h) or next((did for nm, did in by_name.items() if nm.startswith(h[:24]) or h.startswith(nm[:24])), None)
            d["half_of"] = target
            if target:
                full = by_id[target]
                d["diet"], d["pork"], d["tags"] = full["diet"], full["pork"], list(full["tags"])


def weekday_of(date: str) -> str:
    import datetime as _dt
    try:
        d = _dt.datetime.strptime(date, "%d.%m.%Y")
        return WEEKDAYS[d.weekday()]
    except ValueError:
        return ""


def parse_stw_html(html: str) -> List[dict]:
    blocks = re.findall(r'<script[^>]*type="application/ld\+json"[^>]*>(.*?)</script>', html, re.S | re.I)
    days: List[dict] = []

    def arr(x):
        return [] if x is None else (x if isinstance(x, list) else [x])

    for b in blocks:
        try:
            data = json.loads(b)
        except json.JSONDecodeError:
            continue
        graph = data.get("@graph") if isinstance(data, dict) else None
        for node in arr(graph):
            if not isinstance(node, dict) or node.get("@type") != "Menu":
                continue
            m = re.search(r"(\d{2}\.\d{2}\.\d{4})", node.get("name", ""))
            date = m.group(1) if m else node.get("name", "")
            used: set = set()
            dishes = []
            for sec in arr(node.get("hasMenuSection")):
                for it in arr(sec.get("hasMenuItem")):
                    desc = (it.get("description") or "").split("Enthält:")[0].strip()
                    name = f"{it.get('name', '')} {desc}".strip()
                    prices = []
                    for o in arr(it.get("offers")):
                        try:
                            prices.append(float(o.get("price")))
                        except (TypeError, ValueError):
                            pass
                    labels = [str(x).rsplit("/", 1)[-1].replace("Diet", "") for x in arr(it.get("suitableForDiet"))]
                    d = make_dish(name, sec.get("name", ""), prices, labels, used)
                    if d:
                        dishes.append(d)
            link_half_portions(dishes)
            if dishes:
                days.append({"date": date, "weekday": weekday_of(date), "dishes": dishes})
    return days


def build_from_compact(raw: List[dict]) -> List[dict]:
    days = []
    for day in raw:
        used: set = set()
        dishes = []
        for section, items in day["s"]:
            for name, prices, label in items:
                d = make_dish(name, section, prices, [label] if label else [], used)
                if d:
                    dishes.append(d)
        link_half_portions(dishes)
        days.append({"date": day["d"], "weekday": weekday_of(day["d"]), "dishes": dishes})
    return days


def fetch_stw_menu(url: str, timeout: float = 15.0) -> List[dict]:
    import urllib.request
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (mensa-cocreation-simulator)"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        html = r.read().decode("utf-8", "replace")
    return parse_stw_html(html)


def eligible(diet_type: str, dish: dict) -> bool:
    d = dish.get("diet", "meat")
    if diet_type == "vegan":
        return d == "vegan"
    if diet_type == "vegetarian":
        return d in ("vegan", "vegetarian")
    if diet_type == "halal_kosher":
        return d in ("vegan", "vegetarian", "fish")
    if diet_type == "no_pork":
        return not dish.get("pork", False)
    return True


DEFAULT_DIET_MIX = {"anything": 0.5, "no_pork": 0.05, "halal_kosher": 0.13, "vegetarian": 0.2, "vegan": 0.12}
ASSIGN_PRICE_WEIGHT = 0.35


def expected_demand(d: dict) -> float:
    import math
    cover = sum(w for dt, w in DEFAULT_DIET_MIX.items() if eligible(dt, d))
    price = float((d.get("prices") or {}).get("student", 2.0))
    return float(d.get("popularity", 1.0)) * math.exp(-ASSIGN_PRICE_WEIGHT * price) * cover


def slot_hint(slot: str):
    n = _norm(slot)
    if "pasta" in n:
        return lambda d: "pasta" in d.get("tags", [])
    if "aktion" in n or "special" in n:
        return lambda d: d.get("category") == "special"
    if "wok" in n or "asia" in n:
        return lambda d: "asian" in d.get("tags", [])
    if "pizza" in n or "grill" in n:
        return lambda d: "junk" in d.get("tags", [])
    return None


def assign_counters(dishes: List[dict], slots: Dict[str, int]) -> Dict[str, List[str]]:
    if not slots:
        return {}
    out: Dict[str, List[str]] = {d["dish_id"]: list(d.get("counters") or []) for d in dishes}
    order = sorted(slots, key=lambda s: (-slots[s], s))
    load = {s: 0.0 for s in order}
    dem = {d["dish_id"]: expected_demand(d) for d in dishes}
    for d in dishes:
        for s in out[d["dish_id"]]:
            if s in load:
                load[s] += dem[d["dish_id"]] / slots[s]
    mains = [d for d in dishes if d["category"] in ("main", "special") and not d.get("half_of") and not out[d["dish_id"]]]
    mains.sort(key=lambda d: -dem[d["dish_id"]])
    for s in order:
        if load[s] > 0:
            continue
        want = slot_hint(s)
        if not want:
            continue
        match = next((d for d in mains if want(d)), None)
        if match is not None:
            out[match["dish_id"]].append(s)
            load[s] += dem[match["dish_id"]] / slots[s]
            mains.remove(match)
    free = [s for s in order if load[s] == 0]
    for d in mains:
        if free:
            s = free.pop(0)
        else:
            s = min(order, key=lambda q: (load[q], q))
        out[d["dish_id"]].append(s)
        load[s] += dem[d["dish_id"]] / slots[s]
    if free:
        ranked = sorted([d for d in dishes if d["category"] in ("main", "special") and not d.get("half_of")],
                        key=lambda d: -dem[d["dish_id"]])
        for i, s in enumerate(free):
            if not ranked:
                break
            d = ranked[i % len(ranked)]
            out[d["dish_id"]].append(s)
            load[s] += dem[d["dish_id"]] / slots[s]
    for d in dishes:
        if d["category"] == "soup" and not out[d["dish_id"]]:
            s = min(order, key=lambda q: (load[q], q))
            out[d["dish_id"]].append(s)
    for d in dishes:
        if d.get("half_of") and not out[d["dish_id"]]:
            out[d["dish_id"]] = list(out.get(d["half_of"], [])) or [min(order, key=lambda q: (load[q], q))]
    return out
