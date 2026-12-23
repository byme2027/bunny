import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  Carrot,
  Clock,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
} from "lucide-react";
import { formatTime } from "@/game/format";
import { GEM_COUNT } from "@/game/maze";
import type { MazeGame, Snapshot } from "@/game/engine";

const INITIAL: Snapshot = {
  phase: "start",
  timeMs: 0,
  gems: 0,
  gemTotal: GEM_COUNT,
  bestMs: null,
  seed: 0,
  muted: false,
  record: false,
  ready: false,
  error: null,
};

function preferTouchControls(): boolean {
  if (typeof window === "undefined") return false;
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const noHover = window.matchMedia("(hover: none)").matches;
  const shortSide = Math.min(window.innerWidth, window.innerHeight);
  return coarse || noHover || shortSide <= 560;
}

export function MazeView() {
  const viewRef = useRef<HTMLCanvasElement>(null);
  const mapRef = useRef<HTMLCanvasElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const gameRef = useRef<MazeGame | null>(null);
  const mainRef = useRef<HTMLElement>(null);
  const [snap, setSnap] = useState<Snapshot>(INITIAL);
  const [touchHud, setTouchHud] = useState(false);

  useEffect(() => {
    const sync = () => setTouchHud(preferTouchControls());
    sync();
    const coarse = window.matchMedia("(pointer: coarse)");
    const hover = window.matchMedia("(hover: none)");
    coarse.addEventListener("change", sync);
    hover.addEventListener("change", sync);
    window.addEventListener("resize", sync);
    const latch = (event: PointerEvent) => {
      if (event.pointerType === "touch") setTouchHud(true);
    };
    window.addEventListener("pointerdown", latch, { passive: true });
    return () => {
      coarse.removeEventListener("change", sync);
      hover.removeEventListener("change", sync);
      window.removeEventListener("resize", sync);
      window.removeEventListener("pointerdown", latch);
    };
  }, []);

  useEffect(() => {
    gameRef.current?.setTouchPlay(touchHud);
  }, [touchHud, snap.ready]);

  useEffect(() => {
    const view = viewRef.current;
    const map = mapRef.current;
    if (!view || !map) return;
    let alive = true;
    let game: MazeGame | null = null;
    void import("@/game/engine").then(({ createGame }) => {
      if (!alive) return;
      game = createGame(view, map, {
        onSnapshot: (next) => {
          if (alive) setSnap(next);
        },
        onTime: (ms) => {
          if (timeRef.current) timeRef.current.textContent = formatTime(ms);
        },
      });
      gameRef.current = game;
      game.setTouchPlay(preferTouchControls());
    });
    return () => {
      alive = false;
      game?.dispose();
      gameRef.current = null;
    };
  }, []);

  const playing = snap.phase === "play";
  const showMap = snap.phase === "play" || snap.phase === "pause";

  return (
    <main
      ref={mainRef}
      className="game-shell fixed inset-0 h-dvh w-full overflow-hidden bg-paper text-ink select-none"
    >
      <canvas
        ref={viewRef}
        className="absolute inset-0 h-full w-full touch-none"
        aria-label="Bunny Maze, a rabbit in the garden maze"
      />
      <div className="vignette pointer-events-none absolute inset-0" />
      <canvas
        ref={mapRef}
        aria-label="Explored maze map"
        className={`map-frame pointer-events-none absolute z-30 aspect-square w-24 rounded-lg border-2 border-paper sm:w-40 ${
          showMap ? "" : "hidden"
        }`}
        style={{
          top: "max(0.75rem, env(safe-area-inset-top))",
          right: "max(0.75rem, env(safe-area-inset-right))",
        }}
      />

      <header
        className={`pointer-events-none absolute inset-x-0 top-0 z-40 flex items-start justify-between gap-3 ${
          showMap ? "pr-32 sm:pr-52" : ""
        }`}
        style={{
          paddingTop: "max(0.75rem, env(safe-area-inset-top))",
          paddingLeft: "max(0.75rem, env(safe-area-inset-left))",
          paddingRight: showMap ? undefined : "max(0.75rem, env(safe-area-inset-right))",
        }}
      >
        <div className={`flex flex-col gap-2 ${showMap ? "" : "hidden"}`}>
          <div className="panel pointer-events-auto flex items-center gap-2 rounded-full px-3 py-2 text-sm font-medium">
            <Clock className="size-4 text-coral" aria-hidden="true" />
            <span ref={timeRef}>0:00.0</span>
          </div>
          <div className="panel flex items-center gap-2 rounded-full px-3 py-2 text-sm font-medium">
            <Carrot className="size-4 text-honey" aria-hidden="true" />
            <span>
              {snap.gems}/{snap.gemTotal}
            </span>
          </div>
        </div>
        <div className="pointer-events-auto ml-auto flex gap-2">
          <IconButton label={snap.muted ? "Unmute" : "Mute"} onClick={() => gameRef.current?.toggleMute()}>
            {snap.muted ? <VolumeX className="size-5" /> : <Volume2 className="size-5" />}
          </IconButton>
          {playing ? (
            <IconButton label="Pause" onClick={() => gameRef.current?.pause()}>
              <Pause className="size-5" />
            </IconButton>
          ) : null}
        </div>
      </header>

      {playing ? <Joystick gameRef={gameRef} /> : null}
      {playing && (touchHud || preferTouchControls()) ? <MobilePlay mainRef={mainRef} gameRef={gameRef} /> : null}

      {snap.phase === "start" ? (
        <div className="absolute inset-0 z-30 flex flex-col justify-end overflow-y-auto">
          <div className="title-stage pointer-events-none absolute inset-0" />
          <div className="rise relative z-10 mx-auto flex w-full max-w-sm flex-col items-center px-6 pt-28 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
            <img
              src="/bunny-menu.jpg"
              alt="A low-poly cream rabbit holding a lantern"
              className="bunny-bob title-mark"
            />
            <div className="title-ground" aria-hidden="true" />
            <p className="mt-4 text-xs font-semibold tracking-wide text-honey uppercase">Sunlit garden</p>
            <h1 className="title-name mt-1 text-center font-display text-5xl font-semibold text-balance sm:text-6xl">
              Bunny Maze
            </h1>
            <p className="mt-2 text-center text-sm leading-relaxed text-paper/80">
              Hop the hedges. Pocket the carrots. Find the pavilion.
            </p>
            <div className="mt-6 flex w-full flex-col gap-2">
              <button
                type="button"
                className="min-h-12 rounded-full bg-coral px-6 text-base font-semibold text-paper disabled:opacity-60"
                disabled={!snap.ready || Boolean(snap.error)}
                onClick={() => {
                  gameRef.current?.setTouchPlay(touchHud || preferTouchControls());
                  gameRef.current?.start();
                }}
              >
                {snap.error ? "Can’t start" : snap.ready ? "Start" : "Lighting the hedges…"}
              </button>
              <button
                type="button"
                className="min-h-11 rounded-full border border-paper/30 px-6 text-sm font-semibold text-paper disabled:opacity-60"
                disabled={!snap.ready}
                onClick={() => gameRef.current?.newMaze(false)}
              >
                Different maze
              </button>
            </div>
            <p className="mt-4 text-center text-xs text-paper/70">
              {snap.bestMs != null ? `Best wander ${formatTime(snap.bestMs)} · ` : ""}
              Hollow {snap.seed || "—"}
            </p>
            {snap.error ? <p className="mt-2 text-center text-sm text-honey">{snap.error}</p> : null}
          </div>
        </div>
      ) : null}

      {snap.phase === "pause" ? (
        <Overlay>
          <h2 className="font-display text-4xl font-semibold">Paused</h2>
          <p className="mt-2 text-ink/70">
            {formatTime(snap.timeMs)} · {snap.gems}/{snap.gemTotal} carrots
          </p>
          <div className="mt-6 flex flex-col gap-2">
            <button
              type="button"
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-coral px-6 font-semibold text-paper"
              onClick={() => {
                gameRef.current?.setTouchPlay(touchHud || preferTouchControls());
                gameRef.current?.resume();
              }}
            >
              <Play className="size-4" aria-hidden="true" />
              Resume
            </button>
            <button
              type="button"
              className="min-h-11 rounded-full border border-ink/15 px-6 text-sm font-semibold"
              onClick={() => gameRef.current?.newMaze(false)}
            >
              New maze
            </button>
          </div>
        </Overlay>
      ) : null}

      {snap.phase === "win" ? (
        <Overlay>
          <p className="text-sm font-semibold tracking-wide text-coral uppercase">
            {snap.record ? "New best wander" : "The hollow opens"}
          </p>
          <h2 className="mt-1 font-display text-4xl font-semibold text-balance">
            {snap.gems === snap.gemTotal ? "Every carrot" : "You found the pavilion"}
          </h2>
          <p className="mt-3 text-ink/70">
            {formatTime(snap.timeMs)} · {snap.gems}/{snap.gemTotal} carrots
            {snap.bestMs != null ? ` · best ${formatTime(snap.bestMs)}` : ""}
          </p>
          <div className="mt-6 flex flex-col gap-2">
            <button
              type="button"
              className="min-h-12 rounded-full bg-coral px-6 font-semibold text-paper"
              onClick={() => gameRef.current?.newMaze(true)}
            >
              Wander again
            </button>
            <button
              type="button"
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-ink/15 px-6 text-sm font-semibold"
              onClick={() => gameRef.current?.retry(true)}
            >
              <RotateCcw className="size-4" aria-hidden="true" />
              Retry this hollow
            </button>
          </div>
        </Overlay>
      ) : null}
    </main>
  );
}

