import pytest
from app.geo.coordinates import wgs84_to_gcj02


def test_known_beijing_reference() -> None:
    lon,lat=wgs84_to_gcj02(116.397128,39.916527)
    assert lon==pytest.approx(116.403372494,abs=1e-8)
    assert lat==pytest.approx(39.917930749,abs=1e-8)


@pytest.mark.parametrize('point',[(-74.006,40.7128),(0,0),(151.2093,-33.8688)])
def test_outside_conventional_china_bounds_unchanged(point) -> None:
    assert wgs84_to_gcj02(*point)==point


@pytest.mark.parametrize('point',[(181,30),(120,91),(float('nan'),30),(120,float('inf'))])
def test_invalid_coordinates_rejected(point) -> None:
    with pytest.raises(ValueError):wgs84_to_gcj02(*point)
