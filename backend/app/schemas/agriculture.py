"""Pydantic schemas for Stage C Agriculture Assistant endpoints."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.research import SearchSourceItem
from app.schemas.weather import CurrentWeatherResponse


class AgricultureStatusResponse(BaseModel):
    ai_configured: bool
    research_configured: bool
    weather_configured: bool
    missing_env_vars: list[str]
    search_provider: str | None = None
    search_diagnostic: str | None = None


class AgricultureAskRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question: str = Field(..., min_length=3, max_length=4000)
    language: Literal["both", "en", "te"] = "both"
    crop: str | None = Field(default=None, max_length=100)
    location: str | None = Field(default=None, max_length=120)
    soil_type: str | None = Field(default=None, max_length=80)
    growth_stage: str | None = Field(default=None, max_length=80)


class AgricultureSourceItem(BaseModel):
    index: int
    title: str
    url: str
    snippet: str
    source: str
    domain: str = ""
    source_tier: str = "Low-Quality / Unverified"
    quality_level: Literal["High", "Medium", "Low"] = "Low"
    relevance_score: float = 0.0
    crop_matched: bool = False
    stage_matched: bool = False
    soil_matched: bool = False
    region_matched: bool = False
    relevance_factors: list[str] = Field(default_factory=list)
    supports_claims: list[int] = Field(default_factory=list)
    published_at: str | None = None


class AgricultureRejectedSourceItem(BaseModel):
    title: str
    url: str
    domain: str
    source_tier: str
    rejection_reason: str


class AgricultureClaimVerificationItem(BaseModel):
    index: int
    claim: str
    status: Literal["Supported", "Partially Supported", "Unsupported", "Conflicting"]
    cited_indices: list[int] = Field(default_factory=list)
    reason: str
    quantities_checked: list[str] = Field(default_factory=list)


class AgricultureAskResponse(BaseModel):
    question: str
    detected_language: str
    high_risk_detected: bool
    high_risk_warning: str | None = None
    disclaimer: str
    ai_available: bool
    sections: dict[str, str]
    sources: list[AgricultureSourceItem]
    rejected_sources: list[AgricultureRejectedSourceItem] = Field(default_factory=list)
    claim_verifications: list[AgricultureClaimVerificationItem] = Field(default_factory=list)
    bilingual_warnings: list[str] = Field(default_factory=list)
    weather_context: CurrentWeatherResponse | None = None
    weather_stale: bool = False
    rainfall_forecast_summary: str | None = None
    irrigation_detected: bool = False
    missing_field_info: list[str] = Field(default_factory=list)
    unavailable_integrations: list[str]
    model_name: str | None = None
