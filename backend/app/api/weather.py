"""Live Weather API endpoints (/api/v1/weather)."""

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.config import Settings, get_settings
from app.schemas.weather import (
    CoordinatesResponse,
    CurrentWeatherResponse,
    DailyForecastItemResponse,
    ForecastItemResponse,
    WeatherForecastResponse,
    WeatherStatusResponse,
)
from app.security.rate_limit import rate_limit_dependency
from app.services.weather.providers import (
    WeatherCityNotFoundError,
    WeatherNotConfiguredError,
    WeatherProvider,
    WeatherRequestError,
    WeatherTimeoutError,
    build_weather_provider,
    get_weather_status,
)

router = APIRouter(
    prefix="/weather",
    tags=["Weather"],
    dependencies=[Depends(rate_limit_dependency("api"))],
)


def get_weather_provider(settings: Settings = Depends(get_settings)) -> WeatherProvider:
    try:
        return build_weather_provider(settings)
    except WeatherNotConfiguredError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc


@router.get("/status", response_model=WeatherStatusResponse)
async def weather_status(settings: Settings = Depends(get_settings)) -> WeatherStatusResponse:
    """Return non-sensitive weather provider configuration flags."""
    return WeatherStatusResponse(**get_weather_status(settings))


def _unconfigured_detail(provider: WeatherProvider) -> str:
    if provider.provider_name == "openweathermap":
        return "WEATHER_API_KEY is not configured for OpenWeatherMap in backend/.env."
    return f"Weather provider '{provider.provider_name}' is not configured in backend/.env."


@router.get("/current", response_model=CurrentWeatherResponse)
async def weather_current(
    city: str = Query(..., min_length=2, max_length=100, description="City or district name"),
    units: Literal["metric", "imperial"] | None = Query(default=None),
    settings: Settings = Depends(get_settings),
    provider: WeatherProvider = Depends(get_weather_provider),
) -> CurrentWeatherResponse:
    """Fetch live current weather conditions for a city."""
    if not provider.is_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=_unconfigured_detail(provider),
        )

    effective_units = units or settings.weather_units
    try:
        data = await provider.get_current(city, units=effective_units)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    except WeatherCityNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except WeatherNotConfiguredError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    except WeatherTimeoutError as exc:
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail=str(exc),
        ) from exc
    except WeatherRequestError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc

    return CurrentWeatherResponse(
        city=data.city,
        country=data.country,
        coordinates=(
            CoordinatesResponse(lat=data.coordinates.lat, lon=data.coordinates.lon)
            if data.coordinates
            else None
        ),
        temperature=data.temperature,
        feels_like=data.feels_like,
        humidity=data.humidity,
        pressure=data.pressure,
        wind_speed=data.wind_speed,
        weather_condition=data.weather_condition,
        description=data.description,
        observation_timestamp=data.observation_timestamp,
        units=data.units,
        provider=data.provider,
        timezone=data.timezone,
        timezone_offset_seconds=data.timezone_offset_seconds,
    )


@router.get("/forecast", response_model=WeatherForecastResponse)
async def weather_forecast(
    city: str = Query(..., min_length=2, max_length=100, description="City or district name"),
    units: Literal["metric", "imperial"] | None = Query(default=None),
    settings: Settings = Depends(get_settings),
    provider: WeatherProvider = Depends(get_weather_provider),
) -> WeatherForecastResponse:
    """Fetch provider-supported forecast entries (Open-Meteo hourly + 7-day daily by default)."""
    if not provider.is_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=_unconfigured_detail(provider),
        )

    effective_units = units or settings.weather_units
    try:
        data = await provider.get_forecast(city, units=effective_units)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    except WeatherCityNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except WeatherNotConfiguredError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    except WeatherTimeoutError as exc:
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail=str(exc),
        ) from exc
    except WeatherRequestError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc

    return WeatherForecastResponse(
        city=data.city,
        country=data.country,
        coordinates=(
            CoordinatesResponse(lat=data.coordinates.lat, lon=data.coordinates.lon)
            if data.coordinates
            else None
        ),
        timezone_offset_seconds=data.timezone_offset_seconds,
        timezone=data.timezone,
        units=data.units,
        provider=data.provider,
        forecast_interval=data.forecast_interval,
        forecast_horizon=data.forecast_horizon,
        items=[
            ForecastItemResponse(
                timestamp=item.timestamp,
                temperature=item.temperature,
                feels_like=item.feels_like,
                humidity=item.humidity,
                wind_speed=item.wind_speed,
                condition=item.condition,
                description=item.description,
                precipitation_probability=item.precipitation_probability,
            )
            for item in data.items
        ],
        daily_items=[
            DailyForecastItemResponse(
                date=day.date,
                temperature_max=day.temperature_max,
                temperature_min=day.temperature_min,
                precipitation_probability_max=day.precipitation_probability_max,
                wind_speed_max=day.wind_speed_max,
                condition=day.condition,
                description=day.description,
            )
            for day in data.daily_items
        ],
    )
