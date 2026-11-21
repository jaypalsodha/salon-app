import argparse
import asyncio
from getpass import getpass

from pydantic import EmailStr, TypeAdapter, ValidationError

from app import database
from app.config import settings
from app.routers.auth import hash_password
from app.timeutil import utcnow


async def create_admin():
    if settings.ENVIRONMENT != "production" or settings.USE_MEMORY_DB:
        raise SystemExit("Create admins only against the configured production database")

    email_input = input("Admin email: ").strip()
    try:
        email = str(TypeAdapter(EmailStr).validate_python(email_input)).lower()
    except ValidationError as error:
        raise SystemExit("Enter a valid admin email") from error

    name = input("Admin name: ").strip()
    if len(name) < 2:
        raise SystemExit("Admin name must be at least 2 characters")
    password = getpass("Admin password (12+ characters): ")
    if len(password) < 12:
        raise SystemExit("Admin password must be at least 12 characters")
    if password != getpass("Confirm admin password: "):
        raise SystemExit("Passwords do not match")
    if await database.db.owners.find_one({"email": email}):
        raise SystemExit("An account already exists for that email")

    await database.db.owners.insert_one({
        "name": name,
        "email": email,
        "password_hash": hash_password(password),
        "salon_id": None,
        "created_at": utcnow(),
        "deleted_at": None,
        "is_demo": False,
        "is_admin": True,
        "salon_invited": False,
    })
    print(f"Admin account created for {email}")


def main():
    parser = argparse.ArgumentParser(description="Provision Spalon administrators")
    parser.add_argument("command", choices=["create-admin"])
    args = parser.parse_args()
    try:
        if args.command == "create-admin":
            asyncio.run(create_admin())
    finally:
        client = getattr(database, "client", None)
        if client:
            client.close()


if __name__ == "__main__":
    main()
