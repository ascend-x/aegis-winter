FROM python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 AEGIS_DATA=/tmp/aegis HOME=/tmp
COPY requirements.txt .
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 && rm -rf /var/lib/apt/lists/* \
    && pip install --disable-pip-version-check --no-cache-dir --extra-index-url https://abetlen.github.io/llama-cpp-python/whl/cpu --only-binary llama-cpp-python -r requirements.txt
COPY models models
COPY out out
COPY backend backend
USER 10001:10001
CMD ["uvicorn","backend.fargate:app","--host","0.0.0.0","--port","8000","--proxy-headers","--forwarded-allow-ips","10.90.0.0/16","--limit-concurrency","128","--timeout-graceful-shutdown","25"]
