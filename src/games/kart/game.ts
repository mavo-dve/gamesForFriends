import * as THREE from 'three';
import type { GameContext, PlayerInfo } from '../types';
import { h } from '../../ui/dom';
import { TRACKS, buildTrack, gridSlot, nearest, nearestGlobal, HALF, WALL } from './track.ts';
import { newKart, stepKart, aiInput, bump, speedOf, progress, type Input, type KartEvent } from './physics.ts';

interface Live { x: number; y: number; z: number; h: number; v: number; l: number; p: number; d: number; b: number; s: number; t: number; f: number }
interface Remote { info: PlayerInfo; snaps: Live[]; mesh: KartMesh; label: HTMLElement; last?: Live; idx?: number }
interface Oil { id: string; x: number; z: number; by: string; at: number }
type Item = 'turbo' | 'olio' | null;

const STEP = 1 / 120;
const DNF_MS = 30000;
const fmt = (ms: number) => { const s = Math.max(0, ms) / 1000; return `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`; };
const ord = (n: number) => `${n}°`;

function canvasTex(w: number, hgt: number, draw: (g: CanvasRenderingContext2D) => void, repeat = true) {
  const c = document.createElement('canvas');
  c.width = w; c.height = hgt;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// ------------------------------------------------------------------ kart

interface KartMesh { group: THREE.Group; body: THREE.Group; wheelsF: THREE.Object3D[]; wheels: THREE.Mesh[]; flame: THREE.Mesh }
function makeKart(color: string): KartMesh {
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);
  const paint = new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.25 });
  const dark = new THREE.MeshStandardMaterial({ color: '#1d1f24', roughness: 0.6 });
  const chrome = new THREE.MeshStandardMaterial({ color: '#c9ced6', roughness: 0.25, metalness: 0.8 });
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = body) => {
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; parent.add(m); return m;
  };
  add(new THREE.BoxGeometry(1.3, 0.28, 2.1), paint, 0, 0.42, 0);
  const nose = add(new THREE.BoxGeometry(1.0, 0.22, 0.7), paint, 0, 0.4, 1.25);
  nose.rotation.x = 0.25;
  add(new THREE.BoxGeometry(1.5, 0.08, 0.35), dark, 0, 0.36, 1.55);
  add(new THREE.BoxGeometry(0.7, 0.35, 0.6), dark, 0, 0.7, -0.35);
  add(new THREE.BoxGeometry(1.4, 0.06, 0.32), paint, 0, 1.05, -1.0);
  add(new THREE.BoxGeometry(0.06, 0.4, 0.06), dark, -0.5, 0.85, -1.0);
  add(new THREE.BoxGeometry(0.06, 0.4, 0.06), dark, 0.5, 0.85, -1.0);
  // pilota
  add(new THREE.CylinderGeometry(0.28, 0.32, 0.45, 12), new THREE.MeshStandardMaterial({ color: '#2d3748' }), 0, 0.95, -0.1);
  const helmet = add(new THREE.SphereGeometry(0.3, 18, 14), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.2 }), 0, 1.38, -0.05);
  add(new THREE.BoxGeometry(0.42, 0.14, 0.12), new THREE.MeshStandardMaterial({ color: '#111', roughness: 0.1, metalness: 0.5 }), 0, 1.4, 0.2);
  const stripe = add(new THREE.BoxGeometry(0.08, 0.3, 0.62), paint, 0, 1.55, -0.05);
  void helmet; void stripe;
  add(new THREE.CylinderGeometry(0.09, 0.11, 0.35, 10), chrome, 0.35, 0.5, -1.2).rotation.x = Math.PI / 2;
  add(new THREE.CylinderGeometry(0.09, 0.11, 0.35, 10), chrome, -0.35, 0.5, -1.2).rotation.x = Math.PI / 2;
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.9, 10), new THREE.MeshBasicMaterial({ color: '#ffb02e', transparent: true, opacity: 0.9 }));
  flame.rotation.x = -Math.PI / 2; flame.position.set(0, 0.5, -1.75); flame.visible = false;
  body.add(flame);
  const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.32, 18);
  wheelGeo.rotateZ(Math.PI / 2);
  const tire = new THREE.MeshStandardMaterial({ color: '#141414', roughness: 0.9 });
  const wheels: THREE.Mesh[] = [];
  const wheelsF: THREE.Object3D[] = [];
  for (const [x, z, front] of [[-0.78, 0.8, true], [0.78, 0.8, true], [-0.8, -0.75, false], [0.8, -0.75, false]] as const) {
    const pivot = new THREE.Group();
    pivot.position.set(x, 0.34, z);
    const w = new THREE.Mesh(wheelGeo, tire);
    w.castShadow = true;
    pivot.add(w);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.33, 10).rotateZ(Math.PI / 2), chrome);
    w.add(hub);
    group.add(pivot);
    wheels.push(w);
    if (front) wheelsF.push(pivot);
  }
  return { group, body, wheelsF, wheels, flame };
}

// ------------------------------------------------------------------ suoni

class KartAudio {
  muted = false;
  ac: AudioContext | null = null;
  private engine?: { o: OscillatorNode; o2: OscillatorNode; g: GainNode; f: BiquadFilterNode };
  private skid?: { g: GainNode };
  unlock() {
    if (!this.ac) {
      try { this.ac = new AudioContext(); } catch { return; }
      const ac = this.ac;
      const o = ac.createOscillator(), o2 = ac.createOscillator(), g = ac.createGain(), f = ac.createBiquadFilter();
      o.type = 'sawtooth'; o2.type = 'square'; f.type = 'lowpass'; f.frequency.value = 900; g.gain.value = 0;
      o.connect(f); o2.connect(f); f.connect(g).connect(ac.destination); o.start(); o2.start();
      this.engine = { o, o2, g, f };
      const len = ac.sampleRate;
      const buf = ac.createBuffer(1, len, ac.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      const src = ac.createBufferSource(); src.buffer = buf; src.loop = true;
      const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2200; bp.Q.value = 3;
      const sg = ac.createGain(); sg.gain.value = 0;
      src.connect(bp).connect(sg).connect(ac.destination); src.start();
      this.skid = { g: sg };
    }
    if (this.ac.state === 'suspended') void this.ac.resume();
  }
  update(speed: number, drifting: boolean, boosting: boolean) {
    if (!this.ac || !this.engine || !this.skid) return;
    const t = this.ac.currentTime, v = Math.abs(speed);
    const vol = this.muted ? 0 : 0.05 + Math.min(1, v / 30) * 0.05;
    this.engine.g.gain.setTargetAtTime(vol, t, 0.05);
    this.engine.o.frequency.setTargetAtTime(48 + v * 5.5 + (boosting ? 40 : 0), t, 0.05);
    this.engine.o2.frequency.setTargetAtTime(24 + v * 2.7, t, 0.05);
    this.engine.f.frequency.setTargetAtTime(500 + v * 40, t, 0.1);
    this.skid.g.gain.setTargetAtTime(this.muted || !drifting ? 0 : 0.06, t, 0.05);
  }
  beep(freq: number, dur = 0.15, vol = 0.2, type: OscillatorType = 'square') {
    if (!this.ac || this.muted) return;
    const t = this.ac.currentTime, o = this.ac.createOscillator(), g = this.ac.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.ac.destination); o.start(t); o.stop(t + dur + 0.02);
  }
  whoosh() { if (!this.ac || this.muted) return; const t = this.ac.currentTime, o = this.ac.createOscillator(), g = this.ac.createGain(); o.type = 'sawtooth'; o.frequency.setValueAtTime(200, t); o.frequency.exponentialRampToValueAtTime(900, t + 0.4); g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5); o.connect(g).connect(this.ac.destination); o.start(t); o.stop(t + 0.55); }
  stopAll() { void this.ac?.close(); this.ac = null; }
}

