# Ledgergrid public landing design

## Direction

An editorial, artifact-led presentation for a financial reliability lab: forest-green opening and proof sections, white and pale-sage surfaces, olive display accents, lime highlights, hairline rules, serif display typography and small monospaced system labels. The page uses original Ledgergrid ledger, delivery, reconciliation and audit visuals; it does not reuse set.space branding, copy or assets.

## Foundations

- White: `#FFFFFF`; pale sage: `#F1F7E9`
- Ink: `#090F05`; forest: `#18280E`; olive: `#333109`
- Lime: `#B5E879`; copper: `#C9753D`
- Muted: `#56604F`; rules: `#DCE5D3`
- Display: local serif stack (`Iowan Old Style`, `Palatino Linotype`, `Georgia`)
- Body: system sans-serif; technical labels: system monospace
- Spacing: fluid page gutters, generous section spacing and compact artifact details

## Components and interaction

- Shadcn-style Button, Card and Radix Tabs components live under `web/components/ui/`; class merging is shared in `web/lib/utils.ts`.
- Lenis provides smooth wheel and in-page anchor scrolling, synchronized with GSAP's ticker and ScrollTrigger; its listener, ticker callback and instance are cleaned up with the page.
- GSAP stages the hero, uses staggered scroll reveals and animates the illustrative transaction packet along its original SVG path. Hover states lift and accent interactive elements and visual artifacts on hover-capable devices.
- The packet pauses outside the hero viewport. GSAP is not initialized when reduced motion is requested; content remains visible and CSS transitions are minimized.
- The mobile navigation is keyboard operable and exposes its expanded state. All links and controls have visible focus.
- The retry simulation is client-only and deterministic. It uses checked integer INR minor units, records one posting after redelivery, and labels its synthetic values as illustrative.
- Measurement claims link to their experiment notes. The AWS architecture is explicitly identified as documented pilot work, not a verified deployment.

## Responsive behavior

- Desktop layouts use editorial two-column sections and a six-stage architecture path.
- At tablet widths, feature and evidence sections stack and the architecture path becomes a three-column grid.
- At phone widths, navigation becomes a disclosure menu, the architecture path becomes two columns and technical content wraps without horizontal scrolling.

## Updated reference

The current reference is https://obsidianos.com/ (replacing set.space). The centered serif hero, dark atmospheric opening, pill actions and dimensional product frame inform the composition. All product artwork, copy and interactions remain specific to Ledgergrid. The shared logo/favicon is `/ledgergrid.svg`, with forest `#0D2724` and mint `#B2F9BF` as the principal brand colors. The product preview is explicitly illustrative and does not expose live account data.
