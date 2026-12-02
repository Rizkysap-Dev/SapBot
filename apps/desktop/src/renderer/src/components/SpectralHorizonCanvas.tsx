import { useEffect, useRef, useState } from "react";
import * as THREE from "three";

export type SpectralVoiceState = "standby" | "listening" | "thinking" | "speaking";

export interface SpectralHorizonCanvasProps {
  /** Logical voice interaction state controlling ribbon wave choreography. */
  state?: SpectralVoiceState;
  /** Audio amplitude multiplier (typically normalized 0..1 from mic RMS or output). */
  level?: number;
  /** Pitch-obsidian background hex matched with the hosting container. */
  bgColor?: string;
  /** Vertical position of the horizon line inside the shader canvas (0..1). */
  horizon?: number;
  /** Visual height of the dedicated wave runway in CSS pixels. */
  height?: number;
  /** Optional click handler (e.g. clicking the wave triggers start/stop talk). */
  onClick?: () => void;
  /** Optional accessible label for the interactive canvas region. */
  ariaLabel?: string;
  /** Optional className for container curvature / borders. */
  className?: string;
}

const MODE_VALUE: Record<SpectralVoiceState, number> = {
  standby: 0.0,
  listening: 1.0,
  thinking: 2.0,
  speaking: 3.0,
};

const VERTEX_SHADER = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const FRAGMENT_SHADER = `
  precision highp float;

  varying vec2 vUv;
  uniform vec2 u_resolution;
  uniform float u_time;
  uniform float u_mode;
  uniform float u_amp;
  uniform float u_horizon;
  uniform vec3 u_bg;

  vec3 spectrumColor(float t, float warmth) {
    vec3 cBlue = vec3(0.02, 0.22, 1.00);
    vec3 cCyan = vec3(0.00, 0.90, 1.00);
    vec3 cMint = vec3(0.18, 1.00, 0.56);
    vec3 cGold = vec3(1.00, 0.84, 0.28);
    vec3 cRed = vec3(1.00, 0.28, 0.10);
    vec3 cViolet = vec3(0.46, 0.28, 1.00);

    vec3 col = mix(cBlue, cCyan, smoothstep(-0.85, -0.35, t));
    col = mix(col, cMint, smoothstep(-0.45, -0.05, t));
    col = mix(
      col,
      mix(cCyan, cGold, warmth),
      smoothstep(-0.18, 0.12, t) * (1.0 - smoothstep(0.12, 0.50, t))
    );
    col = mix(
      col,
      cRed,
      smoothstep(-0.22, 0.02, t) * (1.0 - smoothstep(0.02, 0.28, t)) * warmth * 0.95
    );
    col = mix(col, cViolet, smoothstep(0.15, 0.58, t) * 0.65);
    col = mix(col, cBlue, smoothstep(0.42, 0.92, t));
    return col;
  }

  float ribbonCurve(float x, float fi, float t, float mode, float amp) {
    float envCenter = exp(-x * x * 3.8);
    float envWide = exp(-x * x * 1.45);
    float spread = fi - 0.5;

    float yStandby =
      (0.006 + 0.012 * sin(x * 3.2 + t * 0.9 + fi * 1.1)) * envWide +
      spread * 0.012 * envWide;

    float arch1 = 0.24 * exp(-pow((x + 0.05) * 2.55, 2.0));
    float ripple1 =
      0.045 * sin(x * 7.5 - t * 2.6 + fi * 2.4) * envCenter +
      0.025 * cos(x * 12.0 + t * 1.8 + fi * 3.6) * envWide;
    float yListen = (arch1 + ripple1 + spread * (0.018 + 0.115 * envCenter)) * amp;

    float sWave =
      0.105 * sin(x * 3.6 - t * 2.0 + fi * 0.95) * envWide +
      0.055 * cos(x * 6.2 + t * 2.4 - fi * 1.5) * envCenter;
    float yThink = (sWave + spread * (0.016 + 0.085 * envCenter)) * amp;

    float twin =
      0.16 *
      (exp(-pow((x + 0.17) * 3.8, 2.0)) + 0.92 * exp(-pow((x - 0.17) * 3.8, 2.0)));
    float pulse3 = 0.04 * sin(x * 9.0 + t * 3.3 + fi * 2.0) * envCenter;
    float ySpeak = (twin + pulse3 + spread * (0.015 + 0.092 * envWide)) * amp;

    float w1 = smoothstep(0.0, 1.0, mode) * (1.0 - smoothstep(1.0, 2.0, mode));
    float w2 = smoothstep(1.0, 2.0, mode) * (1.0 - smoothstep(2.0, 3.0, mode));
    float w3 = smoothstep(2.0, 3.0, mode);
    float w0 = max(0.0, 1.0 - mode);

    return yStandby * w0 + yListen * w1 + yThink * w2 + ySpeak * w3;
  }

  void main() {
    vec2 uv = gl_FragCoord.xy / max(u_resolution.xy, vec2(1.0));
    float x = (uv.x - 0.5) * 2.0;
    float yRel = uv.y - u_horizon;

    float t = u_time;
    float edgeMask = 1.0 - smoothstep(0.76, 1.02, abs(x));

    vec3 accum = vec3(0.0);
    vec3 refl = vec3(0.0);

    float aura = exp(-abs(yRel) * 7.5) * (0.18 + 0.30 * smoothstep(0.0, 1.0, u_mode));
    accum += spectrumColor(x * 0.9, 0.55) * aura * edgeMask * 0.56;

    const int NUM_STRANDS = 28;
    for (int i = 0; i < NUM_STRANDS; i++) {
      float fi = float(i) / float(NUM_STRANDS - 1);
      float yc = ribbonCurve(x, fi, t, u_mode, u_amp);

      float dist = abs(yRel - yc);
      float core = 0.0026 / (dist * dist * 360.0 + 0.0018);
      float silkGlow = exp(-dist * 22.0) * 0.11;

      float warmth = clamp((1.0 - abs(fi - 0.42) * 1.85) * smoothstep(0.20, 1.0, u_mode), 0.0, 1.0);
      float shift = (fi - 0.5) * 0.52;
      vec3 strandCol = spectrumColor(x + shift * 0.45, warmth);

      float edgeStrand = pow(abs(fi - 0.5) * 2.0, 1.5);
      strandCol = mix(strandCol, vec3(0.02, 0.28, 1.00), edgeStrand * 0.55);

      float strandWeight = 0.068 + 0.056 * (1.0 - edgeStrand);
      accum += strandCol * (core * strandWeight + silkGlow * 0.32) * edgeMask;

      if (yRel < 0.02) {
        float mirrorY = -yc * 0.80 - 0.014;
        float rDist = abs(yRel - mirrorY);
        float blurSpread = 7.0 + abs(yRel) * 20.0;
        float rGlow = exp(-rDist * blurSpread) * smoothstep(0.02, -0.04, yRel);
        vec3 reflCol = mix(strandCol, vec3(0.04, 0.26, 1.00), 0.52);
        refl += reflCol * rGlow * 0.032 * edgeMask;
      }
    }

    float baseLine = exp(-abs(yRel) * 68.0) * (0.42 + 0.32 * (1.0 - smoothstep(0.0, 1.0, u_mode)));
    accum += vec3(0.82, 0.94, 1.00) * baseLine * edgeMask * 0.58;
    accum += refl * smoothstep(-0.46, 0.0, yRel);

    vec3 mapped = 1.0 - exp(-accum * 1.65);
    float lum = max(mapped.r, max(mapped.g, mapped.b));
    float alpha = clamp(lum * 1.18, 0.0, 1.0);
    gl_FragColor = vec4(mapped, alpha);
  }
`;

