import * as pc from 'playcanvas';

const a = new pc.Vec3(), b = new pc.Vec3(), dir = new pc.Vec3(), perp = new pc.Vec3(), elbow = new pc.Vec3(), v0 = new pc.Vec3(), v1 = new pc.Vec3();
const p0 = new pc.Vec3(), p1 = new pc.Vec3(), goal = new pc.Vec3(), tip = new pc.Vec3();
const q = new pc.Quat(), r = new pc.Quat(), axis = new pc.Vec3();
const along = new pc.Vec3(), fore = new pc.Vec3(), hinge = new pc.Vec3(), want = new pc.Vec3(), mid = new pc.Vec3(), t0 = new pc.Quat(), t1 = new pc.Quat();
const DEG = 180 / Math.PI;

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

/** Degrees that `turn` rotates, from 0 to 180. */
export function angleOf(turn: pc.Quat): number { return 2 * Math.acos(Math.min(1, Math.abs(turn.w))) * DEG; }

/** The arm as it was modelled: elbow and wrist rotations at rest, and the way the fingers point from the wrist. */
export interface ArmRest { elbow: pc.Quat; wrist: pc.Quat; fingers: pc.Vec3 }
/** Share of the hand's roll that the forearm takes. Skin tears at the wrist with none of it, at the elbow with all of it. */
const FOREARM_ROLL = 0.6;

/**
 * Two-bone IK. Bends upper/lower so `end` reaches `target`, elbow towards
 * `pole` (a world direction), then gives the end bone a world rotation.
 *
 * The elbow is a hinge: the upper arm rolls until the forearm folds the way it was modelled to. The forearm then
 * shares the hand's roll. With `maxBend` the hand gives way instead of the wrist bending further than that many degrees.
 */
export function solveArm(upper: pc.Entity, lower: pc.Entity, end: pc.Entity, target: pc.Vec3, pole: pc.Vec3, rot: pc.Quat, rest: ArmRest, maxBend = 180): void {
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
  along.sub2(b, a).normalize();
  fore.sub2(goal, b).normalize();
  want.cross(along, fore);
  if (want.lengthSq() > 0.0025) {
    want.normalize();
    upper.getRotation().transformVector(hinge.set(rest.elbow.x, rest.elbow.y, rest.elbow.z), hinge);
    hinge.sub(v0.copy(along).mulScalar(hinge.dot(along))).normalize();
    const roll = Math.atan2(v0.cross(hinge, want).dot(along), hinge.dot(want)) * DEG;
    upper.setRotation(r.mul2(t0.setFromAxisAngle(along, roll), upper.getRotation()));
    lower.setLocalRotation(rest.elbow);
  }
  swing(lower, b, tip.copy(end.getPosition()), goal);

  t1.copy(rot);
  if (maxBend < 180) {
    between(t1.transformVector(rest.fingers, mid), fore, q);
    const bend = angleOf(q);
    if (bend > maxBend) t1.mul2(t0.slerp(pc.Quat.IDENTITY, q, 1 - maxBend / bend), rot);
  }
  // Roll of the hand about the forearm, compared with the arm at rest.
  axis.copy(end.getLocalPosition()).normalize();
  t0.copy(lower.getRotation()).invert().mul(t1).mul(r.copy(rest.wrist).invert());
  let roll = 2 * Math.atan2(t0.x * axis.x + t0.y * axis.y + t0.z * axis.z, t0.w) * DEG;
  if (roll > 180) roll -= 360; else if (roll < -180) roll += 360;
  lower.setRotation(r.mul2(lower.getRotation(), q.setFromAxisAngle(axis, roll * FOREARM_ROLL)));
  end.setRotation(t1);
}
