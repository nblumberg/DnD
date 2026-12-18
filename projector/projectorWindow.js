const image = document.getElementById('image');
const ring = document.getElementById('pointerRing');
const defaultImage = 'https://images.ctfassets.net/swt2dsco9mfe/5hvcpZM9EuL4dYa9cnPfW2/9a62a131d86b308bf7a114ebca4fbf64/c9yJAEn8GDeHWqD-hero-bg.jpg?q=70&w=1920';
image.src = defaultImage;

// Must match RING_FRACTION in index.js: the ring is this fraction of the picture's shorter side.
const RING_FRACTION = 0.1;
let pointer = null; // { x, y } as fractions (0-1) of the picture, or null when nobody is pointing

// Where the picture really sits inside the object-fit: contain <img> (excluding the letterbox bars).
function pictureRect() {
    if (!image.naturalWidth || !image.naturalHeight) {
        return null;
    }
    const scale = Math.min(image.offsetWidth / image.naturalWidth, image.offsetHeight / image.naturalHeight);
    const width = image.naturalWidth * scale;
    const height = image.naturalHeight * scale;
    return {
        left: image.offsetLeft + (image.offsetWidth - width) / 2,
        top: image.offsetTop + (image.offsetHeight - height) / 2,
        width,
        height,
    };
}

function renderRing() {
    const rect = pictureRect();
    if (!pointer || !rect) {
        ring.hidden = true;
        return;
    }
    const size = Math.max(24, Math.min(rect.width, rect.height) * RING_FRACTION);
    ring.style.width = ring.style.height = `${size}px`;
    ring.style.left = `${rect.left + pointer.x * rect.width}px`;
    ring.style.top = `${rect.top + pointer.y * rect.height}px`;
    ring.hidden = false;
}

window.addEventListener('message', (event) => {
    const { data } = event;
    if (!data || data.type !== 'projector') {
        return;
    }
    if (data.url) {
        pointer = null;
        image.src = data.url;
        renderRing();
    }
    if ('pointer' in data) {
        pointer = data.pointer;
        renderRing();
    }
});

window.addEventListener('resize', renderRing);
image.addEventListener('load', renderRing);
