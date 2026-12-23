"""Production WSGI entrypoint for Gunicorn / Waitress."""

from backend.api.server import create_app

app = create_app()