function computeTargetAmp(state: SpectralVoiceState, level: number): number {
  const clamped = Math.max(0, Math.min(1.5, level));
  if (state === "standby") return 0.24 + clamped * 0.35;
  if (state === "listening") return 0.58 + clamped * 0.95;
  if (state === "thinking") return 0.86 + clamped * 0.35;
  return 0.82 + clamped * 0.65;
}

/**
 * Renders the Dribbble AmazingUI-inspired 3D spectral filament horizon wave
 * via Three.js `ShaderMaterial` (with an automatic 2D canvas fallback).
 */
export function SpectralHorizonCanvas({
  state = "standby",
  level = 0,
  bgColor = "#030408",
  horizon = 0.45,
  height = 112,
  onClick,
  ariaLabel,
  className = "",
}: SpectralHorizonCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const targetModeRef = useRef<number>(MODE_VALUE[state]);
  const targetAmpRef = useRef<number>(computeTargetAmp(state, level));
  const horizonRef = useRef<number>(horizon);
  const bgColorRef = useRef<string>(bgColor);

  targetModeRef.current = MODE_VALUE[state];
  targetAmpRef.current = computeTargetAmp(state, level);
  horizonRef.current = horizon;
  bgColorRef.current = bgColor;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let resizeObserver: ResizeObserver | null = null;
    const startVisibilityAwareLoop = (draw: (now: number) => void): (() => void) => {
      let rafId: number | null = null;
      const tick = (now: number) => {
        if (disposed || document.hidden) {
          rafId = null;
          return;
        }
        draw(now);
        rafId = window.requestAnimationFrame(tick);
      };
      const onVisibilityChange = () => {
        if (disposed) return;
        if (!document.hidden && rafId === null) {
          rafId = window.requestAnimationFrame(tick);
        } else if (document.hidden && rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
      };
      document.addEventListener("visibilitychange", onVisibilityChange);
      if (!document.hidden) {
        rafId = window.requestAnimationFrame(tick);
      }
      return () => {
        document.removeEventListener("visibilitychange", onVisibilityChange);
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
      };
    };

    const width = Math.max(container.clientWidth || 320, 120);
    const canvasHeight = Math.max(container.clientHeight || height, 36);

    try {
      const renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        premultipliedAlpha: true,
        powerPreference: "default",
      });
      renderer.setClearColor(0x000000, 0);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      renderer.setPixelRatio(dpr);
      renderer.setSize(width, canvasHeight, false);
      renderer.domElement.style.width = "100%";
      renderer.domElement.style.height = "100%";
      renderer.domElement.style.display = "block";
      renderer.domElement.style.background = "transparent";
      container.replaceChildren(renderer.domElement);

      const scene = new THREE.Scene();
      const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

      const uniforms = {
        u_resolution: { value: new THREE.Vector2(width * dpr, canvasHeight * dpr) },
        u_time: { value: 0 },
        u_mode: { value: targetModeRef.current },
        u_amp: { value: targetAmpRef.current },
        u_horizon: { value: horizonRef.current },
        u_bg: { value: new THREE.Color(bgColorRef.current) },
      };

      const material = new THREE.ShaderMaterial({
        uniforms,
        vertexShader: VERTEX_SHADER,
        fragmentShader: FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        depthTest: false,
      });

      const geometry = new THREE.PlaneGeometry(2, 2);
      const quad = new THREE.Mesh(geometry, material);
      scene.add(quad);

      const updateSize = () => {
        if (disposed || !container) return;
        const w = Math.max(container.clientWidth || 320, 120);
        const h = Math.max(container.clientHeight || height, 36);
        const curDpr = Math.min(window.devicePixelRatio || 1, 2);
        renderer.setPixelRatio(curDpr);
        renderer.setSize(w, h, false);
        uniforms.u_resolution.value.set(w * curDpr, h * curDpr);
      };

      if (typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(updateSize);
        resizeObserver.observe(container);
      }

      const startedAt = performance.now();
      const stopLoop = startVisibilityAwareLoop((now) => {
        uniforms.u_time.value = (now - startedAt) / 1000;
        uniforms.u_mode.value += (targetModeRef.current - uniforms.u_mode.value) * 0.12;
        uniforms.u_amp.value += (targetAmpRef.current - uniforms.u_amp.value) * 0.18;
        uniforms.u_horizon.value = horizonRef.current;
        uniforms.u_bg.value.set(bgColorRef.current);
        renderer.render(scene, camera);
      });

      return () => {
        disposed = true;
        stopLoop();
        resizeObserver?.disconnect();
        geometry.dispose();
        material.dispose();
        renderer.dispose();
        container.replaceChildren();
      };
    } catch {
      // Automatic 2D Canvas fallback when WebGL context cannot be created (headless tests / older GPUs).
      const fallbackCanvas = document.createElement("canvas");
      fallbackCanvas.style.width = "100%";
      fallbackCanvas.style.height = "100%";
      fallbackCanvas.style.display = "block";
      container.replaceChildren(fallbackCanvas);

      const ctx = fallbackCanvas.getContext("2d");
      let modeVal = targetModeRef.current;
      let ampVal = targetAmpRef.current;
      const startedAt = performance.now();

      const drawFallback = (now: number) => {
        if (disposed) return;
        const w = Math.max(container.clientWidth || 320, 120);
        const h = Math.max(container.clientHeight || height, 36);
        if (fallbackCanvas.width !== w || fallbackCanvas.height !== h) {
          fallbackCanvas.width = w;
          fallbackCanvas.height = h;
        }
        modeVal += (targetModeRef.current - modeVal) * 0.14;
        ampVal += (targetAmpRef.current - ampVal) * 0.18;
        const t = (now - startedAt) / 1000;

        if (ctx) {
          ctx.clearRect(0, 0, w, h);
          const baseY = h * (1 - horizonRef.current);
          const grad = ctx.createLinearGradient(0, 0, w, 0);
          grad.addColorStop(0.05, "rgba(0, 48, 255, 0.25)");
          grad.addColorStop(0.28, "rgba(0, 229, 255, 0.92)");
          grad.addColorStop(0.5, modeVal > 0.5 ? "rgba(255, 216, 77, 0.95)" : "rgba(46, 255, 139, 0.9)");
          grad.addColorStop(0.72, "rgba(0, 229, 255, 0.88)");
          grad.addColorStop(0.95, "rgba(0, 48, 255, 0.25)");

          const strands = 14;
          for (let i = 0; i < strands; i += 1) {
            const fi = i / (strands - 1);
            ctx.beginPath();
            for (let px = 0; px <= w; px += 8) {
              const nx = (px / w) * 2 - 1;
              const env = Math.exp(-nx * nx * 3.0);
              const wave =
                Math.sin(nx * 4.5 + t * 2.4 + fi * 1.4) * (modeVal > 0.2 ? 0.55 : 0.12) +
                Math.exp(-nx * nx * 5.0) * (modeVal >= 0.8 ? 0.75 : 0.1);
              const py = baseY - (wave * ampVal * 0.36 * h + (fi - 0.5) * 14 * env);
              if (px === 0) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
            }
            ctx.strokeStyle = grad;
            ctx.lineWidth = i === Math.floor(strands / 2) ? 1.8 : 0.9;
            ctx.globalAlpha = 0.35 + (1 - Math.abs(fi - 0.5) * 1.4) * 0.5;
            ctx.stroke();
          }
          ctx.globalAlpha = 1;
        }
      };
      const stopFallbackLoop = startVisibilityAwareLoop(drawFallback);

      return () => {
        disposed = true;
        stopFallbackLoop();
        container.replaceChildren();
      };
    }
  }, [height]);

  if (onClick) {
    return (
      <button
        type="button"
        aria-label={ariaLabel}
        onClick={onClick}
        style={{ height: `${height}px` }}
        className={`relative block w-full cursor-pointer overflow-hidden border-0 bg-transparent p-0 text-left ${className}`}
      >
        <div ref={containerRef} className="h-full w-full bg-transparent" />
      </button>
    );
  }

  return (
    <div
      role="img"
      aria-label={ariaLabel}
      style={{ height: `${height}px` }}
      className={`relative w-full overflow-hidden bg-transparent ${className}`}
    >
      <div ref={containerRef} className="h-full w-full bg-transparent" />
    </div>
  );
}

