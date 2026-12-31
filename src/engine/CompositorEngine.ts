import type {
  BlendMode,
  CanvasSlice,
  ClipColorGrade,
  ClipCrop,
  ClipScaleMode,
  CornerPin,
  EdgeBlend,
  OutputSignalMode,
  TransitionType,
} from "../types/show";

export type GpuShaderGenerator =
  | "none"
  | "solid"
  | "gradient"
  | "pulse"
  | "smpte"
  | "grid";

export interface GpuAdapterInfo {
  backend: "WebGL2" | "Canvas2D";
  renderer: string;
  vendor: string;
  maxTextureSize: number;
}

export interface RenderLayerInput {
  id: string;
  source: TexImageSource | null;
  gpuGenerator?: GpuShaderGenerator;
  solidColor?: [number, number, number];
  videoFrameId?: number;
  opacity: number;
  blendMode: BlendMode;
  cornerPin: CornerPin;
  targetRegion?: CanvasSlice;
  scaleMode?: ClipScaleMode;
  scaleX: number;
  scaleY: number;
  offsetX: number;
  offsetY: number;
  rotation: number;
  crop?: ClipCrop;
  colorGrade: ClipColorGrade;
}

export interface CompositeFrameOptions {
  layers: RenderLayerInput[];
  timeSec?: number;
  masterOpacity: number;
  blackout: boolean;
  outputMode?: OutputSignalMode;
  lumaKeyThreshold?: number;
  outputCornerPin?: CornerPin;
  outputSlice?: CanvasSlice;
  outputEdgeBlend?: EdgeBlend;
  transitionType?: TransitionType;
  transitionProgress?: number; // 0..1
  showTestGrid?: boolean;
  identifyText?: string | null;
}

const VERT_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec2 aUv;

uniform mat3 uHomography;
uniform vec2 uScale;
uniform vec2 uOffset;
uniform float uRotation;

out vec2 vUv;

