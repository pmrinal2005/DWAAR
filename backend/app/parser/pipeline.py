import httpx

from app.parser import adaption_client, deterministic, prune_client
from app.parser.prune_client import GatewayUnavailable

DETERMINISTIC = {"name": "Deterministic", "version": "3.0"}


async def parse(db, text, lang):
    cfg = db.cfg
    if not adaption_client.promoted(cfg, db.state.report):
        return deterministic.parse(text, lang), DETERMINISTIC
    try:
        ast = await adaption_client.infer(db.state.http, cfg, text, lang)
        db.state.adaption_state = "Live"
        return ast, {
            "name": "Adaption",
            "version": "3.0",
            "checkpoint": cfg.checkpoint,
            "run_id": cfg.run,
        }
    except (TimeoutError, httpx.TimeoutException):
        lane = "adaption_timeout"
    except ValueError:
        lane = "schema_repair"
    except (KeyError, TypeError, AttributeError, RuntimeError, httpx.HTTPError):
        db.state.adaption_state = "Unavailable"
        raise GatewayUnavailable from None
    db.state.adaption_state = "Fallback"
    ast, receipt = await prune_client.recovery(db, lane, text, lang)
    return ast, {"name": "Stock", "version": cfg.prune_model, "repaired": receipt}
