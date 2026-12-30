import * as pc from 'playcanvas';

/**
 * Where the picture is drawn when the full chain of effects is off. The scene goes into a target of its own, whose size and
 * edge smoothing can change at any time, and one pass brings that to the canvas. The canvas keeps its size: resizing it
 * costs a visible hitch, and the browser would stretch a small one softly. This pass stretches it with sharp edges.
 */
export class Screen {
  /** Share of the canvas per side. */
  scale = 1;
  /** Samples per pixel along edges: 1, 2 or 4. */
  samples = 4;
  /** Stretch a small picture softly, with one lookup for each pixel instead of nine. */
  soft = false;
  private on = false;
  private rt: pc.RenderTarget | null = null;
  private readonly pass: pc.RenderPassShaderQuad;
  private readonly shaders: pc.Shader[];
  private readonly size = new Float32Array(4);
  private readonly tex: pc.ScopeId;
  private readonly dim: pc.ScopeId;
  private readonly device: pc.GraphicsDevice;
  private readonly camera: pc.CameraComponent;

  constructor(app: pc.AppBase, camera: pc.CameraComponent) {
    const d = this.device = app.graphicsDevice;
    this.camera = camera;
    this.tex = d.scope.resolve('uPicture');
    this.dim = d.scope.resolve('uPictureSize');
    this.shaders = [[COPY_GLSL, COPY_WGSL], [STRETCH_GLSL, STRETCH_WGSL], [SMOOTH_GLSL, SMOOTH_WGSL]].map(([glsl, wgsl], k) => pc.ShaderUtils.createShader(d, {
      uniqueName: `Screen${k}`, attributes: { aPosition: pc.SEMANTIC_POSITION }, vertexChunk: 'quadVS',
      fragmentGLSL: glsl, fragmentWGSL: wgsl,
    }));
    const pass = this.pass = new pc.RenderPassShaderQuad(d);
    pass.name = 'Screen';
    pass.init(null);
    // Every pixel is written: nothing of the last picture has to be kept or cleared.
    pass.before = () => {
      const c = this.rt!.colorBuffer!, s = this.size;
      s[0] = c.width; s[1] = c.height; s[2] = 1 / c.width; s[3] = 1 / c.height;
      this.tex.setValue(c);
      this.dim.setValue(s);
    };
    d.on('resizecanvas', () => this.fit());
  }

  get enabled(): boolean { return this.on; }
  set enabled(on: boolean) { if (on !== this.on) { this.on = on; this.update(); } }

  /** Take over changed settings. */
  update(): void {
    const { camera } = this, after = camera.camera.afterPasses as unknown as pc.RenderPass[];
    if (!this.on || this.rt && this.rt.samples !== Math.min(this.samples, this.device.maxSamples)) {
      camera.renderTarget = null as unknown as pc.RenderTarget;
      this.rt?.destroyTextureBuffers();
      this.rt?.destroy();
      this.rt = null;
    }
    const at = after.indexOf(this.pass);
    if (!this.on) { if (at >= 0) after.splice(at, 1); return; }
    if (!this.rt) {
      const colorBuffer = new pc.Texture(this.device, {
        name: 'picture', width: 4, height: 4, format: pc.PIXELFORMAT_RGBA8, mipmaps: false,
        minFilter: pc.FILTER_LINEAR, magFilter: pc.FILTER_LINEAR, addressU: pc.ADDRESS_CLAMP_TO_EDGE, addressV: pc.ADDRESS_CLAMP_TO_EDGE,
      });
      this.rt = new pc.RenderTarget({ name: 'picture', colorBuffer, depth: true, samples: this.samples });
    }
    this.fit();
    camera.renderTarget = this.rt;
    if (at < 0) after.push(this.pass);
  }

  private fit(): void {
    if (!this.rt) return;
    const { width, height } = this.device, w = Math.max(4, Math.round(width * this.scale)), h = Math.max(4, Math.round(height * this.scale));
    // Without samples along the edges they are smoothed afterwards, which costs next to nothing and stretches as well.
    this.pass.shader = this.shaders[this.soft ? 0 : this.samples < 2 ? 2 : w < width || h < height ? 1 : 0];
    if (this.rt.width !== w || this.rt.height !== h) this.rt.resize(w, h);
  }
}

const COPY_GLSL = `
varying vec2 uv0;
uniform sampler2D uPicture;
void main() { gl_FragColor = vec4(texture2DLod(uPicture, uv0, 0.0).rgb, 1.0); }
`;
const COPY_WGSL = `
varying uv0: vec2f;
var uPicture: texture_2d<f32>;
var uPictureSampler: sampler;
@fragment fn fragmentMain(input: FragmentInput) -> FragmentOutput {
	var output: FragmentOutput;
	output.color = vec4f(textureSampleLevel(uPicture, uPictureSampler, input.uv0, 0.0).rgb, 1.0);
	return output;
}
`;

