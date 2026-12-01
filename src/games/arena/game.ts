import * as THREE from 'three';
import type { GameContext } from '../types';
import { h } from '../../ui/dom';
import {
  HX, HZ, WALLS, BUSHES, SPAWNS, CUBE_SPOTS, HEROES, HERO_IDS, REGEN_DELAY, GAS_START,
  inBush, moveCircle, rayDist, expandShot, hitTest, projPos, projLife, gasRadius, aiThink, lineOfSight,
  type HeroId, type ShotEvent, type Proj,
} from './logic.ts';

interface Live { x: number; z: number; a: number; hp: number; mx: number; h: HeroId; c: number; t: number; sh: number }
interface DeadRec { at: number; by: string; place: number; x: number; z: number }
interface Fighter {
  id: string; name: string; color: string; hero: HeroId; local: boolean;
  x: number; z: number; aim: number; hp: number; maxHp: number; ammo: number; charge: number; cubes: number;
  lastHurt: number; lastShot: number; dead: number; place: number; kills: number;
  dash?: { t0: number; x0: number; z0: number; dx: number; dz: number; len: number; dur: number };
  ai?: { rand: () => number; mem: { strafe: number; wander: number; wx: number; wz: number }; next: number; out: ReturnType<typeof aiThink> | null };
  snaps?: Live[];
  gasTick?: number;
}

const fmt = (ms: number) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

function tex(w: number, hgt: number, draw: (g: CanvasRenderingContext2D) => void, repeat = false) {
  const c = document.createElement('canvas'); c.width = w; c.height = hgt;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// ------------------------------------------------------------------ modelli degli eroi

function makeHero(hero: HeroId, playerColor: string) {
  const g = new THREE.Group();
  const body = new THREE.Group();
  g.add(body);
  const H = HEROES[hero];
  const main = new THREE.MeshStandardMaterial({ color: H.color, roughness: 0.5 });
  const skin = new THREE.MeshStandardMaterial({ color: '#f1c27d', roughness: 0.7 });
  const dark = new THREE.MeshStandardMaterial({ color: '#2b2d36', roughness: 0.6 });
  const white = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.4 });
  const add = (geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = body) => { const mesh = new THREE.Mesh(geo, m); mesh.position.set(x, y, z); mesh.castShadow = true; parent.add(mesh); return mesh; };
  const eyes = (y: number, z: number, sx = 0.11) => { for (const s of [-1, 1]) { add(new THREE.SphereGeometry(0.07, 10, 8), white, s * sx, y, z); add(new THREE.SphereGeometry(0.038, 8, 6), dark, s * sx, y, z + 0.05); } };
  if (hero === 'freccia') {
    add(new THREE.CylinderGeometry(0.28, 0.36, 0.7, 14), main, 0, 0.55, 0);
    add(new THREE.SphereGeometry(0.27, 16, 12), skin, 0, 1.08, 0);
    const hood = add(new THREE.ConeGeometry(0.33, 0.55, 14), main, 0, 1.3, -0.04); hood.rotation.x = -0.2;
    eyes(1.1, 0.24);
    const bow = add(new THREE.TorusGeometry(0.42, 0.035, 6, 20, Math.PI), new THREE.MeshStandardMaterial({ color: '#8b5a2b' }), 0.38, 0.75, 0.25);
    bow.rotation.set(0, Math.PI / 2, Math.PI / 2);
  } else if (hero === 'brace') {
    add(new THREE.CylinderGeometry(0.36, 0.4, 0.75, 14), main, 0, 0.55, 0);
    add(new THREE.SphereGeometry(0.28, 16, 12), skin, 0, 1.12, 0);
    add(new THREE.BoxGeometry(0.6, 0.12, 0.3), new THREE.MeshStandardMaterial({ color: '#334155', metalness: 0.5 }), 0, 1.15, 0.12);
    for (const s of [-1, 1]) add(new THREE.CylinderGeometry(0.13, 0.13, 0.6, 10), new THREE.MeshStandardMaterial({ color: '#dc2626', metalness: 0.3, roughness: 0.4 }), s * 0.16, 0.7, -0.38);
    const noz = add(new THREE.CylinderGeometry(0.06, 0.1, 0.55, 10), dark, 0.32, 0.6, 0.35); noz.rotation.x = Math.PI / 2;
    add(new THREE.SphereGeometry(0.06, 8, 6), new THREE.MeshBasicMaterial({ color: '#ffb02e' }), 0.32, 0.6, 0.64);
  } else if (hero === 'botto') {
    add(new THREE.SphereGeometry(0.48, 20, 16), main, 0, 0.6, 0).scale.set(1, 0.95, 1);
    eyes(0.75, 0.42, 0.15);
    add(new THREE.SphereGeometry(0.22, 14, 10), dark, 0, 1.18, 0);
    const fuse = add(new THREE.CylinderGeometry(0.03, 0.03, 0.2, 6), new THREE.MeshStandardMaterial({ color: '#d4a373' }), 0.05, 1.42, 0); fuse.rotation.z = -0.4;
    add(new THREE.SphereGeometry(0.06, 8, 6), new THREE.MeshBasicMaterial({ color: '#ffd23f' }), 0.1, 1.52, 0);
    add(new THREE.SphereGeometry(0.17, 10, 8), dark, 0.45, 0.6, 0.25);
  } else {
    add(new THREE.BoxGeometry(0.95, 0.85, 0.7), main, 0, 0.62, 0);
    add(new THREE.BoxGeometry(0.55, 0.45, 0.5), skin, 0, 1.25, 0.02);
    add(new THREE.BoxGeometry(0.62, 0.18, 0.56), dark, 0, 1.5, 0);
    eyes(1.28, 0.28, 0.12);
    for (const s of [-1, 1]) add(new THREE.BoxGeometry(0.34, 0.34, 0.34), new THREE.MeshStandardMaterial({ color: '#94a3b8', metalness: 0.4 }), s * 0.62, 0.55, 0.2);
  }
  // piedi
  const feet: THREE.Mesh[] = [];
  for (const s of [-1, 1]) feet.push(add(new THREE.BoxGeometry(0.18, 0.12, 0.28), dark, s * 0.15, 0.06, 0.02, g));
  // anello del colore del giocatore
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.62, 32), new THREE.MeshBasicMaterial({ color: playerColor, transparent: true, opacity: 0.85 }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.03;
  g.add(ring);
  const mats: THREE.MeshStandardMaterial[] = [];
  body.traverse((o) => { const m = (o as THREE.Mesh).material; if (m instanceof THREE.MeshStandardMaterial && !mats.includes(m)) mats.push(m); });
  return { g, body, feet, ring, mats, hop: 0 };
}
type HeroModel = ReturnType<typeof makeHero>;

// ------------------------------------------------------------------ suoni

