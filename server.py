"""Local USK Press catalog. Only public assets are served."""
import base64
import binascii
import io
import json
import os
from PIL import Image, ImageOps
import re
import secrets
import time
import threading
import unicodedata
import webbrowser
from pathlib import Path

from flask import Flask, send_file, abort, jsonify, request, send_from_directory
from werkzeug.security import check_password_hash
from werkzeug.serving import make_server

ROOT = Path(__file__).resolve().parent
HOST = "127.0.0.1"
PORT = 8765
ORIGIN = f"http://{HOST}:{PORT}"
PUBLIC = {"index.html", "app.js", "admin.js", "style.css", "dm-sans.woff2",
          "usk-press-logo.png", "koleksi.png", "katalog.js", "tambahan.js"}
# A fresh clone enables admin login once its operator supplies a hash.
credential_file = ROOT / ".admin-hash"
CREDENTIAL = os.environ.get("USK_ADMIN_HASH") or (
    credential_file.read_text(encoding="ascii").strip() if credential_file.is_file() else ""
)
CLOUD = os.environ.get("VERCEL") == "1"
if CLOUD:
    from itsdangerous import URLSafeTimedSerializer, BadSignature
    import cloud_store
COOKIE = "usk_admin"
LIFETIME = 1800
state_lock = threading.Lock()
sessions = {}
failures = []
app = Flask(__name__, static_folder=None)
MAX_COVER = (3 if CLOUD else 5) * 1024 * 1024
app.config["MAX_CONTENT_LENGTH"] = 7 * 1024 * 1024


@app.errorhandler(413)
def too_large(error):
    return jsonify(error="Berkas terlalu besar. Maksimal 5 MB untuk sampul."), 413


def changes_snapshot():
    seed = read_records("tambahan.js")
    if CLOUD and os.environ.get("BLOB_READ_WRITE_TOKEN"):
        return cloud_store.load(seed)
    return seed, None


def read_records(name):
    script = (ROOT / name).read_text(encoding="utf-8-sig")
    return json.loads(script.split("=", 1)[1].strip().rstrip(";"))


originals = {row["id"]: row for row in read_records("katalog.js")}
books = [row for row in originals.values() if row["kind"] == "Buku"]
categories = {row["category"] for row in books}


@app.before_request
def serialize_api():
    if request.path.startswith("/api/") and request.path != "/api/pdf":
        state_lock.acquire()
        request.environ["usk.locked"] = True


@app.teardown_request
def release_api(error):
    if request.environ.pop("usk.locked", False):
        state_lock.release()


@app.before_request
def check_host():
    if not CLOUD and request.host != f"{HOST}:{PORT}":
        abort(403)
    if request.method == "POST":
        if request.path not in ("/api/books", "/api/books/update", "/api/pdf") and (request.content_length or 0) > 65536:
            abort(413)
        if request.headers.get("Origin") != ("https://" + request.host if CLOUD else ORIGIN) or not request.is_json:
            abort(403)


@app.after_request
def protect(response):
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    if request.path.startswith("/api/") or request.path == "/tambahan.js":
        response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/")
@app.get("/<path:name>")
def public(name="index.html"):
    if name not in PUBLIC and not re.fullmatch(r"sampul/[\w-]+\.(jpg|jpeg|png|webp)", name):
        abort(404)
    if CLOUD and name == "tambahan.js":
        rows, _ = changes_snapshot()
        return app.response_class("const additions = " + json.dumps(rows) + ";", mimetype="application/javascript")
    return send_from_directory(ROOT, name)


def authenticated():
    if CLOUD:
        key = os.environ.get("USK_SESSION_SECRET")
        if not key:
            return False
        try:
            return URLSafeTimedSerializer(key, salt="usk-admin").loads(request.cookies.get(COOKIE, ""), max_age=LIFETIME) == "admin"
        except BadSignature:
            return False
    now = time.monotonic()
    for key in list(sessions):
        if sessions[key] <= now:
            del sessions[key]
    return request.cookies.get(COOKIE) in sessions


@app.get("/api/session")
def status():
    return jsonify(active=authenticated())