/**
 * Lightweight Web Audio microphone RMS level sampler used inside Settings -> Voice
 * so users can visually test their input level on the live 3D Spectral Horizon strip.
 */
export function useLiveMicLevel(active: boolean): {
  level: number;
  db: number;
  error: string | null;
} {
  const [level, setLevel] = useState(0);
  const [db, setDb] = useState(-60);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!active) {
      setLevel(0);
      setDb(-60);
      setError(null);
      return;
    }

    let cancelled = false;
    let stream: MediaStream | null = null;
    let audioCtx: AudioContext | null = null;
    let rafId: number | null = null;

    void (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          setError("Mikrofon tidak tersedia di lingkungan ini.");
          return;
        }
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
        const AudioContextCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioContextCtor) {
          setError("Web Audio API tidak tersedia.");
          return;
        }
        audioCtx = new AudioContextCtor();
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 1024;
        const source = audioCtx.createMediaStreamSource(stream);
        source.connect(analyser);
        const samples = new Uint8Array(analyser.fftSize);
        setError(null);

        const tick = () => {
          if (cancelled) return;
          analyser.getByteTimeDomainData(samples);
          let sumSq = 0;
          for (let i = 0; i < samples.length; i += 1) {
            const centered = ((samples[i] ?? 128) - 128) / 128;
            sumSq += centered * centered;
          }
          const rms = Math.sqrt(sumSq / samples.length);
          const norm = Math.min(1.4, rms * 7.5);
          const decibels = rms > 0.0005 ? Math.max(-60, Math.round(20 * Math.log10(rms))) : -60;
          setLevel(norm);
          setDb(decibels);
          rafId = window.requestAnimationFrame(tick);
        };
        rafId = window.requestAnimationFrame(tick);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Akses mikrofon ditolak.");
        }
      }
    })();

    return () => {
      cancelled = true;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (stream) {
        for (const track of stream.getTracks()) track.stop();
      }
      if (audioCtx) {
        void audioCtx.close().catch(() => {});
      }
    };
  }, [active]);

  return { level, db, error };
}
