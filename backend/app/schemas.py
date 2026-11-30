"""Pydantic schemas shared by the API, the validator and the simulation engine.

Schema 1 (layout_config.json), Schema 2 (personas.json) and the run request.
All coordinates are metres; all times are simulation minutes since 08:00.
"""
from __future__ import annotations

from typing import Dict, List, Literal, Optional, Tuple

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

# --------------------------------------------------------------------------
# Task / state vocabulary
# --------------------------------------------------------------------------
TASKS = ["solo_study", "group_work", "eat", "call", "socialize"]
TASK_TO_STATE = {
    "solo_study": "WORKING",
    "group_work": "CO_CREATING",
    "eat": "EATING",
    "call": "CALL",
    "socialize": "SOCIALIZING",
}
ACTIVE_STATES = ["EATING", "WORKING", "CO_CREATING", "CALL", "SOCIALIZING"]
FLOW_STATES = ["QUEUE_FOOD", "AT_STATION", "QUEUE_CASHIER", "RETURNING_DISHES"]  # service flow (BHT-style mensa)
ALL_STATES = ["SEARCHING", *FLOW_STATES, *ACTIVE_STATES, "BALKED", "LEFT_EARLY_NOISE", "COMPLETED"]


class _Loose(BaseModel):
    """Accept and keep unknown keys so the JSON stays forward-compatible."""

    model_config = ConfigDict(extra="allow")


# --------------------------------------------------------------------------
# Schema 1: layout
# --------------------------------------------------------------------------
FEATURE_TYPES = Literal[
    "window_wall", "entry_door", "food_counter", "power_outlet", "column",
    # service-flow features (BHT-style mensa)
    "food_line", "cashier_lane", "tray_station", "dish_return", "stairs",
    "zone",  # decorative floor zone (e.g. TU wood-floor islands); no physics
    "station",  # self-service station: yoghurt / cake / dessert / coffee / fruit / salad / soup / water
    "elevator",  # lift: step-free access point (not a fire-egress route)
]
# bakery = croissants / pastries / breakfast rolls, sold before the hot food starts at 11:00
# cutlery = cutlery & napkins, picked up right after the cashier
STATION_KINDS = ["bakery", "cutlery", "yoghurt", "cake", "dessert", "coffee", "fruit", "salad", "soup", "water"]


class Feature(_Loose):
    """Fixed room feature.

    food_line     serving counter (along nearest wall): offering, service_s_per_person, queue_capacity, noise_db, active_min
    cashier_lane  long rail-guarded lane, x/y = centre, width_m x length_m, rotation_deg (0 = lane runs north->south,
                  cashier at the south end); side_station (salad/pasta/fruit/yoghurt/cake), queue_capacity, service_s_per_person
    tray_station  tray / cutlery cart pick-up point
    dish_return   tray & dish return conveyor (along nearest wall): service_s_per_person, noise_db
    stairs        role = entrance | exit; acts as an egress target like a door
    """
    id: str
    type: FEATURE_TYPES
    # point features
    x: Optional[float] = None
    y: Optional[float] = None
    # line features (window_wall)
    x1: Optional[float] = None
    y1: Optional[float] = None
    x2: Optional[float] = None
    y2: Optional[float] = None
    width_m: Optional[float] = None
    depth_m: Optional[float] = None
    radius_m: Optional[float] = None
    noise_db: Optional[float] = None
    active_min: Optional[Tuple[int, int]] = None
    rotation_deg: Optional[float] = None
    length_m: Optional[float] = None
    label: Optional[str] = None
    offering: Optional[str] = None  # food_line: main | veg | special | ...
    service_s_per_person: Optional[float] = None
    queue_capacity: Optional[int] = None  # people that fit in the marked queue area
    side_station: Optional[bool] = None
    role: Optional[Literal["entrance", "exit", "both"]] = None
    station_kind: Optional[str] = None  # station: one of STATION_KINDS
    landing_x: Optional[float] = None  # stairs: where people step on / off (default: the stair centre)
    landing_y: Optional[float] = None
    staff_id: Optional[str] = None  # cashier_lane: pin a cashier profile (otherwise drawn per day by weight)


class Room(_Loose):
    shape: Literal["rectangle", "l_shape", "custom_polygon"] = "rectangle"
    vertices_m: List[Tuple[float, float]]
    ceiling_height_m: float = 3.5
    ambient_db: float = 45.0
    absorption_gamma: float = 1.5
    ceiling_baffles: bool = False
    features: List[Feature] = Field(default_factory=list)

    @model_validator(mode="before")
    @classmethod
    def _drop_retired_features(cls, data):
        # older layouts may still contain luminaires from the removed lighting model
        if isinstance(data, dict) and isinstance(data.get("features"), list):
            data = {**data, "features": [f for f in data["features"] if not (isinstance(f, dict) and f.get("type") == "light")]}
        return data

    @field_validator("vertices_m")
    @classmethod
    def _at_least_three(cls, v):
        if len(v) < 3:
            raise ValueError("room needs at least 3 vertices")
        return v


class Dimensions(_Loose):
    width: float = Field(gt=0)
    depth: float = Field(gt=0)
    height: float = Field(gt=0)


class ItemProperties(_Loose):
    is_moveable: bool = True
    has_power: bool = False
    has_writable_surface: bool = False
    is_call_pod: bool = False
    acoustic_loss_db: float = 0.0
    circular_repo_item: bool = False
    daisy_chain: bool = False  # powered via a neighbouring powered item (<= 3 m)


