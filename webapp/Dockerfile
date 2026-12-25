FROM node:18

# Build arguments for corporate proxy/SSL environments
# Pass these at build time: docker build --build-arg HTTP_PROXY=http://proxy:port ...
ARG HTTP_PROXY
ARG HTTPS_PROXY
ARG NO_PROXY=localhost,127.0.0.1
ARG NODE_TLS_REJECT_UNAUTHORIZED
ARG PIP_TRUSTED_HOST
ARG PIP_CERT

# Set proxy environment variables if provided
ENV HTTP_PROXY=${HTTP_PROXY}
ENV HTTPS_PROXY=${HTTPS_PROXY}
ENV NO_PROXY=${NO_PROXY}
ENV http_proxy=${HTTP_PROXY}
ENV https_proxy=${HTTPS_PROXY}
ENV no_proxy=${NO_PROXY}

# Node.js SSL configuration (set to 0 to disable SSL verification in corporate environments)
ENV NODE_TLS_REJECT_UNAUTHORIZED=${NODE_TLS_REJECT_UNAUTHORIZED:-1}

# Python/pip SSL configuration
ENV PIP_TRUSTED_HOST=${PIP_TRUSTED_HOST}
ENV PIP_CERT=${PIP_CERT}

WORKDIR /usr/src/app

COPY package*.json .npmrc ./
ENV PATH=/usr/local/bin:$PATH

