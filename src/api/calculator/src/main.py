"""Calculator API: FastAPI on Cloudflare Python Workers + D1.

AuthN: ID + password → HS256 JWT; middleware verifies Bearer on /api/*
AuthZ: Sphere-style features in D1 (roles → feature CRUD actions)
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from workers import asgi

app = FastAPI(title="Calculator API")

JWT_DAYS = 14
DEFAULT_ROLE = "guest"
# Keep iterations modest for Cloudflare Python Worker CPU limits
PBKDF2_ROUNDS = 20_000

PUBLIC_API_PATHS = {
    "/api/auth/login",
    "/api/auth/register",
}

FEATURE_CALCULATOR = "calculator"
FEATURE_IAM = "iam"
ACTIONS = ("read", "write", "update", "delete")
ACTION_READ = "read"
ACTION_WRITE = "write"
ACTION_UPDATE = "update"
ACTION_DELETE = "delete"


def to_python(value):
    return value.to_py() if hasattr(value, "to_py") else value


def new_uuid() -> str:
    return str(uuid.uuid4())


async def write_audit(
    env,
    actor_id: str,
    action: str,
    entity_type: str,
    entity_id: str = "",
    detail: dict | str | None = None,
) -> str:
    """Persist who changed what (actor_id = users.id UUID)."""
    audit_id = new_uuid()
    if detail is None:
        detail_text = ""
    elif isinstance(detail, str):
        detail_text = detail
    else:
        detail_text = json.dumps(detail)
    await (
        env.DB.prepare(
            "INSERT INTO audit_log "
            "(id, actor_id, action, entity_type, entity_id, detail) "
            "VALUES (?, ?, ?, ?, ?, ?)"
        )
        .bind(audit_id, actor_id, action, entity_type, entity_id, detail_text)
        .run()
    )
    return audit_id


async def write_users_history(
    env,
    *,
    user_id: str,
    username: str,
    email: str,
    name: str,
    event: str,
    actor_id: str = "",
    detail: dict | str | None = None,
) -> str:
    """Append-only identity record (survives user delete)."""
    hist_id = new_uuid()
    if detail is None:
        detail_text = ""
    elif isinstance(detail, str):
        detail_text = detail
    else:
        detail_text = json.dumps(detail)
    await (
        env.DB.prepare(
            "INSERT INTO users_history "
            "(id, user_id, username, email, name, event, actor_id, detail) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
        )
        .bind(
            hist_id,
            user_id,
            username or "",
            email or "",
            name or "",
            event,
            actor_id or "",
            detail_text,
        )
        .run()
    )
    return hist_id


async def archive_calculations(
    env,
    *,
    archived_by: str,
    archive_reason: str,
    created_by: str | None = None,
) -> int:
    """Copy live calculation rows into calculations_history (keeps creator UUID)."""
    if created_by:
        info = await (
            env.DB.prepare(
                "SELECT c.id, c.expression, c.result, c.created_at, c.created_by, "
                "COALESCE(u.username, '') AS username, "
                "COALESCE(u.email, '') AS email, "
                "COALESCE(u.name, '') AS name "
                "FROM calculations c "
                "LEFT JOIN users u ON u.id = c.created_by "
                "WHERE c.created_by = ?"
            )
            .bind(created_by)
            .run()
        )
    else:
        info = await env.DB.prepare(
            "SELECT c.id, c.expression, c.result, c.created_at, c.created_by, "
            "COALESCE(u.username, '') AS username, "
            "COALESCE(u.email, '') AS email, "
            "COALESCE(u.name, '') AS name "
            "FROM calculations c "
            "LEFT JOIN users u ON u.id = c.created_by"
        ).run()

    rows = [to_python(row) for row in to_python(info.results)]
    for row in rows:
        await (
            env.DB.prepare(
                "INSERT INTO calculations_history "
                "(id, calculation_id, expression, result, created_by, "
                "created_by_username, created_by_email, created_by_name, "
                "original_created_at, archived_by, archive_reason) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
            )
            .bind(
                new_uuid(),
                row["id"],
                row["expression"],
                row["result"],
                row.get("created_by") or "",
                row.get("username") or "",
                row.get("email") or "",
                row.get("name") or "",
                row.get("created_at") or "",
                archived_by,
                archive_reason,
            )
            .run()
        )
    return len(rows)


def env_secret(env, name: str) -> str | None:
    value = getattr(env, name, None)
    if value is None:
        return None
    text = str(value).strip()
    return text or None


def b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def b64url_decode(raw: str) -> bytes:
    pad = "=" * (-len(raw) % 4)
    return base64.urlsafe_b64decode(raw + pad)


def create_jwt(payload: dict, secret: str) -> str:
    header = {"alg": "HS256", "typ": "JWT"}
    header_b64 = b64url_encode(json.dumps(header, separators=(",", ":")).encode())
    payload_b64 = b64url_encode(json.dumps(payload, separators=(",", ":")).encode())
    signing_input = f"{header_b64}.{payload_b64}".encode()
    signature = hmac.new(secret.encode(), signing_input, hashlib.sha256).digest()
    return f"{header_b64}.{payload_b64}.{b64url_encode(signature)}"


def verify_jwt(token: str, secret: str) -> dict | None:
    try:
        parts = token.split(".")
        if len(parts) != 3:
            return None
        header_b64, payload_b64, signature_b64 = parts
        signing_input = f"{header_b64}.{payload_b64}".encode()
        expected = b64url_encode(
            hmac.new(secret.encode(), signing_input, hashlib.sha256).digest()
        )
        if not hmac.compare_digest(expected, signature_b64):
            return None
        payload = json.loads(b64url_decode(payload_b64))
        exp = payload.get("exp")
        if exp is not None and datetime.now(timezone.utc).timestamp() > float(exp):
            return None
        if not payload.get("sub"):
            return None
        return payload
    except Exception:
        return None


def jwt_signing_secret(env) -> str | None:
    return env_secret(env, "AUTH_SECRET")


def pbkdf2_sha256(password: bytes, salt: bytes, iterations: int, dklen: int = 32) -> bytes:
    """PBKDF2-HMAC-SHA256 (stdlib pbkdf2_hmac is unavailable in Python Workers)."""

    def prf(key: bytes, msg: bytes) -> bytes:
        return hmac.new(key, msg, hashlib.sha256).digest()

    block_index = 1
    out = b""
    while len(out) < dklen:
        u = prf(password, salt + block_index.to_bytes(4, "big"))
        t = u
        for _ in range(iterations - 1):
            u = prf(password, u)
            t = bytes(x ^ y for x, y in zip(t, u))
        out += t
        block_index += 1
    return out[:dklen]


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = pbkdf2_sha256(password.encode("utf-8"), salt, PBKDF2_ROUNDS)
    return f"{salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str | None) -> bool:
    if not stored or "$" not in stored:
        return False
    salt_hex, digest_hex = stored.split("$", 1)
    try:
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(digest_hex)
    except ValueError:
        return False
    actual = pbkdf2_sha256(password.encode("utf-8"), salt, PBKDF2_ROUNDS)
    return hmac.compare_digest(actual, expected)


def bearer_token(request: Request) -> str | None:
    header = request.headers.get("authorization") or request.headers.get("Authorization")
    if not header:
        return None
    parts = header.split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1].strip():
        return None
    return parts[1].strip()


async def load_roles_and_features(
    env, user_id: str
) -> tuple[list[str], dict[str, dict[str, bool]]]:
    role_info = await (
        env.DB.prepare(
            "SELECT r.slug AS slug "
            "FROM user_role_bindings urb "
            "JOIN roles r ON r.id = urb.role_id "
            "WHERE urb.user_id = ? "
            "ORDER BY r.slug"
        )
        .bind(user_id)
        .run()
    )
    roles = [to_python(row)["slug"] for row in to_python(role_info.results)]

    features_info = await (
        env.DB.prepare(
            "SELECT key FROM features ORDER BY key"
        ).run()
    )
    feature_keys = [to_python(row)["key"] for row in to_python(features_info.results)]
    features: dict[str, dict[str, bool]] = {
        key: {action: False for action in ACTIONS} for key in feature_keys
    }

    if roles:
        action_info = await (
            env.DB.prepare(
                "SELECT DISTINCT f.key AS feature_key, rfa.action AS action "
                "FROM user_role_bindings urb "
                "JOIN role_feature_actions rfa ON rfa.role_id = urb.role_id "
                "JOIN features f ON f.id = rfa.feature_id "
                "WHERE urb.user_id = ?"
            )
            .bind(user_id)
            .run()
        )
        for row in to_python(action_info.results):
            item = to_python(row)
            feature_key = item["feature_key"]
            action = item["action"]
            if feature_key in features and action in features[feature_key]:
                features[feature_key][action] = True

    return roles, features


async def user_payload(env, user_id: str) -> dict | None:
    row = await (
        env.DB.prepare(
            "SELECT id, username, email, name, picture FROM users WHERE id = ?"
        )
        .bind(user_id)
        .first()
    )
    if not row:
        return None
    user = to_python(row)
    roles, features = await load_roles_and_features(env, user_id)
    return {
        "id": user["id"],
        "username": user["username"],
        "email": user["email"],
        "name": user["name"],
        "picture": user["picture"] or "",
        "roles": roles,
        "features": features,
    }


async def get_auth_user(request: Request) -> dict | None:
    # Prefer user already resolved by middleware
    existing = getattr(request.state, "user", None)
    if existing:
        return existing

    env = request.scope["env"]
    token = bearer_token(request)
    if not token:
        return None
    secret = jwt_signing_secret(env)
    if not secret:
        return None
    claims = verify_jwt(token, secret)
    if not claims:
        return None
    return await user_payload(env, str(claims["sub"]))


async def enforce_feature(request: Request, feature_key: str, action: str) -> dict:
    user = await get_auth_user(request)
    if user is None:
        raise HTTPException(status_code=401, detail="Login required.")
    granted = bool((user.get("features") or {}).get(feature_key, {}).get(action))
    if not granted:
        raise HTTPException(
            status_code=403,
            detail=f"Missing feature access: {feature_key}.{action}",
        )
    return user


async def enforce_iam(request: Request, action: str) -> dict:
    """IAM APIs require the iam feature action (Sphere-style)."""
    return await enforce_feature(request, FEATURE_IAM, action)


async def role_id_by_slug(env, slug: str) -> str | None:
    row = await (
        env.DB.prepare("SELECT id FROM roles WHERE slug = ?").bind(slug).first()
    )
    if not row:
        return None
    return to_python(row)["id"]


async def feature_id_by_key(env, key: str) -> str | None:
    row = await (
        env.DB.prepare("SELECT id FROM features WHERE key = ?").bind(key).first()
    )
    if not row:
        return None
    return to_python(row)["id"]


async def ensure_role(env, user_id: str, role_slug: str) -> None:
    existing = await (
        env.DB.prepare(
            "SELECT role_id FROM user_role_bindings WHERE user_id = ? LIMIT 1"
        )
        .bind(user_id)
        .first()
    )
    if existing:
        return
    role_id = await role_id_by_slug(env, role_slug)
    if not role_id:
        return
    await (
        env.DB.prepare(
            "INSERT OR IGNORE INTO user_role_bindings "
            "(user_id, role_id, assigned_by, assigned_at) "
            "VALUES (?, ?, ?, datetime('now'))"
        )
        .bind(user_id, role_id, user_id)
        .run()
    )
    await write_audit(
        env,
        user_id,
        "assign_role",
        "user_role_bindings",
        user_id,
        {"role_slug": role_slug, "role_id": role_id, "via": "ensure_role"},
    )


async def choose_signup_role(env, username: str) -> str:
    """First password user, or ADMIN_ID match → admin; otherwise guest."""
    admin_id = (env_secret(env, "ADMIN_ID") or "admin").lower()
    if username.lower() == admin_id:
        return "admin"

    info = await (
        env.DB.prepare(
            "SELECT id FROM users "
            "WHERE password_hash IS NOT NULL AND TRIM(password_hash) != '' "
            "LIMIT 1"
        ).first()
    )
    if not info:
        return "admin"
    return DEFAULT_ROLE


def issue_token(env, user: dict) -> dict:
    secret = jwt_signing_secret(env)
    if not secret:
        raise HTTPException(
            status_code=500,
            detail="AUTH_SECRET is not configured on the Worker.",
        )
    now = datetime.now(timezone.utc)
    token = create_jwt(
        {
            "sub": user["id"],
            "email": user["email"],
            "name": user["name"],
            "iat": int(now.timestamp()),
            "exp": int((now + timedelta(days=JWT_DAYS)).timestamp()),
        },
        secret,
    )
    return {
        "access_token": token,
        "token_type": "Bearer",
        "expires_in": JWT_DAYS * 24 * 60 * 60,
        "user": user,
    }


@app.middleware("http")
async def auth_middleware(request: Request, call_next):
    """Verify JWT on protected /api routes and attach request.state.user."""
    path = request.url.path
    if request.method == "OPTIONS" or not path.startswith("/api/"):
        return await call_next(request)
    if path in PUBLIC_API_PATHS:
        return await call_next(request)

    user = await get_auth_user(request)
    if user is None:
        return JSONResponse(
            {
                "detail": (
                    "Invalid or missing JWT. Send Authorization: Bearer <token>. "
                    "Get a token from POST /api/auth/login."
                )
            },
            status_code=401,
        )
    request.state.user = user
    return await call_next(request)


class CalculationIn(BaseModel):
    expression: str = Field(min_length=1, max_length=500)
    result: str = Field(min_length=1, max_length=500)


class RoleAssignIn(BaseModel):
    role_slug: str = Field(min_length=1, max_length=64)


class RoleFeatureToggleIn(BaseModel):
    feature_key: str = Field(min_length=1, max_length=64)
    action: str = Field(pattern="^(read|write|update|delete)$")
    enabled: bool


class LoginIn(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=200)


class RegisterIn(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=6, max_length=200)
    name: str = Field(default="", max_length=120)


@app.get("/")
async def root():
    return {
        "message": "Calculator API is running.",
        "auth": "POST /api/auth/login → JWT; send Authorization: Bearer <jwt>",
        "endpoints": {
            "POST /api/auth/register": "create ID/password account",
            "POST /api/auth/login": "login and receive JWT",
            "GET /api/auth/me": "current user + roles + feature actions",
            "POST /api/auth/logout": "client discards JWT",
            "GET /api/calculations": "history (calculator.read; own rows unless iam.read)",
            "POST /api/calculations": "save (calculator.write; stores created_by)",
            "DELETE /api/calculations": "clear (calculator.delete; own rows unless iam.read)",
            "GET /api/admin/users": "list users (iam.read)",
            "PUT /api/admin/users/{id}/role": "assign role (iam.update)",
            "DELETE /api/admin/users/{id}": "remove user (iam.delete; archives UUID history)",
            "GET /api/admin/roles": "role feature matrix (iam.read)",
            "PUT /api/admin/roles/{slug}/features": "toggle feature CRUD (iam.update)",
        },
    }


@app.post("/api/auth/register")
async def register(body: RegisterIn, request: Request):
    try:
        env = request.scope["env"]
        username = body.id.strip()
        if not username:
            raise HTTPException(status_code=422, detail="ID is required.")

        # Decide role before writing, so "first password user" is detected correctly
        role = await choose_signup_role(env, username)
        password_hash = hash_password(body.password)

        existing = await (
            env.DB.prepare(
                "SELECT id, password_hash FROM users "
                "WHERE username = ? OR lower(email) = lower(?)"
            )
            .bind(username, username)
            .first()
        )
        if existing:
            row = to_python(existing)
            stored = row.get("password_hash")
            if stored:
                raise HTTPException(
                    status_code=409, detail="That ID is already registered."
                )
            user_uuid = row["id"]
            await (
                env.DB.prepare(
                    "UPDATE users SET password_hash = ?, "
                    "name = COALESCE(NULLIF(?, ''), name) "
                    "WHERE id = ?"
                )
                .bind(password_hash, body.name.strip(), user_uuid)
                .run()
            )
        else:
            user_uuid = new_uuid()
            email = username if "@" in username else f"{username}@local"
            name = body.name.strip() or username
            await (
                env.DB.prepare(
                    "INSERT INTO users "
                    "(id, username, email, name, picture, password_hash) "
                    "VALUES (?, ?, ?, ?, '', ?)"
                )
                .bind(user_uuid, username, email, name, password_hash)
                .run()
            )

        profile = await (
            env.DB.prepare(
                "SELECT id, username, email, name FROM users WHERE id = ?"
            )
            .bind(user_uuid)
            .first()
        )
        profile_row = to_python(profile) if profile else {}
        await write_users_history(
            env,
            user_id=user_uuid,
            username=str(profile_row.get("username") or username),
            email=str(profile_row.get("email") or ""),
            name=str(profile_row.get("name") or ""),
            event="signup" if not existing else "password_set",
            actor_id=user_uuid,
            detail={"role": role},
        )

        await ensure_role(env, user_uuid, role)
        user = await user_payload(env, user_uuid)
        if user is None:
            raise HTTPException(status_code=500, detail="User created but could not load profile.")
        return issue_token(env, user)
    except HTTPException:
        raise
    except Exception as exc:
        return JSONResponse(
            {"detail": f"Register failed: {type(exc).__name__}: {exc}"},
            status_code=500,
        )


@app.post("/api/auth/login")
async def login(body: LoginIn, request: Request):
    env = request.scope["env"]
    login_id = body.id.strip()
    row = await (
        env.DB.prepare(
            "SELECT id, password_hash FROM users "
            "WHERE username = ? OR lower(email) = lower(?)"
        )
        .bind(login_id, login_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=401, detail="Invalid ID or password.")
    data = to_python(row)
    if not verify_password(body.password, data.get("password_hash")):
        raise HTTPException(status_code=401, detail="Invalid ID or password.")

    user_id = data["id"]
    # Role stays whatever IAM assigned; only seed guest if the user has no role yet.
    await ensure_role(env, user_id, DEFAULT_ROLE)

    user = await user_payload(env, user_id)
    assert user is not None
    return issue_token(env, user)


@app.get("/api/auth/me")
async def auth_me(request: Request):
    user = await get_auth_user(request)
    if user is None:
        raise HTTPException(status_code=401, detail="Login required.")
    return {"user": user}


@app.post("/api/auth/logout")
async def auth_logout():
    return {"ok": True}


@app.post("/api/calculations", status_code=201)
async def create_calculation(body: CalculationIn, request: Request):
    user = await enforce_feature(request, FEATURE_CALCULATOR, ACTION_WRITE)
    env = request.scope["env"]
    calc_id = new_uuid()
    await (
        env.DB.prepare(
            "INSERT INTO calculations (id, expression, result, created_by) "
            "VALUES (?, ?, ?, ?)"
        )
        .bind(calc_id, body.expression, body.result, user["id"])
        .run()
    )
    # Permanent ledger row (UUID + identity) even if live history is cleared later.
    await (
        env.DB.prepare(
            "INSERT INTO calculations_history "
            "(id, calculation_id, expression, result, created_by, "
            "created_by_username, created_by_email, created_by_name, "
            "original_created_at, archived_by, archive_reason) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?, ?)"
        )
        .bind(
            new_uuid(),
            calc_id,
            body.expression,
            body.result,
            user["id"],
            user.get("username") or "",
            user.get("email") or "",
            user.get("name") or "",
            user["id"],
            "create",
        )
        .run()
    )
    return {"id": calc_id, "created_by": user["id"]}


def can_view_all_history(user: dict) -> bool:
    """IAM readers (typically admin) can audit everyone's calculator history."""
    return bool((user.get("features") or {}).get(FEATURE_IAM, {}).get(ACTION_READ))