@app.post("/api/login")
def login():
    now = time.monotonic()
    failures[:] = [t for t in failures if now - t < 60]
    if len(failures) >= 5:
        return jsonify(error="Terlalu banyak percobaan. Coba lagi dalam satu menit."), 429
    data = request.get_json()
    # The owner chose the same value for both fields. Keep only its salted hash.
    valid = bool(CREDENTIAL) and isinstance(data, dict) and all(
        isinstance(data.get(k), str) and check_password_hash(CREDENTIAL, data[k])
        for k in ("username", "password")
    )
    if CLOUD:
        password = os.environ.get("USK_ADMIN_PASSWORD")
        username = os.environ.get("USK_ADMIN_USERNAME")
        if not all((password, username, os.environ.get("USK_SESSION_SECRET"), os.environ.get("BLOB_READ_WRITE_TOKEN"))):
            return jsonify(error="Konfigurasi pengelola atau Blob belum lengkap."), 503
        valid = isinstance(data, dict) and all(isinstance(data.get(k), str) and
            secrets.compare_digest(data[k].encode(), expected.encode()) for k, expected in
            (("username", username), ("password", password)))
    if not valid:
        failures.append(now)
        return jsonify(error="Nama pengguna atau kata sandi salah."), 401
    failures.clear()
    sessions.pop(request.cookies.get(COOKIE), None)
    token = secrets.token_urlsafe(32)
    if CLOUD:
        token = URLSafeTimedSerializer(os.environ["USK_SESSION_SECRET"], salt="usk-admin").dumps("admin")
    else:
        sessions[token] = now + LIFETIME
    response = jsonify(active=True)
    response.set_cookie(COOKIE, token, secure=CLOUD, httponly=True, samesite="Strict", path="/api")
    return response


@app.post("/api/logout")
def logout():
    sessions.pop(request.cookies.get(COOKIE), None)
    response = jsonify(active=False)
    response.delete_cookie(COOKIE, path="/api")
    return response


def normalized(text):
    return "".join(c for c in unicodedata.normalize("NFKD", text.casefold()) if c.isalnum())


def identifiers(row):
    return {normalized(row.get(field, "")) for field in ("isbn", "eisbn")} - {""}


def validate(data, previous):
    limits = {"title": 500, "author": 1000, "publisher": 200, "year": 4,
              "category": 100, "isbn": 24, "eisbn": 24, "pages": 5,
              "edition": 80, "editor": 500, "summary": 12000, "min": 10, "url": 2048}
    if not isinstance(data, dict) or not data.keys() <= limits.keys():
        raise ValueError("Format data tidak sesuai.")
    row = {}
    for field, value in data.items():
        if not isinstance(value, str) or len(value) > limits[field]:
            raise ValueError("Periksa panjang dan jenis isian.")
        if value.strip():
            row[field] = value.strip()
    allowed = categories | {previous["category"]} if previous else categories
    if not normalized(row.get("title", "")) or row.get("category") not in allowed:
        raise ValueError("Isi judul dan pilih kategori.")
    for key, pattern in (("year", "[1-9][0-9]{3}"), ("pages", "[1-9][0-9]*"), ("min", "[0-9]+")):
        if key in row and not re.fullmatch(pattern, row[key]):
            raise ValueError("Periksa tahun, jumlah halaman, dan harga.")
    for key in ("isbn", "eisbn"):
        if key in row and not re.fullmatch(r"(?:[0-9]{9}[0-9Xx]|[0-9]{13})", re.sub("[- ]", "", row[key])):
            raise ValueError("Gunakan ISBN 10 atau 13 digit.")
    if "url" in row:
        match = re.fullmatch(r"https?://((?:uskpress|press)\.usk\.ac\.id)([/?#][^\s\\\x00-\x1f\x7f]*)?",
                             row["url"], re.IGNORECASE | re.ASCII)
        if not match:
            raise ValueError("Gunakan tautan buku dari https://uskpress.usk.ac.id atau https://press.usk.ac.id.")
        row["url"] = "https://" + match[1].lower() + (match[2] or "")
    if "min" in row:
        row["max"] = row["min"]
    return row


def prepare_cover(encoded):
    if not isinstance(encoded, str):
        raise ValueError("Pilih gambar sampul yang valid.")
    try:
        raw = base64.b64decode(encoded, validate=True)
        if len(raw) > MAX_COVER:
            abort(413)
        with Image.open(io.BytesIO(raw), formats=["JPEG", "PNG", "WEBP"]) as source:
            if source.width * source.height > 24000000 or getattr(source, "is_animated", False):
                raise ValueError()
            source.thumbnail((1400, 1400))
            image = ImageOps.exif_transpose(source).convert("RGBA")
            image.info.clear()
            output = io.BytesIO()
            image.save(output, format="WEBP", quality=90)
            return output.getvalue()
    except (binascii.Error, OSError, ValueError, SyntaxError, Image.DecompressionBombError):
        raise ValueError("Gunakan JPG, PNG, atau WebP yang valid, tanpa animasi, maksimal 24 megapiksel.") from None


def current_records(changes):
    rows = originals.copy()
    for row in changes:
        if row.get("deleted"):
            rows.pop(row["id"], None)
        else:
            original = originals.get(row["id"])
            if row.get("category") == "Lainnya" and original:
                row = {**row, "category": original["category"]}
            rows[row["id"]] = row
    return rows


