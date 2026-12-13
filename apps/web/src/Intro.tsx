import { useEffect, useRef } from 'react';
import { drawJourney } from './introDraw';
import { journeyAt, LEG_KINDS, LEG_LABELS } from './introScene';
import { frameAt, INTRO_MS } from './introTimeline';
import { createJourneyWorld } from './introWorld';

/**
 * The MoveAU opening. First the journey, a lit and shadowed 3D world drawn
 * in WebGL at the screen's own pixel density (`introWorld.ts`; a flat
 * drawing, `introDraw.ts`, stands in where WebGL is not available): a
 * traveller gets into a car, boards a train, a metro, a light rail and a
 * ferry, and steps off at a suburb by the water in the rain. Then the Quantari
 * Signature card as TheatreSync plays it (a breathing gold glow, the mark
 * with a light sweeping across it, the title blooming in, the line, the
 * tagline, one swell, a fade) with embers rising. Driven by the screen's own
 * clock (requestAnimationFrame, so 60 frames a second on a 60 Hz screen and
 * more on faster ones), not CSS animations, so it plays in full with battery
 * saver or "remove animations" on. A tap ends it.
 */
export function Intro({ onDone }: { onDone: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const done = useRef(false);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const q = <T extends HTMLElement>(name: string) => el.querySelector<T>(`[data-i="${name}"]`)!;
    const glow = q('glow');
    const halo = q('halo');
    const journey = q<HTMLCanvasElement>('journey');
    const caption = q('caption');
    const captionLabel = q('caption-label');
    const dots = Array.from(caption.querySelectorAll<HTMLElement>('.intro-dot'));
    const world = createJourneyWorld(journey);
    // The flat stand-in draws its own fade, so its canvas stays visible.
    if (!world) journey.style.opacity = '1';
    const mark = q('mark');
    const sheen = q('sheen');
    const eyebrow = q('eyebrow');
    const title = q('title');
    const bloom = q('bloom');
    const line = q('line');
    const tag = q('tag');
    const veil = q('veil');
    const column = q('column');
    const fx = q<HTMLCanvasElement>('fx');
    const ctx = fx.getContext('2d');

    // Embers: one soft sprite drawn many times (cheap).
    const sprite = document.createElement('canvas');
    sprite.width = sprite.height = 64;
    const sc = sprite.getContext('2d');
    if (sc) {
      const g = sc.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, 'rgba(255,246,214,1)');
      g.addColorStop(0.09, 'rgba(255,222,150,1)');
      g.addColorStop(0.16, 'rgba(255,170,70,.55)');
      g.addColorStop(0.4, 'rgba(255,140,40,.16)');
      g.addColorStop(1, 'rgba(255,120,30,0)');
      sc.fillStyle = g;
      sc.fillRect(0, 0, 64, 64);
    }
    let seed = 20261208;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    const embers = Array.from({ length: 70 }, () => ({ x: rnd(), life: 2_500 + rnd() * 4_000, phase: rnd(), rise: 0.35 + rnd() * 0.5, sway: 10 + rnd() * 50, r: 1.4 + rnd() * 2.6, flicker: 3 + rnd() * 9, fp: rnd() * Math.PI * 2 }));

    const size = () => {
      // Full pixel density (up to 3×), so the journey is as sharp as the screen.
      const scale = Math.min(3, window.devicePixelRatio || 1);
      fx.width = Math.round(el.clientWidth * scale);
      fx.height = Math.round(el.clientHeight * scale);
      if (world) world.resize(el.clientWidth, el.clientHeight);
      else {
        journey.width = fx.width;
        journey.height = fx.height;
      }
    };
    size();
    addEventListener('resize', size);

    const rise = (node: HTMLElement, p: number) => {
      node.style.opacity = p.toFixed(3);
      node.style.transform = `translateY(${((1 - p) * 24).toFixed(1)}px)`;
    };

    let raf = 0;
    let started = 0;
    const finish = () => {
      if (done.current) return;
      done.current = true;
      cancelAnimationFrame(raf);
      removeEventListener('resize', size);
      world?.dispose();
      onDone();
    };
    const loop = (now: number) => {
      if (!started) started = now;
      const t = now - started;
      const f = frameAt(t);
      const w = (2 * Math.PI * t) / 8_000;
      const breath = 0.5 + 0.5 * Math.sin(w * 2 - 1.2);
      glow.style.opacity = Math.min(1, f.glow * (0.7 + 0.3 * breath) * f.out).toFixed(3);
      glow.style.transform = `translate(${(30 * Math.sin(w)).toFixed(1)}px,${(12 * Math.sin(w * 2 + 0.7)).toFixed(1)}px) scale(${(0.97 + 0.06 * breath + 0.1 * f.swell).toFixed(3)})`;
      halo.style.opacity = Math.min(1, f.bloom * (0.6 + 0.4 * breath) * (1 + 0.8 * f.swell) * f.out).toFixed(3);
      // The journey, then the card over it.
      if (world) world.render(t, f.scene);
      else drawJourney(journey, t, f.scene);
      const j = journeyAt(t);
      const legIndex = j.phase === 'leg' ? j.index : j.phase === 'arrival' ? LEG_KINDS.length : -1;
      caption.style.opacity = legIndex >= 0 ? Math.min(1, f.scene * (j.phase === 'leg' || j.phase === 'arrival' ? j.wipe : 0) * 1.4).toFixed(3) : '0';
      if (legIndex >= 0) {
        const label = j.phase === 'leg' ? LEG_LABELS[j.kind].toUpperCase() : 'ARRIVED';
        if (captionLabel.textContent !== label) captionLabel.textContent = label;
        dots.forEach((dot, i) => dot.classList.toggle('is-on', i <= legIndex));
      }
      // The mark turns into place in three dimensions, then a light sweeps across it.
      mark.style.opacity = (f.mark * f.out).toFixed(3);
      mark.style.transform = `perspective(700px) rotateY(${(-55 * (1 - f.mark)).toFixed(2)}deg) rotateX(${(18 * (1 - f.mark)).toFixed(2)}deg) translateZ(${(-120 * (1 - f.mark)).toFixed(1)}px) scale(${(0.9 + 0.1 * f.mark + 0.04 * f.swell).toFixed(3)})`;
      const s = f.sheen;
      sheen.style.opacity = s > 0 && s < 1 ? Math.sin(Math.PI * s).toFixed(3) : '0';
      sheen.style.transform = `translateX(${(-60 + 220 * s).toFixed(1)}%) skewX(-18deg)`;
      rise(eyebrow, f.eyebrow * f.out);
      rise(title, f.title * f.out);
      title.style.textShadow = `0 0 ${(12 + 44 * f.bloom + 24 * f.swell).toFixed(0)}px rgba(232,184,74,${Math.min(1, 0.25 + 0.45 * f.bloom + 0.25 * f.swell).toFixed(3)})`;
      bloom.style.opacity = (f.bloom * f.out).toFixed(3);
      line.style.transform = `scaleX(${f.line.toFixed(3)})`;
      line.style.opacity = f.out.toFixed(3);
      rise(tag, f.tag * f.out);
      column.style.opacity = f.out.toFixed(3);
      veil.style.opacity = f.veil.toFixed(3);
      if (ctx) {
        const W = fx.width;
        const H = fx.height;
        const px = W / Math.max(1, el.clientWidth);
        ctx.clearRect(0, 0, W, H);
        for (const e of embers) {
          const u = ((t / e.life) + e.phase) % 1;
          const a = Math.pow(Math.sin(Math.PI * u), 1.4) * (0.7 + 0.3 * Math.sin(w * e.flicker + e.fp)) * f.glow * f.out;
          if (a < 0.01) continue;
          const r = e.r * 5 * (1 - 0.35 * u) * px;
          const x = e.x * W + (e.sway * Math.sin(2 * Math.PI * u * 2 + e.fp) + 20 * u * Math.sin(e.fp)) * px;
          const y = H * (1.02 - e.rise * u);
          ctx.globalAlpha = Math.min(1, a);
          ctx.drawImage(sprite, x - r, y - r, r * 2, r * 2);
        }
        ctx.globalAlpha = 1;
      }
      if (t >= INTRO_MS) finish();
      else raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      removeEventListener('resize', size);
      world?.dispose();
    };
  }, [onDone]);

  return (
    <div
      className="intro"
      ref={root}
      role="img"
      aria-label="MoveAU, by Quantari Solutions"
      onPointerDown={() => {
        if (done.current) return;
        done.current = true;
        onDone();
      }}
    >
      <div className="intro-glow" data-i="glow" />
      <canvas className="intro-journey" data-i="journey" aria-hidden="true" />
      <canvas className="intro-fx" data-i="fx" aria-hidden="true" />
      <div className="intro-caption" data-i="caption" aria-hidden="true">
        <span className="intro-caption-label" data-i="caption-label" />
        <span className="intro-dots">
          {[...LEG_KINDS, 'arrival'].map((k) => <span key={k} className="intro-dot" />)}
        </span>
      </div>
      <div className="intro-column" data-i="column">
        <div className="intro-mark" data-i="mark">
          <img src={`${import.meta.env.BASE_URL}moveau-mark.png`} alt="" width={150} height={150} draggable={false} />
          <span className="intro-sheen" data-i="sheen" />
        </div>
        <div className="intro-eyebrow" data-i="eyebrow">QUANTARI SOLUTIONS PRESENTS</div>
        <div className="intro-title-wrap">
          <span className="intro-halo" data-i="halo" />
          <span className="intro-bloom" data-i="bloom" />
          <div className="intro-title" data-i="title">MoveAU</div>
        </div>
        <div className="intro-line" data-i="line" />
        <div className="intro-tag" data-i="tag">Every way to move across Australia</div>
      </div>
      <div className="intro-veil" data-i="veil" />
    </div>
  );
}