@app.get("/api/calculations")
async def list_calculations(request: Request, limit: int = Query(20, ge=1, le=100)):
    user = await enforce_feature(request, FEATURE_CALCULATOR, ACTION_READ)
    env = request.scope["env"]
    if can_view_all_history(user):
        info = await (
            env.DB.prepare(
                "SELECT c.id, c.expression, c.result, c.created_at, "
                "COALESCE(c.created_by, '') AS created_by, "
                "COALESCE(u.username, '') AS created_by_username, "
                "COALESCE(u.name, '') AS created_by_name, "
                "COALESCE(u.email, '') AS created_by_email "
                "FROM calculations c "
                "LEFT JOIN users u ON u.id = c.created_by "
                "ORDER BY c.created_at DESC, c.id DESC LIMIT ?"
            )
            .bind(limit)
            .run()
        )
    else:
        info = await (
            env.DB.prepare(
                "SELECT c.id, c.expression, c.result, c.created_at, "
                "COALESCE(c.created_by, '') AS created_by, "
                "COALESCE(u.username, '') AS created_by_username, "
                "COALESCE(u.name, '') AS created_by_name, "
                "COALESCE(u.email, '') AS created_by_email "
                "FROM calculations c "
                "LEFT JOIN users u ON u.id = c.created_by "
                "WHERE c.created_by = ? "
                "ORDER BY c.created_at DESC, c.id DESC LIMIT ?"
            )
            .bind(user["id"], limit)
            .run()
        )
    return [to_python(row) for row in to_python(info.results)]


