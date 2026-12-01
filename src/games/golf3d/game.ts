import * as THREE from 'three';
import type { GameContext, PlayerInfo } from '../types';
import { h } from '../../ui/dom';
import { mulberry32 } from '../../core/random';
import { HOLES, mirror, type HoleDef, type BoxPiece, type ZonePiece, type Mat, type FlamePiece, type PortalPiece } from './course';
import { World, STEP, BALL_R, CUP_R, flameOn, type Event } from './physics';
import { Sfx } from './sfx';

interface Live { h: number; s: number; tot: number; x: number; y: number; z: number; done: boolean }

const diffTxt = (d: number) => (d === 0 ? 'pari' : d > 0 ? `+${d}` : `${d}`);
function verdict(strokes: number, par: number) {
  if (strokes === 1) return 'Buca in uno! 🎉';
  const d = strokes - par;
  return ({ [-3]: 'Albatross! 🦅', [-2]: 'Eagle! 🦅', [-1]: 'Birdie! 🐦', 0: 'Par 👍', 1: 'Bogey', 2: 'Doppio bogey' } as Record<number, string>)[d] ?? `+${d}`;
}

// ------------------------------------------------------------------ texture disegnate al volo

function canvasTex(size: number, draw: (g: CanvasRenderingContext2D, s: number) => void) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
function noise(g: CanvasRenderingContext2D, s: number, n: number, color: string, size = 2) {
  const r = mulberry32(7);
  g.fillStyle = color;
  for (let i = 0; i < n; i++) g.fillRect(r() * s, r() * s, size, size);
}

function makeMaterials() {
  const grass = canvasTex(128, (g, s) => {
    g.fillStyle = '#4cb050'; g.fillRect(0, 0, s, s);
    g.fillStyle = '#45a249'; g.fillRect(0, 0, s / 2, s);
    noise(g, s, 500, 'rgba(255,255,255,0.06)');
    noise(g, s, 500, 'rgba(0,0,0,0.05)');
  });
  const soil = canvasTex(64, (g, s) => { g.fillStyle = '#6d4a2f'; g.fillRect(0, 0, s, s); noise(g, s, 300, 'rgba(0,0,0,0.15)', 3); });
  const stone = canvasTex(128, (g, s) => {
    g.fillStyle = '#e8dcc2'; g.fillRect(0, 0, s, s);
    g.strokeStyle = '#b9a988'; g.lineWidth = 3;
    for (let y = 0; y <= s; y += 32) {
      g.beginPath(); g.moveTo(0, y); g.lineTo(s, y); g.stroke();
      for (let x = (y / 32) % 2 ? 0 : 32; x < s; x += 64) { g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + 32); g.stroke(); }
    }
  });
  const wood = canvasTex(64, (g, s) => {
    g.fillStyle = '#a56a3c'; g.fillRect(0, 0, s, s);
    g.strokeStyle = 'rgba(60,30,10,0.35)'; g.lineWidth = 2;
    for (let y = 6; y < s; y += 11) { g.beginPath(); g.moveTo(0, y); g.bezierCurveTo(s / 3, y + 3, (2 * s) / 3, y - 3, s, y); g.stroke(); }
  });
  const stripes = canvasTex(64, (g, s) => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, s, s);
    g.fillStyle = '#e53935'; for (let x = 0; x < s; x += 32) g.fillRect(x, 0, 16, s);
  });
  const sand = canvasTex(128, (g, s) => { g.fillStyle = '#f0dc9f'; g.fillRect(0, 0, s, s); noise(g, s, 900, 'rgba(150,110,40,0.25)'); noise(g, s, 400, 'rgba(255,255,255,0.4)'); });
  const boost = canvasTex(128, (g, s) => {
    g.fillStyle = '#2a2140'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 2; i++) {
      const y0 = i * (s / 2);
      g.beginPath(); g.moveTo(s * 0.12, y0 + s * 0.42); g.lineTo(s / 2, y0 + s * 0.12); g.lineTo(s * 0.88, y0 + s * 0.42);
      g.lineTo(s * 0.88, y0 + s * 0.3); g.lineTo(s / 2, y0); g.lineTo(s * 0.12, y0 + s * 0.3); g.closePath();
      const grd = g.createLinearGradient(0, y0, 0, y0 + s / 2);
      grd.addColorStop(0, '#ffe14d'); grd.addColorStop(1, '#ff7a1a');
      g.fillStyle = grd; g.fill();
    }
  });
  const lava = canvasTex(128, (g, s) => {
    const grd = g.createRadialGradient(s / 2, s / 2, 4, s / 2, s / 2, s * 0.7);
    grd.addColorStop(0, '#ffe066'); grd.addColorStop(0.4, '#ff7a00'); grd.addColorStop(1, '#b3160b');
    g.fillStyle = grd; g.fillRect(0, 0, s, s);
    const r = mulberry32(3);
    for (let i = 0; i < 22; i++) { g.fillStyle = `rgba(60,0,0,${0.25 + r() * 0.3})`; g.beginPath(); g.ellipse(r() * s, r() * s, 6 + r() * 14, 4 + r() * 8, r() * 3, 0, Math.PI * 2); g.fill(); }
    for (let i = 0; i < 30; i++) { g.fillStyle = 'rgba(255,240,150,0.6)'; g.fillRect(r() * s, r() * s, 3, 3); }
  });
  const conveyor = canvasTex(64, (g, s) => {
    g.fillStyle = '#3a3f4a'; g.fillRect(0, 0, s, s);
    g.fillStyle = '#ffd23f';
    for (let i = 0; i < 2; i++) { const y0 = i * 32; g.beginPath(); g.moveTo(10, y0 + 22); g.lineTo(32, y0 + 8); g.lineTo(54, y0 + 22); g.lineTo(54, y0 + 28); g.lineTo(32, y0 + 14); g.lineTo(10, y0 + 28); g.closePath(); g.fill(); }
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, 0, 4, s); g.fillRect(s - 4, 0, 4, s);
  });
  const wind = canvasTex(128, (g, s) => {
    g.clearRect(0, 0, s, s);
    const r = mulberry32(9);
    g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineCap = 'round';
    for (let i = 0; i < 22; i++) { const x = r() * s, y = r() * s, l = 20 + r() * 30; g.lineWidth = 1.5 + r() * 2; g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + l); g.stroke(); }
  });
  const jump = canvasTex(128, (g, s) => {
    g.fillStyle = '#ff3d9a'; g.fillRect(0, 0, s, s);
    g.fillStyle = '#ffffff';
    for (let i = 0; i < 2; i++) { const y0 = 20 + i * 44; g.beginPath(); g.moveTo(24, y0 + 30); g.lineTo(64, y0); g.lineTo(104, y0 + 30); g.lineTo(84, y0 + 30); g.lineTo(64, y0 + 16); g.lineTo(44, y0 + 30); g.closePath(); g.fill(); }
    g.strokeStyle = '#ffd0e8'; g.lineWidth = 8; g.strokeRect(4, 4, s - 8, s - 8);
  });
  const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ roughness: 0.85, ...o });
  return {
    grassTop: std({ map: grass }),
    soil: std({ map: soil }),
    wall: std({ map: wood, color: '#c98b5a' }),
    wood: std({ map: wood }),
    stone: std({ map: stone }),
    blade: std({ map: stripes, roughness: 0.5 }),
    bumper: std({ color: '#ef3b3b', roughness: 0.35, emissive: '#ff2020', emissiveIntensity: 0 }),
    bumperTop: std({ color: '#ffffff', roughness: 0.3 }),
    track: std({ color: '#ff8f1f', roughness: 0.4, emissive: '#ff6a00', emissiveIntensity: 0.25 }),
    rail: std({ color: '#f5f7ff', roughness: 0.3, metalness: 0.3 }),
    roof: std({ color: '#b5462e', roughness: 0.7, flatShading: true }),
    sand: std({ map: sand }),
    ice: new THREE.MeshPhysicalMaterial({ color: '#d4f3ff', roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.85, clearcoat: 1 }),
    boostTex: boost,
    lavaTex: lava,
    conveyorTex: conveyor,
    windTex: wind,
    jumpTex: jump,
  };
}
type Mats = ReturnType<typeof makeMaterials>;

