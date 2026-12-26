"""WebP writer for tiles that repeat. Lossy WebP keeps colour at half resolution and smooths block edges, but not across the picture
border, so a perfectly periodic tile comes back with a faint line along its edges. Remedy: next to the border the colour is averaged over
four pixels and the brightness over one to two pixels on either side, so that both sides decode to the same value."""
import cv2
import numpy as np

def _yuv(i): return cv2.cvtColor(i.astype(np.float32), cv2.COLOR_BGR2YUV)
def _enc(i, q): return cv2.imencode('.webp', i, [cv2.IMWRITE_WEBP_QUALITY, q])[1]

def _level_border(img):
    """img 0..255 float, BGR"""
    y = _yuv(img / 255.)
    for ax in (0, 1):
        s = np.moveaxis(y, ax, 0); m = np.mean([s[k] for k in range(-4, 4)], 0)
        for k in range(-4, 4): s[k][..., 1:] = m[..., 1:]
        for k, w in ((0, .9), (1, .4)):
            m = (s[k][..., 0] + s[-1 - k][..., 0]) / 2
            for j in (k, -1 - k): s[j][..., 0] = s[j][..., 0] * (1 - w) + m * w
    return np.clip(cv2.cvtColor(y, cv2.COLOR_YUV2BGR) * 255, 0, 255)

def _border(d):
    """jump across the border relative to the jumps inside, the worse of the two directions"""
    d = d.astype(np.float32); r = []
    for ax in (0, 1):
        s = np.moveaxis(d, ax, 0); r.append(np.abs(s[0] - s[-1]).mean() / (np.abs(s[1:] - s[:-1]).mean() + .5))
    return max(r)

def write(path, img, kb=None, quality=None, soften=.55):
    """returns the WebP quality used"""
    img = np.asarray(img, np.float32); gray = img.ndim == 2
    if soften: img = cv2.GaussianBlur(np.pad(img, ((4, 4), (4, 4)) + ((0, 0),) * (img.ndim - 2), mode='wrap'), (0, 0), soften)[4:-4, 4:-4]   # WebP wastes bits on pixel noise
    if gray: img = np.dstack([img] * 3)
    img = np.clip(_level_border(img) + .5, 0, 255).astype(np.uint8); q = quality
    if q is None:                                                          # best quality that fits the size budget
        lo, hi, q = 8, 88, 8
        while lo <= hi:
            m = (lo + hi) // 2
            if len(_enc(img, m)) <= kb * 1000: q, lo = m, m + 1
            else: hi = m - 1
    # analysis by synthesis: pre-correct the outer pixels by what the codec did to them, keep the variant with the quietest border
    w = np.zeros(img.shape[:2], np.float32)
    for k, v in ((0, 1.), (1, .7), (2, .4), (3, .2)): w[[k, -1 - k], :] = np.maximum(w[[k, -1 - k], :], v); w[:, [k, -1 - k]] = np.maximum(w[:, [k, -1 - k]], v)
    data = _enc(img, q); dec = cv2.imdecode(data, 1); best = (_border(dec), data); trial = img.astype(np.float32)
    for _ in range(2):
        trial = np.clip(trial - .5 * (dec.astype(np.float32) - img) * w[..., None], 0, 255); data = _enc((trial + .5).astype(np.uint8), q); dec = cv2.imdecode(data, 1)
        best = min(best, (_border(dec), data), key=lambda t: t[0])
    open(path, 'wb').write(best[1].tobytes()); return q