@app.delete("/api/calculations")
async def clear_calculations(request: Request):
    user = await enforce_feature(request, FEATURE_CALCULATOR, ACTION_DELETE)
    env = request.scope["env"]
    if can_view_all_history(user):
        scope = "all"
        archived = await archive_calculations(
            env, archived_by=user["id"], archive_reason="clear_history"
        )
        await env.DB.prepare("DELETE FROM calculations").run()
    else:
        scope = "own"
        archived = await archive_calculations(
            env,
            archived_by=user["id"],
            archive_reason="clear_history",
            created_by=user["id"],
        )
        await (
            env.DB.prepare("DELETE FROM calculations WHERE created_by = ?")
            .bind(user["id"])
            .run()
        )
    audit_id = await write_audit(
        env,
        user["id"],
        "clear_history",
        "calculations",
        "",
        {"scope": scope, "deleted": archived},
    )
    return {
        "ok": True,
        "cleared_by": user["id"],
        "deleted": archived,
        "audit_id": audit_id,
    }


@app.get("/api/admin/users")
async def list_users(request: Request):
    await enforce_iam(request, ACTION_READ)
    env = request.scope["env"]
    info = await (
        env.DB.prepare(
            "SELECT u.id, u.username, u.email, u.name, "
            "COALESCE(GROUP_CONCAT(r.slug), '') AS roles "
            "FROM users u "
            "LEFT JOIN user_role_bindings urb ON urb.user_id = u.id "
            "LEFT JOIN roles r ON r.id = urb.role_id "
            "GROUP BY u.id "
            "ORDER BY u.created_at DESC"
        ).run()
    )
    users = []
    for row in to_python(info.results):
        item = to_python(row)
        roles_raw = item.get("roles") or ""
        users.append(
            {
                "id": item["id"],
                "username": item["username"],
                "email": item["email"],
                "name": item["name"],
                "roles": [r for r in roles_raw.split(",") if r],
            }
        )
    return users


