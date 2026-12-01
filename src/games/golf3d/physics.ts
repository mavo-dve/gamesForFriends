import { Vector3, Quaternion, Euler } from 'three';
import type { HoleDef, BoxPiece, CylPiece, ZonePiece, FlamePiece, PortalPiece, Anim, Mat } from './course';

/**
 * Fisica della sola pallina contro un mondo di scatole (anche ruotate o in movimento) e cilindri.
 * Passo fisso: il risultato non dipende dagli FPS dello schermo.
 */

export const STEP = 1 / 240;
export const BALL_R = 0.17;
export const CUP_R = 0.3;
export const MAX_SHOT = 14;
const G = 18;
const SINK_SPEED = 2.9;
const KILL_Y = -2.5;
const BOOST = 26;

const FRICTION: Record<string, { c: number; k: number }> = {
  grass: { c: 1.1, k: 0.55 },
  sand: { c: 6, k: 3 },
  ice: { c: 0.12, k: 0.04 },
  boost: { c: 1.1, k: 0.55 },
  track: { c: 0.4, k: 0.1 },
  conveyor: { c: 1.1, k: 0.55 },
  jump: { c: 1.1, k: 0.55 },
  lava: { c: 1.1, k: 0.55 },
  wind: { c: 1.1, k: 0.55 },
};
const RESTITUTION: Partial<Record<Mat, number>> = { wall: 0.62, wood: 0.6, stone: 0.5, blade: 0.7, rail: 0.3, track: 0.05 };

export type OutCause = 'water' | 'void' | 'lava' | 'fire';
export type Event = { type: 'sink' } | { type: 'out'; water: boolean; cause: OutCause } | { type: 'stop' } | { type: 'bump'; id: number } | { type: 'hit'; speed: number } | { type: 'jump' } | { type: 'portal'; color: string };

/** Il getto di fuoco è acceso al tempo t? */
export const flameOn = (f: FlamePiece, t: number) => ((t + f.phase) % f.period) / f.period < f.on;

/** Posa di un pezzo animato al tempo t: posizione, rotazione e velocità di un punto. */
export class Pose {
  readonly c = new Vector3();
  readonly q = new Quaternion();
  readonly invQ = new Quaternion();
  private c0: Vector3;
  private q0: Quaternion;
  private anim?: Anim;
  private axis = new Vector3();
  private pivot = new Vector3();
  private slideV = new Vector3();
  private qa = new Quaternion();

  constructor(pos: [number, number, number], rot: [number, number, number] | undefined, anim?: Anim) {
    this.c0 = new Vector3(...pos);
    this.q0 = new Quaternion().setFromEuler(new Euler(...(rot ?? [0, 0, 0])));
    this.anim = anim;
    if (anim?.kind === 'spin') { this.axis.set(...anim.axis).normalize(); this.pivot.set(...anim.pivot); }
    this.update(0);
  }

  get moving() { return !!this.anim; }

  update(t: number) {
    const a = this.anim;
    if (!a) { this.c.copy(this.c0); this.q.copy(this.q0); }
    else if (a.kind === 'spin') {
      this.qa.setFromAxisAngle(this.axis, a.speed * t);
      this.q.copy(this.qa).multiply(this.q0);
      this.c.copy(this.c0).sub(this.pivot).applyQuaternion(this.qa).add(this.pivot);
    } else {
      const w = (2 * Math.PI) / a.period;
      const ph = w * t + (a.phase ?? 0);
      this.c.copy(this.c0).addScaledVector(new Vector3(...a.dir), a.amp * Math.sin(ph));
      this.q.copy(this.q0);
      this.slideV.set(...a.dir).multiplyScalar(a.amp * w * Math.cos(ph));
    }
    this.invQ.copy(this.q).invert();
  }

