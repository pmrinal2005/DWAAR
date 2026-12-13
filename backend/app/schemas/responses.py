"""Response boundaries: keep operational and geographic evidence out of the fuzzy projection."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.requests import Lang, Point


class Wire(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Anchor(Wire):
    id: str
    name: str
    category: str
    source: Literal["osm", "hub_verified"]
    osm_id: int | None
    osm_type: Literal["node", "way"] | None
    version: int
    graph_revision: int
    point: Point
    status: Literal["canonical", "provisional", "deprecated"]
    aliases: list[str]
    lang: Lang
    half_life_days: int
    last_verified: str | None


class Polygon(Wire):
    type: Literal["Polygon"]
    coordinates: list[list[Point]]


class MultiPolygon(Wire):
    type: Literal["MultiPolygon"]
    coordinates: list[list[list[Point]]]


Region = Annotated[Polygon | MultiPolygon, Field(discriminator="type")]


class Rings(Wire):
    core: Region
    broader: Region
    boundary: Region
    search: Region
    areas: tuple[float, float, float]


class Access(Wire):
    point: Point
    status: Literal["unknown", "verified", "reported"]
    description: str
    evidence: str | None = None


class Handoff(Wire):
    center: Point | None
    route: list[Point]
    roads: list[list[Point]]
    exclusions: list[Polygon]
    waypoints: list[dict]
    branches: list[dict]
    anchor: Anchor | None = None
    rings: Rings | None = None
    bbox: tuple[float, float, float, float] | None = None
    anchor_point: Point | None = None
    entrance_point: Point | None = None
    vehicle_stop_point: Point | None = None
    entrance: Access | None = None
    stop: Access | None = None
    digipin: str | None = Field(None, pattern="^[23456789CFJKLMPT]{10}$")
    reference: str | None = None

    def check_handoff(self):
        if not (
            self.rings
            and self.center
            and self.anchor
            and self.anchor.point == self.anchor_point
            and self.bbox
            and len(self.route) >= 2
            and self.stop
            and self.stop.point == self.vehicle_stop_point
        ):
            raise ValueError("Incomplete handoff")
        if self.reason_code == "EXACT_GATE_VERIFIED":
            if not (
                self.digipin
                and self.entrance
                and self.entrance.status == "verified"
                and self.entrance.evidence
                and self.entrance.point == self.entrance_point
            ):
                raise ValueError("Missing gate evidence")
        elif not self.reference or self.digipin or self.entrance_point:
            raise ValueError("Unverified gate")


class Base(Wire):
    id: str
    zone: str
    lang: Lang
    graph_revision: int
    as_of: str


REASONS = {
    "RESOLVED": ("EXACT_GATE_VERIFIED", "BOUNDED_AREA_ONLY"),
    "NEEDS_CLARIFICATION": ("AMBIGUOUS_ANCHOR", "AMBIGUOUS_FRAME", "UNDERSPECIFIED"),
    "UNRESOLVABLE": (
        "MISSING_ANCHOR",
        "CONTRADICTORY_CONSTRAINTS",
        "OUT_OF_COVERAGE",
        "UNUSABLE_SPEECH",
    ),
    "TEMPORARILY_UNAVAILABLE": ("STT_OUTAGE", "GATEWAY_OUTAGE", "SOLVER_TIMEOUT"),
}


class Result(Base, Handoff):
    status: Literal["RESOLVED", "NEEDS_CLARIFICATION", "UNRESOLVABLE", "TEMPORARILY_UNAVAILABLE"]
    reason_code: str
    text: str
    operator: str
    parser: dict
    proof: list[dict]
    ast: dict | None = None
    missing_anchor: str | None = None
    proof_hash: str | None = None
    reference_label: str | None = None
    geometry: Region | None
    route_polyline: list[Point] | None = None
    hard_exclusions: list[Polygon] | None = None
    clarification: dict | None = None

    @model_validator(mode="after")
    def consistent(self):
        if self.reason_code not in REASONS[self.status]:
            raise ValueError("Inconsistent outcome")
        if self.status == "RESOLVED":
            self.check_handoff()
            if (
                not self.proof_hash
                or self.geometry != self.rings.core
                or self.route_polyline != self.route
                or self.hard_exclusions != self.exclusions
            ):
                raise ValueError("Geometry aliases diverged")
        elif any(
            (
                self.center,
                self.geometry,
                self.rings,
                self.route,
                self.bbox,
                self.digipin,
                self.reference,
                self.exclusions,
            )
        ):
            raise ValueError("No handoff geometry on abstention")
        if bool(self.clarification) != (self.status == "NEEDS_CLARIFICATION"):
            raise ValueError("Inconsistent question")
        return self


class CardBase(Base):
    status: Literal["RESOLVED"]
    version: int
    title: str
    expires_at: str
    cap: str
    svg: str


class FuzzyCard(CardBase):
    tier: Literal["Fuzzy"]
    area: Literal["Rourkela, Odisha"]
    title: Literal["Rourkela handoff area"]


class Step(Wire):
    text: str = Field(min_length=1)


class ExactCard(CardBase, Handoff):
    tier: Literal["Exact"]
    reason_code: Literal["EXACT_GATE_VERIFIED", "BOUNDED_AREA_ONLY"]
    recipient: tuple[str, str]
    fuzzy_id: str
    fuzzy_cap: str
    steps: list[Step] = Field(min_length=1, max_length=3)

    @model_validator(mode="after")
    def consistent(self):
        self.check_handoff()
        return self


Card = Annotated[ExactCard | FuzzyCard, Field(discriminator="tier")]
