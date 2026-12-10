"""Read RGB image pairs and align GeoTIFF pixels on a common WGS84 grid."""
from contextlib import ExitStack
from dataclasses import dataclass
import base64
import io

import numpy as np
from fastapi import HTTPException
from PIL import Image
import rasterio
from rasterio.enums import ColorInterp, Resampling
from rasterio.io import MemoryFile
from rasterio.transform import from_bounds
from affine import Affine
from rasterio.warp import calculate_default_transform, reproject, transform_bounds
from rasterio.windows import Window, bounds as window_bounds
from shapely import wkt

from app.geo_utils import validate_bounds

MAX_PIXELS = 16_000_000
MAX_BYTES = 25 * 1024 * 1024
TIFF_HEADERS = (b"II*\x00", b"MM\x00*", b"II+\x00", b"MM\x00+")


@dataclass
class ImagePair:
    pre: Image.Image
    post: Image.Image
    bounds: tuple | None
    metadata: dict
    previews: dict


def is_tiff(data):
    return data[:4] in TIFF_HEADERS


def _check_size(width, height):
    if width < 16 or height < 16 or width * height > MAX_PIXELS:
        raise ValueError("Images must be at least 16 × 16 pixels and at most 16 megapixels. Export a smaller image tile.")


def _rgb_bands(dataset):
    bands = []
    for color in (ColorInterp.red, ColorInterp.green, ColorInterp.blue):
        if color not in dataset.colorinterp:
            raise ValueError("GeoTIFF must have labeled red, green and blue bands. Export an 8-bit RGB GeoTIFF before assessment.")
        bands.append(dataset.colorinterp.index(color) + 1)
    if any(dataset.dtypes[index - 1] != "uint8" for index in bands):
        raise ValueError("The damage model requires 8-bit RGB data. Export a calibrated RGB image from multispectral or high-bit-depth imagery first.")
    return bands


def _preview(image):
    thumbnail = image.copy()
    thumbnail.thumbnail((1200, 1200))
    stream = io.BytesIO()
    thumbnail.save(stream, format="PNG")
    return base64.b64encode(stream.getvalue()).decode("ascii")


def _xbd_geotiff(data, label, filename):
    """Recover a full-image affine from paired xBD control vertices, not building extents."""
    image = Image.open(io.BytesIO(data))
    _check_size(*image.size)
    if image.mode not in ("RGB", "RGBA"):
        raise ValueError("xBD image must be RGB.")
    metadata = label.get("metadata", {})
    if metadata.get("img_name") != filename:
        raise ValueError("xBD metadata image name must exactly match its uploaded image filename.")
    if (metadata.get("width"), metadata.get("height")) != image.size:
        raise ValueError("xBD image dimensions differ from the label metadata.")
    geographic = {f["properties"]["uid"]: f for f in label.get("features", {}).get("lng_lat", [])}
    pixels, locations = [], []
    for feature in label.get("features", {}).get("xy", []):
        match = geographic.get(feature.get("properties", {}).get("uid"))
        if not match:
            continue
        xy, geo = wkt.loads(feature["wkt"]), wkt.loads(match["wkt"])
        if xy.geom_type != "Polygon" or geo.geom_type != "Polygon":
            continue
        a, b = list(xy.exterior.coords), list(geo.exterior.coords)
        if len(a) == len(b):
            pixels.extend(a)
            locations.extend(b)
    p, q = np.asarray(pixels), np.asarray(locations)
    if len(p) < 6 or not np.isfinite(p).all() or not np.isfinite(q).all():
        raise ValueError("xBD labels have insufficient paired geographic control points.")
    if (np.ptp(p, axis=0) < np.asarray(image.size) * 0.2).any():
        raise ValueError("xBD control points cover too little of the image to validate its full transform.")
    design = np.c_[p, np.ones(len(p))]
    coefficients, _, rank, _ = np.linalg.lstsq(design, q, rcond=None)
    if rank < 3 or abs(np.linalg.det(coefficients[:2])) < 1e-15:
        raise ValueError("xBD control points do not define a valid image transform.")
    residual_pixels = (design @ coefficients - q) @ np.linalg.inv(coefficients[:2])
    max_error = float(np.linalg.norm(residual_pixels, axis=1).max())
    if max_error > 0.5:
        raise ValueError("xBD geographic controls disagree by more than half a pixel; use the source GeoTIFF instead.")
    transform = Affine(coefficients[0, 0], coefficients[1, 0], coefficients[2, 0],
                       coefficients[0, 1], coefficients[1, 1], coefficients[2, 1])
    with MemoryFile() as memory:
        with memory.open(driver="GTiff", width=image.width, height=image.height, count=3, dtype="uint8",
                         crs="EPSG:4326", transform=transform, photometric="RGB") as dataset:
            dataset.write(np.asarray(image.convert("RGB")).transpose(2, 0, 1))
        return memory.read(), {"image": filename, "control_points": len(p), "max_residual_pixels": round(max_error, 6),
                               "capture_date": metadata.get("capture_date"), "sensor": metadata.get("sensor")}


