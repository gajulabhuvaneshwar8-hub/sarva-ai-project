"""Automated tests for Agriculture Assistant strict source grounding, claim verification,
irrigation accuracy guards, weather staleness, and bilingual consistency."""

from datetime import datetime, timedelta, timezone

import pytest

from app.services.agriculture.grounding import (
    assess_agri_source,
    check_bilingual_consistency,
    check_weather_staleness,
    is_irrigation_query,
    verify_agriculture_claims,
)
from app.services.agriculture.service import ask_agriculture
from app.services.ai.providers import LLMProvider, LLMResult
from app.services.research.providers import SearchProvider, SearchResultItem
from app.services.weather.providers import CurrentWeather, WeatherProvider, WeatherTimeoutError


class _StaticSearch(SearchProvider):
    provider_name = "tavily"

    def __init__(self, items: list[SearchResultItem]) -> None:
        self._items = items

    def is_configured(self) -> bool:
        return True

    async def search(self, query: str, max_results: int = 5):
        return self._items[:max_results]


class _StaleWeather(WeatherProvider):
    provider_name = "open-meteo"
    supported_features = ["current_weather"]

    def __init__(self, ts: str, *, fail_forecast: bool = False) -> None:
        self._ts = ts
        self._fail_forecast = fail_forecast

    def is_configured(self) -> bool:
        return True

    async def get_current(self, city: str, units: str = "metric") -> CurrentWeather:
        return CurrentWeather(
            city=city,
            country="IN",
            coordinates=None,
            temperature=25.0,
            feels_like=26.0,
            humidity=78,
            pressure=1012,
            wind_speed=2.5,
            weather_condition="Clouds",
            description="Overcast",
            observation_timestamp=self._ts,
            units=units,
            provider="open-meteo",
        )

    async def get_forecast(self, city: str, units: str = "metric"):
        if self._fail_forecast:
            raise WeatherTimeoutError("Forecast timed out")
        raise NotImplementedError


class _StubAgriLLM(LLMProvider):
    provider_name = "gemini"
    model_name = "gemini-3.5-flash-lite"

    def __init__(self, text: str) -> None:
        self._text = text

    def is_configured(self) -> bool:
        return True

    async def generate(self, *, system_prompt, history, user_message) -> LLMResult:
        return LLMResult(
            text=self._text,
            provider="gemini",
            model="gemini-3.5-flash-lite",
            prompt_tokens=20,
            completion_tokens=40,
            total_tokens=60,
            latency_ms=10,
        )

    async def stream(self, *, system_prompt, history, user_message):
        yield ""


def test_irrelevant_and_official_but_irrelevant_sources_rejected() -> None:
    # 1. Quora / blog rejected even if text mentions paddy flowering
    quora = assess_agri_source(
        SearchResultItem(
            "Paddy flowering irrigation",
            "https://www.quora.com/How-to-irrigate-paddy-during-flowering",
            "Water paddy flowering stage every 3 days.",
            "quora.com",
        ),
        question="How to manage irrigation during paddy flowering?",
        crop="Paddy",
        growth_stage="flowering",
    )
    assert quora.accepted is False
    assert quora.source_tier == "Low-Quality / Unverified"

    # 2. Official domain, but administrative tender notice -> REJECTED!
    tender = assess_agri_source(
        SearchResultItem(
            "Tender Notice for Supply of Equipment",
            "https://icar.org.in/tenders/2026-irrigation-pump",
            "Bids invited for irrigation pumps before January.",
            "icar.org.in",
        ),
        question="How to manage irrigation during paddy flowering?",
        crop="Paddy",
        growth_stage="flowering",
    )
    assert tender.accepted is False
    assert "administrative" in (tender.rejection_reason or "").lower()

    # 3. Official domain, but unrelated crop advisory (cotton instead of paddy) -> REJECTED!
    wrong_crop = assess_agri_source(
        SearchResultItem(
            "Cotton Irrigation Schedule",
            "https://pjtsau.edu.in/cotton-irrigation-guide",
            "Cotton boll development requires drip irrigation management in black soil.",
            "pjtsau.edu.in",
        ),
        question="How to manage irrigation during paddy flowering?",
        crop="Paddy",
        growth_stage="flowering",
    )
    assert wrong_crop.accepted is False
    assert "cotton" in (wrong_crop.rejection_reason or "").lower()

    # 4. Official relevant paddy flowering advisory -> ACCEPTED!
    good = assess_agri_source(
        SearchResultItem(
            "PJTSAU Paddy Flowering Water Management",
            "https://pjtsau.edu.in/paddy-flowering-water",
            "During paddy flowering stage in Telangana, avoid moisture stress and maintain shallow standing water of 2 cm.",
            "pjtsau.edu.in",
        ),
        question="How to manage irrigation during paddy flowering?",
        crop="Paddy",
        growth_stage="flowering",
        location="Warangal",
    )
    assert good.accepted is True
    assert good.source_tier == "Official Government / University / Research"
    assert good.crop_matched is True
    assert good.stage_matched is True
    assert good.region_matched is True