function Joystick({ gameRef }: { gameRef: RefObject<MazeGame | null> }) {
  const padRef = useRef<HTMLDivElement>(null);
  const knobRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const pad = padRef.current;
    if (!pad) return;
    const radius = 46;
    let active: number | null = null;

    const place = (dx: number, dy: number, sprint: boolean) => {
      const knob = knobRef.current;
      if (!knob) return;
      const dist = Math.hypot(dx, dy) || 1;
      const scale = Math.min(radius, dist) / dist;
      knob.style.transform = `translate(calc(-50% + ${dx * scale}px), calc(-50% + ${dy * scale}px))`;
      knob.style.background = sprint ? "var(--color-honey)" : "var(--color-coral)";
    };

    const apply = (clientX: number, clientY: number) => {
      const rect = pad.getBoundingClientRect();
      const dx = clientX - (rect.left + rect.width / 2);
      const dy = clientY - (rect.top + rect.height / 2);
      const dist = Math.hypot(dx, dy);
      const mag = Math.min(1, dist / radius);
      let sx = dist > 0 ? (dx / dist) * mag : 0;
      let sy = dist > 0 ? (-dy / dist) * mag : 0;
      const dead = 0.16;
      const m = Math.hypot(sx, sy);
      if (m < dead) {
        sx = 0;
        sy = 0;
      } else {
        const renorm = (m - dead) / (1 - dead) / m;
        sx *= renorm;
        sy *= renorm;
      }
      place(dx, dy, sy > 0.82);
      gameRef.current?.setStick(sx, sy);
    };

    const down = (event: PointerEvent) => {
      active = event.pointerId;
      try {
        pad.setPointerCapture(event.pointerId);
      } catch {
        /* still track moves on the pad */
      }
      apply(event.clientX, event.clientY);
      event.preventDefault();
      event.stopPropagation();
    };
    const move = (event: PointerEvent) => {
      if (active !== event.pointerId) return;
      apply(event.clientX, event.clientY);
      event.preventDefault();
    };
    const up = (event: PointerEvent) => {
      if (active !== event.pointerId) return;
      active = null;
      gameRef.current?.setStick(0, 0);
      place(0, 0, false);
    };

    pad.addEventListener("pointerdown", down);
    pad.addEventListener("pointermove", move);
    pad.addEventListener("pointerup", up);
    pad.addEventListener("pointercancel", up);
    return () => {
      pad.removeEventListener("pointerdown", down);
      pad.removeEventListener("pointermove", move);
      pad.removeEventListener("pointerup", up);
      pad.removeEventListener("pointercancel", up);
      gameRef.current?.setStick(0, 0);
    };
  }, [gameRef]);

  return (
    <div
      ref={padRef}
      data-ui="joystick"
      role="application"
      aria-label="Move joystick"
      className="absolute z-30 size-32 touch-none rounded-full border-2 border-paper/50 bg-ink/35 shadow-[0_12px_30px_rgba(36,48,40,0.28)]"
      style={{
        left: "50%",
        bottom: "max(1.15rem, env(safe-area-inset-bottom))",
        transform: "translateX(-50%)",
      }}
    >
      <div
        ref={knobRef}
        className="pointer-events-none absolute top-1/2 left-1/2 size-14 rounded-full bg-coral"
        style={{ transform: "translate(-50%, -50%)" }}
      />
    </div>
  );
}

