import * as pc from 'playcanvas';

const a = new pc.Vec3(), b = new pc.Vec3(), dir = new pc.Vec3(), perp = new pc.Vec3(), elbow = new pc.Vec3(), v0 = new pc.Vec3(), v1 = new pc.Vec3();
const p0 = new pc.Vec3(), p1 = new pc.Vec3(), goal = new pc.Vec3(), tip = new pc.Vec3();
const q = new pc.Quat(), r = new pc.Quat(), axis = new pc.Vec3();

/** Shortest rotation taking direction `from` to `to`. */
export function between(from: pc.Vec3, to: pc.Vec3, out: pc.Quat): pc.Quat {
  v0.copy(from).normalize();
  v1.copy(to).normalize();
  const d = v0.dot(v1);
  if (d > 0.999999) return out.set(0, 0, 0, 1);
  if (d < -0.999999) {
    axis.cross(pc.Vec3.UP, v0);
    if (axis.lengthSq() < 1e-6) axis.cross(pc.Vec3.RIGHT, v0);
    return out.setFromAxisAngle(axis.normalize(), 180);
  }
  axis.cross(v0, v1);
  return out.set(axis.x, axis.y, axis.z, 1 + d).normalize();
}

/** Rotate `bone` in world space so that the point at `from` swings to `to`. */
function swing(bone: pc.Entity, pivot: pc.Vec3, from: pc.Vec3, to: pc.Vec3): void {
  between(p0.sub2(from, pivot), p1.sub2(to, pivot), q);
  bone.setRotation(r.mul2(q, bone.getRotation()));
}

/**
 * Two-bone IK. Bends upper/lower so `end` reaches `target`, elbow towards
 * `pole` (a world direction), then gives the end bone a world rotation.
 */
export function solveArm(upper: pc.Entity, lower: pc.Entity, end: pc.Entity, target: pc.Vec3, pole: pc.Vec3, rot: pc.Quat): void {
  a.copy(upper.getPosition());
  b.copy(lower.getPosition());
  const l1 = a.distance(b), l2 = b.distance(end.getPosition());
  dir.sub2(target, a);
  const d = Math.max(Math.abs(l1 - l2) + 1e-3, Math.min(dir.length(), (l1 + l2) * 0.999));
  dir.normalize();
  const cos = (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), sin = Math.sqrt(Math.max(0, 1 - cos * cos));
  perp.copy(pole).sub(v0.copy(dir).mulScalar(pole.dot(dir))).normalize();
  elbow.copy(a).add(v0.copy(dir).mulScalar(l1 * cos)).add(v1.copy(perp).mulScalar(l1 * sin));
  goal.copy(a).add(v0.copy(dir).mulScalar(d));
  swing(upper, a, b, elbow);
  b.copy(lower.getPosition());
  swing(lower, b, tip.copy(end.getPosition()), goal);
  end.setRotation(rot);
}
