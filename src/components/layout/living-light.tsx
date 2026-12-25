"use client";

import { useEffect, useRef } from "react";

/**
 * The light behind the page: one wide, faint gradient that comes from whoever
 * is at work, the agent of the lines or else the assistant's bar. It stands
 * still, and only while the assistant listens or talks (`data-voice` on
 * <html>, see control-chat.tsx) it swells and runs forward. It is a backdrop:
 * no grain, no patches, nothing that competes with what is read on it.
 *
 * After the Bossmaker One app's `luz.js`, painted with the brand's own
 * tokens. Without WebGL the page keeps its still light.
 */
const PAINT = `precision highp float;uniform vec2 r,o;uniform float t,f,d;uniform vec3 a,b,c,s;
float h(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float n(vec2 p){vec2 i=floor(p),u=fract(p);u=u*u*u*(u*(u*6.-15.)+10.);return mix(mix(h(i),h(i+vec2(1,0)),u.x),mix(h(i+vec2(0,1)),h(i+1.),u.x),u.y);}
void main(){vec2 u=gl_FragCoord.xy/r,p=(u-vec2(o.x,1.-o.y))*vec2(r.x/r.y,1.);
vec2 m=p-vec2(t*.05,0.),w=vec2(n(m*.8+vec2(0.,2.)),n(m*.8+vec2(9.,0.)))-.5;
vec2 q=(p+w*vec2(.6,.3))*vec2(.85,1.15);
float l=exp(-dot(q,q)*2.6),e=n(m*.6+vec2(4.,0.));
vec3 k=mix(mix(b,c,smoothstep(.15,.85,e)),a,smoothstep(.55,.05,e)*.3);
vec3 y=mix(mix(s,k,l*f*.5),s+k*l*f,d);
gl_FragColor=vec4(y+(h(gl_FragCoord.xy)-.5)/255.,1.);}`;

/** How much of it shows at its brightest. */
const FAINT = 0.09;

/** How much it shines and how fast it flows, by what the assistant is doing. */
const VOICE: Record<string, [shine: number, flow: number]> = {
  connecting: [1.15, 2],
  listening: [1.3, 1],
  speaking: [1.55, 2.5],
  reading: [1.55, 2.5],
};

export function LivingLight() {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = canvas.current;
    const g = el?.getContext("webgl", { alpha: false, antialias: false, powerPreference: "low-power", failIfMajorPerformanceCaveat: true });
    if (!el || !g) return;
    const program = g.createProgram();
    for (const [type, source] of [
      [g.VERTEX_SHADER, "attribute vec2 z;void main(){gl_Position=vec4(z,0,1);}"],
      [g.FRAGMENT_SHADER, PAINT],
    ] as const) {
      const shader = g.createShader(type)!;
      g.shaderSource(shader, source);
      g.compileShader(shader);
      g.attachShader(program, shader);
    }
    g.bindAttribLocation(program, 0, "z");
    g.linkProgram(program);
    if (!g.getProgramParameter(program, g.LINK_STATUS)) return;
    g.useProgram(program);
    g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
    g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
    g.enableVertexAttribArray(0);
    g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
    const at = (name: string) => g.getUniformLocation(program, name);
    const [size, origin, time, shine] = ["r", "o", "t", "f"].map(at);

    const root = document.documentElement;
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    const flows = () => Boolean(root.dataset.voice) && !still.matches;

    // The brand's colours, whatever way they are written.
    let dirty = true;
    const dye = () => {
      dirty = true;
      const pen = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })!;
      const css = getComputedStyle(root);
      for (const [name, token] of [["a", "--flow-1"], ["b", "--flow-2"], ["c", "--flow-3"], ["s", "--background"]]) {
        pen.fillStyle = css.getPropertyValue(token);
        pen.fillRect(0, 0, 1, 1);
        const [red, green, blue] = pen.getImageData(0, 0, 1, 1).data;
        g.uniform3f(at(name), red / 255, green / 255, blue / 255);
      }
      g.uniform1f(at("d"), root.dataset.mode === "light" ? 0 : 1);
    };
    dye();
    const brand = new MutationObserver(dye);
    brand.observe(root, { attributeFilter: ["data-brand", "data-mode", "data-theme"] });

    let frame = 0;
    let last = 0;
    let seconds = 20;
    let strength = FAINT;
    let pace = 0;
    let voice = 0;
    let from = "";
    const draw = (ms: number) => {
      frame = requestAnimationFrame(draw);
      const [bright, flow] = VOICE[root.dataset.voice ?? ""] ?? [1, 0];
      const goal = FAINT * bright;
      const rests = !flow && pace < 0.01 && Math.abs(strength - goal) < 0.001;
      // Thirty a second are plenty for something this slow; at rest, enough to follow who it comes from.
      if (ms - last < (rests ? 100 : 30)) return;
      const step = Math.min(ms - last, 100) / 1000;
      last = ms;
      const ease = still.matches ? 1 : Math.min(1, step * 5);
      const w = Math.round(el.clientWidth / 2);
      const h = Math.round(el.clientHeight / 2);
      if (el.width !== w || el.height !== h) {
        el.width = w;
        el.height = h;
        g.viewport(0, 0, w, h);
        dirty = true;
      }
      const box = el.getBoundingClientRect();
      const agent = document.querySelector(".agent-node")?.getBoundingClientRect();
      const bar = document.querySelector("[data-control]")?.getBoundingClientRect();
      const [x, y] = agent?.width
        ? [(agent.left + agent.width / 2) / box.width, (agent.top + agent.height / 2) / box.height]
        : bar?.width
          ? [(bar.left + bar.width / 2) / box.width, (bar.bottom - 30) / box.height]
          : [0.5, 0.94];
      const place = `${x.toFixed(3)} ${y.toFixed(3)}`;
      if (rests && !dirty && place === from) return;
      from = place;
      dirty = false;
      strength += (goal - strength) * ease;
      pace += (flow - pace) * ease;
      voice += (Number(flows() && bright > 1.5) - voice) * ease;
      if (!still.matches) seconds += step * pace;
      const now = ms / 1000;
      // ponytail: the swell follows the rhythm of a phrase, not the real volume of the voice.
      const wave = 1 + voice * 0.16 * Math.sin(now * 5.2) * (0.6 + 0.4 * Math.sin(now * 1.7));
      g.uniform2f(size, w, h);
      g.uniform2f(origin, x, y);
      g.uniform1f(time, seconds);
      g.uniform1f(shine, strength * wave);
      g.drawArrays(g.TRIANGLES, 0, 3);
    };
    frame = requestAnimationFrame(draw);
    const lost = () => cancelAnimationFrame(frame);
    el.addEventListener("webglcontextlost", lost);
    return () => {
      lost();
      brand.disconnect();
      el.removeEventListener("webglcontextlost", lost);
    };
  }, []);

  return <canvas ref={canvas} aria-hidden className="pointer-events-none fixed inset-0 -z-10 h-full w-full" />;
}
