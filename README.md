# Hood Citizens — Premium NFT Landing Page

A cinematic, launch-ready landing page for **Hood Citizens**, a community-first
free-mint NFT collection on **Robinhood Chain**.

Built with **Next.js 14 · TypeScript · TailwindCSS · GSAP + ScrollTrigger ·
Framer Motion · Lenis · Lucide**.

## Run

```bash
npm install
npm run dev      # http://localhost:3000
npm run lint     # ESLint (next/core-web-vitals)
npm run build    # production build
npm start        # serve production build
```

## Page structure

1. Announcement ticker (4 messages, seamless loop)
2. Sticky navbar (About · Citizens · Registration · FAQ · X · **Mint Soon**)
3. Hero — line-by-line title, real PNG character, mouse parallax + scroll scale/fade
4. Compact collection statistics (Supply · Price · Network · Wallet limit)
5. **Community Registration** (moved up) — tasks + progress + form
6. Citizens showcase — three characters, tasteful convergence
7. Compact mint information ("THE MINT")
8. FAQ (4 questions)
9. Footer

## Character art

Real Genesis Collection artwork lives in `public/images/citizens/`:

| File | Identity | Used in |
|---|---|---|
| `citizen-01.png` | Orion #1842 | Hero + showcase |
| `citizen-02.png` | Raven #0666 | Showcase + registration decoration |
| `citizen-03.png` | Luna #2721 | Showcase |

Drop replacement artwork in at the **same paths / filenames** and everything
updates automatically — no code changes needed. Square (1:1) images frame best
in the card layout.

## Launch flags — `lib/config.ts`

```ts
export const MINT_LIVE = false;      // flip to true when mint opens → enables mint buttons
export const CONTRACT_ADDRESS = "";  // set a real verified address → footer shows it (no placeholder shown while empty)
```

While `MINT_LIVE` is `false`, the navbar and hero render the non-active
**"Mint Soon"** state (hero secondary button is fully disabled).

## Community registration — honest by design

- Tasks start at **0/6** — nothing is pre-completed.
- No fake API verification. Social tasks use **Open task → Mark completed**,
  then display **"Pending final verification"**.
- The *Submit EVM wallet* task reflects the real form field (completes only when
  a valid EVM address is entered).
- Form validation: X username (spaces stripped, `@` optional), EVM address
  format, and X post URLs, with inline errors, a disabled-while-invalid submit,
  loading state, and success/error toast.

> The submit handler acknowledges submissions locally and logs the payload.
> Wire it to a real endpoint at the clearly marked **INTEGRATION POINT** in
> `components/CommunityRegistration.tsx`.

## Accessibility & performance

- Respects `prefers-reduced-motion` (smooth scroll + animations disabled).
- Below-the-fold character images are `loading="lazy"`; hero image is `priority`.
- Animations use `transform` / `opacity` only; `next/image` sizing prevents CLS.
- Visible keyboard focus rings, real `<button>` / `<a>` elements, ARIA-wired
  accordion, and `scroll-mt` anchor offsets so the sticky navbar never covers a
  heading.