class ArenaSfx {
  muted = false;
  private ac: AudioContext | null = null;
  unlock() { if (!this.ac) { try { this.ac = new AudioContext(); } catch { return; } } if (this.ac.state === 'suspended') void this.ac.resume(); }
  private tone(f: number, d: number, v: number, type: OscillatorType = 'triangle', to?: number, delay = 0) {
    const ac = this.ac; if (!ac || this.muted) return;
    const t = ac.currentTime + delay, o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t); if (to) o.frequency.exponentialRampToValueAtTime(to, t + d);
    g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(g).connect(ac.destination); o.start(t); o.stop(t + d + 0.02);
  }
  private noise(d: number, v: number, f: number) {
    const ac = this.ac; if (!ac || this.muted) return;
    const len = Math.floor(ac.sampleRate * d), buf = ac.createBuffer(1, len, ac.sampleRate), data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
    const src = ac.createBufferSource(); src.buffer = buf;
    const fl = ac.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = f;
    const g = ac.createGain(); g.gain.value = v;
    src.connect(fl).connect(g).connect(ac.destination); src.start();
  }
  shot(h: HeroId, near: number) {
    const v = 0.04 + near * 0.12;
    if (h === 'freccia') this.tone(900, 0.12, v, 'triangle', 300);
    else if (h === 'brace') this.noise(0.35, v * 1.6, 1800);
    else if (h === 'botto') this.tone(300, 0.2, v, 'sine', 160);
    else { this.noise(0.18, v * 2, 1200); this.tone(150, 0.12, v, 'square', 70); }
  }
  boom(near: number) { this.noise(0.6, 0.15 + near * 0.35, 600); this.tone(80, 0.4, 0.1 + near * 0.2, 'sine', 40); }
  hit() { this.tone(1300, 0.06, 0.08, 'square'); }
  hurt() { this.tone(220, 0.15, 0.15, 'sawtooth', 120); }
  superReady() { [660, 880, 1320].forEach((f, i) => this.tone(f, 0.15, 0.12, 'triangle', undefined, i * 0.07)); }
  pick() { [988, 1319].forEach((f, i) => this.tone(f, 0.12, 0.12, 'triangle', undefined, i * 0.06)); }
  die() { this.tone(400, 0.7, 0.2, 'sawtooth', 60); }
  win() { [523, 659, 784, 1046, 1318].forEach((f, i) => this.tone(f, 0.25, 0.15, 'triangle', undefined, i * 0.12)); }
}

// ------------------------------------------------------------------ gioco

