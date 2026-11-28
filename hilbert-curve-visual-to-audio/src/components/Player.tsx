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
          Each pixel has its own pitch, from 220 Hz to 14080 Hz. The same number of pitches sit in
          each octave: as many between 220 and 440 as between 440 and 880, and on up. Loudness follows
          how much the pixel changed, and a pitch fades out when its pixel stops changing.
        </p>
      </header>
      <div className="layout">
        <Stage />
        <Controls />
      </div>
    </div>
  );
}
