"""
In-memory stand-in for the Motor collections the API uses.

Writes take an asyncio lock so a slot counter cannot be incremented twice
between an await points. Unique indexes reject a second document for the
same key, which is the same guard MongoDB uses for slot_counters.
"""
from typing import Any, Callable, Dict, List, Optional, Tuple
import asyncio
import json
import os
from datetime import datetime, timezone
from pathlib import Path

from bson import ObjectId


class DuplicateKeyError(Exception):
    pass


class _Result:
    def __init__(self, inserted_id=None, matched_count=0):
        self.inserted_id = inserted_id
        self.matched_count = matched_count
        self.modified_count = matched_count


class InMemoryCollection:
    def __init__(self, on_change: Optional[Callable[[], None]] = None):
        self.docs: List[Dict] = []
        self.unique_indexes: List[Tuple[str, ...]] = []
        self._lock = asyncio.Lock()
        self._on_change = on_change

    def _changed(self):
        if self._on_change:
            self._on_change()

    async def insert_one(self, doc: Dict) -> Any:
        async with self._lock:
            result = self._insert_unlocked(doc)
        self._changed()
        return result

    def _insert_unlocked(self, doc: Dict) -> Any:
        stored = dict(doc)
        if "_id" not in stored:
            stored["_id"] = ObjectId()
        self._ensure_unique(stored, ignore_id=None)
        self.docs.append(stored)
        return _Result(inserted_id=stored["_id"])

    def find(self, query: Dict = None):
        query = query or {}
        matched = [dict(d) for d in self.docs if self._match(d, query)]

        class Cursor:
            def __init__(self, items):
                self.items = items

            def sort(self, key, direction=1):
                if isinstance(key, list):
                    for field, way in reversed(key):
                        self.items.sort(key=lambda item: (item.get(field) is None, item.get(field)), reverse=way == -1)
                else:
                    self.items.sort(key=lambda item: (item.get(key) is None, item.get(key)), reverse=direction == -1)
                return self

            def skip(self, count):
                self.items = self.items[count:]
                return self

            def limit(self, count):
                self.items = self.items[:count]
                return self

            async def to_list(self, n=None):
                if n:
                    return self.items[:n]
                return self.items

        return Cursor(matched)

    async def find_one(self, query: Dict = None) -> Optional[Dict]:
        query = query or {}
        for doc in self.docs:
            if self._match(doc, query):
                return dict(doc)
        return None

    async def update_one(self, query: Dict, update: Dict, upsert=False):
        async with self._lock:
            result = _Result(matched_count=0)
            for doc in self.docs:
                if self._match(doc, query):
                    self._apply(doc, update)
                    result = _Result(matched_count=1)
                    break
            if result.matched_count == 0 and upsert:
                created = _equality_fields(query)
                self._apply(created, update)
                self._insert_unlocked(created)
                result = _Result(inserted_id=created.get("_id"), matched_count=1)
        if result.matched_count:
            self._changed()
        return result

    async def update_many(self, query: Dict, update: Dict):
        async with self._lock:
            matched = 0
            for doc in self.docs:
                if self._match(doc, query):
                    self._apply(doc, update)
                    matched += 1
            result = _Result(matched_count=matched)
        if result.matched_count:
            self._changed()
        return result

    async def delete_one(self, query: Dict):
        async with self._lock:
            for index, doc in enumerate(self.docs):
                if self._match(doc, query):
                    self.docs.pop(index)
                    result = _Result(matched_count=1)
                    break
            else:
                result = _Result(matched_count=0)
        if result.matched_count:
            self._changed()
        return result

    async def count_documents(self, query: Dict) -> int:
        return sum(1 for doc in self.docs if self._match(doc, query))

    async def create_index(self, keys, unique=False, **kwargs):
        if not unique:
            return
        if isinstance(keys, str):
            fields = (keys,)
        else:
            fields = tuple(item if isinstance(item, str) else item[0] for item in keys)
        if fields not in self.unique_indexes:
            self.unique_indexes.append(fields)

    async def find_one_and_update(self, query, update, upsert=False, return_document=True):
        async with self._lock:
            stored = None
            changed = False
            for doc in self.docs:
                if self._match(doc, query):
                    self._apply(doc, update)
                    stored = dict(doc)
                    changed = True
                    break
            if stored is None and upsert:
                created = _equality_fields(query)
                self._apply(created, update)
                self._insert_unlocked(created)
                stored = dict(created)
                changed = True
        if changed:
            self._changed()
        return stored

    def _ensure_unique(self, doc: Dict, ignore_id):
        for fields in self.unique_indexes:
            values = tuple(doc.get(field) for field in fields)
            for existing in self.docs:
                if ignore_id is not None and existing.get("_id") == ignore_id:
                    continue
                if tuple(existing.get(field) for field in fields) == values:
                    raise DuplicateKeyError(fields)

    def _apply(self, doc: Dict, update: Dict):
        for key, value in update.get("$set", {}).items():
            doc[key] = value
        for key, value in update.get("$inc", {}).items():
            doc[key] = doc.get(key, 0) + value
        for key, value in update.get("$push", {}).items():
            doc.setdefault(key, []).append(value)

    def _match(self, doc: Dict, query: Dict) -> bool:
        for key, expected in query.items():
            if key == "$or":
                if not any(self._match(doc, sub) for sub in expected):
                    return False
                continue
            if key == "$and":
                if not all(self._match(doc, sub) for sub in expected):
                    return False
                continue
            values = _values_at(doc, key)
            if values is None:
                if expected is None:
                    continue
                if isinstance(expected, dict) and set(expected) == {"$ne"}:
                    if expected["$ne"] is None:
                        return False
                    continue
                return False
            if isinstance(expected, dict) and any(str(op).startswith("$") for op in expected):
                if not any(_op_match(value, expected) for value in values):
                    return False
            elif not any(value == expected for value in values):
                return False
        return True


