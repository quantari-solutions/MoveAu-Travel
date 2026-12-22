import { useEffect, useRef } from 'react';
import type { createCinema } from './introCinema';

/** Builds the film's 3D scene on a canvas. The app fetches it (with three.js) only when the whole film is to play. */
export type CinemaMaker = typeof createCinema;
import { playIntroSound } from './introSound';
import { CITY_AT, CONVERGE_AT, frameAt, INTRO_MS, LOGO_AT, SHORT_MS, shortFrameAt, STILL_MS, stillReason, type IntroMode, type StillReason } from './introTimeline';
import { tap } from './native';

const SEEN_KEY = 'moveau.intro.seen';
/** Whether the whole film has been seen on this phone. */
export function introSeen(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === '1';
  } catch {
    return false;
  }
}
function rememberSeen(): void {
  try {
    localStorage.setItem(SEEN_KEY, '1');
  } catch {
    // Not kept; the film plays again next time.
  }
}

const FILM_KEY = 'moveau.intro.film';
const LAST_KEY = 'moveau.intro.last';
function thisPhone(): StillReason | null {
  return stillReason({
    reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
    cores: navigator.hardwareConcurrency,
    memoryGb: (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
  });
}
/** What the opening does on this phone, in words for Profile. */
export function introStatus(): string {
  let film: string | null = null;
  try {
    film = localStorage.getItem(FILM_KEY);
  } catch {
    // Unknown.
  }
  if (film === 'failed') return 'This phone could not start 3D graphics last time, so a still card showed instead of the film.';
  const reason = thisPhone();
  if (reason === 'motion') return 'Your phone has animations turned off (Remove animations or Reduce Motion), so a still card shows at launch. Replay plays the film anyway.';
  if (reason === 'slight') return 'This phone is light on memory or processor, so a still card shows at launch. Replay plays the film anyway.';
  let last = '';
  try {
    last = localStorage.getItem(LAST_KEY) ?? '';
  } catch {
    // Unknown.
  }
  return (film === 'ok' ? 'The film plays in 3D on this phone.' : 'The film has not played on this phone yet.') + (last ? ` Last play: ${last}.` : '');
}

/**
 * The MoveAU opening. The whole film ("full") is one shot of about seven and
 * a half seconds, drawn live in 3D (`introCinema.ts`): the Earth at night
 * closing on Australia, Sydney Harbour with everything moving through it,
 * gold routes lighting up and running together into the emblem. It plays
 * once, the first time the app opens; later launches get a moment under a
 * second ("short"). Tilting the phone or dragging a finger moves the camera a
 * little. A tap, or Skip, ends it at once. With reduced motion on, on a slight
 * phone, or without WebGL, a still card shows instead. Sound is off unless
 * turned on in Profile. The app loads underneath the whole time.
 */
export function Intro({ mode, sound = false, replay = false, cinema: makeCinema = null, onDone }: { mode: IntroMode; sound?: boolean; /** The film's scene builder; without it the still card shows. */ cinema?: CinemaMaker | null; /** Asked for from Profile: play the film whatever the phone's settings. */ replay?: boolean; onDone: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const done = useRef(false);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    done.current = false;
    const q = <T extends HTMLElement>(name: string) => el.querySelector<T>(`[data-i="${name}"]`)!;
    const scene = q<HTMLCanvasElement>('scene');
    const lines = q<HTMLCanvasElement>('lines');
    const mark = q('mark');
    const sheen = q('sheen');
    const title = q('title');
    const line = q('line');
    const tag = q('tag');
    const by = q('by');
    const veil = q('veil');
    const column = q('column');
    const skip = q('skip');
    const pen = lines.getContext('2d');

    const still = mode === 'full' && !replay && thisPhone() !== null;
    const builtAt = performance.now();
    const cinema = mode === 'full' && !still && makeCinema ? makeCinema(scene) : null;
    const buildMs = Math.round(performance.now() - builtAt);
    const film = cinema !== null;
    if (mode === 'full' && !still) {
      try {
        localStorage.setItem(FILM_KEY, film ? 'ok' : 'failed');
      } catch {
        // Not kept.
      }
    }
    const length = film ? INTRO_MS : mode === 'short' ? SHORT_MS : STILL_MS;
    el.dataset.kind = film ? 'film' : 'card';
    skip.style.display = film ? '' : 'none';
    // Build everything before the clock starts: a phone that takes seconds over its first frame must not skip the film.
    const warmAt = performance.now();
    try {
      cinema?.warm(frameAt(CITY_AT + 1_200), frameAt(0));
    } catch {
      // The first real frame will build it instead.
    }
    const warmMs = Math.round(performance.now() - warmAt);
    let audio: ReturnType<typeof playIntroSound> = null;
    let drawn = 0;
    let lowered = 0;
    let firstAt = 0;
    let reached = 0;
    let endedBy = 'ran to the end';

    const size = () => {
      const scale = Math.min(2, window.devicePixelRatio || 1);
      lines.width = Math.round(el.clientWidth * scale);
      lines.height = Math.round(el.clientHeight * scale);
      cinema?.resize(el.clientWidth, el.clientHeight);
    };
    size();
    addEventListener('resize', size);

    // The viewer's tilt or drag, eased so the camera never jumps.
    const want = { x: 0, y: 0 };
    const look = { x: 0, y: 0 };
    const clamp = (value: number) => Math.max(-1, Math.min(1, value));
    let firstTilt: { beta: number; gamma: number } | null = null;
    const onTilt = (event: DeviceOrientationEvent) => {
      if (event.beta === null || event.gamma === null) return;
      firstTilt ??= { beta: event.beta, gamma: event.gamma };
      want.x = clamp((event.gamma - firstTilt.gamma) / 22);
      want.y = clamp((event.beta - firstTilt.beta) / 22);
    };
    const onMove = (event: PointerEvent) => {
      if (event.pointerType === 'mouse' || event.buttons || event.pressure > 0) {
        want.x = clamp((event.clientX / Math.max(1, el.clientWidth)) * 2 - 1);
        want.y = clamp(1 - (event.clientY / Math.max(1, el.clientHeight)) * 2);
      }
    };
    if (film) {
      // Tilt is used only where the phone gives it without asking (no permission prompt during the opening).
      addEventListener('deviceorientation', onTilt);
      el.addEventListener('pointermove', onMove);
    }

    const rise = (node: HTMLElement, p: number, by = 18) => {
      node.style.opacity = p.toFixed(3);
      node.style.transform = `translateY(${((1 - p) * by).toFixed(1)}px)`;
    };
    let raf = 0;
    let clock = 0;
    let began = false;
    let last = 0;
    let slow = 0;
    let frames = 0;
    let buzzed = 0;
    let anchors: Array<[number, number]> | null = null;
    const cleanup = () => {
      cancelAnimationFrame(raf);
      removeEventListener('resize', size);
      removeEventListener('deviceorientation', onTilt);
      el.removeEventListener('pointermove', onMove);
      audio?.stop();
      cinema?.dispose();
    };
    const finish = () => {
      if (done.current) return;
      done.current = true;
      if (film) {
        // What happened, for Profile: no places, nothing personal, kept on this phone only.
        try {
          const wall = firstAt ? ((performance.now() - firstAt) / 1000).toFixed(1) : '0';
          localStorage.setItem(LAST_KEY, `${endedBy} at ${(reached / 1000).toFixed(1)} s of film, ${drawn} frames in ${wall} s, set-up ${buildMs}+${warmMs} ms, quality steps ${lowered}`);
        } catch {
          // Not kept.
        }
      }
      if (mode === 'full' && (film || still)) rememberSeen();
      cleanup();
      onDone();
    };
    (el as HTMLDivElement & { finishIntro?: (by?: string) => void }).finishIntro = (by?: string) => {
      if (by) endedBy = by;
      finish();
    };

    const card = (t: number) => {
      const f = shortFrameAt(t, length);
      veil.style.opacity = '0';
      column.style.opacity = f.out.toFixed(3);
      mark.style.opacity = f.mark.toFixed(3);
      mark.style.transform = `scale(${(0.94 + 0.06 * f.mark).toFixed(3)})`;
      rise(title, f.title, 10);
      line.style.transform = `scaleX(${f.title.toFixed(3)})`;
      rise(tag, mode === 'short' ? 0 : f.title, 8);
      rise(by, mode === 'short' ? 0 : f.title, 8);
      el.style.opacity = f.out.toFixed(3);
    };
    const loop = (now: number) => {
      // The film's clock moves by at most a tenth of a second a frame, so a stall slows the film instead of skipping it.
      if (!began) {
        began = true;
        last = now;
        if (film && sound) audio = playIntroSound();
      }
      clock += Math.min(100, Math.max(0, now - last));
      const t = clock;
      if (!cinema) {
        card(t);
      } else {
        const f = frameAt(t);
        // A phone that cannot keep up gives up sharpness, then glow, before it gives up smoothness.
        frames += 1;
        if (now - last > 34) slow += 1;
        if (frames >= 24) {
          if (slow >= 12 && cinema.lower()) lowered += 1;
          frames = slow = 0;
        }
        look.x += (want.x - look.x) * 0.06;
        look.y += (want.y - look.y) * 0.06;
        cinema.render(t, f, look);
        drawn += 1;
        reached = t;
        if (!firstAt) firstAt = now;
        // At the start, and just after the cut to the harbour, wait for the chip: nothing may be skipped while it catches up.
        if (drawn <= 6 || (t >= CITY_AT && t < CITY_AT + 400)) cinema.settle();
        scene.style.opacity = '1';
        veil.style.opacity = f.veil.toFixed(3);
        // The routes run together into the emblem.
        if (pen) {
          const W = lines.width;
          const H = lines.height;
          pen.clearRect(0, 0, W, H);
          if (f.converge > 0 && f.out > 0) {
            anchors ??= cinema.anchors();
            const cx = W / 2;
            const cy = H * 0.4;
            const fade = Math.min(1, (1 - f.mark * 0.85) * f.out);
            pen.lineCap = 'round';
            for (const [ax, ay] of anchors) {
              const x0 = ax * W;
              const y0 = ay * H;
              const mx = (x0 + cx) / 2 + (y0 - cy) * 0.18;
              const my = (y0 + cy) / 2 - (x0 - cx) * 0.18;
              const head = f.converge;
              const tail = Math.max(0, head - 0.55);
              pen.beginPath();
              for (let step = 0; step <= 14; step += 1) {
                const s = tail + ((head - tail) * step) / 14;
                const x = (1 - s) * (1 - s) * x0 + 2 * (1 - s) * s * mx + s * s * cx;
                const y = (1 - s) * (1 - s) * y0 + 2 * (1 - s) * s * my + s * s * cy;
                if (step) pen.lineTo(x, y);
                else pen.moveTo(x, y);
              }
              const glow = pen.createLinearGradient(x0, y0, cx, cy);
              glow.addColorStop(0, 'rgba(255,206,120,0)');
              glow.addColorStop(1, `rgba(255,226,160,${(0.9 * fade).toFixed(3)})`);
              pen.strokeStyle = glow;
              pen.lineWidth = Math.max(1.5, W / 420);
              pen.shadowColor = 'rgba(255,196,96,0.9)';
              pen.shadowBlur = W / 90;
              pen.stroke();
            }
            pen.shadowBlur = 0;
          }
        }
        column.style.opacity = f.out.toFixed(3);
        mark.style.opacity = f.mark.toFixed(3);
        mark.style.transform = `perspective(800px) rotateX(${(22 * (1 - f.mark)).toFixed(2)}deg) scale(${(0.82 + 0.18 * f.mark).toFixed(3)})`;
        const s = f.sheen;
        sheen.style.opacity = s > 0 && s < 1 ? Math.sin(Math.PI * s).toFixed(3) : '0';
        sheen.style.transform = `translateX(${(-80 + 260 * s).toFixed(1)}%) skewX(-18deg)`;
        rise(title, f.title);
        line.style.transform = `scaleX(${f.line.toFixed(3)})`;
        rise(tag, f.tag, 10);
        rise(by, f.by, 8);
        skip.style.opacity = (Math.min(1, t / 600) * (1 - f.mark) * 0.9).toFixed(3);
        // A light touch as the routes gather, and again as the emblem lands.
        if (buzzed === 0 && t >= CONVERGE_AT) { buzzed = 1; tap(); }
        if (buzzed === 1 && t >= LOGO_AT + 250) { buzzed = 2; tap(); }
      }
      last = now;
      if (t >= length) finish();
      else raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return cleanup;
  }, [mode, sound, replay, makeCinema, onDone]);

  // A tap ends it; a drag only moves the camera.
  const press = useRef<{ x: number; y: number; at: number } | null>(null);
  const end = (by: string) => (root.current as (HTMLDivElement & { finishIntro?: (by?: string) => void }) | null)?.finishIntro?.(by);
  return (
    <div
      className="intro"
      ref={root}
      role="img"
      aria-label="MoveAU. Australia. Connected. By Quantari Solutions"
      onPointerDown={(event) => { press.current = { x: event.clientX, y: event.clientY, at: Date.now() }; }}
      onPointerUp={(event) => {
        const from = press.current;
        press.current = null;
        if (from && Math.hypot(event.clientX - from.x, event.clientY - from.y) < 12 && Date.now() - from.at < 450) end('ended by a tap');
      }}
    >
      <canvas className="intro-scene" data-i="scene" aria-hidden="true" />
      <canvas className="intro-lines" data-i="lines" aria-hidden="true" />
      <div className="intro-veil" data-i="veil" />
      <div className="intro-column" data-i="column">
        <div className="intro-mark" data-i="mark">
          <img src={`${import.meta.env.BASE_URL}moveau-mark.png`} alt="" width={132} height={132} draggable={false} />
          <span className="intro-sheen" data-i="sheen" />
        </div>
        <div className="intro-title" data-i="title">MoveAU</div>
        <div className="intro-line" data-i="line" />
        <div className="intro-tag" data-i="tag">Australia. Connected.</div>
        <div className="intro-by" data-i="by">by Quantari Solutions</div>
      </div>
      <button type="button" className="intro-skip" data-i="skip" onClick={(event) => { event.stopPropagation(); end('ended by Skip'); }}>Skip</button>
    </div>
  );
}
