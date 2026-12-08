import { useEffect, useRef } from 'react';
import { frameAt, INTRO_MS } from './introTimeline';

/**
 * The MoveAU opening: the Quantari Signature card as TheatreSync plays it
 * (pure black, a breathing gold glow, the mark with a light sweeping across
 * it, the title blooming in, the line, the tagline, one swell, a fade), with
 * MoveAU's own scene in three dimensions behind it: a road grid laid flat to
 * the horizon that the camera glides over, a gold route drawing itself
 * towards the viewer, and embers rising. Drawn by the phone's graphics chip:
 * each frame only moves things (transform) or changes transparency
 * (opacity). Driven by the screen's own clock, not CSS animations, so it
 * plays in full with battery saver or "remove animations" on. A tap ends it.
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
    const scene = q('scene');
    const grid = q('grid');
    const mark = q('mark');
    const sheen = q('sheen');
    const eyebrow = q('eyebrow');
    const title = q('title');
    const bloom = q('bloom');
    const line = q('line');
    const tag = q('tag');
    const veil = q('veil');
    const column = q('column');
    const route = q<SVGPathElement & HTMLElement>('route');
    const dot = q('dot');
    const fx = q<HTMLCanvasElement>('fx');
    const ctx = fx.getContext('2d');
    const routeLength = (route as unknown as SVGPathElement).getTotalLength();
    (route as unknown as SVGPathElement).style.strokeDasharray = `${routeLength}`;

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
      const scale = Math.min(2, window.devicePixelRatio || 1);
      fx.width = Math.round(el.clientWidth * scale);
      fx.height = Math.round(el.clientHeight * scale);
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
      // The camera glides forward and settles; the grid rolls towards the viewer.
      scene.style.opacity = (f.scene * f.out).toFixed(3);
      scene.style.transform = `perspective(900px) rotateX(${(62 - 4 * f.scene).toFixed(2)}deg) translateZ(${(-320 + 320 * f.scene).toFixed(1)}px) translateY(${(60 * (1 - f.scene)).toFixed(1)}px)`;
      grid.style.transform = `translateY(${((t / 18) % 80).toFixed(1)}px)`;
      (route as unknown as SVGPathElement).style.strokeDashoffset = `${(routeLength * (1 - f.scene)).toFixed(1)}`;
      const at = (route as unknown as SVGPathElement).getPointAtLength(routeLength * f.scene);
      dot.style.transform = `translate(${at.x.toFixed(1)}px,${at.y.toFixed(1)}px) scale(${(0.8 + 0.4 * breath).toFixed(3)})`;
      dot.style.opacity = (f.scene > 0.02 ? f.out : 0).toFixed(3);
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
      <div className="intro-scene" data-i="scene">
        <div className="intro-grid" data-i="grid" />
        <svg className="intro-route" viewBox="0 0 400 600" aria-hidden="true">
          <defs>
            <linearGradient id="intro-route-gold" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#f0c44c" stopOpacity="0.15" />
              <stop offset="0.6" stopColor="#f0c44c" />
              <stop offset="1" stopColor="#ffe9a8" />
            </linearGradient>
          </defs>
          <path data-i="route" d="M 200 0 C 205 120, 120 170, 110 260 S 260 360, 240 450 S 190 560, 200 600" fill="none" stroke="url(#intro-route-gold)" strokeWidth="6" strokeLinecap="round" />
          <circle data-i="dot" r="6" fill="#fff4cc" style={{ filter: 'drop-shadow(0 0 10px #f0c44c)' }} />
        </svg>
      </div>
      <canvas className="intro-fx" data-i="fx" aria-hidden="true" />
      <div className="intro-column" data-i="column">
        <div className="intro-mark" data-i="mark">
          <img src={`${import.meta.env.BASE_URL}quantari-cube.png`} alt="" width={125} height={160} draggable={false} />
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
