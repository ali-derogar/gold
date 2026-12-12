ARG DOCKER_MIRROR=docker.abrha.net
FROM ${DOCKER_MIRROR}/library/python:3.12-slim
WORKDIR /app
COPY backend/requirements.txt ./requirements.txt
ARG PYPI_INDEX_URL=https://mirror-pypi.runflare.com/simple
RUN pip install --no-cache-dir --index-url "${PYPI_INDEX_URL}" -r requirements.txt
COPY backend ./backend
COPY data ./data
RUN useradd --create-home zarrin
USER zarrin
EXPOSE 8000
CMD ["uvicorn", "backend.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips=*"]