// ------------------------------------------------------------------ gioco

export function runKart(ctx: GameContext, wrap: HTMLElement) {
  const solo = ctx.mode === 'solo' || !ctx.shared;
  const shared = ctx.shared;
  const def = TRACKS.find((t) => t.id === ctx.settings.track) ?? TRACKS[0];
  const track = buildTrack(def);
  const LAPS = Number(ctx.settings.laps) || 3;
  const meId = ctx.me.uid;
  const audio = new KartAudio();
  const now = () => ctx.serverNow();

  // ---- DOM ----
  const canvas = h('canvas', { class: 'kart-canvas' }) as HTMLCanvasElement;
  const posEl = h('div', { class: 'kart-pos' });
  const lapEl = h('div', { class: 'kart-lap' });
  const timeEl = h('div', { class: 'kart-time' });
  const speedEl = h('div', { class: 'kart-speed' });
  const itemBtn = h('button', { class: 'kart-item', 'aria-label': 'Usa oggetto' });
  const mini = h('canvas', { class: 'kart-mini', width: 240, height: 240 }) as HTMLCanvasElement;
  const banner = h('div', { class: 'kart-banner hidden' });
  const lights = h('div', { class: 'kart-lights hidden' }, h('i'), h('i'), h('i'));
  const labels = h('div', { class: 'kart-labels' });
  const dnfEl = h('div', { class: 'kart-dnf hidden' });
  const touch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  const steerZone = h('div', { class: 'kart-steer' }, h('i', { class: 'knob' }), h('span', {}, '◀ sterza ▶'));
  const btnDrift = h('button', { class: 'kart-b drift' }, 'DERAPA');
  const btnBrake = h('button', { class: 'kart-b brake' }, 'FRENO');
  const keysHelp = h('div', { class: 'kart-keys' }, '← → sterza · Spazio derapa · ↓ frena · E oggetto');
  const muteBtn = h('button', { class: 'kart-mute', onclick: () => { audio.muted = !audio.muted; muteBtn.textContent = audio.muted ? '🔇' : '🔊'; } }, '🔊');
  wrap.append(canvas, labels, h('div', { class: 'kart-hud' }, posEl, lapEl, timeEl), mini, itemBtn, speedEl, muteBtn, lights, banner, dnfEl);
  if (touch) wrap.append(steerZone, h('div', { class: 'kart-rbtns' }, btnBrake, btnDrift));
  else wrap.append(keysHelp);

  let bannerTimer = 0;
  function say(txt: string, ms = 1500, cls = '') {
    banner.textContent = txt;
    banner.className = `kart-banner ${cls}`;
    clearTimeout(bannerTimer);
    bannerTimer = window.setTimeout(() => banner.classList.add('hidden'), ms);
  }

  // ---- three.js ----
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  const lowEnd = Math.min(screen.width, screen.height) < 500;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lowEnd ? 1.6 : 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  scene.background = canvasTex(4, 256, (g) => {
    const grd = g.createLinearGradient(0, 0, 0, 256);
    grd.addColorStop(0, def.theme.sky[0]); grd.addColorStop(0.7, def.theme.sky[1]); grd.addColorStop(1, def.theme.sky[1]);
    g.fillStyle = grd; g.fillRect(0, 0, 4, 256);
  }, false);
  scene.fog = new THREE.Fog(def.theme.fog, 60, 260);
  const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 600);
  scene.add(new THREE.HemisphereLight('#ffffff', def.theme.grass, 1.1));
  const sun = new THREE.DirectionalLight('#fff3df', 2.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(lowEnd ? 1024 : 2048, lowEnd ? 1024 : 2048);
  sun.shadow.camera.left = sun.shadow.camera.bottom = -45;
  sun.shadow.camera.right = sun.shadow.camera.top = 45;
  sun.shadow.camera.near = 1; sun.shadow.camera.far = 160;
  sun.shadow.bias = -0.0006;
  scene.add(sun, sun.target);

  // limiti della zona
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < track.n; i++) { minX = Math.min(minX, track.x[i]); maxX = Math.max(maxX, track.x[i]); minZ = Math.min(minZ, track.z[i]); maxZ = Math.max(maxZ, track.z[i]); }
  const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2, span = Math.max(maxX - minX, maxZ - minZ) + 260;

  // altezza del terreno: segue la pista e lontano si alza in colline
  const hillK = def.theme.rocks ? 0.24 : 0.16;
  function terrainH(x: number, z: number) {
    let bd = Infinity, by = 0;
    for (let i = 0; i < track.n; i += 3) { const d = (track.x[i] - x) ** 2 + (track.z[i] - z) ** 2; if (d < bd) { bd = d; by = track.y[i]; } }
    const far = Math.max(0, Math.sqrt(bd) - (WALL + 9));
    return { y: by - 0.25 + (Math.sin(x * 0.03) * Math.cos(z * 0.027) * 0.5 + 0.5) * far * hillK, far, d: Math.sqrt(bd) };
  }

  // terreno
  {
    const seg = lowEnd ? 110 : 150;
    const geo = new THREE.PlaneGeometry(span, span, seg, seg);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const col = new Float32Array(pos.count * 3);
    const base = new THREE.Color(def.theme.grass);
    for (let v = 0; v < pos.count; v++) {
      const x = pos.getX(v) + cx, z = pos.getZ(v) + cz;
      const th = terrainH(x, z);
      pos.setY(v, th.y);
      const k = 0.85 + ((Math.sin(x * 0.4) + Math.cos(z * 0.37)) * 0.04) + Math.min(0.15, th.far * 0.004);
      col[v * 3] = base.r * k; col[v * 3 + 1] = base.g * k; col[v * 3 + 2] = base.b * k;
    }
    pos.needsUpdate = true;
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.computeVertexNormals();
    const ground = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
    ground.position.set(cx, 0, cz);
    ground.receiveShadow = true;
    scene.add(ground);
  }

  // nastro lungo la pista (asfalto, cordoli, barriere)
  function ribbon(off1: number, off2: number, y1: number, y2: number, mat: THREE.Material, vScale: number) {
    const n = track.n;
    const p = new Float32Array((n + 1) * 2 * 3), uv = new Float32Array((n + 1) * 2 * 2);
    const idx: number[] = [];
    for (let k = 0; k <= n; k++) {
      const i = k % n;
      const a = [track.x[i] + track.nx[i] * off1, track.y[i] + y1, track.z[i] + track.nz[i] * off1];
      const b = [track.x[i] + track.nx[i] * off2, track.y[i] + y2, track.z[i] + track.nz[i] * off2];
      p.set(a, k * 6); p.set(b, k * 6 + 3);
      uv.set([0, k * vScale, 1, k * vScale], k * 4);
      if (k < n) { const o = k * 2; idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(p, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, mat);
    m.receiveShadow = true;
    scene.add(m);
    return m;
  }
  const asphalt = canvasTex(256, 256, (g) => {
    g.fillStyle = '#3b3f47'; g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 5000; i++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '0,0,0' : '255,255,255'},0.06)`; g.fillRect(Math.random() * 256, Math.random() * 256, 2, 2); }
    g.fillStyle = '#f2f2f2'; g.fillRect(6, 0, 6, 256); g.fillRect(244, 0, 6, 256);
    g.fillStyle = 'rgba(255,255,255,0.75)'; g.fillRect(125, 0, 6, 128);
  });
  const roadMat = new THREE.MeshStandardMaterial({ map: asphalt, roughness: 0.85, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 });
  ribbon(HALF, -HALF, 0.03, 0.03, roadMat, 0.25);
  const curbTex = canvasTex(8, 64, (g) => { g.fillStyle = '#e53935'; g.fillRect(0, 0, 8, 32); g.fillStyle = '#ffffff'; g.fillRect(0, 32, 8, 32); });
  const curbMat = new THREE.MeshStandardMaterial({ map: curbTex, roughness: 0.6, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1 });
  ribbon(HALF + 1.1, HALF, 0.06, 0.04, curbMat, 0.5);
  ribbon(-HALF, -HALF - 1.1, 0.04, 0.06, curbMat, 0.5);
  const wallTex = canvasTex(8, 64, (g) => { g.fillStyle = '#d32f2f'; g.fillRect(0, 0, 8, 32); g.fillStyle = '#f5f5f5'; g.fillRect(0, 32, 8, 32); });
  const wallMat = new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.7, side: THREE.DoubleSide });
  for (const s of [1, -1]) {
    const w = ribbon(s * WALL, s * WALL, -0.3, 0.85, wallMat, 0.35);
    w.castShadow = true;
  }

  // traguardo e arco
  {
    const i = 0;
    const chk = canvasTex(128, 32, (g) => { for (let x = 0; x < 16; x++) for (let y = 0; y < 4; y++) { g.fillStyle = (x + y) % 2 ? '#111' : '#fff'; g.fillRect(x * 8, y * 8, 8, 8); } }, false);
    const line = new THREE.Mesh(new THREE.PlaneGeometry(HALF * 2, 2), new THREE.MeshStandardMaterial({ map: chk, polygonOffset: true, polygonOffsetFactor: -4 }));
    line.rotation.x = -Math.PI / 2;
    const yaw = Math.atan2(track.tx[i], track.tz[i]);
    const grp = new THREE.Group();
    grp.position.set(track.x[i], track.y[i] + 0.05, track.z[i]);
    grp.rotation.y = yaw;
    grp.add(line);
    const poleMat = new THREE.MeshStandardMaterial({ color: '#d8dde6', metalness: 0.6, roughness: 0.3 });
    for (const s of [-1, 1]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 6.5, 12), poleMat); p.position.set(s * (WALL - 0.4), 3.25, 0); p.castShadow = true; grp.add(p); }
    const bannerTex = canvasTex(512, 64, (g) => {
      g.fillStyle = '#111827'; g.fillRect(0, 0, 512, 64);
      for (let x = 0; x < 512; x += 32) { g.fillStyle = (x / 32) % 2 ? '#111' : '#fff'; g.fillRect(x, 0, 32, 8); g.fillRect(x + 16, 56, 16, 8); }
      g.fillStyle = '#ffd23f'; g.font = 'bold 38px system-ui, sans-serif'; g.textAlign = 'center'; g.fillText(`${def.name.toUpperCase()} · VIA!`, 256, 46);
    }, false);
    const ban = new THREE.Mesh(new THREE.BoxGeometry(WALL * 2, 1.4, 0.3), [poleMat, poleMat, poleMat, poleMat, new THREE.MeshStandardMaterial({ map: bannerTex }), new THREE.MeshStandardMaterial({ map: bannerTex })]);
    ban.position.y = 6.2; ban.castShadow = true;
    grp.add(ban);
    scene.add(grp);
  }

  // pedane turbo e casse oggetto
  const arrowTex = canvasTex(64, 64, (g) => {
    g.fillStyle = '#1f1440'; g.fillRect(0, 0, 64, 64);
    const grd = g.createLinearGradient(0, 0, 0, 64); grd.addColorStop(0, '#ffe14d'); grd.addColorStop(1, '#ff6a00');
    g.fillStyle = grd;
    g.beginPath(); g.moveTo(8, 40); g.lineTo(32, 14); g.lineTo(56, 40); g.lineTo(56, 52); g.lineTo(32, 28); g.lineTo(8, 52); g.closePath(); g.fill();
  });
  arrowTex.repeat.set(1, 2);
  const pads: { i: number; lat: number }[] = [];
  def.boosts.forEach((b, k) => {
    const i = Math.floor(b * track.n);
    const lat = [-2.5, 2.5, 0][k % 3];
    pads.push({ i, lat });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 6), new THREE.MeshBasicMaterial({ map: arrowTex, polygonOffset: true, polygonOffsetFactor: -3 }));
    m.rotation.x = -Math.PI / 2;
    const grp = new THREE.Group();
    grp.position.set(track.x[i] + track.nx[i] * lat, track.y[i] + 0.06, track.z[i] + track.nz[i] * lat);
    grp.rotation.y = Math.atan2(track.tx[i], track.tz[i]) + Math.PI;
    grp.add(m);
    scene.add(grp);
  });
  const qTex = canvasTex(64, 64, (g) => {
    const grd = g.createLinearGradient(0, 0, 64, 64);
    grd.addColorStop(0, '#ff5ec4'); grd.addColorStop(0.5, '#5ec8ff'); grd.addColorStop(1, '#ffe45e');
    g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    g.fillStyle = '#fff'; g.font = 'bold 44px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('?', 32, 35);
  }, false);
  const boxMat = new THREE.MeshStandardMaterial({ map: qTex, transparent: true, opacity: 0.88, emissive: '#ffffff', emissiveIntensity: 0.15, roughness: 0.2 });
  const boxes: { x: number; y: number; z: number; mesh: THREE.Mesh; back: number }[] = [];
  for (const it of def.items) {
    const i = Math.floor(it * track.n);
    for (const lat of [-4.5, -1.5, 1.5, 4.5]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.2, 1.2), boxMat);
      const x = track.x[i] + track.nx[i] * lat, z = track.z[i] + track.nz[i] * lat, y = track.y[i] + 1.1;
      m.position.set(x, y, z); m.castShadow = true;
      scene.add(m);
      boxes.push({ x, y, z, mesh: m, back: 0 });
    }
  }

  // paesaggio: alberi (o rocce) a gruppi
  {
    const rand = (() => { let a = 12345; return () => { a = (a * 16807) % 2147483647; return a / 2147483647; }; })();
    const spots: [number, number, number, number][] = [];
    for (let k = 0; k < (lowEnd ? 220 : 380); k++) {
      const x = cx + (rand() - 0.5) * span * 0.9, z = cz + (rand() - 0.5) * span * 0.9;
      const th = terrainH(x, z);
      if (th.d < WALL + 5) continue;
      spots.push([x, th.y, z, 0.8 + rand() * 1.1]);
    }
    const dummy = new THREE.Object3D();
    if (def.theme.rocks) {
      const rock = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1.6, 0), new THREE.MeshStandardMaterial({ color: '#b5643a', flatShading: true, roughness: 1 }), spots.length);
      spots.forEach(([x, y, z, s], k) => { dummy.position.set(x, y + s, z); dummy.scale.set(s * 1.2, s * 2.2, s); dummy.rotation.set(rand(), rand() * 6, rand()); dummy.updateMatrix(); rock.setMatrixAt(k, dummy.matrix); });
      rock.castShadow = true;
      scene.add(rock);
    } else {
      const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.25, 0.35, 2, 6), new THREE.MeshStandardMaterial({ color: '#6b4226' }), spots.length);
      const crown = new THREE.InstancedMesh(new THREE.ConeGeometry(1.8, 4.5, 7), new THREE.MeshStandardMaterial({ color: '#ffffff', flatShading: true }), spots.length);
      const cols = def.theme.trees.map((c) => new THREE.Color(c));
      spots.forEach(([x, y, z, s], k) => {
        dummy.rotation.set(0, 0, 0);
        dummy.position.set(x, y + s, z); dummy.scale.setScalar(s); dummy.updateMatrix(); trunk.setMatrixAt(k, dummy.matrix);
        dummy.position.set(x, y + s * 4, z); dummy.updateMatrix(); crown.setMatrixAt(k, dummy.matrix);
        crown.setColorAt(k, cols[k % cols.length]);
      });
      trunk.castShadow = crown.castShadow = true;
      scene.add(trunk, crown);
    }
  }

  // olio
  const oilMat = new THREE.MeshStandardMaterial({ color: '#0b0b10', roughness: 0.05, metalness: 0.6, polygonOffset: true, polygonOffsetFactor: -5 });
  const oilMeshes = new Map<string, THREE.Mesh>();

  // scintille e polvere
  const PN = 260;
  const pGeo = new THREE.BufferGeometry();
  const pPos = new Float32Array(PN * 3), pCol = new Float32Array(PN * 3);
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
  const particles = new THREE.Points(pGeo, new THREE.PointsMaterial({ size: 0.28, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  particles.frustumCulled = false;
  scene.add(particles);
  const pData = Array.from({ length: PN }, () => ({ life: 0, vx: 0, vy: 0, vz: 0 }));
  let pNext = 0;
  function emit(x: number, y: number, z: number, color: THREE.Color, spread = 2) {
    const k = pNext++ % PN;
    pPos.set([x, y, z], k * 3); pCol.set([color.r, color.g, color.b], k * 3);
    pData[k] = { life: 0.45, vx: (Math.random() - 0.5) * spread, vy: Math.random() * 2.5, vz: (Math.random() - 0.5) * spread };
  }
  function updateParticles(dt: number) {
    for (let k = 0; k < PN; k++) {
      const p = pData[k];
      if (p.life <= 0) { pPos[k * 3 + 1] = -999; continue; }
      p.life -= dt; p.vy -= 6 * dt;
      pPos[k * 3] += p.vx * dt; pPos[k * 3 + 1] += p.vy * dt; pPos[k * 3 + 2] += p.vz * dt;
      pCol[k * 3] *= 0.97; pCol[k * 3 + 1] *= 0.97; pCol[k * 3 + 2] *= 0.97;
    }
    (pGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (pGeo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
  }
  const SPARK = [new THREE.Color('#6fd3ff'), new THREE.Color('#ff9d2e'), new THREE.Color('#ff4fd8')];
  const DUST = new THREE.Color('#8a7a5a');

  // ---- partecipanti ----
  const uids = [...ctx.players.map((p) => p.uid)].sort();
  const slotOf = (u: string) => uids.indexOf(u);
  const g0 = gridSlot(track, slotOf(meId));
  const me = newKart(g0.x, g0.z, g0.h, g0.idx);
  const myMesh = makeKart(ctx.me.color);
  scene.add(myMesh.group);
  const AI_NAMES = [['Rocco', '#f97316'], ['Viola', '#a855f7'], ['Brando', '#22c55e']] as const;
  const ais = solo ? AI_NAMES.map(([name, color], k) => {
    const g = gridSlot(track, k + 1);
    const mesh = makeKart(color);
    scene.add(mesh.group);
    return { name, color, kart: newKart(g.x, g.z, g.h, g.idx), mesh, lane: [-2, 1.5, 0][k], skill: [0.93, 0.96, 0.9][k], fin: 0, item: 0 };
  }) : [];
  const remotes = new Map<string, Remote>();
  for (const p of ctx.players) {
    if (p.uid === meId) continue;
    const mesh = makeKart(p.color);
    scene.add(mesh.group);
    const g = gridSlot(track, slotOf(p.uid));
    mesh.group.position.set(g.x, track.y[g.idx], g.z); mesh.group.rotation.y = g.h;
    const label = h('span', { class: 'kart-label', style: { color: p.color } }, p.name);
    labels.append(label);
    remotes.set(p.uid, { info: p, snaps: [], mesh, label });
  }
  for (const a of ais) labels.append(h('span', { class: 'kart-label', style: { color: a.color }, 'data-ai': a.name }, a.name));

  // ---- stato di gara ----
  let goAt = Infinity;
  let finishedAt = 0;
  let firstFinish = 0;
  let finishSent = false;
  let item: Item = null;
  let oils: Oil[] = [];
  const hitOils = new Set<string>();
  let input: Input = { steer: 0, brake: false, drift: false };
  let lastLap = 0;
  let autopilot = false;

  if (solo) goAt = now() + 4200;
  else {
    void shared!.claim('startAt', now() + 6000);
  }
  const stopShared = solo ? null : shared!.on((d) => {
    if (typeof d.startAt === 'number') goAt = d.startAt;
    if (typeof d.first === 'number') firstFinish = d.first;
    oils = Object.entries((d.oils ?? {}) as Record<string, Omit<Oil, 'id'>>).map(([id, o]) => ({ id, ...o }));
  });
  const stopPeers = solo ? null : ctx.onPeers((states) => {
    for (const [u, s] of Object.entries(states)) {
      const r = remotes.get(u);
      const l = s as Live;
      if (!r || !l || typeof l.x !== 'number') continue;
      if (r.snaps.length && r.snaps[r.snaps.length - 1].t === l.t) continue;
      r.snaps.push(l);
      if (r.snaps.length > 6) r.snaps.shift();
      r.last = l;
    }
  });

  // ---- comandi ----
  const keys = new Set<string>();
  const onKeyDown = (e: KeyboardEvent) => {
    audio.unlock();
    const k = e.key.toLowerCase();
    keys.add(k);
    if (k === 'e' || k === 'enter') useItem();
    if ([' ', 'arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(k)) e.preventDefault();
  };
  const onKeyUp = (e: KeyboardEvent) => keys.delete(e.key.toLowerCase());
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  let steerTouch: { id: number; x: number } | null = null;
  let touchSteer = 0, touchBrake = false, touchDrift = false;
  steerZone.addEventListener('pointerdown', (e) => { audio.unlock(); steerZone.setPointerCapture(e.pointerId); steerTouch = { id: e.pointerId, x: e.clientX }; });
  steerZone.addEventListener('pointermove', (e) => {
    if (!steerTouch || e.pointerId !== steerTouch.id) return;
    touchSteer = Math.max(-1, Math.min(1, (e.clientX - steerTouch.x) / 60));
    (steerZone.firstChild as HTMLElement).style.transform = `translateX(${touchSteer * 50}px)`;
  });
  const endSteer = () => { steerTouch = null; touchSteer = 0; (steerZone.firstChild as HTMLElement).style.transform = ''; };
  steerZone.addEventListener('pointerup', endSteer);
  steerZone.addEventListener('pointercancel', endSteer);
  const hold = (b: HTMLElement, set: (v: boolean) => void) => {
    b.addEventListener('pointerdown', (e) => { audio.unlock(); e.preventDefault(); b.setPointerCapture((e as PointerEvent).pointerId); set(true); b.classList.add('on'); });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, () => { set(false); b.classList.remove('on'); });
  };
  hold(btnBrake, (v) => { touchBrake = v; });
  hold(btnDrift, (v) => { touchDrift = v; });
  itemBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); audio.unlock(); useItem(); });
  wrap.addEventListener('pointerdown', () => audio.unlock());

  function readInput(): Input {
    if (autopilot || finishedAt) return aiInput(me, track, 0, 0.95);
    let steer = touchSteer;
    if (keys.has('arrowleft') || keys.has('a')) steer -= 1;
    if (keys.has('arrowright') || keys.has('d')) steer += 1;
    return { steer: Math.max(-1, Math.min(1, steer)), brake: touchBrake || keys.has('arrowdown') || keys.has('s'), drift: touchDrift || keys.has(' ') || keys.has('shift') };
  }

  function useItem() {
    if (!item || now() < goAt || finishedAt) return;
    if (item === 'turbo') { me.boost = Math.max(me.boost, 1.5); audio.whoosh(); say('TURBO! 🚀', 900, 'boost'); }
    else {
      const o = { x: +(me.x - Math.sin(me.h) * 2.8).toFixed(2), z: +(me.z - Math.cos(me.h) * 2.8).toFixed(2), by: meId, at: now() };
      if (solo) oils.push({ id: String(Math.random()), ...o }); else void shared!.push('oils', o);
      audio.beep(160, 0.2, 0.15, 'sawtooth');
    }
    item = null;
  }

  // ---- gara ----
  function myProgress() { return finishedAt ? LAPS + 1 : progress(me, track); }
  function standings() {
    const rows: { id: string; name: string; p: number; fin: number; me?: boolean }[] = [];
    rows.push({ id: meId, name: ctx.me.name, p: myProgress(), fin: finishedAt ? finishedAt - goAt : 0, me: true });
    for (const a of ais) rows.push({ id: a.name, name: a.name, p: a.fin ? LAPS + 1 : progress(a.kart, track), fin: a.fin });
    for (const [u, r] of remotes) rows.push({ id: u, name: r.info.name, p: r.last?.f ? LAPS + 1 : r.last?.p ?? 0, fin: r.last?.f ?? 0 });
    rows.sort((a, b) => (a.fin && b.fin ? a.fin - b.fin : a.fin ? -1 : b.fin ? 1 : b.p - a.p));
    return rows;
  }

  function onEvents(evs: KartEvent[]) {
    for (const e of evs) {
      if (e === 'wall') audio.beep(90, 0.15, 0.25, 'sine');
      if (e === 'miniturbo') { audio.whoosh(); say('Miniturbo!', 700, 'boost'); }
      if (e === 'superturbo') { audio.whoosh(); say('SUPER TURBO!', 900, 'boost'); }
      if (e === 'lap' && me.lap > lastLap) {
        lastLap = me.lap;
        if (me.lap >= LAPS) finish();
        else { audio.beep(880, 0.2, 0.2, 'triangle'); say(me.lap === LAPS - 1 ? 'ULTIMO GIRO!' : `Giro ${me.lap + 1}/${LAPS}`, 1400, me.lap === LAPS - 1 ? 'last' : ''); }
      }
    }
  }

  function finish() {
    if (finishedAt) return;
    finishedAt = now();
    const ms = finishedAt - goAt;
    const pos = standings().findIndex((r) => r.me) + 1;
    say(`ARRIVATO ${ord(pos)}! ${fmt(ms)}`, 4000, 'win');
    [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => audio.beep(f, 0.22, 0.18, 'triangle'), i * 120));
    if (!solo) void shared!.claim('first', finishedAt);
    publish(true);
    sendResult(ms, `${fmt(ms)}`);
  }
  function sendResult(score: number, label: string) {
    if (finishSent) return;
    finishSent = true;
    setTimeout(() => {
      if (solo) {
        const pos = standings().findIndex((r) => r.me) + 1;
        ctx.finish({ score, label: `${label} · ${ord(pos)} su 4`, lb: finishedAt ? { variant: `${def.name} · ${LAPS} giri`, kind: 'best', better: 'lower', unit: 'time' } : undefined });
      } else ctx.finish({ score, label, lb: finishedAt ? { variant: `${def.name} · ${LAPS} giri`, kind: 'best', better: 'lower', unit: 'time' } : undefined });
    }, 2800);
  }

  let lastPub = 0;
  function publish(force = false) {
    if (solo) return;
    const t = now();
    if (!force && t - lastPub < 90) return;
    lastPub = t;
    ctx.publish({
      x: +me.x.toFixed(2), y: +me.y.toFixed(2), z: +me.z.toFixed(2), h: +me.h.toFixed(3), v: +speedOf(me).toFixed(2), l: me.lap,
      p: +myProgress().toFixed(4), d: me.drift, b: me.boost > 0 ? 1 : 0, s: me.spin > 0 ? 1 : 0, t, f: finishedAt ? finishedAt - goAt : 0,
    } satisfies Live);
  }

  // posizione interpolata di un avversario (un po' nel passato, per avere movimenti lisci)
  function remotePose(r: Remote): Live | null {
    const s = r.snaps;
    if (!s.length) return null;
    const t = now() - 140;
    for (let i = s.length - 1; i > 0; i--) {
      const a = s[i - 1], b = s[i];
      if (a.t <= t && t <= b.t) {
        const f = (t - a.t) / (b.t - a.t || 1);
        let dh = b.h - a.h; dh = Math.atan2(Math.sin(dh), Math.cos(dh));
        return { ...b, x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f, h: a.h + dh * f };
      }
    }
    const b = s[s.length - 1];
    const ex = Math.min(0.35, Math.max(0, (t - b.t) / 1000));
    return { ...b, x: b.x + Math.sin(b.h) * b.v * ex, z: b.z + Math.cos(b.h) * b.v * ex };
  }

  function simStep(dt: number) {
    const t = now();
    const racing = t >= goAt;
    const evs: KartEvent[] = [];
    input = readInput();
    stepKart(me, input, dt, track, racing, evs);
    onEvents(evs);
    // pedane e casse
    for (const p of pads) {
      const lx = (me.x - track.x[p.i]) * track.nx[p.i] + (me.z - track.z[p.i]) * track.nz[p.i];
      const al = (me.x - track.x[p.i]) * track.tx[p.i] + (me.z - track.z[p.i]) * track.tz[p.i];
      if (Math.abs(al) < 3 && Math.abs(lx - p.lat) < 1.9 && me.boost < 0.6) { me.boost = 0.9; audio.whoosh(); }
    }
    for (const b of boxes) {
      if (b.back > 0) continue;
      if ((me.x - b.x) ** 2 + (me.z - b.z) ** 2 < 2.6 * 2.6) {
        b.back = 4;
        if (!item && !finishedAt) { item = Math.random() < 0.65 ? 'turbo' : 'olio'; audio.beep(1200, 0.1, 0.15, 'triangle'); audio.beep(1600, 0.12, 0.12, 'triangle'); }
      }
      for (const a of ais) if ((a.kart.x - b.x) ** 2 + (a.kart.z - b.z) ** 2 < 6.5 && b.back <= 0) { b.back = 4; if (Math.random() < 0.5) a.item = 1; }
    }
    // olio
    for (const o of oils) {
      if (hitOils.has(o.id)) continue;
      const mine = o.by === meId && t - o.at < 2500;
      if (!mine && me.spin <= 0 && (me.x - o.x) ** 2 + (me.z - o.z) ** 2 < 1.8 * 1.8) {
        hitOils.add(o.id);
        me.spin = 1.1; me.vx *= 0.35; me.vz *= 0.35; me.drift = 0; me.charge = 0;
        say('Macchia d’olio! 🌀', 1000, 'oil');
        audio.beep(220, 0.4, 0.2, 'sawtooth');
        if (solo) oils = oils.filter((x) => x !== o); else void shared!.set(`oils/${o.id}`, null);
      }
      for (const a of ais) if (a.kart.spin <= 0 && o.by !== a.name && (a.kart.x - o.x) ** 2 + (a.kart.z - o.z) ** 2 < 3.2) { a.kart.spin = 1.1; a.kart.vx *= 0.35; a.kart.vz *= 0.35; oils = oils.filter((x) => x !== o); }
    }
    // avversari del computer
    for (const a of ais) {
      const ai = aiInput(a.kart, track, a.lane, a.fin ? 0.8 : a.skill * (progress(a.kart, track) > myProgress() + 0.08 ? 0.94 : progress(a.kart, track) < myProgress() - 0.08 ? 1.04 : 1));
      if (a.item && Math.random() < dt * 0.4) { a.kart.boost = 1.2; a.item = 0; }
      const ev: KartEvent[] = [];
      stepKart(a.kart, ai, dt, track, racing, ev);
      if (ev.includes('lap') && a.kart.lap >= LAPS && !a.fin) a.fin = t - goAt;
    }
    // urti tra kart
    for (const a of ais) { if (bump(me, a.kart.x, a.kart.z, a.kart.vx, a.kart.vz)) bump(a.kart, me.x, me.z, me.vx, me.vz); }
    for (let i = 0; i < ais.length; i++) for (let j = i + 1; j < ais.length; j++) { if (bump(ais[i].kart, ais[j].kart.x, ais[j].kart.z)) bump(ais[j].kart, ais[i].kart.x, ais[i].kart.z); }
    for (const [, r] of remotes) {
      const p = remotePose(r);
      if (p && !p.f) bump(me, p.x, p.z, Math.sin(p.h) * p.v, Math.cos(p.h) * p.v);
    }
    // ritirati: dopo il primo arrivato gli altri hanno 30 secondi
    if (!solo && firstFinish && !finishedAt && t > firstFinish + DNF_MS && !finishSent) {
      autopilot = true;
      const p = progress(me, track);
      say('Tempo scaduto!', 3000, 'oil');
      sendResult(10_000_000 - Math.round(p * 1000), `Ritirato · giro ${Math.min(LAPS, me.lap + 1)}/${LAPS}`);
    }
  }

  // ---- disegno ----
  function placeKartMesh(m: KartMesh, x: number, y: number, z: number, hh: number, drift: number, steer: number, speed: number, dt: number, boost: boolean, idx: number) {
    m.group.position.set(x, y, z);
    m.group.rotation.y = hh;
    // inclinazione sulle salite
    const a = (idx - 2 + track.n) % track.n, b = (idx + 2) % track.n;
    const slope = Math.atan2(track.y[b] - track.y[a], 8);
    const along = Math.sin(hh) * track.tx[idx] + Math.cos(hh) * track.tz[idx];
    m.group.rotation.x = -slope * along;
    m.body.rotation.y = drift * 0.38;
    m.body.rotation.z = -steer * 0.05 * Math.min(1, speed / 20);
    for (const w of m.wheelsF) w.rotation.y = -steer * 0.45;
    for (const w of m.wheels) w.rotation.x += (speed * dt) / 0.34;
    m.flame.visible = boost;
    if (boost) { m.flame.scale.set(1, 0.8 + Math.random() * 0.6, 1); }
  }

  let camYaw = me.h;
  const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
  let camInit = false;
  let camCheck = 0, camFloor = -Infinity;
  let cssW = 1, cssH = 1;
  function layout() {
    const r = wrap.getBoundingClientRect();
    cssW = Math.max(1, r.width); cssH = Math.max(1, r.height);
    renderer.setSize(cssW, cssH, false);
    camera.aspect = cssW / cssH;
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(layout);
  ro.observe(wrap);
  layout();

  function updateCamera(dt: number) {
    if (me.spin <= 0) { let d = me.h - camYaw; d = Math.atan2(Math.sin(d), Math.cos(d)); camYaw += d * Math.min(1, dt * 5); }
    const portrait = cssH > cssW;
    const back = portrait ? 8.5 : 6.8, up = portrait ? 3.8 : 2.9;
    const want = new THREE.Vector3(me.x - Math.sin(camYaw) * back, me.y + up, me.z - Math.cos(camYaw) * back);
    const look = new THREE.Vector3(me.x + Math.sin(camYaw) * 5, me.y + 1, me.z + Math.cos(camYaw) * 5);
    const k = camInit ? 1 - Math.exp(-dt * 9) : 1;
    camInit = true;
    camPos.lerp(want, k); camLook.lerp(look, Math.min(1, k * 1.5));
    if (++camCheck % 4 === 0) camFloor = terrainH(camPos.x, camPos.z).y + 1.6;
    if (camPos.y < camFloor) camPos.y = camFloor;
    camera.position.copy(camPos);
    camera.lookAt(camLook);
    const fov = (portrait ? 78 : 68) + (me.boost > 0 ? 12 : 0) + Math.max(0, speedOf(me) - 15) * 0.25;
    camera.fov += (fov - camera.fov) * Math.min(1, dt * 4);
    camera.updateProjectionMatrix();
    sun.position.set(me.x + 30, me.y + 60, me.z + 20);
    sun.target.position.set(me.x, me.y, me.z);
  }

  function drawMini() {
    const g = mini.getContext('2d')!;
    g.clearRect(0, 0, 240, 240);
    const sc = 220 / Math.max(maxX - minX, maxZ - minZ);
    const X = (x: number) => 120 + (x - cx) * sc, Y = (z: number) => 120 + (z - cz) * sc;
    g.lineWidth = 9; g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineJoin = 'round';
    g.beginPath();
    for (let i = 0; i <= track.n; i += 2) { const k = i % track.n; i ? g.lineTo(X(track.x[k]), Y(track.z[k])) : g.moveTo(X(track.x[k]), Y(track.z[k])); }
    g.closePath(); g.stroke();
    g.lineWidth = 5; g.strokeStyle = '#3b3f47'; g.stroke();
    const dot = (x: number, z: number, c: string, r = 6) => { g.fillStyle = c; g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.arc(X(x), Y(z), r, 0, Math.PI * 2); g.fill(); g.stroke(); };
    for (const a of ais) dot(a.kart.x, a.kart.z, a.color);
    for (const [, r] of remotes) if (r.last) dot(r.last.x, r.last.z, r.info.color);
    dot(me.x, me.z, ctx.me.color, 8);
  }

  function updateHud() {
    const t = now();
    const rows = standings();
    const pos = rows.findIndex((r) => r.me) + 1;
    posEl.innerHTML = `<b>${ord(pos)}</b><small>/${rows.length}</small>`;
    lapEl.textContent = `Giro ${Math.min(LAPS, me.lap + 1)}/${LAPS}`;
    timeEl.textContent = fmt(finishedAt ? finishedAt - goAt : t < goAt ? 0 : t - goAt);
    speedEl.innerHTML = `<b>${Math.round(Math.abs(speedOf(me)) * 3.6)}</b> km/h`;
    itemBtn.textContent = item === 'turbo' ? '🚀' : item === 'olio' ? '🛢️' : '';
    itemBtn.classList.toggle('full', !!item);
    // semaforo
    if (t < goAt) {
      const left = (goAt - t) / 1000;
      lights.classList.remove('hidden');
      const on = left <= 3 ? Math.min(3, 4 - Math.ceil(left)) : 0;
      [...lights.children].forEach((c, i) => c.classList.toggle('on', i < on));
      const sec = Math.ceil(left);
      if (sec <= 3 && sec !== lastBeep) { lastBeep = sec; audio.beep(440, 0.15, 0.2); }
    } else if (!lights.classList.contains('hidden')) {
      lights.classList.add('go');
      [...lights.children].forEach((c) => c.classList.add('on'));
      if (lastBeep !== 0) { lastBeep = 0; audio.beep(880, 0.4, 0.25); say('VIA!', 900, 'go'); }
      if (t > goAt + 900) lights.classList.add('hidden');
    }
    if (!solo && firstFinish && !finishedAt && !finishSent) {
      dnfEl.classList.remove('hidden');
      dnfEl.textContent = `Il primo è arrivato! Hai ${Math.max(0, Math.ceil((firstFinish + DNF_MS - t) / 1000))} s per finire`;
    } else dnfEl.classList.add('hidden');
  }
  let lastBeep = -1;

  function updateLabels() {
    const v = new THREE.Vector3();
    const place = (el: HTMLElement, x: number, y: number, z: number) => {
      v.set(x, y + 2.3, z).project(camera);
      const d = Math.hypot(x - me.x, z - me.z);
      if (v.z > 1 || d > 70) { el.style.display = 'none'; return; }
      el.style.display = '';
      el.style.transform = `translate(${((v.x + 1) / 2) * cssW}px, ${((1 - v.y) / 2) * cssH}px) translate(-50%, -100%)`;
    };
    for (const [, r] of remotes) place(r.label, r.mesh.group.position.x, r.mesh.group.position.y, r.mesh.group.position.z);
    const aiLabels = [...labels.querySelectorAll<HTMLElement>('[data-ai]')];
    ais.forEach((a, i) => place(aiLabels[i], a.kart.x, a.kart.y, a.kart.z));
  }

  // ---- ciclo ----
  let raf = 0, prevT = performance.now(), acc = 0, miniT = 0;
  function tick(tm: number) {
    const dt = Math.min(0.1, (tm - prevT) / 1000);
    prevT = tm;
    acc += dt;
    while (acc >= STEP) { simStep(STEP); acc -= STEP; }
    publish();
    const sp = speedOf(me);
    placeKartMesh(myMesh, me.x, me.y, me.z, me.h, me.drift, input.steer, sp, dt, me.boost > 0, me.idx);
    for (const a of ais) placeKartMesh(a.mesh, a.kart.x, a.kart.y, a.kart.z, a.kart.h, a.kart.drift, a.kart.steerVis, speedOf(a.kart), dt, a.kart.boost > 0, a.kart.idx);
    for (const [, r] of remotes) {
      const p = remotePose(r);
      if (!p) continue;
      r.idx = r.idx === undefined ? nearestGlobal(track, p.x, p.z) : nearest(track, p.x, p.z, r.idx);
      placeKartMesh(r.mesh, p.x, p.y, p.z, p.h + (p.s ? tm / 80 : 0), p.d, p.d * 0.6, p.v, dt, !!p.b, r.idx);
      if (p.d) emit(p.x - Math.sin(p.h), p.y + 0.2, p.z - Math.cos(p.h), SPARK[0]);
    }
    // scintille della derapata (colore = livello di carica) e polvere sull'erba
    if (me.drift) {
      const tier = me.charge > 1.7 ? 2 : me.charge > 0.85 ? 1 : 0;
      for (const s of [-1, 1]) emit(me.x - Math.sin(me.h) * 0.9 + Math.cos(me.h) * 0.8 * s, me.y + 0.15, me.z - Math.cos(me.h) * 0.9 - Math.sin(me.h) * 0.8 * s, SPARK[tier], 3);
    }
    if (me.onGrass && Math.abs(sp) > 6) emit(me.x - Math.sin(me.h) * 1.1, me.y + 0.2, me.z - Math.cos(me.h) * 1.1, DUST, 1.5);
    updateParticles(dt);
    for (const b of boxes) {
      if (b.back > 0) b.back -= dt;
      b.mesh.visible = b.back <= 0;
      b.mesh.rotation.y += dt * 1.5; b.mesh.rotation.x += dt * 0.7;
      b.mesh.position.y = b.y + Math.sin(tm / 400 + b.x) * 0.15;
    }
    arrowTex.offset.y = (arrowTex.offset.y - dt * 1.8) % 1;
    // macchie d'olio
    const seen = new Set<string>();
    for (const o of oils) {
      seen.add(o.id);
      if (!oilMeshes.has(o.id)) {
        const m = new THREE.Mesh(new THREE.CircleGeometry(1.5, 20), oilMat);
        m.rotation.x = -Math.PI / 2;
        m.position.set(o.x, track.y[nearestGlobal(track, o.x, o.z)] + 0.08, o.z);
        scene.add(m);
        oilMeshes.set(o.id, m);
      }
    }
    for (const [id, m] of oilMeshes) if (!seen.has(id)) { scene.remove(m); m.geometry.dispose(); oilMeshes.delete(id); }
    audio.update(sp, !!me.drift, me.boost > 0);
    updateCamera(dt);
    updateLabels();
    if (tm - miniT > 100) { miniT = tm; drawMini(); updateHud(); }
    renderer.render(scene, camera);
  }
  function frameLoop(tm: number) { tick(tm); raf = requestAnimationFrame(frameLoop); }
  raf = requestAnimationFrame(frameLoop);

  if (import.meta.env.DEV) {
    (window as unknown as Record<string, unknown>).__kart = {
      state: () => ({ lap: me.lap, idx: me.idx, n: track.n, x: me.x, z: me.z, v: speedOf(me), finishedAt, goAt, item, standings: standings().map((r) => `${r.name}:${r.p.toFixed(2)}${r.fin ? ' fin ' + fmt(r.fin) : ''}`) }),
      autopilot: (on: boolean) => { autopilot = on; },
      sim: (sec: number) => { for (let i = 0; i < sec / STEP; i++) simStep(STEP); publish(true); },
      tick: () => tick(performance.now()),
      give: (it: Item) => { item = it; },
      use: () => useItem(),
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
      audio.stopAll();
      renderer.dispose();
    },
  };
}
