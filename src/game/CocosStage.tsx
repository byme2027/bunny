import { useEffect, useRef } from "react";
import { previewPathPrefix } from "@/lib/preview-path-prefix";

const PORT_ID = /^\/hds-[a-z0-9]+-\d+-[a-z0-9]+(?=\/|$)/i;

type BunnyState = {
  title?: string;
  hint?: string;
  status?: string;
  playing?: boolean;
  stickX?: number;
  stickY?: number;
  cells?: string;
  cols?: number;
  rows?: number;
  px?: number;
  pz?: number;
  exitX?: number;
  exitZ?: number;
};

type CcModule = {
  game: {
    init: (options: Record<string, unknown>) => Promise<void>;
    run: (onStart: () => void) => void;
  };
};

function cocosUrl(file: string) {
  const prefix =
    previewPathPrefix(window.location.hostname, window.location.pathname) ??
    PORT_ID.exec(window.location.pathname)?.[0] ??
    "";
  return `${prefix}/cocos/${file}`;
}

function loadScript(src: string) {
  return new Promise<void>((resolve, reject) => {
    const selector = `script[data-cocos="${CSS.escape(src)}"]`;
    if (document.querySelector(selector)) {
      resolve();
      return;
    }
    const script = document.createElement("script");
    script.src = src;
    script.async = false;
    script.dataset.cocos = src;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Không tải được ${fileName(src)}`));
    document.body.appendChild(script);
  });
}

function fileName(src: string) {
  const path = src.split("?")[0] ?? src;
  return path.slice(path.lastIndexOf("/") + 1);
}

/** Cocos Creator 3D, in this page. A nested iframe stays blank in the live preview. */
export function CocosStage() {
  const hostRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const hintRef = useRef<HTMLParagraphElement>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef<HTMLDivElement>(null);
  const knobRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let frame = 0;

    const paintMap = (state: BunnyState) => {
      const map = mapRef.current;
      if (!map) return;
      const show = Boolean(state.playing && state.cells);
      map.style.display = show ? "block" : "none";
      if (!show) return;
      const ctx = map.getContext("2d");
      if (!ctx) return;
      const cols = state.cols || 11;
      const rows = state.rows || 11;
      const cell = 10;
      const ox = (132 - cols * cell) * 0.5;
      const oy = (132 - rows * cell) * 0.5;
      ctx.clearRect(0, 0, 132, 132);
      const cells = state.cells || "";
      for (let z = 0; z < rows; z++) {
        for (let x = 0; x < cols; x++) {
          if (cells[z * cols + x] !== "1") continue;
          const here = x === state.px && z === state.pz;
          const exit = x === state.exitX && z === state.exitZ;
          ctx.fillStyle = here ? "#9d3828" : exit ? "#e6a21a" : "#f6efe2";
          ctx.fillRect(ox + x * cell + 1, oy + z * cell + 1, cell - 2, cell - 2);
        }
      }
    };

    const paint = () => {
      const state = (globalThis as { __bunny?: BunnyState }).__bunny;
      if (state && menuRef.current && titleRef.current && hintRef.current && statusRef.current && stickRef.current && knobRef.current) {
        const menu = !state.playing;
        menuRef.current.style.display = menu ? "block" : "none";
        titleRef.current.textContent = state.title || "Bunny Maze";
        hintRef.current.textContent = state.hint || "";
        statusRef.current.style.display = state.playing ? "block" : "none";
        statusRef.current.textContent = state.status || "";
        stickRef.current.style.display = state.playing ? "block" : "none";
        const x = (state.stickX || 0) * 46;
        const y = -(state.stickY || 0) * 46;
        knobRef.current.style.transform = `translate(${x}px, ${y}px)`;
        paintMap(state);
      }
      frame = requestAnimationFrame(paint);
    };
    frame = requestAnimationFrame(paint);

    const fail = (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      if (hintRef.current) hintRef.current.textContent = message;
      console.error(error);
    };

    const boot = async () => {
      const flag = globalThis as { __bunnyBoot?: boolean; __cocosWeb?: boolean; __cc?: CcModule; System?: { import: (url: string) => Promise<CcModule> }; BunnyGame?: { mount: () => void } };
      if (flag.__bunnyBoot && document.getElementById("GameCanvas")) return;
      flag.__bunnyBoot = true;
      flag.__cocosWeb = true;
      if (!document.getElementById("GameCanvas")) {
        const canvas = document.createElement("canvas");
        canvas.id = "GameCanvas";
        canvas.tabIndex = 0;
        canvas.style.display = "block";
        canvas.style.touchAction = "none";
        host.appendChild(canvas);
      }
      try {
        if (!flag.System) await loadScript(cocosUrl("system.min.js"));
        const cc = await flag.System!.import(cocosUrl("cc.js"));
        flag.__cc = cc;
        await cc.game.init({
          frameRate: 60,
          exactFitScreen: true,
          showFPS: false,
          overrideSettings: {
            screen: { exactFitScreen: true, frameRate: 60 },
            profiling: { showFPS: false },
          },
        });
        await new Promise<void>((resolve, reject) => {
          cc.game.run(() => {
            loadScript(cocosUrl("game.js?v=4"))
              .then(() => {
                if (!flag.BunnyGame) throw new Error("Không mở được khu vườn");
                flag.BunnyGame.mount();
                resolve();
              })
              .catch(reject);
          });
        });
      } catch (error) {
        flag.__bunnyBoot = false;
        fail(error);
      }
    };

    void boot();
    const focus = () => document.getElementById("GameCanvas")?.focus();
    host.addEventListener("pointerdown", focus);
    return () => {
      cancelAnimationFrame(frame);
      host.removeEventListener("pointerdown", focus);
    };
  }, []);

  return (
    <div className="fixed inset-0 overflow-hidden bg-[#f6efe2]" style={{ touchAction: "none" }}>
      <div ref={hostRef} className="absolute inset-0" />
      <div className="pointer-events-none absolute inset-0">
        <div
          ref={menuRef}
          className="absolute left-1/2 top-[28%] w-[min(92vw,28rem)] -translate-x-1/2 rounded-[28px] bg-[#243028]/80 px-8 py-7 text-center text-[#f6efe2] shadow-[0_18px_50px_rgba(36,48,40,0.28)]"
        >
          <h1 ref={titleRef} className="font-display text-[clamp(2.6rem,9vw,4.2rem)] leading-none tracking-tight">
            Bunny Maze
          </h1>
          <p ref={hintRef} className="mt-3 text-lg">
            Tap to start
          </p>
        </div>
        <canvas ref={mapRef} width={132} height={132} className="absolute left-4 top-4 hidden h-[132px] w-[132px] rounded-[18px] bg-[#243028]/80" />
        <div ref={statusRef} className="absolute left-1/2 top-[18px] hidden -translate-x-1/2 rounded-full bg-[#243028]/75 px-6 py-2.5 text-lg font-semibold text-[#f6efe2]" />
        <div ref={stickRef} className="absolute bottom-[92px] left-1/2 hidden h-[156px] w-[156px] -translate-x-1/2 rounded-full border-[6px] border-[#f6efe2]/85 bg-[#243028]/35">
          <div ref={knobRef} className="absolute left-1/2 top-1/2 -mt-[34px] -ml-[34px] h-[68px] w-[68px] rounded-full bg-[#9d3828]" />
        </div>
      </div>
    </div>
  );
}