@app.put("/api/admin/users/{user_id}/role")
async def assign_role(user_id: str, body: RoleAssignIn, request: Request):
    actor = await enforce_iam(request, ACTION_UPDATE)
    env = request.scope["env"]
    target = await (
        env.DB.prepare("SELECT id FROM users WHERE id = ?").bind(user_id).first()
    )
    if not target:
        raise HTTPException(status_code=404, detail="User not found.")
    role_id = await role_id_by_slug(env, body.role_slug)
    if not role_id:
        raise HTTPException(status_code=404, detail="Role not found.")
    await (
        env.DB.prepare("DELETE FROM user_role_bindings WHERE user_id = ?")
        .bind(user_id)
        .run()
    )
    await (
        env.DB.prepare(
            "INSERT INTO user_role_bindings "
            "(user_id, role_id, assigned_by, assigned_at) "
            "VALUES (?, ?, ?, datetime('now'))"
        )
        .bind(user_id, role_id, actor["id"])
        .run()
    )
    audit_id = await write_audit(
        env,
        actor["id"],
        "assign_role",
        "user_role_bindings",
        user_id,
        {"role_slug": body.role_slug, "role_id": role_id},
    )
    return {
        "ok": True,
        "user_id": user_id,
        "role_slug": body.role_slug,
        "assigned_by": actor["id"],
        "audit_id": audit_id,
    }