def test_claim_verification_supported_partial_unsupported_and_conflicting() -> None:
    s1 = assess_agri_source(
        SearchResultItem(
            "PJTSAU Paddy Guide",
            "https://pjtsau.edu.in/paddy-water",
            "Maintain 2 cm standing water during paddy flowering stage to prevent spikelet sterility.",
            "pjtsau.edu.in",
        ),
        question="paddy flowering irrigation",
        crop="Paddy",
        growth_stage="flowering",
    )
    s2 = assess_agri_source(
        SearchResultItem(
            "TNAU Rice Guide",
            "https://agritech.tnau.ac.in/rice-water",
            "For rice flowering stage, avoid moisture stress in general field conditions.",
            "agritech.tnau.ac.in",
        ),
        question="paddy flowering irrigation",
        crop="Paddy",
        growth_stage="flowering",
    )

    # Supported + Unsupported numeric recommendation + Uncited
    text = (
        "Maintain 2 cm standing water during paddy flowering stage to prevent spikelet sterility [1]. "
        "Apply 45 kg/ha potash every 3 days during paddy flowering [1]. "
        "Irrigate fields immediately regardless of soil moisture."
    )
    ver = verify_agriculture_claims(text, [s1, s2], crop="Paddy", growth_stage="flowering")
    statuses = [v.status for v in ver]
    assert "Supported" in statuses
    assert statuses.count("Unsupported") >= 2

    # Crop matches but growth stage absent -> Partially Supported
    no_stage = assess_agri_source(
        SearchResultItem(
            "ICAR Paddy General Guide",
            "https://icar.org.in/paddy-general",
            "Paddy requires careful irrigation and drainage management to avoid moisture stress.",
            "icar.org.in",
        ),
        question="paddy flowering irrigation",
        crop="Paddy",
        growth_stage="flowering",
    )
    part_ver = verify_agriculture_claims(
        "Manage paddy irrigation and drainage carefully to avoid moisture stress [1].",
        [no_stage],
        crop="Paddy",
        growth_stage="flowering",
    )
    assert part_ver[0].status == "Partially Supported"

    # Conflicting source values (2 cm vs 5 cm)
    conflict_s2 = assess_agri_source(
        SearchResultItem(
            "TNAU Rice Water Depth",
            "https://agritech.tnau.ac.in/rice-depth",
            "Maintain 5 cm standing water during rice flowering stage.",
            "agritech.tnau.ac.in",
        ),
        question="paddy flowering irrigation",
        crop="Paddy",
        growth_stage="flowering",
    )
    conf_ver = verify_agriculture_claims(
        "Maintain 2 cm standing water during paddy flowering stage [1].",
        [s1, conflict_s2],
        crop="Paddy",
        growth_stage="flowering",
    )
    assert conf_ver[0].status == "Conflicting"


def test_bilingual_consistency_and_weather_staleness() -> None:
    warnings = check_bilingual_consistency(
        "Maintain 2 cm standing water [1].",
        "నీటి లోతును 5 cm నిర్వహించండి మరియు 10 days వేచి ఉండండి [1].",
    )
    assert len(warnings) == 2
    assert any("5" in w and "10" in w for w in warnings)
    assert any("2" in w for w in warnings)

    assert check_bilingual_consistency(
        "Maintain 2 cm standing water [1].",
        "పూత దశలో 2 cm నిలబడే నీటిని నిర్వహించండి [1].",
    ) == []

    stale_ts = (datetime.now(timezone.utc) - timedelta(hours=5)).isoformat()
    fresh_ts = (datetime.now(timezone.utc) - timedelta(minutes=20)).isoformat()
    assert check_weather_staleness(stale_ts) is True
    assert check_weather_staleness(fresh_ts) is False
    assert is_irrigation_query("When should I irrigate paddy during flowering?") is True


async def test_ask_agriculture_missing_evidence_and_stale_weather() -> None:
    stale_ts = (datetime.now(timezone.utc) - timedelta(hours=6)).isoformat()
    llm_text = (
        "SECTION 1: SIMPLE ENGLISH\n"
        "Maintain 5 cm standing water every 3 days during paddy flowering.\n\n"
        "SECTION 2: SIMPLE TELUGU\n"
        "వరి పూత దశలో ప్రతి 4 days కి 7 cm నీటిని ఉంచండి."
    )
    ans = await ask_agriculture(
        question="Should I irrigate paddy during flowering given cloudy weather?",
        language_preference="both",
        crop="Paddy",
        location="Hyderabad",
        growth_stage="flowering",
        llm_provider=_StubAgriLLM(llm_text),
        search_provider=_StaticSearch(
            [
                SearchResultItem(
                    "Random Blog",
                    "https://quora.com/paddy-tips",
                    "Water paddy every 3 days.",
                    "quora.com",
                )
            ]
        ),
        weather_provider=_StaleWeather(stale_ts, fail_forecast=True),
    )
    assert ans.irrigation_detected is True
    assert ans.weather_stale is True
    assert ans.rainfall_forecast_summary is None
    assert len(ans.accepted_assessments) == 0
    assert len(ans.rejected_assessments) == 1
    assert any("freshness" in u for u in ans.unavailable_integrations)
    assert any("rainfall_forecast" in u for u in ans.unavailable_integrations)
    assert len(ans.claim_verifications) >= 1
    assert all(c.status == "Unsupported" for c in ans.claim_verifications)
    assert len(ans.bilingual_warnings) >= 1
    assert len(ans.missing_field_info) >= 1
