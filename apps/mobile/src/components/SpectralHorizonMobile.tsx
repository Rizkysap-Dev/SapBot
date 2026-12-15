import { useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, type LayoutChangeEvent, Platform, View } from "react-native";
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from "react-native-svg";

export type MobileSpectralState = "standby" | "listening" | "thinking" | "speaking";

export interface SpectralHorizonMobileProps {
  state?: MobileSpectralState;
  level?: number;
  height?: number;
  bgColor?: string;
}

const FRAG_SHADER = `
  precision highp float;
  uniform vec2 u_resolution;
  uniform float u_time;
  uniform float u_mode;
  uniform float u_amp;
  uniform vec3 u_bg;

  vec3 spectrumColor(float t, float warmth) {
    vec3 cBlue = vec3(0.02, 0.22, 1.00);
    vec3 cCyan = vec3(0.00, 0.90, 1.00);
    vec3 cMint = vec3(0.18, 1.00, 0.56);
    vec3 cGold = vec3(1.00, 0.84, 0.28);
    vec3 cRed = vec3(1.00, 0.28, 0.10);
    vec3 col = mix(cBlue, cCyan, smoothstep(-0.85, -0.35, t));
    col = mix(col, cMint, smoothstep(-0.45, -0.05, t));
    col = mix(col, mix(cCyan, cGold, warmth), smoothstep(-0.18, 0.12, t) * (1.0 - smoothstep(0.12, 0.50, t)));
    col = mix(col, cRed, smoothstep(-0.22, 0.02, t) * (1.0 - smoothstep(0.02, 0.28, t)) * warmth * 0.9);
    col = mix(col, cBlue, smoothstep(0.42, 0.92, t));
    return col;
  }

  float ribbonCurve(float x, float fi, float t, float mode, float amp) {
    float envCenter = exp(-x * x * 3.8);
    float envWide = exp(-x * x * 1.45);
    float spread = fi - 0.5;
    float y0 = (0.006 + 0.010 * sin(x * 3.2 + t * 0.9 + fi)) * envWide + spread * 0.012 * envWide;
    float y1 = (0.24 * exp(-pow((x + 0.05) * 2.55, 2.0)) + 0.045 * sin(x * 7.5 - t * 2.6 + fi * 2.4) * envCenter + spread * (0.018 + 0.115 * envCenter)) * amp;
    float y2 = (0.105 * sin(x * 3.6 - t * 2.0 + fi * 0.95) * envWide + 0.055 * cos(x * 6.2 + t * 2.4 - fi * 1.5) * envCenter + spread * (0.016 + 0.085 * envCenter)) * amp;
    float y3 = (0.16 * (exp(-pow((x + 0.17) * 3.8, 2.0)) + 0.92 * exp(-pow((x - 0.17) * 3.8, 2.0))) + 0.04 * sin(x * 9.0 + t * 3.3 + fi * 2.0) * envCenter + spread * (0.015 + 0.092 * envWide)) * amp;
    float w1 = smoothstep(0.0, 1.0, mode) * (1.0 - smoothstep(1.0, 2.0, mode));
    float w2 = smoothstep(1.0, 2.0, mode) * (1.0 - smoothstep(2.0, 3.0, mode));
    float w3 = smoothstep(2.0, 3.0, mode);
    float w0 = max(0.0, 1.0 - mode);
    return y0 * w0 + y1 * w1 + y2 * w2 + y3 * w3;
  }

  void main() {
    vec2 uv = gl_FragCoord.xy / max(u_resolution.xy, vec2(1.0));
    float x = (uv.x - 0.5) * 2.0;
    float yRel = uv.y - 0.45;
    float edgeMask = 1.0 - smoothstep(0.76, 1.02, abs(x));
    vec3 accum = vec3(0.0);
    vec3 refl = vec3(0.0);
    const int N = 22;
    for (int i = 0; i < N; i++) {
      float fi = float(i) / float(N - 1);
      float yc = ribbonCurve(x, fi, u_time, u_mode, u_amp);
      float dist = abs(yRel - yc);
      float core = 0.0026 / (dist * dist * 340.0 + 0.0018);
      float warmth = clamp((1.0 - abs(fi - 0.42) * 1.85) * smoothstep(0.20, 1.0, u_mode), 0.0, 1.0);
      vec3 strandCol = spectrumColor(x + (fi - 0.5) * 0.22, warmth);
      float edgeStrand = pow(abs(fi - 0.5) * 2.0, 1.5);
      strandCol = mix(strandCol, vec3(0.02, 0.28, 1.00), edgeStrand * 0.55);
      accum += strandCol * core * (0.07 + 0.055 * (1.0 - edgeStrand)) * edgeMask;
      if (yRel < 0.02) {
        float mirrorY = -yc * 0.78 - 0.014;
        float rGlow = exp(-abs(yRel - mirrorY) * (7.0 + abs(yRel) * 20.0)) * smoothstep(0.02, -0.04, yRel);
        refl += mix(strandCol, vec3(0.04, 0.26, 1.00), 0.52) * rGlow * 0.03 * edgeMask;
      }
    }
    accum += vec3(0.8, 0.94, 1.0) * exp(-abs(yRel) * 65.0) * 0.5 * edgeMask;
    accum += refl * smoothstep(-0.46, 0.0, yRel);
    vec3 mapped = 1.0 - exp(-accum * 1.6);
    float alpha = clamp(max(mapped.r, max(mapped.g, mapped.b)) * 1.18, 0.0, 1.0);
    gl_FragColor = vec4(mapped, alpha);
  }
`;

