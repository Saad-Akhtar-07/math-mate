FROM python:3.13-slim-trixie

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /workspace

COPY backend/requirements.txt /workspace/backend/requirements.txt
RUN python -m pip install --no-cache-dir -r /workspace/backend/requirements.txt

COPY backend /workspace/backend
COPY data /workspace/data

RUN addgroup --system mathmate \
    && adduser --system --ingroup mathmate --home /home/mathmate mathmate \
    && chown -R mathmate:mathmate /workspace

USER mathmate

EXPOSE 8000

CMD ["python", "-m", "uvicorn", "backend.app.main:app", "--host", "0.0.0.0", "--port", "8000"]
