#!/usr/bin/env python3
"""Image-generation engine: one diffusion model behind a small HTTP API.

The webapp starts one container of this per loaded image model and talks to it
on PORT:

    GET  /health    -> {status: loading|ready|error, stage, error, ...}
    GET  /progress  -> the generation that is running, if any
    POST /generate  -> {prompt, negative_prompt?, width?, height?, mode?, steps?,
                        cfg?, seed?, n?, images?: [base64], output_resolution?}
                       <- {images: [{b64, seed, width, height}], seconds, ...}
    POST /cancel    -> stops the running generation at its next step

Placement: the diffusion transformer and the VAE sit on the roomiest visible GPU,
the text encoder is spread over the remaining ones (and the CPU when they are
too small), so a 16 GB card is enough for the denoising itself.

Configuration (environment):
    IMAGE_MODEL        the transformer: a .gguf file, or a Diffusers folder
    IMAGE_BASE         folder with the base pipeline (text encoder, VAE, processor, scheduler)
    IMAGE_FAMILY       architecture family (general.architecture of the GGUF)
    IMAGE_MODES        JSON: {"name": {"steps", "cfg", "lora"?, "negative"?, "label"?}, ...}
    IMAGE_DEFAULT_MODE the mode used when a request names none
    IMAGE_MAIN_RESERVE_GIB  memory kept free of the text encoder on the denoising GPU
"""
import base64
import collections
import io
import json
import os
import random
import sys
import threading
import time
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("PORT", "8001"))
MODEL = os.environ.get("IMAGE_MODEL", "")
BASE = os.environ.get("IMAGE_BASE", "")
FAMILY = os.environ.get("IMAGE_FAMILY", "qwen_image21")
DEFAULT_MODE = os.environ.get("IMAGE_DEFAULT_MODE", "")
try:
    MODES = json.loads(os.environ.get("IMAGE_MODES", "") or "{}")
except ValueError:
    MODES = {}
MIN_SIDE, MAX_SIDE = 256, 2048
UPSCALER = os.environ.get("IMAGE_UPSCALER", "")          # Real-ESRGAN family model file (x4)
UPSCALE_MAX_SIDE = int(os.environ.get("IMAGE_UPSCALE_MAX_SIDE", "4096"))
UPSCALE_TILE = int(os.environ.get("IMAGE_UPSCALE_TILE", "384"))
MAX_PIXELS = int(os.environ.get("IMAGE_MAX_PIXELS", str(2048 * 2048)))

STATE = {
    "status": "loading", "stage": "starting", "error": None, "startedAt": time.time(), "readyAt": None,
    "family": FAMILY, "model": os.path.basename(MODEL), "devices": [], "modes": {}, "defaultMode": None,
    "supportsEdit": False, "generated": 0, "lastSeconds": None,
}
PROGRESS = {"running": False}
# Ids of requests that were called off. A stop names its own request, so it
# never ends somebody else's picture, and one still waiting is never drawn.
CALLED_OFF = collections.deque(maxlen=200)
GEN_LOCK = threading.Lock()
PIPE = None
RUNTIME = {}


def log(msg):
    print(f"[image] {msg}", flush=True)


def stage(text):
    STATE["stage"] = text
    log(text)


def gib(n):
    return n / (1024 ** 3)


