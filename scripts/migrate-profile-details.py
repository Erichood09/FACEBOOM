#!/usr/bin/env python3
"""Move legacy publicProfiles country/bio fields into protected profileDetails docs."""
import json
import os
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

PROJECT = "faceboom-46273"
BASE = f"https://firestore.googleapis.com/v1/projects/{PROJECT}/databases/(default)/documents"
TOKEN = os.environ["FIRESTORE_ACCESS_TOKEN"]

def request(path, method="GET", payload=None, allow_404=False):
    url = path if path.startswith("https://") else BASE + path
    data = None if payload is None else json.dumps(payload).encode()
    req = urllib.request.Request(url, data=data, method=method, headers={
        "Authorization": f"Bearer {TOKEN}",
        "Content-Type": "application/json",
    })
    try:
        with urllib.request.urlopen(req, timeout=60) as response:
            raw = response.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as error:
        if allow_404 and error.code == 404:
            return None
        raise RuntimeError(f"Firestore API HTTP {error.code}: {error.read().decode(errors='replace')}") from error

def string_value(fields, key, default=""):
    item = (fields or {}).get(key, {})
    return item.get("stringValue", default)

def encoded_string(value):
    return {"stringValue": value}

def main():
    migrated = 0
    removed = 0
    page_token = None
    while True:
        query = {"pageSize": 500}
        if page_token:
            query["pageToken"] = page_token
        result = request("/publicProfiles?" + urllib.parse.urlencode(query))
        for public_doc in result.get("documents", []):
            fields = public_doc.get("fields", {})
            if "country" not in fields and "bio" not in fields:
                continue
            uid = public_doc["name"].rsplit("/", 1)[-1]
            details_path = f"/profileDetails/{urllib.parse.quote(uid, safe='')}"
            existing = request(details_path, allow_404=True)
            details = (existing or {}).get("fields", {})
            privacy = request(f"/users/{urllib.parse.quote(uid, safe='')}/settings/privacy", allow_404=True)
            audience = string_value((privacy or {}).get("fields", {}), "profileDetails", "Public") or "Public"
            country = string_value(details, "country", string_value(fields, "country"))
            bio = string_value(details, "bio", string_value(fields, "bio"))
            # The privacy settings document is authoritative when present.
            privacy_fields = (privacy or {}).get("fields", {})
            if "profileDetails" not in privacy_fields:
                audience = string_value(details, "audience", "Public") or "Public"
            body = {"fields": {
                "country": encoded_string(country),
                "bio": encoded_string(bio),
                "audience": encoded_string(audience),
                "updatedAt": {"timestampValue": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")},
            }}
            request(details_path, "PATCH", body)
            # An update mask containing omitted fields deletes those fields.
            delete_url = BASE + f"/publicProfiles/{urllib.parse.quote(uid, safe='')}?" + urllib.parse.urlencode([
                ("updateMask.fieldPaths", "country"), ("updateMask.fieldPaths", "bio")
            ])
            request(delete_url, "PATCH", {"fields": {}})
            migrated += 1
            removed += 1
        page_token = result.get("nextPageToken")
        if not page_token:
            break
    print(f"Profile migration complete: {migrated} legacy profiles moved; {removed} public directory records cleaned.")

if __name__ == "__main__":
    main()
