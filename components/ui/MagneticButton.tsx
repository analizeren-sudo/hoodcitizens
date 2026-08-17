"use client";

import { useRef, ReactNode, MouseEvent } from "react";
import Link from "next/link";
import { motion, useMotionValue, useSpring, useTransform } from "framer-motion";
import { ArrowRight } from "lucide-react";

type Props = {
  children: ReactNode;
  href?: string;
  variant?: "solid" | "outline" | "ghost";
  className?: string;
  withArrow?: boolean;
  onClick?: () => void;
  strength?: number;
  target?: string;
  rel?: string;
};

export default function MagneticButton({
  children,
  href,
  variant = "solid",
  className = "",
  withArrow = false,
  onClick,
  strength = 0.35,
  target,
  rel,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const springX = useSpring(x, { stiffness: 200, damping: 15, mass: 0.4 });
  const springY = useSpring(y, { stiffness: 200, damping: 15, mass: 0.4 });
  const arrowX = useTransform(springX, (v) => v * 0.4);

  const handleMove = (e: MouseEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const relX = e.clientX - rect.left - rect.width / 2;
    const relY = e.clientY - rect.top - rect.height / 2;
    x.set(relX * strength);
    y.set(relY * strength);
  };

  const reset = () => {
    x.set(0);
    y.set(0);
  };

  const base =
    "group relative inline-flex items-center justify-center gap-2 rounded-full px-8 py-4 text-sm font-semibold uppercase tracking-[0.14em] transition-colors duration-300 will-change-transform";

  const variants = {
    solid:
      "bg-hood-green text-black btn-glow hover:bg-[#d6ff33]",
    outline:
      "border border-white/20 text-white hover:border-hood-green/60 hover:text-hood-green bg-white/[0.02] backdrop-blur-md",
    ghost: "text-white hover:text-hood-green",
  };

  const content = (
    <motion.div
      ref={ref}
      onMouseMove={handleMove}
      onMouseLeave={reset}
      style={{ x: springX, y: springY }}
      className={`${base} ${variants[variant]} ${className}`}
    >
      {/* sheen */}
      <span className="pointer-events-none absolute inset-0 overflow-hidden rounded-full">
        <span className="absolute -inset-x-10 -top-1/2 h-[200%] w-1/3 -translate-x-full rotate-12 bg-white/20 blur-md transition-transform duration-700 ease-out group-hover:translate-x-[350%]" />
      </span>
      <span className="relative z-10">{children}</span>
      {withArrow && (
        <motion.span style={{ x: arrowX }} className="relative z-10">
          <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-0.5" />
        </motion.span>
      )}
    </motion.div>
  );

  if (href) {
    // Internal path routes ("/gtd-wl", …) navigate client-side via next/link
    // with scroll={false} — LandingShell handles the smooth section scroll, so
    // there is no full-page reload or white flash. Hash anchors ("#mint") and
    // external URLs stay plain anchors (SmoothScroll intercepts hashes).
    const isInternalRoute = href.startsWith("/") && !href.startsWith("//");
    if (isInternalRoute) {
      return (
        <Link href={href} scroll={false} onClick={onClick} className="inline-block">
          {content}
        </Link>
      );
    }
    return (
      <a href={href} onClick={onClick} target={target} rel={rel} className="inline-block">
        {content}
      </a>
    );
  }

  return (
    <button onClick={onClick} className="inline-block">
      {content}
    </button>
  );
}
