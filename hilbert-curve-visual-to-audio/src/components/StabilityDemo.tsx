import { useEffect, useRef } from 'react';
import { d2xy, gridSize } from '../lib/curves';
import { usePlayer } from '../context/PlayerContext';

const ORDERS = [3, 4, 5, 6, 7];

export function StabilityDemo() {
  const { probeT } = usePlayer();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    const cell = 52;
    const gap = 10;
    const width = ORDERS.length * cell + (ORDERS.length - 1) * gap;
    const height = cell;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ORDERS.forEach((order, index) => {
      const n = gridSize(order);
      const originX = index * (cell + gap);
      const size = cell;
      ctx.fillStyle = '#10131a';
      ctx.fillRect(originX, 0, size, size);
      const d = Math.round(probeT * (n * n - 1));
      const [x, y] = d2xy(order, d);
      const px = originX + ((x + 0.5) / n) * size;
      const py = ((n - 1 - y + 0.5) / n) * size;
      ctx.fillStyle = '#58c4dc';
      ctx.beginPath();
      ctx.arc(px, py, Math.max(2.2, size / n), 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.18)';
      ctx.strokeRect(originX + 0.5, 0.5, size - 1, size - 1);
    });
  }, [probeT]);

  return (
    <div className="stability">
      <p className="stabilityCopy">
        Same point on the frequency line, drawn at higher resolution. It stays in the same part of the square.
      </p>
      <canvas ref={canvasRef} />
      <div className="stabilityLabels">
        {ORDERS.map((order) => (
          <span key={order}>{order}</span>
        ))}
      </div>
    </div>
  );
}
