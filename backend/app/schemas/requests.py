from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, str_strip_whitespace=True)


Lang = Literal["en", "hi", "or", "hi-Latn"]
Text = Annotated[str, Field(min_length=1, max_length=1000)]
Name = Annotated[str, Field(min_length=2, max_length=120)]
Longitude = Annotated[float, Field(ge=-180, le=180)]
Latitude = Annotated[float, Field(ge=-90, le=90)]
Point = tuple[Longitude, Latitude]


class Resolve(Strict):
    model_config = ConfigDict(str_strip_whitespace=False)
    transcript: Text
    lang: Lang
    request_id: str = Field(pattern=r"^[\w-]{1,96}$")
    input_mode: Literal["typed", "voice_reviewed"]
    review_token: str | None = Field(default=None, max_length=2048)

    @model_validator(mode="after")
    def check(self):
        if (self.input_mode == "voice_reviewed") != bool(self.review_token):
            raise ValueError("Review token required only for speech")
        return self


class Clarify(Strict):
    token: str = Field(min_length=32, max_length=128)
    candidate_id: str | None = Field(default=None, max_length=96)
    graph_revision: int = Field(ge=0, strict=True)
    user_reply: str | None = Field(default=None, max_length=200)


class NewCard(Strict):
    resolution_id: UUID
    tier: Literal["exact", "fuzzy"]


class Feedback(Strict):
    choice: str = Field(min_length=1, max_length=100)
    correction: str | None = Field(None, max_length=500)
    report: bool = False


class Observation(Strict):
    card_id: str = Field(max_length=64)
    gnss_accuracy_m: float = Field(gt=0, le=10000)
    provenance: Literal["rider", "rider_gnss", "gnss", "device_gnss", "manual"]
    point: Point | None = None


class Batch(Strict):
    addresses: list[Text] = Field(min_length=1, max_length=100)


class Duplicate(Strict):
    name: Name
    point: Point


class Draft(Duplicate):
    zone: Literal["Rourkela", "rourkela"] = "Rourkela"
    category: Name | None = None
    action: Literal["Create", "Edit", "Alias", "Merge", "Rollback", "Deprecate"] = "Create"
    aliases: list[Name] = Field(default_factory=list, max_length=20)
    target: str | None = Field(None, max_length=250)
    evidence: str = Field("", max_length=1500)
    gap_id: UUID | None = None


class Decision(Strict):
    expected_payload_hash: str = Field(min_length=1, max_length=96)
    expected_base_version: int = Field(ge=0, strict=True)


class Rejection(Decision):
    reason: str = Field(min_length=1, max_length=500)


class ParseExample(Strict):
    example_id: str = Field(pattern="^[a-zA-Z0-9_-]{1,64}$")
    model: Literal["Deterministic", "Stock", "Adaption"]
    run_id: str = Field(max_length=128)
