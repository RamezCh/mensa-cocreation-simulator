from __future__ import annotations

from typing import Dict, List, Literal, Optional, Tuple

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

TASKS = ["solo_study", "group_work", "eat", "call", "socialize"]
TASK_TO_STATE = {
    "solo_study": "WORKING",
    "group_work": "CO_CREATING",
    "eat": "EATING",
    "call": "CALL",
    "socialize": "SOCIALIZING",
}
ACTIVE_STATES = ["EATING", "WORKING", "CO_CREATING", "CALL", "SOCIALIZING"]
FLOW_STATES = ["QUEUE_FOOD", "AT_STATION", "QUEUE_CASHIER", "RETURNING_DISHES"]
ALL_STATES = ["SEARCHING", *FLOW_STATES, *ACTIVE_STATES, "BALKED", "LEFT_EARLY_NOISE", "COMPLETED"]


class _Loose(BaseModel):

    model_config = ConfigDict(extra="allow")


FEATURE_TYPES = Literal[
    "window_wall", "entry_door", "food_counter", "power_outlet", "column",
    "food_line", "cashier_lane", "tray_station", "dish_return", "stairs",
    "zone",
    "station",
    "elevator",
]
STATION_KINDS = ["bakery", "cutlery", "topup", "yoghurt", "cake", "dessert", "coffee", "fruit", "salad", "soup", "water"]


class Feature(_Loose):
    id: str
    type: FEATURE_TYPES
    x: Optional[float] = None
    y: Optional[float] = None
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
    offering: Optional[str] = None
    service_s_per_person: Optional[float] = None
    queue_capacity: Optional[int] = None
    side_station: Optional[bool] = None
    role: Optional[Literal["entrance", "exit", "both"]] = None
    station_kind: Optional[str] = None
    queue_dir_deg: Optional[float] = None
    queue_side_deg: Optional[float] = None
    queue_turn_deg: Optional[float] = None
    queue_row_people: Optional[int] = Field(None, ge=1, le=30)
    landing_x: Optional[float] = None
    landing_y: Optional[float] = None
    staff_id: Optional[str] = None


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
    daisy_chain: bool = False


class Mode(_Loose):
    name: str
    active_min: Tuple[int, int]
    seat_capacity: int = Field(ge=0)
    allowed_tasks: List[str] = Field(default_factory=list)


class Item(_Loose):
    id: str
    label: str = ""
    shape: Literal["rect", "circle"] = "rect"
    x_m: float
    y_m: float
    rotation_deg: float = 0.0
    dimensions_m: Dimensions
    properties: ItemProperties = Field(default_factory=ItemProperties)
    modes: List[Mode] = Field(default_factory=list)
    seating: Optional[Literal["chairs", "benches", "stools", "none"]] = None
    color: Optional[str] = None


class Layout(_Loose):
    layout_id: str
    name: Optional[str] = None
    description: Optional[str] = None
    room: Room
    items: List[Item] = Field(default_factory=list)
    demand_scale: float = Field(1.0, gt=0)
    persona_demand: Dict[str, float] = Field(default_factory=dict)


class ArrivalWindow(_Loose):
    start_min: int
    end_min: int
    weight: float = 1.0


class ActivityStep(_Loose):
    task: str
    dwell_mean_min: float
    dwell_std_min: float = 0.0
    probability: float = 1.0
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
    activity_variants: Optional[List[ActivityVariant]] = None
    noise_limit_db: float = 60.0
    needs_power: bool = False
    needs_writable_surface: bool = False
    needs_call_pod: bool = False
    balk_patience_min: int = 3
    stress_patience_min: int = 10
    stress_recovery_per_min: float = 0.0
    emission_db: Optional[float] = None
    menu_weights: Dict[str, float] = Field(
        default_factory=lambda: {"main": 0.6, "veg": 0.15, "special": 0.1, "pasta": 0.15})
    side_station_prob: float = 0.4
    queue_patience_min: float = 15.0
    station_probs: Dict[str, float] = Field(default_factory=lambda: {
        "dessert": 0.25, "yoghurt": 0.15, "cake": 0.1, "fruit": 0.15, "coffee": 0.15,
        "salad": 0.2, "soup": 0.15, "water": 0.3})
    portion_size: float = Field(1.0, gt=0)
    scoop_speed: float = Field(1.0, gt=0)
    walk_speed_mps: float = Field(1.3, gt=0)
    own_food_prob: float = Field(0.05, ge=0, le=1)
    balance_mean_eur: float = Field(10.0, ge=0)
    has_cash_prob: float = Field(0.9, ge=0, le=1)
    forget_topup_prob: float = Field(0.15, ge=0, le=1)
    price_group: Literal["student", "staff", "guest"] = "student"
    seat_preferences: Dict[str, float] = Field(default_factory=lambda: {
        "anywhere": 0.3, "near_exit": 0.1, "near_entrance": 0.1, "near_food": 0.1,
        "quiet_back": 0.15, "by_the_wall": 0.15, "lounge": 0.1})
    category: Optional[str] = None
    color: Optional[str] = None


class StaffProfile(_Loose):
    staff_id: str
    name: str
    role: Literal["cashier"] = "cashier"
    time_factor: float = Field(1.0, gt=0)
    weight: float = Field(1.0, ge=0)
    color: Optional[str] = None


class SimulationParams(BaseModel):
    n_seeds: int = Field(20, ge=1, le=500)
    base_seed: int = 42
    absorption_gamma: Optional[float] = None
    ceiling_baffles: Optional[bool] = None
    end_minute: int = Field(390, ge=60, le=600)
    demand_scale: Optional[float] = Field(None, gt=0)
    playback: bool = True
    telemetry: Literal["none", "first_seed", "all"] = "first_seed"


class SimulationRequest(BaseModel):
    layout: Layout
    params: SimulationParams = Field(default_factory=SimulationParams)
    personas: Optional[List[Persona]] = None
    staff: Optional[List[StaffProfile]] = None
    save_run: bool = True
