import * as THREE from 'three';
import type { GameContext } from '../types';
import { h } from '../../ui/dom';
import {
  W, H, WALL, CRATE, FUSE, BASE_SPEED, OFFLINE_MS, makeArena, boardAt, cellIdx, aiDecide, stepMover, mulberry32,
  type Bomb, type Board, type Mover, type PowerUp,
} from './logic.ts';

interface Live { x: number; y: number; f: number; t: number }
interface Dead { at: number; by: string }
interface Fighter { id: string; name: string; color: string; m: Mover; bombs: number; range: number; speed: number; dead: number; by: string; ai?: { rand: () => number } }

const fmt = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const PU_ICON: Record<PowerUp, string> = { bomb: '💣', fire: '🔥', speed: '👟' };
const PU_NAME: Record<PowerUp, string> = { bomb: '+1 bomba', fire: '+1 fuoco', speed: 'più veloce' };

function tex(w: number, hgt: number, draw: (g: CanvasRenderingContext2D) => void, repeat = false) {
  const c = document.createElement('canvas');
  c.width = w; c.height = hgt;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// ------------------------------------------------------------------ animaletto

interface Critter { group: THREE.Group; body: THREE.Mesh; feet: THREE.Mesh[]; hop: number }
function makeCritter(color: string): Critter {
  const group = new THREE.Group();
  const col = new THREE.Color(color);
  const mat = new THREE.MeshStandardMaterial({ color: col, roughness: 0.55 });
  const belly = new THREE.MeshStandardMaterial({ color: col.clone().lerp(new THREE.Color('#ffffff'), 0.55), roughness: 0.6 });
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.36, 24, 18), mat);
  body.scale.set(1, 0.92, 1); body.position.y = 0.4; body.castShadow = true;
  group.add(body);
  const tummy = new THREE.Mesh(new THREE.SphereGeometry(0.24, 16, 12), belly);
  tummy.position.set(0, -0.05, 0.2); tummy.scale.set(1, 1, 0.6); body.add(tummy);
  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.28, 10), mat);
    ear.position.set(s * 0.2, 0.36, -0.02); ear.rotation.z = -s * 0.35; ear.castShadow = true; body.add(ear);
    const inner = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.16, 8), belly);
    inner.position.set(0, -0.02, 0.05); ear.add(inner);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.085, 12, 10), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.2 }));
    eye.position.set(s * 0.13, 0.1, 0.3); body.add(eye);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), new THREE.MeshBasicMaterial({ color: '#111111' }));
    pupil.position.set(0, 0, 0.06); eye.add(pupil);
    const cheek = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), new THREE.MeshBasicMaterial({ color: '#ff8fa3' }));
    cheek.position.set(s * 0.22, -0.03, 0.27); body.add(cheek);
  }
  const feet: THREE.Mesh[] = [];
  for (const s of [-1, 1]) {
    const f = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), belly);
    f.scale.set(1, 0.6, 1.3); f.position.set(s * 0.17, 0.06, 0.05); f.castShadow = true;
    group.add(f); feet.push(f);
  }
  return { group, body, feet, hop: 0 };
}

// ------------------------------------------------------------------ suoni

class Boom {
  muted = false;
  private ac: AudioContext | null = null;
  unlock() { if (!this.ac) { try { this.ac = new AudioContext(); } catch { return; } } if (this.ac.state === 'suspended') void this.ac.resume(); }
  private noise(dur: number, vol: number, freq: number) {
    const ac = this.ac; if (!ac || this.muted) return;
    const len = Math.floor(ac.sampleRate * dur), buf = ac.createBuffer(1, len, ac.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
    const src = ac.createBufferSource(); src.buffer = buf;
    const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq;
    const g = ac.createGain(); g.gain.value = vol;
    src.connect(f).connect(g).connect(ac.destination); src.start();
  }
  private tone(freq: number, dur: number, vol: number, type: OscillatorType = 'triangle', to?: number) {
    const ac = this.ac; if (!ac || this.muted) return;
    const t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t); if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(ac.destination); o.start(t); o.stop(t + dur + 0.02);
  }
  boom(near: number) { this.noise(0.7, 0.25 + near * 0.35, 700); this.tone(90, 0.4, 0.2 + near * 0.2, 'sine', 40); }
  place() { this.tone(300, 0.08, 0.15, 'square'); }
  pick() { [880, 1175, 1568].forEach((f, i) => setTimeout(() => this.tone(f, 0.1, 0.12), i * 60)); }
  die() { this.tone(500, 0.6, 0.2, 'sawtooth', 80); }
  win() { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => this.tone(f, 0.25, 0.16), i * 120)); }
  alarm() { for (let i = 0; i < 3; i++) setTimeout(() => this.tone(700, 0.18, 0.12, 'square'), i * 260); }
}

// ------------------------------------------------------------------ gioco

