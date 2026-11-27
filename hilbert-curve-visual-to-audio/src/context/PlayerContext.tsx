import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { SightSoundEngine } from '../lib/audio';
import { bounceFrame, createBounce, stepBounce, type BounceState } from '../lib/bounce';
import { curvePath, gridSize } from '../lib/curves';
import {
  drawPreset,
  sampleToLuma,
  type PresetId,
} from '../lib/image';

export type PlayMode = 'chord' | 'trace';
export type SourceKind = 'preset' | 'file' | 'camera';

type PlayerContextValue = {
  order: number;
  mode: PlayMode;
  volume: number;
  invert: boolean;
  playing: boolean;
  sourceKind: SourceKind;
  presetId: PresetId;
  fileName: string | null;
  probeT: number;
  luma: Float32Array | null;
  n: number;
  hoverD: number | null;
  bounceStateRef: RefObject<BounceState>;
  setOrder: (order: number) => void;
  setMode: (mode: PlayMode) => void;
  setVolume: (volume: number) => void;
  setInvert: (invert: boolean) => void;
  setPreset: (id: PresetId) => void;
  setProbeT: (t: number) => void;
  setHoverD: (d: number | null) => void;
  togglePlaying: () => void;
  loadFile: (file: File) => Promise<void>;
  startCamera: () => Promise<void>;
  stopLive: () => void;
};

const PlayerContext = createContext<PlayerContextValue | null>(null);

