"""Generate controlled synthetic language fixtures from independent span annotations, never parser output."""

import hashlib
import json
from pathlib import Path

from app.parser.adaption_client import messages
from app.parser.patascript_v3 import Kinds, validate_ast

ROOT = Path(__file__).resolve().parents[1] / "eval"
# Public OSM IDs stay outside the linguistic labels. For vicinity examples only,
# the named public site is the synthetic delivery target, not a customer location.
HOLDOUT = {
    "Traffic Park": 301927602,
    "Shiva Temple": 574661137,
    "ESIC Hospital": 7712727569,
    "Delhi Public School": 150688166,
    "Indian Overseas Bank": 301916608,
    "Jaganath Temple": 486825869,
    "KTH Hospital": 7712727579,
    "NAC High School": 574661135,
    "Ispat General Hospital": 150802768,
    "HP Petrol Pump": 574663549,
}
TRAIN = (
    "Koel VidyaPith",
    "Hanuman Vatika Complex",
    "Gayatri Hospital",
    "Railway Hospital",
    "UCO Bank",
    "Maa Vaishno Devi Temple",
    "Chhend Public School",
    "Mini Hospital",
    "City Hospital",
    "Meher Eye Hospital",
)
TEMPLATES = {
    "English": [
        ("en", "near", "Near @"),
        ("en", "at", "at @"),
        ("en", "near", "Meet beside @"),
        ("en", "left", "left of @"),
        ("en", "right", "to the right of @"),
        ("en", "neg", "near @, not near @"),
    ],
    "Hindi / Hinglish": [
        ("hi", "near", "@ के पास"),
        ("hi-Latn", "near", "@ ke paas"),
        ("hi", "at", "@ पर मिलना"),
        ("hi", "left", "@ के बाईं ओर"),
        ("hi-Latn", "right", "@ ke daaye"),
        ("hi-Latn", "neg", "@ ke paas, @ nahi"),
    ],
    "Odia / Odia-English": [
        ("or", "near", "@ ପାଖରେ"),
        ("or", "near", "@ ନିକଟରେ"),
        ("or", "at", "@ ରେ ଦେଖା ହେବ"),
        ("or", "left", "@ ର ବାମ ପଟେ"),
        ("or", "right", "@ ର ଡାହାଣ ପଟେ"),
        ("or", "neg", "@ ପାଖରେ, @ ନୁହେଁ"),
    ],
}


def annotate(text, lang, name, kind):
    def span(word, start=0):
        i = text.index(word, start)
        return {"raw_span": word, "char_start": i, "char_end": i + len(word)}

    ast = {"schema": "patascript_v3", "language_mix": lang, **{k: [] for k in Kinds}}
    first = span(name)
    ast["place_mentions"].append(first)
    if kind == "neg":
        ast["place_mentions"].append(span(name, first["char_end"]))
        rel, neg = {"en": ("near", "not"), "or": ("ପାଖରେ", "ନୁହେଁ"), "hi-Latn": ("ke paas", "nahi")}[lang]
        ast["negations"].append(dict(span(neg), mention=1))
        ast["relations"].append(dict(span(rel), type="near", mention=0))
        if lang == "en":
            ast["relations"].append(dict(span(rel, first["char_end"]), type="near", mention=1))
    else:
        raw = (
            text.replace(name, "")
            .replace("Meet ", "")
            .replace(" मिलना", "")
            .replace(" ଦେଖା ହେବ", "")
            .strip()
        )
        for prefix in ("ର ", "के ब", "ke d"):
            if raw.startswith(prefix):
                raw = raw.split(" ", 1)[1]
        ast["relations"].append(dict(span(raw), type=kind, mention=0))
    return validate_ast(ast, text).wire()


