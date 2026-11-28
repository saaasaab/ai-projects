import { useEffect, useLayoutEffect, useRef, type PointerEvent } from 'react';
import { frequencyForIndex, octaveBandForFrequency } from '../lib/audio';
import { drawBounce, type BounceState } from '../lib/bounce';
import { d2xy, xy2d } from '../lib/curves';
import { lumaToImageData } from '../lib/image';
import { useCurvePath, usePlayer } from '../context/PlayerContext';

function cellFromPointer(
  event: PointerEvent<HTMLCanvasElement>,
  n: number,
): [number, number] | null {
  const canvas = event.currentTarget;
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return null;
  }
  const px = ((event.clientX - rect.left) / rect.width) * n;
  const pyTop = ((event.clientY - rect.top) / rect.height) * n;
  const x = Math.min(n - 1, Math.max(0, Math.floor(px)));
  const yTop = Math.min(n - 1, Math.max(0, Math.floor(pyTop)));
  const y = n - 1 - yTop;
  return [x, y];
}

function prepareCanvas(canvas: HTMLCanvasElement): { ctx: CanvasRenderingContext2D; size: number } | null {
  const size = Math.min(720, Math.floor(canvas.parentElement?.clientWidth ?? 720));
  if (size <= 0) {
    return null;
  }
  const dpr = window.devicePixelRatio || 1;
  const pixels = Math.floor(size * dpr);
  if (canvas.width !== pixels || canvas.height !== pixels) {
    canvas.width = pixels;
    canvas.height = pixels;
    canvas.style.width = `${size}px`;
    canvas.style.height = `${size}px`;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return null;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, size };
}

function drawMarkers(
  ctx: CanvasRenderingContext2D,
  size: number,
  n: number,
  order: number,
  probeT: number,
  hoverD: number | null,
): void {
  const cell = size / n;
  const count = n * n;
  const probeIndex = Math.round(probeT * (count - 1));
  const [probeX, probeY] = d2xy(order, probeIndex);
  ctx.fillStyle = '#58c4dc';
  ctx.beginPath();
  ctx.arc((probeX + 0.5) * cell, (n - 1 - probeY + 0.5) * cell, Math.max(3, cell * 0.28), 0, Math.PI * 2);
  ctx.fill();
  if (hoverD == null) {
    return;
  }
  const [hx, hy] = d2xy(order, hoverD);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(1.5, cell * 0.12);
  ctx.strokeRect(hx * cell, (n - 1 - hy) * cell, cell, cell);
}

export function Stage() {
  const { luma, n, order, probeT, hoverD, setHoverD, sourceKind, presetId, bounceStateRef } = usePlayer();
  const path = useCurvePath();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bouncing = sourceKind === 'preset' && presetId === 'bounce';
  const overlayRef = useRef({ n, order, probeT, hoverD });
  overlayRef.current = { n, order, probeT, hoverD };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !luma || bouncing) {
      return;
    }
    const surface = prepareCanvas(canvas);
    if (!surface) {
      return;
    }
    const { ctx, size } = surface;
    ctx.fillStyle = '#07080c';
    ctx.fillRect(0, 0, size, size);
    const image = lumaToImageData(luma, n);
    const off = document.createElement('canvas');
    off.width = n;
    off.height = n;
    const offCtx = off.getContext('2d');
    if (!offCtx) {
      return;
    }
    offCtx.putImageData(image, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(off, 0, 0, size, size);

    const cell = size / n;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    if (n <= 96) {
      ctx.strokeStyle = 'rgba(255, 230, 0, 0.92)';
      ctx.lineWidth = Math.max(1.2, cell * 0.18);
      ctx.beginPath();
      path.forEach(([x, y], index) => {
        const px = (x + 0.5) * cell;
        const py = (n - 1 - y + 0.5) * cell;
        if (index === 0) {
          ctx.moveTo(px, py);
          return;
        }
        ctx.lineTo(px, py);
      });
      ctx.stroke();
    }

    drawMarkers(ctx, size, n, order, probeT, hoverD);
  }, [bouncing, luma, n, path, probeT, order, hoverD]);

  useLayoutEffect(() => {
    if (!bouncing) {
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    let raf = 0;
    const paint = (state: BounceState) => {
      const surface = prepareCanvas(canvas);
      if (!surface) {
        return;
      }
      const { ctx, size } = surface;
      drawBounce(ctx, size, size, state);
      const overlay = overlayRef.current;
      drawMarkers(ctx, size, overlay.n, overlay.order, overlay.probeT, overlay.hoverD);
    };
    paint(bounceStateRef.current);
    const loop = () => {
      paint(bounceStateRef.current);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [bouncing, bounceStateRef]);

  const count = n * n;
  let hoverLabel = 'Hover a pixel to hear where it lives on the line.';
  if (bouncing) {
    hoverLabel = 'A shape sweeps the frame and bounces off the edges. A corner hit swaps circle, square, and triangle.';
  }
  if (hoverD != null) {
    const freq = frequencyForIndex(hoverD, count);
    const [low, high] = octaveBandForFrequency(freq);
    hoverLabel = `Pixel ${hoverD + 1} / ${count}  ·  ${freq.toFixed(1)} Hz  ·  octave ${low.toFixed(0)}–${high.toFixed(0)}`;
  }

  return (
    <section className="stage">
      <canvas
        ref={canvasRef}
        onPointerMove={(event) => {
          const cell = cellFromPointer(event, n);
          if (!cell) {
            return;
          }
          setHoverD(xy2d(order, cell[0], cell[1]));
        }}
        onPointerLeave={() => setHoverD(null)}
      />
      <p className="stageHint">{hoverLabel}</p>
    </section>
  );
}
