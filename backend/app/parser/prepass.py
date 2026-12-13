import re
import unicodedata

SENSITIVE = re.compile(
    r"(?P<PHONE>(?:\+?\d[\s().-]*){8,14}\d)|"
    r"(?P<EMAIL>[\w.+-]+@[\w.-]+\.[a-z]{2,})|"
    r"(?P<NAME>(?:\b(?:mr|mrs|ms|shri|dr|name is|contact|recipient|name)\.?\s*:?\s+|श्री\s+|ଶ୍ରୀ\s+)"
    r"[^\s,;:]+(?:\s+(?:singh|patel|das|sharma|kumar|rao|mehta))?|"
    r"\b(?:rahul|amit|priya|rohan|arjun|ananya|ravi|sita|neha|vikram)\b(?:\s+(?:singh|patel|das|sharma|kumar|rao|mehta))?)",
    re.I,
)


def normalize(text: str) -> str:
    text = unicodedata.normalize("NFC", text)
    text = "".join(
        str(unicodedata.decimal(c)) if c.isdecimal() else c
        for c in text
        if unicodedata.category(c) != "Cf"
    )
    counts = {}
    for kind, n in re.findall(r"\[(PHONE|NAME|EMAIL)_(\d{1,3})\]", text):
        counts[kind] = max(counts.get(kind, 0), int(n))

    def replace(m):
        kind = m.lastgroup
        counts[kind] = counts.get(kind, 0) + 1
        return f"[{kind}_{counts[kind]}]"

    return " ".join(SENSITIVE.sub(replace, text).split())