  /** Velocità del punto p (in coordinate mondo) appartenente al pezzo. */
  velocityAt(p: Vector3, out: Vector3) {
    const a = this.anim;
    if (!a) return out.set(0, 0, 0);
    if (a.kind === 'slide') return out.copy(this.slideV);
    // ω × (p − perno)
    const rx = p.x - this.pivot.x, ry = p.y - this.pivot.y, rz = p.z - this.pivot.z;
    const wx = this.axis.x * a.speed, wy = this.axis.y * a.speed, wz = this.axis.z * a.speed;
    return out.set(wy * rz - wz * ry, wz * rx - wx * rz, wx * ry - wy * rx);
  }
}

interface BoxC { kind: 'box'; id: number; piece: BoxPiece; pose: Pose; half: Vector3 }
interface CylC { kind: 'cyl'; id: number; piece: CylPiece; pose: Pose }
type Collider = BoxC | CylC;

export interface BallState { pos: [number, number, number]; vel: [number, number, number]; t: number }

export class World {
  readonly def: HoleDef;
  readonly colliders: Collider[] = [];
  readonly zones: ZonePiece[];
  readonly flames: FlamePiece[];
  readonly portals: PortalPiece[];
  private portalCool = 0;
  private jumpCool = 0;
  readonly pos = new Vector3();
  readonly vel = new Vector3();
  t = 0;
  rolling = false;
  grounded = false;
  private still = 0;
  private cup: Vector3;
  private tmp = new Vector3();
  private tmp2 = new Vector3();
  private n = new Vector3();
  private vk = new Vector3();

  constructor(def: HoleDef) {
    this.def = def;
    def.pieces.forEach((p, id) => {
      if (p.type === 'box' && !p.ghost) this.colliders.push({ kind: 'box', id, piece: p, pose: new Pose(p.pos, p.rot, p.anim), half: new Vector3(...p.half) });
      if (p.type === 'cyl') this.colliders.push({ kind: 'cyl', id, piece: p, pose: new Pose(p.pos, undefined, p.anim) });
    });
    this.zones = def.pieces.filter((p): p is ZonePiece => p.type === 'zone');
    this.flames = def.pieces.filter((p): p is FlamePiece => p.type === 'flame');
    this.portals = def.pieces.filter((p): p is PortalPiece => p.type === 'portal');
    this.cup = new Vector3(...def.cup);
    this.pos.set(def.tee[0], def.tee[1] + BALL_R, def.tee[2]);
  }

  save(): BallState { return { pos: this.pos.toArray(), vel: this.vel.toArray(), t: this.t }; }
  load(s: BallState) { this.pos.fromArray(s.pos); this.vel.fromArray(s.vel); this.t = s.t; this.rolling = this.vel.lengthSq() > 0; this.still = 0; }

  /** Tira: direzione orizzontale (dx, dz) e potenza 0..1. */
  shoot(dx: number, dz: number, power: number) {
    const l = Math.hypot(dx, dz) || 1;
    const s = Math.max(0, Math.min(1, power)) * MAX_SHOT;
    this.vel.set((dx / l) * s, 0, (dz / l) * s);
    this.rolling = true;
    this.still = 0;
  }

  placeAt(x: number, y: number, z: number) {
    this.pos.set(x, y, z);
    this.vel.set(0, 0, 0);
    this.rolling = false;
  }

  zoneAt(x: number, z: number): ZonePiece | undefined {
    for (let i = this.zones.length - 1; i >= 0; i--) {
      const zn = this.zones[i];
      if (zn.mat === 'wind') continue;
      if (x >= zn.x1 && x <= zn.x2 && z >= zn.z1 && z <= zn.z2 && Math.abs(this.pos.y - BALL_R - zn.y) < 0.3) return zn;
    }
    return undefined;
  }

  /** Aggiorna solo gli ostacoli animati (anche quando la pallina è ferma). */
  advanceTime(dt: number) {
    this.t += dt;
    for (const c of this.colliders) if (c.pose.moving) c.pose.update(this.t);
  }