def prepare_image_pair(pre_bytes, post_bytes, explicit_bounds=None, pre_metadata=None, post_metadata=None, pre_name=None, post_name=None):
    if pre_metadata is None and post_metadata is None:
        return load_image_pair(pre_bytes, post_bytes, explicit_bounds)
    try:
        if pre_metadata is None or post_metadata is None:
            raise ValueError("Supply matching xBD JSON labels for both dates.")
        if is_tiff(pre_bytes) or is_tiff(post_bytes):
            raise ValueError("GeoTIFFs already contain their transforms; use the optional xBD labels with RGB PNG/JPEG pairs only.")
        pre_tiff, pre_info = _xbd_geotiff(pre_bytes, pre_metadata, pre_name)
        post_tiff, post_info = _xbd_geotiff(post_bytes, post_metadata, post_name)
        pair = load_image_pair(pre_tiff, post_tiff, explicit_bounds)
        pair.metadata.update({"georeferencing_source": "xbd_label_control_points", "xbd_metadata": [pre_info, post_info]})
        return pair
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"xBD metadata cannot georeference this pair: {exc}") from exc


def load_image_pair(pre_bytes, post_bytes, explicit_bounds=None):
    """Explicit PNG bounds describe an already aligned, north-up RGB image pair.

    GeoTIFFs supply their own CRS and transform; raster reprojection uses those
    transforms rather than stretching their pixel arrays across a bounding box.
    """
    try:
        if any(len(data) > MAX_BYTES for data in (pre_bytes, post_bytes)):
            raise ValueError("Each image must be at most 25 MB.")
        if is_tiff(pre_bytes) != is_tiff(post_bytes):
            raise ValueError("Use two GeoTIFFs together, or two aligned RGB PNG/JPEG images with matching bounds.")
        if not is_tiff(pre_bytes):
            images = []
            for data in (pre_bytes, post_bytes):
                image = Image.open(io.BytesIO(data))
                _check_size(*image.size)
                if image.mode not in ("RGB", "RGBA"):
                    raise ValueError("The damage model requires RGB images; convert grayscale or multispectral data before uploading.")
                images.append(image.convert("RGB"))
            if images[0].size != images[1].size:
                raise ValueError("Pre/post images must have matching dimensions and be spatially aligned.")
            return ImagePair(*images, explicit_bounds, {"georeferenced": explicit_bounds is not None, "georeferencing_source": "supplied_bounds" if explicit_bounds else "none"}, {})

        with ExitStack() as stack:
            datasets = [stack.enter_context(stack.enter_context(MemoryFile(data)).open()) for data in (pre_bytes, post_bytes)]
            bounds = []
            bands = []
            for dataset in datasets:
                _check_size(dataset.width, dataset.height)
                if not dataset.crs or dataset.transform.is_identity:
                    raise ValueError("GeoTIFF is missing a coordinate reference system or geographic transform.")
                if dataset.rpcs or dataset.gcps[0]:
                    raise ValueError("Export an orthorectified GeoTIFF with an affine transform before assessment.")
                bands.append(_rgb_bands(dataset))
                bounds.append(validate_bounds(*transform_bounds(dataset.crs, "EPSG:4326", *dataset.bounds, densify_pts=21)))

            pre = datasets[0]
            left, bottom, right, top = bounds[0]
            tolerance = max((right - left) / pre.width, (top - bottom) / pre.height) * 2
            if not np.allclose(bounds[0], bounds[1], atol=tolerance, rtol=0):
                raise ValueError("Pre/post GeoTIFF footprints differ. Export both dates for the same geographic extent.")
            if explicit_bounds and not np.allclose(explicit_bounds, bounds[0], atol=tolerance, rtol=0):
                raise ValueError("Entered bounds conflict with the GeoTIFF metadata. Clear the manual bounds to use the embedded location.")

            _, width, height = calculate_default_transform(pre.crs, "EPSG:4326", pre.width, pre.height, *pre.bounds)
            _check_size(width, height)
            target_transform = from_bounds(left, bottom, right, top, width, height)
            arrays, masks = [], []
            for dataset, indexes in zip(datasets, bands):
                rgb = np.zeros((3, height, width), dtype=np.uint8)
                for output, index in zip(rgb, indexes):
                    reproject(rasterio.band(dataset, index), output, src_transform=dataset.transform, src_crs=dataset.crs,
                              dst_transform=target_transform, dst_crs="EPSG:4326", resampling=Resampling.bilinear)
                mask = np.zeros((height, width), dtype=np.uint8)
                reproject(dataset.dataset_mask(), mask, src_transform=dataset.transform, src_crs=dataset.crs,
                          dst_transform=target_transform, dst_crs="EPSG:4326", resampling=Resampling.nearest)
                arrays.append(rgb)
                masks.append(mask)
            valid = (masks[0] > 0) & (masks[1] > 0)
            source_valid_fraction = float(valid.mean())
            source_bounds = bounds[0]
            cropped = False
            if not valid.all():
                # Rotation creates uncovered corner wedges. Find an interior rectangle
                # shared by both dates; never feed blank border pixels to the model.
                row_left = np.argmax(valid, axis=1)
                row_right = width - np.argmax(valid[:, ::-1], axis=1)
                best = None
                for margin in range(min(height // 4, 256) + 1):
                    y0, y1 = margin, height - margin
                    if not valid[y0:y1].any(axis=1).all():
                        continue
                    x0, x1 = int(row_left[y0:y1].max()), int(row_right[y0:y1].min())
                    area = max(0, x1 - x0) * (y1 - y0)
                    if best is None or area > best[0]:
                        best = (area, x0, y0, x1, y1)
                if best is None or best[0] < width * height * 0.75:
                    raise ValueError("Too little shared image coverage. Export a fully covered common RGB tile.")
                _, x0, y0, x1, y1 = best
                if not valid[y0:y1, x0:x1].all():
                    raise ValueError("The shared image area contains missing pixels. Export a tile with complete RGB coverage.")
                arrays = [array[:, y0:y1, x0:x1] for array in arrays]
                left, bottom, right, top = window_bounds(Window(x0, y0, x1 - x0, y1 - y0), target_transform)
                width, height = x1 - x0, y1 - y0
                _check_size(width, height)
                cropped = True
            images = [Image.fromarray(array.transpose(1, 2, 0)) for array in arrays]
            metadata = {"georeferenced": True, "georeferencing_source": "geotiff", "target_crs": "EPSG:4326",
                        "source_crs": [str(dataset.crs) for dataset in datasets], "aligned_dimensions": [width, height],
                        "alignment": "Both rasters reprojected to the pre-image WGS84 grid; visual co-registration still requires review.",
                        "source_bounds": list(source_bounds), "cropped_to_common_coverage": cropped,
                        "source_valid_pixel_fraction": round(source_valid_fraction, 6), "valid_pixel_fraction": 1.0}
            return ImagePair(*images, (left, bottom, right, top), metadata, {"pre_preview_png": _preview(images[0]), "post_preview_png": _preview(images[1])})
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Image pair cannot be assessed: {exc}") from exc
