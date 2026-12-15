# The image engine's own code on top of its library image (see Dockerfile).
ARG BASE=modelserver-image-base:latest
FROM ${BASE}

WORKDIR /app
COPY server.py /app/server.py
EXPOSE 8001
ENTRYPOINT ["python", "/app/server.py"]