export function PlayerProvider({ children }: { children: ReactNode }) {
  const [order, setOrderState] = useState(5);
  const [mode, setModeState] = useState<PlayMode>('chord');
  const [volume, setVolumeState] = useState(0.7);
  const [invert, setInvertState] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [sourceKind, setSourceKind] = useState<SourceKind>('preset');
  const [presetId, setPresetId] = useState<PresetId>('face');
  const [fileName, setFileName] = useState<string | null>(null);
  const [probeT, setProbeT] = useState(0.5);
  const [luma, setLuma] = useState<Float32Array | null>(null);
  const [hoverD, setHoverD] = useState<number | null>(null);

  const engineRef = useRef(new SightSoundEngine());
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileUrlRef = useRef<string | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const stillImageRef = useRef<HTMLImageElement | null>(null);
  const bounceStateRef = useRef<BounceState>(createBounce());
  const rafRef = useRef<number | null>(null);
  const bouncePublishAtRef = useRef(0);
  const lastChordAtRef = useRef(0);
  const playingRef = useRef(false);
  const modeRef = useRef<PlayMode>('chord');
  const orderRef = useRef(order);
  const invertRef = useRef(invert);
  const sourceKindRef = useRef(sourceKind);

  const n = gridSize(order);

  const stopRaf = useCallback(() => {
    if (rafRef.current != null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const sampleSource = useCallback(
    (source: CanvasImageSource, nextOrder: number, nextInvert: boolean) => {
      const nextN = gridSize(nextOrder);
      return sampleToLuma(source, nextN, nextInvert);
    },
    [],
  );

  const applyLuma = useCallback(async (next: Float32Array, nextOrder: number) => {
    setLuma(next);
    if (!playingRef.current) {
      return;
    }
    if (modeRef.current === 'trace') {
      return;
    }
    const now = performance.now();
    if (now - lastChordAtRef.current < 90) {
      return;
    }
    lastChordAtRef.current = now;
    await engineRef.current.playChord(next, nextOrder);
  }, []);

  const samplePreset = useCallback(
    (id: PresetId, nextOrder: number, nextInvert: boolean) => {
      const canvas = drawPreset(id);
      return sampleSource(canvas, nextOrder, nextInvert);
    },
    [sampleSource],
  );

  const tickLive = useCallback(() => {
    const video = videoRef.current;
    if (!video || video.readyState < 2) {
      rafRef.current = requestAnimationFrame(tickLive);
      return;
    }
    const next = sampleSource(video, orderRef.current, invertRef.current);
    void applyLuma(next, orderRef.current);
    rafRef.current = requestAnimationFrame(tickLive);
  }, [applyLuma, sampleSource]);

  const startLiveLoop = useCallback(() => {
    stopRaf();
    rafRef.current = requestAnimationFrame(tickLive);
  }, [stopRaf, tickLive]);

  const stopLive = useCallback(() => {
    stopRaf();
    if (cameraStreamRef.current) {
      for (const track of cameraStreamRef.current.getTracks()) {
        track.stop();
      }
      cameraStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.srcObject = null;
      videoRef.current.removeAttribute('src');
      videoRef.current.load();
    }
    if (fileUrlRef.current) {
      URL.revokeObjectURL(fileUrlRef.current);
      fileUrlRef.current = null;
    }
  }, [stopRaf]);

  useEffect(() => {
    orderRef.current = order;
    invertRef.current = invert;
    sourceKindRef.current = sourceKind;
    modeRef.current = mode;
    playingRef.current = playing;
  }, [order, invert, sourceKind, mode, playing]);

  useEffect(() => {
    engineRef.current.setVolume(volume);
  }, [volume]);

  useEffect(() => {
    if (sourceKind === 'preset') {
      if (presetId === 'bounce') {
        return;
      }
      const next = samplePreset(presetId, order, invert);
      void applyLuma(next, order);
      return;
    }
    if (sourceKind === 'file' && stillImageRef.current) {
      const next = sampleSource(stillImageRef.current, order, invert);
      void applyLuma(next, order);
    }
  }, [sourceKind, presetId, order, invert, samplePreset, sampleSource, applyLuma]);

  useEffect(() => {
    if (sourceKind !== 'preset' || presetId !== 'bounce') {
      return;
    }
    bounceStateRef.current = createBounce();
    bouncePublishAtRef.current = 0;
    const loop = (now: number) => {
      stepBounce(bounceStateRef.current, now);
      const frame = bounceFrame(bounceStateRef.current);
      const next = sampleSource(frame, orderRef.current, invertRef.current);
      const clock = performance.now();
      if (clock - bouncePublishAtRef.current >= 80) {
        bouncePublishAtRef.current = clock;
        void applyLuma(next, orderRef.current);
      }
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
    return () => {
      stopRaf();
    };
  }, [sourceKind, presetId, applyLuma, sampleSource, stopRaf]);

  useEffect(() => {
    return () => {
      engineRef.current.stop();
      stopLive();
    };
  }, [stopLive]);

  const setOrder = useCallback((next: number) => {
    setOrderState(next);
  }, []);

  const setMode = useCallback((next: PlayMode) => {
    setModeState(next);
    engineRef.current.stop();
    setPlaying(false);
  }, []);

  const setVolume = useCallback((next: number) => {
    setVolumeState(next);
  }, []);

  const setInvert = useCallback((next: boolean) => {
    setInvertState(next);
  }, []);

  const setPreset = useCallback(
    (id: PresetId) => {
      stopLive();
      stillImageRef.current = null;
      setSourceKind('preset');
      setFileName(null);
      setPresetId(id);
    },
    [stopLive],
  );

  const togglePlaying = useCallback(async () => {
    const engine = engineRef.current;
    if (playingRef.current) {
      engine.stop();
      setPlaying(false);
      return;
    }
    const current = luma;
    if (!current) {
      return;
    }
    setPlaying(true);
    if (modeRef.current === 'trace') {
      await engine.playTrace(current, orderRef.current);
      setPlaying(false);
      return;
    }
    await engine.playChord(current, orderRef.current);
  }, [luma]);

  const loadFile = useCallback(
    async (file: File) => {
      stopLive();
      const url = URL.createObjectURL(file);
      fileUrlRef.current = url;
      setFileName(file.name);
      if (file.type.startsWith('video/')) {
        stillImageRef.current = null;
        const video = videoRef.current ?? document.createElement('video');
        videoRef.current = video;
        video.muted = true;
        video.loop = true;
        video.playsInline = true;
        video.src = url;
        await video.play();
        setSourceKind('file');
        startLiveLoop();
        return;
      }
      stillImageRef.current = null;
      const image = new Image();
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error('Could not load that image.'));
        image.src = url;
      });
      stillImageRef.current = image;
      setSourceKind('file');
      const next = sampleSource(image, orderRef.current, invertRef.current);
      await applyLuma(next, orderRef.current);
    },
    [applyLuma, sampleSource, startLiveLoop, stopLive],
  );

  const startCamera = useCallback(async () => {
    stopLive();
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: 512, height: 512 },
      audio: false,
    });
    cameraStreamRef.current = stream;
    const video = videoRef.current ?? document.createElement('video');
    videoRef.current = video;
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await video.play();
    stillImageRef.current = null;
    setSourceKind('camera');
    setFileName(null);
    startLiveLoop();
  }, [startLiveLoop, stopLive]);

  const value = useMemo<PlayerContextValue>(
    () => ({
      order,
      mode,
      volume,
      invert,
      playing,
      sourceKind,
      presetId,
      fileName,
      probeT,
      luma,
      n,
      hoverD,
      bounceStateRef,
      setOrder,
      setMode,
      setVolume,
      setInvert,
      setPreset,
      setProbeT,
      setHoverD,
      togglePlaying,
      loadFile,
      startCamera,
      stopLive,
    }),
    [
      order,
      mode,
      volume,
      invert,
      playing,
      sourceKind,
      presetId,
      fileName,
      probeT,
      luma,
      n,
      hoverD,
      setOrder,
      setMode,
      setVolume,
      setInvert,
      setPreset,
      togglePlaying,
      loadFile,
      startCamera,
      stopLive,
    ],
  );

  return <PlayerContext.Provider value={value}>{children}</PlayerContext.Provider>;
}

export function usePlayer(): PlayerContextValue {
  const value = useContext(PlayerContext);
  if (!value) {
    throw new Error('usePlayer must be used inside PlayerProvider.');
  }
  return value;
}

export function useCurvePath(): Array<[number, number]> {
  const { order } = usePlayer();
  return useMemo(() => curvePath(order), [order]);
}
