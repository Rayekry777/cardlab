"""Optical checks and local print transforms. All distances are in source pixels."""
import cv2 as cv
import numpy as np

cv.setNumThreads(1)
SIZES = {"detail": (1000, 1400), "table": (600, 840), "tile": (250, 350)}


def size(kind, landscape):
    dims = SIZES[kind]
    return dims[::-1] if landscape else dims


def margins(rgb):
    """Locate long coherent jumps within 1.5% of the rim. Never chase an interior frame."""
    short = min(rgb.shape[:2])
    depth = max(3, round(short * .010))
    result = []
    for strip in (rgb, rgb[:, ::-1].transpose(1, 0, 2), rgb[::-1], rgb.transpose(1, 0, 2)):
        edge = strip[:depth+2].astype(np.float32)
        delta = np.abs(edge[2:] - edge[:-2]).max(axis=2)
        # A visible seam can run at a slight angle. Require support from many
        # neighbouring columns, not a single extreme pixel or corner logo.
        support = cv.blur((delta > 30).astype('float32'), (max(5, short//5), 1))
        candidates = np.flatnonzero((support.max(axis=1) > .55) & ((delta > 30).mean(axis=1) > .11))
        result.append(int(candidates[-1]+2) if len(candidates) else 0)
    return result  # top right bottom left


def geometry(rgb, marks, extra=0):
    h, w = rgb.shape[:2]
    if abs(min(w,h)/max(w,h) - 5/7) > .035:
        raise ValueError("Unexpected aspect ratio. Check source framing before rendering.")
    if marks:
        points = np.float32(marks["corners"]) / np.float32(marks["reference"])
        if points.shape != (4,2) or not np.isfinite(points).all() or np.any(points < 0) or np.any(points > 1):
            raise ValueError("Invalid manual corners")
        if np.abs(points - np.float32([[0,0],[1,0],[1,1],[0,1]])).max() > .065:
            raise ValueError("Unsafe corner adjustment. Recheck framing.")
        p = points * [w-1,h-1]
        a,b,c,d = p
        width = int(min(np.linalg.norm(a-b), np.linalg.norm(d-c)))
        height = int(min(np.linalg.norm(a-d), np.linalg.norm(b-c)))
        target = np.float32([[0,0],[width-1,0],[width-1,height-1],[0,height-1]])
        corrected = cv.warpPerspective(rgb, cv.getPerspectiveTransform(p.astype('float32'), target),
                                       (width, height), flags=cv.INTER_CUBIC, borderMode=cv.BORDER_REPLICATE)
        return corrected, {"corners": marks["corners"], "reference": marks["reference"]}
    short = min(h,w)
    # Leave a minimal bleed allowance. Keep it small even when the detected line
    # is the card's own design. The original remains available in the inspector.
    trim = np.minimum(round(.017*short), np.maximum(round(short*.004), np.array(margins(rgb))+1) + extra).tolist()
    t,r,b,l = trim
    return rgb[t:h-b,l:w-r], {"trim": trim}


def sample(rgb, short):
    return cv.resize(rgb, (short*7//5, short) if rgb.shape[1]>rgb.shape[0] else (short, short*7//5),
                     interpolation=cv.INTER_AREA if min(rgb.shape[:2])>short else cv.INTER_CUBIC)


def inspect(rgb):
    """Measure acutance at a common scale. Compare gradient strength before/after
    softening, only at strong edges. Flat backgrounds have little influence."""
    small = sample(rgb, 500)
    gray = cv.cvtColor(small,cv.COLOR_RGB2GRAY)
    def grad(g):
        return cv.magnitude(cv.Sobel(g,cv.CV_32F,1,0), cv.Sobel(g,cv.CV_32F,0,1))
    edge = grad(gray)
    select = (edge > max(65,np.percentile(edge,95)))
    soft = grad(cv.GaussianBlur(gray,(7,7),1.2))
    focus = float(1-soft[select].sum()/max(1.,edge[select].sum())) if select.any() else 0.
    # Distinguish isolated specular spots from a uniformly white card back.
    mono = small.min(axis=2)
    clip = (mono >= 246).astype('uint8')
    spot = cv.blur(clip.astype('float32'),(13,13)) - cv.blur(clip.astype('float32'),(73,73))
    hotspots = (spot>.55) & (cv.blur(gray,(73,73))<194)
    return {"acutance":round(focus,4), "rim":margins(rgb),
            "hotspotPixels":int(hotspots.sum()), "whitePct":round(100*float(clip.mean()),3)}


def paper_light(rgb):
    # Estimate white stock in tiles, rejecting ink and coloured top banners.
    small = sample(rgb, 240)
    h,w = small.shape[:2]
    grid = small.reshape(h//24,24,w//24,24,3).transpose(0,2,1,3,4).reshape(h//24,w//24,-1,3)
    whites = np.percentile(grid,88,axis=2).astype('float32')
    valid = (whites.min(axis=2)>126) & (np.ptp(whites,axis=2)<47)
    valid[:2] = False
    if valid.mean()<.48:
        return None
    neutral = np.median(whites[valid],axis=0)
    whites[~valid] = neutral
    whites = np.clip(whites, neutral-36, neutral+36)
    illumination = cv.GaussianBlur(whites,(5,5),.75)
    return cv.resize(np.clip(245/illumination,.96,1.67),rgb.shape[1::-1],interpolation=cv.INTER_LINEAR)


def suppress_flare(rgb):
    """Attenuate a broad veil around a concentrated achromatic highlight.

    Estimate additive light from the local dark-channel floor. Keep every
    high-frequency detail and avoid reconstructing clipped print.
    """
    thumbnail = sample(rgb, 250)
    floor = thumbnail.min(axis=2)
    smooth = cv.GaussianBlur(floor.astype('float32'),(0,0),2.2)
    background = cv.GaussianBlur(smooth,(0,0),14)
    seed = np.clip((smooth-177)/42,0,1)*np.clip((smooth-background-24)/47,0,1)
    field = cv.GaussianBlur(cv.dilate(seed,np.ones((11,11),'uint8')),(0,0),5)
    ambient = cv.GaussianBlur(cv.erode(smooth,np.ones((11,11),'uint8')),(0,0),4)
    correction = field * np.clip((ambient-34)*.41,0,56)
    veil = cv.resize(correction,rgb.shape[1::-1],interpolation=cv.INTER_LINEAR)
    # Bound the correction in dark areas and near black ink.
    weight = np.minimum(1, rgb.min(axis=2).astype('float32')/100)
    return np.clip(rgb-(veil*weight)[:,:,None]+.5,0,255).astype('uint8')


def balance(rgb, paper, glare):
    """Bounded exposure and white-point correction, never synthesize lettering."""
    light = paper_light(rgb) if paper else None
    if light is not None:
        return np.clip(rgb*light+.5,0,255).astype('uint8')
    low,high = np.percentile(cv.cvtColor(sample(rgb,250),cv.COLOR_RGB2GRAY),[1,99.6])
    black = np.clip(low-11,0,28)
    gain = np.clip(224/max(high-black,1),.98,1.24)
    x = np.arange(256)
    # Toe and shoulder preserve highlights and shadow differences.
    curve = np.interp(x,[0,black+10,175,255],[0,10,min(200,(175-black)*gain),251 if glare else 255])
    balanced = cv.LUT(rgb,np.uint8(np.round(curve)))
    return suppress_flare(balanced) if glare else balanced


def finish(rgb, strength):
    # Luma only. Limit changes near fine type to avoid ringing and haloing.
    y = cv.cvtColor(rgb,cv.COLOR_RGB2GRAY)
    detail = cv.subtract(y,cv.GaussianBlur(y,(5,5),.93),dtype=cv.CV_16S)
    delta = np.clip(np.rint(detail.astype('float32')*strength),-8,8).astype('int16')
    return np.clip(rgb.astype('int16')+delta[:,:,None],0,255).astype('uint8')
