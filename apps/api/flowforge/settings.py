from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="FLOWFORGE_", env_file=".env", extra="ignore")

    database_url: str = "sqlite+aiosqlite:///./flowforge.db"
    version_history_limit: int = 20


settings = Settings()