  /** Un passo di simulazione. Restituisce gli eventi accaduti. */
  step(events: Event[] = []): Event[] {
    this.advanceTime(STEP);
    const p = this.pos, v = this.vel;

    if (!this.rolling) {
      // ferma, ma un ostacolo in movimento può comunque spingerla
      this.collide(events, true);
      if (this.vel.lengthSq() > 0.01) this.rolling = true;
      return events;
    }

    v.y -= G * STEP;
    // vento: spinge anche in aria
    for (const zn of this.zones) {
      if (zn.mat !== 'wind' || !zn.dir) continue;
      if (p.x >= zn.x1 && p.x <= zn.x2 && p.z >= zn.z1 && p.z <= zn.z2 && p.y < zn.y + 3) {
        v.x += zn.dir[0] * (zn.power ?? 8) * STEP; v.z += zn.dir[1] * (zn.power ?? 8) * STEP;
      }
    }
    p.addScaledVector(v, STEP);
    this.portalCool = Math.max(0, this.portalCool - STEP);
    this.jumpCool = Math.max(0, this.jumpCool - STEP);
    // portali
    for (const pt of this.portals) {
      if (this.portalCool > 0) break;
      if (Math.hypot(p.x - pt.a[0], p.z - pt.a[2]) < pt.r && Math.abs(p.y - BALL_R - pt.a[1]) < 0.5) {
        const sp = Math.max(3, Math.hypot(v.x, v.z));
        p.set(pt.b[0] + pt.out[0] * 0.5, pt.b[1] + BALL_R + 0.02, pt.b[2] + pt.out[1] * 0.5);
        v.set(pt.out[0] * sp, 0, pt.out[1] * sp);
        this.portalCool = 0.6;
        events.push({ type: 'portal', color: pt.color });
      }
    }
    // getti di fuoco
    for (const f of this.flames) {
      if (flameOn(f, this.t) && Math.hypot(p.x - f.pos[0], p.z - f.pos[2]) < f.r + BALL_R && p.y < f.pos[1] + 2.2) {
        v.set(0, 0, 0); this.rolling = false;
        events.push({ type: 'out', water: false, cause: 'fire' });
        return events;
      }
    }
    this.grounded = false;
    let groundN = 0;
    this.collide(events, false);
    if (this.grounded) groundN = 1;

    if (groundN) {
      const zone = this.zoneAt(p.x, p.z);
      if (zone?.mat === 'lava') {
        v.set(0, 0, 0); this.rolling = false;
        events.push({ type: 'out', water: false, cause: 'lava' });
        return events;
      }
      const fr = FRICTION[zone?.mat ?? (this.groundMat === 'track' ? 'track' : 'grass')] ?? FRICTION.grass;
      if (zone?.mat === 'jump' && this.jumpCool <= 0) {
        v.y = zone.power ?? 7;
        this.jumpCool = 0.4;
        events.push({ type: 'jump' });
      }
      if (zone?.mat === 'conveyor' && zone.dir) {
        // il nastro trascina la pallina verso la sua velocità
        const k = 6 * STEP, sp = zone.power ?? 3;
        v.x += (zone.dir[0] * sp - v.x * Math.abs(zone.dir[0])) * k;
        v.z += (zone.dir[1] * sp - v.z * Math.abs(zone.dir[1])) * k;
        this.still = 0;
      }
      // attrito di rotolamento sulla componente lungo la superficie
      const sp = v.length();
      if (sp > 0) {
        const ns = Math.max(0, sp - (fr.c + fr.k * sp) * STEP);
        v.multiplyScalar(ns / sp);
      }
      if (zone?.mat === 'boost' && zone.dir) {
        v.x += zone.dir[0] * BOOST * STEP;
        v.z += zone.dir[1] * BOOST * STEP;
      }

      // buca: abbastanza lenta e sopra il foro → dentro; vicino al bordo viene un po' attirata
      const dx = this.cup.x - p.x, dz = this.cup.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d < CUP_R && Math.abs(p.y - BALL_R - this.cup.y) < 0.12) {
        const hs = Math.hypot(v.x, v.z);
        if (hs < SINK_SPEED && d < CUP_R - 0.04) {
          v.set(0, 0, 0);
          this.rolling = false;
          events.push({ type: 'sink' });
          return events;
        }
        v.x += dx * 60 * STEP; v.z += dz * 60 * STEP;
      }

      if (v.length() < 0.12) {
        this.still += STEP;
        if (this.still > 0.2) {
          v.set(0, 0, 0);
          this.rolling = false;
          events.push({ type: 'stop' });
        }
      } else this.still = 0;
    } else this.still = 0;

