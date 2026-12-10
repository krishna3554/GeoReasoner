"""Georeferencing regressions use generated rasters, never operational fixtures."""
import io
import numpy as np
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from PIL import Image
from rasterio.io import MemoryFile
from rasterio.transform import from_bounds
from rasterio.warp import transform_bounds

from app.imagery import load_image_pair, prepare_image_pair
from app.main import app


def geotiff(bounds=(-122.72, 38.44, -122.718, 38.442), crs="EPSG:4326", size=32, dtype="uint8"):
    with MemoryFile() as memory:
        with memory.open(driver="GTiff", width=size, height=size, count=3, dtype=dtype,
                         crs=crs, transform=from_bounds(*bounds, size, size), photometric="RGB") as dataset:
            dataset.write(np.full((3, size, size), 120, dtype=dtype))
        return memory.read()


def test_projected_geotiff_is_aligned_in_wgs84_with_browser_previews():
    bounds = (-122.72, 38.44, -122.718, 38.442)
    data = geotiff(transform_bounds("EPSG:4326", "EPSG:32610", *bounds), "EPSG:32610")
    pair = load_image_pair(data, data)
    assert pair.metadata["georeferencing_source"] == "geotiff"
    assert pair.metadata["target_crs"] == "EPSG:4326"
    assert pair.bounds == pytest.approx(bounds, abs=0.00001)
    assert pair.pre.size == pair.post.size
    assert pair.previews["pre_preview_png"]


def test_different_dates_can_have_different_resolution_for_same_footprint():
    pair = load_image_pair(geotiff(size=32), geotiff(size=64))
    assert pair.pre.size == pair.post.size


@pytest.mark.parametrize("other,explicit", [
    (geotiff(bounds=(-120, 38.44, -119.998, 38.442)), None),
    (geotiff(), (-120, 38.44, -119.998, 38.442)),
    (geotiff(dtype="uint16"), None),
])
def test_conflicting_georeferencing_and_unsupported_bands_are_rejected(other, explicit):
    with pytest.raises(HTTPException) as error:
        load_image_pair(geotiff(), other, explicit)
    assert error.value.status_code == 400


def test_rgb_png_without_bounds_stays_unlocated():
    stream = io.BytesIO()
    Image.new("RGB", (32, 32)).save(stream, format="PNG")
    pair = load_image_pair(stream.getvalue(), stream.getvalue())
    assert pair.bounds is None
    assert pair.metadata["georeferenced"] is False


def test_automatic_assessment_uses_embedded_bounds(monkeypatch):
    monkeypatch.setattr("app.main.fetch_aoi_features", lambda *args, **kwargs: ([], {"geometry_source": "osm_building"}))
    monkeypatch.setattr("app.main.estimate_population_worldpop", lambda **kwargs: None)
    with TestClient(app) as client:
        response = client.post("/assess-pair", files={
            "pre_image": ("pre.tif", geotiff(), "image/tiff"),
            "post_image": ("post.tif", geotiff(), "image/tiff"),
        })
    assert response.status_code == 200, response.text
    assert response.json()["summary"]["bounds"]["min_lon"] == pytest.approx(-122.72)
    assert response.json()["summary"]["georeferenced"] is True


def test_real_xbd_pair_recovers_full_transform_from_published_controls():
    import json
    from pathlib import Path
    samples = Path(__file__).resolve().parent.parent / "sample_data"
    names = [f"midwest-flooding_00000000_{date}_disaster" for date in ("pre", "post")]
    images = [(samples / f"{name}.png").read_bytes() for name in names]
    labels = [json.loads((samples / f"{name}.json").read_text()) for name in names]
    pair = prepare_image_pair(*images, None, *labels, *(f"{name}.png" for name in names))
    assert pair.metadata["georeferencing_source"] == "xbd_label_control_points"
    assert max(item["max_residual_pixels"] for item in pair.metadata["xbd_metadata"]) < 0.01
    assert -92.36 < pair.bounds[0] < -92.35
    assert 34.79 < pair.bounds[1] < 34.80
    with pytest.raises(HTTPException, match="") as error:
        prepare_image_pair(*images, None, *labels, "different_pre.png", f"{names[1]}.png")
    assert error.value.status_code == 400
