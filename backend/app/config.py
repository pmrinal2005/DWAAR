from dataclasses import dataclass, field
from os import getenv
from urllib.parse import urlparse


@dataclass(frozen=True, repr=False)
class Settings:
    db: str = field(default_factory=lambda: getenv("SUPABASE_DB_URL_APP", ""))
    session: str = field(default_factory=lambda: getenv("SESSION_HMAC_SECRET", ""))
    capability: str = field(default_factory=lambda: getenv("CAPABILITY_HMAC_SECRET", ""))
    review: str = field(default_factory=lambda: getenv("REVIEW_TOKEN_HMAC_SECRET", ""))
    mcp: str = field(default_factory=lambda: getenv("TEAMSKI_MCP_SECRET", ""))
    public_url: str = field(default_factory=lambda: getenv("PUBLIC_APP_URL", "").rstrip("/"))
    stt: str = field(default_factory=lambda: getenv("STT_PROVIDER_KEY", ""))
    adaption_key: str = field(default_factory=lambda: getenv("ADAPTION_API_KEY", ""))
    adaption_url: str = field(default_factory=lambda: getenv("ADAPTION_ENDPOINT_URL", ""))
    checkpoint: str = field(default_factory=lambda: getenv("ADAPTION_CHECKPOINT_HASH", ""))
    run: str = field(default_factory=lambda: getenv("ADAPTION_RUN_ID", ""))
    model: str = field(default_factory=lambda: getenv("ADAPTION_MODEL", ""))
    prune_url: str = field(
        default_factory=lambda: getenv("PRUNE_BASE_URL", "https://api.withprune.com/v1").rstrip("/")
    )
    prune_key: str = field(default_factory=lambda: getenv("PRUNE_API_KEY", ""))
    prune_model: str = field(default_factory=lambda: getenv("PRUNE_MODEL", ""))
    prune_public: str = field(default_factory=lambda: getenv("PRUNE_PUBLIC_KEY", ""))
    budget: float = field(default_factory=lambda: float(getenv("PRUNE_RUN_BUDGET_USD") or "0"))
    tenant: str = "rourkela"

    def validate(self):
        keys = [self.session, self.capability, self.review] + ([self.mcp] if self.mcp else [])
        if len(keys) != len(set(keys)) or any(len(k) < 32 for k in keys):
            raise RuntimeError("Set independent, random 32+ character HMAC and MCP secrets")
        if (
            not self.db
            or not self.public_url
            or (
                urlparse(self.public_url).scheme != "https"
                and urlparse(self.public_url).hostname not in ("127.0.0.1", "localhost")
            )
        ):
            raise RuntimeError("Configure the restricted DB URL and a public HTTPS app URL")
        if self.prune_url != "https://api.withprune.com/v1":
            raise RuntimeError("Use the official Prune gateway")