@app.delete("/api/admin/users/{user_id}")
async def delete_user(user_id: str, request: Request):
    actor = await enforce_iam(request, ACTION_DELETE)
    env = request.scope["env"]

    if user_id == actor["id"]:
        raise HTTPException(
            status_code=400, detail="You cannot delete your own account."
        )

    target = await (
        env.DB.prepare(
            "SELECT id, username, email, name FROM users WHERE id = ?"
        )
        .bind(user_id)
        .first()
    )
    if not target:
        raise HTTPException(status_code=404, detail="User not found.")
    target_row = to_python(target)

    archived_calcs = await archive_calculations(
        env,
        archived_by=actor["id"],
        archive_reason="user_delete",
        created_by=user_id,
    )
    await (
        env.DB.prepare("DELETE FROM calculations WHERE created_by = ?")
        .bind(user_id)
        .run()
    )
    await (
        env.DB.prepare("DELETE FROM user_role_bindings WHERE user_id = ?")
        .bind(user_id)
        .run()
    )

    hist_id = await write_users_history(
        env,
        user_id=user_id,
        username=str(target_row.get("username") or ""),
        email=str(target_row.get("email") or ""),
        name=str(target_row.get("name") or ""),
        event="delete",
        actor_id=actor["id"],
        detail={"archived_calculations": archived_calcs},
    )

    await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(user_id).run()

    audit_id = await write_audit(
        env,
        actor["id"],
        "delete_user",
        "users",
        user_id,
        {
            "username": target_row.get("username"),
            "email": target_row.get("email"),
            "users_history_id": hist_id,
            "archived_calculations": archived_calcs,
        },
    )
    return {
        "ok": True,
        "deleted_user_id": user_id,
        "deleted_by": actor["id"],
        "users_history_id": hist_id,
        "archived_calculations": archived_calcs,
        "audit_id": audit_id,
    }


