"""Run on a read-only public graph snapshot. Paid lanes require --with-models."""

import argparse
import asyncio
import json
import os
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

import httpx

from app.auth.session import Actor, sha
from app.db.pool import snapshot, transaction
from app.main import app, lifespan
from app.parser import adaption_client, deterministic
from app.parser.patascript_v3 import validate_ast
from app.parser.prepass import normalize
from app.routes.trust import EVAL
from app.spatial.solver import solve

ROOT = Path(__file__).resolve().parents[1] / "eval"
SPLIT = ROOT / "eval_locked_patascript_v3.jsonl"
MODELS = ("Deterministic", "Stock", "Adaption")


def locked():
    content = SPLIT.read_bytes()
    fingerprint = sha(content)
    if fingerprint != (ROOT / "locked.sha256").read_text().strip():
        raise ValueError("Locked split has changed")
    rows = [json.loads(line) for line in content.splitlines()]
    if (
        len({r["id"] for r in rows}) != 180
        or sorted(Counter(r["language"] for r in rows).values()) != [60] * 3
    ):
        raise ValueError("Require 60 distinct examples per cohort")
    for row in rows:
        validate_ast(row["gold"], row["text"])
    return rows, fingerprint


def pct(n, total):
    return round(100 * n / total, 5) if total else None


async def stock(http, text, lang):
    async with asyncio.timeout(6):
        response = await http.post(
            "https://api.openai.com/v1/chat/completions",
            headers={"Authorization": "Bearer " + os.environ["UPSTREAM_PROVIDER_KEY"]},
            json={
                "model": os.environ["STOCK_MODEL"],
                "messages": adaption_client.messages(text, lang),
                "response_format": {"type": "json_object"},
                "temperature": 0,
                "store": False,
            },
        )
        response.raise_for_status()
        return validate_ast(response.json()["choices"][0]["message"]["content"], text)


async def evaluate(state, rows, model, run, revision, as_of):
    n = correct = resolved = wrong = abstain = checked = contained = targets = 0
    areas = []
    example = None
    gallery = []
    if run:
        for i, row in enumerate(rows):
            text, lang = normalize(row["text"]), row["lang"]
            try:
                if model == "Deterministic":
                    ast = deterministic.parse(text, lang)
                elif model == "Stock":
                    ast = await stock(state.http, text, lang)
                else:
                    ast = await adaption_client.infer(state.http, state.cfg, text, lang)
            except ValueError:
                # A completed, invalid parse is incorrect; never drop it from the denominator.
                ast = None
            except (TimeoutError, httpx.HTTPError, KeyError, RuntimeError) as exc:
                raise RuntimeError(
                    f"{model} failed for {row['id']}: {type(exc).__name__}. No report published."
                ) from None
            if i == 0 and ast:
                example = ast.view()
            n += 1
            correct += bool(ast and ast.wire() == row["gold"])
            if row["target"] != "directional":
                checked += 1
            if row["target"] == "public_point":
                targets += 1
            if not ast:
                abstain += 1
                continue
            async with transaction(
                state, Actor("locked-evaluation", state.cfg.tenant, "evaluation")
            ) as db:
                current = await snapshot(db.conn)
                if revision != current["revision"]:
                    raise RuntimeError("Graph changed during evaluation. Re-run with a single snapshot.")
                result = await solve(db, ast, revision, as_of, queue=False)
                if result.status == "RESOLVED":
                    resolved += 1
                    if row["target"] == "negative":
                        wrong += 1
                    if row["target"] == "public_point":
                        contains = await db.conn.fetchval(
                            """select st_covers(st_setsrid(st_geomfromwkb(decode($1,'hex')),32645),point_geom)
                            from landmarks where osm_id=$2 and name=$3 and status='canonical' """,
                            result.evidence["rings_wkb"][0],
                            row["osm_id"],
                            row["family"],
                        )
                        if contains is None:
                            raise RuntimeError("A locked OSM target is missing from this snapshot")
                        wrong += not contains
                        contained += contains
                        areas.append(result.data["rings"]["areas"][0])
                        if not contains and len(gallery) < 3:
                            gallery.append(
                                {
                                    "result": {
                                        "id": row["id"] + "_" + model,
                                        "zone": "Rourkela",
                                        "as_of": as_of,
                                        "graph_revision": revision,
                                        "text": text,
                                        "lang": lang,
                                        "operator": "Public evaluation",
                                        "parser": {"name": model, "version": "3.0"},
                                        "ast": ast.view(),
                                        **result.fields(),
                                    },
                                    "origin": "Synthetic",
                                    "baseline": await db.conn.fetchval(
                                        "select wgs(point_geom)->'coordinates' from landmarks where osm_id=$1 and name=$2",
                                        row["osm_id"],
                                        row["family"],
                                    ),
                                    "why": "The synthetic public target is outside the returned Core.",
                                }
                            )
                elif result.status == "UNRESOLVABLE":
                    abstain += 1
    return {
        "model": model,
        "completed": n,
        "accuracy": pct(correct, n),
        "wrong": pct(wrong, checked),
        "abstention": pct(abstain, n),
        "resolution": pct(resolved, n),
        "containment": pct(contained, targets),
        "area": round(sum(areas) / len(areas), 2) if areas else None,
        "speech": None,
        "ast": example,
    }, gallery