/** Ridimensiona le UV di una scatola così la texture non si stira. */
function boxUV(geo: THREE.BoxGeometry, w: number, hgt: number, d: number, unit: number) {
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  const dims: [number, number][] = [[d, hgt], [d, hgt], [w, d], [w, d], [w, hgt], [w, hgt]];
  for (let f = 0; f < 6; f++) for (let i = 0; i < 4; i++) {
    const k = f * 4 + i;
    uv.setXY(k, (uv.getX(k) * dims[f][0]) / unit, (uv.getY(k) * dims[f][1]) / unit);
  }
  uv.needsUpdate = true;
}

function boxMesh(p: BoxPiece, M: Mats) {
  const [hx, hy, hz] = p.half;
  const geo = new THREE.BoxGeometry(hx * 2, hy * 2, hz * 2);
  let mat: THREE.Material | THREE.Material[];
  const m: Mat = p.mat;
  if (m === 'grass') { boxUV(geo, hx * 2, hy * 2, hz * 2, 2); mat = [M.soil, M.soil, M.grassTop, M.soil, M.soil, M.soil]; }
  else if (m === 'wall' || m === 'wood') { boxUV(geo, hx * 2, hy * 2, hz * 2, 1); mat = m === 'wall' ? M.wall : M.wood; }
  else if (m === 'stone') { boxUV(geo, hx * 2, hy * 2, hz * 2, 1.2); mat = M.stone; }
  else if (m === 'blade') { boxUV(geo, hx * 2, hy * 2, hz * 2, 0.8); mat = M.blade; }
  else if (m === 'track') mat = M.track;
  else if (m === 'rail') mat = M.rail;
  else mat = M.wall;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = m !== 'grass';
  mesh.receiveShadow = true;
  return mesh;
}

function zoneMesh(z: ZonePiece, M: Mats) {
  const w = z.x2 - z.x1, d = z.z2 - z.z1;
  const grp = new THREE.Group();
  grp.position.set((z.x1 + z.x2) / 2, z.y + 0.004, (z.z1 + z.z2) / 2);
  let mesh: THREE.Mesh;
  if (z.mat === 'boost' || z.mat === 'conveyor' || z.mat === 'wind') {
    const dir = z.dir ?? [0, -1];
    const along = Math.abs(dir[0]) > Math.abs(dir[1]) ? w : d;
    const across = Math.abs(dir[0]) > Math.abs(dir[1]) ? d : w;
    const tex = (z.mat === 'boost' ? M.boostTex : z.mat === 'conveyor' ? M.conveyorTex : M.windTex).clone();
    tex.needsUpdate = true;
    tex.repeat.set(z.mat === 'wind' ? across / 3 : 1, along / (z.mat === 'wind' ? 3 : across));
    const mat = z.mat === 'wind'
      ? new THREE.MeshBasicMaterial({ map: tex, color: '#d8f3ff', transparent: true, opacity: 0.9, depthWrite: false })
      : new THREE.MeshBasicMaterial({ map: tex });
    mesh = new THREE.Mesh(new THREE.PlaneGeometry(across, along), mat);
    grp.rotation.y = Math.atan2(-dir[0], -dir[1]);
    grp.userData.scroll = { tex, speed: z.mat === 'boost' ? 1.6 : z.mat === 'conveyor' ? (z.power ?? 3) / 2 : 2.5 };
    if (z.mat === 'wind') {
      // nastri d'aria che si alzano un po' dal prato
      for (const hh of [0.5, 1.1]) {
        const m2 = new THREE.Mesh(new THREE.PlaneGeometry(across, along), mat);
        m2.rotation.x = -Math.PI / 2; m2.position.y = hh;
        grp.add(m2);
      }
    }
  } else if (z.mat === 'lava') {
    const tex = M.lavaTex.clone();
    tex.needsUpdate = true;
    tex.repeat.set(w / 1.6, d / 1.6);
    mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshStandardMaterial({ map: tex, emissive: '#ff4a00', emissiveMap: tex, emissiveIntensity: 1.1, roughness: 0.6 }));
    grp.userData.lava = { tex, mat: mesh.material, w, d };
  } else if (z.mat === 'jump') {
    const tex = M.jumpTex.clone();
    tex.needsUpdate = true;
    mesh = new THREE.Mesh(new THREE.BoxGeometry(w, 0.06, d), [new THREE.MeshStandardMaterial({ color: '#c2185b' }), new THREE.MeshStandardMaterial({ color: '#c2185b' }), new THREE.MeshStandardMaterial({ map: tex, emissive: '#ff3d9a', emissiveIntensity: 0.3 }), new THREE.MeshStandardMaterial({ color: '#c2185b' }), new THREE.MeshStandardMaterial({ color: '#c2185b' }), new THREE.MeshStandardMaterial({ color: '#c2185b' })]);
    mesh.position.y = 0.03;
    grp.add(mesh);
    grp.userData.jump = mesh;
    return grp;
  } else {
    const geo = new THREE.PlaneGeometry(w, d);
    if (z.mat === 'sand') {
      const uv = geo.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / 1.5, uv.getY(i) * d / 1.5);
    }
    mesh = new THREE.Mesh(geo, z.mat === 'sand' ? M.sand : M.ice);
  }
  mesh.rotation.x = -Math.PI / 2;
  mesh.receiveShadow = true;
  grp.add(mesh);
  return grp;
}

// ------------------------------------------------------------------ gioco

