"use client";

import { ReactNode } from "react";
import { motion } from "framer-motion";

type Props = {
  children: ReactNode;
  className?: string;
  delay?: number;
  y?: number;
  x?: number;
  /** subtle blur-in (px). Keep small — animating filter is costlier. */
  blur?: number;
  once?: boolean;
};

/**
 * Fade + move on scroll into view. Used for cards & content blocks.
 * Optional `x` for directional (left/right) reveals and `blur` for a soft
 * focus-in. Uses transform/opacity (+ optional filter) only.
 */
export default function Reveal({
  children,
  className = "",
  delay = 0,
  y = 40,
  x = 0,
  blur = 0,
  once = true,
}: Props) {
  return (
    <motion.div
      className={className}
      initial={{
        opacity: 0,
        y,
        x,
        filter: blur ? `blur(${blur}px)` : undefined,
      }}
      whileInView={{
        opacity: 1,
        y: 0,
        x: 0,
        filter: blur ? "blur(0px)" : undefined,
      }}
      viewport={{ once, margin: "-12% 0px" }}
      transition={{
        duration: 0.85,
        delay,
        ease: [0.16, 1, 0.3, 1],
      }}
    >
      {children}
    </motion.div>
  );
}