# ---------------------------------------------------------------- families --
def load_qwen_image21():
    """Qwen-Image 2.1: QwenImage21Pipeline (text-to-image and editing)."""
    import torch
    from diffusers import QwenImage21Pipeline, QwenImage21Transformer2DModel, FlowMatchEulerDiscreteScheduler
    from transformers import Qwen3VLForConditionalGeneration

    count = torch.cuda.device_count()
    if count == 0:
        raise RuntimeError("No GPU is visible to the image engine.")
    # The roomiest visible card does the denoising (the webapp chose the cards
    # the same way; the numbering inside the container is not the host's).
    main_idx = max(range(count), key=lambda i: torch.cuda.mem_get_info(i)[0])
    main = torch.device(f"cuda:{main_idx}")
    dtype = torch.bfloat16

    stage("loading the diffusion transformer")
    if os.path.isdir(MODEL):
        transformer = QwenImage21Transformer2DModel.from_pretrained(MODEL, torch_dtype=dtype)
    elif MODEL.lower().endswith(".gguf"):
        from diffusers import GGUFQuantizationConfig
        transformer = QwenImage21Transformer2DModel.from_single_file(
            MODEL, quantization_config=GGUFQuantizationConfig(compute_dtype=dtype),
            config=BASE, subfolder="transformer", torch_dtype=dtype,
        )
    else:
        transformer = QwenImage21Transformer2DModel.from_single_file(
            MODEL, config=BASE, subfolder="transformer", torch_dtype=dtype)
    # Few-step adapters, attached to the transformer itself and BEFORE the
    # pipeline exists: the pipeline-level loader strips the device hooks of a
    # text encoder that is spread over several cards and moves everything to
    # the CPU. They stay separate adapters (not merged), so each request can
    # pick the mode it wants.
    modes = {}
    for name, m in MODES.items():
        lora = m.get("lora")
        if lora:
            if not os.path.isfile(lora):
                log(f"mode {name}: adapter {lora} is missing, mode left out")
                continue
            stage(f"loading the {name} adapter")
            try:
                state = QwenImage21Pipeline.lora_state_dict(os.path.dirname(lora), weight_name=os.path.basename(lora))
                state = state[0] if isinstance(state, tuple) else state
                state = {k: v.to(dtype) for k, v in state.items()}   # shipped as fp32: half the memory in bf16
                transformer.load_lora_adapter(state, prefix="transformer", adapter_name=name)
            except Exception as e:  # noqa: BLE001 - a bad adapter must not stop the model
                traceback.print_exc()
                log(f"mode {name}: adapter failed to load ({type(e).__name__}: {e}), mode left out")
                continue
        modes[name] = {
            "steps": int(m.get("steps", 35)), "cfg": float(m.get("cfg", 1.0)), "lora": bool(lora),
            "negative": m.get("negative"), "label": m.get("label") or name,
        }
    if not modes:
        modes["quality"] = {"steps": 35, "cfg": 5.0, "lora": False, "negative": " ", "label": "Quality"}
    transformer.to(main)
    torch.cuda.synchronize(main)
    used_main = torch.cuda.memory_allocated(main)
    log(f"transformer on {main}, {gib(used_main):.1f} GiB")

    # The text encoder goes wherever there is room: other cards first, then
    # what the first card can spare beyond the denoising, then the CPU.
    stage("loading the text encoder")
    reserve = float(os.environ.get("IMAGE_MAIN_RESERVE_GIB", "6.5"))
    max_memory = {}
    for i in range(count):
        free, _total = torch.cuda.mem_get_info(i)
        spare = gib(free) - (reserve if i == main_idx else 1.2)
        if spare >= 1.5:
            max_memory[i] = f"{spare:.1f}GiB"
    # With enough room on the other cards keep this one for the denoising.
    other = sum(float(v[:-3]) for k, v in max_memory.items() if k != main_idx)
    if other >= 18:
        max_memory.pop(main_idx, None)
    max_memory["cpu"] = os.environ.get("IMAGE_CPU_MEMORY", "40GiB")
    text_encoder = Qwen3VLForConditionalGeneration.from_pretrained(
        # "sequential" fills one card before the next, which leaves the last
        # one mostly free: decoding the finished image needs that room.
        os.path.join(BASE, "text_encoder"), dtype=dtype, device_map="sequential", max_memory=max_memory,
        low_cpu_mem_usage=True,
    )
    text_encoder.eval()
    te_map = getattr(text_encoder, "hf_device_map", None) or {}
    te_places = sorted({str(v) for v in te_map.values()}) or [str(next(text_encoder.parameters()).device)]
    te_device = text_encoder.get_input_embeddings().weight.device
    log(f"text encoder on {', '.join(te_places)} (inputs on {te_device})")
    if "cpu" in te_places or "disk" in te_places:
        log("part of the text encoder is on the CPU: reading the prompt will be slow")

    stage("assembling the pipeline")

    class Pipeline(QwenImage21Pipeline):
        # The components live on different devices, so the generic lookups
        # (first module's device) would pick the wrong one.
        @property
        def _execution_device(self):
            return main

        def _get_qwen_prompt_embeds(self, prompt=None, image=None, device=None):
            out = super()._get_qwen_prompt_embeds(prompt, image, te_device)
            return tuple(t.to(main) if hasattr(t, "to") else t for t in out)

        def _encode_vae_image(self, image, generator):
            return super()._encode_vae_image(image.to(vae_state["device"]), generator).to(main)

    pipe = Pipeline.from_pretrained(BASE, transformer=transformer, text_encoder=text_encoder, torch_dtype=dtype)
    # Decoding a finished image needs a few GB at once. On the denoising card
    # that is what runs it out of memory, so the VAE goes on the card with the
    # most room left (its input is moved over; the image comes back as pixels).
    vae_idx = max(range(count), key=lambda i: torch.cuda.mem_get_info(i)[0])
    if gib(torch.cuda.mem_get_info(vae_idx)[0]) < 4 or vae_idx == main_idx:
        vae_idx = main_idx
    vae_device = torch.device(f"cuda:{vae_idx}")
    pipe.vae.to(vae_device)
    vae_decode = pipe.vae.decode
    vae_state = {"device": vae_device}

    def decode(z, *a, **k):
        try:
            return vae_decode(z.to(vae_state["device"]), *a, **k)
        except torch.OutOfMemoryError:
            # Too large for this card. Remember it, so later requests are
            # scaled under this size instead of failing the same way. (A CPU
            # decode would finish, but takes over five minutes.)
            px = RUNTIME.get("last_pixels")
            if px:
                RUNTIME["learned_max"] = int(min(RUNTIME.get("learned_max", px), px) * 0.8)
                log(f"decoding {px / 1e6:.2f} MP ran out of memory on {vae_state['device']}: pictures are limited to {RUNTIME['learned_max'] / 1e6:.2f} MP from now on")
            raise

    pipe.vae.decode = decode
    log(f"VAE on {vae_device}")
    pipe.set_progress_bar_config(disable=True)

    try:
        transformer.disable_lora()
    except Exception:  # noqa: BLE001 - no adapter loaded
        pass

    RUNTIME.update({
        "torch": torch, "main": main, "active_adapter": None, "vae_state": vae_state,
        "scheduler_default": pipe.scheduler,
        # The few-step adapters were distilled without the terminal stretch of the sigmas.
        "scheduler_turbo": FlowMatchEulerDiscreteScheduler.from_config(pipe.scheduler.config, shift_terminal=None),
    })
    STATE["modes"] = modes
    STATE["defaultMode"] = DEFAULT_MODE if DEFAULT_MODE in modes else next(iter(modes))
    STATE["supportsEdit"] = True
    STATE["devices"] = [
        {"index": i, "name": torch.cuda.get_device_name(i), "usedGiB": round(gib(torch.cuda.memory_allocated(i)), 2)}
        for i in range(count)
    ]
    STATE["placement"] = {"transformer": str(main), "vae": str(vae_device), "textEncoder": te_places}
    return pipe


