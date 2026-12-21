/**
 * Marcocos (https://www.andreburnier.com/project/marcacos)
 * @author ANDRÉ BURNIER - www.andreburnier.com, @burnier, 2020
 * Modified by Eana Hufwe for Project Lyricova
 */

import Matter from "matter-js";
import type { Body } from "matter-js";
import MatterAttractors from "matter-attractors";
import { parse, type Font, type Path } from "opentype.js";
import { useEffect, useRef, useState } from "react";
import classes from "./Marcacos.module.scss";
import { relayout } from "../../frontendUtils/relayout";
import type { ScreensaverProps } from "@/app/(public)/screensavers/screensaverData";

const { Engine, World, Bodies, Runner } = Matter;

// not a react hook
// eslint-disable-next-line react-hooks/rules-of-hooks
Matter.use(MatterAttractors);
MatterAttractors.Attractors.gravityConstant = 0.5;

const enBase =
  "etonaishrldumygwfc,.IbpvkA‘’TW”“SEB?-jLVO!CP:zYF—NMDHRxU();GJ@=…{q/";
const jaBase =
  "いのなてたもにかるられでをっうしだはとくがまんりこけそよえき僕すつ、どー君さあわ見歌世？」せ何「界じめ日ち一イ出人ゃク生来今みボ声ンば言ろロラ夢無！明誰時タt。s気（）分げおず知間へ・空ね思や終届想中全遠ッ色y音心…トょ上g消スカキ前私自びドミ手意ル目ほ忘ア事ハ未べ続マシ葉待リぶ変度ひ向コ回ぐ味願む笑泣大合聞メノサ先存在楽止夜方ダ感光テゆ望残フモ実響現バ過良込足少唄";
const zhBase =
  "的我是一不在你了就那到有也吧，這能出都想歌要世人啊來「」無只下界著如自而去呢以會中明好这之？音天此然上唱起為道地事所看着心聲樣什時麼。来得己知前將個已何向嗎與s感像過！生定直意法被声会为全望未開次因沒样同最空…大身方可即現見光話算說變消但對切情没般於成後个相夢无們很和使见回色經始點子多讓做再现失物裡連传又面今旋忘間存從用思正达等啦过遠果雖些終給们西實永白義打星停";

type ContextProps = ScreensaverProps & {
  onNewVerse?: (entryId: number) => void;
};

const dim = [26, 46, 53];
const bright = [255, 255, 255];

function lerp(start: number, end: number, amount: number) {
  return start + (end - start) * amount;
}

function measureLetter(
  font: Font,
  ctx: CanvasRenderingContext2D,
  char: string,
  size: number,
) {
  const glyph = font.charToGlyph(char);
  if (glyph.index !== 0) {
    // Preserve the control bounds used for collisions, not the tighter ink box.
    const { xMin, xMax, yMin, yMax } = glyph.getMetrics();
    const scale = size / font.unitsPerEm;
    const box = {
      x: xMin * scale,
      y: -yMax * scale,
      w: (xMax - xMin) * scale,
      h: (yMax - yMin) * scale,
    };
    if (Object.values(box).every(Number.isFinite) && box.w > 0 && box.h > 0) {
      return { glyph, box };
    }
  }

  // Missing glyphs use browser fallback. Even zero ink needs a finite body.
  const metrics = ctx.measureText(char);
  const x = -metrics.actualBoundingBoxLeft;
  const y = -metrics.actualBoundingBoxAscent;
  return {
    glyph: null,
    box: {
      x,
      y,
      w: Math.max(1, metrics.actualBoundingBoxRight - x),
      h: Math.max(1, metrics.actualBoundingBoxDescent - y),
    },
  };
}

function measureRows(text: string, sizer: HTMLSpanElement) {
  sizer.textContent = text;
  relayout(sizer, 1);
  const node = sizer.firstChild;
  const rows: [string, DOMRect][][] = [];
  if (!node) return rows;
  const range = document.createRange();
  // DOM ranges and match indices both use UTF-16 offsets.
  for (const match of text.matchAll(/\S/gu)) {
    const char = match[0];
    range.setStart(node, match.index);
    range.setEnd(node, match.index + char.length);
    const rect = range.getBoundingClientRect();
    const row = rows.at(-1);
    const last = row?.at(-1)?.[1];
    if (
      row &&
      last &&
      (rect.top === last.top || last.left === 0) &&
      rect.left > 0
    ) {
      row.push([char, rect]);
      // Safari can report the first CJK character after a wrap on the previous row.
      if (row[0][1].top !== row[1][1].top) {
        const first = row[0][1];
        row[0][1] = new DOMRect(
          first.x,
          row[1][1].y,
          first.width,
          first.height,
        );
      }
    } else {
      rows.push([[char, rect]]);
    }
  }
  return rows;
}