function MobilePlay({
  mainRef,
  gameRef,
}: {
  mainRef: RefObject<HTMLElement | null>;
  gameRef: RefObject<MazeGame | null>;
}) {
  const lookId = useRef<number | null>(null);
  const lookAt = useRef({ x: 0, y: 0 });

  useEffect(() => {
    const root = mainRef.current;
    if (!root) return;
    gameRef.current?.setTouchPlay(true);

    const onDown = (event: PointerEvent) => {
      if (event.pointerType === "mouse") return;
      const target = event.target;
      if (target instanceof Element && target.closest("button, a, input, textarea, header, [data-ui=joystick]")) {
        return;
      }
      if (lookId.current != null) return;
      lookId.current = event.pointerId;
      lookAt.current = { x: event.clientX, y: event.clientY };
      try {
        root.setPointerCapture(event.pointerId);
      } catch {
        /* moves still arrive on most phones */
      }
      event.preventDefault();
    };

    const onMove = (event: PointerEvent) => {
      if (lookId.current !== event.pointerId) return;
      const dx = event.clientX - lookAt.current.x;
      const dy = event.clientY - lookAt.current.y;
      lookAt.current = { x: event.clientX, y: event.clientY };
      if (dx !== 0 || dy !== 0) gameRef.current?.addLook(dx, dy, true);
      event.preventDefault();
    };

    const onUp = (event: PointerEvent) => {
      if (lookId.current === event.pointerId) lookId.current = null;
    };

    root.addEventListener("pointerdown", onDown, { capture: true, passive: false });
    root.addEventListener("pointermove", onMove, { capture: true, passive: false });
    root.addEventListener("pointerup", onUp, { capture: true });
    root.addEventListener("pointercancel", onUp, { capture: true });
    return () => {
      root.removeEventListener("pointerdown", onDown, { capture: true });
      root.removeEventListener("pointermove", onMove, { capture: true });
      root.removeEventListener("pointerup", onUp, { capture: true });
      root.removeEventListener("pointercancel", onUp, { capture: true });
    };
  }, [gameRef, mainRef]);

  return null;
}

function Overlay({ children }: { children: ReactNode }) {
  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center overflow-y-auto p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]">
      <div className="panel rise w-full max-w-md rounded-lg px-5 py-5 sm:px-8 sm:py-8">{children}</div>
    </div>
  );
}

function IconButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="panel inline-flex size-11 items-center justify-center rounded-full text-ink"
    >
      {children}
    </button>
  );
}