def _equality_fields(query: Dict) -> Dict:
    doc = {}
    for key, value in query.items():
        if key.startswith("$"):
            continue
        if isinstance(value, dict) and any(str(op).startswith("$") for op in value):
            continue
        doc[key] = value
    return doc


def _values_at(doc: Dict, key: str):
    nodes: List[Any] = [doc]
    found = False
    for part in key.split("."):
        nxt = []
        for node in nodes:
            items = node if isinstance(node, list) else [node]
            for item in items:
                if isinstance(item, dict) and part in item:
                    found = True
                    nxt.append(item[part])
        nodes = nxt
    if not found:
        return None
    flat: List[Any] = []
    for node in nodes:
        if isinstance(node, list):
            flat.extend(node)
        else:
            flat.append(node)
    return flat


def _op_match(value, expected: Dict) -> bool:
    if "$lt" in expected and not (value is not None and value < expected["$lt"]):
        return False
    if "$lte" in expected and not (value is not None and value <= expected["$lte"]):
        return False
    if "$gt" in expected and not (value is not None and value > expected["$gt"]):
        return False
    if "$gte" in expected and not (value is not None and value >= expected["$gte"]):
        return False
    if "$ne" in expected and value == expected["$ne"]:
        return False
    if "$in" in expected and value not in expected["$in"]:
        return False
    if "$regex" in expected:
        import re
        pattern = expected["$regex"]
        flags = re.IGNORECASE if "i" in str(expected.get("$options", "")) else 0
        text = "" if value is None else str(value)
        if re.search(pattern, text, flags) is None:
            return False
    return True


def _store_path() -> Path:
    configured = os.environ.get("MEMORY_DB_PATH")
    if configured:
        return Path(configured)
    return Path(__file__).resolve().parent.parent / ".data" / "strandlive.json"


def _encode(value: Any) -> Any:
    if isinstance(value, ObjectId):
        return {"$oid": str(value)}
    if isinstance(value, datetime):
        if value.tzinfo is not None:
            value = value.astimezone(timezone.utc).replace(tzinfo=None)
        return {"$date": value.isoformat() + "Z"}
    if isinstance(value, dict):
        return {key: _encode(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_encode(item) for item in value]
    return value


def _decode(value: Any) -> Any:
    if isinstance(value, list):
        return [_decode(item) for item in value]
    if isinstance(value, dict):
        if set(value) == {"$oid"} and isinstance(value["$oid"], str):
            return ObjectId(value["$oid"])
        if set(value) == {"$date"} and isinstance(value["$date"], str):
            text = value["$date"].replace("Z", "+00:00")
            parsed = datetime.fromisoformat(text)
            if parsed.tzinfo is not None:
                parsed = parsed.astimezone(timezone.utc).replace(tzinfo=None)
            return parsed
        return {key: _decode(item) for key, item in value.items()}
    return value


class InMemoryDB:
    def __init__(self):
        self.collections: Dict[str, InMemoryCollection] = {}
        self._saving = False

    def __getattr__(self, name):
        if name.startswith("_"):
            raise AttributeError(name)
        if name not in self.collections:
            self.collections[name] = InMemoryCollection(on_change=self.save)
        return self.collections[name]

    def save(self):
        if self._saving:
            return
        path = _store_path()
        payload = {
            name: [_encode(doc) for doc in collection.docs]
            for name, collection in self.collections.items()
        }
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.with_suffix(".json.tmp")
        temporary.write_text(json.dumps(payload))
        os.chmod(temporary, 0o600)
        temporary.replace(path)

    def load(self):
        path = _store_path()
        if not path.exists():
            return
        try:
            payload = json.loads(path.read_text())
        except (OSError, json.JSONDecodeError):
            return
        if not isinstance(payload, dict):
            return
        self._saving = True
        try:
            for name, docs in payload.items():
                if not isinstance(docs, list):
                    continue
                collection = InMemoryCollection(on_change=self.save)
                collection.docs = [_decode(doc) for doc in docs if isinstance(doc, dict)]
                self.collections[name] = collection
        finally:
            self._saving = False


memory_db = InMemoryDB()
memory_db.load()