// Smooth edges for a picture drawn without samples (the short form of FXAA): where the brightness jumps, mix the colours
// along the edge. Flat places leave early and stay as sharp as they were.
const SMOOTH_GLSL = `
varying vec2 uv0;
uniform sampler2D uPicture;
uniform vec4 uPictureSize;
vec3 at(vec2 p) { return texture2DLod(uPicture, p, 0.0).rgb; }
float bright(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
void main() {
	vec2 px = uPictureSize.zw;
	vec3 m = at(uv0);
	float a = bright(at(uv0 - px)), b = bright(at(uv0 + vec2(px.x, -px.y))), c = bright(at(uv0 + vec2(-px.x, px.y))), d = bright(at(uv0 + px)), e = bright(m);
	float low = min(e, min(min(a, b), min(c, d))), high = max(e, max(max(a, b), max(c, d)));
	if (high - low < max(0.04, high * 0.125)) { gl_FragColor = vec4(m, 1.0); return; }
	vec2 dir = vec2(c + d - a - b, a + c - b - d);
	float small = max((a + b + c + d) * 0.03, 0.008);
	dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + small), -8.0, 8.0) * px;
	vec3 near = 0.5 * (at(uv0 - dir / 6.0) + at(uv0 + dir / 6.0)), wide = near * 0.5 + 0.25 * (at(uv0 - dir * 0.5) + at(uv0 + dir * 0.5));
	float w = bright(wide);
	gl_FragColor = vec4(w < low || w > high ? near : wide, 1.0);
}
`;
const SMOOTH_WGSL = `
varying uv0: vec2f;
var uPicture: texture_2d<f32>;
var uPictureSampler: sampler;
uniform uPictureSize: vec4f;
fn at(p: vec2f) -> vec3f { return textureSampleLevel(uPicture, uPictureSampler, p, 0.0).rgb; }
fn bright(c: vec3f) -> f32 { return dot(c, vec3f(0.299, 0.587, 0.114)); }
@fragment fn fragmentMain(input: FragmentInput) -> FragmentOutput {
	var output: FragmentOutput;
	let uv = input.uv0;
	let px = uniform.uPictureSize.zw;
	let m = at(uv);
	let a = bright(at(uv - px));
	let b = bright(at(uv + vec2f(px.x, -px.y)));
	let c = bright(at(uv + vec2f(-px.x, px.y)));
	let d = bright(at(uv + px));
	let e = bright(m);
	let low = min(e, min(min(a, b), min(c, d)));
	let high = max(e, max(max(a, b), max(c, d)));
	if (high - low < max(0.04, high * 0.125)) { output.color = vec4f(m, 1.0); return output; }
	var dir = vec2f(c + d - a - b, a + c - b - d);
	let small = max((a + b + c + d) * 0.03, 0.008);
	dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + small), vec2f(-8.0), vec2f(8.0)) * px;
	let near = 0.5 * (at(uv - dir / 6.0) + at(uv + dir / 6.0));
	let wide = near * 0.5 + 0.25 * (at(uv - dir * 0.5) + at(uv + dir * 0.5));
	let w = bright(wide);
	output.color = vec4f(select(wide, near, w < low || w > high), 1.0);
	return output;
}
`;

// A Catmull-Rom curve through 4x4 pixels, read as five smooth lookups: edges stay crisp where a plain stretch would blur
// them. Its overshoot is kept within the nearest pixels, or every edge would get a bright and a dark seam.
const STRETCH_GLSL = `
varying vec2 uv0;
uniform sampler2D uPicture;
uniform vec4 uPictureSize;
vec3 at(vec2 p) { return texture2DLod(uPicture, p * uPictureSize.zw, 0.0).rgb; }
void main() {
	vec2 p = uv0 * uPictureSize.xy, c = floor(p - 0.5) + 0.5, f = p - c;
	vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);
	vec2 mid = w1 + w2, m = c + w2 / mid;
	vec3 centre = at(m), left = at(vec2(c.x - 1.0, m.y)), right = at(vec2(c.x + 2.0, m.y)), up = at(vec2(m.x, c.y - 1.0)), down = at(vec2(m.x, c.y + 2.0));
	float k0 = w0.x * mid.y, k1 = w3.x * mid.y, k2 = mid.x * w0.y, k3 = mid.x * w3.y, k = mid.x * mid.y;
	vec3 sum = (centre * k + left * k0 + right * k1 + up * k2 + down * k3) / (k + k0 + k1 + k2 + k3);
	vec3 a = at(c), b = at(c + vec2(1.0, 0.0)), d = at(c + vec2(0.0, 1.0)), e = at(c + 1.0);
	gl_FragColor = vec4(clamp(sum, min(min(a, b), min(d, e)), max(max(a, b), max(d, e))), 1.0);
}
`;
const STRETCH_WGSL = `
varying uv0: vec2f;
var uPicture: texture_2d<f32>;
var uPictureSampler: sampler;
uniform uPictureSize: vec4f;
fn at(p: vec2f) -> vec3f { return textureSampleLevel(uPicture, uPictureSampler, p * uniform.uPictureSize.zw, 0.0).rgb; }
@fragment fn fragmentMain(input: FragmentInput) -> FragmentOutput {
	var output: FragmentOutput;
	let p = input.uv0 * uniform.uPictureSize.xy;
	let c = floor(p - 0.5) + 0.5;
	let f = p - c;
	let w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
	let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
	let w2 = f * (0.5 + f * (2.0 - 1.5 * f));
	let w3 = f * f * (-0.5 + 0.5 * f);
	let mid = w1 + w2;
	let m = c + w2 / mid;
	let k0 = w0.x * mid.y;
	let k1 = w3.x * mid.y;
	let k2 = mid.x * w0.y;
	let k3 = mid.x * w3.y;
	let k = mid.x * mid.y;
	let sum = (at(m) * k + at(vec2f(c.x - 1.0, m.y)) * k0 + at(vec2f(c.x + 2.0, m.y)) * k1 + at(vec2f(m.x, c.y - 1.0)) * k2 + at(vec2f(m.x, c.y + 2.0)) * k3) / (k + k0 + k1 + k2 + k3);
	let a = at(c);
	let b = at(c + vec2f(1.0, 0.0));
	let d = at(c + vec2f(0.0, 1.0));
	let e = at(c + 1.0);
	output.color = vec4f(clamp(sum, min(min(a, b), min(d, e)), max(max(a, b), max(d, e))), 1.0);
	return output;
}
`;