void main() {
  // Apply clip transform around center (0.5, 0.5)
  vec2 centered = aPos - vec2(0.5);
  float c = cos(uRotation);
  float s = sin(uRotation);
  vec2 rotated = vec2(centered.x * c - centered.y * s, centered.x * s + centered.y * c);
  vec2 transformed = rotated * uScale + vec2(0.5) + uOffset;

  // Apply 4-point perspective corner-pin homography in [0..1] space
  vec3 warped = uHomography * vec3(transformed, 1.0);
  vec2 norm = warped.xy / max(warped.z, 0.0001);

  // Convert [0..1] top-left space to WebGL clip space [-1..1]
  vec2 clipPos = vec2(norm.x * 2.0 - 1.0, 1.0 - norm.y * 2.0);
  gl_Position = vec4(clipPos, 0.0, 1.0);
  vUv = aUv;
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uTex;
uniform float uOpacity;
uniform float uBrightness;
uniform float uContrast;
uniform float uSaturation;
uniform float uWipeCutoff;      // -1 = none, 0..1 = wipe progress
uniform int uWipeDir;           // 0 = none, 1 = left, 2 = right
uniform vec4 uSliceRect;        // (x, y, w, h) UV sub-region for multi-output canvas slicing
uniform vec4 uEdgeBlend;        // (left, right, top, bottom) soft-edge feathering
uniform float uEdgeGamma;       // soft-edge gamma curve (e.g. 2.2)
uniform int uOutputMode;        // 0 = standard, 1 = fill, 2 = key (alpha matte), 3 = keyInverted
uniform float uLumaKeyThreshold;// 0 = use true alpha channel, >0 = derive alpha from luminance
uniform int uGeneratorType;     // 0 = texture, 1 = solid, 2 = gradient, 3 = pulse, 4 = smpte, 5 = grid
uniform float uTime;
uniform vec3 uSolidColor;
uniform vec4 uCrop;               // (left, right, top, bottom) 0..0.49
uniform vec4 uProcAmp;            // (hueRad, gamma, gain, lift)
uniform vec3 uRgbGain;            // (redGain, greenGain, blueGain)

vec4 evalGpuGenerator(int gen, vec2 uv, float t) {
  if (gen == 1) {
    return vec4(uSolidColor, 1.0);
  }
  if (gen == 2) {
    // Pure GPU Aurora Stage Wash (zero CPU upload)
    vec3 colA = vec3(0.04, 0.08, 0.16);
    vec3 colB = vec3(0.12, 0.10, 0.30);
    vec3 colC = vec3(0.05, 0.45, 0.56);
    float wave = 0.5 + 0.5 * sin(uv.x * 3.1 + t * 0.65 + cos(uv.y * 2.4 - t * 0.45));
    vec3 bg = mix(colA, colB, uv.y);
    bg = mix(bg, colC, wave * 0.55);

    // Animated radial stage light orbs
    for (int i = 0; i < 3; i++) {
      float fi = float(i);
      vec2 center = vec2(
        0.25 + 0.5 * (0.5 + 0.5 * sin(t * (0.35 + fi * 0.15) + fi * 2.1)),
        0.25 + 0.5 * (0.5 + 0.5 * cos(t * (0.28 + fi * 0.13) + fi * 1.7))
      );
      float d = length((uv - center) * vec2(1.777, 1.0));
      float glow = exp(-d * d * 7.5);
      vec3 orbCol = i == 0 ? vec3(0.13, 0.83, 0.93) : (i == 1 ? vec3(0.66, 0.33, 0.97) : vec3(0.06, 0.72, 0.50));
      bg += orbCol * glow * 0.38;
    }
    return vec4(clamp(bg, 0.0, 1.0), 1.0);
  }
  if (gen == 3) {
    // Pure GPU Stinger Pulse rings with real alpha for Key+Fill & additive layers
    vec2 p = (uv - 0.5) * vec2(1.777, 1.0);
    float r = length(p);
    float rings = 0.0;
    vec3 acc = vec3(0.0);
    for (int i = 0; i < 6; i++) {
      float phase = fract(t * 0.55 + float(i) / 6.0);
      float targetR = phase * 0.95;
      float band = smoothstep(0.028, 0.0, abs(r - targetR)) * (1.0 - phase);
      vec3 hue = 0.55 + 0.45 * cos(6.2831 * (phase * 0.6 + vec3(0.0, 0.25, 0.5)));
      acc += hue * band * 1.3;
      rings = max(rings, band);
    }
    return vec4(clamp(acc, 0.0, 1.0), clamp(rings, 0.0, 1.0));
  }
  if (gen == 4) {
    // Pure GPU SMPTE Color Bars + moving sync pulse bar
    if (uv.y < 0.68) {
      int idx = int(floor(uv.x * 7.0));
      vec3 bar = vec3(0.75);
      if (idx == 0) bar = vec3(0.75, 0.75, 0.75);
      else if (idx == 1) bar = vec3(0.75, 0.75, 0.0);
      else if (idx == 2) bar = vec3(0.0, 0.75, 0.75);
      else if (idx == 3) bar = vec3(0.0, 0.75, 0.0);
      else if (idx == 4) bar = vec3(0.75, 0.0, 0.75);
      else if (idx == 5) bar = vec3(0.75, 0.0, 0.0);
      else bar = vec3(0.0, 0.0, 0.75);
      return vec4(bar, 1.0);
    } else if (uv.y < 0.76) {
      int idx = int(floor(uv.x * 7.0));
      vec3 sub = (idx == 0) ? vec3(0.0, 0.0, 0.75) :
                 (idx == 2) ? vec3(0.75, 0.0, 0.75) :
                 (idx == 4) ? vec3(0.0, 0.75, 0.75) :
                 (idx == 6) ? vec3(0.75, 0.75, 0.75) : vec3(0.06);
      return vec4(sub, 1.0);
    } else {
      float pulseX = fract(t * 0.35);
      float isPulse = step(abs(uv.x - pulseX), 0.015);
      return vec4(mix(vec3(0.04, 0.05, 0.08), vec3(0.13, 0.83, 0.93), isPulse), 1.0);
    }
  }
  if (gen == 5) {
    // Pure GPU 4K-sharp Calibration Alignment Grid
    vec3 col = vec3(0.04, 0.05, 0.08);
    vec2 grid = abs(fract(uv * vec2(16.0, 9.0) - 0.5) - 0.5) / vec2(0.02, 0.02);
    float line = 1.0 - min(min(grid.x, grid.y), 1.0);
    col = mix(col, vec3(0.15, 0.65, 0.90), line * 0.45);

    // Center circle & diagonals
    vec2 p = (uv - 0.5) * vec2(1.777, 1.0);
    float circ = smoothstep(0.008, 0.0, abs(length(p) - 0.36));
    col = mix(col, vec3(0.95, 0.25, 0.37), circ);
    float diag = smoothstep(0.004, 0.0, min(abs(uv.x - uv.y), abs(uv.x - (1.0 - uv.y))));
    col = mix(col, vec3(0.22, 0.74, 0.97), diag * 0.7);

    // Border frame
    float border = step(uv.x, 0.004) + step(0.996, uv.x) + step(uv.y, 0.007) + step(0.993, uv.y);
    col = mix(col, vec3(0.13, 0.83, 0.93), clamp(border, 0.0, 1.0));
    return vec4(col, 1.0);
  }
  return vec4(0.0, 0.0, 0.0, 1.0);
}

void main() {
  if (uWipeDir == 1 && vUv.x > uWipeCutoff) discard;
  if (uWipeDir == 2 && vUv.x < (1.0 - uWipeCutoff)) discard;
  if (vUv.x < uCrop.x || vUv.x > (1.0 - uCrop.y) || vUv.y < uCrop.z || vUv.y > (1.0 - uCrop.w)) discard;

  // Sample cropped slice of the master canvas
  vec2 slicedUv = vec2(
    uSliceRect.x + vUv.x * uSliceRect.z,
    uSliceRect.y + vUv.y * uSliceRect.w
  );
  vec4 color = (uGeneratorType > 0)
    ? evalGpuGenerator(uGeneratorType, slicedUv, uTime)
    : texture(uTex, slicedUv);

  // Full Broadcast Video Proc Amp (Black Lift -> White Gain -> RGB Gain -> Brightness/Contrast -> Gamma -> Hue -> Saturation)
  vec3 rgb = (color.rgb + vec3(uProcAmp.w)) * uProcAmp.z * uRgbGain;
  rgb = rgb + vec3(uBrightness);
  rgb = (rgb - 0.5) * uContrast + 0.5;
  rgb = pow(max(rgb, vec3(0.0)), vec3(1.0 / max(uProcAmp.y, 0.1)));

  // Hue rotation (Rodrigues rotation around luma axis)
  if (abs(uProcAmp.x) > 0.001) {
    float cosA = cos(uProcAmp.x);
    float sinA = sin(uProcAmp.x);
    vec3 k = vec3(0.57735);
    rgb = rgb * cosA + cross(k, rgb) * sinA + k * dot(k, rgb) * (1.0 - cosA);
  }

  // Saturation
  float luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  rgb = mix(vec3(luma), rgb, uSaturation);

  // Projector soft-edge blending feather (smooth gamma curve)
  float edgeMask = 1.0;
  if (uEdgeBlend.x > 0.001) edgeMask *= clamp(vUv.x / uEdgeBlend.x, 0.0, 1.0);
  if (uEdgeBlend.y > 0.001) edgeMask *= clamp((1.0 - vUv.x) / uEdgeBlend.y, 0.0, 1.0);
  if (uEdgeBlend.z > 0.001) edgeMask *= clamp(vUv.y / uEdgeBlend.z, 0.0, 1.0);
  if (uEdgeBlend.w > 0.001) edgeMask *= clamp((1.0 - vUv.y) / uEdgeBlend.w, 0.0, 1.0);
  edgeMask = pow(edgeMask, max(uEdgeGamma, 0.1));

  // Effective alpha for Key & Fill (supports both true RGBA alpha and optional Luma Key threshold)
  float srcAlpha = color.a;
  if (uLumaKeyThreshold > 0.001) {
    float rawLuma = dot(color.rgb, vec3(0.2126, 0.7152, 0.0722));
    srcAlpha *= smoothstep(uLumaKeyThreshold * 0.6, uLumaKeyThreshold, rawLuma);
  }
  float effectiveAlpha = clamp(srcAlpha * uOpacity * edgeMask, 0.0, 1.0);

  if (uOutputMode == 2) {
    // KEY OUTPUT: Linear grayscale alpha matte (white = opaque, black = transparent)
    fragColor = vec4(vec3(effectiveAlpha), effectiveAlpha);
  } else if (uOutputMode == 3) {
    // INVERTED KEY OUTPUT
    float inv = 1.0 - effectiveAlpha;
    fragColor = vec4(vec3(inv), 1.0);
  } else {
    // STANDARD / FILL OUTPUT
    rgb *= edgeMask;
    fragColor = vec4(clamp(rgb, 0.0, 1.0), effectiveAlpha);
  }
}
`;

/**
 * Solves the 3x3 projective homography mapping the unit square
 * (0,0)->tl, (1,0)->tr, (1,1)->br, (0,1)->bl.
 * Returned in column-major order for WebGL mat3.
 */
export function computeCornerPinMatrix(pin: CornerPin): Float32Array {
  const [x0, y0] = pin.tl;
  const [x1, y1] = pin.tr;
  const [x2, y2] = pin.br;
  const [x3, y3] = pin.bl;

  const dx1 = x1 - x2;
  const dy1 = y1 - y2;
  const dx2 = x3 - x2;
  const dy2 = y3 - y2;
  const sx = x0 - x1 + x2 - x3;
  const sy = y0 - y1 + y2 - y3;

  const det = dx1 * dy2 - dx2 * dy1;
  if (Math.abs(det) < 1e-6) {
    return new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  }

  const g = (sx * dy2 - dx2 * sy) / det;
  const h = (dx1 * sy - sx * dy1) / det;

  const a = x1 - x0 + g * x1;
  const b = x3 - x0 + h * x3;
  const c = x0;
  const d = y1 - y0 + g * y1;
  const e = y3 - y0 + h * y3;
  const f = y0;

  // Column-major 3x3 for GLSL
  return new Float32Array([a, d, g, b, e, h, c, f, 1]);
}

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const shader = gl.createShader(type)!;
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`WebGL2 shader compile error: ${log}`);
  }
  return shader;
}

interface TextureCacheMeta {
  tex: WebGLTexture;
  lastSource: TexImageSource | null;
  lastVideoTime: number;
  lastVideoFrameId: number;
  lastWidth: number;
  lastHeight: number;
  lastUploadedMs: number;
}

export function hexToRgbNorm(hex?: string): [number, number, number] {
  const clean = (hex || "#000000").replace("#", "");
  if (clean.length !== 6) return [0, 0, 0];
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return [
    Number.isFinite(r) ? r : 0,
    Number.isFinite(g) ? g : 0,
    Number.isFinite(b) ? b : 0,
  ];
}

function generatorToInt(gen?: GpuShaderGenerator): number {
  switch (gen) {
    case "solid":
      return 1;
    case "gradient":
      return 2;
    case "pulse":
      return 3;
    case "smpte":
      return 4;
    case "grid":
      return 5;
    default:
      return 0;
  }
}

/**
 * Hardware-accelerated WebGL2 multi-layer compositor with 4-point perspective
 * corner-pin warping, pure GLSL GPU generators, blend modes, color grading,
 * and rvfc zero-waste hardware video frame upload.
 */
export class CompositorEngine {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private ctx2d: CanvasRenderingContext2D | null = null;
  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private textures = new Map<string, TextureCacheMeta>();
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private overlayCanvas: HTMLCanvasElement | null = null;
  private overlayCtx: CanvasRenderingContext2D | null = null;
  private gpuInfo: GpuAdapterInfo = {
    backend: "Canvas2D",
    renderer: "Software 2D",
    vendor: "CPU",
    maxTextureSize: 2048,
  };

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.initWebGL();
    this.canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.gl = null;
      this.textures.clear();
    });
    this.canvas.addEventListener("webglcontextrestored", () => {
      this.textures.clear();
      this.initWebGL();
    });
  }

  get backendName(): "WebGL2" | "Canvas2D" {
    return this.gl ? "WebGL2" : "Canvas2D";
  }

  getGpuInfo(): GpuAdapterInfo {
    return this.gpuInfo;
  }

  private initWebGL() {
    try {
      const gl = this.canvas.getContext("webgl2", {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        desynchronized: true, // Low-latency direct scanout where supported
        powerPreference: "high-performance",
        preserveDrawingBuffer: false,
      });
      if (!gl) {
        this.ctx2d = this.canvas.getContext("2d");
        return;
      }

      // Query active hardware GPU adapter name via WEBGL_debug_renderer_info
      const dbg = gl.getExtension("WEBGL_debug_renderer_info");
      const rawRenderer = dbg
        ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || "WebGL2 GPU")
        : String(gl.getParameter(gl.RENDERER) || "WebGL2 GPU");
      const rawVendor = dbg
        ? String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) || "")
        : String(gl.getParameter(gl.VENDOR) || "");
      const maxTex = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096);
      // Clean up ANGLE wrapper string for crisp display
      const shortRenderer = rawRenderer
        .replace(/^ANGLE\s*\([^,]+,\s*/i, "")
        .replace(/\s*Direct3D11.*$/i, " (D3D11)")
        .replace(/\)$/, "")
        .trim();

      this.gpuInfo = {
        backend: "WebGL2",
        renderer: shortRenderer || rawRenderer,
        vendor: rawVendor,
        maxTextureSize: maxTex,
      };

      const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
      const program = gl.createProgram()!;
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(program) || "Program link error");
      }
      gl.deleteShader(vs);
      gl.deleteShader(fs);

      // Subdivided 8x8 quad mesh so perspective corner-pin interpolation is ultra-smooth
      const grid = 8;
      const verts: number[] = [];
      for (let gy = 0; gy < grid; gy++) {
        for (let gx = 0; gx < grid; gx++) {
          const u0 = gx / grid;
          const v0 = gy / grid;
          const u1 = (gx + 1) / grid;
          const v1 = (gy + 1) / grid;
          verts.push(
            u0, v0, u0, v0,
            u1, v0, u1, v0,
            u0, v1, u0, v1,
            u1, v0, u1, v0,
            u1, v1, u1, v1,
            u0, v1, u0, v1
          );
        }
      }

      const vao = gl.createVertexArray()!;
      gl.bindVertexArray(vao);
      const vbo = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);

      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
      gl.bindVertexArray(null);

      this.gl = gl;
      this.program = program;
      this.vao = vao;

      const names = [
        "uHomography",
        "uScale",
        "uOffset",
        "uRotation",
        "uTex",
        "uOpacity",
        "uBrightness",
        "uContrast",
        "uSaturation",
        "uWipeCutoff",
        "uWipeDir",
        "uSliceRect",
        "uEdgeBlend",
        "uEdgeGamma",
        "uOutputMode",
        "uLumaKeyThreshold",
        "uGeneratorType",
        "uTime",
        "uSolidColor",
        "uCrop",
        "uProcAmp",
        "uRgbGain",
      ];
      for (const n of names) {
        this.uniforms[n] = gl.getUniformLocation(program, n);
      }
    } catch {
      this.gl = null;
      this.ctx2d = this.canvas.getContext("2d");
    }
  }

  private getOrCreateTexture(id: string): TextureCacheMeta {
    const gl = this.gl!;
    let meta = this.textures.get(id);
    if (!meta) {
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      meta = {
        tex,
        lastSource: null,
        lastVideoTime: -1,
        lastVideoFrameId: -1,
        lastWidth: 0,
        lastHeight: 0,
        lastUploadedMs: 0,
      };
      this.textures.set(id, meta);
    }
    return meta;
  }

  private uploadSourceIfChanged(
    meta: TextureCacheMeta,
    source: TexImageSource,
    videoFrameId?: number
  ): boolean {
    const gl = this.gl!;
    let w = 0;
    let h = 0;
    let needsUpload = true;

    if (source instanceof HTMLVideoElement) {
      if (source.readyState < 2 || source.videoWidth === 0) return false;
      w = source.videoWidth;
      h = source.videoHeight;
      // Prefer exact rvfc frame ID when available; fallback to currentTime
      if (videoFrameId !== undefined) {
        if (meta.lastSource === source && meta.lastVideoFrameId === videoFrameId && meta.lastWidth === w) {
          needsUpload = false;
        } else {
          meta.lastVideoFrameId = videoFrameId;
          meta.lastVideoTime = source.currentTime;
        }
      } else if (meta.lastSource === source && meta.lastVideoTime === source.currentTime && meta.lastWidth === w) {
        needsUpload = false;
      } else {
        meta.lastVideoTime = source.currentTime;
      }
    } else if (source instanceof HTMLImageElement) {
      if (!source.complete || source.naturalWidth === 0) return false;
      w = source.naturalWidth;
      h = source.naturalHeight;
      if (meta.lastSource === source && meta.lastWidth === w) {
        needsUpload = false;
      }
    } else if (source instanceof HTMLCanvasElement) {
      w = source.width;
      h = source.height;
      const now = performance.now();
      if (w <= 64 && h <= 64 && meta.lastSource === source) {
        needsUpload = false;
      } else if (meta.lastSource === source && meta.lastWidth === w && now - meta.lastUploadedMs < 32) {
        needsUpload = false;
      } else {
        meta.lastUploadedMs = now;
      }
    }

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, meta.tex);

    if (needsUpload) {
      try {
        if (meta.lastWidth === w && meta.lastHeight === h && w > 0) {
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source);
        } else {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
          meta.lastWidth = w;
          meta.lastHeight = h;
        }
        meta.lastSource = source;
      } catch (err) {
        console.error("[CompositorEngine] Texture upload failed:", err);
        return false;
      }
    }
    return true;
  }

  private applyBlendMode(gl: WebGL2RenderingContext, mode: BlendMode) {
    gl.enable(gl.BLEND);
    switch (mode) {
      case "add":
        gl.blendEquation(gl.FUNC_ADD);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
        break;
      case "multiply":
        gl.blendEquation(gl.FUNC_ADD);
        gl.blendFunc(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA);
        break;
      case "screen":
        gl.blendEquation(gl.FUNC_ADD);
        gl.blendFunc(gl.ONE_MINUS_DST_COLOR, gl.ONE);
        break;
      case "overlay":
        gl.blendEquation(gl.FUNC_ADD);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_COLOR);
        break;
      case "normal":
      default:
        gl.blendEquation(gl.FUNC_ADD);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        break;
    }
  }

  render(opts: CompositeFrameOptions) {
    const w = this.canvas.width;
    const h = this.canvas.height;

    if (this.gl && this.program && this.vao) {
      this.renderWebGL(opts, w, h);
    } else if (this.ctx2d) {
      this.renderFallback2D(opts, w, h);
    }
  }

  private renderWebGL(opts: CompositeFrameOptions, w: number, h: number) {
    const gl = this.gl!;
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const effectiveMaster = opts.blackout ? 0 : Math.max(0, Math.min(1, opts.masterOpacity));
    if (effectiveMaster <= 0.001 && !opts.showTestGrid && !opts.identifyText) {
      return;
    }

    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.uniform1i(this.uniforms.uTex, 0);

    const vertexCount = 8 * 8 * 6;
    const wipeDir =
      opts.transitionType === "wipeLeft"
        ? 1
        : opts.transitionType === "wipeRight"
        ? 2
        : 0;
    const wipeCutoff = opts.transitionProgress ?? 1;

    const timeSec = opts.timeSec ?? performance.now() / 1000;

    // Render layers bottom-to-top
    for (const layer of opts.layers) {
      const alpha = layer.opacity * effectiveMaster;
      if (alpha <= 0.001) continue;

      const genInt = generatorToInt(layer.gpuGenerator);
      let srcW = 0;
      let srcH = 0;
      if (genInt === 0) {
        if (!layer.source) continue;
        const meta = this.getOrCreateTexture(layer.id);
        if (!this.uploadSourceIfChanged(meta, layer.source, layer.videoFrameId)) continue;
        srcW = meta.lastWidth;
        srcH = meta.lastHeight;
      }

      // Layer-to-Output Routing region (defaults to full master canvas [0,0,1,1])
      const region = layer.targetRegion ?? { x: 0, y: 0, w: 1, h: 1 };
      const regionPxW = Math.max(1, w * region.w);
      const regionPxH = Math.max(1, h * region.h);

      // Preserve natural aspect ratio relative to the layer's target region ("fit" = keep scale, "fill" = cover, "stretch" = raw)
      let aspectScaleX = 1;
      let aspectScaleY = 1;
      const mode = layer.scaleMode ?? "fit";
      if (genInt === 0 && mode !== "stretch" && srcW > 0 && srcH > 0) {
        const srcAspect = srcW / srcH;
        const targetAspect = regionPxW / regionPxH;
        if (Math.abs(srcAspect - targetAspect) > 0.001) {
          if (mode === "fit") {
            if (srcAspect > targetAspect) {
              aspectScaleY = targetAspect / srcAspect;
            } else {
              aspectScaleX = srcAspect / targetAspect;
            }
          } else if (mode === "fill") {
            if (srcAspect > targetAspect) {
              aspectScaleX = srcAspect / targetAspect;
            } else {
              aspectScaleY = targetAspect / srcAspect;
            }
          }
        }
      }

      this.applyBlendMode(gl, layer.blendMode);

      const homography = computeCornerPinMatrix(opts.outputCornerPin ?? layer.cornerPin);
      const slice = opts.outputSlice ?? { x: 0, y: 0, w: 1, h: 1 };
      const edge = opts.outputEdgeBlend ?? { left: 0, right: 0, top: 0, bottom: 0, gamma: 2.2 };
      const modeInt =
        opts.outputMode === "fill"
          ? 1
          : opts.outputMode === "key"
          ? 2
          : opts.outputMode === "keyInverted"
          ? 3
          : 0;
      const solid = layer.solidColor ?? [0, 0, 0];

      const finalScaleX = layer.scaleX * aspectScaleX * region.w;
      const finalScaleY = layer.scaleY * aspectScaleY * region.h;
      const finalOffsetX = region.x + region.w * 0.5 - 0.5 + layer.offsetX * region.w;
      const finalOffsetY = region.y + region.h * 0.5 - 0.5 + layer.offsetY * region.h;

      gl.uniformMatrix3fv(this.uniforms.uHomography, false, homography);
      gl.uniform2f(this.uniforms.uScale, finalScaleX, finalScaleY);
      gl.uniform2f(this.uniforms.uOffset, finalOffsetX, finalOffsetY);
      gl.uniform1f(this.uniforms.uRotation, (layer.rotation * Math.PI) / 180);
      gl.uniform1f(this.uniforms.uOpacity, alpha);
      gl.uniform1f(this.uniforms.uBrightness, layer.colorGrade.brightness);
      gl.uniform1f(this.uniforms.uContrast, layer.colorGrade.contrast);
      gl.uniform1f(this.uniforms.uSaturation, layer.colorGrade.saturation);
      gl.uniform1f(this.uniforms.uWipeCutoff, wipeCutoff);
      gl.uniform1i(this.uniforms.uWipeDir, wipeDir);
      gl.uniform4f(this.uniforms.uSliceRect, slice.x, slice.y, slice.w, slice.h);
      gl.uniform4f(this.uniforms.uEdgeBlend, edge.left, edge.right, edge.top, edge.bottom);
      gl.uniform1f(this.uniforms.uEdgeGamma, edge.gamma);
      gl.uniform1i(this.uniforms.uOutputMode, modeInt);
      gl.uniform1f(this.uniforms.uLumaKeyThreshold, opts.lumaKeyThreshold ?? 0);
      gl.uniform1i(this.uniforms.uGeneratorType, genInt);
      gl.uniform1f(this.uniforms.uTime, timeSec);
      gl.uniform3f(this.uniforms.uSolidColor, solid[0], solid[1], solid[2]);
      const cr = layer.crop;
      gl.uniform4f(
        this.uniforms.uCrop,
        cr?.left ?? 0,
        cr?.right ?? 0,
        cr?.top ?? 0,
        cr?.bottom ?? 0
      );
      const cg = layer.colorGrade;
      gl.uniform4f(
        this.uniforms.uProcAmp,
        ((cg.hue ?? 0) * Math.PI) / 180,
        cg.gamma ?? 1,
        cg.gain ?? 1,
        cg.lift ?? 0
      );
      gl.uniform3f(
        this.uniforms.uRgbGain,
        cg.redGain ?? 1,
        cg.greenGain ?? 1,
        cg.blueGain ?? 1
      );

      gl.drawArrays(gl.TRIANGLES, 0, vertexCount);
    }

    // Optional calibration grid or Display Identify overlay
    if (opts.showTestGrid || opts.identifyText) {
      const overlay = this.renderOverlayTexture(w, h, !!opts.showTestGrid, opts.identifyText || null);
      const meta = this.getOrCreateTexture("__overlay__");
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, meta.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, overlay);
      this.applyBlendMode(gl, "normal");
      gl.uniformMatrix3fv(
        this.uniforms.uHomography,
        false,
        computeCornerPinMatrix(opts.outputCornerPin ?? { tl: [0, 0], tr: [1, 0], br: [1, 1], bl: [0, 1] })
      );
      gl.uniform2f(this.uniforms.uScale, 1, 1);
      gl.uniform2f(this.uniforms.uOffset, 0, 0);
      gl.uniform1f(this.uniforms.uRotation, 0);
      gl.uniform1f(this.uniforms.uOpacity, 1);
      gl.uniform1f(this.uniforms.uBrightness, 0);
      gl.uniform1f(this.uniforms.uContrast, 1);
      gl.uniform1f(this.uniforms.uSaturation, 1);
      gl.uniform1f(this.uniforms.uWipeCutoff, 1);
      gl.uniform1i(this.uniforms.uWipeDir, 0);
      gl.uniform4f(this.uniforms.uSliceRect, 0, 0, 1, 1);
      gl.uniform4f(this.uniforms.uEdgeBlend, 0, 0, 0, 0);
      gl.uniform1f(this.uniforms.uEdgeGamma, 1.0);
      gl.uniform1i(this.uniforms.uOutputMode, 0);
      gl.uniform1f(this.uniforms.uLumaKeyThreshold, 0);
      gl.uniform1i(this.uniforms.uGeneratorType, 0);
      gl.uniform1f(this.uniforms.uTime, timeSec);
      gl.uniform3f(this.uniforms.uSolidColor, 0, 0, 0);
      gl.uniform4f(this.uniforms.uCrop, 0, 0, 0, 0);
      gl.uniform4f(this.uniforms.uProcAmp, 0, 1, 1, 0);
      gl.uniform3f(this.uniforms.uRgbGain, 1, 1, 1);
      gl.drawArrays(gl.TRIANGLES, 0, vertexCount);
    }

    gl.bindVertexArray(null);
  }

  private renderOverlayTexture(
    w: number,
    h: number,
    showGrid: boolean,
    identifyText: string | null
  ): HTMLCanvasElement {
    if (!this.overlayCanvas) {
      this.overlayCanvas = document.createElement("canvas");
      this.overlayCtx = this.overlayCanvas.getContext("2d");
    }
    if (this.overlayCanvas.width !== w || this.overlayCanvas.height !== h) {
      this.overlayCanvas.width = w;
      this.overlayCanvas.height = h;
    }
    const ctx = this.overlayCtx!;
    ctx.clearRect(0, 0, w, h);

    if (showGrid) {
      ctx.strokeStyle = "rgba(34, 211, 238, 0.5)";
      ctx.lineWidth = 2;
      const cols = 8;
      const rows = 6;
      for (let i = 0; i <= cols; i++) {
        const x = (i / cols) * w;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      for (let j = 0; j <= rows; j++) {
        const y = (j / rows) * h;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
      ctx.strokeStyle = "#f43f5e";
      ctx.lineWidth = 4;
      ctx.strokeRect(2, 2, w - 4, h - 4);
    }

    if (identifyText) {
      ctx.fillStyle = "rgba(6, 182, 212, 0.9)";
      ctx.fillRect(w * 0.15, h * 0.35, w * 0.7, h * 0.3);
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 6;
      ctx.strokeRect(w * 0.15, h * 0.35, w * 0.7, h * 0.3);
      ctx.fillStyle = "#041016";
      ctx.font = `bold ${Math.round(h * 0.08)}px monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(identifyText, w / 2, h / 2);
    }

    return this.overlayCanvas;
  }

  private renderFallback2D(opts: CompositeFrameOptions, w: number, h: number) {
    const ctx = this.ctx2d!;
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, w, h);

    const effectiveMaster = opts.blackout ? 0 : opts.masterOpacity;
    if (effectiveMaster <= 0.001) return;

    for (const layer of opts.layers) {
      if (!layer.source) continue;
      ctx.save();
      ctx.globalAlpha = layer.opacity * effectiveMaster;
      ctx.drawImage(layer.source as CanvasImageSource, 0, 0, w, h);
      ctx.restore();
    }
  }

  dispose() {
    if (this.gl) {
      for (const meta of this.textures.values()) {
        this.gl.deleteTexture(meta.tex);
      }
      this.textures.clear();
      if (this.program) this.gl.deleteProgram(this.program);
      if (this.vao) this.gl.deleteVertexArray(this.vao);
    }
  }
}