export function runBombs(ctx: GameContext, wrap: HTMLElement) {
  const solo = ctx.mode === 'solo' || !ctx.shared;
  const shared = ctx.shared;
  const meId = ctx.me.uid;
  const sound = new Boom();
  const now = () => ctx.serverNow();
  const suddenMs = (Number(ctx.settings.sudden) || 90) * 1000;

  // ---- partecipanti ----
  const AI = [['Pallino', '#f97316'], ['Fiocco', '#a855f7'], ['Zuzù', '#22c55e']] as const;
  const humans = [...ctx.players].sort((a, b) => (a.uid < b.uid ? -1 : 1));
  const roster: { id: string; name: string; color: string; ai: boolean }[] = humans.map((p) => ({ id: p.uid, name: p.name, color: p.color, ai: false }));
  if (solo) AI.forEach(([name, color]) => roster.push({ id: 'ai-' + name, name, color, ai: true }));
  const arena = makeArena(ctx.seed, roster.length);
  const fighters = new Map<string, Fighter>();
  roster.forEach((r, k) => {
    const [x, y] = arena.spawns[k % arena.spawns.length];
    fighters.set(r.id, { id: r.id, name: r.name, color: r.color, m: { x, y, tx: x, ty: y, face: 2 }, bombs: 1, range: 2, speed: BASE_SPEED, dead: 0, by: '', ai: r.ai ? { rand: mulberry32(ctx.seed + k) } : undefined });
  });
  const me = fighters.get(meId)!;

  // ---- stato condiviso ----
  let startAt = Infinity;
  let bombs: Bomb[] = [];
  let deadRec: Record<string, Dead> = {};
  let picked: Record<string, string> = {};
  let over: { winner: string | null; at: number } | null = null;
  const live: Record<string, Live> = {};
  // per capire chi è disconnesso uso l'orologio locale: se la MIA pagina dormiva, aspetto dati freschi
  const recvAt: Record<string, number> = {};
  let wakeAt = performance.now(), lastTickReal = performance.now();
  if (solo) startAt = now() + 3500;
  else void shared!.claim('startAt', now() + 4500);
  const stopShared = solo ? null : shared!.on((d) => {
    if (typeof d.startAt === 'number') startAt = d.startAt;
    bombs = Object.entries((d.bombs ?? {}) as Record<string, Omit<Bomb, 'id'>>).map(([id, b]) => ({ id, ...b }));
    deadRec = (d.dead ?? {}) as Record<string, Dead>;
    picked = (d.picked ?? {}) as Record<string, string>;
    over = (d.over as typeof over) ?? null;
    for (const [u, r] of Object.entries(deadRec)) { const f = fighters.get(u); if (f && !f.dead) { f.dead = r.at; f.by = r.by; onDeath(f); } }
  });
  const stopPeers = solo ? null : ctx.onPeers((states) => {
    for (const [u, s] of Object.entries(states)) {
      const l = s as Live;
      if (u !== meId && l && typeof l.x === 'number') { if (live[u]?.t !== l.t) recvAt[u] = performance.now(); live[u] = l; }
    }
  });

  // ---- DOM ----
  const canvas = h('canvas', { class: 'bm-canvas' }) as HTMLCanvasElement;
  const top = h('div', { class: 'bm-top' });
  const stats = h('div', { class: 'bm-stats' });
  const timer = h('div', { class: 'bm-timer' });
  const banner = h('div', { class: 'bm-banner hidden' });
  const joy = h('div', { class: 'bm-joy' }, h('i'));
  const bombBtn = h('button', { class: 'bm-bomb', 'aria-label': 'Piazza una bomba' }, '💣');
  const muteBtn = h('button', { class: 'bm-mute', onclick: () => { sound.muted = !sound.muted; muteBtn.textContent = sound.muted ? '🔇' : '🔊'; } }, '🔊');
  const touch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  const keysHelp = h('div', { class: 'bm-keys' }, 'Frecce o WASD per muoverti · Spazio per la bomba');
  wrap.append(canvas, top, stats, timer, muteBtn, banner, bombBtn, touch ? joy : keysHelp);
  let bannerT = 0;
  const say = (txt: string, ms = 1600, cls = '') => { banner.textContent = txt; banner.className = `bm-banner ${cls}`; clearTimeout(bannerT); bannerT = window.setTimeout(() => banner.classList.add('hidden'), ms); };

  // ---- three.js ----
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#1b1530');
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
  scene.add(new THREE.HemisphereLight('#fff5e6', '#3b2f5c', 1.1));
  const sun = new THREE.DirectionalLight('#ffffff', 2.1);
  sun.position.set(-6, 14, 8);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = sun.shadow.camera.bottom = -12;
  sun.shadow.camera.right = sun.shadow.camera.top = 12;
  sun.shadow.bias = -0.0008;
  scene.add(sun);
  const P = (x: number, y: number, hh = 0) => new THREE.Vector3(x - W / 2 + 0.5, hh, y - H / 2 + 0.5);

  // pavimento a scacchi
  const floorTex = tex(64, 64, (g) => { g.fillStyle = '#7cc46b'; g.fillRect(0, 0, 64, 64); g.fillStyle = '#6db35d'; g.fillRect(0, 0, 32, 32); g.fillRect(32, 32, 32, 32); for (let i = 0; i < 120; i++) { g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(Math.random() * 64, Math.random() * 64, 2, 2); } }, true);
  floorTex.repeat.set(W / 2, H / 2);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true;
  scene.add(floor);
  const under = new THREE.Mesh(new THREE.BoxGeometry(W + 1.2, 1, H + 1.2), new THREE.MeshStandardMaterial({ color: '#4a3b2a' }));
  under.position.y = -0.52; scene.add(under);

  // muri, casse
  const stoneTex = tex(64, 64, (g) => { g.fillStyle = '#9aa3b5'; g.fillRect(0, 0, 64, 64); g.strokeStyle = '#6f788a'; g.lineWidth = 3; g.strokeRect(4, 4, 56, 56); g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(6, 6, 52, 8); });
  const crateTex = tex(64, 64, (g) => { g.fillStyle = '#c8873f'; g.fillRect(0, 0, 64, 64); g.fillStyle = '#a86a2a'; for (let y = 0; y < 64; y += 16) g.fillRect(0, y, 64, 3); g.strokeStyle = '#7a4a1a'; g.lineWidth = 6; g.strokeRect(3, 3, 58, 58); g.beginPath(); g.moveTo(6, 6); g.lineTo(58, 58); g.stroke(); });
  const wallIdx: number[] = [], crateIdx: number[] = [];
  for (let i = 0; i < W * H; i++) { if (arena.cells[i] === WALL) wallIdx.push(i); else if (arena.cells[i] === CRATE) crateIdx.push(i); }
  const dummy = new THREE.Object3D();
  const walls = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ map: stoneTex, roughness: 0.8 }), wallIdx.length);
  wallIdx.forEach((i, k) => { const x = i % W, y = Math.floor(i / W); const border = x === 0 || y === 0 || x === W - 1 || y === H - 1; dummy.position.copy(P(x, y, border ? 0.6 : 0.5)); dummy.scale.set(1, border ? 1.2 : 1, 1); dummy.updateMatrix(); walls.setMatrixAt(k, dummy.matrix); });
  walls.castShadow = walls.receiveShadow = true;
  scene.add(walls);
  const crates = new THREE.InstancedMesh(new THREE.BoxGeometry(0.88, 0.88, 0.88), new THREE.MeshStandardMaterial({ map: crateTex, roughness: 0.75 }), crateIdx.length);
  const crateShown = new Set<number>(crateIdx);
  const placeCrate = (k: number, i: number, s: number) => { dummy.position.copy(P(i % W, Math.floor(i / W), 0.44 * s)); dummy.scale.setScalar(s); dummy.rotation.set(0, 0, 0); dummy.updateMatrix(); crates.setMatrixAt(k, dummy.matrix); };
  crateIdx.forEach((i, k) => placeCrate(k, i, 1));
  crates.castShadow = crates.receiveShadow = true;
  scene.add(crates);
  const suddenMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ map: stoneTex, color: '#ff8a80', roughness: 0.7 }), W * H);
  suddenMesh.count = 0; suddenMesh.castShadow = true;
  scene.add(suddenMesh);

  // bombe
  const bombGeo = new THREE.SphereGeometry(0.33, 20, 16);
  const bombMat = new THREE.MeshStandardMaterial({ color: '#1b1b22', roughness: 0.3, metalness: 0.3, emissive: '#ff2200', emissiveIntensity: 0 });
  const bombMeshes = new Map<string, THREE.Group>();
  function bombMesh() {
    const g = new THREE.Group();
    const b = new THREE.Mesh(bombGeo, bombMat.clone()); b.position.y = 0.34; b.castShadow = true;
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.1, 10), new THREE.MeshStandardMaterial({ color: '#888' })); cap.position.y = 0.68;
    const fuse = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.18, 6), new THREE.MeshStandardMaterial({ color: '#d4a373' })); fuse.position.set(0.04, 0.78, 0); fuse.rotation.z = -0.4;
    const spark = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), new THREE.MeshBasicMaterial({ color: '#ffd23f' })); spark.position.set(0.09, 0.87, 0);
    g.add(b, cap, fuse, spark);
    g.userData = { body: b, spark };
    return g;
  }

  // fiamme
  const MAXF = 400;
  const flameMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.6, 1), new THREE.MeshStandardMaterial({ color: '#ffb02e', emissive: '#ff5a00', emissiveIntensity: 1.6, transparent: true, opacity: 0.9 }), MAXF);
  flameMesh.count = 0;
  scene.add(flameMesh);
  const flameCore = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.7, 1), new THREE.MeshBasicMaterial({ color: '#fff4c2' }), MAXF);
  flameCore.count = 0;
  scene.add(flameCore);

  // scintille e schegge
  const PN = 400;
  const pGeo = new THREE.BufferGeometry();
  const pPos = new Float32Array(PN * 3), pCol = new Float32Array(PN * 3);
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
  const pts = new THREE.Points(pGeo, new THREE.PointsMaterial({ size: 0.16, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  pts.frustumCulled = false;
  scene.add(pts);
  const pd = Array.from({ length: PN }, () => ({ l: 0, vx: 0, vy: 0, vz: 0 }));
  let pn = 0;
  const FIRE = [new THREE.Color('#ffd23f'), new THREE.Color('#ff7a1a'), new THREE.Color('#ff3b1a')];
  function burst(v: THREE.Vector3, n: number, colors: THREE.Color[], power = 4) {
    for (let k = 0; k < n; k++) {
      const i = pn++ % PN, c = colors[k % colors.length];
      pPos.set([v.x, v.y, v.z], i * 3); pCol.set([c.r, c.g, c.b], i * 3);
      pd[i] = { l: 0.5 + Math.random() * 0.4, vx: (Math.random() - 0.5) * power, vy: Math.random() * power, vz: (Math.random() - 0.5) * power };
    }
  }
  const debris: { m: THREE.Mesh; v: THREE.Vector3; l: number }[] = [];
  const debrisMat = new THREE.MeshStandardMaterial({ map: crateTex });
  function breakCrate(i: number) {
    const c = P(i % W, Math.floor(i / W), 0.45);
    for (let k = 0; k < 7; k++) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.12, 0.22), debrisMat);
      m.position.copy(c); m.castShadow = true;
      scene.add(m);
      debris.push({ m, v: new THREE.Vector3((Math.random() - 0.5) * 5, 3 + Math.random() * 3, (Math.random() - 0.5) * 5), l: 0.9 });
    }
  }

  // potenziamenti
  const puTex: Record<PowerUp, THREE.Texture> = {
    bomb: tex(64, 64, (g) => drawToken(g, '#3b82f6', PU_ICON.bomb)),
    fire: tex(64, 64, (g) => drawToken(g, '#ef4444', PU_ICON.fire)),
    speed: tex(64, 64, (g) => drawToken(g, '#22c55e', PU_ICON.speed)),
  };
  function drawToken(g: CanvasRenderingContext2D, bg: string, icon: string) {
    g.fillStyle = bg; g.beginPath(); g.roundRect(2, 2, 60, 60, 14); g.fill();
    g.strokeStyle = '#fff'; g.lineWidth = 4; g.stroke();
    g.font = '36px system-ui, "Apple Color Emoji", "Segoe UI Emoji"'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(icon, 32, 35);
  }
  const puMeshes = new Map<number, THREE.Mesh>();

  // personaggi
  const critters = new Map<string, Critter>();
  for (const f of fighters.values()) { const c = makeCritter(f.color); scene.add(c.group); critters.set(f.id, c); }
  const labels = h('div', { class: 'bm-labels' });
  wrap.append(labels);
  const labelEls = new Map<string, HTMLElement>();
  for (const f of fighters.values()) { const el = h('span', { class: 'bm-label', style: { color: f.color } }, f.id === meId ? 'tu' : f.name); labels.append(el); labelEls.set(f.id, el); }

  // ---- comandi ----
  const held: string[] = [];
  const KEYMAP: Record<string, [number, number]> = { arrowup: [0, -1], w: [0, -1], arrowdown: [0, 1], s: [0, 1], arrowleft: [-1, 0], a: [-1, 0], arrowright: [1, 0], d: [1, 0] };
  const onKeyDown = (e: KeyboardEvent) => {
    sound.unlock();
    const k = e.key.toLowerCase();
    if (KEYMAP[k]) { if (!held.includes(k)) held.push(k); e.preventDefault(); }
    if (k === ' ' || k === 'e' || k === 'enter') { placeBomb(); e.preventDefault(); }
  };
  const onKeyUp = (e: KeyboardEvent) => { const k = e.key.toLowerCase(); const i = held.indexOf(k); if (i >= 0) held.splice(i, 1); };
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  let joyDir: [number, number] | null = null;
  let joyOrigin: { x: number; y: number; id: number } | null = null;
  // in verticale la telecamera ruota l'arena: anche il joystick va ruotato
  let portrait = false;
  canvas.addEventListener('pointerdown', (e) => {
    sound.unlock();
    if (!touch || joyOrigin) return;
    canvas.setPointerCapture(e.pointerId);
    const r = wrap.getBoundingClientRect();
    joyOrigin = { x: e.clientX, y: e.clientY, id: e.pointerId };
    joy.style.left = `${e.clientX - r.left}px`; joy.style.top = `${e.clientY - r.top}px`;
    joy.classList.add('on');
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!joyOrigin || e.pointerId !== joyOrigin.id) return;
    let dx = e.clientX - joyOrigin.x, dy = e.clientY - joyOrigin.y;
    const l = Math.hypot(dx, dy);
    (joy.firstChild as HTMLElement).style.transform = `translate(calc(-50% + ${Math.max(-40, Math.min(40, dx))}px), calc(-50% + ${Math.max(-40, Math.min(40, dy))}px))`;
    if (l < 14) { joyDir = null; return; }
    if (portrait) [dx, dy] = [-dy, dx];
    joyDir = Math.abs(dx) > Math.abs(dy) ? [Math.sign(dx), 0] : [0, Math.sign(dy)];
  });
  const endJoy = (e: PointerEvent) => { if (joyOrigin && e.pointerId === joyOrigin.id) { joyOrigin = null; joyDir = null; joy.classList.remove('on'); (joy.firstChild as HTMLElement).style.transform = ''; } };
  canvas.addEventListener('pointerup', endJoy);
  canvas.addEventListener('pointercancel', endJoy);
  bombBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); sound.unlock(); placeBomb(); });
  function myDir(): [number, number] | null {
    if (held.length) {
      const d = KEYMAP[held[held.length - 1]];
      // in verticale l'arena è ruotata: "su" sullo schermo = +x della griglia
      return portrait ? [-d[1], d[0]] as [number, number] : d;
    }
    return joyDir;
  }

  // ---- azioni ----
  let board: Board = boardAt(arena, [], 0, Infinity);
  const cellOf = (f: Fighter) => [Math.round(f.m.x), Math.round(f.m.y)] as const;
  function placeBomb(f: Fighter = me) {
    const t = now();
    if (t < startAt || f.dead || over) return;
    const [x, y] = cellOf(f);
    if (board.bombs.some((b) => b.x === x && b.y === y)) return;
    if (board.bombs.filter((b) => b.o === f.id).length >= f.bombs) return;
    const b = { x, y, o: f.id, r: f.range, at: t };
    if (solo) bombs = [...bombs, { id: `${f.id}-${t}-${Math.random().toString(36).slice(2, 6)}`, ...b }];
    else if (f === me) void shared!.push('bombs', b);
    if (f === me) sound.place();
  }

  function onDeath(f: Fighter) {
    const c = critters.get(f.id);
    if (c) burst(c.group.position.clone().add(new THREE.Vector3(0, 0.5, 0)), 30, [new THREE.Color(f.color), new THREE.Color('#ffffff')], 5);
    if (f === me) { sound.die(); say(f.by && f.by !== meId ? `Eliminato da ${fighters.get(f.by)?.name ?? '?'}!` : f.by === meId ? 'Ti sei fatto saltare in aria! 💥' : 'Eliminato!', 2500, 'bad'); }
    else say(`${f.name} è fuori!`, 1200);
    renderTop();
  }
  function kill(f: Fighter, by: string, t: number) {
    if (f.dead) return;
    f.dead = t; f.by = by;
    if (!solo && f === me) void shared!.claim(`dead/${meId}`, { at: t, by });
    onDeath(f);
  }

  const gone = (f: Fighter) => {
    if (solo || f.id === meId || f.ai || now() < startAt + 8000) return false;
    const p = performance.now();
    if (p - wakeAt < OFFLINE_MS) return false;
    return !recvAt[f.id] || p - recvAt[f.id] > OFFLINE_MS;
  };
  const alive = () => [...fighters.values()].filter((f) => !f.dead && !gone(f));

  let finished = false;
  function checkOver() {
    const t = now();
    if (over || t < startAt + 1000) return;
    const al = alive();
    if (al.length > 1) return;
    const o = { winner: al[0]?.id ?? null, at: t };
    if (solo) over = o; else void shared!.claim('over', o);
  }
  function showEnd() {
    if (!over || finished) return;
    finished = true;
    const w = over.winner ? fighters.get(over.winner) : null;
    if (w === me) { sound.win(); say('🏆 HAI VINTO!', 5000, 'win'); }
    else say(w ? `Vince ${w.name}!` : 'Pareggio: nessuno è sopravvissuto!', 5000, 'win');
    setTimeout(() => {
      const t0 = startAt;
      const lb = { variant: solo ? 'vittorie contro il computer' : 'vittorie', kind: 'wins' as const, win: w === me };
      if (w === me) ctx.finish({ score: 1_000_000, label: '🏆 Ultimo in piedi', lb });
      else {
        const surv = (me.dead || over!.at) - t0;
        ctx.finish({ score: Math.round(surv), label: `${me.dead ? 'Eliminato' : 'Sopravvissuto'} dopo ${fmt(surv)}`, lb });
      }
    }, 3200);
  }

  // ---- HUD ----
  function renderTop() {
    top.replaceChildren(...[...fighters.values()].map((f) => h('span', { class: `bm-chip${f.dead || gone(f) ? ' dead' : ''}${f === me ? ' me' : ''}` },
      h('i', { style: { background: f.color } }), f.id === meId ? 'Tu' : f.name, f.dead ? ' 💀' : '')));
  }
  function renderStats() {
    stats.textContent = `💣 ${me.bombs}   🔥 ${me.range}   👟 ${Math.round((me.speed - BASE_SPEED) / 0.6) + 1}`;
    const t = now();
    if (t < startAt) timer.textContent = `Si parte tra ${Math.ceil((startAt - t) / 1000)}…`;
    else if (t < startAt + suddenMs) { timer.textContent = `⏱ ${fmt(startAt + suddenMs - t)}`; timer.classList.toggle('warn', startAt + suddenMs - t < 10000); }
    else { timer.textContent = '⚠️ MORTE IMPROVVISA'; timer.classList.add('warn'); }
  }
  renderTop();

  // ---- telecamera ----
  let cssW = 1, cssH = 1, shake = 0;
  function layout() {
    const r = wrap.getBoundingClientRect();
    cssW = Math.max(1, r.width); cssH = Math.max(1, r.height);
    renderer.setSize(cssW, cssH, false);
    camera.aspect = cssW / cssH;
    portrait = cssH > cssW * 1.05;
    const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const spanLong = W + 1.2, spanShort = H + 1.0;
    const sw = portrait ? spanShort : spanLong, sh = portrait ? spanLong : spanShort;
    const hgt = Math.max(sh / 2 / tan, sw / 2 / (tan * camera.aspect)) * 0.98;
    if (portrait) { camera.position.set(-hgt * 0.3, hgt, 0); camera.up.set(1, 0, 0); }
    else { camera.position.set(0, hgt, hgt * 0.36); camera.up.set(0, 1, 0); }
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(layout);
  ro.observe(wrap);
  layout();
  const baseCam = () => camera.position.clone();

  // ---- ciclo ----
  let lastBoardFlames = 0;
  let lastPub = 0;
  let suddenWarned = false;
  let raf = 0, prevT = performance.now();
  function tick(tm: number) {
    const dt = Math.min(0.1, (tm - prevT) / 1000);
    prevT = tm;
    const pn0 = performance.now();
    if (pn0 - lastTickReal > 1500) wakeAt = pn0;
    lastTickReal = pn0;
    const t = now();
    board = boardAt(arena, bombs, t, startAt + suddenMs);
    const started = t >= startAt;
    if (started && !suddenWarned && t >= startAt + suddenMs) { suddenWarned = true; sound.alarm(); say('MORTE IMPROVVISA!', 1800, 'bad'); }

    // io e i giocatori automatici
    const movers = [me, ...[...fighters.values()].filter((f) => f.ai)];
    for (const f of movers) {
      if (f.dead || !started || (over && f !== me)) continue;
      let dir: [number, number] | null = null;
      if (f.ai) {
        if (f.m.x === f.m.tx && f.m.y === f.m.ty) {
          const [cx, cy] = cellOf(f);
          const enemies = [...fighters.values()].filter((o) => o !== f && !o.dead).map((o) => cellOf(o) as [number, number]);
          const d = aiDecide(arena, board, t, cx, cy, { bombsLeft: f.bombs - board.bombs.filter((b) => b.o === f.id).length, range: f.range, speed: f.speed }, enemies, f.ai.rand);
          if (d.bomb) { placeBomb(f); board = boardAt(arena, bombs, t, startAt + suddenMs); }
          dir = d.dir;
        }
      } else dir = over ? null : myDir();
      stepMover(f.m, dir, f.speed, dt, board);
      // morte: fiamma o muro sulla mia cella
      const [cx, cy] = cellOf(f);
      const ci = cellIdx(cx, cy);
      const fl = board.flames.find((x) => x.cell === ci);
      if (fl) kill(f, fl.owner, t);
      else if (board.cells[ci] === WALL) kill(f, '', t);
      // potenziamenti
      const pu = board.revealed.get(ci);
      if (pu && !picked[ci] && !f.dead) {
        const apply = () => {
          if (pu === 'bomb') f.bombs = Math.min(8, f.bombs + 1);
          else if (pu === 'fire') f.range = Math.min(8, f.range + 1);
          else f.speed = Math.min(BASE_SPEED + 2.4, f.speed + 0.6);
          if (f === me) { sound.pick(); say(`${PU_ICON[pu]} ${PU_NAME[pu]}`, 900, 'good'); }
        };
        if (solo) { picked = { ...picked, [ci]: f.id }; apply(); }
        else if (f === me) { picked = { ...picked, [ci]: meId }; void shared!.claim(`picked/${ci}`, meId).then((ok) => { if (ok) apply(); }); }
      }
    }
    checkOver();
    if (over) showEnd();

    // pubblico la mia posizione
    if (!solo && (tm - lastPub > 100)) { lastPub = tm; ctx.publish({ x: +me.m.x.toFixed(3), y: +me.m.y.toFixed(3), f: me.m.face, t } satisfies Live); }

    // ---- disegno ----
    // casse distrutte
    for (const [i, when] of board.crateBroken) {
      if (when > t || !crateShown.has(i)) continue;
      crateShown.delete(i);
      placeCrate(crateIdx.indexOf(i), i, 0.0001);
      crates.instanceMatrix.needsUpdate = true;
      breakCrate(i);
    }
    // muri della morte improvvisa (cadono dall'alto)
    suddenMesh.count = board.sudden.length + (board.nextSudden >= 0 && t > startAt + suddenMs - 1 ? 1 : 0);
    board.sudden.forEach((i, k) => { dummy.position.copy(P(i % W, Math.floor(i / W), 0.5)); dummy.scale.setScalar(1); dummy.updateMatrix(); suddenMesh.setMatrixAt(k, dummy.matrix); });
    if (board.nextSudden >= 0 && t > startAt + suddenMs - 1) {
      const k0 = board.sudden.length;
      const i = board.nextSudden;
      dummy.position.copy(P(i % W, Math.floor(i / W), 6)); dummy.scale.setScalar(0.95); dummy.updateMatrix();
      suddenMesh.setMatrixAt(k0, dummy.matrix);
    }
    suddenMesh.instanceMatrix.needsUpdate = true;
    // bombe
    const seen = new Set<string>();
    for (const b of board.bombs) {
      seen.add(b.id);
      let g = bombMeshes.get(b.id);
      if (!g) { g = bombMesh(); scene.add(g); bombMeshes.set(b.id, g); g.position.copy(P(b.x, b.y)); }
      const left = (board.explodeAt.get(b.id) ?? b.at + FUSE) - t;
      const k = 1 - Math.max(0, Math.min(1, left / FUSE));
      const pulse = 1 + Math.sin(tm / (180 - k * 140)) * (0.05 + k * 0.08);
      (g.userData.body as THREE.Mesh).scale.setScalar(pulse);
      ((g.userData.body as THREE.Mesh).material as THREE.MeshStandardMaterial).emissiveIntensity = k * k * (0.6 + 0.4 * Math.sin(tm / 40));
      (g.userData.spark as THREE.Mesh).visible = Math.sin(tm / 30) > -0.3;
      if (Math.random() < 0.3) burst(g.position.clone().add(new THREE.Vector3(0.09, 0.88, 0)), 1, [FIRE[0]], 1);
    }
    for (const [id, g] of bombMeshes) if (!seen.has(id)) { scene.remove(g); bombMeshes.delete(id); }
    // fiamme ed esplosioni
    let n = 0;
    for (const f of board.flames) {
      if (n >= MAXF) break;
      const age = (t - f.from) / (f.to - f.from);
      const s = age < 0.15 ? age / 0.15 : 1 - Math.max(0, age - 0.6) / 0.4;
      dummy.position.copy(P(f.cell % W, Math.floor(f.cell / W), 0.32));
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(f.center || f.dir < 2 ? 0.98 : 0.6 * s + 0.1, s, f.center || f.dir >= 2 ? 0.98 : 0.6 * s + 0.1);
      dummy.updateMatrix();
      flameMesh.setMatrixAt(n, dummy.matrix);
      dummy.scale.multiplyScalar(0.55); dummy.updateMatrix();
      flameCore.setMatrixAt(n, dummy.matrix);
      n++;
    }
    flameMesh.count = flameCore.count = n;
    flameMesh.instanceMatrix.needsUpdate = flameCore.instanceMatrix.needsUpdate = true;
    const newBooms = board.allFlames.filter((f) => f.center && f.from <= t && f.from > lastBoardFlames);
    for (const f of newBooms) {
      const v = P(f.cell % W, Math.floor(f.cell / W), 0.4);
      burst(v, 24, FIRE, 5);
      const [mx, my] = cellOf(me);
      const dist = Math.abs(mx - (f.cell % W)) + Math.abs(my - Math.floor(f.cell / W));
      sound.boom(Math.max(0, 1 - dist / 10));
      shake = Math.min(0.35, shake + 0.12);
    }
    if (newBooms.length) lastBoardFlames = Math.max(...newBooms.map((f) => f.from));
    // potenziamenti
    const puSeen = new Set<number>();
    for (const [i, pu] of board.revealed) {
      if (picked[i]) continue;
      puSeen.add(i);
      let m = puMeshes.get(i);
      if (!m) {
        m = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.62, 0.12), new THREE.MeshStandardMaterial({ map: puTex[pu], emissive: '#ffffff', emissiveMap: puTex[pu], emissiveIntensity: 0.35 }));
        m.castShadow = true;
        scene.add(m); puMeshes.set(i, m);
      }
      m.position.copy(P(i % W, Math.floor(i / W), 0.5 + Math.sin(tm / 300 + i) * 0.08));
      m.rotation.y = tm / 600;
    }
    for (const [i, m] of puMeshes) if (!puSeen.has(i)) { scene.remove(m); puMeshes.delete(i); }
    // personaggi
    const lv = new THREE.Vector3();
    for (const f of fighters.values()) {
      const c = critters.get(f.id)!;
      let x = f.m.x, y = f.m.y, face = f.m.face;
      if (!f.ai && f !== me) {
        const l = live[f.id];
        if (l) { c.group.userData.tx = l.x; c.group.userData.ty = l.y; face = l.f; }
        const tx = c.group.userData.tx ?? f.m.x, ty = c.group.userData.ty ?? f.m.y;
        f.m.x += (tx - f.m.x) * Math.min(1, dt * 14); f.m.y += (ty - f.m.y) * Math.min(1, dt * 14);
        f.m.face = face; x = f.m.x; y = f.m.y;
      }
      const prev = c.group.position.clone();
      c.group.position.copy(P(x, y));
      const moving = prev.distanceTo(c.group.position) > 0.001;
      c.hop += moving ? dt * 14 : 0;
      const hop = moving ? Math.abs(Math.sin(c.hop)) * 0.12 : 0;
      c.body.position.y = 0.4 + hop;
      c.body.scale.set(1 + (moving ? 0 : Math.sin(tm / 300) * 0.02), 0.92 - hop * 0.4, 1);
      c.feet[0].position.z = 0.05 + (moving ? Math.sin(c.hop) * 0.12 : 0);
      c.feet[1].position.z = 0.05 - (moving ? Math.sin(c.hop) * 0.12 : 0);
      const want = [Math.PI, Math.PI / 2, 0, -Math.PI / 2][face];
      let d = want - c.group.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d));
      c.group.rotation.y += d * Math.min(1, dt * 14);
      if (f.dead) {
        const k = Math.min(1, (t - f.dead) / 700);
        c.group.scale.set(1 + k * 0.6, Math.max(0.05, 1 - k), 1 + k * 0.6);
        c.group.rotation.y += dt * 12 * (1 - k);
        c.group.visible = k < 1;
      }
      const el = labelEls.get(f.id)!;
      if (!c.group.visible || gone(f)) { el.style.display = 'none'; continue; }
      lv.copy(c.group.position).add(new THREE.Vector3(0, 1.1, 0)).project(camera);
      el.style.display = '';
      el.style.transform = `translate(${((lv.x + 1) / 2) * cssW}px, ${((1 - lv.y) / 2) * cssH}px) translate(-50%, -100%)`;
    }
    // particelle e schegge
    for (let i = 0; i < PN; i++) {
      const p = pd[i];
      if (p.l <= 0) { pPos[i * 3 + 1] = -99; continue; }
      p.l -= dt; p.vy -= 7 * dt;
      pPos[i * 3] += p.vx * dt; pPos[i * 3 + 1] += p.vy * dt; pPos[i * 3 + 2] += p.vz * dt;
    }
    (pGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (pGeo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
    for (let k = debris.length - 1; k >= 0; k--) {
      const d = debris[k];
      d.l -= dt; d.v.y -= 14 * dt;
      d.m.position.addScaledVector(d.v, dt);
      d.m.rotation.x += dt * 8; d.m.rotation.z += dt * 6;
      if (d.m.position.y < 0.06) { d.m.position.y = 0.06; d.v.multiplyScalar(0.4); d.v.y = Math.abs(d.v.y) * 0.3; }
      if (d.l <= 0) { scene.remove(d.m); d.m.geometry.dispose(); debris.splice(k, 1); }
    }
    // scossone della telecamera
    const base = baseCam();
    if (shake > 0) { camera.position.add(new THREE.Vector3((Math.random() - 0.5) * shake, 0, (Math.random() - 0.5) * shake)); shake = Math.max(0, shake - dt * 1.2); }
    if (tm % 500 < 20) renderTop();
    renderStats();
    renderer.render(scene, camera);
    camera.position.copy(base);
  }
  function frame(tm: number) { tick(tm); raf = requestAnimationFrame(frame); }
  raf = requestAnimationFrame(frame);

  if (import.meta.env.DEV) {
    (window as unknown as Record<string, unknown>).__bombs = {
      state: () => ({ t: now(), startAt, me: { ...me.m, bombs: me.bombs, range: me.range, dead: me.dead }, alive: alive().map((f) => f.name), bombs: board.bombs.length, crates: crateShown.size, over, ages: Object.fromEntries(Object.entries(live).map(([u, l]) => [fighters.get(u)?.name, Math.round(now() - l.t)])), dead: Object.fromEntries([...fighters.values()].map((f) => [f.name, f.dead ? Math.round((f.dead - startAt) / 1000) : 0])) }),
      tick: () => tick(performance.now()),
      move: (dx: number, dy: number) => { held.length = 0; joyDir = dx || dy ? [dx, dy] : null; },
      bomb: () => placeBomb(),
      autopilot: () => { me.ai = { rand: mulberry32(7) }; },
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

