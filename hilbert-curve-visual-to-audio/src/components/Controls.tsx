import { useRef } from 'react';
import { PRESETS } from '../lib/image';
import { usePlayer } from '../context/PlayerContext';
import { Spectrum } from './Spectrum';
import { StabilityDemo } from './StabilityDemo';

export function Controls() {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const {
    order,
    mode,
    volume,
    invert,
    playing,
    sourceKind,
    presetId,
    fileName,
    probeT,
    setOrder,
    setMode,
    setVolume,
    setInvert,
    setPreset,
    setProbeT,
    togglePlaying,
    loadFile,
    startCamera,
  } = usePlayer();

  let sourceLabel = `Preset · ${PRESETS.find((item) => item.id === presetId)?.label ?? presetId}`;
  if (sourceKind === 'camera') {
    sourceLabel = 'Live camera';
  } else if (sourceKind === 'file' && fileName) {
    sourceLabel = fileName;
  }

  return (
    <aside className="controls">
      <Spectrum />

      <div className="controlBlock">
        <button className="playButton" type="button" onClick={() => void togglePlaying()}>
          {playing ? 'Stop' : 'Play image as sound'}
        </button>
        <p className="sourceLabel">{sourceLabel}</p>
      </div>

      <div className="controlBlock">
        <span className="label">Listen</span>
        <div className="segment">
          <button
            type="button"
            className={mode === 'chord' ? 'isOn' : undefined}
            onClick={() => setMode('chord')}
          >
            All at once
          </button>
          <button
            type="button"
            className={mode === 'trace' ? 'isOn' : undefined}
            onClick={() => setMode('trace')}
          >
            Trace the curve
          </button>
        </div>
      </div>

      <label className="slider">
        <span className="label">
          Order {order} <em>{1 << order}×{1 << order}</em>
        </span>
        <input
          type="range"
          min={1}
          max={7}
          step={1}
          value={order}
          onChange={(event) => setOrder(Number(event.target.value))}
        />
      </label>

      <label className="slider">
        <span className="label">Frequency probe</span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.001}
          value={probeT}
          onChange={(event) => setProbeT(Number(event.target.value))}
        />
      </label>

      <label className="slider">
        <span className="label">Volume</span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={volume}
          onChange={(event) => setVolume(Number(event.target.value))}
        />
      </label>

      <label className="check">
        <input
          type="checkbox"
          checked={invert}
          onChange={(event) => setInvert(event.target.checked)}
        />
        Invert brightness
      </label>

      <div className="controlBlock">
        <span className="label">Source</span>
        <div className="presetGrid">
          {PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className={sourceKind === 'preset' && presetId === preset.id ? 'isOn' : undefined}
              onClick={() => setPreset(preset.id)}
            >
              {preset.label}
            </button>
          ))}
        </div>
        <div className="fileRow">
          <button type="button" onClick={() => fileRef.current?.click()}>
            Open image or video
          </button>
          <button
            type="button"
            onClick={() => {
              void startCamera().catch((error: unknown) => {
                const message = error instanceof Error ? error.message : 'Camera failed.';
                window.alert(message);
              });
            }}
          >
            Use camera
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*,video/*"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (!file) {
                return;
              }
              void loadFile(file).catch((error: unknown) => {
                const message = error instanceof Error ? error.message : 'Could not load file.';
                window.alert(message);
              });
            }}
          />
        </div>
      </div>

      <StabilityDemo />
    </aside>
  );
}