async def main(paid, publish):
    rows, digest = locked()
    state = app.state
    if paid and (
        not adaption_client.configured(state.cfg)
        or not os.getenv("UPSTREAM_PROVIDER_KEY")
        or not os.getenv("STOCK_MODEL")
    ):
        raise RuntimeError("Configure both model lanes before --with-models")
    async with lifespan(app):
        async with transaction(state, Actor("locked-evaluation", state.cfg.tenant, "evaluation")) as db:
            rev = await snapshot(db.conn)
            if not rev["revision"]:
                raise ValueError("Import the evaluation graph first")
            families = {(r["family"], r["osm_id"]) for r in rows}
            for name, osm_id in families:
                if not await db.conn.fetchval(
                    "select exists(select from landmarks where name=$1 and osm_id=$2 and status='canonical')",
                    name,
                    osm_id,
                ):
                    raise ValueError("No matching reference public site: " + name)
        evaluations = []
        gallery = []
        for language in sorted({r["language"] for r in rows}):
            group = [r for r in rows if r["language"] == language]
            models = []
            for name in MODELS:
                metrics, examples = await evaluate(
                    state,
                    group,
                    name,
                    paid or name == "Deterministic",
                    rev["revision"],
                    rev["published_at"].isoformat(),
                )
                print(language, name, "accuracy", metrics["accuracy"], "wrong", metrics["wrong"])
                gallery.extend(examples)
                models.append(metrics)
            evaluations.append(
                {
                    "cohort": "Synthetic public OSM",
                    "language": language,
                    "example_id": group[0]["id"],
                    "transcript": group[0]["text"],
                    "lang": group[0]["lang"],
                    "models": models,
                }
            )
        report = {
            "date": datetime.now(timezone.utc).isoformat(),
            "run_id": state.cfg.run if paid else "baseline-" + digest[:12],
            "checkpoint": state.cfg.checkpoint if paid else "Not measured",
            "model_id": state.cfg.model if paid else None,
            "version": "patascript_v3",
            "locked": True,
            "dataset": digest,
            "evaluated_rows": len(rows),
            "complete": paid,
            "graph_revision": rev["revision"],
            "promotion": ("Promoted" if adaption_client.passed(evaluations) else "Not promoted")
            if paid
            else "Pending",
            "evaluations": evaluations,
            "replays": gallery,
            "limitations": [
                "Synthetic, template-based language pairs only. Not independent field or speech measurements.",
                "Per language: 60 semantic ASTs, 30 public-point targets and 10 contradictions for wrong-confident checks. Directional phrases have no independent delivery target.",
                "Containment uses all 30 synthetic point targets. Area is the mean Core area for resolved point examples. Abstention means UNRESOLVABLE or an invalid parse.",
                "Unmeasured lanes and speech metrics are null. No customer or private receipt is published.",
            ],
        }
        if publish:
            EVAL.parent.mkdir(exist_ok=True)
            temp = EVAL.with_suffix(".tmp")
            temp.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
            temp.replace(EVAL)
            print("Published", EVAL.name, "promotion:", report["promotion"])


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--publish", action="store_true")
    cli.add_argument(
        "--with-models",
        action="store_true",
        help="Make 180 Stock and 180 Adaption calls. May incur costs.",
    )
    args = cli.parse_args()
    asyncio.run(main(args.with_models, args.publish))
