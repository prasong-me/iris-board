FROM python:3.11-slim

WORKDIR /app
ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1

COPY runtime_src/requirements.txt ./runtime_src/requirements.txt
RUN pip install --no-cache-dir -r runtime_src/requirements.txt

COPY runtime_src ./runtime_src
COPY web ./web
COPY server.py ./

# Fly/Render/Railway inject $PORT; default to 8140 locally
ENV PORT=8140
EXPOSE 8140
CMD ["sh", "-c", "uvicorn server:app --host 0.0.0.0 --port ${PORT}"]