def generate_qwen_image21(req):
    torch = RUNTIME["torch"]
    pipe = PIPE
    mode_name = req.get("mode") or STATE["defaultMode"]
    if mode_name not in STATE["modes"]:
        raise ValueError(f"Unknown mode '{mode_name}'. Available: {', '.join(STATE['modes'])}")
    mode = STATE["modes"][mode_name]
    steps = int(req.get("steps") or mode["steps"])
    steps = max(1, min(steps, 100))
    cfg = float(req["cfg"]) if req.get("cfg") is not None else mode["cfg"]
    negative = req.get("negative_prompt")
    if negative is None or negative == "":
        negative = mode.get("negative")
    if cfg > 1 and not negative:
        negative = " "   # an empty negative prompt turns guidance off
    if cfg <= 1:
        negative = None

    images = [decode_image(b) for b in (req.get("images") or [])][:4]
    width, height = req.get("width"), req.get("height")
    target = None
    if width and height:
        asked_w, asked_h = int(width), int(height)
        width, height = clamp_size(asked_w, asked_h)
        # Larger than this card can decode: make it at the size that fits and
        # enlarge it afterwards with the upscaling model.
        if upscaler_available() and req.get("upscale") is not False and asked_w * asked_h > width * height * 1.2:
            s_ = min(1.0, UPSCALE_MAX_SIDE / asked_w, UPSCALE_MAX_SIDE / asked_h)
            target = (max(64, int(asked_w * s_) // 8 * 8), max(64, int(asked_h * s_) // 8 * 8))
            # Compose at the SAME shape as the final picture, so enlarging it
            # needs no cropping (1408x768 for a 16:9 target lost its edges).
            width, height = shaped_size(asked_w, asked_h)
    elif not images:
        width, height = 1024, 1024
    else:
        width = height = None   # follows the reference image's shape
    n = max(1, min(int(req.get("n") or 1), 4))
    seed = req.get("seed")
    seed = int(seed) if seed is not None and str(seed) != "" else random.randint(0, 2 ** 31 - 1)

    if mode["lora"]:
        if RUNTIME["active_adapter"] != mode_name:
            pipe.transformer.enable_lora()
            pipe.transformer.set_adapters([mode_name], [1.0])
            RUNTIME["active_adapter"] = mode_name
        pipe.scheduler = RUNTIME["scheduler_turbo"]
    else:
        if RUNTIME["active_adapter"] is not None or not RUNTIME.get("lora_off"):
            try:
                pipe.transformer.disable_lora()
            except Exception:  # noqa: BLE001 - no adapter loaded
                pass
            RUNTIME["active_adapter"] = None
            RUNTIME["lora_off"] = True
        pipe.scheduler = RUNTIME["scheduler_default"]

    PROGRESS.update({"running": True, "step": 0, "steps": steps * n, "startedAt": time.time(), "mode": mode_name,
                     "width": width, "height": height, "phase": "reading the prompt", "cancel": False})

    def on_step(p, i, _t, kwargs):
        PROGRESS["step"] = PROGRESS.get("base", 0) + i + 1
        PROGRESS["phase"] = "denoising"
        if called_off():
            p._interrupt = True
        return kwargs

    for i in range(torch.cuda.device_count()):
        torch.cuda.reset_peak_memory_stats(i)
    out = []
    for k in range(n):
        PROGRESS["base"] = k * steps
        s = seed + k
        kwargs = dict(
            prompt=str(req.get("prompt") or ""), num_inference_steps=steps, true_cfg_scale=cfg,
            use_kv_cache=True, generator=torch.Generator(str(RUNTIME["main"])).manual_seed(s),
            callback_on_step_end=on_step,
        )
        if negative is not None:
            kwargs["negative_prompt"] = negative
        if width and height:
            kwargs.update(width=width, height=height)
        if images:
            kwargs["image"] = images
            kwargs["output_resolution"] = int(req.get("output_resolution") or (max(width, height) if width else 1024))
        RUNTIME["last_pixels"] = (width * height) if width and height else None
        with torch.inference_mode():
            image = pipe(**kwargs).images[0]
        if called_off():
            raise Cancelled()
        goal = target
        if not goal and upscaler_available() and req.get("upscale") is not False:
            # An edit keeps its source's shape; enlarge the result as it is,
            # to a long side asked for or back to the size of a larger source.
            want = int(req.get("upscale_long") or 0)
            if not want and images and req.get("match_source"):
                src_long = max(images[0].width, images[0].height)
                want = src_long if src_long >= max(image.width, image.height) * 1.25 else 0
            if want:
                goal = long_side_size(image.width, image.height, want)
                if images and not req.get("upscale_long"):
                    # Same shape as the source give or take the rounding to the
                    # model's grid: return exactly the source's size, so a
                    # picture edited many times does not drift (3840x2160 -> x2144).
                    sw, sh = images[0].width, images[0].height
                    if abs((sw / sh) / (image.width / image.height) - 1) < 0.03 and max(sw, sh) <= UPSCALE_MAX_SIDE:
                        goal = (sw, sh)
                if goal[0] * goal[1] <= image.width * image.height * 1.2:
                    goal = None
        upscaled = bool(goal)
        if goal:
            PROGRESS["phase"] = "upscaling"
            base = (image.width, image.height)
            t_up = time.time()
            width, height = base   # what the model actually produced
            image = upscale_image(image, goal[0], goal[1])
            log(f"upscaled {base[0]}x{base[1]} -> {image.width}x{image.height} in {time.time() - t_up:.1f}s")
        PROGRESS["phase"] = "encoding the image"
        buf = io.BytesIO()
        image.save(buf, format="PNG")
        out.append({"b64": base64.b64encode(buf.getvalue()).decode(), "seed": s, "width": image.width, "height": image.height})
    return {"images": out, "mode": mode_name, "steps": steps, "cfg": cfg, "edit": bool(images),
            "upscaledFrom": [width, height] if upscaled else None}


def upscale_only(req):
    """Enlarge a picture as it is: no model pass, same content, same shape."""
    if not upscaler_available():
        raise ValueError("No upscaling model is installed for this image engine.")
    images = [decode_image(b) for b in (req.get("images") or [])][:1]
    if not images:
        raise ValueError("upscale_only needs one image.")
    image = images[0].convert("RGB")
    src = (image.width, image.height)
    want = int(req.get("upscale_long") or 0) or min(UPSCALE_MAX_SIDE, max(src) * 2)
    goal = long_side_size(src[0], src[1], want)
    PROGRESS.update({"running": True, "step": 0, "steps": 1, "startedAt": time.time(), "mode": "upscale",
                     "width": goal[0], "height": goal[1], "phase": "upscaling", "cancel": False})
    if goal[0] * goal[1] <= src[0] * src[1]:
        raise ValueError(f"The picture is already {src[0]}x{src[1]}, as large as what was asked for.")
    image = upscale_image(image, goal[0], goal[1])
    log(f"upscaled {src[0]}x{src[1]} -> {image.width}x{image.height} (no model pass)")
    buf = io.BytesIO()
    image.save(buf, format="PNG")
    return {"images": [{"b64": base64.b64encode(buf.getvalue()).decode(), "seed": 0, "width": image.width, "height": image.height}],
            "mode": "upscale", "steps": 0, "cfg": 0, "edit": False, "upscaleOnly": True, "upscaledFrom": [src[0], src[1]]}


FAMILIES = {
    "qwen_image21": (load_qwen_image21, generate_qwen_image21),
}


# ----------------------------------------------------------------- helpers --
class Cancelled(Exception):
    pass


def called_off():
    return bool(PROGRESS.get("cancel")) or (PROGRESS.get("id") is not None and PROGRESS["id"] in CALLED_OFF)


def upscaler_available():
    return bool(UPSCALER) and os.path.isfile(UPSCALER)


def load_upscaler():
    """The upscaling model, loaded on first use onto the decode card (it is
    small: tens of MB of weights, a few GB while a tile runs)."""
    if RUNTIME.get("upscaler") is not None:
        return RUNTIME["upscaler"]
    torch = RUNTIME["torch"]
    from spandrel import ModelLoader
    dev = RUNTIME.get("vae_state", {}).get("device") or RUNTIME["main"]
    model = ModelLoader().load_from_file(UPSCALER)
    model.to(dev).eval()
    RUNTIME["upscaler"] = (model, dev)
    log(f"upscaler {os.path.basename(UPSCALER)} (x{model.scale}) loaded on {dev}")
    return RUNTIME["upscaler"]


def upscale_image(image, target_w, target_h):
    """Enlarge a finished picture with the upscaling model, tile by tile so the
    memory needed does not grow with the picture, then fit it to the size asked for."""
    import numpy as np
    from PIL import Image
    torch = RUNTIME["torch"]
    model, dev = load_upscaler()
    scale = int(model.scale)
    # A source far larger than needed is reduced first: the model multiplies
    # by a fixed factor and the work grows with the source's pixel count.
    need = max(target_w / image.width, target_h / image.height)
    if need < scale / 2 and image.width * image.height > 1500 * 1500:
        f0 = max(need * 2 / scale, 0.25)
        image = image.resize((max(64, round(image.width * f0)), max(64, round(image.height * f0))), Image.LANCZOS)
    src = torch.from_numpy(np.asarray(image.convert("RGB"), dtype=np.float32) / 255.0).permute(2, 0, 1).unsqueeze(0)
    _, _, h, w = src.shape
    out = torch.zeros((3, h * scale, w * scale), dtype=torch.float32)
    tile, pad = UPSCALE_TILE, 24
    ys, xs = list(range(0, h, tile)), list(range(0, w, tile))
    total, done = len(ys) * len(xs), 0
    for y in ys:
        for x in xs:
            if called_off():
                raise Cancelled()
            y0, y1, x0, x1 = max(0, y - pad), min(h, y + tile + pad), max(0, x - pad), min(w, x + tile + pad)
            with torch.inference_mode(), torch.autocast("cuda", dtype=torch.bfloat16, enabled=dev.type == "cuda"):
                piece = model(src[:, :, y0:y1, x0:x1].to(dev)).float().clamp_(0, 1)[0].cpu()
            ty, tx = (y - y0) * scale, (x - x0) * scale
            th, tw = (min(h, y + tile) - y) * scale, (min(w, x + tile) - x) * scale
            out[:, y * scale:y * scale + th, x * scale:x * scale + tw] = piece[:, ty:ty + th, tx:tx + tw]
            done += 1
            PROGRESS["phase"] = f"upscaling ({done}/{total})"
    big = Image.fromarray((out.permute(1, 2, 0).numpy() * 255.0 + 0.5).astype("uint8"))
    if (big.width, big.height) != (target_w, target_h):
        # Fill the target and trim the overhang, so a slightly different shape
        # is cropped by a few pixels instead of stretched.
        f = max(target_w / big.width, target_h / big.height)
        w2, h2 = max(target_w, round(big.width * f)), max(target_h, round(big.height * f))
        big = big.resize((w2, h2), Image.LANCZOS)
        left, top = (w2 - target_w) // 2, (h2 - target_h) // 2
        big = big.crop((left, top, left + target_w, top + target_h))
    return big


def pixel_limit():
    """Largest picture the decode card can finish right now. Decoding cannot be
    split over cards and grows with the pixel count: measured 6.6 GiB at
    1024x1024, so the free memory on that card sets the limit."""
    limit = MAX_PIXELS
    torch, dev = RUNTIME.get("torch"), RUNTIME.get("vae_state", {}).get("device")
    if torch is not None and dev is not None and dev.type == "cuda":
        free = gib(torch.cuda.mem_get_info(dev.index)[0]) + gib(torch.cuda.memory_reserved(dev.index) - torch.cuda.memory_allocated(dev.index))
        if dev == RUNTIME.get("main"):
            free -= 1.5   # the denoising's own working memory is still held
        # 0.7: the cost grows faster than the pixel count (2.1 MP did not fit in 14.5 GiB).
        limit = min(limit, int(max(0.25, (free - 0.8) / 6.6) * 1024 * 1024 * 0.7))
    return min(limit, RUNTIME.get("learned_max", limit))


def clamp_size(width, height):
    """Fit a requested size to what can be made, keeping its shape."""
    width, height = max(64, width), max(64, height)
    scale = min(1.0, (pixel_limit() / (width * height)) ** 0.5, MAX_SIDE / width, MAX_SIDE / height)
    width, height = int(width * scale), int(height * scale)
    return max(MIN_SIDE, width // 16 * 16), max(MIN_SIDE, height // 16 * 16)


def shaped_size(asked_w, asked_h):
    """Largest size the model can make with (as near as possible) the SHAPE
    asked for. Sides are multiples of 16, so only some sizes keep a shape
    exactly: 16:9 has 1280x720 but not 1408x768."""
    limit = min(pixel_limit(), MAX_SIDE * MAX_SIDE)
    ratio = asked_w / asked_h
    best = None
    for h in range(MIN_SIDE, MAX_SIDE + 1, 16):
        w = int(round(h * ratio / 16)) * 16
        if w < MIN_SIDE or w > MAX_SIDE or w * h > limit:
            continue
        err = abs(w / h - ratio) / ratio
        # an exact shape at 70% of the pixels beats a 3% crop at 100%
        score = (w * h / limit) - err * 30
        if best is None or score > best[0]:
            best = (score, w, h)
    return (best[1], best[2]) if best else clamp_size(asked_w, asked_h)


def long_side_size(w, h, long_side):
    """The size with this long side and exactly the picture's own shape."""
    long_side = max(64, min(int(long_side), UPSCALE_MAX_SIDE))
    f = long_side / max(w, h)
    return max(2, round(w * f / 2) * 2), max(2, round(h * f / 2) * 2)


def decode_image(data):
    from PIL import Image
    if isinstance(data, str) and data.startswith("data:"):
        data = data.split(",", 1)[1]
    try:
        img = Image.open(io.BytesIO(base64.b64decode(data)))
        img.load()
        return img.convert("RGBA")
    except Exception:  # noqa: BLE001 - damaged, or not a picture at all
        raise ValueError("The picture could not be read. Use a PNG, JPEG or WebP file.") from None


def free_cuda():
    torch = RUNTIME.get("torch")
    if torch is not None:
        try:
            torch.cuda.empty_cache()
        except Exception:  # noqa: BLE001
            pass


def load():
    global PIPE
    try:
        if FAMILY not in FAMILIES:
            raise RuntimeError(f"The image engine has no loader for '{FAMILY}' models yet. Supported: {', '.join(FAMILIES)}.")
        if not MODEL or not os.path.exists(MODEL):
            raise RuntimeError(f"Model file not found: {MODEL}")
        if not BASE or not os.path.isfile(os.path.join(BASE, "model_index.json")):
            raise RuntimeError(f"Base pipeline folder is incomplete: {BASE}")
        PIPE = FAMILIES[FAMILY][0]()
        STATE.update({"status": "ready", "stage": "ready", "readyAt": time.time()})
        log(f"ready in {time.time() - STATE['startedAt']:.0f}s, modes: {', '.join(STATE['modes'])} (default {STATE['defaultMode']})")
    except Exception as e:  # noqa: BLE001 - reported through /health, then the container exits
        traceback.print_exc()
        STATE.update({"status": "error", "error": f"{type(e).__name__}: {e}"})
        log(f"ERROR loading the model: {type(e).__name__}: {e}")
        time.sleep(20)   # leave the error readable through /health before the container dies
        os._exit(1)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *_args):
        pass

    def send_json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/health":
            torch = RUNTIME.get("torch")
            state = dict(STATE)
            if torch is not None and STATE["status"] == "ready":
                state["devices"] = [
                    {**d, "usedGiB": round(gib(torch.cuda.memory_allocated(d["index"])), 2),
                     "peakGiB": round(gib(torch.cuda.max_memory_allocated(d["index"])), 2)}
                    for d in STATE["devices"]
                ]
            state["busy"] = PROGRESS.get("running", False)
            if STATE["status"] == "ready":
                state["maxPixels"] = pixel_limit()
                state["upscaler"] = os.path.basename(UPSCALER) if upscaler_available() else None
                state["upscaleMaxSide"] = UPSCALE_MAX_SIDE if upscaler_available() else None
            return self.send_json(200, state)
        if path == "/progress":
            p = {k: v for k, v in PROGRESS.items() if k not in ("base", "cancel", "id")}
            if p.get("running"):
                p["elapsed"] = round(time.time() - p.get("startedAt", time.time()), 1)
            return self.send_json(200, p)
        return self.send_json(404, {"error": "not found"})

    def do_POST(self):
        path = self.path.split("?")[0]
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b"{}"
        if path == "/cancel":
            try:
                rid = json.loads(raw or b"{}").get("id")
            except (ValueError, AttributeError):
                rid = None
            if rid:
                CALLED_OFF.append(str(rid))
                return self.send_json(200, {"cancelling": True})
            if PROGRESS.get("running"):
                PROGRESS["cancel"] = True
            return self.send_json(200, {"cancelling": bool(PROGRESS.get("running"))})
        if path != "/generate":
            return self.send_json(404, {"error": "not found"})
        if STATE["status"] != "ready":
            return self.send_json(503, {"error": f"The image model is still loading ({STATE['stage']})." if STATE["status"] == "loading" else STATE.get("error")})
        try:
            req = json.loads(raw or b"{}")
        except ValueError:
            return self.send_json(400, {"error": "Body must be JSON."})
        only_upscale = bool(req.get("upscale_only"))
        if not only_upscale and not str(req.get("prompt") or "").strip():
            return self.send_json(400, {"error": "prompt is required."})
        with GEN_LOCK:
            started = time.time()
            PROGRESS["id"] = str(req["request_id"]) if req.get("request_id") else None
            try:
                if called_off():
                    raise Cancelled()   # stopped while it waited its turn
                result = upscale_only(req) if only_upscale else FAMILIES[FAMILY][1](req)
                result["seconds"] = round(time.time() - started, 2)
                STATE["generated"] += len(result["images"])
                STATE["lastSeconds"] = result["seconds"]
                log(f"generated {len(result['images'])} image(s) in {result['seconds']}s "
                    f"({result['mode']}, {result['steps']} steps, {result['images'][0]['width']}x{result['images'][0]['height']}{', edit' if result['edit'] else ''})")
                return self.send_json(200, result)
            except Cancelled:
                log("generation cancelled")
                return self.send_json(499, {"error": "Cancelled.", "cancelled": True})
            except ValueError as e:
                return self.send_json(400, {"error": str(e)})
            except Exception as e:  # noqa: BLE001
                traceback.print_exc()
                msg = f"{type(e).__name__}: {e}"
                if "out of memory" in msg.lower():
                    msg = "This picture is too large for the GPU that finishes it. Ask for a smaller size; later requests are scaled down automatically."
                log(f"ERROR generating: {msg}")
                return self.send_json(500, {"error": msg[:600]})
            finally:
                PROGRESS.clear()
                PROGRESS["running"] = False
                free_cuda()


if __name__ == "__main__":
    # As PID 1 a plain Python process ignores SIGTERM, so a stop waited out the
    # whole grace period before being killed.
    import signal
    signal.signal(signal.SIGTERM, lambda *_: os._exit(0))
    log(f"model {MODEL} (family {FAMILY}), base {BASE}, port {PORT}")
    threading.Thread(target=load, daemon=True).start()
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
