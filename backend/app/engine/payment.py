"""Choosing a dish, card balance and top-ups, paying at the cashier, and groups that split up to buy food."""
from __future__ import annotations

import math
import numpy as np
from collections import defaultdict
from typing import Dict, Optional

from .agents import Group, crew, set_here
from .constants import (
    FETCH_FOR_FRIEND_PROB, MACHINE_SNACK_MIN_COFFEE,
    CHOICE_QUEUE_WEIGHT, DIET_IDX, NOMATCH_REASONS, NOTHING_UTILITY, PG_IDX, PRICES,
    SNACK_NOTHING_TO_RETURN, SPEND_SPREAD, TRAY_PURCHASES, WANDER_PROB,
)


class PaymentMixin:
    """Choosing a dish, card balance and top-ups, paying at the cashier, and groups that split up to buy food.

    Mixed into DaySimulation; the shared state lives on self (set up in DaySimulation.__init__).
    """

    def topup_machine(self, t: int):
        open_m = [sv for sv in self.stations_by_kind.get("topup", []) if sv.is_open(t)]
        return min(open_m, key=lambda q: (q.work(), self.rng.random())) if open_m else None

    def check_balance(self, g: Group, t: int, kind: str, prices: Optional[list] = None, alone: Optional[bool] = None) -> bool:
        g.topup_n, g.topup_first, g.topup_forgot = 0, False, False
        if self.topup_machine(t) is None:
            return True
        p = g.persona
        if prices:
            price = np.array(prices, dtype=float)
        else:
            price = np.full(g.size, PRICES.get(p.price_group, PRICES["student"]).get(kind, 3.0))
        bal = self.rng.exponential(max(0.01, p.balance_mean_eur), g.size) if p.balance_mean_eur > 0 else np.zeros(g.size)
        need = int((bal < price).sum())
        if need == 0:
            return True
        no_cash = int(self.rng.binomial(need, 1.0 - p.has_cash_prob))
        if no_cash and (alone if alone is not None else g.size == 1):
            self.no_cash_people += 1
            self.p_nocash[g.pidx] += 1
            return False
        g.topup_n = need - no_cash
        if g.topup_n <= 0:
            return True
        if self.rng.random() < p.forget_topup_prob:
            g.topup_forgot = True
        else:
            g.topup_first = True
        return True

    def choose_meals(self, g: Group, t: int, lane_wait: float):
        p = g.persona
        pg = PG_IDX.get(p.price_group, 0)
        mix = {k: max(0.0, float(v)) for k, v in (p.diet_mix or {}).items() if k in DIET_IDX}
        if not mix or sum(mix.values()) <= 0:
            mix = {"anything": 1.0}
        dkeys = list(mix)
        dw = np.array([mix[k] for k in dkeys])
        dw = dw / dw.sum()
        slot_wait = {}
        for sl, ss in self.slot_srv.items():
            op = [sv.work() for sv in ss if sv.is_open(t)]
            if op:
                slot_wait[sl] = min(op)
        dishes = self.ctx["dishes"]
        price = self.ctx["price"][:, pg]
        base = self.ctx["logpop"] - p.price_sensitivity * price
        taste = p.taste or {}
        for i, tg in enumerate(self.ctx["tags"]):
            base[i] += sum(float(taste.get(x, 0.0)) for x in tg)
        meat_bonus = float(taste.get("meat", 0.0)) * self.ctx["is_meat"]
        wait_d = np.array([min([slot_wait[c] for c in d["counters"] if c in slot_wait], default=np.inf) for d in dishes])
        q_ok = wait_d + lane_wait <= p.queue_patience_min
        out = []
        for _ in range(g.size):
            dt = dkeys[int(self.rng.choice(len(dkeys), p=dw))]
            cap = p.max_spend_eur * math.exp(self.rng.normal(0.0, SPEND_SPREAD))
            el = self.ctx["elig"][dt]
            af = el & (price <= cap)
            ok = af & q_ok & np.isfinite(wait_d)
            u = base - CHOICE_QUEUE_WEIGHT * np.where(np.isfinite(wait_d), wait_d, 0.0) + self.rng.gumbel(size=self.nD)
            if dt in ("anything", "no_pork"):
                u = u + meat_bonus
            u[~ok] = -np.inf
            u0 = NOTHING_UTILITY + p.pickiness + self.rng.gumbel()
            best = int(np.argmax(u)) if ok.any() else -1
            if best >= 0 and u[best] > u0:
                out.append((dt, cap, best, None))
            else:
                reason = "diet" if not el.any() else "budget" if not af.any() else "queue" if not ok.any() else "taste"
                out.append((dt, cap, None, reason))
        return out, slot_wait

    def start_meal(self, pg_: Group, t: int, slot: str, members: list, alone: Optional[bool]) -> bool:
        pgi = PG_IDX.get(pg_.persona.price_group, 0)
        pool = [sv for sv in self.slot_srv[slot] if sv.is_open(t)]
        s = min(pool, key=lambda q: (q.work(), self.rng.random()))
        pg_.dishes = [m[2] for m in members]
        pg_.diets = [m[0] for m in members]
        prices, extra, n_soup = [], set(), 0
        soup = self.ctx["soup"]
        for dt, cap, di, _ in members:
            if di is None:
                prices.append(0.0)
                continue
            pr = float(self.ctx["price"][di, pgi])
            if (soup is not None and di != soup and self.rng.random() < pg_.persona.soup_prob
                    and pr + self.ctx["price"][soup, pgi] <= cap):
                pr += float(self.ctx["price"][soup, pgi])
                n_soup += 1
                sl = self.ctx["dishes"][soup]["counters"]
                if slot not in sl:
                    extra.add(min(sl, key=lambda c: min([q.work() for q in self.slot_srv[c]], default=0.0)))
            prices.append(pr)
        pg_.prices = prices
        pg_.soup_extra = n_soup
        pg_.extra_slots = sorted(extra)
        por = [self.ctx["dishes"][m[2]].get("portion", 1.0) for m in members if m[2] is not None]
        pg_.portion_factor = float(np.mean(por)) if por else 1.0
        if not self.check_balance(pg_, t, "meal", prices, alone):
            return False
        pg_.purchase, pg_.queue_start = "meal", t
        self.build_plan(pg_, "meal")
        pg_.plan = [f"food:{x}" for x in pg_.extra_slots] + pg_.plan
        if not self.take_tray_then(pg_, t, s):
            self.start_flow(pg_, t, s, "QUEUE_FOOD")
        return True

    def menu_purchase(self, g: Group, t: int, lane_wait: float) -> str:
        choices, slot_wait = self.choose_meals(g, t, lane_wait)
        for dt, _, di, reason in choices:
            self.diet_people[DIET_IDX[dt]] += 1
            if di is None:
                self.diet_nomatch[DIET_IDX[dt]] += 1
                self.nomatch_reason[NOMATCH_REASONS.index(reason)] += 1
            else:
                self.diet_buy[DIET_IDX[dt]] += 1
        buyers = [c for c in choices if c[2] is not None]
        if not buyers:
            reasons = [c[3] for c in choices]
            if reasons.count("queue") * 2 >= len(reasons):
                best = min([sv for sv in self.foods if sv.is_open(t)], key=lambda q: q.work())
                self.s_qbalk[best.idx] += g.size
                return "balk"
            if self.rng.random() < g.persona.no_match_leave_prob:
                self.nomatch_left += g.size
                self.p_nofood[g.pidx] += g.size
                for c in choices:
                    self.diet_left[DIET_IDX[c[0]]] += 1
                return "nofood"
            self.nomatch_snack += g.size
            return "snack"
        self.came_along += len(choices) - len(buyers)
        dish_slot = {}
        for c in buyers:
            di = c[2]
            if di not in dish_slot:
                cs = [x for x in self.ctx["dishes"][di]["counters"] if x in slot_wait]
                dish_slot[di] = min(cs, key=lambda x: (slot_wait[x], self.rng.random()))
        parties: Dict[str, list] = defaultdict(list)
        for c in buyers:
            parties[dish_slot[c[2]]].append(c)
        big = max(parties, key=lambda k: len(parties[k]))
        parties[big].extend(c for c in choices if c[2] is None)
        if len(parties) == 1:
            if not self.start_meal(g, t, big, parties[big], None):
                return "nocash"
            return "queued"
        self.split_groups += 1
        self.parties_n += len(parties)
        g.state, g.present, g.pending = "SPLIT", 0, len(parties)
        for k_, (sl, mem) in enumerate(sorted(parties.items())):
            c = Group(f"{g.gid}_p{k_}", g.pidx, g.persona, len(mem), t, g.steps)
            c.parent, c.ent, c.ext, c.pos, c.step = g, g.ent, g.ext, g.pos, g.step
            c.pref, c.anchor = g.pref, g.anchor
            c.pb = len(self.ents)
            self.ents.append(c)
            if self.pb is not None:
                self.pb["groups"].append([g.pidx, c.size, g.ent, g.ext, int(round(100 * g.persona.walk_speed_mps)), g.pb])
            self.start_meal(c, t, sl, mem, False)
        return "queued"

    def party_done(self, c: Group, t: int):
        par = c.parent
        if c in self.in_flow:
            self.in_flow.remove(c)
        c.server = None
        par.pending -= 1
        if par.gone:
            c.parent = None
            c.state = "SEARCHING"
            self.depart(c, t, "COMPLETED")
            if c.state == "RETURNING_DISHES" and c not in self.in_flow:
                self.in_flow.append(c)
            return
        if par.state == "SPLIT":
            par.present = c.size
            par.has_tray = True
            par.paid = True
            par.purchase = "meal"
            par.pos = c.pos
            par.came_from = c.pos
            par.first_ready = t
            c.state = "MERGED"
            self.seat_after_purchase(par, t)
            return
        c.state = "SEARCHING"
        c.join_at = t + 1
        if self.rng.random() < WANDER_PROB and self.seat_items:
            j_ = self.seat_items[int(self.rng.integers(len(self.seat_items)))]
            c.wander_pos = (float(self.item_xy[j_][0]), float(self.item_xy[j_][1]))
            c.join_at += int(self.rng.integers(1, 3))
        self.joiners.append(c)

    def machine_purchase(self, g: Group, t: int, kind: str) -> str:
        """A space without food service (no counters, no cashiers): people buy from the machines and pay there by
        cash, coins or card, so nobody is turned away for money. A meal becomes a snack from the snack machine
        (plus a coffee for coffee drinkers); a coffee break is the coffee machine or the snack machine; the water
        fountain is free and visited on the way back. A long queue at a machine means doing without, not leaving."""
        if g.size > 1:
            return self.machine_errands(g, t, kind)
        p = g.persona
        want = self.machine_wish(g, t, kind)
        post = ["water"] if (self.rng.random() < p.station_probs.get("water", 0.0)
                             and any(sv.is_open(t) for sv in self.stations_by_kind.get("water", []))) else []
        if not want and not post:
            return "skip"
        first = [sv for sv in self.stations_by_kind[(want or post)[0]] if sv.is_open(t)]
        if min(sv.work() for sv in first) > p.queue_patience_min:
            return "skip"
        g.topup_n, g.topup_first, g.topup_forgot = 0, False, False
        g.purchase, g.queue_start = ("snack" if want else "none"), t
        g.plan, g.post, g.paid = want, post, False
        if not want:
            g.paid = True
            self.visit_next(g, t, g.post)
            return "queued"
        self.start_flow(g, t, None, None)
        return "queued"

    def machine_wish(self, g: Group, t: int, kind: str) -> list:
        """What one person wants from the machines."""
        coffee = g.persona.station_probs.get("coffee", 0.0)
        if kind in TRAY_PURCHASES:
            want = ["vending"] + (["coffee"] if self.rng.random() < coffee else [])
        else:
            want = ["coffee" if self.rng.random() < max(MACHINE_SNACK_MIN_COFFEE, min(0.9, coffee + 0.3)) else "vending"]
        return [k for k in want if any(sv.is_open(t) for sv in self.stations_by_kind.get(k, []))]

    def machine_errands(self, g: Group, t: int, kind: str) -> str:
        """Friends split up: whoever wants something goes alone (with the order of a friend who wants the same, now and
        then), the others look for seats or stay at the table. "skip" = part of the group is here and goes on;
        "queued" = all of them are at the machines, and the first who is done starts looking for seats."""
        seated = g.item >= 0
        with_us = list(g.here) if g.here is not None else list(crew(g))
        orders = []                                   # [who goes, what, for how many]
        for m in with_us:
            want = self.machine_wish(g, t, kind)
            if not want or min(sv.work() for sv in self.stations_by_kind[want[0]] if sv.is_open(t)) > g.persona.queue_patience_min:
                continue
            mate = next((o for o in orders if o[1] == want and o[2] < 2), None)
            if mate is not None and self.rng.random() < FETCH_FOR_FRIEND_PROB:
                mate[2] += 1
            else:
                orders.append([m, want, 1])
        if seated and len(orders) == len(with_us):    # somebody minds the seats: their order goes along with another one
            last = orders.pop()
            if orders:
                orders[0][2] += last[2]
            else:
                orders.append(last)
                if len(with_us) == 1:
                    return "skip"
        if not orders:
            return "skip"
        water = g.persona.station_probs.get("water", 0.0)
        free_water = any(sv.is_open(t) for sv in self.stations_by_kind.get("water", []))
        for m, want, n in orders:
            c = self.split_off(g, m, t)
            c.buys = n
            c.purchase, c.queue_start = "snack", t
            c.plan, c.post, c.paid = want, (["water"] if free_water and self.rng.random() < water else []), False
            g.away += 1
            self.start_flow(c, t, None, None)
        gone = {o[0] for o in orders}
        set_here(g, [m for m in with_us if m not in gone])
        if g.present == 0:
            g.state = "SPLIT"
            return "queued"
        return "skip"

    def split_off(self, g: Group, member: int, t: int) -> Group:
        """One member of a group on their own for a while (or for good)."""
        c = Group(f"{g.gid}_m{member}", g.pidx, g.persona, 1, t, g.steps, size0=1)
        c.parent, c.member = g, member
        c.ent, c.ext, c.step, c.pref, c.anchor, c.rng = g.ent, g.ext, g.step, g.pref, g.anchor, g.rng
        c.pos = c.came_from = self.where(g)
        c.pb = len(self.ents)
        self.ents.append(c)
        self.split_now.append(c)
        if self.pb is not None:
            self.pb["groups"].append([g.pidx, 1, g.ent, g.ext, int(round(100 * g.persona.walk_speed_mps)), g.pb, member])
        return c

    def errand_done(self, c: Group, t: int):
        """Back from the machine: to the friends at the table, or, if nobody has started yet, to look for seats."""
        par = c.parent
        if c in self.in_flow:
            self.in_flow.remove(c)
        c.server = None
        if par.gone:
            self.go_home(c)
            return
        if par.state == "SPLIT":
            set_here(par, [c.member])
            par.away -= 1
            par.pos = par.came_from = c.pos
            c.state = "MERGED"
            par.state = "SEARCHING"
            par.search_start = t + 1
            self.searching.append(par)
            return
        c.state = "SEARCHING"
        c.join_at = t                      # they walk over right away
        self.joiners.append(c)

    def go_home(self, c: Group):
        c.state, c.gone, c.has_tray = "COMPLETED", True, False
        if c.ext in self.stair_of_ext:
            self.exit_watch.append(c)

    def begin_purchase(self, g: Group, t: int, kind: str) -> str:
        if not self.flow_on or kind == "none":
            return "skip"
        if not self.lanes:
            return self.machine_purchase(g, t, kind)
        open_l = [s for s in self.lanes if s.is_open(t)]
        if not open_l:
            return "skip"
        lane_wait = min(s.work() for s in open_l)
        patience = g.persona.queue_patience_min
        if kind == "meal" and self.ctx and any(sv.is_open(t) for sv in self.foods):
            r = self.menu_purchase(g, t, lane_wait)
            if r != "snack":
                return r
            kind = "snack"
        if kind == "meal":
            open_f = [s for s in self.foods if s.is_open(t)]
            if open_f:
                offers = sorted({s.spec["offering"] for s in open_f})
                wts = np.array([max(0.0, g.persona.menu_weights.get(o, 0.0)) for o in offers], dtype=float)
                if wts.sum() <= 0:
                    wts = np.ones(len(offers))
                off = offers[self.rng.choice(len(offers), p=wts / wts.sum())]
                pool = [s for s in open_f if s.spec["offering"] == off]
                s = min(pool, key=lambda q: (q.work(), self.rng.random()))
                if s.work() + lane_wait > patience:
                    self.s_qbalk[s.idx] += g.size
                    return "balk"
                if not self.check_balance(g, t, "meal"):
                    return "nocash"
                g.purchase, g.queue_start = "meal", t
                self.build_plan(g, "meal")
                if not self.take_tray_then(g, t, s):
                    self.start_flow(g, t, s, "QUEUE_FOOD")
                return "queued"
            bakery_open = any(sv.is_open(t) for sv in self.stations_by_kind.get("bakery", []))
            kind = "breakfast" if bakery_open else "snack"
        if lane_wait > patience:
            best = min(open_l, key=lambda q: q.work())
            self.s_qbalk[best.idx] += g.size
            return "balk"
        if not self.check_balance(g, t, kind):
            return "nocash"
        g.purchase, g.queue_start = kind, t
        self.build_plan(g, kind, t)
        if kind == "breakfast":
            bak = [sv for sv in self.stations_by_kind.get("bakery", []) if sv.is_open(t)]
            if self.take_tray_then(g, t, min(bak, key=lambda q: q.work()) if bak else None):
                return "queued"
        self.start_flow(g, t, None, None)
        return "queued"

    def finish_purchase(self, g: Group, t: int):
        wait = t + 1 - (g.queue_start if g.queue_start is not None else t)
        self.waits_all.append((wait, g.size))
        self.p_wait_num[g.pidx] += wait * g.size
        self.p_wait_den[g.pidx] += g.size
        if g.dishes:
            nb = 0
            for di, dt, pr in zip(g.dishes, g.diets, g.prices):
                self.diet_wait_num[DIET_IDX[dt]] += wait
                self.diet_wait_den[DIET_IDX[dt]] += 1
                if di is None:
                    continue
                nb += 1
                self.dish_sold[di] += 1
                self.dish_persona[g.pidx, di] += 1
                self.revenue += pr
                self.p_spend[g.pidx] += pr
                self.p_buyers[g.pidx] += 1
            if self.ctx and self.ctx["soup"] is not None and g.soup_extra:
                self.dish_sold[self.ctx["soup"]] += g.soup_extra
                self.dish_persona[g.pidx, self.ctx["soup"]] += g.soup_extra
            if nb:
                self.waits_meal.append((wait, nb))
            self.meals_sold += nb
        elif g.purchase == "meal":
            self.waits_meal.append((wait, g.size))
            self.meals_sold += g.size
            pr = PRICES.get(g.persona.price_group, PRICES["student"])["meal"]
            self.revenue += pr * g.size
            self.p_spend[g.pidx] += pr * g.size
            self.p_buyers[g.pidx] += g.size
        elif g.purchase == "breakfast":
            self.breakfasts_sold += g.size
            self.revenue += PRICES.get(g.persona.price_group, PRICES["student"])["breakfast"] * g.size
        else:
            n = g.buys or g.size
            self.snacks_sold += n
            self.revenue += PRICES.get(g.persona.price_group, PRICES["student"])["snack"] * n
        if g.server is not None and g.server.spec.get("exit_pos"):
            g.pos = g.server.spec["exit_pos"]
        if g.topup_n:
            self.topups.append(g.topup_n)
        g.has_tray = g.purchase in TRAY_PURCHASES or self.rng.random() >= SNACK_NOTHING_TO_RETURN
        g.paid = True
        g.queue_start = None
        g.server = None
        if self.visit_next(g, t, g.post):
            return
        self.seat_after_purchase(g, t)
