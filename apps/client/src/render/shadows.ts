import * as pc from 'playcanvas';
import type { Lit } from './light-grid.ts';

interface P3 { x: number; y: number; z: number }

/** Round-ended rods that stand for a body: head, trunk, limbs, feet and gun. Eight numbers each: one end, the radius there, the other end, one unused. */
export const RODS = 15;
/** Room between the shadow and the ground, so that they do not flicker into each other. */
const LIFT = 0.6;

interface Cast { e: pc.Entity; mi: pc.MeshInstance; rods: Float32Array; o: Float32Array; a: Float32Array; b: Float32Array; box: Float32Array; look: Float32Array }

/**
 * Soft shadows of soldiers on the ground, in the shape of their pose. The body is a handful of rods. Seen along the light
 * all of them are flat, so each pixel of the ground only has to know how far it is from a few lines. One quad for each
 * shadow, without a shadow map: that is much cheaper than drawing every soldier once more.
 */
export class BodyShadows {
  private readonly pool: Cast[] = [];
  private used = 0;
  private readonly app: pc.AppBase;
  private readonly mesh: pc.Mesh;
  private readonly mat: pc.ShaderMaterial;

  constructor(app: pc.AppBase) {
    this.app = app;
    this.mesh = new pc.Mesh(app.graphicsDevice);
    this.mesh.setPositions([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
    this.mesh.setIndices([0, 1, 2, 0, 2, 3]);
    this.mesh.update(pc.PRIMITIVE_TRIANGLES);
    this.mesh.aabb = new pc.BoundingBox(new pc.Vec3(), new pc.Vec3(90, 90, 90));
    this.mesh.incRefCount();
    this.mat = new pc.ShaderMaterial({ uniqueName: 'body-shadow', attributes: { aPosition: pc.SEMANTIC_POSITION }, vertexGLSL: VS_GLSL, fragmentGLSL: FS_GLSL, vertexWGSL: VS_WGSL, fragmentWGSL: FS_WGSL });
    this.mat.blendType = pc.BLEND_NORMAL;
    this.mat.depthWrite = false;
    this.mat.cull = pc.CULLFACE_NONE;
    this.mat.depthBias = this.mat.slopeDepthBias = -2;
    this.mat.update();
  }

  /**
   * The shadows of one body on the plane through `at` with the normal `n`: one that the sun casts, `reach` units long at most,
   * and a faint one of the sky above. How dark they are follows from the light at that place.
   */
  body(rods: Float32Array, at: P3, n: P3, sun: ArrayLike<number>, reach: number, lit: Lit, fade: number): void {
    const from = (x: number, y: number, z: number) => 0.3 * (lit.r[0] * x + lit.r[1] * y + lit.r[2] * z + lit.r[3]) + 0.5 * (lit.g[0] * x + lit.g[1] * y + lit.g[2] * z + lit.g[3]) + 0.2 * (lit.b[0] * x + lit.b[1] * y + lit.b[2] * z + lit.b[3]);
    const sky = Math.max(0.03, from(n.x, n.y, n.z)), slant = sun[0] * n.x + sun[1] * n.y + sun[2] * n.z;
    const direct = slant > 0.2 ? (0.3 * lit.sun[0] + 0.5 * lit.sun[1] + 0.2 * lit.sun[2]) * slant : 0, share = direct / (direct + sky);
    this.cast(rods, at, n, n.x, n.y, n.z, 1.5, 0.33, 1e4, 0.92 * (1 - share * 0.85) * fade);
    if (share > 0.03 && reach > 4) this.cast(rods, at, n, sun[0], sun[1], sun[2], 0.7, 0.045, reach, share * 0.96 * fade);
  }

  /** `blur`: softness at the ground, and how much is added for each unit of height. */
  private cast(rods: Float32Array, at: P3, n: P3, lx: number, ly: number, lz: number, blur: number, grow: number, reach: number, dark: number): void {
    if (dark < 0.02) return;
    const c = this.pool[this.used] ?? this.make();
    this.used++;
    // Two directions across the light: the first along the ground, the second towards the light's far side.
    const flat = Math.hypot(lx, lz), ux = flat > 1e-3 ? lz / flat : 1, uz = flat > 1e-3 ? -lx / flat : 0;
    const vx = -ly * uz, vy = lx * uz - lz * ux, vz = ly * ux, slant = lx * n.x + ly * n.y + lz * n.z, out = c.rods;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < RODS; i++) {
      const o = i * 8, r = rods[o + 3];
      const ax = rods[o] - at.x, ay = rods[o + 1] - at.y, az = rods[o + 2] - at.z, bx = rods[o + 4] - at.x, by = rods[o + 5] - at.y, bz = rods[o + 6] - at.z;
      const pu = ax * ux + az * uz, pv = ax * vx + ay * vy + az * vz, qu = bx * ux + bz * uz, qv = bx * vx + by * vy + bz * vz;
      // How high each end is above the ground, along the light.
      const pw = blur + grow * Math.max(0, (ax * n.x + ay * n.y + az * n.z) / slant - r), qw = blur + grow * Math.max(0, (bx * n.x + by * n.y + bz * n.z) / slant - r);
      out[o] = pu; out[o + 1] = pv; out[o + 2] = qu - pu; out[o + 3] = qv - pv;
      out[o + 4] = r; out[o + 5] = pw; out[o + 6] = qw - pw; out[o + 7] = 1 / Math.max(1e-3, (qu - pu) ** 2 + (qv - pv) ** 2);
      if (r <= 0) continue;
      x0 = Math.min(x0, pu - r - pw, qu - r - qw); x1 = Math.max(x1, pu + r + pw, qu + r + qw);
      y0 = Math.min(y0, pv - r - pw, qv - r - qw); y1 = Math.max(y1, pv + r + pw, qv + r + qw);
    }
    // From there along the light down to the ground: the corner, then the two edges.
    const down = (u: number, v: number, to: Float32Array, move: number) => {
      const x = ux * u + vx * v, y = vy * v, z = uz * u + vz * v, t = -(x * n.x + y * n.y + z * n.z) / slant;
      to[0] = x + lx * t + move * (at.x + n.x * LIFT); to[1] = y + ly * t + move * (at.y + n.y * LIFT); to[2] = z + lz * t + move * (at.z + n.z * LIFT);
    };
    down(x0, y0, c.o, 1); down(x1 - x0, 0, c.a, 0); down(0, y1 - y0, c.b, 0);
    c.box[0] = x0; c.box[1] = y0; c.box[2] = x1 - x0; c.box[3] = y1 - y0;
    // Across the light, the way that a shadow has gone along the ground away from the sun counts as negative `v`.
    c.look[0] = dark; c.look[1] = -reach * slant;
    c.e.enabled = true;
    c.e.setPosition(at.x, at.y, at.z);
  }

  /** Show those of this frame and hide the rest. */
  flush(): void {
    for (let i = this.used; i < this.pool.length; i++) if (this.pool[i].e.enabled) this.pool[i].e.enabled = false;
    this.used = 0;
  }

  private make(): Cast {
    const mi = new pc.MeshInstance(this.mesh, this.mat), e = new pc.Entity('shadow'), f = (n: number) => new Float32Array(n);
    const c: Cast = { e, mi, rods: f(RODS * 8), o: f(3), a: f(3), b: f(3), box: f(4), look: f(2) };
    e.addComponent('render', { meshInstances: [mi], castShadows: false, receiveShadows: false });
    mi.drawBucket = 190;
    mi.setParameter('uRods[0]', c.rods); mi.setParameter('uCorner', c.o); mi.setParameter('uEdgeA', c.a); mi.setParameter('uEdgeB', c.b); mi.setParameter('uBox', c.box); mi.setParameter('uLook', c.look);
    this.app.root.addChild(e);
    this.pool.push(c);
    return c;
  }
}

const VS_GLSL = `
attribute vec3 aPosition;
uniform mat4 matrix_viewProjection;
uniform vec3 uCorner;
uniform vec3 uEdgeA;
uniform vec3 uEdgeB;
uniform vec4 uBox;
varying vec2 vAt;
void main(void) {
	vAt = uBox.xy + uBox.zw * aPosition.xy;
	gl_Position = matrix_viewProjection * vec4(uCorner + uEdgeA * aPosition.x + uEdgeB * aPosition.y, 1.0);
}
`;
// A rod of radius r blurred by w covers as much of a pixel as the stretch from d-w to d+w has in common with the rod.
const FS_GLSL = `
#include "gammaPS"
uniform vec4 uRods[${RODS * 2}];
uniform vec2 uLook;
varying vec2 vAt;
void main(void) {
	float open = 1.0;
	for (int i = 0; i < ${RODS * 2}; i += 2) {
		vec4 a = uRods[i], b = uRods[i + 1];
		vec2 q = vAt - a.xy;
		float h = clamp(dot(q, a.zw) * b.w, 0.0, 1.0), d = length(q - a.zw * h), w = b.y + b.z * h;
		float c = clamp((min(d + w, b.x) - max(d - w, -b.x)) / (2.0 * w), 0.0, 1.0);
		open *= 1.0 - c * c * (3.0 - 2.0 * c);
	}
	float dark = (1.0 - open) * uLook.x * smoothstep(uLook.y - 3.0, uLook.y + 3.0, vAt.y);
	if (dark < 0.004) discard;
	gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0 - gammaCorrectOutput(vec3(1.0 - dark)).r);
}
`;
const VS_WGSL = `
attribute aPosition: vec3f;
uniform matrix_viewProjection: mat4x4f;
uniform uCorner: vec3f;
uniform uEdgeA: vec3f;
uniform uEdgeB: vec3f;
uniform uBox: vec4f;
varying vAt: vec2f;
@vertex
fn vertexMain(input: VertexInput) -> VertexOutput {
	var output: VertexOutput;
	output.vAt = uniform.uBox.xy + uniform.uBox.zw * input.aPosition.xy;
	output.position = uniform.matrix_viewProjection * vec4f(uniform.uCorner + uniform.uEdgeA * input.aPosition.x + uniform.uEdgeB * input.aPosition.y, 1.0);
	return output;
}
`;
const FS_WGSL = `
#include "gammaPS"
uniform uRods: array<vec4f, ${RODS * 2}>;
uniform uLook: vec2f;
varying vAt: vec2f;
@fragment
fn fragmentMain(input: FragmentInput) -> FragmentOutput {
	var output: FragmentOutput;
	var open = 1.0;
	for (var i = 0; i < ${RODS * 2}; i += 2) {
		let a = uniform.uRods[i];
		let b = uniform.uRods[i + 1];
		let q = input.vAt - a.xy;
		let h = clamp(dot(q, a.zw) * b.w, 0.0, 1.0);
		let d = length(q - a.zw * h);
		let w = b.y + b.z * h;
		let c = clamp((min(d + w, b.x) - max(d - w, -b.x)) / (2.0 * w), 0.0, 1.0);
		open = open * (1.0 - c * c * (3.0 - 2.0 * c));
	}
	let dark = (1.0 - open) * uniform.uLook.x * smoothstep(uniform.uLook.y - 3.0, uniform.uLook.y + 3.0, input.vAt.y);
	if (dark < 0.004) { discard; return output; }
	output.color = vec4f(0.0, 0.0, 0.0, 1.0 - gammaCorrectOutput(vec3f(1.0 - dark)).r);
	return output;
}
`;
