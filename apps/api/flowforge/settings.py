from pathlib import Path

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

# apps/api/.env, found the same way whichever folder the API or a script starts from.
ENV_FILE = Path(__file__).resolve().parent.parent / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="FLOWFORGE_", env_file=ENV_FILE, extra="ignore")

    database_url: str = "sqlite+aiosqlite:///./flowforge.db"
    version_history_limit: int = 20

    # Provider keys keep the names each provider documents, without the FLOWFORGE_ prefix.
    groq_api_key: SecretStr = Field(default=SecretStr(""), validation_alias="GROQ_API_KEY")
    gemini_api_key: SecretStr = Field(default=SecretStr(""), validation_alias="GEMINI_API_KEY")
    openai_compatible_base_url: str = Field(
        default="", validation_alias="OPENAI_COMPATIBLE_BASE_URL"
    )
    openai_compatible_api_key: SecretStr = Field(
        default=SecretStr(""), validation_alias="OPENAI_COMPATIBLE_API_KEY"
    )


settings = Settings()