export function runArena(ctx: GameContext, wrap: HTMLElement) {
  const solo = ctx.mode === 'solo' || !ctx.shared;
  const shared = ctx.shared;
  const meId = ctx.me.uid;
  const sfx = new ArenaSfx();
  const now = () => ctx.serverNow();

  // ---- partecipanti ----
  const AI = [['Scheggia', '#ef4444'], ['Tornado', '#3b82f6'], ['Mirtillo', '#8b5cf6'], ['Pepe', '#eab308'], ['Lampo', '#06b6d4']] as const;
  const humans = [...ctx.players].sort((a, b) => (a.uid < b.uid ? -1 : 1));
  const fighters = new Map<string, Fighter>();
  const newFighter = (id: string, name: string, color: string, k: number, local: boolean): Fighter => {
    const [x, z] = SPAWNS[k % SPAWNS.length];
    return { id, name, color, hero: 'freccia', local, x, z, aim: Math.atan2(-x, -z), hp: 1, maxHp: 1, ammo: 3, charge: 0, cubes: 0, lastHurt: -9e9, lastShot: -9e9, dead: 0, place: 0, kills: 0 };
  };
  humans.forEach((p, k) => fighters.set(p.uid, newFighter(p.uid, p.name, p.color, k, p.uid === meId)));
  if (solo) AI.forEach(([name, color], k) => {
    const f = newFighter('ai-' + name, name, color, k + 1, true);
    let s = ctx.seed + k * 77;
    f.ai = { rand: () => { s = (s * 16807) % 2147483647; return s / 2147483647; }, mem: { strafe: k % 2 ? 1 : -1, wander: 0, wx: 0, wz: 0 }, next: 0, out: null };
    f.hero = HERO_IDS[(k + Math.floor(ctx.seed % 4)) % 4];
    fighters.set(f.id, f);
  });
  const me = fighters.get(meId)!;
  const setHero = (f: Fighter, h: HeroId) => { f.hero = h; f.maxHp = HEROES[h].hp * (1 + 0.1 * f.cubes); f.hp = f.maxHp; };
  for (const f of fighters.values()) setHero(f, f.hero);

  // ---- stato condiviso ----
  let startAt = Infinity;
  let pickEnd = Infinity;
  let shots: ShotEvent[] = [];
  const projCache = new Map<string, Proj[]>();
  let deadRec: Record<string, DeadRec> = {};
  let picked: Record<string, string> = {};
  let over: { winner: string | null; at: number } | null = null;
  let heroesSel: Record<string, HeroId> = {};
  const recvAt: Record<string, number> = {};
  let wakeAt = performance.now(), lastTickReal = performance.now();

  if (solo) pickEnd = Infinity;
  else void shared!.claim('pickEnd', now() + 11000);
  const stopShared = solo ? null : shared!.on((d) => {
    if (typeof d.pickEnd === 'number') { pickEnd = d.pickEnd; startAt = pickEnd + 3000; }
    heroesSel = (d.heroes ?? {}) as Record<string, HeroId>;
    shots = Object.entries((d.shots ?? {}) as Record<string, Omit<ShotEvent, 'id'>>).map(([id, s]) => ({ id, ...s }));
    deadRec = (d.dead ?? {}) as Record<string, DeadRec>;
    picked = (d.picked ?? {}) as Record<string, string>;
    over = (d.over as typeof over) ?? null;
    for (const [u, h0] of Object.entries(heroesSel)) { const f = fighters.get(u); if (f && !f.local && f.hero !== h0) setHero(f, h0); }
    for (const [u, r] of Object.entries(deadRec)) {
      const f = fighters.get(u);
      if (f && !f.dead) { f.dead = r.at; f.place = r.place; onDeath(f, r.by); }
    }
  });
  const stopPeers = solo ? null : ctx.onPeers((states) => {
    for (const [u, s] of Object.entries(states)) {
      const l = s as Live; const f = fighters.get(u);
      if (!f || f.local || !l || typeof l.x !== 'number') continue;
      f.snaps = f.snaps ?? [];
      if (!f.snaps.length || f.snaps[f.snaps.length - 1].t !== l.t) { f.snaps.push(l); if (f.snaps.length > 6) f.snaps.shift(); recvAt[u] = performance.now(); }
      f.hp = l.hp; f.maxHp = l.mx; f.cubes = l.c; f.aim = l.a; f.lastShot = Math.max(f.lastShot, l.sh);
      if (f.hero !== l.h) setHero(f, l.h);
    }
  });

  // ---- DOM ----
  const canvas = h('canvas', { class: 'ar-canvas' }) as HTMLCanvasElement;
  const labels = h('div', { class: 'ar-labels' });
  const dmgLayer = h('div', { class: 'ar-dmg' });
  const topLeft = h('div', { class: 'ar-tl' });
  const gasEl = h('div', { class: 'ar-gas' });
  const feed = h('div', { class: 'ar-feed' });
  const hpBar = h('div', { class: 'ar-hp' }, h('i'), h('span'));
  const ammoBar = h('div', { class: 'ar-ammo' }, h('i'), h('i'), h('i'));
  const superBtn = h('button', { class: 'ar-super', 'aria-label': 'Super' }, h('span', {}, 'SUPER'));
  const banner = h('div', { class: 'ar-banner hidden' });
  const overlay = h('div', { class: 'ar-overlay hidden' });
  const moveJoy = h('div', { class: 'ar-joy move' }, h('i'));
  const aimJoy = h('div', { class: 'ar-joy aim' }, h('i'));
  const muteBtn = h('button', { class: 'ar-mute', onclick: () => { sfx.muted = !sfx.muted; muteBtn.textContent = sfx.muted ? '🔇' : '🔊'; } }, '🔊');
  const touch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  const help = h('div', { class: 'ar-keys' }, 'WASD muoversi · clic sparare · Spazio o tasto destro: super');
  wrap.append(canvas, labels, dmgLayer, topLeft, gasEl, feed, muteBtn, h('div', { class: 'ar-bottom' }, hpBar, ammoBar), superBtn, moveJoy, aimJoy, banner, overlay);
  if (!touch) wrap.append(help);
  let bannerT = 0;
  const say = (txt: string, ms = 1600, cls = '') => { banner.textContent = txt; banner.className = `ar-banner ${cls}`; clearTimeout(bannerT); bannerT = window.setTimeout(() => banner.classList.add('hidden'), ms); };
  const feedLine = (txt: string) => { const el = h('div', {}, txt); feed.prepend(el); setTimeout(() => el.remove(), 5000); while (feed.children.length > 4) feed.lastChild?.remove(); };

  // ---- three.js ----
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#2b1d3f');
  const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 120);
  scene.add(new THREE.HemisphereLight('#fff3e0', '#4b3a6b', 1.15));
  const sun = new THREE.DirectionalLight('#ffffff', 2.1);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = sun.shadow.camera.bottom = -22;
  sun.shadow.camera.right = sun.shadow.camera.top = 22;
  sun.shadow.bias = -0.0006;
  sun.position.set(-8, 25, 12);
  scene.add(sun);

  // terreno, muri, cespugli
  const groundTex = tex(128, 128, (g) => {
    g.fillStyle = '#d9b77e'; g.fillRect(0, 0, 128, 128);
    g.fillStyle = '#cfa96c'; g.fillRect(0, 0, 64, 64); g.fillRect(64, 64, 64, 64);
    for (let i = 0; i < 400; i++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '0,0,0' : '255,255,255'},0.05)`; g.fillRect(Math.random() * 128, Math.random() * 128, 2, 2); }
  }, true);
  groundTex.repeat.set(HX, HZ);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(HX * 2, HZ * 2), new THREE.MeshStandardMaterial({ map: groundTex, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true;
  scene.add(ground);
  const outside = new THREE.Mesh(new THREE.PlaneGeometry(140, 140), new THREE.MeshStandardMaterial({ color: '#3d2b55', roughness: 1 }));
  outside.rotation.x = -Math.PI / 2; outside.position.y = -0.02; scene.add(outside);
  const wallTex = tex(64, 64, (g) => { g.fillStyle = '#b4532a'; g.fillRect(0, 0, 64, 64); g.fillStyle = '#9a4422'; for (let y = 0; y < 64; y += 16) for (let x = (y / 16) % 2 ? 0 : 16; x < 64; x += 32) g.fillRect(x, y, 30, 14); g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(0, 0, 64, 6); }, true);
  const wallMat = new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.85 });
  for (const w of WALLS) {
    const sx = w[2] - w[0], sz = w[3] - w[1];
    const geo = new THREE.BoxGeometry(sx, 1.4, sz);
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * Math.max(sx, sz), uv.getY(i) * 1.4);
    const m = new THREE.Mesh(geo, wallMat);
    m.position.set((w[0] + w[2]) / 2, 0.7, (w[1] + w[3]) / 2); m.castShadow = m.receiveShadow = true;
    scene.add(m);
  }
  // bordo dell'arena
  for (const [x, z, sx, sz] of [[0, -HZ - 0.4, HX * 2 + 1.6, 0.8], [0, HZ + 0.4, HX * 2 + 1.6, 0.8], [-HX - 0.4, 0, 0.8, HZ * 2], [HX + 0.4, 0, 0.8, HZ * 2]] as const) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, 1.1, sz), wallMat); m.position.set(x, 0.55, z); m.castShadow = true; scene.add(m);
  }
  const bushMat = new THREE.MeshStandardMaterial({ color: '#2f9e44', roughness: 0.8, transparent: true });
  const bushMat2 = new THREE.MeshStandardMaterial({ color: '#40c057', roughness: 0.8, transparent: true });
  for (const b of BUSHES) {
    for (let x = b[0] + 0.45; x < b[2]; x += 0.75) for (let z = b[1] + 0.45; z < b[3]; z += 0.75) {
      const m = new THREE.Mesh(new THREE.IcosahedronGeometry(0.55 + Math.random() * 0.15, 1), Math.random() < 0.5 ? bushMat : bushMat2);
      m.position.set(x + (Math.random() - 0.5) * 0.2, 0.55, z + (Math.random() - 0.5) * 0.2);
      m.castShadow = true;
      scene.add(m);
    }
  }
  // gas: muro verde che si restringe + terreno verde fuori
  const gasWall = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 3, 64, 1, true), new THREE.MeshBasicMaterial({ color: '#4ade80', transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false }));
  gasWall.position.y = 1.5; scene.add(gasWall);
  const gasFloor = new THREE.Mesh(new THREE.RingGeometry(1, 60, 64), new THREE.MeshBasicMaterial({ color: '#22c55e', transparent: true, opacity: 0.35, depthWrite: false }));
  gasFloor.rotation.x = -Math.PI / 2; gasFloor.position.y = 0.05; scene.add(gasFloor);

  // cubi energia
  const cubeMat = new THREE.MeshStandardMaterial({ color: '#c084fc', emissive: '#a855f7', emissiveIntensity: 0.8, roughness: 0.2 });
  const cubeMeshes = new Map<string, THREE.Mesh>();
  const cubes = () => {
    const out: { id: string; x: number; z: number }[] = [];
    if (now() >= startAt) CUBE_SPOTS.forEach(([x, z], i) => out.push({ id: `c${i}`, x, z }));
    for (const f of fighters.values()) if (f.dead) out.push({ id: `d-${f.id}`, x: f.x, z: f.z });
    return out.filter((c) => !picked[c.id]);
  };

  // eroi
  const models = new Map<string, HeroModel>();
  const labelEls = new Map<string, { el: HTMLElement; bar: HTMLElement; name: HTMLElement }>();
  function ensureModel(f: Fighter) {
    const m0 = models.get(f.id);
    if (m0 && m0.g.userData.hero === f.hero) return m0;
    if (m0) scene.remove(m0.g);
    const m = makeHero(f.hero, f.color);
    m.g.userData.hero = f.hero;
    scene.add(m.g);
    models.set(f.id, m);
    if (!labelEls.has(f.id)) {
      const bar = h('i'), name = h('b', { style: { color: f.color } }, f.id === meId ? 'Tu' : f.name);
      const el = h('div', { class: `ar-label${f.id === meId ? ' me' : ''}` }, name, h('div', { class: 'bar' }, bar));
      labels.append(el);
      labelEls.set(f.id, { el, bar, name });
    }
    return m;
  }

  // proiettili, mira, effetti
  const bulletGeo = new THREE.CapsuleGeometry(0.12, 0.45, 4, 8);
  bulletGeo.rotateX(Math.PI / 2);
  const bulletMats: Record<HeroId, THREE.Material> = {
    freccia: new THREE.MeshBasicMaterial({ color: '#d9f99d' }),
    brace: new THREE.MeshBasicMaterial({ color: '#ffb02e' }),
    botto: new THREE.MeshStandardMaterial({ color: '#1f1f28', roughness: 0.3 }),
    roccia: new THREE.MeshBasicMaterial({ color: '#fde68a' }),
  };
  const projMeshes = new Map<string, THREE.Object3D>();
  const lobShadowMat = new THREE.MeshBasicMaterial({ color: '#ff3b3b', transparent: true, opacity: 0.45, depthWrite: false });
  const aimMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide });
  const aimRect = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), aimMat);
  aimRect.rotation.x = -Math.PI / 2;
  const aimGroup = new THREE.Group(); aimGroup.add(aimRect); aimGroup.visible = false; scene.add(aimGroup);
  const aimCircle = new THREE.Mesh(new THREE.RingGeometry(0.85, 1, 40), aimMat);
  aimCircle.rotation.x = -Math.PI / 2; aimCircle.visible = false; scene.add(aimCircle);

  const PN = 600;
  const pGeo = new THREE.BufferGeometry();
  const pPos = new Float32Array(PN * 3), pCol = new Float32Array(PN * 3);
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
  const pts = new THREE.Points(pGeo, new THREE.PointsMaterial({ size: 0.28, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  pts.frustumCulled = false; scene.add(pts);
  const pd = Array.from({ length: PN }, () => ({ l: 0, vx: 0, vy: 0, vz: 0, g: 1 }));
  let pn = 0;
  const FIRE = [new THREE.Color('#ffd23f'), new THREE.Color('#ff7a1a'), new THREE.Color('#ff3b1a')];
  function emit(x: number, y: number, z: number, c: THREE.Color, vx: number, vy: number, vz: number, life = 0.5, grav = 1) {
    const i = pn++ % PN;
    pPos.set([x, y, z], i * 3); pCol.set([c.r, c.g, c.b], i * 3);
    pd[i] = { l: life, vx, vy, vz, g: grav };
  }
  function burst(x: number, z: number, n: number, colors: THREE.Color[], power = 5, y = 0.6) {
    for (let k = 0; k < n; k++) emit(x, y, z, colors[k % colors.length], (Math.random() - 0.5) * power, Math.random() * power * 0.8, (Math.random() - 0.5) * power, 0.4 + Math.random() * 0.4);
  }
  let shake = 0;

  // numeri dei danni
  function dmgNumber(x: number, z: number, n: number, kind: 'mine' | 'hurt' | 'heal') {
    const v = new THREE.Vector3(x, 1.9, z).project(camera);
    const el = h('span', { class: `ar-num ${kind}` }, kind === 'heal' ? `+${Math.round(n)}` : String(Math.round(n)));
    el.style.left = `${((v.x + 1) / 2) * cssW + (Math.random() - 0.5) * 30}px`;
    el.style.top = `${((1 - v.y) / 2) * cssH}px`;
    dmgLayer.append(el);
    setTimeout(() => el.remove(), 900);
  }

  // ---- scelta dell'eroe ----
  let myHero: HeroId = HERO_IDS[Math.floor(Math.random() * 4)];
  function showPick() {
    const stat = (label: string, v: number) => h('div', { class: 'ar-stat' }, h('small', {}, label), h('div', {}, h('i', { style: { width: `${Math.round(v * 100)}%` } })));
    const card = (id: HeroId) => {
      const H = HEROES[id];
      return h('button', { class: `ar-card${myHero === id ? ' on' : ''}`, style: `--c:${H.color}`, onclick: () => { myHero = id; sfx.unlock(); setHero(me, id); if (!solo) void shared!.set(`heroes/${meId}`, id); showPick(); } },
        h('div', { class: 'ar-avatar', style: { background: H.color } }, H.name[0]),
        h('b', {}, H.name), h('small', {}, H.role),
        stat('Vita', H.hp / 7000), stat('Danno', (id === 'roccia' ? H.dmg * 5 : H.dmg) / 2000), stat('Gittata', H.range / 11), stat('Velocità', (H.speed - 5) / 1.5),
        h('p', {}, `⚡ ${H.superName}: ${H.superDesc}`));
    };
    const timer = h('span', { class: 'ar-pick-timer' });
    overlay.className = 'ar-overlay pick';
    overlay.replaceChildren(h('div', { class: 'ar-pick' },
      h('h2', {}, 'Scegli il tuo eroe'), timer,
      h('div', { class: 'ar-cards' }, ...HERO_IDS.map(card)),
      solo ? h('button', { class: 'btn btn-primary', onclick: () => { startAt = now() + 3000; pickEnd = now(); overlay.classList.add('hidden'); } }, 'Combatti!') : h('p', { class: 'muted' }, 'La partita parte quando finisce il tempo')));
    overlay.classList.remove('hidden');
  }
  setHero(me, myHero);
  if (!solo) void shared!.set(`heroes/${meId}`, myHero);
  showPick();

  // ---- comandi ----
  const keys = new Set<string>();
  let mouse: { x: number; z: number } | null = null;
  const onKeyDown = (e: KeyboardEvent) => {
    sfx.unlock();
    const k = e.key.toLowerCase();
    keys.add(k);
    if ((k === ' ' || k === 'e') && mouse) { fireSuper(Math.atan2(mouse.x - me.x, mouse.z - me.z), mouse.x, mouse.z); e.preventDefault(); }
  };
  const onKeyUp = (e: KeyboardEvent) => keys.delete(e.key.toLowerCase());
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  const ray = new THREE.Raycaster();
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const toGround = (cx: number, cy: number) => {
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1), camera);
    const p = new THREE.Vector3();
    return ray.ray.intersectPlane(groundPlane, p) ? { x: p.x, z: p.z } : null;
  };
  // joystick: sinistra = movimento, destra = mira (rilascia per sparare, tocco rapido = mira automatica)
  let moveTouch: { id: number; x: number; y: number; dx: number; dy: number } | null = null;
  let aimTouch: { id: number; x: number; y: number; dx: number; dy: number; sup: boolean } | null = null;
  const JR = 60;
  const setKnob = (el: HTMLElement, dx: number, dy: number) => { (el.firstChild as HTMLElement).style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`; };
  const place = (el: HTMLElement, x: number, y: number) => { const r = wrap.getBoundingClientRect(); el.style.left = `${x - r.left}px`; el.style.top = `${y - r.top}px`; el.classList.add('on'); };
  canvas.addEventListener('pointerdown', (e) => {
    sfx.unlock();
    if (e.pointerType === 'mouse') {
      if (e.button === 2) { const p = toGround(e.clientX, e.clientY); if (p) fireSuper(Math.atan2(p.x - me.x, p.z - me.z), p.x, p.z); return; }
      const p = toGround(e.clientX, e.clientY); if (p) fireMain(Math.atan2(p.x - me.x, p.z - me.z), p.x, p.z);
      return;
    }
    canvas.setPointerCapture(e.pointerId);
    const r = wrap.getBoundingClientRect();
    if (e.clientX - r.left < r.width / 2) { if (!moveTouch) { moveTouch = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0 }; place(moveJoy, e.clientX, e.clientY); } }
    else if (!aimTouch) { aimTouch = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0, sup: false }; place(aimJoy, e.clientX, e.clientY); }
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  const onMove = (e: PointerEvent) => {
    if (e.pointerType === 'mouse') { mouse = toGround(e.clientX, e.clientY); }
    for (const [t, el] of [[moveTouch, moveJoy], [aimTouch, aimJoy]] as const) {
      if (!t || t.id !== e.pointerId) continue;
      let dx = e.clientX - t.x, dy = e.clientY - t.y;
      const l = Math.hypot(dx, dy);
      if (l > JR) { dx = (dx / l) * JR; dy = (dy / l) * JR; }
      t.dx = dx; t.dy = dy;
      setKnob(el, dx, dy);
    }
  };
  canvas.addEventListener('pointermove', onMove);
  superBtn.addEventListener('pointermove', onMove);
  const endTouch = (e: PointerEvent) => {
    if (moveTouch && e.pointerId === moveTouch.id) { moveTouch = null; moveJoy.classList.remove('on'); setKnob(moveJoy, 0, 0); }
    if (aimTouch && e.pointerId === aimTouch.id) {
      const t = aimTouch; aimTouch = null; aimJoy.classList.remove('on'); setKnob(aimJoy, 0, 0);
      superBtn.classList.remove('aiming');
      const l = Math.hypot(t.dx, t.dy);
      if (l < 12) autoFire(t.sup);
      else {
        // la telecamera guarda da sud: su sullo schermo = −z
        const a = Math.atan2(t.dx, t.dy);
        const k = Math.min(1, l / JR) * HEROES[me.hero].range;
        const tx = me.x + Math.sin(a) * k, tz = me.z + Math.cos(a) * k;
        if (t.sup) fireSuper(a, tx, tz); else fireMain(a, tx, tz);
      }
    }
  };
  canvas.addEventListener('pointerup', endTouch);
  canvas.addEventListener('pointercancel', endTouch);
  superBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault(); sfx.unlock();
    if (me.charge < 1) return;
    if (e.pointerType === 'mouse') { autoFire(true); return; }
    superBtn.setPointerCapture(e.pointerId);
    aimTouch = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0, sup: true };
    superBtn.classList.add('aiming');
  });
  superBtn.addEventListener('pointerup', endTouch);
  superBtn.addEventListener('pointercancel', endTouch);

  // ---- azioni ----
  const playing = () => { const t = now(); return t >= startAt && !over; };
  function visibleTo(viewer: Fighter, f: Fighter) {
    if (!inBush(f.x, f.z)) return true;
    return Math.hypot(f.x - viewer.x, f.z - viewer.z) < 3.2 || now() - f.lastShot < 1200;
  }
  function nearestEnemy(f: Fighter, range: number) {
    let best: Fighter | null = null, bd = range;
    for (const o of fighters.values()) {
      if (o === f || o.dead || !visibleTo(f, o)) continue;
      const d = Math.hypot(o.x - f.x, o.z - f.z);
      if (d < bd) { bd = d; best = o; }
    }
    return best;
  }
  function autoFire(sup: boolean) {
    const H = HEROES[me.hero];
    const t = nearestEnemy(me, H.range + 1);
    const a = t ? Math.atan2(t.x - me.x, t.z - me.z) : me.aim;
    const tx = t ? t.x : me.x + Math.sin(a) * H.range * 0.7, tz = t ? t.z : me.z + Math.cos(a) * H.range * 0.7;
    if (sup) fireSuper(a, tx, tz); else fireMain(a, tx, tz);
  }
  function emitShot(f: Fighter, s: 0 | 1, a: number, tx: number, tz: number) {
    const H = HEROES[f.hero];
    const d = Math.hypot(tx - f.x, tz - f.z);
    const lim = Math.min(d, H.range + (s ? 1 : 0));
    const ev = { o: f.id, h: f.hero, s, x: +f.x.toFixed(2), z: +f.z.toFixed(2), a: +a.toFixed(4), t: now(), tx: +(f.x + Math.sin(a) * lim).toFixed(2), tz: +(f.z + Math.cos(a) * lim).toFixed(2), m: +(1 + 0.1 * f.cubes).toFixed(2) };
    f.lastShot = ev.t; f.aim = a;
    if (solo || (f.ai && f !== me)) shots.push({ id: `${f.id}-${ev.t}-${Math.random().toString(36).slice(2, 6)}`, ...ev });
    else {
      const id = `${meId.slice(0, 6)}${ev.t.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
      void shared!.set(`shots/${id}`, ev);
      setTimeout(() => { void shared!.set(`shots/${id}`, null); }, 7000);
      shots.push({ id, ...ev });
    }
    if (f.hero === 'roccia' && s) f.dash = { t0: ev.t, x0: f.x, z0: f.z, dx: Math.sin(a), dz: Math.cos(a), len: rayDist(f.x, f.z, Math.sin(a), Math.cos(a), 7.5, 0.45), dur: 0.35 };
    sfx.shot(f.hero, f === me ? 1 : Math.max(0, 1 - Math.hypot(f.x - me.x, f.z - me.z) / 18));
  }
  function fireMain(a: number, tx: number, tz: number, f: Fighter = me) {
    if (!playing() || f.dead || f.ammo < 1 || f.dash) return;
    f.ammo -= 1;
    emitShot(f, 0, a, tx, tz);
  }
  function fireSuper(a: number, tx: number, tz: number, f: Fighter = me) {
    if (!playing() || f.dead || f.charge < 1 || f.dash) return;
    f.charge = 0;
    emitShot(f, 1, a, tx, tz);
    if (f === me) say(`⚡ ${HEROES[f.hero].superName}!`, 900, 'super');
  }

  const projOf = (s: ShotEvent) => { let p = projCache.get(s.id); if (!p) { p = expandShot(s); projCache.set(s.id, p); } return p; };
  const applied = new Set<string>();
  const seenHits = new Set<string>();

  function damage(victim: Fighter, amount: number, by: string, t: number) {
    if (victim.dead) return;
    victim.hp -= amount;
    victim.lastHurt = t;
    if (victim === me) { sfx.hurt(); shake = Math.min(0.5, shake + 0.2); dmgNumber(victim.x, victim.z, amount, 'hurt'); }
    if (victim.hp <= 0) die(victim, by, t);
  }
  function die(f: Fighter, by: string, t: number) {
    if (f.dead) return;
    const alive = [...fighters.values()].filter((o) => !o.dead && !gone(o)).length;
    f.dead = t; f.place = alive; f.hp = 0;
    if (!solo && f === me) void shared!.claim(`dead/${meId}`, { at: t, by, place: alive, x: +f.x.toFixed(2), z: +f.z.toFixed(2) } satisfies DeadRec);
    onDeath(f, by);
  }
  function onDeath(f: Fighter, by: string) {
    const killer = fighters.get(by);
    if (killer && killer !== f) killer.kills++;
    burst(f.x, f.z, 50, [new THREE.Color(f.color), new THREE.Color('#ffffff'), FIRE[0]], 7);
    feedLine(by === 'gas' ? `☠️ ${f.name} è finito nel gas` : `💥 ${killer?.id === meId ? 'Tu' : killer?.name ?? '?'} → ${f.id === meId ? 'te' : f.name}`);
    if (f === me) { sfx.die(); say(`Eliminato! ${me.place}° posto`, 3500, 'bad'); }
    else if (by === meId) { sfx.hit(); say('💥 Eliminato!', 1200, 'good'); }
  }
  const gone = (f: Fighter) => {
    if (solo || f.local || now() < startAt + 8000) return false;
    const p = performance.now();
    if (p - wakeAt < 10000) return false;
    return !recvAt[f.id] || p - recvAt[f.id] > 10000;
  };

  // ---- fine partita ----
  let finished = false;
  function checkOver() {
    if (over || !playing()) return;
    const alive = [...fighters.values()].filter((f) => !f.dead && !gone(f));
    if (alive.length > 1) return;
    const o = { winner: alive[0]?.id ?? null, at: now() };
    if (solo) over = o; else void shared!.claim('over', o);
  }
  function showEnd() {
    if (!over || finished) return;
    finished = true;
    const won = over.winner === meId;
    const n = fighters.size;
    const place = won ? 1 : me.place || 2;
    if (won) { sfx.win(); say('🏆 VITTORIA!', 4000, 'win'); } else if (!me.dead) say(`Vince ${fighters.get(over.winner ?? '')?.name ?? 'nessuno'}`, 4000, 'win');
    const score = (n + 1 - place) * 10000 + me.kills * 100;
    const label = `${won ? '🏆 Vittoria' : `${place}° posto`} · ${me.kills} ${me.kills === 1 ? 'eliminazione' : 'eliminazioni'}`;
    setTimeout(() => ctx.finish({ score, label, lb: { variant: solo ? 'vittorie contro il computer' : 'vittorie', kind: 'wins', win: won } }), 3200);
  }

  // ---- telecamera ----
  let cssW = 1, cssH = 1;
  function layout() {
    const r = wrap.getBoundingClientRect();
    cssW = Math.max(1, r.width); cssH = Math.max(1, r.height);
    renderer.setSize(cssW, cssH, false);
    camera.aspect = cssW / cssH;
    camera.fov = cssH > cssW ? 58 : 46;
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(layout);
  ro.observe(wrap);
  layout();
  const camTarget = new THREE.Vector3(me.x, 0, me.z);
  let spectate: Fighter = me;

  // ---- ciclo ----
  let raf = 0, prevT = performance.now(), prevServer = now(), lastPub = 0, superWasReady = false;
  function tick(tm: number) {
    const dt = Math.min(0.1, (tm - prevT) / 1000);
    prevT = tm;
    const pnow = performance.now();
    if (pnow - lastTickReal > 1500) wakeAt = pnow;
    lastTickReal = pnow;
    const t = now();
    const tPrev = prevServer;
    prevServer = t;

    // scelta dell'eroe (in stanza): la mia scelta è condivisa
    if (!solo && t < pickEnd) {
      const timer = overlay.querySelector('.ar-pick-timer');
      if (timer) timer.textContent = `Si parte tra ${Math.ceil((startAt - t) / 1000)} s`;
    } else if (!solo && !overlay.classList.contains('hidden') && overlay.classList.contains('pick')) overlay.classList.add('hidden');
    if (t < startAt && t > pickEnd && !overlay.classList.contains('pick')) { /* conto alla rovescia */ }

    const started = playing();
    for (const f of fighters.values()) {
      ensureModel(f);
      if (!f.local || f.dead || !started) continue;
      const H = HEROES[f.hero];
      f.ammo = Math.min(3, f.ammo + dt / H.reload);
      // movimento
      let mx = 0, mz = 0;
      if (f.ai) {
        if (t >= f.ai.next) {
          f.ai.next = t + 120;
          const foes = [...fighters.values()].filter((o) => o !== f && !o.dead && visibleTo(f, o)).map((o) => ({ x: o.x, z: o.z, hp: o.hp }));
          f.ai.out = aiThink({ x: f.x, z: f.z, hero: f.hero, hp: f.hp, maxHp: f.maxHp, ammo: f.ammo, superReady: f.charge >= 1 }, foes, cubes().map((c) => [c.x, c.z]), t - startAt, f.ai.rand, f.ai.mem);
          const o = f.ai.out;
          if (o.superFire) fireSuper(o.aim, o.tx ?? f.x, o.tz ?? f.z, f);
          else if (o.fire) fireMain(o.aim, o.tx ?? f.x, o.tz ?? f.z, f);
          if (o.mx || o.mz) f.aim = Math.atan2(o.mx, o.mz);
        }
        mx = f.ai.out?.mx ?? 0; mz = f.ai.out?.mz ?? 0;
      } else {
        if (keys.has('a') || keys.has('arrowleft')) mx -= 1;
        if (keys.has('d') || keys.has('arrowright')) mx += 1;
        if (keys.has('w') || keys.has('arrowup')) mz -= 1;
        if (keys.has('s') || keys.has('arrowdown')) mz += 1;
        if (moveTouch) { mx += moveTouch.dx / JR; mz += moveTouch.dy / JR; }
        const l = Math.hypot(mx, mz); if (l > 1) { mx /= l; mz /= l; }
        if (mouse) f.aim = Math.atan2(mouse.x - f.x, mouse.z - f.z);
        else if (aimTouch && Math.hypot(aimTouch.dx, aimTouch.dy) > 12) f.aim = Math.atan2(aimTouch.dx, aimTouch.dy);
        else if (l > 0.2) f.aim = Math.atan2(mx, mz);
      }
      if (f.dash) {
        const k = Math.min(1, (t - f.dash.t0) / 1000 / f.dash.dur);
        f.x = f.dash.x0 + f.dash.dx * f.dash.len * k; f.z = f.dash.z0 + f.dash.dz * f.dash.len * k;
        emit(f.x, 0.3, f.z, new THREE.Color('#c8b28a'), (Math.random() - 0.5) * 2, 1, (Math.random() - 0.5) * 2, 0.4);
        if (k >= 1) f.dash = undefined;
      } else if (mx || mz) {
        const p = moveCircle(f.x, f.z, mx * H.speed * dt, mz * H.speed * dt);
        f.x = p.x; f.z = p.z;
      }
      // colpi ricevuti (ognuno controlla se stesso)
      for (const s of shots) {
        if (s.o === f.id || t - s.t > 6000) continue;
        for (const p of projOf(s)) {
          const key = `${s.id}:${p.idx}:${f.id}`;
          if (applied.has(key)) continue;
          const dmg = hitTest(p, f.x, f.z, tPrev, t);
          if (!dmg) continue;
          applied.add(key);
          if (p.kind === 'dash') { const q = moveCircle(f.x, f.z, p.dx * 2.5, p.dz * 2.5); f.x = q.x; f.z = q.z; }
          damage(f, dmg, s.o, t);
          if (f.dead) break;
        }
        if (f.dead) break;
      }
      if (f.dead) continue;
      // gas e rigenerazione
      if (Math.hypot(f.x, f.z) > gasRadius(t - startAt)) {
        if (!f.gasTick || t - f.gasTick > 500) {
          f.gasTick = t;
          const dmg = f.maxHp * 0.06;
          f.hp -= dmg; f.lastHurt = t;
          if (f === me) { dmgNumber(f.x, f.z, dmg, 'hurt'); sfx.hurt(); }
          if (f.hp <= 0) die(f, 'gas', t);
        }
      } else if (t - f.lastHurt > REGEN_DELAY && t - f.lastShot > REGEN_DELAY && f.hp < f.maxHp) {
        const before = f.hp;
        f.hp = Math.min(f.maxHp, f.hp + f.maxHp * 0.13 * dt);
        if (f === me && Math.floor(before / 400) !== Math.floor(f.hp / 400)) dmgNumber(f.x, f.z, f.maxHp * 0.13, 'heal');
      }
      // cubi energia
      for (const c of cubes()) {
        if (Math.hypot(c.x - f.x, c.z - f.z) > 0.9) continue;
        const apply = () => { f.cubes++; f.maxHp = HEROES[f.hero].hp * (1 + 0.1 * f.cubes); f.hp += HEROES[f.hero].hp * 0.1; if (f === me) { sfx.pick(); say('💜 Cubo energia: +10% vita e danni', 1200, 'good'); } };
        if (solo) { picked = { ...picked, [c.id]: f.id }; apply(); }
        else if (f === me) { picked = { ...picked, [c.id]: meId }; void shared!.claim(`picked/${c.id}`, meId).then((ok) => { if (ok) apply(); }); }
      }
    }
    // i miei colpi sugli altri: numeri e carica della super (solo visivi, il danno lo decide chi viene colpito)
    for (const s of shots) {
      const owner = fighters.get(s.o);
      if (!owner || !owner.local || t - s.t > 6000) continue;
      for (const p of projOf(s)) {
        for (const v of fighters.values()) {
          if (v === owner || v.dead || v.local) continue;
          const key = `${s.id}:${p.idx}:${v.id}`;
          if (seenHits.has(key)) continue;
          const dmg = hitTest(p, v.x, v.z, tPrev, t);
          if (!dmg) continue;
          seenHits.add(key);
          if (owner === me) { dmgNumber(v.x, v.z, dmg, 'mine'); sfx.hit(); }
          if (!s.s) owner.charge = Math.min(1, owner.charge + 1 / (HEROES[owner.hero].superCharge * (owner.hero === 'roccia' ? 2.5 : 1)));
        }
        // anche quando colpisco un avversario del computer
        for (const v of fighters.values()) {
          if (v === owner || !v.local || v.dead) continue;
          const key = `${s.id}:${p.idx}:${v.id}`;
          if (applied.has(key) && !seenHits.has(key)) {
            seenHits.add(key);
            if (owner === me) { dmgNumber(v.x, v.z, p.kind === 'bullet' ? p.dmg : p.dmg, 'mine'); sfx.hit(); }
            if (!s.s) owner.charge = Math.min(1, owner.charge + 1 / (HEROES[owner.hero].superCharge * (owner.hero === 'roccia' ? 2.5 : 1)));
          }
        }
      }
    }
    if (me.charge >= 1 && !superWasReady) { superWasReady = true; sfx.superReady(); } else if (me.charge < 1) superWasReady = false;
    checkOver();
    if (over) showEnd();

    // pubblico la mia posizione
    if (!solo && tm - lastPub > 90) {
      lastPub = tm;
      ctx.publish({ x: +me.x.toFixed(2), z: +me.z.toFixed(2), a: +me.aim.toFixed(3), hp: Math.max(0, Math.round(me.hp)), mx: Math.round(me.maxHp), h: me.hero, c: me.cubes, t, sh: me.lastShot } satisfies Live);
    }

    // ---- disegno ----
    // avversari remoti: posizione interpolata
    for (const f of fighters.values()) {
      if (f.local || !f.snaps?.length) continue;
      const tt = t - 120, s = f.snaps;
      let done = false;
      for (let i = s.length - 1; i > 0 && !done; i--) {
        if (s[i - 1].t <= tt && tt <= s[i].t) { const k = (tt - s[i - 1].t) / (s[i].t - s[i - 1].t || 1); f.x = s[i - 1].x + (s[i].x - s[i - 1].x) * k; f.z = s[i - 1].z + (s[i].z - s[i - 1].z) * k; done = true; }
      }
      if (!done) { const l = s[s.length - 1]; f.x += (l.x - f.x) * Math.min(1, dt * 12); f.z += (l.z - f.z) * Math.min(1, dt * 12); }
    }
    const view = me.dead ? spectate : me;
    if (me.dead && (spectate === me || spectate.dead)) spectate = [...fighters.values()].find((f) => !f.dead) ?? me;
    const lv = new THREE.Vector3();
    for (const f of fighters.values()) {
      const m = ensureModel(f);
      const lab = labelEls.get(f.id)!;
      const hidden = f !== me && !visibleTo(view, f);
      const goneF = gone(f);
      m.g.visible = !goneF && (!f.dead || t - f.dead < 600) && !hidden;
      m.g.position.set(f.x, 0, f.z);
      let dr = f.aim - m.g.rotation.y; dr = Math.atan2(Math.sin(dr), Math.cos(dr));
      m.g.rotation.y += dr * Math.min(1, dt * 14);
      const moving = Math.hypot(f.x - (m.g.userData.px ?? f.x), f.z - (m.g.userData.pz ?? f.z)) > 0.002;
      m.g.userData.px = f.x; m.g.userData.pz = f.z;
      m.hop += moving ? dt * 14 : 0;
      m.body.position.y = moving ? Math.abs(Math.sin(m.hop)) * 0.12 : 0;
      m.feet[0].position.z = 0.02 + (moving ? Math.sin(m.hop) * 0.15 : 0);
      m.feet[1].position.z = 0.02 - (moving ? Math.sin(m.hop) * 0.15 : 0);
      // nei cespugli: semitrasparente per me, invisibile per gli altri
      const inB = inBush(f.x, f.z);
      for (const mat of m.mats) { mat.transparent = true; mat.opacity = f === me && inB ? 0.5 : 1; }
      const hurtFlash = t - f.lastHurt < 120;
      for (const mat of m.mats) mat.emissive.set(hurtFlash ? '#ff2222' : '#000000');
      if (f.dead) { const k = Math.min(1, (t - f.dead) / 600); m.g.scale.set(1 + k, Math.max(0.02, 1 - k), 1 + k); }
      // etichetta con barra della vita
      if (!m.g.visible || f.dead) { lab.el.style.display = 'none'; continue; }
      lv.set(f.x, 2.1, f.z).project(camera);
      lab.el.style.display = '';
      lab.el.style.transform = `translate(${((lv.x + 1) / 2) * cssW}px, ${((1 - lv.y) / 2) * cssH}px) translate(-50%, -100%)`;
      lab.bar.style.width = `${Math.max(0, (f.hp / f.maxHp) * 100)}%`;
      lab.bar.style.background = f === me ? '#22c55e' : '#ef4444';
      lab.name.textContent = `${f.id === meId ? 'Tu' : f.name}${f.cubes ? ` 💜${f.cubes}` : ''}`;
    }
    // proiettili
    const alive = new Set<string>();
    for (const s of shots) {
      if (t - s.t > 4000) continue;
      const ps = projOf(s);
      for (const p of ps) {
        const key = `${s.id}:${p.idx}`;
        const life = projLife(p);
        const age = (t - p.t0) / 1000;
        if (age < 0 || age > life) {
          // fine corsa: piccola esplosione
          if (age > life && age < life + 0.2 && !projMeshes.has(key + ':end')) {
            projMeshes.set(key + ':end', new THREE.Object3D());
            if (p.kind === 'lob') { burst(p.tx, p.tz, p.radius > 2.5 ? 70 : 40, FIRE, p.radius * 3, 0.3); sfx.boom(Math.max(0, 1 - Math.hypot(p.tx - view.x, p.tz - view.z) / 15)); if (Math.hypot(p.tx - view.x, p.tz - view.z) < 6) shake = Math.min(0.6, shake + 0.25); }
            else if (p.kind === 'bullet') { const e = projPos(p, p.t0 + life * 1000 - 1); if (e) burst(e[0], e[2], 6, [FIRE[0]], 2, 0.9); }
          }
          continue;
        }
        alive.add(key);
        let obj = projMeshes.get(key);
        if (!obj) {
          if (p.kind === 'bullet') { obj = new THREE.Mesh(bulletGeo, bulletMats[s.h]); obj.rotation.y = Math.atan2(p.dx, p.dz); if (s.s) obj.scale.setScalar(1.5); }
          else if (p.kind === 'lob') {
            obj = new THREE.Group();
            const bomb = new THREE.Mesh(new THREE.SphereGeometry(p.radius > 2.5 ? 0.45 : 0.25, 14, 10), bulletMats.botto); bomb.castShadow = true;
            const mark = new THREE.Mesh(new THREE.RingGeometry(p.radius - 0.12, p.radius, 40), lobShadowMat);
            mark.rotation.x = -Math.PI / 2; mark.position.set(p.tx, 0.06, p.tz);
            obj.add(bomb); scene.add(mark); obj.userData.mark = mark; obj.userData.bomb = bomb;
          } else if (p.kind === 'ring') {
            obj = new THREE.Mesh(new THREE.TorusGeometry(1, 0.25, 8, 40), new THREE.MeshBasicMaterial({ color: '#ff7a1a', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
            obj.rotation.x = Math.PI / 2; obj.position.set(p.x, 0.4, p.z);
          } else obj = new THREE.Object3D();
          scene.add(obj); projMeshes.set(key, obj);
        }
        const pos = projPos(p, t);
        if (p.kind === 'bullet' && pos) {
          obj.position.set(pos[0], pos[1], pos[2]);
          if (s.h === 'freccia' || s.h === 'roccia') emit(pos[0], pos[1], pos[2], s.h === 'freccia' ? new THREE.Color('#bef264') : FIRE[0], 0, 0, 0, 0.15, 0);
        } else if (p.kind === 'lob' && pos) { (obj.userData.bomb as THREE.Mesh).position.set(pos[0], pos[1], pos[2]); }
        else if (p.kind === 'cone') {
          // onda di fuoco: tante scintille nel cono
          const r = age * p.speed;
          for (let k = 0; k < 6; k++) {
            const a = p.a + (Math.random() - 0.5) * p.half * 2, rr = r * (0.7 + Math.random() * 0.3);
            const ex = p.x + Math.sin(a) * rr, ez = p.z + Math.cos(a) * rr;
            if (lineOfSight(p.x, p.z, ex, ez)) emit(ex, 0.7 + Math.random() * 0.4, ez, FIRE[k % 3], (Math.random() - 0.5), 1.2, (Math.random() - 0.5), 0.3, 0);
          }
        } else if (p.kind === 'ring') {
          const k = age / life;
          obj.scale.setScalar(0.5 + k * p.radius); ((obj as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 1 - k;
          if (Math.random() < 0.8) { const a = Math.random() * Math.PI * 2; emit(p.x + Math.sin(a) * k * p.radius, 0.5, p.z + Math.cos(a) * k * p.radius, FIRE[Math.floor(Math.random() * 3)], 0, 2, 0, 0.4, 0); }
        }
      }
    }
    for (const [key, obj] of projMeshes) if (!alive.has(key) && !key.endsWith(':end')) { scene.remove(obj); if (obj.userData.mark) scene.remove(obj.userData.mark); projMeshes.delete(key); }
    if (projMeshes.size > 400) for (const k of [...projMeshes.keys()].filter((k) => k.endsWith(':end')).slice(0, 200)) projMeshes.delete(k);
    // cubi
    const cs = new Set<string>();
    for (const c of cubes()) {
      cs.add(c.id);
      let m = cubeMeshes.get(c.id);
      if (!m) { m = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.45, 0.45), cubeMat); m.castShadow = true; scene.add(m); cubeMeshes.set(c.id, m); }
      m.position.set(c.x, 0.6 + Math.sin(tm / 300) * 0.1, c.z);
      m.rotation.set(tm / 900, tm / 600, 0);
    }
    for (const [id, m] of cubeMeshes) if (!cs.has(id)) { scene.remove(m); cubeMeshes.delete(id); }
    // gas
    const gr = gasRadius(t - startAt);
    gasWall.scale.set(gr, 1, gr); gasFloor.scale.set(gr, gr, 1);
    gasWall.visible = gasFloor.visible = t - startAt > GAS_START - 4000;
    // mira
    const aiming = !me.dead && started && (mouse || (aimTouch && Math.hypot(aimTouch.dx, aimTouch.dy) > 12));
    aimGroup.visible = false; aimCircle.visible = false;
    if (aiming) {
      const H = HEROES[me.hero];
      const sup = !!aimTouch?.sup;
      aimMat.color.set(sup ? '#ffd23f' : '#ffffff');
      if (me.hero === 'botto') {
        const a = me.aim;
        const dist = mouse ? Math.min(H.range, Math.hypot(mouse.x - me.x, mouse.z - me.z)) : Math.min(1, Math.hypot(aimTouch!.dx, aimTouch!.dy) / JR) * H.range;
        aimCircle.visible = true; aimCircle.position.set(me.x + Math.sin(a) * dist, 0.07, me.z + Math.cos(a) * dist);
        aimCircle.scale.setScalar(sup ? 3.2 : 2.1);
      } else if (me.hero === 'brace' && sup) { aimCircle.visible = true; aimCircle.position.set(me.x, 0.07, me.z); aimCircle.scale.setScalar(3.8); }
      else {
        const len = me.hero === 'roccia' && sup ? 7.5 : H.range;
        const wid = me.hero === 'brace' ? 2.8 : me.hero === 'roccia' ? (sup ? 1.4 : 2.4) : sup ? 1.6 : 0.4;
        aimGroup.visible = true;
        aimGroup.position.set(me.x, 0.07, me.z); aimGroup.rotation.y = me.aim;
        aimRect.scale.set(wid, len, 1); aimRect.position.set(0, 0, len / 2);
      }
    }
    // particelle
    for (let i = 0; i < PN; i++) {
      const p = pd[i];
      if (p.l <= 0) { pPos[i * 3 + 1] = -99; continue; }
      p.l -= dt; p.vy -= 6 * p.g * dt;
      pPos[i * 3] += p.vx * dt; pPos[i * 3 + 1] += p.vy * dt; pPos[i * 3 + 2] += p.vz * dt;
    }
    (pGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (pGeo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
    // telecamera che segue
    camTarget.lerp(new THREE.Vector3(view.x, 0, view.z), Math.min(1, dt * 6));
    const portrait = cssH > cssW;
    camera.position.set(camTarget.x, portrait ? 23 : 15, camTarget.z + (portrait ? 9.5 : 8));
    if (shake > 0) { camera.position.x += (Math.random() - 0.5) * shake; camera.position.z += (Math.random() - 0.5) * shake; shake = Math.max(0, shake - dt * 1.5); }
    camera.lookAt(camTarget.x, 0, camTarget.z + (portrait ? 0.5 : 0.8));
    sun.position.set(camTarget.x - 8, 25, camTarget.z + 12); sun.target.position.copy(camTarget); sun.target.updateMatrixWorld();
    // HUD
    const aliveN = [...fighters.values()].filter((f) => !f.dead && !gone(f)).length;
    topLeft.innerHTML = `<span>🧍 ${aliveN}</span><span>💀 ${me.kills}</span><span class="h" style="color:${HEROES[me.hero].color}">${HEROES[me.hero].name}</span>`;
    const since = t - startAt;
    if (t < startAt) gasEl.textContent = Number.isFinite(startAt) ? `Si parte tra ${Math.ceil(-since / 1000)}…` : '';
    else if (since < GAS_START) gasEl.textContent = `☁️ Gas tra ${fmt(GAS_START - since)}`;
    else gasEl.textContent = '☠️ Il gas si stringe!';
    gasEl.classList.toggle('warn', since >= GAS_START - 5000);
    (hpBar.firstChild as HTMLElement).style.width = `${Math.max(0, (me.hp / me.maxHp) * 100)}%`;
    (hpBar.lastChild as HTMLElement).textContent = `${Math.max(0, Math.round(me.hp))}`;
    [...ammoBar.children].forEach((c, i) => { (c as HTMLElement).style.setProperty('--f', String(Math.max(0, Math.min(1, me.ammo - i)))); });
    superBtn.style.setProperty('--c', String(me.charge));
    superBtn.classList.toggle('ready', me.charge >= 1);
    renderer.render(scene, camera);
  }
  function frame(tm: number) { tick(tm); raf = requestAnimationFrame(frame); }
  raf = requestAnimationFrame(frame);

  if (import.meta.env.DEV) {
    (window as unknown as Record<string, unknown>).__arena = {
      state: () => ({ t: now(), startAt, me: { x: me.x, z: me.z, hp: Math.round(me.hp), hero: me.hero, ammo: me.ammo, charge: me.charge, dead: me.dead, kills: me.kills }, alive: [...fighters.values()].filter((f) => !f.dead).map((f) => `${f.name}(${f.hero} ${Math.round(f.hp)})`), shots: shots.length, over }),
      tick: () => tick(performance.now()),
      start: () => { (overlay.querySelector('.ar-pick .btn') as HTMLButtonElement | null)?.click(); },
      autopilot: () => { let s = 5; me.ai = { rand: () => { s = (s * 16807) % 2147483647; return s / 2147483647; }, mem: { strafe: 1, wander: 0, wx: 0, wz: 0 }, next: 0, out: null }; },
      hero: (h0: HeroId) => { myHero = h0; setHero(me, h0); },
    };
  }

  return {
    destroy() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      stopShared?.();
      stopPeers?.();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      renderer.dispose();
    },
  };
}