    if (p.y < KILL_Y) {
      v.set(0, 0, 0);
      this.rolling = false;
      events.push({ type: 'out', water: !!this.def.water, cause: this.def.water ? 'water' : 'void' });
    }
    return events;
  }

  private groundMat: Mat = 'grass';

  private collide(events: Event[], restOnly: boolean) {
    const p = this.pos, v = this.vel, n = this.n, vk = this.vk;
    for (const c of this.colliders) {
      if (restOnly && !c.pose.moving) continue;
      let pen = 0;
      if (c.kind === 'box') {
        const local = this.tmp.copy(p).sub(c.pose.c).applyQuaternion(c.pose.invQ);
        const h = c.half;
        const cx = Math.max(-h.x, Math.min(h.x, local.x));
        const cy = Math.max(-h.y, Math.min(h.y, local.y));
        const cz = Math.max(-h.z, Math.min(h.z, local.z));
        const dx = local.x - cx, dy = local.y - cy, dz = local.z - cz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > BALL_R * BALL_R) continue;
        if (d2 > 1e-10) {
          const d = Math.sqrt(d2);
          n.set(dx / d, dy / d, dz / d);
          pen = BALL_R - d;
        } else {
          // centro dentro la scatola: esco dall'asse più vicino
          const ox = h.x - Math.abs(local.x), oy = h.y - Math.abs(local.y), oz = h.z - Math.abs(local.z);
          if (ox < oy && ox < oz) { n.set(Math.sign(local.x) || 1, 0, 0); pen = ox + BALL_R; }
          else if (oy < oz) { n.set(0, Math.sign(local.y) || 1, 0); pen = oy + BALL_R; }
          else { n.set(0, 0, Math.sign(local.z) || 1); pen = oz + BALL_R; }
        }
        n.applyQuaternion(c.pose.q);
      } else {
        // cilindro verticale
        const cc = c.pose.c, r = c.piece.r, hh = c.piece.hh;
        const dx = p.x - cc.x, dz = p.z - cc.z;
        const hd = Math.hypot(dx, dz);
        const top = cc.y + hh, bot = cc.y - hh;
        if (p.y > top && hd < r) {
          if (p.y - top > BALL_R) continue;
          n.set(0, 1, 0); pen = BALL_R - (p.y - top);
        } else if (p.y < bot - BALL_R || p.y > top + BALL_R) continue;
        else {
          if (hd > r + BALL_R || hd < 1e-6) continue;
          n.set(dx / hd, 0, dz / hd); pen = r + BALL_R - hd;
        }
      }

      p.addScaledVector(n, pen);
      c.pose.velocityAt(this.tmp2.copy(p).addScaledVector(n, -BALL_R), vk);
      const rx = v.x - vk.x, ry = v.y - vk.y, rz = v.z - vk.z;
      const vn = rx * n.x + ry * n.y + rz * n.z;
      const floorLike = n.y > 0.6;
      if (vn < 0) {
        const mat = c.piece.mat;
        let e: number;
        if (mat === 'bumper' && !floorLike) e = 1.05;
        else if (floorLike) e = -vn > 3 ? 0.3 : 0;
        else e = RESTITUTION[mat] ?? 0.55;
        v.set(rx - (1 + e) * vn * n.x + vk.x, ry - (1 + e) * vn * n.y + vk.y, rz - (1 + e) * vn * n.z + vk.z);
        if (mat === 'bumper' && !floorLike) {
          const sp = v.length();
          if (sp < 5) v.multiplyScalar(5 / Math.max(sp, 1e-3));
          events.push({ type: 'bump', id: c.id });
        } else if (!floorLike && -vn > 1.5) events.push({ type: 'hit', speed: -vn });
      }
      if (floorLike) { this.grounded = true; this.groundMat = c.piece.mat; }
    }
  }
}
