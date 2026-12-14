from pathlib import Path

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

# apps/api/.env, found the same way whichever folder the API or a script starts from.
ENV_FILE = Path(__file__).resolve().parent.parent / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="FLOWFORGE_", env_file=ENV_FILE, extra="ignore")

    database_url: str = "sqlite+aiosqlite:///./flowforge.db"
    version_history_limit: int = 20
    # URL Fetch, HTTP Request and Webhook refuse this machine and private networks unless this is
    # set, so a shared flow cannot reach services that are not on the public internet.
    allow_private_urls: bool = False
    # Uploaded files and their extracted text. Defaults to apps/api/uploads, which git ignores.
    upload_dir: Path = ENV_FILE.parent / "uploads"
    # Vector collections, and the embedding models downloaded on first use. Both git-ignored.
    vector_dir: Path = ENV_FILE.parent / "vectors"
    model_cache_dir: Path = ENV_FILE.parent / ".models"
    # Spending limits. A flow can set its own per-run limits; these apply when it does not. The
    # daily limits count every run in the last 24 hours. Unset means no limit. Costs are rupees.
    run_token_limit: int | None = 100_000
    run_cost_limit: float | None = None
    daily_token_limit: int | None = None
    daily_cost_limit: float | None = None

    # Provider keys keep the names each provider documents, without the FLOWFORGE_ prefix.
    groq_api_key: SecretStr = Field(default=SecretStr(""), validation_alias="GROQ_API_KEY")
    gemini_api_key: SecretStr = Field(default=SecretStr(""), validation_alias="GEMINI_API_KEY")
    # Ollama on this computer, e.g. http://localhost:11434. Unset turns the provider off.
    ollama_base_url: str = Field(default="", validation_alias="OLLAMA_BASE_URL")
    openai_compatible_base_url: str = Field(
        default="", validation_alias="OPENAI_COMPATIBLE_BASE_URL"
    )
    openai_compatible_api_key: SecretStr = Field(
        default=SecretStr(""), validation_alias="OPENAI_COMPATIBLE_API_KEY"
    )

    # Sign-in with GitHub. Without both, the app runs in local mode: one user, no sign-in.
    github_client_id: str = Field(default="", validation_alias="GITHUB_CLIENT_ID")
    github_client_secret: SecretStr = Field(
        default=SecretStr(""), validation_alias="GITHUB_CLIENT_SECRET"
    )
    # Signs session cookies. Defaults to one derived from the GitHub secret.
    session_secret: SecretStr = SecretStr("")
    # Where the web app is served; sign-in returns there.
    app_url: str = "http://localhost:3100"
    # Runs a user (or one API key's flow owner) may start per minute.
    runs_per_minute: int = 20
    # Runs the worker inside the API process, for hosts with one free web service and no
    # background workers (such as Render's free plan). Keep it off when a separate worker runs.
    run_worker_in_api: bool = False
    # How long POST /api/v1/flows/{id}/run waits for a result before answering "still running".
    api_wait_seconds: float = 120.0


settings = Settings()