@app.post("/api/pdf")
def export_pdf():
    from catalog_pdf import report
    body = request.get_json()
    if not isinstance(body, dict):
        abort(400)
    ids = body.get("ids")
    note = body.get("note", "")
    with state_lock:
        rows = current_records(changes_snapshot()[0])
    if (not isinstance(ids, list) or not ids or len(ids) > len(rows)
            or not all(isinstance(key, str) and key in rows for key in ids)
            or len(set(ids)) != len(ids) or not isinstance(note, str) or len(note) > 12000):
        return jsonify(error="Periksa filter atau muat ulang katalog."), 400
    return send_file(report([rows[key] for key in ids], note), mimetype="application/pdf",
                     as_attachment=True, download_name="USK-Press.pdf")


def duplicate(row, other):
    codes = identifiers(row)
    other_codes = identifiers(other)
    if codes and other_codes:
        return bool(codes & other_codes)
    return (all(normalized(row.get(k, "")) == normalized(other.get(k, "")) for k in ("title", "author"))
            and all(row.get(k, "") == other.get(k, "") for k in ("year", "edition")))


@app.post("/api/books", defaults={"action": "create"})
@app.post("/api/books/<action>")
def change_book(action):
    if not authenticated():
        return jsonify(error="Silakan masuk kembali untuk menyimpan."), 401
    data = request.get_json()
    if action not in ("create", "update", "delete") or not isinstance(data, dict):
        abort(400)
    changes, revision = changes_snapshot()
    rows = current_records(changes)
    key = "local-" + secrets.token_hex(12) if action == "create" else data.pop("id", None)
    if not isinstance(key, str) or (action != "create" and key not in rows):
        return jsonify(error="Data tidak ditemukan. Muat ulang katalog."), 404
    previous = rows.get(key, {})
    cover_path = None
    if action == "delete":
        row = {"id": key, "deleted": True}
    else:
        cover = data.pop("cover", None)
        remove = data.pop("removeCover", False)
        try:
            fields = validate(data, previous)
        except ValueError as error:
            return jsonify(error=str(error)), 400
        row = previous.copy() or {"id": key, "kind": "Buku"}
        # Some academic imports originally stored the secondary shop link in url.
        if previous.get("storePrice") and not previous.get("storeUrl") and "url" in data:
            row["storeUrl"] = previous["url"]
        for field in data:
            row.pop(field, None)
        if "year" in data and fields.get("year") != previous.get("year"):
            row.pop("date", None)
        if "min" not in data or fields.get("min") == previous.get("min"):
            fields.pop("max", None)
        else:
            row.pop("max", None)
        row.update(fields)
        for other in rows.values():
            if (other["id"] != key and other["kind"] == row["kind"] and duplicate(row, other)
                    and not (previous and duplicate(previous, other))):
                return jsonify(error="Judul atau ISBN sudah terdaftar. Periksa kembali katalog."), 409
        if remove or cover is not None:
            row.pop("frame", None)
            row.pop("image", None)
        if cover is not None:
            try:
                content = prepare_cover(cover)
            except ValueError as error:
                return jsonify(error=str(error)), 400
            row["image"] = f"sampul/local-{secrets.token_hex(12)}.webp"
            cover_path = ROOT / row["image"]
    changes = [item for item in changes if item["id"] != key]
    changes.insert(0, row)
    if CLOUD:
        if revision is None:
            return jsonify(error="Hubungkan Vercel Blob terlebih dahulu."), 503
        try:
            if cover_path:
                row["image"] = cloud_store.upload_cover(row["image"], content)
            cloud_store.save(changes, revision)
        except cloud_store.BlobError:
            return jsonify(error="Belum tersimpan. Muat ulang lalu coba lagi atau periksa kuota Blob."), 409
        return jsonify(id=key), (201 if action == "create" else 200)
    payload = "const additions = " + json.dumps(changes, ensure_ascii=True, indent=2) + ";\n"
    temp = ROOT / "tambahan.js.tmp"
    try:
        if cover_path:
            cover_path.parent.mkdir(exist_ok=True)
            cover_path.write_bytes(content)
        temp.write_text(payload, encoding="utf-8")
        temp.replace(ROOT / "tambahan.js")
    except OSError:
        if cover_path:
            cover_path.unlink(missing_ok=True)
        return jsonify(error="Penyimpanan gagal. Periksa izin folder katalog."), 500
    return jsonify(id=key), (201 if action == "create" else 200)


if __name__ == "__main__":
    import sys
    import socket
    open_browser = "--start" in sys.argv
    with socket.socket() as probe:
        probe.settimeout(.2)
        already_running = probe.connect_ex((HOST, PORT)) == 0
    if already_running:
        if open_browser:
            webbrowser.open(ORIGIN)
    else:
        # One writer serializes duplicate detection and the atomic file replacement.
        server = make_server(HOST, PORT, app, threaded=True)
        if open_browser:
            webbrowser.open(ORIGIN)
        server.serve_forever()