@app.get("/api/admin/roles")
async def list_roles(request: Request):
    await enforce_iam(request, ACTION_READ)
    env = request.scope["env"]
    roles_info = await (
        env.DB.prepare(
            "SELECT id, slug, description FROM roles ORDER BY slug"
        ).run()
    )
    features_info = await (
        env.DB.prepare(
            "SELECT id, key, name, description, allow_read, allow_write, "
            "allow_update, allow_delete FROM features ORDER BY key"
        ).run()
    )
    bound_info = await (
        env.DB.prepare(
            "SELECT r.slug AS role_slug, f.key AS feature_key, rfa.action AS action "
            "FROM role_feature_actions rfa "
            "JOIN roles r ON r.id = rfa.role_id "
            "JOIN features f ON f.id = rfa.feature_id"
        ).run()
    )

    catalog = [to_python(row) for row in to_python(features_info.results)]
    enabled: dict[str, set[tuple[str, str]]] = {}
    for row in to_python(bound_info.results):
        item = to_python(row)
        enabled.setdefault(item["role_slug"], set()).add(
            (item["feature_key"], item["action"])
        )

    def cell(role_slug: str, feature: dict, action: str):
        allow_col = f"allow_{action}"
        if not int(feature.get(allow_col) or 0):
            return "N/A"
        return (feature["key"], action) in enabled.get(role_slug, set())

    roles = []
    for row in to_python(roles_info.results):
        role = to_python(row)
        roles.append(
            {
                "id": role["id"],
                "slug": role["slug"],
                "description": role["description"],
                "features": [
                    {
                        "id": feature["id"],
                        "key": feature["key"],
                        "name": feature["name"],
                        "description": feature["description"],
                        "read": cell(role["slug"], feature, ACTION_READ),
                        "write": cell(role["slug"], feature, ACTION_WRITE),
                        "update": cell(role["slug"], feature, ACTION_UPDATE),
                        "delete": cell(role["slug"], feature, ACTION_DELETE),
                    }
                    for feature in catalog
                ],
            }
        )
    return {
        "roles": roles,
        "features": [
            {
                "id": feature["id"],
                "key": feature["key"],
                "name": feature["name"],
                "description": feature["description"],
                "allow_read": bool(int(feature.get("allow_read") or 0)),
                "allow_write": bool(int(feature.get("allow_write") or 0)),
                "allow_update": bool(int(feature.get("allow_update") or 0)),
                "allow_delete": bool(int(feature.get("allow_delete") or 0)),
            }
            for feature in catalog
        ],
    }