function startSketch(
  ctx: CanvasRenderingContext2D,
  sizer: HTMLSpanElement,
  font: Font,
  verses: ContextProps["verses"],
  onNewVerse: ContextProps["onNewVerse"],
) {
  const verseLines = verses.flatMap((verse) =>
    verse.text
      .replace(/——/g, "⸺")
      .replace(/\p{Zs}/gu, " ")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((text, index) => ({
        text,
        first: index === 0,
        entryId: verse.entryId,
      })),
  );
  if (!verseLines.length) return;

  const { canvas } = ctx;
  let width = canvas.clientWidth;
  let height = canvas.clientHeight;
  const typeSize = Math.max(width, height) * 0.05;
  const border = Math.min(width, height) * 0.05;
  sizer.style.fontSize = `${typeSize}px`;
  const engine = Engine.create();
  engine.gravity.x = 0;
  engine.gravity.y = 0;

  function outside(body: Body, margin: number) {
    const { x, y } = body.position;
    return (
      x > width - margin || x < margin || y > height - margin || y < margin
    );
  }

  const gravity = Bodies.circle(width / 2, height / 2, 0, {
    isStatic: true,
    plugin: {
      attractors: [
        (bodyA: Body, bodyB: Body) => {
          if (outside(bodyB, border)) {
            return {
              x: (bodyA.position.x - bodyB.position.x) * 2e-6,
              y: (bodyA.position.y - bodyB.position.y) * 2e-6,
            };
          }
        },
      ],
    },
  });
  const mouse = Bodies.circle(0, 0, 20, { isStatic: true, restitution: 1 });
  World.add(engine.world, [gravity, mouse]);
  const pointer = Matter.Vector.create();
  let layoutActiveLine: (() => void) | undefined;

  function movePointer(event: PointerEvent) {
    const rect = canvas.getBoundingClientRect();
    pointer.x = event.clientX - rect.left;
    pointer.y = event.clientY - rect.top;
  }

  function resize() {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    const density = Math.ceil(window.devicePixelRatio);
    canvas.width = width * density;
    canvas.height = height * density;
    ctx.setTransform(density, 0, 0, density, 0, 0);
    ctx.font = `${typeSize}px sans-serif`;
    Matter.Body.setPosition(gravity, { x: width / 2, y: height / 2 });
    layoutActiveLine?.();
  }

  class Letter {
    color = dim;
    path?: Path;
    speed = 0;
    body: Body;
    midX: number;
    midY: number;
    target?: Matter.Vector;

    constructor(
      readonly char: string,
      x: number,
      y: number,
    ) {
      const { glyph, box } = measureLetter(font, ctx, char, typeSize);
      this.midX = (box.w + box.x) * 0.5;
      this.midY = box.h * 0.5 - (box.y + box.h);
      this.path = glyph?.getPath(-this.midX, this.midY, typeSize);
      this.body = Bodies.rectangle(x + this.midX, y + this.midY, box.w, box.h, {
        frictionAir: 0.04,
        restitution: 0.3,
        angle: Math.random() * Math.PI * 4,
      });
      Matter.Body.setMass(this.body, 3);
      World.add(engine.world, this.body);
    }

    activate(x: number, y: number) {
      if (!this.target) Matter.Body.setStatic(this.body, true);
      this.target = { x: x + this.midX + 1, y: y - this.midY };
    }

    disable() {
      this.target = undefined;
      Matter.Body.setStatic(this.body, false);
      this.speed = 0;
    }

    draw() {
      const { body, target } = this;
      if (target) {
        this.speed = lerp(this.speed, 1, 0.005);
        const pos = {
          x: lerp(body.position.x, width / 2 + target.x, this.speed),
          y: lerp(body.position.y, height / 2 + target.y, this.speed),
        };
        const velocity = Matter.Vector.sub(pos, body.position);
        const angle = lerp(body.angle, 0, this.speed);
        const angularVelocity = body.angle - angle;
        Matter.Body.setAngle(body, angle);
        Matter.Body.setPosition(body, pos);
        Matter.Body.setVelocity(body, velocity);
        Matter.Body.setAngularVelocity(body, angularVelocity);
      }

      const end = target ? bright : dim;
      if (this.color !== end) {
        const next = this.color.map((channel, i) =>
          Math.round(lerp(channel, end[i], target ? 0.1 : 0.05)),
        );
        this.color = next.every((v, i) => v === this.color[i]) ? end : next;
      }
      ctx.save();
      ctx.translate(body.position.x, body.position.y);
      ctx.rotate(body.angle);
      if (this.path) {
        this.path.fill = `rgb(${this.color.join(",")})`;
        this.path.draw(ctx);
      } else {
        // Color glyphs ignore fill. Fade white over the zero-red background.
        ctx.globalAlpha = this.color[0] / 255;
        ctx.fillStyle = "white";
        ctx.fillText(this.char, -this.midX, this.midY);
      }
      ctx.restore();
    }
  }

  resize();
  let alphabet = "";
  if (verses.some((v) => v.language.startsWith("en"))) alphabet += enBase;
  if (verses.some((v) => v.language.startsWith("ja"))) alphabet += jaBase;
  if (verses.some((v) => v.language.startsWith("zh"))) alphabet += zhBase;
  if (!alphabet) alphabet = enBase;
  const letters = Array.from(
    { length: 180 },
    () =>
      new Letter(
        alphabet[Math.floor(Math.random() * alphabet.length)],
        Math.random() * width,
        Math.random() * height,
      ),
  );

  function takeLetter(char: string) {
    const reusable = letters.findIndex(
      (letter) =>
        !letter.target && letter.char === char && outside(letter.body, 0),
    );
    if (reusable >= 0) {
      const [letter] = letters.splice(reusable, 1);
      letters.push(letter);
      return letter;
    }
    const angle = Math.random() * Math.PI * 2;
    const radius = Math.max(width, height);
    const letter = new Letter(
      char,
      Math.sin(angle) * radius,
      Math.cos(angle) * radius,
    );
    let index = letters.findIndex((l) => !l.target && outside(l.body, 0));
    if (index < 0) index = letters.findIndex((l) => !l.target);
    if (index >= 0)
      World.remove(engine.world, letters.splice(index, 1)[0].body);
    letters.push(letter);
    return letter;
  }

  let lineIndex = 0;
  let timeout: ReturnType<typeof setTimeout>;
  function startLine() {
    const { text, first, entryId } = verseLines[lineIndex];
    lineIndex = (lineIndex + 1) % verseLines.length;
    if (first) onNewVerse?.(entryId);
    const active: Letter[] = [];
    layoutActiveLine = () => {
      const rows = measureRows(text, sizer);
      if (!rows.length) return;
      const top = Math.min(...rows[0].map(([, rect]) => rect.y + typeSize));
      const bottom = Math.max(
        ...rows[rows.length - 1].map(([, rect]) => rect.y),
      );
      const posY = (bottom - top) * 0.5;
      // Reflow the same bodies on resize without restarting their animation.
      let index = 0;
      for (const row of rows) {
        const rowWidth = row[row.length - 1][1].right - row[0][1].left;
        for (const [char, rect] of row) {
          const letter = (active[index++] ??= takeLetter(char));
          letter.activate(rect.x - rowWidth / 2, rect.y - posY);
        }
      }
    };
    layoutActiveLine();
    timeout = setTimeout(() => {
      layoutActiveLine = undefined;
      for (const letter of active) letter.disable();
      timeout = setTimeout(startLine, 2000);
    }, 5000);
  }

  // The attraction and fades are calibrated for a 60 Hz drawing loop.
  const frameTime = 1000 / 60;
  let last = performance.now();
  let frame: number;
  function draw(now: number) {
    if (now - last >= frameTime - 5) {
      last = Math.max(last + frameTime, now);
      ctx.fillStyle = "#00171F";
      ctx.fillRect(0, 0, width, height);
      const previous = Matter.Vector.clone(mouse.position);
      Matter.Body.setPosition(mouse, {
        x: lerp(previous.x, pointer.x, 0.7),
        y: lerp(previous.y, pointer.y, 0.7),
      });
      Matter.Body.setVelocity(
        mouse,
        Matter.Vector.sub(mouse.position, previous),
      );
      for (const letter of letters) letter.draw();
    }
    frame = requestAnimationFrame(draw);
  }

  startLine();
  const runner = Runner.run(engine);
  frame = requestAnimationFrame(draw);
  window.addEventListener("resize", resize);
  window.addEventListener("pointermove", movePointer);
  window.addEventListener("pointerdown", movePointer);
  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(timeout);
    Runner.stop(runner);
    window.removeEventListener("resize", resize);
    window.removeEventListener("pointermove", movePointer);
    window.removeEventListener("pointerdown", movePointer);
  };
}

