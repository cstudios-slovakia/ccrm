import { useEffect, type RefObject } from "react";

/**
 * Runs every CSS animation inside `ref` at `fps` frames a second instead of the display's 60,
 * while `active` is true; with `active` false they run normally again.
 *
 * For a small always-on decoration whose animation cannot run on the compositor (an SVG face
 * that breathes, bobs and blinks): each frame costs a style recalculation and a layout of the
 * page, so the frame rate is the cost. Measured on the copilot orb, 24 fps took ~60% less
 * main-thread time than 60 fps, and slow motion (3-6 s cycles) still reads as smooth.
 *
 * The animations are collected again on every step, not once: CSS creates new Animation objects
 * whenever the subtree re-renders or a class changes (an expression on hover), and a pause taken
 * once at mount silently stops applying. Not available (old browser) = animations run normally.
 *
 * `speed` below 1 also plays the keyframe animations slower (0.4 = 2.5x longer cycles), so an idle
 * face moves less often. Transitions (an expression change) keep their real duration, and with
 * `active` false everything is back at full speed without a jump: time only ever moves forward.
 * Keyframe animations named in `realTime` (e.g. a blink) are exempt and keep their own pace.
 */
export function useSteppedAnimations(
  ref: RefObject<Element | null>,
  fps: number,
  active: boolean,
  speed = 1,
  realTime: readonly string[] = []
): void {
  // A string key, so a new array literal on every render does not restart the effect.
  const realTimeKey = realTime.join(",");
  useEffect(() => {
    // Looked up on every step, not once: the element can mount after this effect ran (the orb
    // waits for the user's permissions), and an effect that gave up on an empty ref never re-runs.
    const animations = (): Animation[] => {
      const el = ref.current;
      return el && typeof el.getAnimations === "function" ? el.getAnimations({ subtree: true }) : [];
    };
    if (!active) {
      for (const a of animations()) if (a.playState === "paused") a.play();
      return;
    }
    const realTimeNames = new Set(realTimeKey ? realTimeKey.split(",") : []);
    let last = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const dt = now - last;
      last = now;
      if (document.visibilityState === "hidden") return;
      // Read everything first, then write. A CSS animation's getters flush pending style, and
      // each write leaves style dirty again: interleaved, that was one full style recalculation
      // per animation per step (~13 a step on the orb) instead of one.
      const steps = animations().flatMap((a) => {
        const state = a.playState;
        if (state === "finished") return [];
        const slowed =
          typeof CSSAnimation !== "undefined" && a instanceof CSSAnimation && !realTimeNames.has(a.animationName);
        return [{ a, playing: state !== "paused", time: (Number(a.currentTime) || 0) + (slowed ? dt * speed : dt) }];
      });
      for (const { a, playing, time } of steps) {
        if (playing) a.pause();
        a.currentTime = time;
      }
    }, 1000 / fps);
    return () => {
      window.clearInterval(timer);
      for (const a of animations()) if (a.playState === "paused") a.play();
    };
  }, [ref, fps, active, speed, realTimeKey]);
}
