import json
import sys
from pathlib import Path

from jsonschema import Draft202012Validator, FormatChecker


ROOT = Path(__file__).resolve().parents[1]
SCHEMA_PATH = ROOT / "schema" / "entry.schema.json"
METADATA_DIR = ROOT / "metadata" / "entries"
EXAMPLES_DIR = ROOT / "examples" / "entries"
OUTPUT_PATH = ROOT / "metadata" / "index.json"


def load_schema():
    try:
        with SCHEMA_PATH.open("r", encoding="utf-8") as handle:
            schema = json.load(handle)
        Draft202012Validator.check_schema(schema)
        return Draft202012Validator(
            schema,
            format_checker=FormatChecker()
        )
    except Exception as exc:
        print(f"SCHEMA ERROR: {exc}", file=sys.stderr)
        raise


def validate_folder(folder, expected_example, seen_ids, errors, validator):
    records = []

    if not folder.exists():
        return records

    for path in sorted(folder.glob("*.json")):
        try:
            with path.open("r", encoding="utf-8") as handle:
                record = json.load(handle)
        except json.JSONDecodeError as exc:
            errors.append(
                f"{path.relative_to(ROOT)}: invalid JSON "
                f"at line {exc.lineno}, column {exc.colno}: {exc.msg}"
            )
            continue
        except OSError as exc:
            errors.append(f"{path.relative_to(ROOT)}: cannot read file: {exc}")
            continue

        if not isinstance(record, dict):
            errors.append(
                f"{path.relative_to(ROOT)}: each JSON file must contain an object"
            )
            continue

        validation_errors = sorted(
            validator.iter_errors(record),
            key=lambda err: (list(err.path), err.message)
        )

        if validation_errors:
            for err in validation_errors:
                location = ".".join(str(part) for part in err.path) or "<root>"
                errors.append(
                    f"{path.relative_to(ROOT)} [{location}]: {err.message}"
                )
            continue

        if record["is_example"] is not expected_example:
            expected = "true" if expected_example else "false"
            errors.append(
                f"{path.relative_to(ROOT)}: is_example must be {expected}"
            )
            continue

        if path.stem != record["id"]:
            errors.append(
                f"{path.relative_to(ROOT)}: filename must match ID "
                f"({record['id']}.json)"
            )
            continue

        record_id = record["id"]
        if record_id in seen_ids:
            errors.append(
                f"{path.relative_to(ROOT)}: duplicate archive ID {record_id}"
            )
            continue

        seen_ids.add(record_id)
        records.append(record)

    return records


try:
    validator = load_schema()
except Exception:
    sys.exit(1)


errors = []
seen_ids = set()

production_records = validate_folder(
    METADATA_DIR,
    expected_example=False,
    seen_ids=seen_ids,
    errors=errors,
    validator=validator
)

example_records = validate_folder(
    EXAMPLES_DIR,
    expected_example=True,
    seen_ids=seen_ids,
    errors=errors,
    validator=validator
)

if errors:
    print("\nVALIDATION FAILED\n")
    for error in errors:
        print(f"- {error}")
    sys.exit(1)


verified_records = [
    record
    for record in production_records
    if record["verification_status"] == "verified"
    and record["is_example"] is False
]


def build_search_text(record):
    parts = [
        record.get("id", ""),
        record.get("title", ""),
        str(record.get("year") or ""),
        record.get("format", ""),
        record.get("origin_type", ""),
        record.get("synopsis") or "",
        record.get("notes", "")
    ]

    parts.extend(record.get("tags", []))

    for credit in record.get("credits", []):
        parts.extend([
            credit.get("name", ""),
            credit.get("role", ""),
            credit.get("organization") or ""
        ])

    return " ".join(
        str(part).strip()
        for part in parts
        if part is not None and str(part).strip()
    ).casefold()


index_records = []

for record in verified_records:
    indexed_record = dict(record)
    indexed_record["search_text"] = build_search_text(record)
    index_records.append(indexed_record)

index_records.sort(
    key=lambda item: (item["title"].casefold(), item["id"])
)

index_data = {
    "schema_version": 1,
    "source": "metadata/entries/",
    "policy": "Only verified non-example production records are included.",
    "record_count": len(index_records),
    "excluded_unverified_count": (
        len(production_records) - len(index_records)
    ),
    "example_records_ignored": len(example_records),
    "records": index_records
}

OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)

with OUTPUT_PATH.open("w", encoding="utf-8", newline="\n") as handle:
    json.dump(index_data, handle, ensure_ascii=False, indent=2)
    handle.write("\n")

print("\nARCHIVE BUILD SUCCESSFUL")
print(f"Validated production records: {len(production_records)}")
print(f"Verified records indexed: {len(index_records)}")
print(
    "Unverified / needs-review records excluded: "
    f"{index_data['excluded_unverified_count']}"
)
print(f"Dummy example records ignored: {len(example_records)}")
print(f"Output: {OUTPUT_PATH.relative_to(ROOT)}")
