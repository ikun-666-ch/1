"""Convert at the display/API boundary only; graph data stays WGS84."""
from math import cos, isfinite, pi, sin, sqrt


def _latitude_delta(x: float, y: float) -> float:
    value = -100 + 2*x + 3*y + 0.2*y*y + 0.1*x*y + 0.2*sqrt(abs(x))
    value += (20*sin(6*x*pi) + 20*sin(2*x*pi))*2/3
    value += (20*sin(y*pi) + 40*sin(y*pi/3))*2/3
    return value + (160*sin(y*pi/12) + 320*sin(y*pi/30))*2/3


def _longitude_delta(x: float, y: float) -> float:
    value = 300 + x + 2*y + 0.1*x*x + 0.1*x*y + 0.1*sqrt(abs(x))
    value += (20*sin(6*x*pi) + 20*sin(2*x*pi))*2/3
    value += (20*sin(x*pi) + 40*sin(x*pi/3))*2/3
    return value + (150*sin(x*pi/12) + 300*sin(x*pi/30))*2/3


def wgs84_to_gcj02(longitude: float, latitude: float) -> tuple[float, float]:
    """Return (longitude, latitude). Outside the conventional China bound, unchanged.

    This conventional display approximation does not define legal borders or
    survey-grade accuracy. Latitude/longitude order is never inferred.
    """
    if not all(isfinite(v) for v in (longitude, latitude)):
        raise ValueError("Coordinates must be finite")
    if not (-180 <= longitude <= 180 and -90 <= latitude <= 90):
        raise ValueError("Invalid WGS84 coordinate")
    if not (72.004 <= longitude <= 137.8347 and 0.8293 <= latitude <= 55.8271):
        return longitude, latitude
    a, eccentricity = 6378245.0, 0.00669342162296594323
    rad_lat = latitude / 180 * pi
    magic = 1 - eccentricity * sin(rad_lat)**2
    dlat = _latitude_delta(longitude-105, latitude-35) * 180 / ((a*(1-eccentricity)/(magic*sqrt(magic)))*pi)
    dlon = _longitude_delta(longitude-105, latitude-35) * 180 / ((a/sqrt(magic))*cos(rad_lat)*pi)
    return longitude + dlon, latitude + dlat
