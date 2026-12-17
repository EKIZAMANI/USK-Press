"""Immutable CSV snapshots of edits to the imported catalog."""
import csv
import io
import json
from vercel.blob.errors import BlobError
from vercel.blob.sync import get_blob, put_blob, query_blobs

PREFIX = "catalog/v1/"
INITIAL = 999999999999
STRUCTURED = {"frame", "variants", "academic", "storePrice", "deleted", "added", "sheetRow"}


def latest():
    entry = next(query_blobs(prefix=PREFIX, page_size=1), None)
    return entry


def load(seed):
    entry = latest()
    if entry is None:
        return seed, INITIAL
    payload = get_blob(entry.url, access="public").body.decode("utf-8-sig")
    rows = []
    for values in csv.DictReader(io.StringIO(payload)):
        rows.append({k: json.loads(v) if k in STRUCTURED else v
                     for k, v in values.items() if v != ""})
    return rows, int(entry.pathname.split("/")[-1].split(".")[0])


def save(rows, revision):
    fields = sorted(set().union(*(r.keys() for r in rows)))
    output = io.StringIO(newline="")
    writer = csv.DictWriter(output, fieldnames=fields)
    writer.writeheader()
    for row in rows:
        writer.writerow({k: json.dumps(v, ensure_ascii=False) if k in STRUCTURED else v
                         for k, v in row.items()})
    # A decreasing filename puts the latest version first in lexical list order.
    # Concurrent writers target the same immutable path and only one succeeds.
    path = f"{PREFIX}{revision-1:012}.csv"
    put_blob(path, output.getvalue().encode("utf-8-sig"), access="public",
             content_type="text/csv", allow_overwrite=False)


def upload_cover(path, data):
    return put_blob(path, data, access="public", content_type="image/webp").url