def rows(names):
    for language, items in TEMPLATES.items():
        for name in names:
            for lang, kind, template in items:
                text = template.replace("@", name)
                gold = annotate(text, lang, name, kind)
                yield {
                    "id": "ex_" + hashlib.sha256(text.encode()).hexdigest()[:16],
                    "family": name,
                    "language": language,
                    "lang": lang,
                    "text": text,
                    "gold": gold,
                    "osm_id": HOLDOUT.get(name),
                    "target": "negative"
                    if kind == "neg"
                    else "public_point"
                    if kind in ("near", "at")
                    else "directional",
                }


def training_rows():
    # Four equally sized language lanes, with distinct route distances and no
    # customer text, location keys, graph output, or held-out anchor families.
    for name in TRAIN:
        for lang, phrases in {
            "en": ["Near @", "beside @", "at @", "behind @", "left of @", "right of @"],
            "hi": ["@ के पास", "@ के नजदीक", "@ पर", "@ के पीछे", "@ बाईं ओर", "@ दाईं ओर"],
            "hi-Latn": ["@ ke paas", "@ ke pas", "@ paas", "@ ke peeche", "@ baaye", "@ daaye"],
            "or": ["@ ପାଖରେ", "@ ନିକଟରେ", "@ ରେ", "@ ପଛରେ", "@ ବାମ ପଟେ", "@ ଡାହାଣ ପଟେ"],
        }.items():
            for kind, phrase in zip(
                ("near", "near", "at" if lang != "hi-Latn" else "near", "behind", "left", "right"),
                phrases,
            ):
                text = phrase.replace("@", name)
                yield {"text": text, "lang": lang, "gold": annotate(text, lang, name, kind)}
        for distance in (10, 25, 40, 60, 90, 110, 160, 240):
            for lang, unit, patterns in [
                ("en", "m", [("left", "left of"), ("right", "right of"), ("behind", "behind")]),
                ("hi", "मीटर", [("left", "बाईं ओर"), ("right", "दाईं ओर"), ("behind", "पीछे")]),
                ("hi-Latn", "m", [("left", "baaye"), ("right", "daaye"), ("behind", "peeche")]),
                ("or", "ମିଟର", [("left", "ବାମ ପଟେ"), ("right", "ଡାହାଣ ପଟେ"), ("behind", "ପଛରେ")]),
            ]:
                for kind, word in patterns:
                    spoken = f"{distance} {unit}"
                    text = f"{spoken} {word} {name}" if lang == "en" else f"{name} {spoken} {word}"

                    def part(value):
                        start = text.index(value)
                        return {"char_start": start, "char_end": start + len(value), "raw_span": value}

                    obj = {"schema": "patascript_v3", "language_mix": lang, **{k: [] for k in Kinds}}
                    obj["place_mentions"] = [part(name)]
                    obj["relations"] = [dict(part(word), type=kind, mention=0)]
                    obj["distances"] = [
                        dict(
                            part(spoken),
                            unit="m",
                            basis="spoken",
                            value=float(distance),
                            mode="straight_line",
                        )
                    ]
                    yield {"text": text, "lang": lang, "gold": validate_ast(obj, text).wire()}


def prepare():
    ROOT.mkdir(exist_ok=True)
    assert not set(TRAIN).intersection(HOLDOUT)
    locked = ROOT / "eval_locked_patascript_v3.jsonl"
    data = "".join(json.dumps(r, ensure_ascii=False, sort_keys=True) + "\n" for r in rows(HOLDOUT))
    if locked.exists() and locked.read_text() != data:
        raise RuntimeError("Do not revise the locked split in place")
    locked.write_text(data)
    (ROOT / "locked.sha256").write_text(hashlib.sha256(data.encode()).hexdigest() + "\n")
    with (ROOT / "train_sft.jsonl").open("w") as f:
        for row in training_rows():
            chat = messages(row["text"], row["lang"])
            entry = {
                "prompt": chat[0]["content"] + "\n" + chat[1]["content"],
                "completion": json.dumps(row["gold"], ensure_ascii=False),
            }
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")
    print("Generated 1,200 synthetic SFT examples and 180 disjoint locked examples")


if __name__ == "__main__":
    prepare()
