import os
from bson import ObjectId
from fastapi import HTTPException
from app.config import settings

def parse_object_id(value: str) -> ObjectId:
    try:
        return ObjectId(value)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid id")

if settings.USE_MEMORY_DB or os.environ.get("USE_MEMORY_DB", "1") == "1":
    print("Using in-memory database")
    from app.memory_db import memory_db
    db = memory_db
else:
    from motor.motor_asyncio import AsyncIOMotorClient
    client = AsyncIOMotorClient(settings.MONGO_URL)
    db = client[settings.DB_NAME]
    print("Using MongoDB")

async def get_db():
    return db