@app.put("/api/admin/roles/{role_slug}/features")
async def toggle_role_feature(
    role_slug: str, body: RoleFeatureToggleIn, request: Request
):
    actor = await enforce_iam(request, ACTION_UPDATE)
    env = request.scope["env"]

    role_id = await role_id_by_slug(env, role_slug)
    if not role_id:
        raise HTTPException(status_code=404, detail="Role not found.")

    feature = await (
        env.DB.prepare(
            "SELECT id, key, allow_read, allow_write, allow_update, allow_delete "
            "FROM features WHERE key = ?"
        )
        .bind(body.feature_key)
        .first()
    )
    if not feature:
        raise HTTPException(status_code=404, detail="Feature not found.")

    feature_row = to_python(feature)
    allow_col = f"allow_{body.action}"
    if not int(feature_row.get(allow_col) or 0):
        raise HTTPException(
            status_code=400,
            detail=f"Action '{body.action}' is N/A for feature '{body.feature_key}'.",
        )

    feature_id = feature_row["id"]
    if body.enabled:
        await (
            env.DB.prepare(
                "DELETE FROM role_feature_actions "
                "WHERE role_id = ? AND feature_id = ? AND action = ?"
            )
            .bind(role_id, feature_id, body.action)
            .run()
        )
        await (
            env.DB.prepare(
                "INSERT INTO role_feature_actions "
                "(role_id, feature_id, action, updated_by, updated_at) "
                "VALUES (?, ?, ?, ?, datetime('now'))"
            )
            .bind(role_id, feature_id, body.action, actor["id"])
            .run()
        )
    else:
        await (
            env.DB.prepare(
                "DELETE FROM role_feature_actions "
                "WHERE role_id = ? AND feature_id = ? AND action = ?"
            )
            .bind(role_id, feature_id, body.action)
            .run()
        )

    audit_id = await write_audit(
        env,
        actor["id"],
        "toggle_feature",
        "role_feature_actions",
        f"{role_id}:{feature_id}:{body.action}",
        {
            "role_slug": role_slug,
            "feature_key": body.feature_key,
            "action": body.action,
            "enabled": body.enabled,
        },
    )

    return {
        "ok": True,
        "role_id": role_id,
        "role_slug": role_slug,
        "feature_id": feature_id,
        "feature_key": body.feature_key,
        "action": body.action,
        "enabled": body.enabled,
        "updated_by": actor["id"],
        "audit_id": audit_id,
    }


Default = asgi.entrypoint(app)
