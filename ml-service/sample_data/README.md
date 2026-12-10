# Sample damage-analysis images

## Real xBD / xView2 satellite pairs (1024x1024 RGB PNG)

All real satellite image pairs below come from the public xBD (xView2) benchmark
via public mirrors, licensed under **CC BY-NC-SA 4.0** (retain attribution and
use for non-commercial testing/research):

- **Earthquake (`mexico-earthquake_00000005` & `00000006`)**
  - `mexico-earthquake_00000005_pre_disaster.png` / `_post_disaster.png` (284 buildings)
  - `mexico-earthquake_00000006_pre_disaster.png` / `_post_disaster.png` (603 buildings; includes minor damage)
  - Source: [DisasterIQ demo images](https://github.com/DarkNem4377/DisasterIQ/tree/main/data/demo/images)
- **Flood (`midwest-flooding_00000000`, `00000004` & `00000008`)**
  - `midwest-flooding_00000000_pre_disaster.png` / `_post_disaster.png` (5 destroyed structures)
  - `midwest-flooding_00000004_pre_disaster.png` / `_post_disaster.png` (89 buildings)
  - `midwest-flooding_00000008_pre_disaster.png` / `_post_disaster.png` (12 structures; 10 destroyed)
  - Source: [DisasterIQ demo images](https://github.com/DarkNem4377/DisasterIQ/tree/main/data/demo/images)
- **Wildfire / Fire (`santa-rosa-wildfire_00000007`)**
  - `santa-rosa-wildfire_00000007_pre_disaster.png` / `_post_disaster.png` (123 buildings; 73 destroyed, 2 major damage)
  - Source: [aryananand/xBD (Hugging Face)](https://huggingface.co/datasets/aryananand/xBD/tree/main/train/images)
- **Cyclone / Hurricane (`hurricane-michael_00000018`)**
  - `hurricane-michael_00000018_pre_disaster.png` / `_post_disaster.png` (104 buildings; 3 destroyed, 2 major damage, 31 minor damage)
  - Source: [ziruihan/xbd_test (Hugging Face)](https://huggingface.co/datasets/ziruihan/xbd_test/tree/main/test/images)

## Mapping the US flood sample

The matching `midwest-flooding_00000000_pre_disaster.json` and
`midwest-flooding_00000000_post_disaster.json` files are original xBD metadata
from [the same public mirror](https://github.com/DarkNem4377/DisasterIQ/tree/main/data/demo/labels).
Upload them under **Have matching xBD label JSON files?** for the corresponding
PNG pair. Their paired pixel/geographic vertices recover the image transform;
the application checks filenames, dimensions, control coverage and residuals.
No city coordinates or building bounding boxes are used as the image bounds.

After saving the assessment, open **Disaster Map → Assessment image**, select
the saved tile, and switch **Pre-disaster / Post-disaster**. The opacity slider
and damage layer checkbox let you compare the actual imagery with model cells.

## Synthetic smoke tests

The `flood_*` and `fire_*` files (`256x256`) are synthetic fixtures only.
