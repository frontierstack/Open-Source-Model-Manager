# Image-generation engine, LIBRARIES ONLY: Diffusers and what it needs. Built
# once into the tagged image modelserver-image-base:<hash of this file>; the
# engine's own code goes on top of it from Dockerfile.app, so a change to
# server.py never re-installs the libraries.
# Image-generation engine: Diffusers behind a small HTTP API (server.py).
# Runs diffusion image models (GGUF or safetensors transformers) that the text
# engines cannot load. The webapp starts one container per loaded image model.
FROM python:3.12-slim

ARG TORCH_VERSION=2.15.0
ARG DIFFUSERS_VERSION=0.43.0
ARG TRANSFORMERS_VERSION=5.27.1

ENV PIP_NO_CACHE_DIR=1 PYTHONUNBUFFERED=1 HF_HOME=/cache/huggingface \
    HF_HUB_DISABLE_TELEMETRY=1 TOKENIZERS_PARALLELISM=false

RUN pip install torch==${TORCH_VERSION} torchvision \
 && pip install diffusers==${DIFFUSERS_VERSION} transformers==${TRANSFORMERS_VERSION} \
      accelerate gguf peft safetensors pillow sentencepiece protobuf bitsandbytes \
 && python -c "import torch, diffusers, transformers, gguf, peft; print(torch.__version__, diffusers.__version__, transformers.__version__)"

# Upscaler loader (Real-ESRGAN family), its own layer so the big one above stays cached.
RUN pip install spandrel==0.4.2 && python -c "import spandrel; print('spandrel', spandrel.__version__)"

LABEL modelserver.engine=image modelserver.engine.version=${DIFFUSERS_VERSION}
