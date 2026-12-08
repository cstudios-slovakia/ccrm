import { useRef, type HTMLAttributes } from "react";
import { useSteppedAnimations } from "../../hooks/useSteppedAnimations";

/**
 * The "recording" dot of a running timer: Tailwind's `animate-pulse`, stepped at 8 fps.
 *
 * A running timer stays on screen for hours, and a plain `animate-pulse` makes the browser draw
 * and composite the whole window 60 times a second for as long as it does (the GPU process
 * stayed busy with nothing else moving). An opacity fade over 2 s on a 10 px dot looks the same
 * at 8 steps a second.
 */
export function PulseDot({ className = "", ...rest }: HTMLAttributes<HTMLSpanElement>) {
  const ref = useRef<HTMLSpanElement>(null);
  useSteppedAnimations(ref, 8, true);
  return <span ref={ref} className={`animate-pulse rounded-full motion-reduce:animate-none ${className}`} {...rest} />;
}