export default function Marcacos({ verses, onNewVerse }: ContextProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sizerRef = useRef<HTMLSpanElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const ctx = canvasRef.current?.getContext("2d");
    const sizer = sizerRef.current;
    if (!ctx || !sizer) throw new Error("Marcacos canvas unavailable");
    const controller = new AbortController();
    const { signal } = controller;
    let stop: (() => void) | undefined;
    setFailed(false);
    async function loadFont() {
      const response = await fetch("/fonts/marcacosSans.ttf", { signal });
      if (!response.ok)
        throw new Error(`Font request failed (${response.status})`);
      const bytes = await response.arrayBuffer();
      signal.throwIfAborted();
      return parse(bytes, { lowMemory: true });
    }
    loadFont()
      .then((font) => {
        if (!signal.aborted) {
          stop = startSketch(ctx, sizer, font, verses, onNewVerse);
        }
      })
      .catch((error) => {
        if (signal.aborted) return;
        console.error("Failed to initialize Marcacos", error);
        setFailed(true);
      });
    return () => {
      controller.abort();
      stop?.();
    };
  }, [verses, onNewVerse]);

  return (
    <>
      {failed && (
        <p role="alert" className={classes.error}>
          Could not load Marcacos.
        </p>
      )}
      <canvas ref={canvasRef} className={classes.canvas} />
      <div className={classes.sizer}>
        <span ref={sizerRef}>...</span>
      </div>
    </>
  );
}
