import { useEffect } from 'react';
import { usePlayer } from '../context/PlayerContext';
import { Controls } from './Controls';
import { Stage } from './Stage';

export function Player() {
  const { togglePlaying } = usePlayer();

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.code !== 'Space') {
        return;
      }
      const target = event.target;
      if (target instanceof HTMLInputElement || target instanceof HTMLButtonElement) {
        return;
      }
      event.preventDefault();
      void togglePlaying();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [togglePlaying]);

  return (
    <div className="appShell">
      <header className="hero">
        <p className="kicker">Space-filling curves</p>
        <h1>See with your ears</h1>
        <p className="lede">
          Each pixel is a unique frequency. Brightness is loudness. A Hilbert curve weaves the 2D
          image onto a 1D frequency line so nearby pitches stay nearby in space, and a sharper camera
          only fine-tunes what you already learned.
        </p>
      </header>
      <div className="layout">
        <Stage />
        <Controls />
      </div>
    </div>
  );
}
