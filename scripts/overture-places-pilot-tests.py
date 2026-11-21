"""Hermetic checks for the bounded Overture pilot; no network or CRM access."""

import contextlib
import importlib.util
import io
import json
import sys
import types
from pathlib import Path
from unittest.mock import patch


stub = types.ModuleType("overturemaps")
stub.record_batch_reader = lambda *args, **kwargs: None
with patch.dict(sys.modules, {"overturemaps": stub}):
    path = Path(__file__).with_name("overture-places-pilot.py")
    spec = importlib.util.spec_from_file_location("overture_pilot", path)
    pilot = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(pilot)


def place(place_id, category="mobile_phone_repair", confidence=0.9):
    return {
        "id": place_id,
        "names": {"primary": f"Repair {place_id}"},
        "addresses": [{"country": "GB", "locality": "London"}],
        "taxonomy": {"primary": category},
        "confidence": confidence,
        "websites": [f"https://{place_id}.example"],
        "sources": [{"dataset": "test", "license": "CDLA-Permissive-2.0"}],
    }


assert pilot.eligible_place(place("one"), "GB")
assert not pilot.eligible_place(place("low", confidence=0.5), "GB")
assert not pilot.eligible_place(place("restaurant", category="restaurant"), "GB")
assert not pilot.eligible_place(place("one"), "DE")


class Batch:
    def to_pylist(self):
        return [place("one"), place("two"), place("three"), place("low", confidence=0.5)]


pilot.record_batch_reader = lambda *args, **kwargs: [Batch()]
output = io.StringIO()
with patch.object(sys, "argv", [str(path), "--area", "london", "--limit", "1"]):
    with contextlib.redirect_stdout(output):
        pilot.main()
result = json.loads(output.getvalue())
assert result["eligible_count"] == 3
assert result["sample_size"] == 1
assert result["with_source_records"] == 3
assert result["below_confidence_threshold"] == 1
print("Overture bounded pilot checks passed")
