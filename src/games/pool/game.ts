import * as THREE from 'three';
import type { GameContext, PlayerInfo } from '../types';
import { h } from '../../ui/dom';
import {
  L, W, HX, HY, R, POCKETS, RAILS, HEAD_X, STEP, Table, runShot, newGame, applyRules, applySolo, aimPreview, freeSpot, placeCue, groupOf,
  type Shot, type PoolState, type SimEvent,
} from './sim';

interface ShotMsg extends Shot { by: string; at: number }
interface LiveAim { dx: number; dy: number; p: number; cx: number; cy: number; t: number }

const BALL_COLORS: Record<number, string> = {
  1: '#f5c518', 2: '#1d4ed8', 3: '#dc2626', 4: '#6d28d9', 5: '#ea580c', 6: '#15803d', 7: '#7f1d1d', 8: '#111111',
  9: '#f5c518', 10: '#1d4ed8', 11: '#dc2626', 12: '#6d28d9', 13: '#ea580c', 14: '#15803d', 15: '#7f1d1d',
};

function ballTexture(id: number) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 128;
  const g = c.getContext('2d')!;
  if (id === 0) {
    g.fillStyle = '#f7f4ea'; g.fillRect(0, 0, 256, 128);
    g.fillStyle = '#d33'; for (const x of [64, 192]) { g.beginPath(); g.arc(x, 64, 5, 0, Math.PI * 2); g.fill(); }
  } else {
    const col = BALL_COLORS[id];
    if (id > 8) { g.fillStyle = '#f7f4ea'; g.fillRect(0, 0, 256, 128); g.fillStyle = col; g.fillRect(0, 34, 256, 60); }
    else { g.fillStyle = col; g.fillRect(0, 0, 256, 128); }
    for (const x of [64, 192]) {
      g.fillStyle = '#f7f4ea'; g.beginPath(); g.ellipse(x, 64, 22, 24, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#111'; g.font = 'bold 26px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(String(id), x, 66);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function woodTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#5a2e17'; g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 40; i++) {
    g.strokeStyle = `rgba(${30 + Math.random() * 40},${12 + Math.random() * 15},5,0.35)`;
    g.lineWidth = 1 + Math.random() * 2;
    const y = Math.random() * 128;
    g.beginPath(); g.moveTo(0, y); g.bezierCurveTo(40, y + 6, 90, y - 6, 128, y + 2); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function feltTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#1b7a4a'; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 6000; i++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '0,0,0' : '255,255,255'},0.035)`; g.fillRect(Math.random() * 256, Math.random() * 256, 1.5, 1.5); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(6, 3);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ------------------------------------------------------------------ suoni

class Clack {
  muted = false;
  private ac: AudioContext | null = null;
  unlock() { if (!this.ac) { try { this.ac = new AudioContext(); } catch { return; } } if (this.ac.state === 'suspended') void this.ac.resume(); }
  private hit(freq: number, vol: number, dur: number, type: OscillatorType = 'sine') {
    const ac = this.ac;
    if (!ac || this.muted || vol < 0.005) return;
    const t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(freq * 0.6, t + dur);
    g.gain.setValueAtTime(Math.min(0.5, vol), t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(ac.destination); o.start(t); o.stop(t + dur + 0.02);
  }
  ball(v: number) { this.hit(2400, v * 0.12, 0.05, 'triangle'); this.hit(1200, v * 0.06, 0.04); }
  rail(v: number) { this.hit(140, v * 0.12, 0.12); }
  pocket() { this.hit(300, 0.25, 0.25); this.hit(90, 0.3, 0.35); }
  cue(p: number) { this.hit(900, 0.1 + p * 0.25, 0.06, 'triangle'); }
}

// ------------------------------------------------------------------ gioco

export function runPool(ctx: GameContext, wrap: HTMLElement) {
  const solo = ctx.mode === 'solo' || !ctx.shared;
  const shared = ctx.shared;
  const meId = ctx.me.uid;
  const byId = new Map<string, PlayerInfo>(ctx.players.map((p) => [p.uid, p]));
  const nameOf = (u: string) => byId.get(u)?.name ?? '?';
  const turnMs = (Number(ctx.settings.turnTime) || 45) * 1000;
  const sfx = new Clack();

  // ---- DOM ----
  const canvas = h('canvas', { class: 'pool-canvas' }) as HTMLCanvasElement;
  const hudTop = h('div', { class: 'pool-hud' });
  const msgBox = h('div', { class: 'pool-msg' });
  const tray = h('div', { class: 'pool-tray' });
  const powerFill = h('i');
  const powerBar = h('div', { class: 'pool-power' }, h('div', { class: 'pool-power-track' }, powerFill), h('span', {}, 'TIRA ↓'));
  const spinDot = h('i');
  const spinPad = h('div', { class: 'pool-spin', title: 'Effetto: tocca in alto per andare avanti, in basso per tornare indietro' }, spinDot);
  const fineL = h('button', { class: 'pool-btn' }, '◀');
  const fineR = h('button', { class: 'pool-btn' }, '▶');
  const camBtn = h('button', { class: 'pool-btn', title: 'Cambia visuale' }, '🎥');
  const muteBtn = h('button', { class: 'pool-btn', title: 'Audio' }, '🔊');
  const controls = h('div', { class: 'pool-controls' }, spinPad, fineL, fineR, camBtn, muteBtn);
  const hint = h('div', { class: 'pool-hint hidden' });
  wrap.append(canvas, hudTop, msgBox, tray, powerBar, controls, hint);

  // ---- three.js ----
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0a0d14');
  const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 50);
  scene.add(new THREE.HemisphereLight('#cfd8ff', '#1a120c', 0.55));
  const lamp = new THREE.SpotLight('#fff3dd', 40, 6, Math.PI / 3.2, 0.55, 1.6);
  lamp.position.set(0, 2.2, 0);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(2048, 2048);
  lamp.shadow.bias = -0.0002;
  lamp.shadow.radius = 4;
  scene.add(lamp, lamp.target);
  const fill = new THREE.DirectionalLight('#9fb4ff', 0.35);
  fill.position.set(-2, 3, 2);
  scene.add(fill);

  // tavolo
  const tbl = new THREE.Group();
  scene.add(tbl);
  const P = (x: number, y: number, hgt = 0) => new THREE.Vector3(x, hgt, -y); // fisica → mondo
  const felt = new THREE.Mesh(new THREE.BoxGeometry(L + 0.12, 0.04, W + 0.12), new THREE.MeshStandardMaterial({ map: feltTexture(), roughness: 0.95 }));
  felt.position.y = -0.02; felt.receiveShadow = true;
  tbl.add(felt);
  const wood = new THREE.MeshStandardMaterial({ map: woodTexture(), roughness: 0.45, metalness: 0.05 });
  const cushionMat = new THREE.MeshStandardMaterial({ color: '#156b3f', roughness: 0.9 });
  for (const [ax, ay, bx, by] of RAILS) {
    const horiz = ay === by;
    const len = horiz ? Math.abs(bx - ax) : Math.abs(by - ay);
    const m = new THREE.Mesh(new THREE.BoxGeometry(horiz ? len : 0.05, 0.04, horiz ? 0.05 : len), cushionMat);
    const out = 0.025;
    m.position.copy(P((ax + bx) / 2 + (horiz ? 0 : Math.sign(ax) * out), (ay + by) / 2 + (horiz ? Math.sign(ay) * out : 0), 0.02));
    m.castShadow = m.receiveShadow = true;
    tbl.add(m);
  }
  // cornice di legno, interrotta alle buche centrali
  const FW = 0.12, FH = 0.065, ox = HX + 0.05 + FW / 2, oy = HY + 0.05 + FW / 2;
  const frameBox = (cx: number, cy: number, sx: number, sy: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, FH, sy), wood);
    m.position.copy(P(cx, cy, FH / 2 - 0.005)); m.castShadow = m.receiveShadow = true; tbl.add(m);
  };
  const half = (L + 0.1) / 2 - 0.07;
  for (const s of [-1, 1]) {
    frameBox(-half / 2 - 0.07, s * oy, half, FW); frameBox(half / 2 + 0.07, s * oy, half, FW);
    frameBox(s * ox, 0, FW, W + 0.1 - 0.06);
  }
  // buche
  const pocketMat = new THREE.MeshStandardMaterial({ color: '#070707', roughness: 1 });
  const rimMat = new THREE.MeshStandardMaterial({ color: '#2a2a2a', roughness: 0.4, metalness: 0.6 });
  for (const p of POCKETS) {
    const hole = new THREE.Mesh(new THREE.CylinderGeometry(p.r + 0.006, p.r + 0.006, 0.004, 32), pocketMat);
    hole.position.copy(P(p.x, p.y, 0.002));
    const rim = new THREE.Mesh(new THREE.TorusGeometry(p.r + 0.02, 0.012, 8, 32), rimMat);
    rim.rotation.x = Math.PI / 2; rim.position.copy(P(p.x * 1.01, p.y * 1.02, FH - 0.01));
    tbl.add(hole, rim);
  }
  // diamanti
  const dMat = new THREE.MeshStandardMaterial({ color: '#f4efe0', roughness: 0.3, metalness: 0.3 });
  for (let i = 1; i < 8; i++) if (i !== 4) for (const s of [-1, 1]) {
    const d = new THREE.Mesh(new THREE.SphereGeometry(0.008, 8, 6), dMat);
    d.position.copy(P(-HX + (i * L) / 8, s * (oy + 0.005), FH)); tbl.add(d);
  }
  for (let i = 1; i < 4; i++) for (const s of [-1, 1]) {
    const d = new THREE.Mesh(new THREE.SphereGeometry(0.008, 8, 6), dMat);
    d.position.copy(P(s * (ox + 0.005), -HY + (i * W) / 4, FH)); tbl.add(d);
  }
  // linea di battuta e mobile sotto
  const head = new THREE.Mesh(new THREE.PlaneGeometry(0.004, W), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.18 }));
  head.rotation.x = -Math.PI / 2; head.position.copy(P(HEAD_X, 0, 0.0015)); tbl.add(head);
  const body = new THREE.Mesh(new THREE.BoxGeometry(L + 0.42, 0.55, W + 0.42), new THREE.MeshStandardMaterial({ color: '#2c1609', roughness: 0.6 }));
  body.position.y = -0.31; tbl.add(body);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(8, 48), new THREE.MeshStandardMaterial({ color: '#2a1d2e', roughness: 1 }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = -0.6; floor.receiveShadow = true; scene.add(floor);

  // bilie
  const ballGeo = new THREE.SphereGeometry(R, 32, 20);
  const ballMeshes = new Map<number, THREE.Mesh>();
  for (let id = 0; id <= 15; id++) {
    const m = new THREE.Mesh(ballGeo, new THREE.MeshPhysicalMaterial({ map: ballTexture(id), roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.08 }));
    m.castShadow = true;
    m.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    scene.add(m);
    ballMeshes.set(id, m);
  }

  // stecca
  const cue = new THREE.Group();
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.0065, 0.014, 1.45, 16), new THREE.MeshStandardMaterial({ map: woodTexture(), color: '#e8c38f', roughness: 0.4 }));
  shaft.rotation.z = Math.PI / 2; shaft.position.x = -0.725;
  const butt = new THREE.Mesh(new THREE.CylinderGeometry(0.0142, 0.0152, 0.45, 16), new THREE.MeshStandardMaterial({ color: '#1b1b1b', roughness: 0.3, metalness: 0.2 }));
  butt.rotation.z = Math.PI / 2; butt.position.x = -1.25;
  const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.0062, 0.0065, 0.012, 16), new THREE.MeshStandardMaterial({ color: '#3b82f6', roughness: 0.6 }));
  tip.rotation.z = Math.PI / 2; tip.position.x = -0.006;
  cue.add(shaft, butt, tip);
  cue.traverse((o) => { (o as THREE.Mesh).castShadow = true; });
  scene.add(cue);

  // mirino
  const lineMat = new THREE.LineDashedMaterial({ color: '#ffffff', dashSize: 0.025, gapSize: 0.018, transparent: true, opacity: 0.85 });
  const mkLine = (mat: THREE.LineBasicMaterial | THREE.LineDashedMaterial) => { const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]); const l = new THREE.Line(g, mat); scene.add(l); return l; };
  const aimLine = mkLine(lineMat);
  const objLine = mkLine(new THREE.LineBasicMaterial({ color: '#ffd23f' }));
  const cueLine = mkLine(new THREE.LineBasicMaterial({ color: '#9ad7ff', transparent: true, opacity: 0.7 }));
  const ghost = new THREE.Mesh(new THREE.RingGeometry(R * 0.86, R, 32), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.8, side: THREE.DoubleSide }));
  ghost.rotation.x = -Math.PI / 2;
  scene.add(ghost);
  const setLine = (l: THREE.Line, a: THREE.Vector3, b: THREE.Vector3) => {
    const pos = l.geometry.attributes.position as THREE.BufferAttribute;
    pos.setXYZ(0, a.x, a.y, a.z); pos.setXYZ(1, b.x, b.y, b.z); pos.needsUpdate = true;
    l.geometry.computeBoundingSphere();
    if (l.material instanceof THREE.LineDashedMaterial) l.computeLineDistances();
  };

  // ---- stato ----
  let st: PoolState | null = null;
  let shots: Record<string, ShotMsg> = {};
  let anim: { n: number; table: Table; by: string } | null = null;
  let animatedUpTo = 0;
  let resolveTimer = 0;
  let aimAngle = 0; // direzione di tiro (radianti, nel piano del tavolo)
  let power = 0;
  let spin = 0;
  let placing = false;
  let cueX = HEAD_X, cueY = 0;
  let camMode: 'table' | 'cue' = 'table';
  let finished = false;
  let peerAim: LiveAim | null = null;
  const now = () => ctx.serverNow();
  const myTurn = () => !!st && !st.winner && st.turn === meId && !anim && !pendingShot();
  const pendingShot = () => !!st && !!shots[st.shot + 1];
  const display = new Map<number, { x: number; y: number; sink: number; gone: boolean }>();

  function syncDisplayFromState() {
    if (!st) return;
    const present = new Set(st.balls.map((b) => b[0]));
    for (let id = 0; id <= 15; id++) {
      const b = st.balls.find((x) => x[0] === id);
      const d = display.get(id);
      if (b) display.set(id, { x: b[1], y: b[2], sink: 0, gone: false });
      else if (!d || !d.gone) display.set(id, { x: d?.x ?? 0, y: d?.y ?? 0, sink: 1, gone: true });
      void present;
    }
    const c = st.balls.find((b) => b[0] === 0);
    if (c) { cueX = c[1]; cueY = c[2]; }
    if (st.turn === meId) aimAngle = defaultAim();
  }

  /** Direzione di partenza: verso la bilia lecita più vicina. */
  function defaultAim() {
    if (!st) return 0;
    const g = st.groups?.[meId];
    const legal = st.balls.filter(([id]) => id !== 0 && (solo || !g ? id !== 8 || st!.balls.length <= 2 : groupOf(id) === g || (id === 8 && !st!.balls.some(([x]) => groupOf(x) === g))));
    let best = legal[0], bd = Infinity;
    for (const b of legal) { const d = (b[1] - cueX) ** 2 + (b[2] - cueY) ** 2; if (d < bd) { bd = d; best = b; } }
    return best ? Math.atan2(best[2] - cueY, best[1] - cueX) : 0;
  }

  // ---- sincronizzazione ----
  let stopShared: (() => void) | null = null;
  let stopPeers: (() => void) | null = null;
  if (solo) {
    st = newGame([meId], ctx.seed, now());
    syncDisplayFromState();
  } else {
    const players = ctx.players.map((p) => p.uid);
    void shared!.claim('table', newGame(players, ctx.seed, now()));
    stopShared = shared!.on((data) => {
      const prevShot = st?.shot ?? -1;
      st = (data.table as PoolState) ?? null;
      shots = (data.shots as Record<string, ShotMsg>) ?? {};
      if (!st) return;
      const n = st.shot + 1;
      const s = shots[n];
      if (s && !anim && animatedUpTo < n) startAnim(n, s);
      if (!anim && st.shot !== prevShot) syncDisplayFromState();
      if (st.winner) endGame();
      renderHud();
    });
    stopPeers = ctx.onPeers((states) => {
      if (!st) return;
      const other = st.turn !== meId ? (states[st.turn] as LiveAim | undefined) : undefined;
      peerAim = other && typeof other.dx === 'number' ? other : null;
    });
  }

  function startAnim(n: number, s: ShotMsg) {
    if (!st) return;
    animatedUpTo = n;
    placing = false;
    const balls = placeCue(st.balls, s.cx, s.cy);
    const table = new Table(balls);
    table.shoot(s);
    anim = { n, table, by: s.by };
    sfx.cue(s.power);
    if (camMode === 'cue') camTransition = 1;
    // chi arriva prima scrive il risultato (di solito chi ha tirato), dopo la durata del tiro
    if (!solo) {
      const res = runShot(balls, s);
      const delay = Math.max(0, s.at + res.duration * 1000 + 400 - now());
      clearTimeout(resolveTimer);
      resolveTimer = window.setTimeout(() => {
        void shared!.update<PoolState>('table', (cur) => (cur && cur.shot === n - 1 ? applyRules(cur, s.by, res, nameOf, now()) : undefined));
      }, s.by === meId ? delay : delay + 1500);
    }
  }

  function shoot() {
    if (!st || !myTurn() || power < 0.02) return;
    const shot: Shot = { dx: Math.cos(aimAngle), dy: Math.sin(aimAngle), power, spin, cx: cueX, cy: cueY };
    // arrotondo per avere gli stessi numeri qui e su Firebase
    shot.dx = Math.round(shot.dx * 1e6) / 1e6; shot.dy = Math.round(shot.dy * 1e6) / 1e6;
    shot.power = Math.round(shot.power * 1e4) / 1e4; shot.cx = Math.round(shot.cx * 1e5) / 1e5; shot.cy = Math.round(shot.cy * 1e5) / 1e5;
    power = 0;
    if (solo) {
      const n = st.shot + 1;
      const msg: ShotMsg = { ...shot, by: meId, at: now() };
      shots[n] = msg;
      startAnim(n, msg);
    } else {
      void shared!.set(`shots/${st.shot + 1}`, { ...shot, by: meId, at: now() });
    }
  }

  function finishAnim() {
    if (!anim || !st) return;
    const a = anim;
    anim = null;
    if (solo) {
      const res = { balls: a.table.balls(), potted: a.table.potted, firstHit: a.table.firstHit, cuePotted: a.table.potted.includes(0), duration: a.table.t };
      st = applySolo(st, res, now());
      syncDisplayFromState();
      renderHud();
      if (st.winner) endGame();
      return;
    }
    // in stanza: aspetto il risultato ufficiale (arriva da Firebase); se c'è già, lo mostro
    if (st.shot >= a.n) syncDisplayFromState();
    const next = shots[st.shot + 1];
    if (next && animatedUpTo < st.shot + 1) startAnim(st.shot + 1, next);
  }

  function endGame() {
    if (finished || !st?.winner) return;
    finished = true;
    renderHud();
    setTimeout(() => {
      if (solo) {
        const n = (st!.shots ?? 0) + (st!.penalties ?? 0);
        ctx.finish({ score: n, label: `${n} tiri`, lb: { variant: 'pulisci il tavolo', kind: 'best', better: 'lower', unit: 'tiri' } });
      } else {
        const won = st!.winner === meId;
        ctx.finish({ score: won ? 0 : 1, label: won ? '🏆 Vittoria' : 'Sconfitta', lb: { variant: 'sfide 1 contro 1', kind: 'wins', win: won } });
      }
    }, 3500);
  }

  // tempo scaduto: il turno passa all'avversario con palla in mano
  const timeoutCheck = window.setInterval(() => {
    if (solo || !st || st.winner || anim || pendingShot()) return;
    if (now() > st.turnStart + turnMs + 2500) {
      const snap = st;
      const opp = snap.players.find((p) => p !== snap.turn) ?? snap.turn;
      void shared!.update<PoolState>('table', (cur) => (cur && cur.shot === snap.shot && cur.turn === snap.turn && cur.turnStart === snap.turnStart
        ? { ...cur, turn: opp, inHand: true, turnStart: now(), msg: `Tempo scaduto per ${nameOf(snap.turn)}: palla in mano a ${nameOf(opp)}` } : undefined));
    }
  }, 1000);

  // ---- HUD ----
  function renderHud() {
    if (!st) return;
    const s = st;
    if (solo) {
      hudTop.replaceChildren(h('div', { class: 'pool-chip on' }, h('b', {}, 'Tiri: '), String((s.shots ?? 0) + (s.penalties ?? 0)),
        s.penalties ? h('small', {}, ` (di cui ${s.penalties} di penalità)`) : null));
    } else {
      hudTop.replaceChildren(...s.players.map((u) => {
        const g = s.groups?.[u];
        const left = g ? s.balls.filter(([id]) => groupOf(id) === g).length : null;
        const timer = u === s.turn && !s.winner ? h('span', { class: 'pool-timer', 'data-timer': '1' }) : null;
        return h('div', { class: `pool-chip${u === s.turn && !s.winner ? ' on' : ''}${s.winner === u ? ' win' : ''}` },
          h('span', { class: 'dot', style: { background: byId.get(u)?.color ?? '#999' } }),
          h('b', {}, nameOf(u) + (u === meId ? ' (tu)' : '')),
          g ? h('small', {}, `${g === 'solids' ? 'piene' : 'rigate'} · ${left === 0 ? "tocca all'8" : `ne mancano ${left}`}`) : h('small', {}, 'tavolo aperto'),
          timer);
      }));
    }
    msgBox.textContent = s.winner ? (solo ? `Tavolo pulito in ${(s.shots ?? 0) + (s.penalties ?? 0)} tiri! 🎉` : s.msg) : s.msg;
    const potted = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].filter((id) => !s.balls.some((b) => b[0] === id));
    tray.replaceChildren(...potted.map((id) => h('i', { class: id > 8 ? 'stripe' : '', style: `--c:${BALL_COLORS[id]}` }, String(id))));
  }
  function updateLiveUi() {
    const mine = myTurn();
    powerBar.classList.toggle('off', !mine);
    controls.classList.toggle('off', !mine);
    powerFill.style.height = `${power * 100}%`;
    powerFill.style.background = `hsl(${120 - power * 120} 85% 50%)`;
    spinDot.style.top = `${50 - spin * 38}%`;
    const timerEl = hudTop.querySelector('[data-timer]') as HTMLElement | null;
    if (timerEl && st && !solo) {
      const left = Math.max(0, Math.ceil((st.turnStart + turnMs - now()) / 1000));
      timerEl.textContent = anim || pendingShot() ? '' : `${left}s`;
      timerEl.classList.toggle('low', left <= 10);
    }
    if (mine && st?.inHand) { hint.textContent = st.kitchen ? 'Trascina la bianca dietro la linea, poi mira' : 'Palla in mano: trascina la bianca dove vuoi'; hint.classList.remove('hidden'); }
    else if (mine && !st?.broke) { hint.classList.add('hidden'); }
    else hint.classList.add('hidden');
  }

  // ---- comandi ----
  const ray = new THREE.Raycaster();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -R);
  function tablePoint(e: PointerEvent): [number, number] | null {
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
    const p = new THREE.Vector3();
    if (!ray.ray.intersectPlane(plane, p)) return null;
    return [p.x, -p.z];
  }
  let dragging: 'aim' | 'place' | 'cam' | null = null;
  let lastX = 0;
  canvas.addEventListener('pointerdown', (e) => {
    sfx.unlock();
    if (!myTurn()) return;
    canvas.setPointerCapture(e.pointerId);
    const p = tablePoint(e);
    lastX = e.clientX;
    if (camMode === 'cue') { dragging = 'cam'; return; }
    if (!p) return;
    if (st!.inHand && (p[0] - cueX) ** 2 + (p[1] - cueY) ** 2 < (R * 4) ** 2) { dragging = 'place'; placing = true; return; }
    dragging = 'aim';
    aimAngle = Math.atan2(p[1] - cueY, p[0] - cueX);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging || !myTurn()) return;
    if (dragging === 'cam') { aimAngle -= (e.clientX - lastX) * 0.0035; lastX = e.clientX; return; }
    const p = tablePoint(e);
    if (!p) return;
    if (dragging === 'place') {
      if (freeSpot(st!.balls, p[0], p[1], st!.kitchen)) { cueX = p[0]; cueY = p[1]; }
    } else aimAngle = Math.atan2(p[1] - cueY, p[0] - cueX);
  });
  const endDrag = () => { dragging = null; };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  // barra della potenza: trascina giù, rilascia per tirare
  let powerDrag: { y: number } | null = null;
  powerBar.addEventListener('pointerdown', (e) => {
    sfx.unlock();
    if (!myTurn()) return;
    powerBar.setPointerCapture(e.pointerId);
    powerDrag = { y: e.clientY };
  });
  powerBar.addEventListener('pointermove', (e) => {
    if (!powerDrag) return;
    const hgt = powerBar.getBoundingClientRect().height;
    power = Math.max(0, Math.min(1, (e.clientY - powerDrag.y) / (hgt * 0.85)));
  });
  const releasePower = () => { if (!powerDrag) return; powerDrag = null; if (power >= 0.02) shoot(); else power = 0; };
  powerBar.addEventListener('pointerup', releasePower);
  powerBar.addEventListener('pointercancel', () => { powerDrag = null; power = 0; });

  const spinSet = (e: PointerEvent) => {
    const r = spinPad.getBoundingClientRect();
    spin = Math.max(-1, Math.min(1, -(((e.clientY - r.top) / r.height) * 2 - 1) * 1.25));
    if (Math.abs(spin) < 0.12) spin = 0;
  };
  spinPad.addEventListener('pointerdown', (e) => { spinPad.setPointerCapture(e.pointerId); spinSet(e); });
  spinPad.addEventListener('pointermove', (e) => { if (e.buttons) spinSet(e); });
  let fineTimer = 0;
  const fine = (d: number) => {
    const go = () => { aimAngle += d; fineTimer = window.setTimeout(go, 60); };
    return { down: () => { aimAngle += d; fineTimer = window.setTimeout(go, 350); }, up: () => clearTimeout(fineTimer) };
  };
  for (const [b, d] of [[fineL, 0.0025], [fineR, -0.0025]] as const) {
    const f = fine(d);
    b.addEventListener('pointerdown', f.down);
    b.addEventListener('pointerup', f.up);
    b.addEventListener('pointerleave', f.up);
  }
  camBtn.onclick = () => { camMode = camMode === 'table' ? 'cue' : 'table'; camTransition = 1; };
  muteBtn.onclick = () => { sfx.muted = !sfx.muted; muteBtn.textContent = sfx.muted ? '🔇' : '🔊'; };
  const onKey = (e: KeyboardEvent) => {
    if (!myTurn()) return;
    if (e.key === 'ArrowLeft') aimAngle += e.shiftKey ? 0.001 : 0.01;
    if (e.key === 'ArrowRight') aimAngle -= e.shiftKey ? 0.001 : 0.01;
  };
  window.addEventListener('keydown', onKey);

  // ---- telecamera ----
  let cssW = 1, cssH = 1;
  let camTransition = 1;
  const camPos = new THREE.Vector3(0, 3, 1), camLook = new THREE.Vector3();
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
    const portrait = cssH > cssW * 1.05;
    const want = new THREE.Vector3(), look = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    const useCue = camMode === 'cue' && myTurn();
    if (useCue) {
      const c = P(cueX, cueY, R);
      const dx = Math.cos(aimAngle), dy = Math.sin(aimAngle);
      want.copy(c).add(new THREE.Vector3(-dx * 0.75, 0.32, dy * 0.75));
      look.copy(c).add(new THREE.Vector3(dx * 0.9, -0.05, -dy * 0.9));
    } else {
      const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      const longSide = L + 0.5, shortSide = W + 0.5;
      // in verticale il tavolo va in lungo sullo schermo
      const spanW = portrait ? shortSide : longSide, spanH = portrait ? longSide : shortSide;
      const hgt = Math.max(spanH / 2 / tan, spanW / 2 / (tan * camera.aspect)) * 1.14;
      if (portrait) { want.set(-hgt * 0.22, hgt, 0); up.set(1, 0, 0); }
      else { want.set(0, hgt, hgt * 0.22); up.set(0, 0, -1); }
      look.set(0, 0, 0);
      if (!portrait) up.set(0, 1, 0);
    }
    const k = camTransition > 0.99 ? 1 : 1 - Math.exp(-dt * 6);
    camTransition = 0;
    camPos.lerp(want, k); camLook.lerp(look, k);
    camera.position.copy(camPos);
    camera.up.copy(portrait && !useCue ? up : new THREE.Vector3(0, 1, 0));
    camera.lookAt(camLook);
  }

  // ---- disegno ----
  function placeBalls(dt: number) {
    const positions = new Map<number, [number, number] | null>();
    if (anim) {
      const t = anim.table;
      for (let i = 0; i < t.id.length; i++) positions.set(t.id[i], t.alive[i] ? [t.x[i], t.y[i]] : null);
    }
    for (let id = 0; id <= 15; id++) {
      const m = ballMeshes.get(id)!;
      const d = display.get(id);
      let x: number, y: number, visible = true, drop = 0;
      if (anim && positions.has(id)) {
        const p = positions.get(id);
        if (p) { x = p[0]; y = p[1]; if (d) { d.x = x; d.y = y; d.gone = false; d.sink = 0; } }
        else { x = d?.x ?? 0; y = d?.y ?? 0; if (d) { d.gone = true; d.sink = Math.min(1, d.sink + dt * 3); drop = d.sink; } visible = (d?.sink ?? 1) < 1; }
      } else if (d) {
        if (id === 0 && placing) { x = cueX; y = cueY; } else if (id === 0 && !d.gone && myTurn()) { x = cueX; y = cueY; } else { x = d.x; y = d.y; }
        visible = !d.gone || d.sink < 1;
        if (d.gone && d.sink < 1) { d.sink = Math.min(1, d.sink + dt * 3); drop = d.sink; }
      } else { visible = false; x = 0; y = 0; }
      const prev = m.position.clone();
      m.position.copy(P(x!, y!, R - drop * 0.08));
      m.visible = visible;
      const mv = m.position.clone().sub(prev);
      mv.y = 0;
      const dist = mv.length();
      if (dist > 1e-6 && dist < 0.5) m.rotateOnWorldAxis(new THREE.Vector3(mv.z, 0, -mv.x).normalize(), dist / R);
    }
  }

  function drawAim(tm: number) {
    const mine = myTurn();
    let show = false, ang = aimAngle, pw = power, cx = cueX, cy = cueY;
    if (mine && st) show = true;
    else if (!anim && peerAim && st && !st.winner && now() - peerAim.t < 3000) {
      show = true; ang = Math.atan2(peerAim.dy, peerAim.dx); pw = peerAim.p; cx = peerAim.cx; cy = peerAim.cy;
      const m0 = ballMeshes.get(0)!; m0.position.copy(P(cx, cy, R));
    }
    cue.visible = show;
    for (const o of [aimLine, objLine, cueLine, ghost]) o.visible = show && !placing;
    if (!show || !st) return;
    const dx = Math.cos(ang), dy = Math.sin(ang);
    const c = P(cx, cy, R);
    // stecca dietro la bianca, tirata indietro in base alla potenza
    const pull = 0.02 + pw * 0.22 + (mine && pw === 0 ? Math.sin(tm / 300) * 0.004 : 0);
    cue.position.copy(c).add(new THREE.Vector3(-dx * pull, 0.004, dy * pull));
    cue.rotation.set(0, Math.atan2(dy, dx), 0);
    cue.rotateZ(-0.07);
    if (placing) return;
    const pv = aimPreview(st.balls.filter((b) => b[0] !== 0), cx, cy, dx, dy);
    setLine(aimLine, c, P(pv.end[0], pv.end[1], R));
    ghost.position.copy(P(pv.end[0], pv.end[1], 0.002));
    ghost.visible = !!pv.hit;
    objLine.visible = cueLine.visible = !!pv.hit;
    if (pv.hit && pv.obj && pv.objDir && pv.cueDir) {
      const len = 0.08 + 0.35 * Math.abs(pv.cut ?? 0);
      setLine(objLine, P(pv.obj[0], pv.obj[1], R), P(pv.obj[0] + pv.objDir[0] * len, pv.obj[1] + pv.objDir[1] * len, R));
      const cl = 0.25 * Math.sqrt(Math.max(0, 1 - (pv.cut ?? 0) ** 2));
      setLine(cueLine, P(pv.end[0], pv.end[1], R), P(pv.end[0] + pv.cueDir[0] * cl * 2, pv.end[1] + pv.cueDir[1] * cl * 2, R));
      // l'8 o una bilia avversaria in rosso
      const g = st.groups?.[meId];
      const bad = !solo && pv.hit !== undefined && ((g && groupOf(pv.hit) !== g && !(pv.hit === 8 && !st.balls.some(([x]) => groupOf(x) === g))) || (!g && pv.hit === 8 && st.broke));
      (ghost.material as THREE.MeshBasicMaterial).color.set(bad ? '#ff5555' : '#ffffff');
    }
  }

  // ---- ciclo ----
  let raf = 0, prevT = performance.now(), acc = 0, lastPub = 0;
  function tick(tm: number) {
    const dt = Math.min(0.1, (tm - prevT) / 1000);
    prevT = tm;
    if (anim) {
      acc += dt;
      const evs: SimEvent[] = [];
      while (acc >= STEP && anim) {
        acc -= STEP;
        anim.table.step(evs);
        if (!anim.table.moving()) { acc = 0; break; }
      }
      for (const e of evs) {
        if (e.type === 'ball') sfx.ball(e.v); else if (e.type === 'rail') sfx.rail(e.v); else sfx.pocket();
      }
      if (anim && !anim.table.moving()) finishAnim();
    } else acc = 0;
    placeBalls(dt);
    updateCamera(dt);
    drawAim(tm);
    updateLiveUi();
    if (!solo && myTurn() && tm - lastPub > 120) {
      lastPub = tm;
      ctx.publish({ dx: +Math.cos(aimAngle).toFixed(4), dy: +Math.sin(aimAngle).toFixed(4), p: +power.toFixed(2), cx: +cueX.toFixed(4), cy: +cueY.toFixed(4), t: now() } satisfies LiveAim);
    }
    renderer.render(scene, camera);
  }
  function frame(tm: number) { tick(tm); raf = requestAnimationFrame(frame); }
  raf = requestAnimationFrame(frame);
  renderHud();

  if (import.meta.env.DEV) {
    (window as unknown as Record<string, unknown>).__pool = {
      state: () => ({ st, anim: !!anim, myTurn: myTurn(), aimAngle, cue: [cueX, cueY] }),
      aim: (a: number) => { aimAngle = a; },
      shoot: (p: number, sp = 0) => { power = p; spin = sp; shoot(); },
      ff: () => { while (anim) { anim.table.step(); if (!anim.table.moving()) finishAnim(); } },
      tick: () => tick(performance.now()),
      cam: (m: 'table' | 'cue') => { camMode = m; camTransition = 1; },
      place: (x: number, y: number) => { if (st && freeSpot(st.balls, x, y, st.kitchen)) { cueX = x; cueY = y; return true; } return false; },
    };
  }

  return {
    destroy() {
      cancelAnimationFrame(raf);
      clearInterval(timeoutCheck);
      clearTimeout(resolveTimer);
      ro.disconnect();
      stopShared?.();
      stopPeers?.();
      window.removeEventListener('keydown', onKey);
      renderer.dispose();
    },
  };
}
