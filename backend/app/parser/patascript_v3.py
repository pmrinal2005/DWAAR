import json
import re
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictInt, model_validator

from app.schemas.requests import Lang

FORBIDDEN = re.compile(
    r"\b(?:RESOLVED|NOT_FOUND|UNRESOLVABLE|CONTRADICTORY\w*|TEMPORARILY_UNAVAILABLE|NEEDS_CLARIFICATION|"
    r"osm_id|graph_revision|graph_id|DIGIPIN|st_\w+|SQL|select|update|insert|delete|truncate|alter|drop|union)\b|"
    r"(?<!\w)[23456789CFJKLMPT]{3}[ -]?[23456789CFJKLMPT]{3,4}[ -]?[23456789CFJKLMPT]{3,4}(?!\w)|"
    r"\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b|"
    r"[-+]?\d{1,3}\.\d{3,}|\b\d{1,3}(?:\.\d+)?\s*[,;]\s*\d{1,3}\b|"
    r"\b\d{1,3}\.\d+\s+\d{1,3}\.\d+|\b(?:lat|lng|lon|longitude|latitude|coordinates)\b",
    re.I,
)


class Closed(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)


class Span(Closed):
    char_start: StrictInt = Field(ge=0)
    char_end: StrictInt = Field(gt=0)
    raw_span: str = Field(min_length=1, max_length=256)


class Relation(Span):
    type: Literal[
        "near",
        "left",
        "right",
        "behind",
        "front",
        "opposite",
        "from",
        "via",
        "at",
        "toward",
        "before",
        "after",
    ]
    mention: StrictInt = Field(ge=0, lt=20)


class Distance(Span):
    value: float = Field(gt=0, le=100000)
    unit: Literal["m", "km", "minutes", "steps"]
    basis: Literal["spoken", "inferred_default"]
    mode: Literal["route", "straight_line"]


class Negation(Span):
    mention: StrictInt = Field(ge=0, lt=20)


Kinds = ("place_mentions", "relations", "distances", "negations", "gate_descriptors", "unknown_spans")
ListOfSpans = Annotated[list[Span], Field(max_length=20)]


class PataScript(Closed):
    schema_version: Literal["patascript_v3"] = Field(alias="schema")
    language_mix: Lang
    place_mentions: ListOfSpans
    relations: list[Relation] = Field(max_length=20)
    distances: list[Distance] = Field(max_length=20)
    negations: list[Negation] = Field(max_length=20)
    gate_descriptors: ListOfSpans
    unknown_spans: ListOfSpans

    @model_validator(mode="after")
    def constraints(self):
        if 1 + sum(len(getattr(self, f)) for f in Kinds) > 20:
            raise ValueError("AST node limit exceeded")
        for r in self.relations + self.negations:
            if r.mention >= len(self.place_mentions):
                raise ValueError("Invalid mention index")
        return self

    def wire(self):
        return self.model_dump(by_alias=True)

    def view(self):
        # The pinned Valibot AST view is a flat, closed projection of the linguistic tree.
        spans = []
        for field in Kinds:
            for node in getattr(self, field):
                value = {
                    "start": node.char_start,
                    "end": node.char_end,
                    "text": node.raw_span,
                    "type": field,
                }
                if isinstance(node, Distance):
                    value["distance"] = node.basis.replace("_", " ")
                spans.append(value)
        return {
            "schema": "patascript_v3",
            "spans": sorted(spans, key=lambda s: s["start"]),
            "waypoints": [p.raw_span for p in self.place_mentions],
        }


def validate_ast(value: dict | str, text: str) -> PataScript:
    if isinstance(value, str):
        if len(value) > 16000:
            raise ValueError("AST too large")
        try:
            value = json.loads(value)
        except RecursionError:
            raise ValueError("AST depth exceeded") from None

    def inspect(node, depth=1):
        if depth > 4:
            raise ValueError("AST depth exceeded")
        if isinstance(node, dict):
            for item in node.values():
                inspect(item, depth + 1)
        elif isinstance(node, list):
            for item in node:
                inspect(item, depth + 1)
        elif isinstance(node, str) and FORBIDDEN.search(node):
            raise ValueError("Nonlinguistic value")

    inspect(value)
    ast = PataScript.model_validate(value)
    last = 0
    for s in ast.view()["spans"]:
        if s["start"] < last or s["end"] > len(text) or text[s["start"] : s["end"]] != s["text"]:
            raise ValueError("Invalid Unicode span")
        last = s["end"]
    for distance in ast.distances:
        if distance.basis == "spoken":
            number = re.search(r"\d+(?:\.\d+)?", distance.raw_span)
            if not number or float(number.group()) != distance.value:
                raise ValueError("Distance not grounded in speech")
        if re.search("minutes?|mins?|मिनट|ମିନିଟ", distance.raw_span, re.I) and distance.unit != "minutes":
            raise ValueError("Time is not a distance")
    if [s.char_start for s in ast.place_mentions] != sorted(s.char_start for s in ast.place_mentions):
        raise ValueError("Waypoint order changed")
    return ast