function buildWavePath(
  width: number,
  horizonY: number,
  amplitudePx: number,
  fi: number,
  phase: number,
  mode: MobileSpectralState,
  mirror = false,
): string {
  const steps = 32;
  const pts: string[] = [];
  const spread = fi - 0.5;
  for (let s = 0; s <= steps; s += 1) {
    const t = s / steps;
    const x = t * width;
    const nx = t * 2 - 1;
    const envCenter = Math.exp(-nx * nx * 3.6);
    const envWide = Math.exp(-nx * nx * 1.45);

    let yNorm = 0;
    if (mode === "standby") {
      yNorm = 0.08 * Math.sin(nx * 3.2 + phase + fi) * envWide + spread * 0.08 * envWide;
    } else if (mode === "listening") {
      const arch = 0.72 * Math.exp(-(((nx + 0.04) * 2.4) ** 2));
      const ripple = 0.22 * Math.sin(nx * 7.0 - phase * 1.4 + fi * 2.1) * envCenter;
      yNorm = arch + ripple + spread * (0.12 + 0.58 * envCenter);
    } else if (mode === "thinking") {
      yNorm =
        0.44 * Math.sin(nx * 3.6 - phase * 1.1 + fi * 0.95) * envWide +
        0.22 * Math.cos(nx * 6.0 + phase * 1.4 - fi * 1.3) * envCenter +
        spread * 0.34 * envCenter;
    } else {
      const twin = 0.6 * Math.exp(-(((nx + 0.16) * 3.4) ** 2)) + 0.56 * Math.exp(-(((nx - 0.16) * 3.4) ** 2));
      const pulse = 0.18 * Math.sin(nx * 8.2 + phase * 1.8 + fi * 1.7) * envCenter;
      yNorm = twin + pulse + spread * 0.42 * envWide;
    }

    const offset = yNorm * amplitudePx;
    const y = mirror ? horizonY + 4 + offset * 0.65 : horizonY - offset;
    pts.push(`${s === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return pts.join(" ");
}

function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return [0.012, 0.016, 0.031];
  return [
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255,
  ];
}

interface WebGlContextLike {
  VERTEX_SHADER: number;
  FRAGMENT_SHADER: number;
  ARRAY_BUFFER: number;
  STATIC_DRAW: number;
  FLOAT: number;
  TRIANGLE_STRIP: number;
  createShader: (type: number) => unknown;
  shaderSource: (shader: unknown, src: string) => void;
  compileShader: (shader: unknown) => void;
  createProgram: () => unknown;
  attachShader: (program: unknown, shader: unknown) => void;
  linkProgram: (program: unknown) => void;
  useProgram: (program: unknown) => void;
  createBuffer: () => unknown;
  bindBuffer: (target: number, buffer: unknown) => void;
  bufferData: (target: number, data: Float32Array, usage: number) => void;
  getAttribLocation: (program: unknown, name: string) => number;
  enableVertexAttribArray: (loc: number) => void;
  vertexAttribPointer: (
    loc: number,
    size: number,
    type: number,
    norm: boolean,
    stride: number,
    offset: number,
  ) => void;
  getUniformLocation: (program: unknown, name: string) => unknown;
  viewport: (x: number, y: number, w: number, h: number) => void;
  uniform2f: (loc: unknown, x: number, y: number) => void;
  uniform1f: (loc: unknown, v: number) => void;
  uniform3f: (loc: unknown, x: number, y: number, z: number) => void;
  clearColor: (r: number, g: number, b: number, a: number) => void;
  drawArrays: (mode: number, first: number, count: number) => void;
}

interface WebCanvasElementLike {
  width: number;
  height: number;
  style: Record<string, string>;
  getContext: (
    kind: "webgl",
    attrs?: { alpha?: boolean; premultipliedAlpha?: boolean },
  ) => WebGlContextLike | null;
}

interface WebHostElementLike {
  clientWidth?: number;
  clientHeight?: number;
  replaceChildren?: (...nodes: unknown[]) => void;
}

interface WebDomGlobals {
  devicePixelRatio?: number;
  requestAnimationFrame?: (cb: (now: number) => void) => number;
  cancelAnimationFrame?: (id: number) => void;
  matchMedia?: (query: string) => { matches: boolean };
  performance?: { now: () => number };
  document?: { createElement: (tag: "canvas") => WebCanvasElementLike };
}

function WebGlSpectralCanvas({ state, level, height, bgColor }: Required<SpectralHorizonMobileProps>) {
  const hostRef = useRef<WebHostElementLike | null>(null);
  const modeRef = useRef(0);
  const ampRef = useRef(0.3);
  modeRef.current = state === "standby" ? 0 : state === "listening" ? 1 : state === "thinking" ? 2 : 3;
  ampRef.current =
    state === "standby"
      ? 0.25
      : state === "listening"
        ? 0.72 + level * 0.65
        : state === "thinking"
          ? 0.88
          : 0.92 + level * 0.45;

  useEffect(() => {
    const web = globalThis as unknown as WebDomGlobals;
    if (Platform.OS !== "web" || !web.document || !web.requestAnimationFrame || !web.cancelAnimationFrame) {
      return;
    }
    const hostEl = hostRef.current;
    if (!hostEl || typeof hostEl.replaceChildren !== "function") return;

    const canvas = web.document.createElement("canvas");
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.display = "block";
    hostEl.replaceChildren(canvas);

    const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true });
    if (!gl) return;
    gl.clearColor(0, 0, 0, 0);

    const compile = (type: number, src: string) => {
      const s = gl.createShader(type);
      if (!s) return null;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };

    const vs = compile(gl.VERTEX_SHADER, "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}");
    const fs = compile(gl.FRAGMENT_SHADER, FRAG_SHADER);
    if (!vs || !fs) return;
    const prog = gl.createProgram();
    if (!prog) return;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    const uRes = gl.getUniformLocation(prog, "u_resolution");
    const uTime = gl.getUniformLocation(prog, "u_time");
    const uMode = gl.getUniformLocation(prog, "u_mode");
    const uAmp = gl.getUniformLocation(prog, "u_amp");
    const uBg = gl.getUniformLocation(prog, "u_bg");
    const bg = hexToRgbTuple(bgColor);

    const prefersReducedMotion = Boolean(web.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
    let raf = 0;
    let curMode = modeRef.current;
    let curAmp = ampRef.current;
    const start = web.performance ? web.performance.now() : Date.now();

    const frame = (now: number) => {
      const w = Math.max(hostEl.clientWidth || 320, 120);
      const h = Math.max(hostEl.clientHeight || height, 40);
      const dpr = Math.min(web.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        gl.viewport(0, 0, canvas.width, canvas.height);
      }
      curMode += (modeRef.current - curMode) * 0.12;
      curAmp += (ampRef.current - curAmp) * 0.16;
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uTime, prefersReducedMotion ? 0 : (now - start) / 1000);
      gl.uniform1f(uMode, curMode);
      gl.uniform1f(uAmp, curAmp);
      gl.uniform3f(uBg, bg[0], bg[1], bg[2]);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if (!prefersReducedMotion) {
        raf = web.requestAnimationFrame?.(frame) ?? 0;
      }
    };
    if (prefersReducedMotion) {
      frame(start);
    } else {
      raf = web.requestAnimationFrame(frame);
    }

    return () => {
      web.cancelAnimationFrame?.(raf);
      hostEl.replaceChildren?.();
    };
  }, [bgColor, height]);

  return (
    <View
      ref={(node) => {
        hostRef.current = node as unknown as WebHostElementLike | null;
      }}
      style={{ width: "100%", height, backgroundColor: bgColor, overflow: "hidden" }}
    />
  );
}

/**
 * Mobile 3D Spectral Horizon Ribbon visualizer:
 * runs the live GLSL fragment shader on Web and a 16-strand animated iridescent
 * vector filament wave + glossy horizon reflection natively on iOS/Android.
 */
export function SpectralHorizonMobile({
  state = "standby",
  level = 0.6,
  height = 148,
  bgColor = "#030408",
}: SpectralHorizonMobileProps) {
  const [width, setWidth] = useState(340);
  const [phase, setPhase] = useState(0);
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (mounted) setReduceMotion(Boolean(enabled));
      })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener?.("reduceMotionChanged", (enabled) => {
      if (mounted) setReduceMotion(Boolean(enabled));
    });
    return () => {
      mounted = false;
      sub?.remove?.();
    };
  }, []);

  useEffect(() => {
    if (Platform.OS === "web" || reduceMotion) return;
    let alive = true;
    const timer = setInterval(() => {
      if (!alive) return;
      setPhase((p) => (p + 0.16) % (Math.PI * 20));
    }, 34);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [reduceMotion]);

  const strands = useMemo(() => {
    const count = 15;
    const horizonY = height * 0.56;
    const ampPx =
      state === "standby" ? height * 0.14 : height * (0.34 + Math.min(0.24, Math.max(0, level) * 0.18));
    const list: Array<{ d: string; mirrorD: string; stroke: string; opacity: number; strokeWidth: number }> =
      [];
    for (let i = 0; i < count; i += 1) {
      const fi = i / (count - 1);
      const centerWeight = 1 - Math.abs(fi - 0.5) * 2;
      const stroke =
        i % 3 === 0 ? "url(#specWarm)" : i === Math.floor(count / 2) ? "url(#specCore)" : "url(#specCool)";
      list.push({
        d: buildWavePath(width, horizonY, ampPx, fi, phase, state, false),
        mirrorD: buildWavePath(width, horizonY, ampPx, fi, phase, state, true),
        stroke,
        opacity: 0.28 + centerWeight * 0.58,
        strokeWidth: i === Math.floor(count / 2) ? 1.8 : 0.95,
      });
    }
    return { horizonY, list };
  }, [height, level, phase, state, width]);

  if (Platform.OS === "web") {
    return <WebGlSpectralCanvas state={state} level={level} height={height} bgColor={bgColor} />;
  }

  return (
    <View
      onLayout={(ev: LayoutChangeEvent) => {
        const w = ev.nativeEvent.layout.width;
        if (w > 40 && Math.abs(w - width) > 2) setWidth(w);
      }}
      style={{ width: "100%", height, backgroundColor: bgColor, overflow: "hidden" }}
    >
      <Svg width={width} height={height}>
        <Defs>
          <LinearGradient id="specCool" x1="0%" y1="0%" x2="100%" y2="0%">
            <Stop offset="0%" stopColor="#0028FF" stopOpacity="0" />
            <Stop offset="25%" stopColor="#00E5FF" stopOpacity="1" />
            <Stop offset="50%" stopColor="#2EFF8B" stopOpacity="1" />
            <Stop offset="75%" stopColor="#00E5FF" stopOpacity="1" />
            <Stop offset="100%" stopColor="#0028FF" stopOpacity="0" />
          </LinearGradient>
          <LinearGradient id="specWarm" x1="0%" y1="0%" x2="100%" y2="0%">
            <Stop offset="0%" stopColor="#0028FF" stopOpacity="0" />
            <Stop offset="32%" stopColor="#00E5FF" stopOpacity="0.95" />
            <Stop offset="48%" stopColor="#FFD84D" stopOpacity="1" />
            <Stop offset="56%" stopColor="#FF4D1A" stopOpacity="0.95" />
            <Stop offset="74%" stopColor="#4F46E5" stopOpacity="0.9" />
            <Stop offset="100%" stopColor="#0028FF" stopOpacity="0" />
          </LinearGradient>
          <LinearGradient id="specCore" x1="0%" y1="0%" x2="100%" y2="0%">
            <Stop offset="0%" stopColor="#0044FF" stopOpacity="0" />
            <Stop offset="30%" stopColor="#00E5FF" stopOpacity="1" />
            <Stop offset="50%" stopColor="#FFFFFF" stopOpacity="1" />
            <Stop offset="70%" stopColor="#FFD84D" stopOpacity="0.95" />
            <Stop offset="100%" stopColor="#0044FF" stopOpacity="0" />
          </LinearGradient>
          <LinearGradient id="reflGlow" x1="0%" y1="0%" x2="0%" y2="100%">
            <Stop offset="0%" stopColor="#1D4ED8" stopOpacity="0.28" />
            <Stop offset="100%" stopColor={bgColor} stopOpacity="0" />
          </LinearGradient>
        </Defs>

        <Rect
          x={0}
          y={strands.horizonY}
          width={width}
          height={height - strands.horizonY}
          fill="url(#reflGlow)"
        />
        {strands.list.map((item, idx) => (
          <Path
            key={`m-${idx}`}
            d={item.mirrorD}
            fill="none"
            stroke="url(#specCool)"
            strokeWidth={item.strokeWidth * 1.4}
            strokeOpacity={item.opacity * 0.22}
          />
        ))}
        {strands.list.map((item, idx) => (
          <Path
            key={`f-${idx}`}
            d={item.d}
            fill="none"
            stroke={item.stroke}
            strokeWidth={item.strokeWidth}
            strokeOpacity={item.opacity}
          />
        ))}
      </Svg>
    </View>
  );
}
