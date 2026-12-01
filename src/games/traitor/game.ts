import type { GameContext, PlayerInfo } from '../types';
import { h } from '../../ui/dom';
import {
  ROOMS, CORRIDORS, STATIONS, LIGHTS_PANEL, EMERGENCY, MAP_W, MAP_H, SPEED, VISION, VISION_IMPOSTOR, VISION_DARK,
  KILL_RANGE, REPORT_RANGE, USE_RANGE, INTRO_MS, RESULT_MS, TALLY_MS, SABOTAGE_MS, SABOTAGE_COOLDOWN_MS, EMERGENCY_COOLDOWN_MS, OFFLINE_MS,
  makeSetup, spawnPoint, moveWithWalls, deadSet, meetingActive, tally, taskProgress, checkWinner, mulberry32,
  type Shared, type LivePos, type Meeting, type Station,
} from './logic';
import { openTask } from './tasks';
import { Beeper } from './beeper';

type Phase = 'intro' | 'play' | 'meeting' | 'over';

// ------------------------------------------------------------------ disegno del robottino

function shade(hex: string, k: number) {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(v * k)));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}

/** Il nostro personaggio: un droide tondo con visiera, occhio luminoso e antenna. */
export function drawBot(g: CanvasRenderingContext2D, x: number, y: number, color: string, opt: { f?: number; moving?: boolean; t?: number; ghost?: boolean; dead?: boolean; s?: number } = {}) {
  const s = opt.s ?? 1, t = opt.t ?? 0, f = opt.f ?? 1;
  g.save();
  g.translate(x, y);
  g.scale(s, s);
  if (opt.ghost) g.globalAlpha = 0.45;
  if (opt.dead) {
    // droide rotto a terra: due metà e scintille
    g.rotate(-0.4);
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.beginPath(); g.ellipse(0, 14, 26, 8, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = color; g.strokeStyle = shade(color, 0.55); g.lineWidth = 3;
    g.beginPath(); g.arc(-4, 4, 18, Math.PI * 0.6, Math.PI * 1.6); g.closePath(); g.fill(); g.stroke();
    g.beginPath(); g.arc(8, 8, 15, Math.PI * 1.7, Math.PI * 0.5); g.closePath(); g.fill(); g.stroke();
    g.fillStyle = '#1b2233';
    g.fillRect(-14, -6, 14, 6);
    g.strokeStyle = '#ffdd55'; g.lineWidth = 2;
    const sp = Math.sin(t * 20) > 0;
    if (sp) { g.beginPath(); g.moveTo(2, -4); g.lineTo(8, -12); g.lineTo(5, -9); g.lineTo(12, -16); g.stroke(); }
    g.restore();
    return;
  }
  const bob = opt.moving ? Math.abs(Math.sin(t * 12)) * 3 : 0;
  // ombra
  g.fillStyle = 'rgba(0,0,0,0.35)';
  g.beginPath(); g.ellipse(0, 20, 18, 6, 0, 0, Math.PI * 2); g.fill();
  // piedini
  const step = opt.moving ? Math.sin(t * 12) * 4 : 0;
  g.fillStyle = shade(color, 0.5);
  g.beginPath(); g.roundRect(-14 + step, 12, 11, 8, 3); g.fill();
  g.beginPath(); g.roundRect(3 - step, 12, 11, 8, 3); g.fill();
  g.translate(0, -bob);
  // antenna
  g.strokeStyle = shade(color, 0.6); g.lineWidth = 3;
  g.beginPath(); g.moveTo(-f * 4, -18); g.lineTo(-f * 9, -32); g.stroke();
  g.fillStyle = Math.sin(t * 4) > 0 ? '#ffffff' : color;
  g.beginPath(); g.arc(-f * 9, -33, 4, 0, Math.PI * 2); g.fill();
  // corpo
  const grd = g.createRadialGradient(-6, -8, 4, 0, 0, 24);
  grd.addColorStop(0, shade(color, 1.35)); grd.addColorStop(1, color);
  g.fillStyle = grd; g.strokeStyle = shade(color, 0.5); g.lineWidth = 3;
  g.beginPath(); g.arc(0, -2, 20, 0, Math.PI * 2); g.fill(); g.stroke();
  // pancia
  g.fillStyle = shade(color, 0.75);
  g.beginPath(); g.roundRect(-8, 6, 16, 6, 3); g.fill();
  // visiera con occhio che guarda dove cammina
  g.fillStyle = '#121826';
  g.beginPath(); g.roundRect(-15 + f * 3, -12, 30, 12, 6); g.fill();
  g.fillStyle = '#6ff3ff';
  g.shadowColor = '#6ff3ff'; g.shadowBlur = 8;
  g.beginPath(); g.arc(f * 7, -6, 3.6, 0, Math.PI * 2); g.fill();
  g.shadowBlur = 0;
  g.restore();
}

// ------------------------------------------------------------------ gioco

export function runTraitor(ctx: GameContext, wrap: HTMLElement) {
  const sharedCh = ctx.shared;
  if (!sharedCh) {
    wrap.append(h('div', { class: 'tt-msg' }, 'Questo gioco si gioca solo in stanza con gli amici.'));
    return { destroy() {} };
  }
  const shared = sharedCh;
  const S = ctx.settings;
  const cooldownMs = (Number(S.cooldown) || 30) * 1000;
  const discussMs = (Number(S.discussion) || 90) * 1000;
  const uids = ctx.players.map((p) => p.uid);
  const sortedUids = [...uids].sort();
  const setup = makeSetup(uids, ctx.seed, Number(S.impostors) || 1, Number(S.tasks) || 5);
  const meId = ctx.me.uid;
  const amImp = setup.impostors.includes(meId);
  const myTasks = setup.tasks[meId] ?? [];
  const byId = new Map<string, PlayerInfo>(ctx.players.map((p) => [p.uid, p]));
  const nameOf = (u: string) => byId.get(u)?.name ?? '?';
  const colorOf = (u: string) => byId.get(u)?.color ?? '#999';
  const beep = new Beeper();

  // ---- stato ----
  let sh: Shared = {};
  const live: Record<string, LivePos> = {};
  // disconnessi: misuro con l'orologio locale e dopo un risveglio della pagina aspetto dati freschi
  const recvAt: Record<string, number> = {};
  let wakeAt = performance.now(), lastHk = performance.now();
  const drawPos = new Map<string, { x: number; y: number }>();
  const sp = spawnPoint(sortedUids.indexOf(meId), uids.length);
  let mx = sp.x, my = sp.y, facing = 1, moving = false;
  let phase: Phase = 'intro';
  let startAt = Infinity;
  let seenKills = new Set<string>();
  let seenMeeting = 0;
  let shownResultFor = 0;
  let finishedSent = false;
  let taskOpen: { close(): void } | null = null;
  let lastPub = 0, lastPubX = 0, lastPubY = 0;
  const now = () => ctx.serverNow();

  // ---- DOM ----
  const canvas = h('canvas', { class: 'tt-canvas' }) as HTMLCanvasElement;
  const g = canvas.getContext('2d')!;
  const fog = document.createElement('canvas');
  const fg = fog.getContext('2d')!;
  const hudTasks = h('div', { class: 'tt-tasks' });
  const progress = h('div', { class: 'tt-progress' }, h('i'), h('span', {}, 'Compiti della squadra'));
  const roleTag = h('div', { class: `tt-role ${amImp ? 'imp' : ''}` }, amImp ? 'INFILTRATO' : 'EQUIPAGGIO');
  const mkBtn = (cls: string, label: string, icon: string) => h('button', { class: `tt-act ${cls}`, disabled: true }, h('span', { class: 'i' }, icon), h('span', { class: 'l' }, label), h('span', { class: 'cd' }));
  const btnUse = mkBtn('use', 'USA', '✋');
  const btnReport = mkBtn('report', 'SEGNALA', '📢');
  const btnKill = mkBtn('kill', 'ELIMINA', '🔪');
  const btnSab = mkBtn('sab', 'SABOTA', '💡');
  const actions = h('div', { class: 'tt-actions' }, btnReport, btnUse, amImp ? btnSab : null, amImp ? btnKill : null);
  const mapBtn = h('button', { class: 'tt-round', title: 'Mappa', onclick: () => toggleMap() }, '🗺️');
  const muteBtn = h('button', { class: 'tt-round', title: 'Audio', onclick: () => { beep.muted = !beep.muted; muteBtn.textContent = beep.muted ? '🔇' : '🔊'; } }, '🔊');
  const topRight = h('div', { class: 'tt-topright' }, mapBtn, muteBtn);
  const minimap = h('canvas', { class: 'tt-minimap hidden' }) as HTMLCanvasElement;
  const joyBase = h('div', { class: 'tt-joy hidden' }, h('i'));
  const flash = h('div', { class: 'tt-flash hidden' });
  const overlay = h('div', { class: 'tt-overlay hidden' });
  const toastBox = h('div', { class: 'tt-toast hidden' });
  wrap.append(canvas, h('div', { class: 'tt-hudleft' }, roleTag, progress, hudTasks), topRight, actions, minimap, joyBase, flash, toastBox, overlay);

  const sayTimer = { id: 0 };
  function say(msg: string, ms = 2200) {
    toastBox.textContent = msg;
    toastBox.classList.remove('hidden');
    clearTimeout(sayTimer.id);
    sayTimer.id = window.setTimeout(() => toastBox.classList.add('hidden'), ms);
  }

  // ---- derivati ----
  const dead = () => deadSet(sh);
  const iAmDead = () => dead().has(meId);
  function gone() {
    const out = new Set<string>();
    const t = now();
    const p = performance.now();
    if (t < startAt + 12000 || p - wakeAt < OFFLINE_MS) return out;
    for (const u of uids) {
      if (u === meId) continue;
      if (!recvAt[u] || p - recvAt[u] > OFFLINE_MS) out.add(u);
    }
    return out;
  }
  const aliveSet = () => { const d = dead(), gn = gone(); return new Set(uids.filter((u) => !d.has(u) && !gn.has(u))); };
  const lastMeetingEnd = () => {
    const m = sh.meeting;
    return m && !meetingActive(m, now()) ? (m.closedAt ?? m.voteEnd) + RESULT_MS : startAt;
  };
  const killReadyAt = () => {
    let lastKill = 0;
    for (const k of Object.values(sh.kills ?? {})) if (k.by === meId) lastKill = Math.max(lastKill, k.at);
    return Math.max(lastMeetingEnd(), lastKill, startAt) + cooldownMs;
  };
  const sabotageOn = () => !!sh.sabotage && !sh.sabotage.fixed && now() < sh.sabotage.until;
  const myTaskDone = (id: string) => !!sh.tasks?.[meId]?.[id];

  // ---- sincronizzazione con Firebase ----
  void shared.claim('startAt', now() + INTRO_MS);
  const stopShared = shared.on((data) => {
    sh = data as Shared;
    if (typeof sh.startAt === 'number') startAt = sh.startAt;
    onSharedChange();
  });
  const stopPeers = ctx.onPeers((states) => {
    for (const [u, s] of Object.entries(states)) {
      const l = s as LivePos;
      if (u !== meId && l && typeof l.x === 'number') { if (live[u]?.t !== l.t) recvAt[u] = performance.now(); live[u] = l; }
    }
  });

  function publish(force = false) {
    const t = now();
    const movedEnough = Math.abs(mx - lastPubX) + Math.abs(my - lastPubY) > 1;
    if (!force && !movedEnough && t - lastPub < 2500) return;
    lastPub = t; lastPubX = mx; lastPubY = my;
    ctx.publish({ x: Math.round(mx), y: Math.round(my), f: facing, m: moving ? 1 : 0, t } satisfies LivePos);
  }

  function onSharedChange() {
    // nuove eliminazioni
    for (const [victim, k] of Object.entries(sh.kills ?? {})) {
      if (seenKills.has(victim)) continue;
      seenKills.add(victim);
      if (victim === meId) {
        taskOpen?.close();
        showFlash('Sei stato eliminato!', `da ${nameOf(k.by)} · ora sei un fantasma: puoi ancora fare i compiti`);
        beep.kill();
      } else if (k.by === meId) beep.kill();
    }
    // nuova riunione
    const m = sh.meeting;
    if (m && m.n > seenMeeting && meetingActive(m, now())) {
      seenMeeting = m.n;
      taskOpen?.close();
      const seat = spawnPoint(sortedUids.indexOf(meId), uids.length);
      mx = seat.x; my = seat.y; moving = false;
      publish(true);
      beep.alarm();
      openMeeting(m);
    } else if (m && m.n === seenMeeting) refreshMeeting();
    if (sh.over) showEnd();
    renderTasks();
  }

  // compiti periodici: chiusura votazione, espulsione, vittoria
  function housekeeping() {
    const pnow = performance.now();
    if (pnow - lastHk > 3000) wakeAt = pnow; // la pagina dormiva
    lastHk = pnow;
    const t = now();
    const m = sh.meeting;
    if (m && !m.closedAt && meetingActive(m, t)) {
      const alive = aliveSet();
      const votes = sh.votes?.[m.n] ?? {};
      const allVoted = [...alive].every((u) => votes[u]);
      if (t >= m.voteEnd || allVoted) {
        void shared.update<Meeting>('meeting', (cur) => {
          if (!cur || cur.n !== m.n || cur.closedAt) return undefined;
          return { ...cur, closedAt: t, result: tally(sh.votes?.[m.n], alive).result };
        });
      }
    }
    if (m?.closedAt && m.result && !sh.ejected?.[m.n]) void shared.claim(`ejected/${m.n}`, m.result);
    // la fase la ricalcolo qui dall'ora del server: il disegno si ferma se la pagina è in secondo piano
    const playing = t >= startAt && !meetingActive(m, t);
    if (playing && !sh.over) {
      const w = checkWinner(sh, setup, uids, gone());
      if (w) void shared.claim('over', { ...w, at: t });
    }
  }
  const hk = window.setInterval(housekeeping, 400);

  // ---- azioni ----
  function nearestStation(): Station | null {
    let best: Station | null = null, bd = USE_RANGE;
    for (const id of myTasks) {
      if (myTaskDone(id)) continue;
      const s = STATIONS.find((x) => x.id === id)!;
      const d = Math.hypot(s.x - mx, s.y - my);
      if (d < bd) { bd = d; best = s; }
    }
    return best;
  }
  const nearEmergency = () => Math.hypot(EMERGENCY.x - mx, EMERGENCY.y - my) < EMERGENCY.r + 50;
  const nearLights = () => Math.hypot(LIGHTS_PANEL.x - mx, LIGHTS_PANEL.y - my) < USE_RANGE;
  function bodyNear(): string | null {
    const mN = sh.meeting?.n ?? 0;
    let best: string | null = null, bd = REPORT_RANGE;
    for (const [u, k] of Object.entries(sh.kills ?? {})) {
      if (k.m !== mN) continue;
      const d = Math.hypot(k.x - mx, k.y - my);
      if (d < bd) { bd = d; best = u; }
    }
    return best;
  }
  function killTarget(): string | null {
    const d0 = dead();
    let best: string | null = null, bd = KILL_RANGE;
    for (const u of uids) {
      if (u === meId || setup.impostors.includes(u) || d0.has(u)) continue;
      const p = drawPos.get(u);
      if (!p) continue;
      const d = Math.hypot(p.x - mx, p.y - my);
      if (d < bd) { bd = d; best = u; }
    }
    return best;
  }

  function callMeeting(body: string | null) {
    const t = now();
    void shared.update<Meeting>('meeting', (cur) => {
      if (cur && meetingActive(cur, t)) return undefined;
      return { n: (cur?.n ?? 0) + 1, caller: meId, body, startAt: t, voteEnd: t + discussMs };
    });
  }

  btnUse.onclick = () => {
    if (phase !== 'play' || taskOpen) return;
    const st = nearestStation();
    if (st && !amImp) {
      taskOpen = openTask(wrap, st.kind, st.label, () => {
        void shared.set(`tasks/${meId}/${st.id}`, true);
        beep.task();
      }, () => { taskOpen = null; });
      return;
    }
    if (sabotageOn() && nearLights() && !iAmDead()) {
      void shared.update<Shared['sabotage']>('sabotage', (cur) => (cur ? { ...cur, fixed: true } : undefined));
      beep.task();
      say('Luci riparate!');
      return;
    }
    if (nearEmergency() && !iAmDead()) {
      if (sh.emerg?.[meId]) return say('Hai già usato la tua chiamata di emergenza');
      const wait = lastMeetingEnd() + EMERGENCY_COOLDOWN_MS - now();
      if (wait > 0) return say(`Il pulsante si sblocca tra ${Math.ceil(wait / 1000)} s`);
      void shared.set(`emerg/${meId}`, now());
      callMeeting(null);
    }
  };
  btnReport.onclick = () => {
    const b = bodyNear();
    if (phase === 'play' && b && !iAmDead()) callMeeting(b);
  };
  btnKill.onclick = () => {
    const target = killTarget();
    if (phase !== 'play' || !target || iAmDead() || now() < killReadyAt()) return;
    const p = drawPos.get(target)!;
    void shared.claim(`kills/${target}`, { by: meId, x: Math.round(p.x), y: Math.round(p.y), at: now(), m: sh.meeting?.n ?? 0 }).then((ok) => {
      if (ok) { mx = p.x; my = p.y; publish(true); }
    });
  };
  btnSab.onclick = () => {
    if (phase !== 'play' || iAmDead()) return;
    const t = now();
    const ready = (sh.sabotage?.at ?? 0) + SABOTAGE_COOLDOWN_MS;
    if (t < ready) return;
    void shared.set('sabotage', { until: t + SABOTAGE_MS, by: meId, at: t });
  };

  function updateButtons() {
    const t = now();
    const playing = phase === 'play' && !taskOpen;
    const deadMe = iAmDead();
    const canTask = !amImp && !!nearestStation();
    const canLights = sabotageOn() && nearLights() && !deadMe;
    const canEmerg = nearEmergency() && !deadMe;
    btnUse.disabled = !playing || !(canTask || canLights || canEmerg);
    (btnUse.querySelector('.l') as HTMLElement).textContent = canLights ? 'RIPARA' : canEmerg && !canTask ? 'EMERGENZA' : 'USA';
    btnReport.disabled = !playing || deadMe || !bodyNear();
    btnReport.classList.toggle('hidden', deadMe);
    if (amImp) {
      const left = Math.ceil((killReadyAt() - t) / 1000);
      btnKill.disabled = !playing || deadMe || left > 0 || !killTarget();
      (btnKill.querySelector('.cd') as HTMLElement).textContent = left > 0 && phase === 'play' ? String(left) : '';
      const sLeft = Math.ceil(((sh.sabotage?.at ?? 0) + SABOTAGE_COOLDOWN_MS - t) / 1000);
      btnSab.disabled = !playing || deadMe || sLeft > 0 || sabotageOn();
      (btnSab.querySelector('.cd') as HTMLElement).textContent = sLeft > 0 && phase === 'play' ? String(sLeft) : '';
      btnKill.classList.toggle('hidden', deadMe);
      btnSab.classList.toggle('hidden', deadMe);
    }
  }

  function renderTasks() {
    const { done, total } = taskProgress(sh, setup, uids);
    (progress.firstChild as HTMLElement).style.width = `${total ? (done / total) * 100 : 0}%`;
    const head = amImp ? 'Finti compiti (per mimetizzarti):' : iAmDead() ? 'Sei un fantasma: finisci i compiti!' : 'I tuoi compiti:';
    hudTasks.replaceChildren(
      h('b', {}, head),
      ...myTasks.map((id) => {
        const s = STATIONS.find((x) => x.id === id)!;
        const room = ROOMS.find((r) => r.id === s.area)!.name;
        const ok = !amImp && myTaskDone(id);
        return h('div', { class: ok ? 'ok' : '' }, `${ok ? '✔' : '•'} ${room}: ${s.label}`);
      }),
      ...(sabotageOn() ? [h('div', { class: 'warn' }, '⚠️ Luci sabotate! Ripara il quadro in Magazzino')] : []),
    );
  }
  let lastTaskRender = 0;

  // ---- schermate ----
  function showFlash(big: string, small: string, ms = 2600) {
    flash.replaceChildren(h('b', {}, big), h('span', {}, small));
    flash.classList.remove('hidden');
    setTimeout(() => flash.classList.add('hidden'), ms);
  }

  function botCanvas(u: string, size = 64, opts: { dead?: boolean; ghost?: boolean } = {}) {
    const c = h('canvas', { class: 'tt-avatar', width: size * 2, height: size * 2, style: { width: `${size}px`, height: `${size}px` } }) as HTMLCanvasElement;
    const cg = c.getContext('2d')!;
    cg.scale(2, 2);
    drawBot(cg, size / 2, size / 2 + 6, colorOf(u), { s: size / 70, ...opts });
    return c;
  }

  function showIntro() {
    const mates = setup.impostors.filter((u) => u !== meId);
    overlay.className = `tt-overlay intro ${amImp ? 'imp' : 'crew'}`;
    overlay.replaceChildren(h('div', { class: 'tt-intro' },
      h('p', {}, 'Sei'),
      h('h1', {}, amImp ? "L'INFILTRATO" : "DELL'EQUIPAGGIO"),
      h('div', { class: 'tt-intro-bots' }, ...(amImp ? [meId, ...mates] : uids).map((u) => h('div', {}, botCanvas(u, 70), h('small', {}, nameOf(u))))),
      h('p', { class: 'tt-intro-sub' }, amImp
        ? `Elimina l'equipaggio senza farti scoprire${mates.length ? ` · complici: ${mates.map(nameOf).join(', ')}` : ''}`
        : `Completa i compiti e scopri ${setup.impostors.length > 1 ? `i ${setup.impostors.length} infiltrati` : "l'infiltrato"}`)));
    overlay.classList.remove('hidden');
  }

  // riunione
  let meetingEl: { root: HTMLElement; timer: HTMLElement; grid: HTMLElement; chat: HTMLElement; input: HTMLInputElement; foot: HTMLElement } | null = null;
  let selected: string | null = null;
  function openMeeting(m: Meeting) {
    selected = null;
    const timer = h('span', { class: 'tt-m-timer' });
    const grid = h('div', { class: 'tt-m-grid' });
    const chat = h('div', { class: 'tt-m-chat' });
    const input = h('input', { class: 'tt-m-input', maxlength: 120, placeholder: iAmDead() ? 'I fantasmi non parlano…' : 'Scrivi un messaggio…', disabled: iAmDead() }) as HTMLInputElement;
    const send = () => {
      const t = input.value.trim().slice(0, 120);
      if (!t || iAmDead()) return;
      input.value = '';
      void shared.push(`chat/${m.n}`, { u: meId, t, at: now() });
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
    const foot = h('div', { class: 'tt-m-foot' });
    const title = m.body ? `📢 ${nameOf(m.caller)} ha trovato ${nameOf(m.body)}!` : `🚨 ${nameOf(m.caller)} ha chiamato una riunione`;
    const root = h('div', { class: 'tt-meeting' },
      h('div', { class: 'tt-m-head' }, h('b', {}, title), timer),
      grid, foot,
      h('div', { class: 'tt-m-chatbox' }, chat, h('div', { class: 'tt-m-send' }, input, h('button', { class: 'btn btn-secondary btn-sm', onclick: send }, 'Invia'))));
    overlay.className = 'tt-overlay meeting';
    overlay.replaceChildren(root);
    overlay.classList.remove('hidden');
    meetingEl = { root, timer, grid, chat, input, foot };
    refreshMeeting();
  }

  function refreshMeeting() {
    const m = sh.meeting;
    if (!m || !meetingEl || m.n !== seenMeeting) return;
    const t = now();
    const votes = sh.votes?.[m.n] ?? {};
    const alive = aliveSet();
    const d0 = dead();
    const closed = !!m.closedAt;
    const myVote = votes[meId];
    const canVote = alive.has(meId) && !myVote && !closed;
    const counts = closed ? tally(votes, alive).count : null;
    meetingEl.grid.replaceChildren(...uids.map((u) => {
      const isDead = d0.has(u);
      const voters = counts ? Object.entries(votes).filter(([v, tg]) => tg === u && alive.has(v)).map(([v]) => v) : [];
      return h('button', {
        class: `tt-m-card${isDead ? ' dead' : ''}${selected === u ? ' sel' : ''}${votes[u] ? ' voted' : ''}`,
        disabled: !canVote || isDead || !alive.has(u),
        onclick: () => { selected = selected === u ? null : u; refreshMeeting(); },
      },
      botCanvas(u, 46, { dead: isDead }),
      h('span', { class: 'n' }, nameOf(u) + (u === meId ? ' (tu)' : '')),
      votes[u] && !closed ? h('span', { class: 'badge-v' }, 'ha votato') : null,
      counts ? h('span', { class: 'vdots' }, ...voters.map((v) => h('i', { style: { background: colorOf(v) } }))) : null);
    }));
    const skipVoters = counts ? Object.entries(votes).filter(([v, tg]) => tg === 'skip' && alive.has(v)).map(([v]) => v) : [];
    if (closed) {
      meetingEl.foot.replaceChildren(h('div', { class: 'tt-m-skip' }, 'Saltato: ', ...skipVoters.map((v) => h('i', { style: { background: colorOf(v) } }))));
    } else if (canVote) {
      meetingEl.foot.replaceChildren(
        h('button', { class: 'btn btn-primary', disabled: !selected, onclick: () => { if (selected) { void shared.set(`votes/${m.n}/${meId}`, selected); beep.vote(); } } }, selected ? `Vota ${nameOf(selected)}` : 'Scegli chi votare'),
        h('button', { class: 'btn btn-ghost', onclick: () => { void shared.set(`votes/${m.n}/${meId}`, 'skip'); beep.vote(); } }, 'Salta il voto'));
    } else {
      meetingEl.foot.replaceChildren(h('p', { class: 'muted' }, !alive.has(meId) ? 'Sei fuori gioco: guardi e basta.' : myVote === 'skip' ? 'Hai saltato il voto. Aspetta gli altri…' : `Hai votato ${nameOf(myVote ?? '')}. Aspetta gli altri…`));
    }
    const msgs = Object.values(sh.chat?.[m.n] ?? {}).sort((a, b) => a.at - b.at);
    const atBottom = meetingEl.chat.scrollTop + meetingEl.chat.clientHeight >= meetingEl.chat.scrollHeight - 20;
    meetingEl.chat.replaceChildren(...msgs.map((c) => h('div', {}, h('b', { style: { color: colorOf(c.u) } }, nameOf(c.u) + ': '), c.t)));
    if (atBottom) meetingEl.chat.scrollTop = meetingEl.chat.scrollHeight;
    void t;
  }

  function showEjection(m: Meeting) {
    shownResultFor = m.n;
    const u = m.result!;
    const wasImp = u !== 'none' && setup.impostors.includes(u);
    const remaining = setup.impostors.filter((x) => !dead().has(x)).length;
    const space = h('canvas', { class: 'tt-space' }) as HTMLCanvasElement;
    const txt = u === 'none' ? 'Nessuno è stato espulso.' : `${nameOf(u)} è stato espulso nello spazio.`;
    const sub = u === 'none' ? '' : wasImp ? `${nameOf(u)} ERA un infiltrato.` : `${nameOf(u)} NON era un infiltrato.`;
    overlay.className = 'tt-overlay eject';
    overlay.replaceChildren(space, h('div', { class: 'tt-eject-text' }, h('b', {}, txt), sub ? h('span', {}, sub) : null, h('small', {}, `Infiltrati rimasti: ${remaining}`)));
    overlay.classList.remove('hidden');
    meetingEl = null;
    const sg = space.getContext('2d')!;
    const r = mulberry32(m.n * 99);
    const stars = Array.from({ length: 160 }, () => ({ x: r(), y: r(), s: r() * 2 + 0.5 }));
    const t0 = performance.now();
    const anim = (tt: number) => {
      if (overlay.className !== 'tt-overlay eject') return;
      const w = (space.width = space.clientWidth), hh = (space.height = space.clientHeight);
      sg.fillStyle = '#03040b'; sg.fillRect(0, 0, w, hh);
      const k = (tt - t0) / 1000;
      for (const s of stars) { sg.fillStyle = `rgba(255,255,255,${0.4 + s.s / 4})`; sg.fillRect(((s.x * w - k * 30 * s.s) % w + w) % w, s.y * hh, s.s, s.s); }
      if (u !== 'none') {
        sg.save();
        sg.translate(-80 + (k / 5.5) * (w + 160), hh * 0.38);
        sg.rotate(k * 1.7);
        drawBot(sg, 0, 0, colorOf(u), { s: 1.6, t: k });
        sg.restore();
      }
      requestAnimationFrame(anim);
    };
    requestAnimationFrame(anim);
    beep.eject();
  }

  function closeOverlays() {
    overlay.classList.add('hidden');
    overlay.replaceChildren();
    overlay.className = 'tt-overlay hidden';
    meetingEl = null;
  }

  function showEnd() {
    if (phase === 'over' && overlay.classList.contains('end')) return;
    phase = 'over';
    taskOpen?.close();
    const o = sh.over!;
    const won = (o.winner === 'impostors') === amImp;
    overlay.className = `tt-overlay end ${o.winner === 'impostors' ? 'imp' : 'crew'}`;
    overlay.replaceChildren(h('div', { class: 'tt-intro' },
      h('h1', {}, won ? 'VITTORIA!' : 'SCONFITTA'),
      h('p', {}, o.winner === 'impostors' ? 'Hanno vinto gli infiltrati' : "Ha vinto l'equipaggio"),
      h('p', { class: 'tt-intro-sub' }, o.reason),
      h('p', {}, setup.impostors.length > 1 ? 'Gli infiltrati erano:' : "L'infiltrato era:"),
      h('div', { class: 'tt-intro-bots' }, ...setup.impostors.map((u) => h('div', {}, botCanvas(u, 70), h('small', {}, nameOf(u)))))));
    overlay.classList.remove('hidden');
    if (won) beep.win(); else beep.lose();
    if (!finishedSent) {
      finishedSent = true;
      setTimeout(() => ctx.finish({ score: won ? 1 : 0, label: `${won ? '🏆 Vittoria' : 'Sconfitta'} · ${amImp ? 'infiltrato' : 'equipaggio'}`, lb: { variant: 'vittorie', kind: 'wins', win: won } }), 6000);
    }
  }

  // ---- mappa piccola ----
  let mapOpen = false;
  function toggleMap() { mapOpen = !mapOpen; minimap.classList.toggle('hidden', !mapOpen); }
  function drawMinimap() {
    if (!mapOpen) return;
    const w = minimap.clientWidth, hh = minimap.clientHeight;
    minimap.width = w * 2; minimap.height = hh * 2;
    const m = minimap.getContext('2d')!;
    m.scale(2, 2);
    const k = Math.min(w / MAP_W, hh / MAP_H);
    m.fillStyle = 'rgba(5,10,25,0.85)'; m.fillRect(0, 0, w, hh);
    m.save(); m.translate((w - MAP_W * k) / 2, (hh - MAP_H * k) / 2); m.scale(k, k);
    for (const a of [...CORRIDORS, ...ROOMS]) { m.fillStyle = a.corridor ? '#33405c' : '#4a5d86'; m.fillRect(a.x, a.y, a.w, a.h); }
    m.fillStyle = '#cfe0ff'; m.font = 'bold 44px system-ui'; m.textAlign = 'center';
    for (const a of ROOMS) m.fillText(a.name, a.x + a.w / 2, a.y + a.h / 2 + 14);
    if (!amImp) for (const id of myTasks) {
      if (myTaskDone(id)) continue;
      const s = STATIONS.find((x) => x.id === id)!;
      m.fillStyle = '#ffd23f'; m.beginPath(); m.arc(s.x, s.y, 26, 0, Math.PI * 2); m.fill();
    }
    if (sabotageOn()) { m.fillStyle = '#ff5555'; m.beginPath(); m.arc(LIGHTS_PANEL.x, LIGHTS_PANEL.y, 30, 0, Math.PI * 2); m.fill(); }
    m.fillStyle = '#ff3b3b'; m.beginPath(); m.arc(EMERGENCY.x, EMERGENCY.y, 22, 0, Math.PI * 2); m.fill();
    m.fillStyle = colorOf(meId); m.strokeStyle = '#fff'; m.lineWidth = 8;
    m.beginPath(); m.arc(mx, my, 34, 0, Math.PI * 2); m.fill(); m.stroke();
    m.restore();
  }

  // ---- comandi: joystick (touch) e tastiera ----
  const keys = new Set<string>();
  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
    keys.add(e.key.toLowerCase());
    if (e.key === ' ' || e.key.toLowerCase() === 'e') btnUse.click();
    if (e.key.toLowerCase() === 'q') btnKill.click();
    if (e.key.toLowerCase() === 'r') btnReport.click();
  };
  const onKeyUp = (e: KeyboardEvent) => keys.delete(e.key.toLowerCase());
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  let joy: { id: number; x: number; y: number; dx: number; dy: number } | null = null;
  canvas.addEventListener('pointerdown', (e) => {
    beep.unlock();
    if (joy) return;
    canvas.setPointerCapture(e.pointerId);
    const r = wrap.getBoundingClientRect();
    joy = { id: e.pointerId, x: e.clientX - r.left, y: e.clientY - r.top, dx: 0, dy: 0 };
    joyBase.style.left = `${joy.x}px`; joyBase.style.top = `${joy.y}px`;
    joyBase.classList.remove('hidden');
    (joyBase.firstChild as HTMLElement).style.transform = 'translate(-50%, -50%)';
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!joy || e.pointerId !== joy.id) return;
    const r = wrap.getBoundingClientRect();
    let dx = e.clientX - r.left - joy.x, dy = e.clientY - r.top - joy.y;
    const l = Math.hypot(dx, dy), max = 55;
    if (l > max) { dx = (dx / l) * max; dy = (dy / l) * max; }
    joy.dx = dx / max; joy.dy = dy / max;
    (joyBase.firstChild as HTMLElement).style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
  });
  const endJoy = (e: PointerEvent) => { if (joy && e.pointerId === joy.id) { joy = null; joyBase.classList.add('hidden'); } };
  canvas.addEventListener('pointerup', endJoy);
  canvas.addEventListener('pointercancel', endJoy);

  // ---- dimensioni ----
  let cssW = 1, cssH = 1, zoom = 1;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  function layout() {
    const r = wrap.getBoundingClientRect();
    cssW = Math.max(1, r.width); cssH = Math.max(1, r.height);
    canvas.width = Math.round(cssW * dpr); canvas.height = Math.round(cssH * dpr);
    fog.width = canvas.width; fog.height = canvas.height;
    zoom = Math.min(cssW, cssH) / (Math.min(cssW, cssH) < 500 ? 640 : 760);
  }
  const ro = new ResizeObserver(layout);
  ro.observe(wrap);
  layout();

  // ---- disegno della base ----
  const starRand = mulberry32(42);
  const stars = Array.from({ length: 260 }, () => ({ x: starRand() * MAP_W * 1.4 - MAP_W * 0.2, y: starRand() * MAP_H * 1.4 - MAP_H * 0.2, s: starRand() * 2.2 + 0.4 }));
  let vision = amImp ? VISION_IMPOSTOR : VISION;

  function drawWorld(tm: number) {
    const t = tm / 1000;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    // spazio
    const bg = g.createLinearGradient(0, 0, 0, cssH);
    bg.addColorStop(0, '#05060f'); bg.addColorStop(1, '#0b1030');
    g.fillStyle = bg; g.fillRect(0, 0, cssW, cssH);
    g.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * (cssW / 2 - mx * zoom), dpr * (cssH / 2 - my * zoom));
    for (const s of stars) {
      g.fillStyle = `rgba(200,220,255,${0.3 + 0.25 * Math.sin(t * 2 + s.x)})`;
      const px = s.x + (mx - MAP_W / 2) * 0.6, py = s.y + (my - MAP_H / 2) * 0.6;
      g.fillRect(px, py, s.s * 2, s.s * 2);
    }
    // pareti (bordo spesso) poi pavimenti: così l'unione delle aree ha un contorno unico
    const all = [...CORRIDORS, ...ROOMS];
    g.fillStyle = '#7d8bb0';
    for (const a of all) { g.beginPath(); g.roundRect(a.x - 16, a.y - 16, a.w + 32, a.h + 32, 22); g.fill(); }
    g.fillStyle = '#3c4766';
    for (const a of all) { g.beginPath(); g.roundRect(a.x - 9, a.y - 9, a.w + 18, a.h + 18, 16); g.fill(); }
    for (const a of all) {
      g.fillStyle = a.color;
      g.fillRect(a.x, a.y, a.w, a.h);
      // piastrelle
      g.strokeStyle = 'rgba(255,255,255,0.05)'; g.lineWidth = 2;
      g.beginPath();
      for (let x = a.x + 60; x < a.x + a.w; x += 60) { g.moveTo(x, a.y); g.lineTo(x, a.y + a.h); }
      for (let y = a.y + 60; y < a.y + a.h; y += 60) { g.moveTo(a.x, y); g.lineTo(a.x + a.w, y); }
      g.stroke();
    }
    // strisce gialle nei corridoi
    g.strokeStyle = 'rgba(255,210,63,0.25)'; g.lineWidth = 6; g.setLineDash([30, 24]);
    for (const c of CORRIDORS) {
      g.beginPath();
      if (c.w > c.h) { g.moveTo(c.x, c.y + c.h / 2); g.lineTo(c.x + c.w, c.y + c.h / 2); }
      else { g.moveTo(c.x + c.w / 2, c.y); g.lineTo(c.x + c.w / 2, c.y + c.h); }
      g.stroke();
    }
    g.setLineDash([]);
    g.fillStyle = 'rgba(220,230,255,0.22)'; g.font = 'bold 34px system-ui, sans-serif'; g.textAlign = 'center';
    for (const a of ROOMS) g.fillText(a.name.toUpperCase(), a.x + a.w / 2, a.y + 46);

    // tavolo e pulsante d'emergenza
    g.fillStyle = '#56607f'; g.beginPath(); g.arc(EMERGENCY.x, EMERGENCY.y, 95, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#6b7699'; g.beginPath(); g.arc(EMERGENCY.x, EMERGENCY.y, 82, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#7a0f16'; g.beginPath(); g.arc(EMERGENCY.x, EMERGENCY.y + 4, 26, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#ff3040'; g.beginPath(); g.arc(EMERGENCY.x, EMERGENCY.y, 24, 0, Math.PI * 2); g.fill();

    // postazioni
    for (const s of STATIONS) {
      const mine = !amImp && myTasks.includes(s.id) && !myTaskDone(s.id);
      const pulse = 0.5 + 0.5 * Math.sin(t * 5);
      g.fillStyle = '#1a2235'; g.strokeStyle = mine ? `rgba(255,210,63,${0.6 + pulse * 0.4})` : '#5c6a90'; g.lineWidth = mine ? 6 : 3;
      g.beginPath(); g.roundRect(s.x - 26, s.y - 20, 52, 40, 8); g.fill(); g.stroke();
      g.fillStyle = mine ? '#ffd23f' : '#4dd2ff';
      g.globalAlpha = 0.5 + pulse * 0.3;
      g.fillRect(s.x - 18, s.y - 12, 36, 16);
      g.globalAlpha = 1;
    }
    // quadro elettrico
    g.fillStyle = '#2a2f40'; g.strokeStyle = sabotageOn() ? `rgba(255,60,60,${0.5 + 0.5 * Math.sin(t * 8)})` : '#5c6a90'; g.lineWidth = 5;
    g.beginPath(); g.roundRect(LIGHTS_PANEL.x - 24, LIGHTS_PANEL.y - 30, 48, 60, 6); g.fill(); g.stroke();
    g.fillStyle = '#ffd23f'; g.font = 'bold 30px system-ui'; g.fillText('⚡', LIGHTS_PANEL.x, LIGHTS_PANEL.y + 10);

    const ghostMe = iAmDead();
    const d0 = dead();
    const vr = vision;
    // corpi
    const mN = sh.meeting?.n ?? 0;
    for (const [u, k] of Object.entries(sh.kills ?? {})) {
      if (k.m !== mN) continue;
      if (!ghostMe && Math.hypot(k.x - mx, k.y - my) > vr) continue;
      drawBot(g, k.x, k.y, colorOf(u), { dead: true, t });
    }
    // gli altri
    const order = uids.filter((u) => u !== meId).map((u) => ({ u, p: drawPos.get(u) })).filter((o) => o.p) as { u: string; p: { x: number; y: number } }[];
    order.push({ u: meId, p: { x: mx, y: my } });
    order.sort((a, b) => a.p.y - b.p.y);
    for (const { u, p } of order) {
      const isMe = u === meId;
      const isDead = d0.has(u);
      if (!isMe) {
        if (isDead && !ghostMe) continue; // i vivi non vedono i fantasmi
        if (!ghostMe && Math.hypot(p.x - mx, p.y - my) > vr) continue;
      }
      const l = isMe ? { f: facing, m: moving ? 1 : 0 } : live[u];
      drawBot(g, p.x, p.y, colorOf(u), { f: l?.f ?? 1, moving: !!l?.m, t: t + u.length, ghost: isDead });
      g.font = 'bold 15px system-ui, sans-serif'; g.textAlign = 'center';
      g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillText(nameOf(u), p.x + 1, p.y - 43);
      g.fillStyle = amImp && setup.impostors.includes(u) ? '#ff6b6b' : '#ffffff';
      g.fillText(nameOf(u), p.x, p.y - 44);
    }

    // nebbia: si vede solo attorno a sé (i fantasmi vedono tutto)
    g.setTransform(1, 0, 0, 1, 0, 0);
    if (!ghostMe) {
      fg.setTransform(1, 0, 0, 1, 0, 0);
      fg.globalCompositeOperation = 'source-over';
      fg.clearRect(0, 0, fog.width, fog.height);
      fg.fillStyle = 'rgba(2,4,12,0.93)';
      fg.fillRect(0, 0, fog.width, fog.height);
      fg.globalCompositeOperation = 'destination-out';
      const cx = fog.width / 2, cy = fog.height / 2, rr = vr * zoom * dpr;
      const grd = fg.createRadialGradient(cx, cy, rr * 0.6, cx, cy, rr);
      grd.addColorStop(0, 'rgba(0,0,0,1)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
      fg.fillStyle = grd;
      fg.beginPath(); fg.arc(cx, cy, rr, 0, Math.PI * 2); fg.fill();
      g.drawImage(fog, 0, 0);
    }

    // freccia verso il compito più vicino
    if (!amImp && phase === 'play') {
      let best: Station | null = null, bd = Infinity;
      for (const id of myTasks) {
        if (myTaskDone(id)) continue;
        const s = STATIONS.find((x) => x.id === id)!;
        const d = Math.hypot(s.x - mx, s.y - my);
        if (d < bd) { bd = d; best = s; }
      }
      if (best && bd > vr * 0.8) {
        const a = Math.atan2(best.y - my, best.x - mx);
        const rad = Math.min(cssW, cssH) / 2 - 50;
        g.setTransform(dpr, 0, 0, dpr, dpr * (cssW / 2 + Math.cos(a) * rad), dpr * (cssH / 2 + Math.sin(a) * rad));
        g.rotate(a);
        g.fillStyle = 'rgba(255,210,63,0.9)';
        g.beginPath(); g.moveTo(16, 0); g.lineTo(-8, -11); g.lineTo(-3, 0); g.lineTo(-8, 11); g.closePath(); g.fill();
        g.setTransform(1, 0, 0, 1, 0, 0);
      }
    }
  }

  // ---- ciclo principale ----
  let raf = 0;
  let prevT = performance.now();
  function frame(tm: number) {
    tick(tm);
    raf = requestAnimationFrame(frame);
  }
  function tick(tm: number) {
    const dt = Math.min(0.1, (tm - prevT) / 1000);
    prevT = tm;
    const t = now();

    // fase
    if (!sh.over) {
      const m = sh.meeting;
      const prev = phase;
      if (t < startAt) phase = 'intro';
      else if (meetingActive(m, t)) phase = 'meeting';
      else phase = 'play';
      if (prev === 'intro' && phase !== 'intro') closeOverlays();
      if (phase === 'intro' && !overlay.classList.contains('intro') && startAt !== Infinity) showIntro();
      if (phase === 'meeting' && m?.closedAt && m.result && shownResultFor !== m.n && t >= m.closedAt + TALLY_MS) showEjection(m);
      if (prev === 'meeting' && phase === 'play') { closeOverlays(); renderTasks(); }
      if (phase === 'meeting' && meetingEl && m) {
        const left = Math.max(0, Math.ceil((m.voteEnd - t) / 1000));
        meetingEl.timer.textContent = m.closedAt ? 'Voto chiuso' : `${left} s`;
      }
    }

    // movimento
    moving = false;
    if (phase === 'play' && !taskOpen) {
      let vx = 0, vy = 0;
      if (keys.has('arrowleft') || keys.has('a')) vx -= 1;
      if (keys.has('arrowright') || keys.has('d')) vx += 1;
      if (keys.has('arrowup') || keys.has('w')) vy -= 1;
      if (keys.has('arrowdown') || keys.has('s')) vy += 1;
      if (joy) { vx += joy.dx; vy += joy.dy; }
      const l = Math.hypot(vx, vy);
      if (l > 0.15) {
        const k = Math.min(1, l) / l;
        const ghost = iAmDead();
        const sp2 = SPEED * (ghost ? 1.15 : 1) * dt;
        if (ghost) { mx = Math.max(0, Math.min(MAP_W, mx + vx * k * sp2)); my = Math.max(0, Math.min(MAP_H, my + vy * k * sp2)); }
        else { const p = moveWithWalls(mx, my, vx * k * sp2, vy * k * sp2); mx = p.x; my = p.y; }
        if (Math.abs(vx) > 0.1) facing = vx > 0 ? 1 : -1;
        moving = true;
      }
    }
    publish();

    // posizioni degli altri, interpolate
    for (const u of uids) {
      if (u === meId) continue;
      const l = live[u];
      if (!l) continue;
      const p = drawPos.get(u);
      if (!p || Math.hypot(l.x - p.x, l.y - p.y) > 400) drawPos.set(u, { x: l.x, y: l.y });
      else { const k = 1 - Math.exp(-dt * 12); p.x += (l.x - p.x) * k; p.y += (l.y - p.y) * k; }
    }

    // visuale (le luci sabotate la riducono)
    const target = amImp || iAmDead() ? VISION_IMPOSTOR : sabotageOn() ? VISION_DARK : VISION;
    vision += (target - vision) * Math.min(1, dt * 2.5);

    drawWorld(tm);
    drawMinimap();
    updateButtons();
    if (tm - lastTaskRender > 1000) { lastTaskRender = tm; renderTasks(); }
  }
  raf = requestAnimationFrame(frame);
  renderTasks();
  publish(true);

  // solo in sviluppo: per i test automatici
  if (import.meta.env.DEV) {
    (window as unknown as Record<string, unknown>).__traitor = {
      state: () => ({ phase, amImp, me: meId, pos: [Math.round(mx), Math.round(my)], dead: [...dead()], tasks: myTasks, sh, alive: [...aliveSet()], gone: [...gone()] }),
      tp: (x: number, y: number) => { mx = x; my = y; publish(true); },
      tick: () => tick(performance.now()),
      live,
      setup,
      drawPos,
    };
  }

  return {
    destroy() {
      cancelAnimationFrame(raf);
      clearInterval(hk);
      ro.disconnect();
      stopShared();
      stopPeers();
      taskOpen?.close();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    },
  };
}

