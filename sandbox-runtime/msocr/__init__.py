"""msocr: reading the text in a picture (the ocr_image skill and the chat's
upload step are thin wrappers over it).

Two readers. PP-OCR (RapidOCR on onnxruntime, models inside the wheel, no
network) finds each line of text and reads it; it copes with handwriting,
photos of paper, ruled lines and uneven light. Tesseract stays for the
scripts PP-OCR's model does not cover and as a second reading when the first
one is weak.
"""
from .engine import read_image, VERSION  # noqa: F401