export function runGolf3D(ctx: GameContext, wrap: HTMLElement) {
  // percorso: stesse buche per tutti grazie al seme (Fisher-Yates, identico su ogni browser)
  const rand = mulberry32(ctx.seed);
  const n = Math.min(HOLES.length, Number(ctx.settings.holes) || 6);
  const idx = HOLES.map((_, i) => i);
  for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
  idx.length = n;
  idx.sort((a, b) => a - b);
  const course: HoleDef[] = idx.map((i) => { const d = HOLES[i](); return rand() < 0.5 ? mirror(d) : d; });
  const totalPar = course.reduce((a, c) => a + c.par, 0);

  // ---- DOM ----
  const canvas = h('canvas', { class: 'golf-canvas' }) as HTMLCanvasElement;
  const hud = h('div', { class: 'golf-hud' });
  const peersBox = h('div', { class: 'golf-peers' });
  const banner = h('div', { class: 'golf-banner hidden' });
  const labels = h('div', { class: 'golf-labels' });
  const powerBar = h('div', { class: 'golf-power hidden' }, h('i'));
  const btn = (txt: string, title: string, fn: () => void) => h('button', { class: 'golf-btn', title, 'aria-label': title, onclick: (e: MouseEvent) => { e.stopPropagation(); fn(); } }, txt);
  const muteBtn = btn('🔊', 'Audio', () => { sfx.muted = !sfx.muted; muteBtn.textContent = sfx.muted ? '🔇' : '🔊'; });
  const tools = h('div', { class: 'golf-tools' },
    btn('⟲', 'Ruota a sinistra', () => rotateCam(-1)),
    btn('🗺️', 'Vista dall\'alto', () => { overview = !overview; }),
    btn('⟳', 'Ruota a destra', () => rotateCam(1)),
    muteBtn);
  wrap.append(canvas, labels, hud, powerBar, tools, banner);
  if (ctx.mode === 'room') wrap.append(peersBox);
  const sfx = new Sfx();

  // ---- three.js ----
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  const lowEnd = Math.min(screen.width, screen.height) < 500;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lowEnd ? 1.75 : 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = canvasTex(256, (g, s) => {
    const grd = g.createLinearGradient(0, 0, 0, s);
    grd.addColorStop(0, '#4aa3ff'); grd.addColorStop(0.55, '#a8dcff'); grd.addColorStop(1, '#e8f6ff');
    g.fillStyle = grd; g.fillRect(0, 0, s, s);
  });
  scene.fog = new THREE.Fog('#cdeaff', 30, 70);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200);

  scene.add(new THREE.HemisphereLight('#e4f4ff', '#3f6b32', 1.1));
  const sun = new THREE.DirectionalLight('#fff6e0', 2.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(lowEnd ? 1024 : 2048, lowEnd ? 1024 : 2048);
  sun.shadow.camera.left = sun.shadow.camera.bottom = -15;
  sun.shadow.camera.right = sun.shadow.camera.top = 15;
  sun.shadow.camera.near = 1; sun.shadow.camera.far = 50;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.02;
  scene.add(sun, sun.target);

  const M = makeMaterials();

  // pallina, mira, fantasmi
  const ballTex = canvasTex(256, (g, s) => {
    g.fillStyle = '#fbfbf7'; g.fillRect(0, 0, s, s);
    // fossette
    for (let y = 6; y < s; y += 12) for (let x = (y / 12) % 2 ? 6 : 0; x < s; x += 12) {
      const grd = g.createRadialGradient(x, y, 0, x, y, 5);
      grd.addColorStop(0, 'rgba(0,0,0,0.13)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grd; g.beginPath(); g.arc(x, y, 5, 0, Math.PI * 2); g.fill();
    }
    // riga del colore del giocatore: così si vede girare
    g.fillStyle = ctx.me.color; g.fillRect(0, s * 0.46, s, s * 0.08);
  });
  ballTex.wrapS = THREE.RepeatWrapping;
  const ball = new THREE.Mesh(new THREE.SphereGeometry(BALL_R, 40, 28), new THREE.MeshStandardMaterial({ map: ballTex, roughness: 0.35 }));
  ball.castShadow = true;
  scene.add(ball);
  const aimGroup = new THREE.Group();
  const dotGeo = new THREE.SphereGeometry(0.055, 10, 8);
  const aimMat = new THREE.MeshBasicMaterial({ color: '#5cff7a' });
  const dots = Array.from({ length: 12 }, () => { const m = new THREE.Mesh(dotGeo, aimMat); aimGroup.add(m); return m; });
  const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.32, 16), aimMat);
  aimGroup.add(arrow);
  aimGroup.visible = false;
  scene.add(aimGroup);

  const others: PlayerInfo[] = ctx.players.filter((p) => p.uid !== ctx.me.uid);
  const ghosts = new Map<string, { live: Live; mesh: THREE.Mesh; label: HTMLElement }>();
  for (const p of others) {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(BALL_R, 20, 12), new THREE.MeshStandardMaterial({ color: p.color, transparent: true, opacity: 0.6 }));
    mesh.visible = false;
    scene.add(mesh);
    const label = h('span', { class: 'golf-label', style: { color: p.color } }, p.name);
    labels.append(label);
    ghosts.set(p.uid, { live: { h: -1, s: 0, tot: 0, x: 0, y: 0, z: 0, done: false }, mesh, label });
  }

  // coriandoli
  const CONF = 160;
  const confetti = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.09, 0.05), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), CONF);
  confetti.visible = false;
  confetti.frustumCulled = false;
  const confData = Array.from({ length: CONF }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Euler(), w: new THREE.Vector3() }));
  const palette = ['#ff4d4d', '#ffd23f', '#4dd2ff', '#7dff6a', '#ff7ae0', '#ffffff'].map((c) => new THREE.Color(c));
  for (let i = 0; i < CONF; i++) confetti.setColorAt(i, palette[i % palette.length]);
  scene.add(confetti);
  let confT = 99;
  function burst(at: THREE.Vector3) {
    confT = 0;
    confetti.visible = true;
    const r = Math.random;
    for (const c of confData) {
      c.p.copy(at).add(new THREE.Vector3(0, 0.2, 0));
      const a = r() * Math.PI * 2, s = 2 + r() * 3.5;
      c.v.set(Math.cos(a) * s * 0.5, 4 + r() * 4, Math.sin(a) * s * 0.5);
      c.r.set(r() * 6, r() * 6, r() * 6);
      c.w.set(r() * 12 - 6, r() * 12 - 6, r() * 12 - 6);
    }
  }
  const dummy = new THREE.Object3D();
  function updateConfetti(dt: number) {
    if (confT > 3) { confetti.visible = false; return; }
    confT += dt;
    confData.forEach((c, i) => {
      c.v.y -= 9 * dt; c.v.multiplyScalar(1 - 1.6 * dt);
      c.p.addScaledVector(c.v, dt);
      c.r.x += c.w.x * dt; c.r.y += c.w.y * dt; c.r.z += c.w.z * dt;
      dummy.position.copy(c.p); dummy.rotation.copy(c.r); dummy.updateMatrix();
      confetti.setMatrixAt(i, dummy.matrix);
    });
    confetti.instanceMatrix.needsUpdate = true;
  }

  // scintille: fuoco, portali, trampolini, scia
  const SN = 500;
  const sGeo = new THREE.BufferGeometry();
  const sPos = new Float32Array(SN * 3), sCol = new Float32Array(SN * 3);
  sGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
  sGeo.setAttribute('color', new THREE.BufferAttribute(sCol, 3));
  const sparks = new THREE.Points(sGeo, new THREE.PointsMaterial({ size: 0.09, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  sparks.frustumCulled = false;
  scene.add(sparks);
  const sData = Array.from({ length: SN }, () => ({ l: 0, vx: 0, vy: 0, vz: 0, up: 0 }));
  let sNext = 0;
  const FIRE = [new THREE.Color('#ffd23f'), new THREE.Color('#ff7a1a'), new THREE.Color('#ff3b1a')];
  const PINK = new THREE.Color('#ff6fc0');
  const TRAIL = new THREE.Color('#bfe6ff');
  function spark(at: THREE.Vector3, c: THREE.Color, spread = 2, up = 0) {
    const i = sNext++ % SN;
    sPos.set([at.x, at.y, at.z], i * 3); sCol.set([c.r, c.g, c.b], i * 3);
    sData[i] = { l: 0.5 + Math.random() * 0.5, vx: (Math.random() - 0.5) * spread, vy: up ? up * (0.5 + Math.random()) : Math.random() * spread, vz: (Math.random() - 0.5) * spread, up };
  }
  function updateSparks(dt: number) {
    for (let i = 0; i < SN; i++) {
      const d = sData[i];
      if (d.l <= 0) { sPos[i * 3 + 1] = -99; continue; }
      d.l -= dt; if (!d.up) d.vy -= 6 * dt;
      sPos[i * 3] += d.vx * dt; sPos[i * 3 + 1] += d.vy * dt; sPos[i * 3 + 2] += d.vz * dt;
      sCol[i * 3] *= 0.985; sCol[i * 3 + 1] *= 0.975; sCol[i * 3 + 2] *= 0.97;
    }
    (sGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (sGeo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
  }

  // ---- stato della partita ----
  let holeI = 0;
  let world!: World;
  let holeGroup: THREE.Group | null = null;
  let animated: { mesh: THREE.Object3D; pose: { c: THREE.Vector3; q: THREE.Quaternion } }[] = [];
  let bumperMeshes = new Map<number, { mesh: THREE.Object3D; mat: THREE.MeshStandardMaterial; t: number }>();
  let scrollers: { tex: THREE.Texture; speed: number }[] = [];
  let lavas: { tex: THREE.Texture; grp: THREE.Group; w: number; d: number }[] = [];
  let jumpPads: { mesh: THREE.Mesh; t: number; x: number; z: number }[] = [];
  let flameObjs: { p: FlamePiece; fire: THREE.Group; glow: THREE.MeshStandardMaterial }[] = [];
  let portalObjs: { p: PortalPiece; discs: THREE.Mesh[]; rings: THREE.Mesh[] }[] = [];
  let flag: THREE.Mesh | null = null;
  let water: THREE.Mesh | null = null;
  let strokes = 0;
  const cards: number[] = [];
  const last = new THREE.Vector3();
  let phase: 'intro' | 'play' | 'roll' | 'out' | 'sunk' | 'over' = 'intro';
  let phaseT = 0;
  let finished = false;
  let bounds = new THREE.Box3();
  const hole = () => course[holeI];
  const cap = () => hole().par + 4;
  const total = () => cards.reduce((a, b) => a + b, 0);
  const parSoFar = () => course.slice(0, cards.length).reduce((a, c) => a + c.par, 0);

  function disposeGroup(g: THREE.Object3D) {
    g.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mat = m.material as THREE.Material | undefined;
      if (mat && !Array.isArray(mat) && (mat as THREE.MeshBasicMaterial).map?.userData?.clone) (mat as THREE.MeshBasicMaterial).map!.dispose();
    });
  }

  function buildHole(def: HoleDef) {
    if (holeGroup) { scene.remove(holeGroup); disposeGroup(holeGroup); }
    const g = new THREE.Group();
    animated = []; bumperMeshes = new Map(); scrollers = []; lavas = []; jumpPads = []; flameObjs = []; portalObjs = [];
    world = new World(def);
    const colliderById = new Map(world.colliders.map((c) => [c.id, c]));
    bounds = new THREE.Box3();

    def.pieces.forEach((p, id) => {
      if (p.type === 'box') {
        const mesh = boxMesh(p, M);
        const col = colliderById.get(id);
        if (col) { mesh.position.copy(col.pose.c); mesh.quaternion.copy(col.pose.q); if (p.anim) animated.push({ mesh, pose: col.pose }); }
        g.add(mesh);
        if (p.mat === 'grass' || p.mat === 'wood') bounds.expandByObject(mesh);
      } else if (p.type === 'cyl') {
        const grp = new THREE.Group();
        const isB = p.mat === 'bumper';
        const mat = isB ? M.bumper.clone() : M.stone;
        const body = new THREE.Mesh(new THREE.CylinderGeometry(p.r, p.r * 1.05, p.hh * 2, 28), mat);
        body.castShadow = body.receiveShadow = true;
        grp.add(body);
        if (isB) {
          const ring = new THREE.Mesh(new THREE.TorusGeometry(p.r * 0.75, 0.05, 8, 28), M.bumperTop);
          ring.rotation.x = Math.PI / 2; ring.position.y = p.hh + 0.01;
          const cap2 = new THREE.Mesh(new THREE.CylinderGeometry(p.r * 0.45, p.r * 0.5, 0.06, 20), M.bumperTop);
          cap2.position.y = p.hh + 0.03;
          grp.add(ring, cap2);
          bumperMeshes.set(id, { mesh: grp, mat: mat as THREE.MeshStandardMaterial, t: 9 });
        }
        grp.position.set(...p.pos);
        g.add(grp);
      } else if (p.type === 'zone') {
        const zm = zoneMesh(p, M);
        if (zm.userData.scroll) scrollers.push(zm.userData.scroll);
        if (zm.userData.lava) lavas.push({ ...zm.userData.lava, grp: zm });
        if (zm.userData.jump) jumpPads.push({ mesh: zm.userData.jump, t: 9, x: (p.x1 + p.x2) / 2, z: (p.z1 + p.z2) / 2 });
        g.add(zm);
      } else if (p.type === 'flame') {
        // ugello di metallo + colonna di fuoco che si accende a tempo
        const grp = new THREE.Group();
        grp.position.set(...p.pos);
        const glow = new THREE.MeshStandardMaterial({ color: '#3b3b44', metalness: 0.7, roughness: 0.35, emissive: '#ff4400', emissiveIntensity: 0 });
        const base = new THREE.Mesh(new THREE.CylinderGeometry(p.r, p.r * 1.15, 0.16, 20), glow);
        base.position.y = 0.08; base.castShadow = true;
        const grate = new THREE.Mesh(new THREE.TorusGeometry(p.r * 0.7, 0.04, 6, 20), new THREE.MeshStandardMaterial({ color: '#ff7a00', emissive: '#ff5500', emissiveIntensity: 0.8 }));
        grate.rotation.x = Math.PI / 2; grate.position.y = 0.17;
        const fire = new THREE.Group();
        const outer = new THREE.Mesh(new THREE.ConeGeometry(p.r * 0.95, 2.2, 18, 1, true), new THREE.MeshBasicMaterial({ color: '#ff6a00', transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
        outer.position.y = 1.1;
        const inner = new THREE.Mesh(new THREE.ConeGeometry(p.r * 0.5, 1.5, 14, 1, true), new THREE.MeshBasicMaterial({ color: '#ffe680', transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
        inner.position.y = 0.75;
        fire.add(outer, inner);
        fire.position.y = 0.16;
        const light = new THREE.PointLight('#ff6a00', 0, 4);
        light.position.y = 1;
        fire.add(light);
        grp.add(base, grate, fire);
        g.add(grp);
        flameObjs.push({ p, fire, glow });
      } else if (p.type === 'portal') {
        const discs: THREE.Mesh[] = [], rings: THREE.Mesh[] = [];
        const swirl = canvasTex(128, (gg, ss) => {
          const grd = gg.createRadialGradient(ss / 2, ss / 2, 2, ss / 2, ss / 2, ss / 2);
          grd.addColorStop(0, '#ffffff'); grd.addColorStop(0.35, p.color); grd.addColorStop(1, 'rgba(0,0,0,0)');
          gg.fillStyle = grd; gg.fillRect(0, 0, ss, ss);
          gg.strokeStyle = 'rgba(255,255,255,0.7)'; gg.lineWidth = 4;
          for (let k = 0; k < 4; k++) { gg.beginPath(); for (let a = 0; a < 6; a += 0.1) { const r = a * 9; gg.lineTo(ss / 2 + Math.cos(a + (k * Math.PI) / 2) * r, ss / 2 + Math.sin(a + (k * Math.PI) / 2) * r); } gg.stroke(); }
        });
        for (const at of [p.a, p.b]) {
          const disc = new THREE.Mesh(new THREE.CircleGeometry(p.r + 0.12, 40), new THREE.MeshBasicMaterial({ map: swirl, transparent: true, depthWrite: false }));
          disc.rotation.x = -Math.PI / 2; disc.position.set(at[0], at[1] + 0.012, at[2]);
          const ring = new THREE.Mesh(new THREE.TorusGeometry(p.r + 0.18, 0.05, 10, 40), new THREE.MeshStandardMaterial({ color: p.color, emissive: p.color, emissiveIntensity: 1.2 }));
          ring.rotation.x = Math.PI / 2; ring.position.set(at[0], at[1] + 0.06, at[2]);
          const halo = new THREE.Mesh(new THREE.TorusGeometry(p.r + 0.3, 0.025, 8, 40), new THREE.MeshBasicMaterial({ color: p.color, transparent: true, opacity: 0.6 }));
          halo.position.set(at[0], at[1] + 0.55, at[2]);
          g.add(disc, ring, halo);
          discs.push(disc); rings.push(halo);
        }
        portalObjs.push({ p, discs, rings });
      } else if (p.type === 'deco') {
        if (p.kind === 'roof') {
          const roof = new THREE.Mesh(new THREE.ConeGeometry(p.size, 1.4, 4), M.roof);
          roof.rotation.y = Math.PI / 4;
          roof.position.set(p.pos[0], p.pos[1] + 0.7, p.pos[2]);
          roof.castShadow = true;
          g.add(roof);
        } else {
          const hub = new THREE.Mesh(new THREE.CylinderGeometry(p.size, p.size, 0.2, 16), M.rail);
          hub.rotation.x = Math.PI / 2;
          hub.position.set(...p.pos);
          g.add(hub);
        }
      }
    });

    // buca, bandiera e partenza
    const [cx, cy, cz] = def.cup;
    const hole3 = new THREE.Mesh(new THREE.CircleGeometry(CUP_R, 40), new THREE.MeshBasicMaterial({ color: '#0b0b0b' }));
    hole3.rotation.x = -Math.PI / 2; hole3.position.set(cx, cy + 0.006, cz);
    const rim = new THREE.Mesh(new THREE.RingGeometry(CUP_R, CUP_R + 0.05, 40), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
    rim.rotation.x = -Math.PI / 2; rim.position.set(cx, cy + 0.007, cz);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 1.7, 8), new THREE.MeshStandardMaterial({ color: '#f2f2f2', metalness: 0.4, roughness: 0.3 }));
    pole.position.set(cx, cy + 0.85, cz); pole.castShadow = true;
    flag = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.4, 10, 4), new THREE.MeshStandardMaterial({ color: '#ff3355', side: THREE.DoubleSide, roughness: 0.6 }));
    flag.position.set(cx + 0.31, cy + 1.48, cz); flag.castShadow = true;
    flag.userData.base = (flag.geometry.attributes.position.array as Float32Array).slice();
    const tee = new THREE.Mesh(new THREE.RingGeometry(0.22, 0.3, 32), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.5 }));
    tee.rotation.x = -Math.PI / 2; tee.position.set(def.tee[0], def.tee[1] + 0.006, def.tee[2]);
    g.add(hole3, rim, pole, flag, tee);

    // ambiente: acqua o prato con alberi
    if (water) { scene.remove(water); water = null; }
    const size = bounds.getSize(new THREE.Vector3());
    const center = bounds.getCenter(new THREE.Vector3());
    if (def.water) {
      const wg = new THREE.PlaneGeometry(120, 120, 48, 48);
      water = new THREE.Mesh(wg, new THREE.MeshStandardMaterial({ color: '#1f8fe0', roughness: 0.15, metalness: 0.2, transparent: true, opacity: 0.92 }));
      water.rotation.x = -Math.PI / 2; water.position.set(center.x, -0.55, center.z);
      water.userData.base = (wg.attributes.position.array as Float32Array).slice();
      water.receiveShadow = true;
      scene.add(water);
    } else {
      const ground = new THREE.Mesh(new THREE.CircleGeometry(60, 48), new THREE.MeshStandardMaterial({ color: '#5a9a45', roughness: 1 }));
      ground.rotation.x = -Math.PI / 2; ground.position.set(center.x, -0.6, center.z);
      ground.receiveShadow = true;
      g.add(ground);
      const r = mulberry32(holeI * 977 + 13);
      const trunk = new THREE.MeshStandardMaterial({ color: '#7a4b2a' });
      const leaves = [new THREE.MeshStandardMaterial({ color: '#2f8f3a', flatShading: true }), new THREE.MeshStandardMaterial({ color: '#3fa84a', flatShading: true })];
      for (let i = 0; i < 22; i++) {
        const a = r() * Math.PI * 2;
        const rad = Math.max(size.x, size.z) / 2 + 4 + r() * 10;
        const x = center.x + Math.cos(a) * rad, z = center.z + Math.sin(a) * rad;
        const s = 0.8 + r() * 0.9;
        const t = new THREE.Mesh(new THREE.CylinderGeometry(0.12 * s, 0.16 * s, 0.9 * s, 6), trunk);
        t.position.set(x, -0.6 + 0.45 * s, z);
        const c = new THREE.Mesh(new THREE.ConeGeometry(0.8 * s, 2 * s, 7), leaves[i % 2]);
        c.position.set(x, -0.6 + 0.9 * s + s, z);
        t.castShadow = c.castShadow = true;
        g.add(t, c);
      }
    }
    sun.position.set(center.x + 8, 16, center.z + 6);
    sun.target.position.copy(center);
    const ext = Math.max(size.x, size.z) / 2 + 2;
    sun.shadow.camera.left = sun.shadow.camera.bottom = -ext;
    sun.shadow.camera.right = sun.shadow.camera.top = ext;
    sun.shadow.camera.updateProjectionMatrix();

    holeGroup = g;
    scene.add(g);
  }

  function loadHole(i: number) {
    holeI = i;
    buildHole(course[i]);
    strokes = 0;
    last.copy(world.pos);
    camYaw = defaultYaw(); manualYaw = false; overview = false;
    snapCam = true;
    setPhase('intro');
    showBanner(`Buca ${i + 1} di ${course.length}`, `${hole().name} · Par ${hole().par}`);
    updateHud(); publish();
  }

  function setPhase(p: typeof phase) { phase = p; phaseT = 0; }
  function showBanner(big: string, small = '') {
    banner.replaceChildren(h('b', {}, big), h('span', {}, small));
    banner.classList.remove('hidden');
    banner.style.animation = 'none'; void banner.offsetWidth; banner.style.animation = '';
  }
  const hideBanner = () => banner.classList.add('hidden');

  function updateHud() {
    const d = total() - parSoFar();
    hud.replaceChildren(
      h('span', {}, h('b', {}, `Buca ${Math.min(holeI + 1, course.length)}/${course.length}`), ` · Par ${hole().par}`),
      h('span', {}, `Colpi ${strokes}`),
      h('span', {}, `Totale ${total()}${cards.length ? ` (${diffTxt(d)})` : ''}`),
    );
  }

  function publish() {
    const p = world.pos;
    ctx.publish({ h: holeI, s: strokes, tot: total(), x: +p.x.toFixed(2), y: +p.y.toFixed(2), z: +p.z.toFixed(2), done: finished } satisfies Live);
  }

  function handle(ev: Event) {
    if (ev.type === 'sink') {
      setPhase('sunk');
      cards.push(strokes);
      sfx.sink();
      burst(world.pos);
      showBanner(verdict(strokes, hole().par), `${strokes} colpi · par ${hole().par}`);
      updateHud(); publish();
    } else if (ev.type === 'out') {
      strokes++;
      setPhase('out');
      if (ev.cause === 'lava' || ev.cause === 'fire') {
        sfx.burn();
        for (let k = 0; k < 40; k++) spark(world.pos, FIRE[k % 3], 3.5);
        showBanner(ev.cause === 'lava' ? 'Nella lava! 🌋' : 'Bruciato! 🔥', '+1 colpo');
      } else {
        sfx.splash(ev.water);
        showBanner(ev.water ? 'Splash! 💦' : 'Fuori campo!', '+1 colpo');
      }
      updateHud();
    } else if (ev.type === 'stop') {
      if (strokes >= cap()) return endByCap();
      setPhase('play');
      if (!manualYaw) camYawTarget = defaultYaw();
      publish();
    } else if (ev.type === 'bump') {
      const b = bumperMeshes.get(ev.id);
      if (b) b.t = 0;
      sfx.bump();
    } else if (ev.type === 'hit') sfx.hit(ev.speed);
    else if (ev.type === 'jump') {
      sfx.jump();
      for (const j of jumpPads) if (Math.hypot(j.x - world.pos.x, j.z - world.pos.z) < 2) j.t = 0;
      for (let k = 0; k < 18; k++) spark(world.pos, PINK, 2.5);
    } else if (ev.type === 'portal') {
      sfx.portal();
      const c = new THREE.Color(ev.color);
      for (let k = 0; k < 30; k++) spark(world.pos, c, 2.5);
      snapCam = true;
    }
  }

  function endByCap() {
    setPhase('sunk');
    cards.push(strokes);
    showBanner('Limite di colpi', `${strokes} colpi · par ${hole().par}`);
    updateHud(); publish();
  }

  function nextHole() {
    if (holeI + 1 < course.length) return loadHole(holeI + 1);
    setPhase('over');
    finished = true;
    const tot = total();
    showBanner(`${tot} colpi`, `${diffTxt(tot - totalPar)} rispetto al par ${totalPar}`);
    publish();
    ctx.finish({ score: tot, label: `${tot} colpi (${diffTxt(tot - totalPar)})`, lb: { variant: `${course.length} buche`, kind: 'best', better: 'lower', unit: 'colpi' } });
  }

  function tickPhases(dt: number) {
    phaseT += dt;
    if (phase === 'intro' && phaseT > 1.4) { hideBanner(); setPhase('play'); }
    else if (phase === 'out' && phaseT > 1.2) {
      hideBanner();
      world.placeAt(last.x, last.y, last.z);
      snapCam = true;
      if (strokes >= cap()) return endByCap();
      setPhase('play'); publish();
    } else if (phase === 'sunk' && phaseT > 2) { hideBanner(); nextHole(); }
    else if (phase === 'roll') publish();
  }

  function physics(dt: number) {
    const evs: Event[] = [];
    acc += dt;
    while (acc >= STEP) {
      acc -= STEP;
      if (phase === 'roll') world.step(evs);
      else {
        world.advanceTime(STEP);
        // un ostacolo può spingere la pallina ferma
        if (phase === 'play') { world.step(evs); if (world.rolling) setPhase('roll'); }
      }
      if (evs.length) { for (const e of evs.splice(0)) handle(e); }
    }
  }
  let acc = 0;

  // ---- telecamera ----
  let camYaw = 0, camYawTarget = 0, manualYaw = false, overview = false, snapCam = true;
  const camPos = new THREE.Vector3();
  const camLook = new THREE.Vector3();
  function defaultYaw() {
    const p = world.pos, c = hole().cup;
    return Math.atan2(p.x - c[0], p.z - c[2]);
  }
  function rotateCam(dir: number) { manualYaw = true; overview = false; camYawTarget += (dir * Math.PI) / 6; }
  function updateCamera(dt: number) {
    const portrait = cssH > cssW;
    const dist = portrait ? 6.2 : 5.2, height = portrait ? 3.7 : 2.8;
    // mentre rotola la telecamera si mette dietro alla direzione della pallina
    const v = world.vel, hs = Math.hypot(v.x, v.z);
    if (phase === 'roll' && !overview && hs > 1.2) camYawTarget = Math.atan2(-v.x, -v.z);
    let yawDiff = camYawTarget - camYaw;
    yawDiff = Math.atan2(Math.sin(yawDiff), Math.cos(yawDiff));
    camYaw += yawDiff * Math.min(1, dt * (phase === 'roll' ? 2.2 + Math.min(3, hs * 0.25) : 5));
    const p = ball.position;
    const want = new THREE.Vector3(), look = new THREE.Vector3();
    if (overview) {
      const c = bounds.getCenter(new THREE.Vector3()), s = bounds.getSize(new THREE.Vector3());
      const span = Math.max(s.x, s.z * (portrait ? 0.75 : 1.4));
      want.set(c.x + Math.sin(camYaw) * span * 0.2, span * (portrait ? 1.35 : 1.0) + 3, c.z + Math.cos(camYaw) * span * 0.2);
      look.copy(c);
    } else {
      want.set(p.x + Math.sin(camYaw) * dist, p.y + height, p.z + Math.cos(camYaw) * dist);
      look.set(p.x - Math.sin(camYaw) * 1.2, p.y + 0.15, p.z - Math.cos(camYaw) * 1.2);
    }
    // segue da vicino: la pallina resta al centro dello schermo (niente deformazioni ai bordi)
    if (camLook.distanceTo(look) > 6) snapCam = true;
    const k = snapCam ? 1 : 1 - Math.exp(-dt * 8);
    const kl = snapCam ? 1 : 1 - Math.exp(-dt * 16);
    snapCam = false;
    camPos.lerp(want, k); camLook.lerp(look, kl);
    camera.position.copy(camPos);
    camera.lookAt(camLook);
  }

  // ---- mira (trascina all'indietro ovunque e rilascia) ----
  let aiming = false;
  let sx0 = 0, sy0 = 0, sx1 = 0, sy1 = 0;
  function aim() {
    const px = sx0 - sx1, py = sy0 - sy1;
    const len = Math.hypot(px, py);
    const power = Math.min(1, len / (Math.min(cssW, cssH) * 0.36));
    // avanti = direzione in cui guarda la telecamera, proiettata sul prato
    const fwd = new THREE.Vector3();
    camera.getWorldDirection(fwd);
    fwd.y = 0; fwd.normalize();
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const dir = right.multiplyScalar(px).add(fwd.multiplyScalar(-py));
    if (dir.lengthSq() > 0) dir.normalize();
    return { power, dir };
  }
  const onDown = (e: PointerEvent) => {
    sfx.unlock();
    if (phase !== 'play') return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    aiming = true;
    sx0 = sx1 = e.clientX; sy0 = sy1 = e.clientY;
  };
  const onMove = (e: PointerEvent) => { if (aiming) { sx1 = e.clientX; sy1 = e.clientY; } };
  const onUp = () => {
    if (!aiming) return;
    aiming = false;
    aimGroup.visible = false;
    powerBar.classList.add('hidden');
    const { power, dir } = aim();
    if (phase !== 'play' || power < 0.05) return;
    last.copy(world.pos);
    world.shoot(dir.x, dir.z, power);
    strokes++;
    manualYaw = false;
    sfx.putt(power);
    setPhase('roll');
    updateHud();
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', () => { aiming = false; aimGroup.visible = false; powerBar.classList.add('hidden'); });

  function updateAim() {
    if (!aiming || phase !== 'play') { aimGroup.visible = false; return; }
    const { power, dir } = aim();
    if (power < 0.05) { aimGroup.visible = false; powerBar.classList.add('hidden'); return; }
    aimGroup.visible = true;
    powerBar.classList.remove('hidden');
    const color = new THREE.Color().setHSL((1 - power) * 0.33, 0.95, 0.55);
    aimMat.color.copy(color);
    (powerBar.firstChild as HTMLElement).style.width = `${Math.round(power * 100)}%`;
    (powerBar.firstChild as HTMLElement).style.background = `#${color.getHexString()}`;
    const len = 0.5 + power * 4.5;
    const p = world.pos;
    dots.forEach((d, i) => {
      const t = ((i + 1) / dots.length) * len;
      d.position.set(p.x + dir.x * t, p.y, p.z + dir.z * t);
      d.scale.setScalar(1 - i * 0.04);
    });
    arrow.position.set(p.x + dir.x * (len + 0.2), p.y, p.z + dir.z * (len + 0.2));
    arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  }

  // ---- giocatori fantasma ----
  const stopPeers = ctx.onPeers((states) => {
    for (const p of others) {
      const s = states[p.uid] as Live | undefined;
      const gh = ghosts.get(p.uid)!;
      if (!s || typeof s.h !== 'number' || typeof s.x !== 'number' || typeof s.z !== 'number') continue;
      if (gh.live.h !== s.h) gh.mesh.position.set(s.x, s.y ?? 0.2, s.z);
      gh.live = s;
    }
    peersBox.replaceChildren(...others.map((p) => {
      const s = ghosts.get(p.uid)!.live;
      const txt = s.h < 0 ? 'in attesa' : s.done ? `finito · ${s.tot} colpi` : `buca ${s.h + 1} · ${s.tot + s.s} colpi`;
      return h('span', { class: 'golf-peer' }, h('i', { style: { background: p.color } }), `${p.name} `, h('small', {}, txt));
    }));
  });
  const proj = new THREE.Vector3();
  function updateGhosts() {
    for (const [, gh] of ghosts) {
      const show = gh.live.h === holeI && !gh.live.done && phase !== 'over';
      gh.mesh.visible = show;
      gh.label.style.display = show ? '' : 'none';
      if (!show) continue;
      gh.mesh.position.lerp(proj.set(gh.live.x, gh.live.y, gh.live.z), 0.2);
      proj.copy(gh.mesh.position).add(new THREE.Vector3(0, 0.38, 0)).project(camera);
      if (proj.z > 1) { gh.label.style.display = 'none'; continue; }
      gh.label.style.transform = `translate(${((proj.x + 1) / 2) * cssW}px, ${((1 - proj.y) / 2) * cssH}px) translate(-50%, -100%)`;
    }
  }

  // ---- dimensioni ----
  let cssW = 1, cssH = 1;
  function layout() {
    const r = wrap.getBoundingClientRect();
    cssW = Math.max(1, r.width); cssH = Math.max(1, r.height);
    renderer.setSize(cssW, cssH, false);
    camera.aspect = cssW / cssH;
    camera.fov = cssH > cssW ? 56 : 47;
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(layout);
  ro.observe(wrap);
  layout();

  // ---- animazioni varie ----
  function animate(dt: number, now: number) {
    for (const a of animated) { a.mesh.position.copy(a.pose.c); a.mesh.quaternion.copy(a.pose.q); }
    for (const [, b] of bumperMeshes) {
      b.t += dt;
      const k = Math.max(0, 1 - b.t * 4);
      b.mesh.scale.set(1 + k * 0.18, 1 - k * 0.1, 1 + k * 0.18);
      b.mat.emissiveIntensity = k * 1.2;
    }
    for (const sc of scrollers) sc.tex.offset.y = (sc.tex.offset.y - dt * sc.speed) % 1;
    for (const l of lavas) {
      l.tex.offset.x = Math.sin(now / 2200) * 0.15; l.tex.offset.y = (l.tex.offset.y + dt * 0.05) % 1;
      if (Math.random() < dt * l.w * l.d * 0.6) {
        const p0 = new THREE.Vector3(l.grp.position.x + (Math.random() - 0.5) * l.w, l.grp.position.y + 0.05, l.grp.position.z + (Math.random() - 0.5) * l.d);
        spark(p0, FIRE[Math.floor(Math.random() * 3)], 0.6, 1.6);
      }
    }
    for (const j of jumpPads) { j.t += dt; const k = Math.max(0, 1 - j.t * 5); j.mesh.scale.set(1, 1 + k * 4, 1); }
    for (const f of flameObjs) {
      const on = flameOn(f.p, world.t);
      const warn = !on && flameOn(f.p, world.t + 0.45);
      f.fire.visible = true;
      const flick = 0.85 + Math.sin(now / 45 + f.p.pos[0]) * 0.1 + Math.random() * 0.1;
      f.fire.scale.set(on ? 1 : 0.18, on ? flick : 0.12, on ? 1 : 0.18);
      (f.fire.children[2] as THREE.PointLight).intensity = on ? 3 : 0.3;
      f.glow.emissiveIntensity = warn ? 0.6 + Math.sin(now / 50) * 0.4 : on ? 0.8 : 0.1;
      if (on && Math.random() < dt * 40) spark(new THREE.Vector3(f.p.pos[0], f.p.pos[1] + 0.4 + Math.random() * 1.6, f.p.pos[2]), FIRE[Math.floor(Math.random() * 3)], 1.2, 1.2);
    }
    for (const pt of portalObjs) {
      pt.discs.forEach((d) => { d.rotation.z += dt * 3; });
      pt.rings.forEach((r, i) => { r.position.y = pt.p[i ? 'b' : 'a'][1] + 0.5 + Math.sin(now / 300 + i) * 0.12; r.rotation.x = Math.PI / 2 + Math.sin(now / 500) * 0.2; });
      if (Math.random() < dt * 8) { const at = Math.random() < 0.5 ? pt.p.a : pt.p.b; spark(new THREE.Vector3(at[0], at[1] + 0.05, at[2]), new THREE.Color(pt.p.color), 0.8, 1.4); }
    }
    // scia della pallina quando va forte
    const hs = Math.hypot(world.vel.x, world.vel.z);
    if (phase === 'roll' && hs > 4 && Math.random() < dt * hs * 4) spark(ball.position, hs > 9 ? FIRE[0] : TRAIL, 0.25, 0.5);
    updateSparks(dt);
    if (flag) {
      const pos = flag.geometry.attributes.position as THREE.BufferAttribute;
      const base = flag.userData.base as Float32Array;
      for (let i = 0; i < pos.count; i++) {
        const x = base[i * 3] + 0.31;
        pos.setZ(i, Math.sin(x * 7 - now * 0.006) * 0.06 * x);
      }
      pos.needsUpdate = true;
    }
    if (water) {
      const pos = (water.geometry as THREE.PlaneGeometry).attributes.position as THREE.BufferAttribute;
      const base = water.userData.base as Float32Array;
      for (let i = 0; i < pos.count; i++) {
        const x = base[i * 3], y = base[i * 3 + 1];
        pos.setZ(i, Math.sin(x * 0.6 + now * 0.0015) * 0.06 + Math.cos(y * 0.5 + now * 0.0012) * 0.06);
      }
      pos.needsUpdate = true;
    }
    // pallina: posizione e rotolamento
    const prev = ball.position.clone();
    ball.position.copy(world.pos);
    const mv = ball.position.clone().sub(prev);
    if (mv.lengthSq() > 1e-8) {
      const axis = new THREE.Vector3(mv.z, 0, -mv.x).normalize();
      ball.rotateOnWorldAxis(axis, mv.length() / BALL_R);
    }
    ball.visible = !(phase === 'sunk' && phaseT > 0.15) && phase !== 'over';
    if (phase === 'sunk' && phaseT < 0.15) ball.position.y -= phaseT * 2;
    updateConfetti(dt);
  }

  // ---- ciclo principale ----
  let raf = 0;
  let prevT = performance.now();
  function frame(now: number) {
    const dt = Math.min(0.1, (now - prevT) / 1000);
    prevT = now;
    physics(dt);
    tickPhases(dt);
    animate(dt, now);
    updateCamera(dt);
    updateAim();
    updateGhosts();
    renderer.render(scene, camera);
    raf = requestAnimationFrame(frame);
  }

  loadHole(0);
  camYawTarget = camYaw;
  raf = requestAnimationFrame(frame);

  // solo in sviluppo: per i test automatici
  if (import.meta.env.DEV) {
    (window as unknown as Record<string, unknown>).__golf = {
      state: () => ({ phase, holeI, strokes, cards: [...cards], pos: world.pos.toArray(), cup: hole().cup, name: hole().name, par: hole().par }),
      world: () => world,
      shoot: (dx: number, dz: number, power: number) => {
        if (phase !== 'play') return false;
        last.copy(world.pos); world.shoot(dx, dz, power); strokes++; setPhase('roll'); updateHud();
        return true;
      },
      sim: (sec: number) => {
        for (let i = 0; i < sec / STEP; i++) { physics(STEP); tickPhases(STEP); }
        animate(0, performance.now()); updateCamera(1); renderer.render(scene, camera);
      },
      /** prova un tiro senza farlo davvero: dove finisce la pallina? */
      probe: (dx: number, dz: number, power: number, maxSec = 8) => {
        const save = world.save();
        world.shoot(dx, dz, power);
        let res = 'timeout';
        for (let i = 0; i < maxSec / STEP; i++) {
          const ev = world.step([]);
          const end = ev.find((e) => e.type === 'sink' || e.type === 'out' || e.type === 'stop');
          if (end) { res = end.type; break; }
        }
        const out = { res, pos: world.pos.toArray() };
        world.load(save); world.rolling = false;
        return out;
      },
      lab: { World, HOLES, mirror },
      goto: (i: number) => { loadHole(i); tickPhases(2); },
      setCam: (yaw: number, ov: boolean) => { camYawTarget = camYaw = yaw; overview = ov; manualYaw = true; snapCam = true; },
    };
  }

  return {
    destroy() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      stopPeers();
      if (holeGroup) disposeGroup(holeGroup);
      renderer.dispose();
    },
  };
}
