"""Verify the generated synthetic report and every exported image against the manifest."""
import hashlib
import json
import sys
from pathlib import Path


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


report = Path(sys.argv[1])
manifest = json.loads((report / "生成记录.json").read_text(encoding="utf-8"))
html, = report.glob("*.html")
assert manifest["run_id"] == "synthetic-grid-v1" and manifest["is_test_data"]
assert manifest["parameter_counts"] == [26, 18, 48]
assert manifest["parameter_samples"] == 368 and manifest["sample_tables"] == 12
assert sha256(html) == manifest["html_sha256"]
images = report / "assets" / "print-surfaces"
snapshots = json.loads((images / "snapshots.json").read_text(encoding="utf-8"))
assert snapshots["report_sha256"] == manifest["html_sha256"]
assert len(list(images.glob("*.png"))) == len(snapshots["views"]) == manifest["curve_images"] == 30
assert snapshots["panels"] == snapshots["surfaces"] == 96
for view in snapshots["views"]:
    assert view["measured_points"] > 0
    assert view["sha256"] == sha256(images / view["image"])
print("Verified 368 parameter-sample records, 96 panels and 30 image hashes.")
