"use client";

import { useRef, ElementType } from "react";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useIsomorphicLayoutEffect } from "@/lib/useIsomorphicLayoutEffect";

type Props = {
  /** Each string is one visual line, revealed sequentially. */
  lines: string[];
  as?: ElementType;
  className?: string;
  lineClassName?: string;
  /** highlight given line indexes with green */
  accentLines?: number[];
  start?: string;
  stagger?: number;
};

/**
 * Reveals a heading line-by-line with a masked upward slide on scroll.
 */
export default function RevealHeading({
  lines,
  as: Tag = "h2",
  className = "",
  lineClassName = "",
  accentLines = [],
  start = "top 82%",
  stagger = 0.12,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);

  useIsomorphicLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    gsap.registerPlugin(ScrollTrigger);

    const inners = el.querySelectorAll<HTMLElement>("[data-line-inner]");

    const ctx = gsap.context(() => {
      gsap.set(inners, { yPercent: 120 });
      gsap.to(inners, {
        yPercent: 0,
        duration: 1.05,
        ease: "expo.out",
        stagger,
        scrollTrigger: {
          trigger: el,
          start,
        },
      });
    }, el);

    return () => ctx.revert();
  }, []);

  return (
    <Tag className={className}>
      <span ref={ref} className="block">
        {lines.map((line, i) => (
          <span
            key={i}
            className={`block overflow-hidden ${lineClassName}`}
          >
            <span
              data-line-inner
              className={`block will-change-transform ${
                accentLines.includes(i) ? "text-hood-green" : ""
              }`}
            >
              {line}
            </span>
          </span>
        ))}
      </span>
    </Tag>
  );
}
