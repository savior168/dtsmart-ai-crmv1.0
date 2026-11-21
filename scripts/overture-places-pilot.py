"""Read-only, bounded Overture Places quality pilot for London and Berlin.

Install the official overturemaps Python package into an E: temporary directory.
No CRM, Google API, or other paid service is called by this script.
"""

import argparse
import json
import re
import unicodedata
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

from overturemaps import record_batch_reader


RELEASE = "2026-11-18.0"
# Deliberately small city-centre samples, not nationwide exports.
AREAS = {
    "london": ("GB", -0.14, 51.49, -0.10, 51.52),
    "berlin": ("DE", 13.37, 52.50, 13.43, 52.53),
}
TARGET_CATEGORIES = frozenset({
    "it_service_and_computer_repair",
    "mobile_phone_repair",
    "computer_wholesaler",
    "mobile_phone_store",
    "computer_store",
})


def eligible_place(place, country, categories=TARGET_CATEGORIES):
    name = (place.get("names") or {}).get("primary")
    taxonomy = place.get("taxonomy") or {}
    category = taxonomy.get("primary") or ""
    addresses = place.get("addresses") or []
    return (bool(name) and any(address and address.get("country") == country for address in addresses)
            and (place.get("confidence") or 0) >= 0.85
            and category in categories)


def website_domain(place):
    website = next(iter(place.get("websites") or []), "")
    if not isinstance(website, str):
        return ""
    parsed = urlsplit(website if "://" in website else f"https://{website}")
    return (parsed.hostname or "").lower().removeprefix("www.")


def name_city_key(place):
    name = (place.get("names") or {}).get("primary") or ""
    address = next(iter(place.get("addresses") or []), {}) or {}
    city = address.get("locality") or ""
    normalized = unicodedata.normalize("NFKC", f"{name}|{city}").casefold()
    return re.sub(r"\W+", "", normalized)


def save_candidates(area, country, places):
    output_dir = Path(__file__).resolve().parents[1] / ".tmp" / "overture-pilot"
    output_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    output_path = output_dir / f"{area}-{RELEASE}-{stamp}.jsonl"
    with output_path.open("x", encoding="utf-8") as output:
        for place in places:
            address = next((value for value in place.get("addresses") or [] if value and value.get("country") == country), {})
            output.write(json.dumps({
                "source_channel": "OVERTURE_PLACES",
                "source_id": place.get("id"),
                "source_release": RELEASE,
                "source_attribution": "Overture Maps Foundation, overturemaps.org",
                "source_records": place.get("sources") or [],
                "company_name": (place.get("names") or {}).get("primary"),
                "country": address.get("country"),
                "city": address.get("locality"),
                "address": address.get("freeform"),
                "website": next(iter(place.get("websites") or []), None),
                "phone": next(iter(place.get("phones") or []), None),
                "category": (place.get("taxonomy") or {}).get("primary"),
                "confidence": place.get("confidence"),
            }, ensure_ascii=False) + "\n")
    return output_path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--area", choices=AREAS, help="Predefined small-area pilot")
    parser.add_argument("--country", help="ISO 3166-1 alpha-2 code for a custom area")
    parser.add_argument("--bbox", nargs=4, type=float, metavar=("WEST", "SOUTH", "EAST", "NORTH"))
    parser.add_argument("--category", action="append", dest="categories", help="Exact Overture taxonomy category; repeat for multiple categories")
    parser.add_argument("--limit", type=int, default=200)
    parser.add_argument("--save", action="store_true", help="Save candidates under this E: repository's ignored .tmp directory")
    args = parser.parse_args()
    if not 1 <= args.limit <= 500:
        parser.error("--limit must be between 1 and 500")
    if args.area and (args.country or args.bbox):
        parser.error("--area cannot be combined with --country or --bbox")
    if args.area:
        area = args.area
        country, west, south, east, north = AREAS[area]
    elif args.country and args.bbox:
        country = args.country.upper()
        if len(country) != 2 or not country.isascii() or not country.isalpha():
            parser.error("--country must be a two-letter ISO code")
        west, south, east, north = args.bbox
        if not (-180 <= west < east <= 180 and -90 <= south < north <= 90):
            parser.error("--bbox must contain valid west, south, east, north coordinates")
        if (east - west) * (north - south) > 0.01:
            parser.error("--bbox is too large for a bounded pilot; split the area into smaller tiles")
        area = f"{country.lower()}-custom"
    else:
        parser.error("choose --area or provide both --country and --bbox")
    categories = frozenset(args.categories or TARGET_CATEGORIES)
    if len(categories) > 20 or any(not re.fullmatch(r"[a-z][a-z0-9_]{1,79}", value) for value in categories):
        parser.error("use at most 20 exact Overture taxonomy categories")
    reader = record_batch_reader(
        "place", bbox=(west, south, east, north), release=RELEASE,
        connect_timeout=10, request_timeout=20, stac=False,
    )
    if reader is None:
        raise RuntimeError("Overture did not return a Places reader for this release")

    scanned = 0
    target_category_records = 0
    below_confidence_threshold = 0
    eligible_count = 0
    with_website = 0
    with_phone = 0
    with_source_records = 0
    category_counts = Counter()
    domain_counts = Counter()
    identity_counts = Counter()
    matches = []
    for batch in reader:
        for place in batch.to_pylist():
            scanned += 1
            if scanned > 100000:
                raise RuntimeError("Area returned too many places; narrow the bounding box")
            if (place.get("taxonomy") or {}).get("primary") in categories:
                target_category_records += 1
                if (place.get("confidence") or 0) < 0.85:
                    below_confidence_threshold += 1
            if eligible_place(place, country, categories):
                eligible_count += 1
                category_counts[(place.get("taxonomy") or {}).get("primary") or "unknown"] += 1
                with_website += bool(place.get("websites"))
                with_phone += bool(place.get("phones"))
                with_source_records += bool(place.get("sources"))
                if domain := website_domain(place):
                    domain_counts[domain] += 1
                identity_counts[name_city_key(place)] += 1
                if len(matches) < args.limit:
                    matches.append(place)

    saved_path = save_candidates(area, country, matches) if args.save else None
    print(json.dumps({
        "release": RELEASE,
        "area": area,
        "country": country,
        "scanned": scanned,
        "target_category_records": target_category_records,
        "below_confidence_threshold": below_confidence_threshold,
        "eligible_count": eligible_count,
        "sample_size": len(matches),
        "with_website": with_website,
        "with_phone": with_phone,
        "with_source_records": with_source_records,
        "distinct_website_domains": len(domain_counts),
        "repeated_website_domains": sum(count - 1 for count in domain_counts.values() if count > 1),
        "repeated_name_city": sum(count - 1 for count in identity_counts.values() if count > 1),
        "saved_path": str(saved_path) if saved_path else None,
        "categories": category_counts,
        "examples": [{
            "id": place.get("id"),
            "name": (place.get("names") or {}).get("primary"),
            "category": (place.get("taxonomy") or {}).get("primary"),
        } for place in matches[:10]],
    }, ensure_ascii=True, indent=2))


if __name__ == "__main__":
    main()