# Install system dependencies for Playwright Chromium and skill execution
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 python3-pip jq \
    # Virtual display for headed mode (bypasses bot detection)
    xvfb \
    # Playwright Chromium dependencies
    libnss3 \
    libnspr4 \
    libatk1.0-0 \
    libatk-bridge2.0-0 \
    libcups2 \
    libdrm2 \
    libdbus-1-3 \
    libxkbcommon0 \
    libatspi2.0-0 \
    libxcomposite1 \
    libxdamage1 \
    libxfixes3 \
    libxrandr2 \
    libgbm1 \
    libasound2 \
    libpango-1.0-0 \
    libcairo2 \
    fonts-liberation \
    fonts-noto-color-emoji \
    # PDF generation tools (create_pdf, html_to_pdf, read_pdf skills)
    wkhtmltopdf \
    poppler-utils \
    ghostscript \
    enscript \
    pandoc \
    # Image processing tools (ocr_image, convert_image skills)
    tesseract-ocr \
    imagemagick \
    # Database tools (sqlite_query, sqlite_list_tables skills)
    sqlite3 \
    # Video analysis tools (analyze_video skill)
    ffmpeg \
    # Archive extraction tools (extract_archive skill) — unzip/tar/gzip/bzip2/xz
    # are already pulled above; add 7z and unrar for .7z / .rar support.
    p7zip-full \
    unrar-free \
    && rm -rf /var/lib/apt/lists/*

# Install Python libraries for skills (pinned to major versions to prevent breaking changes)
RUN pip3 install --break-system-packages --no-cache-dir \
    huggingface-hub==0.27.* \
    psutil==6.1.* \
    # PDF generation (create_pdf skill)
    reportlab==4.2.* \
    # PDF reading (read_pdf skill)
    PyPDF2==3.0.* \
    # HTML to PDF conversion (html_to_pdf skill)
    weasyprint==63.* \
    # Web scraping with captcha evasion (Scrapling with all dependencies)
    "scrapling[all]>=0.2,<1.0" \
    # AIMem memory compression (TF-IDF dedup, lossy compression, relevance gating)
    tiktoken==0.9.* \
    numpy==2.2.* \
    scikit-learn==1.6.* \
    # Data-analysis skills (csv_describe, spreadsheet_query, chart_plot)
    pandas==2.2.* \
    duckdb==1.2.* \
    matplotlib==3.10.* \
    # Writing-quality skill (readability_score)
    textstat==0.7.* \
    # OCR Python wrapper for the tesseract-ocr binary installed above.
    # The ocr_image skill is NOT sandbox-flagged, so it runs in this
    # container — without pytesseract it fails with "pytesseract and/or
    # PIL not installed".
    pytesseract==0.3.* \
    # Cross-platform screenshot library used by the (non-sandbox)
    # screenshot skill. Tiny pure-Python wheel; harmless if unused.
    mss==9.0.* \
    # TOML reader for the parse_toml skill. Python 3.11+ also ships
    # tomllib in stdlib, but the skill imports tomli first.
    tomli==2.2.* \
    # Embedding engine (embedding_engine.py): account-memory semantic index +
    # tool-router index. model2vec gives fast static CPU embeddings (pure numpy).
    model2vec==0.8.*

# Pre-fetch the embedding model so the first query is fast and the image
# works offline. Non-fatal: if the download is unavailable at build time the
# engine fetches it at boot, or falls back to lexical hashing.
RUN python3 -c "from model2vec import StaticModel; StaticModel.from_pretrained('minishlab/potion-retrieval-32M'); print('[embed] embedding model cached')" \
    || echo "[embed] embedding model prefetch deferred to runtime"

# Install Playwright browsers for Python (shares with Node.js)
RUN python3 -m playwright install chromium

RUN npm install

# Install Playwright browsers (Chromium only for speed)
ENV PLAYWRIGHT_BROWSERS_PATH=/usr/src/app/.playwright
RUN npx playwright install chromium

# Install Patchright's pinned Chromium. Patchright (used by scrapling's
# StealthyFetcher for bot-detection bypass) is pinned to a different chromium
# revision than playwright-core (currently 1217 vs 1208) and refuses to fall
# back to the playwright-installed binary. Without this, every StealthyFetcher
# call fails with `Executable doesn't exist at .playwright/chromium-1217/...`
# and the chat agent loses its strongest anti-bot fetch path.
RUN python3 -m patchright install chromium

# Full Tesseract language coverage (upload-time OCR + in-process ocr paths).
# Base tesseract-ocr ships only eng+osd; non-English OCR needs the language
# packs. Late layer (before COPY) so it stays cached across code changes.
RUN apt-get update && apt-get install -y --no-install-recommends tesseract-ocr-all \
    && rm -rf /var/lib/apt/lists/* \
    && tesseract --list-langs | tail -n +2 | wc -l | xargs -I{} echo "[tesseract] {} languages installed"

# Wider archive/compression coverage for extract_archive (services/
# archiveExtractor.js tries each installed tool per format, in order):
# cabextract (MS Cabinet: MSZIP/LZX/Quantum), unshield (InstallShield cabs),
# msitools (msiextract), innoextract (Inno Setup), unar/lsar (RAR5, StuffIt,
# ACE, ARC, ZOO…), libarchive-tools (bsdtar: rpm/cpio/xar/iso/cab/rar),
# zstd/lz4/lzip/lzop/brotli/ncompress streams, rpm2cpio+cpio, lhasa, arj,
# squashfs-tools. The 7-Zip here is the Debian dfsg build (no RAR codec).
# Python cab/msi libraries for in-process tools: pycab, cabarchive, pymsi
# (only a release candidate is published). Late layer — the Playwright/
# patchright/tesseract layers above stay cached.
RUN apt-get update && apt-get install -y --no-install-recommends \
        cabextract unshield msitools innoextract unar libarchive-tools \
        zstd lz4 lzip lzop brotli ncompress rpm2cpio cpio lhasa arj squashfs-tools \
    && rm -rf /var/lib/apt/lists/* \
    && pip3 install --break-system-packages --no-cache-dir \
        pycab==0.2 cabarchive==0.2.5 pymsi==0.0.0rc1 \
    && python3 -c "import pycab, cabarchive, pymsi; print('[archive] python cab/msi libs OK')" \
    && for b in cabextract unshield msiextract innoextract unar lsar bsdtar zstd lz4 lzip lzop brotli rpm2cpio cpio lha arj unsquashfs; do command -v $b >/dev/null || { echo "[archive] missing $b"; exit 1; }; done

# browser-use (AI browser agent, the browser_agent chat tool). Its own venv:
# it pins exact versions of pydantic/mcp/pillow/idna that must not replace the
# ones Scrapling and the other in-process tools use. It reuses the Chromium
# installed above; services/browserAgentService.js runs it in a throwaway
# container, never in this one.
RUN python3 -m venv --without-pip /opt/browser-use \
    && pip3 --python /opt/browser-use/bin/python install --no-cache-dir browser-use==1.0.1 \
    && /opt/browser-use/bin/python -c "import browser_use, importlib.metadata as m; print('[browser-use]', m.version('browser-use'))"

# Tor client: web tool traffic leaves through Tor (services/webRoute.js runs it
# as a child process; sites that refuse Tor fall back to this host's own IP).
# tor-geoipdb lets ExitNodes pick exits by country.
RUN apt-get update && apt-get install -y --no-install-recommends tor tor-geoipdb \
    && rm -rf /var/lib/apt/lists/* \
    && tor --version | head -1

# wireproxy: a WireGuard tunnel in user space offered as a local SOCKS port.
# services/protonVpn.js runs it for the Proton VPN route (between Tor and this
# host's own IP). No TUN device or extra container privileges needed.
ARG WIREPROXY_VERSION=v1.1.3
ARG WIREPROXY_SHA256=e88c1d090740373fc606c1bafd81d9a5eadc642cce5667616e20e9d7a444f51c
RUN curl -fsSL -o /tmp/wireproxy.tgz "https://github.com/windtf/wireproxy/releases/download/${WIREPROXY_VERSION}/wireproxy_linux_amd64.tar.gz" \
    && echo "${WIREPROXY_SHA256}  /tmp/wireproxy.tgz" | sha256sum -c - \
    && tar -xzf /tmp/wireproxy.tgz -C /usr/local/bin wireproxy \
    && chmod 755 /usr/local/bin/wireproxy && rm -f /tmp/wireproxy.tgz \
    && wireproxy --version

# Docker CLI + buildx: the console's engine upgrade runs
# scripts/engine-upgrade.sh in a helper container started from this image
# (the project directory and the Docker socket are mounted into it).
COPY --from=docker:29-cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker:29-cli /usr/local/libexec/docker/cli-plugins/docker-buildx /usr/local/libexec/docker/cli-plugins/docker-buildx

# model2vec 0.8 accepts any tokenizers release but fails with 1.x ("no attribute
# 'get_vocab'"), which silently dropped the tool router and memory search to
# lexical hashing. A late layer, so the unpinned packages above stay cached.
RUN pip3 install --break-system-packages --no-cache-dir --no-deps "tokenizers==0.22.*" \
    && python3 -c "import model2vec; from tokenizers import Tokenizer; assert hasattr(Tokenizer, 'get_vocab')"
RUN python3 -c "from model2vec import StaticModel; print('[embed] model ok', StaticModel.from_pretrained('minishlab/potion-retrieval-32M').encode(['x']).shape)" \
    || echo "[embed] embedding model prefetch deferred to runtime"

# Google Chrome, the browser people use, and Patchright's driver for it
# (services/playwrightService.js, web_engine.py and the browser agent open pages
# in it, in a normal window on a virtual screen). Playwright's own Chromium is a
# test build a version ahead of every real Chrome, and sites refuse it. The
# bundled browsers above stay as the fallback: Google ships Chrome for amd64
# only, and a build without access to dl.google.com must not fail.
# CHROME_REFRESH changes once a month (update.sh, build.sh), so the image gets a
# current Chrome with the first update of a month.
# CJK and wide-coverage fonts: without them Japanese, Chinese or Korean pages
# are drawn as empty boxes, also in screenshots.
ARG CHROME_REFRESH=1
RUN echo "[chrome] refresh ${CHROME_REFRESH}"; \
    apt-get update && apt-get install -y --no-install-recommends fonts-noto-core fonts-noto-cjk fonts-freefont-ttf; \
    if [ "$(dpkg --print-architecture)" = amd64 ] && curl -fsSL --retry 3 -o /tmp/chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb; then \
        apt-get install -y --no-install-recommends /tmp/chrome.deb && /opt/google/chrome/chrome --version || echo "[chrome] WARNING: install failed; the bundled Chromium reads pages"; \
    else echo "[chrome] WARNING: Google Chrome is not available here; the bundled Chromium reads pages"; fi; \
    rm -rf /tmp/chrome.deb /etc/apt/sources.list.d/google-chrome.list /etc/cron.daily/google-chrome /var/lib/apt/lists/*
# In a folder of its own first: "npm install <one package>" here also moves the
# other packages, and Playwright then looks for browsers this image lacks.
RUN npm install --prefix /tmp/pr --no-audit --no-fund patchright-core@1.58.2 \
    && mv /tmp/pr/node_modules/patchright-core node_modules/ && rm -rf /tmp/pr \
    && node -e "require('patchright-core').chromium.launch; require('htmlparser2'); const f=require('fs').existsSync; if (!f(require('playwright').chromium.executablePath())) throw new Error('playwright has lost its browser')"

COPY . .
RUN npm run build

# Security note: Running as root is required for Docker socket access (/var/run/docker.sock)
# To improve security, consider using a Docker API proxy with restricted permissions

EXPOSE 3001

CMD [ "node", "server.js" ]
