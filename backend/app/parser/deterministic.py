"""Rule-only linguistic baseline. Does not query the graph or produce a verdict."""

import re

from app.parser.patascript_v3 import Kinds, validate_ast

WORDS = {
    "left": r"(?:to the )?left(?: of)?|baaye?n?|baye|बाईं ओर|बाएं|बायीं|बाएँ|बायें|बायां|ବାମ ପଟେ|ବାମକୁ|ବାମ",
    "right": r"(?:to the )?right(?: of)?|daaye?n?|daye|दाईं ओर|दाएं|दायीं|दाएँ|दायें|ଦକ୍ଷିଣ ପଟେ|ଡାହାଣକୁ|ଡାହାଣ",
    "behind": r"behind|(?:ke )?peeche|piche|के पीछे|पीछे|ପଛରେ|ପଛକୁ",
    "front": r"in front of|(?:ke )?samne|के सामने|सामने|ସାମ୍ନାରେ",
    "opposite": r"opposite(?: to)?|across from|के विपरीत|ସମ୍ମୁଖରେ",
    "near": r"near(?: to)?|close to|by|beside|next to|(?:ke )?paas|ke pas|के पास|के नजदीक|पास|ନିକଟରେ|ପାଖରେ|ପାଖେ",
    "at": r"at|on|पर|ରେ",
    "from": r"from|se|से|ଠାରୁ|ରୁ",
    "via": r"via|then|होकर|ଦେଇ",
    "toward": r"towards?|to|तक|ଆଡକୁ",
    "before": r"before|पहले|ପୂର୍ବରୁ",
    "after": r"after|के बाद|ପରେ",
}
# Indic vowel marks are not Python \w characters, so split only on punctuation and whitespace.
TOKEN = re.compile(
    r"(?<![^\s,;:])(?:"
    + r"(?P<route>by road|by route|along the road|along the route|along road|along route)|"
    + r"(?P<neg>not|avoid|except|nahi|नहीं|नही|न|ନୁହେଁ|ନାହିଁ)|"
    + r"(?P<dist>\d+(?:\.\d+)?\s*(?:metres?|meters?|m|km|kilometres?|kilometers?|mins?|minutes?|steps?|मीटर|किमी|मिनट|କିମି|ମିଟର|ମିନିଟ))|"
    + "|".join(f"(?P<{k}>{w})" for k, w in WORDS.items())
    + r"|(?P<gate>(?:red|blue|green|yellow|main|side|north|south|west|east) (?:gate|entrance))"
    r"|(?P<skip>the|a|ke|के|ର|and(?=\s+(?:left|right|behind|near|not|at|then)\b)|at the|please|deliver|go|turn|is|\[(?:PHONE|NAME|EMAIL)_\d+\])"
    r")(?=[\s,;:.!?।]|$)",
    re.I,
)


def parse(text, lang):
    obj = {"schema": "patascript_v3", "language_mix": lang, **{k: [] for k in Kinds}}
    mentions = obj["place_mentions"]
    pending = []

    def mention(start, end):
        original = text[start:end]
        chars = " .,;:!?।-"
        word = original.strip(chars)
        if not word:
            return
        pos = start + len(original) - len(original.lstrip(chars))
        mentions.append({"char_start": pos, "char_end": pos + len(word), "raw_span": word})

    last = 0
    for m in TOKEN.finditer(text):
        mention(last, m.start())
        last = m.end()
        kind = m.lastgroup
        span = {"char_start": m.start(), "char_end": m.end(), "raw_span": m.group()}
        if kind in ("skip", "route"):
            continue
        if kind == "gate":
            obj["gate_descriptors"].append(span)
        elif kind == "dist":
            number = re.match(r"\d+(?:\.\d+)?", m.group()).group()
            unit = m.group()[len(number) :].lower().strip()
            u = (
                "minutes"
                if unit.startswith(("min", "मिनट", "ମିନିଟ"))
                else "km"
                if unit.startswith(("k", "किमी", "କିମି"))
                else "steps"
                if unit.startswith("step")
                else "m"
            )
            obj["distances"].append(
                dict(
                    span,
                    value=float(number),
                    unit=u,
                    basis="spoken",
                    mode="route"
                    if re.search(r"\b(?:via|along|road|route)\b", text, re.I)
                    else "straight_line",
                )
            )
        else:
            pending.append((kind, span, len(mentions)))
    mention(last, len(text))
    for kind, span, index in pending:
        if not mentions:
            obj["unknown_spans"].append(span)
            continue
        postfix = lang != "en" and not re.match(
            r"^(near|to|from|next|via|then|left|right|not|avoid|behind|in front|opposite)\b",
            span["raw_span"],
            re.I,
        )
        target = min(len(mentions) - 1, max(0, index - int(postfix)))
        if kind == "neg":
            obj["negations"].append(dict(span, mention=target))
        else:
            obj["relations"].append(dict(span, type=kind, mention=target))
    return validate_ast(obj, text)
