import { useEffect, useRef } from 'react';
import { amplitudesAlongCurve } from '../lib/image';
import { useCurvePath, usePlayer } from '../context/PlayerContext';

export function Spectrum() {
  const { luma, n, probeT, hoverD, setProbeT, setHoverD } = usePlayer();
  const path = useCurvePath();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !luma) {
      return;
    }
    const width = Math.max(280, Math.floor(canvas.parentElement?.clientWidth ?? 280));
    const height = 88;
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
    ctx.fillStyle = '#10131a';
    ctx.fillRect(0, 0, width, height);
    const amps = amplitudesAlongCurve(luma, n, path);
    const barW = width / amps.length;
    for (let i = 0; i < amps.length; i += 1) {
      const amp = amps[i] ?? 0;
      const h = amp * (height - 8);
      const t = i / Math.max(1, amps.length - 1);
      ctx.fillStyle = `hsl(${48 + t * 24}, 92%, ${36 + amp * 40}%)`;
      ctx.fillRect(i * barW, height - h, Math.max(barW, 1), h);
    }
    const probeX = probeT * width;
    ctx.fillStyle = '#58c4dc';
    ctx.fillRect(probeX - 1, 0, 2, height);
    if (hoverD != null && amps.length > 1) {
      const x = (hoverD / (amps.length - 1)) * width;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x - 1, 0, 2, height);
    }
  }, [luma, n, path, probeT, hoverD]);

  return (
    <div className="spectrum">
      <div className="spectrumHeader">
        <span>Frequency line</span>
        <span>low → high</span>
      </div>
      <canvas
        ref={canvasRef}
        onPointerDown={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          if (rect.width <= 0) {
            return;
          }
          const t = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
          setProbeT(t);
          setHoverD(Math.round(t * (n * n - 1)));
        }}
      />
    </div>
  );
}
