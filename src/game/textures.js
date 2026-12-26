import * as THREE from 'three';

function hash2D(x, y) {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

/**
 * Generates crisp procedural canvas textures for every 3D board theme
 * (zero external image downloads, works fully offline inside single-file bundle).
 */
export function createBoardDeckTexture(theme) {
  const m = theme.materials;
  const w = 512;
  const h = 854;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  // Base fill
  ctx.fillStyle = m.deckBase;
  ctx.fillRect(0, 0, w, h);

  if (m.woodStyle === 'ice') {
    // Subtle frosted ice sheen & skate scuffs
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#edf6fb');
    grad.addColorStop(0.5, m.deckBase);
    grad.addColorStop(1, '#dcecf5');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 1.2;
    for (let i = 0; i < 65; i++) {
      const sx = hash2D(i, 1) * w;
      const sy = hash2D(i, 2) * h;
      const rad = 18 + hash2D(i, 3) * 70;
      const a0 = hash2D(i, 4) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(sx, sy, rad, a0, a0 + 0.55);
      ctx.stroke();
    }
  } else if (m.woodStyle === 'slate') {
    // Fine matte tournament slate grain
    ctx.fillStyle = m.deckGrain;
    for (let i = 0; i < 2400; i++) {
      const px = hash2D(i, 11) * w;
      const py = hash2D(i, 17) * h;
      ctx.globalAlpha = 0.08 + hash2D(i, 23) * 0.14;
      ctx.fillRect(px, py, 2 + hash2D(i, 29) * 3, 1 + hash2D(i, 31) * 2);
    }
    ctx.globalAlpha = 1;
  } else {
    // Realistic longitudinal wood grain fibers
    const strips = 180;
    for (let i = 0; i < strips; i++) {
      const x = (i / strips) * w;
      const wav = Math.sin(i * 0.22) * 0.5 + 0.5;
      ctx.strokeStyle = m.deckGrain;
      ctx.globalAlpha = 0.12 + wav * 0.2 + hash2D(i, 7) * 0.1;
      ctx.lineWidth = 1.5 + hash2D(i, 9) * 3.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      for (let y = 0; y <= h; y += 64) {
        const offset = Math.sin(y * 0.008 + i * 0.13) * 6 + Math.cos(y * 0.02 + i * 0.05) * 2;
        ctx.lineTo(x + offset, y);
      }
      ctx.stroke();
    }
    // Subtle wood plank seam variation
    ctx.globalAlpha = 0.06;
    ctx.fillStyle = m.frameGrain;
    ctx.fillRect(0, 0, w * 0.25, h);
    ctx.fillRect(w * 0.62, 0, w * 0.18, h);
    ctx.globalAlpha = 1;
  }

  // Soft player-side ambient zone tint
  const g1 = ctx.createLinearGradient(0, h, 0, h * 0.55);
  g1.addColorStop(0, m.p1ZoneTint);
  g1.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g1;
  ctx.fillRect(0, h * 0.5, w, h * 0.5);

  const g2 = ctx.createLinearGradient(0, 0, 0, h * 0.45);
  g2.addColorStop(0, m.p2ZoneTint);
  g2.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g2;
  ctx.fillRect(0, 0, w, h * 0.5);

  // Subtle moopok court markings & elastic pull-back lanes
  ctx.strokeStyle = m.stripeColor;
  ctx.fillStyle = m.stripeColor;

  if (m.rinkLines) {
    // Ice / tournament court markings
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 6;
    // Center gate target circle
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, 74, 0, Math.PI * 2);
    ctx.stroke();

    // Blue/accent zone lines
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(0, h * 0.30);
    ctx.lineTo(w, h * 0.30);
    ctx.moveTo(0, h * 0.70);
    ctx.lineTo(w, h * 0.70);
    ctx.stroke();

    // Subtle gate funnel guide chevrons
    ctx.globalAlpha = 0.24;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(w / 2, h * 0.865, 62, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(w / 2, h * 0.135, 62, Math.PI * 0.15, Math.PI * 0.85);
    ctx.stroke();
  } else {
    // Authentic minimalist inlaid wooden court guides
    ctx.globalAlpha = 0.28;
    ctx.lineWidth = 3;
    ctx.strokeRect(22, 22, w - 44, h - 44);

    // Gate lane guide ticks
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, 68, 0, Math.PI * 2);
    ctx.stroke();

    // Subtle elastic pull-zone dashed lines
    ctx.setLineDash([12, 10]);
    ctx.lineWidth = 2.5;
    const bandY1 = h * (0.5 + 5.85 / 16);
    const bandY2 = h * (0.5 - 5.85 / 16);
    ctx.beginPath();
    ctx.moveTo(28, bandY1);
    ctx.lineTo(w - 28, bandY1);
    ctx.moveTo(28, bandY2);
    ctx.lineTo(w - 28, bandY2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Subtle decorative target chevron behind each band
  ctx.globalAlpha = 0.16;
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.moveTo(w / 2 - 44, h * 0.90);
  ctx.lineTo(w / 2, h * 0.835);
  ctx.lineTo(w / 2 + 44, h * 0.90);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(w / 2 - 44, h * 0.10);
  ctx.lineTo(w / 2, h * 0.165);
  ctx.lineTo(w / 2 + 44, h * 0.10);
  ctx.stroke();

  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function createFrameWoodTexture(theme) {
  const m = theme.materials;
  const w = 256;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = m.frameBase;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = m.frameGrain;
  for (let i = 0; i < 90; i++) {
    const y = (i / 90) * h;
    ctx.globalAlpha = 0.15 + hash2D(i, 3) * 0.28;
    ctx.lineWidth = 1.5 + hash2D(i, 6) * 2.5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    for (let x = 0; x <= w; x += 32) {
      ctx.lineTo(x, y + Math.sin(x * 0.04 + i * 0.2) * 3.5);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

export function createPuckCapTexture(spec) {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const c = size / 2;
  ctx.fillStyle = spec.base;
  ctx.fillRect(0, 0, size, size);

  // Fine concentric lathe turning grain
  for (let r = 8; r < c; r += 4) {
    ctx.strokeStyle = r % 8 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Signature recessed inner ring (authentic moopok/carrom tactile disc look)
  ctx.strokeStyle = spec.ring;
  ctx.lineWidth = 12;
  ctx.beginPath();
  ctx.arc(c, c, c * 0.64, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = spec.ring;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(c, c, c * 0.28, 0, Math.PI * 2);
  ctx.stroke();
  ctx.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function createTableMatTexture(theme) {
  const m = theme.materials;
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const grad = ctx.createRadialGradient(size / 2, size / 2, 40, size / 2, size / 2, size * 0.72);
  grad.addColorStop(0, m.tableAccent);
  grad.addColorStop(1, m.tableColor);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Very subtle woven felt / walnut tabletop texture
  ctx.globalAlpha = 0.045;
  ctx.fillStyle = '#ffffff';
  for (let i = 0; i < 1800; i++) {
    ctx.fillRect(hash2D(i, 1) * size, hash2D(i, 2) * size, 2, 2);
  }
  ctx.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
