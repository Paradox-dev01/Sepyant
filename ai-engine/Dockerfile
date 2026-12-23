FROM python:3.11-slim

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    SEPYANT_HOST=0.0.0.0 \
    SEPYANT_PORT=8000

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt gunicorn>=22.0.0

COPY backend ./backend
COPY .env.example ./.env.example

EXPOSE 8000

CMD ["gunicorn", "--bind", "0.0.0.0:8000", "--workers", "2", "--threads", "4", "--timeout", "120", "backend.api.wsgi:app"]
