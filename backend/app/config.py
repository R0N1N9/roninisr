"""RONIN-ISR Wave 2 Backend Configuration (100% free optional API keys)."""

from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # Free optional API keys
    aisstream_api_key: str = ""
    firms_map_key: str = ""
    opensky_username: str = ""
    opensky_password: str = ""

    # Storage & runtime settings
    ronin_db_path: str = "./data/ronin_isr.duckdb"
    ronin_dvr_retention_hours: int = 72
    ronin_cors_origins: str = "*"
    ronin_poll_adsb_sec: int = 30
    ronin_poll_firms_sec: int = 600
    ronin_poll_ioda_sec: int = 300

    def ensure_db_dir(self) -> Path:
        p = Path(self.ronin_db_path)
        p.parent.mkdir(parents=True, exist_ok=True)
        return p


settings = Settings()
