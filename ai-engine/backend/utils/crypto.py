import base64
import hashlib
import hmac
import os
import secrets

from backend.config import get_master_key

try:
    from cryptography.fernet import Fernet, InvalidToken
    _HAS_FERNET = True
except ImportError:
    _HAS_FERNET = False


def _fernet_instance() -> "Fernet":
    digest = hashlib.sha256(get_master_key().encode("utf-8")).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def encrypt_secret(plaintext: str) -> str:
    """Encrypt sensitive credentials (BYOK keys, test vault passwords) at rest."""
    if not plaintext:
        return ""
    if _HAS_FERNET:
        return "fernet:" + _fernet_instance().encrypt(plaintext.encode("utf-8")).decode("ascii")
    # Fallback XOR stream + HMAC-SHA256 if cryptography is not installed
    key = hashlib.sha256(get_master_key().encode("utf-8")).digest()
    nonce = os.urandom(16)
    raw = plaintext.encode("utf-8")
    pad = hashlib.sha256(key + nonce).digest()
    cipher = bytes(b ^ pad[i % len(pad)] for i, b in enumerate(raw))
    mac = hmac.new(key, nonce + cipher, hashlib.sha256).digest()
    return "hmac:" + base64.urlsafe_b64encode(nonce + mac + cipher).decode("ascii")


def decrypt_secret(token: str) -> str:
    """Decrypt a secret previously encrypted with encrypt_secret."""
    if not token:
        return ""
    if token.startswith("fernet:"):
        if not _HAS_FERNET:
            raise RuntimeError("cryptography package required to decrypt Fernet tokens")
        try:
            return _fernet_instance().decrypt(token[7:].encode("ascii")).decode("utf-8")
        except InvalidToken as exc:
            raise ValueError("Invalid encryption key or corrupted secret") from exc
    if token.startswith("hmac:"):
        raw = base64.urlsafe_b64decode(token[5:].encode("ascii"))
        nonce, mac, cipher = raw[:16], raw[16:48], raw[48:]
        key = hashlib.sha256(get_master_key().encode("utf-8")).digest()
        expected = hmac.new(key, nonce + cipher, hashlib.sha256).digest()
        if not hmac.compare_digest(mac, expected):
            raise ValueError("Secret integrity check failed")
        pad = hashlib.sha256(key + nonce).digest()
        return bytes(b ^ pad[i % len(pad)] for i, b in enumerate(cipher)).decode("utf-8")
    return token


def hash_password(password: str, salt: str | None = None) -> str:
    salt = salt or secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000)
    return f"pbkdf2_sha256${salt}${dk.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        alg, salt, expected = stored.split("$", 2)
        if alg != "pbkdf2_sha256":
            return False
        dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000)
        return hmac.compare_digest(dk.hex(), expected)
    except Exception:
        return False


def mask_secret(secret: str) -> str:
    if not secret:
        return ""
    if len(secret) <= 8:
        return "*" * len(secret)
    return secret[:4] + "..." + secret[-4:]