class Mode(_Loose):
    name: str
    active_min: Tuple[int, int]
    seat_capacity: int = Field(ge=0)
    allowed_tasks: List[str] = Field(default_factory=list)


class Item(_Loose):
    id: str
    label: str = ""
    shape: Literal["rect", "circle"] = "rect"  # circle: diameter = dimensions_m.width
    x_m: float
    y_m: float
    rotation_deg: float = 0.0
    dimensions_m: Dimensions
    properties: ItemProperties = Field(default_factory=ItemProperties)
    modes: List[Mode] = Field(default_factory=list)
    # how people sit at it (drawing + chair borrowing). None -> inferred from label / height:
    # chairs (movable, can be lent to other tables), benches, stools (tall tables), none (sofas, pods, dividers)
    seating: Optional[Literal["chairs", "benches", "stools", "none"]] = None
    color: Optional[str] = None  # optional fill colour in the editor


class Layout(_Loose):
    layout_id: str
    name: Optional[str] = None
    description: Optional[str] = None
    room: Room
    items: List[Item] = Field(default_factory=list)
    demand_scale: float = Field(1.0, gt=0)  # multiplies every persona's daily_group_count_mean
    persona_demand: Dict[str, float] = Field(default_factory=dict)  # extra per-persona multipliers for this venue


# --------------------------------------------------------------------------
# Schema 2: personas
# --------------------------------------------------------------------------
class ArrivalWindow(_Loose):
    start_min: int
    end_min: int
    weight: float = 1.0


class ActivityStep(_Loose):
    task: str
    dwell_mean_min: float
    dwell_std_min: float = 0.0
    probability: float = 1.0  # optional step (e.g. "optionally eats afterwards")
    # what has to be bought before this step (only if the room has cashier lanes):
    # None -> eat: meal (food line + cashier), socialize: snack (cashier only), others: none
    purchase: Optional[Literal["meal", "snack", "none"]] = None


class ActivityVariant(_Loose):
    weight: float = 1.0
    sequence: List[ActivityStep]


class Persona(_Loose):
    persona_id: str
    name: str
    daily_group_count_mean: float = 10
    arrival_windows: List[ArrivalWindow]
    group_size_probs: Dict[str, float]
    activity_sequence: List[ActivityStep] = Field(default_factory=list)
    # Optional alternatives; if present they replace activity_sequence.
    activity_variants: Optional[List[ActivityVariant]] = None
    noise_limit_db: float = 60.0
    needs_power: bool = False
    needs_writable_surface: bool = False
    needs_call_pod: bool = False
    balk_patience_min: int = 3
    stress_patience_min: int = 10
    # 0 = spec behaviour (stress only accumulates). >0 lets stress decay in quiet minutes.
    stress_recovery_per_min: float = 0.0
    emission_db: Optional[float] = None  # overrides the state-based emission table
    # service flow (used only when the layout has cashier lanes)
    menu_weights: Dict[str, float] = Field(
        default_factory=lambda: {"main": 0.6, "veg": 0.15, "special": 0.1, "pasta": 0.15})
    side_station_prob: float = 0.4  # salad / pasta / fruit / yoghurt / cake station in the cashier lane
    queue_patience_min: float = 15.0  # leave if the expected wait on arrival is longer
    # probability of visiting each self-service station kind when buying a meal / snack
    station_probs: Dict[str, float] = Field(default_factory=lambda: {
        "dessert": 0.25, "yoghurt": 0.15, "cake": 0.1, "fruit": 0.15, "coffee": 0.15,
        "salad": 0.2, "soup": 0.15, "water": 0.3})
    # self-service food counters: people scoop their own food
    portion_size: float = Field(1.0, gt=0)  # 1 = normal plate, 1.3 = piles it high (takes longer), 0.8 = small
    scoop_speed: float = Field(1.0, gt=0)  # 1 = average, 1.2 = quick and decisive, 0.8 = slow / undecided
    category: Optional[str] = None  # e.g. Bachelor student, Master student, PhD, Staff, Professor, External
    color: Optional[str] = None


# --------------------------------------------------------------------------
# Staff (cashiers)
# --------------------------------------------------------------------------
class StaffProfile(_Loose):
    staff_id: str
    name: str
    role: Literal["cashier"] = "cashier"
    time_factor: float = Field(1.0, gt=0)  # x the lane's service time (0.75 = fast, 1.3 = slow)
    friendliness: Literal["rude", "neutral", "polite"] = "polite"
    weight: float = Field(1.0, ge=0)  # how often this profile works a till on a given day
    color: Optional[str] = None


# --------------------------------------------------------------------------
# Simulation request
# --------------------------------------------------------------------------
class SimulationParams(BaseModel):
    n_seeds: int = Field(20, ge=1, le=500)
    base_seed: int = 42
    absorption_gamma: Optional[float] = None  # None -> use room value
    ceiling_baffles: Optional[bool] = None  # None -> use room value
    end_minute: int = Field(390, ge=60, le=600)
    demand_scale: Optional[float] = Field(None, gt=0)  # None -> layout.demand_scale
    playback: bool = True  # record the first seed minute by minute for the live view
    telemetry: Literal["none", "first_seed", "all"] = "first_seed"


class SimulationRequest(BaseModel):
    layout: Layout
    params: SimulationParams = Field(default_factory=SimulationParams)
    personas: Optional[List[Persona]] = None  # None -> server-side personas.json
    staff: Optional[List[StaffProfile]] = None  # None -> server-side staff.json
    save_run: bool = True
