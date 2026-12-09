# PharoShop — design direction

Subject: paying a small shop from your phone, with the shop covering the network fee.
Audience: shoppers at a neighbourhood store (on cheap Android phones, bright daylight),
the shop owner behind the counter, and hackathon judges checking the proof.
Primary job: make "you pay 10 USDC, the shop pays the gas" obvious in one glance.

## Concept: the painted shop sign

West African shopfronts are labelled with hand-painted signboards: flat, saturated
colour, huge confident lettering, prices painted big enough to read across the road.
PharoShop borrows that vernacular. The price is the signboard. Everything else is quiet.

**The one memorable thing:** the price, set huge in a wide display face on a cobalt
panel, with a yellow "gas paid by <Shop name>" strip under it like a painted ribbon.
Spend all boldness there. Everything else stays plain and calm.

## Tokens

Colour
- Cobalt `#1D3FBB` — signboard panel, primary buttons
- Sign yellow `#F5C518` — the "gas paid by the shop" ribbon, focus rings
- Wall white `#F6F7F9` — page background (cool, not cream)
- Ink navy `#1B1F33` — text
- Paid green `#1B8F52` — success, confirmed payments
- Refused red `#C8372D` — rejected / limit reached

Type
- Display: **Anybody** (variable width; use the wide/expanded axis for prices and the
  shop name, like sign lettering)
- Body & UI: **Atkinson Hyperlegible** (built for readability; good on small screens)
- Numbers: tabular figures for amounts and counters
- Scale: 14 / 16 / 20 / 28 / 44 / 72 (price only). Sentence case everywhere.

Layout
- Mobile-first, single column, left-aligned text. Max line length ~70 characters.
- Customer pay screen:

```
┌──────────────────────────┐
│ Mama Tee's Provisions    │  shop name (display, wide)
│┌────────────────────────┐│
││        10 USDC         ││  cobalt signboard, price 72px
││  ≈ ₦16,200 · rate time ││  approx. display value (selected currency)
│└────────────────────────┘│
│▓ Gas paid by Mama Tee's ▓│  yellow ribbon
│ 4 of 5 free payments left│  quota meter, plain text + thin bar
│ [ Pay 10 USDC ]          │  primary button, full width
│ Currency: [NGN ▾]        │
└──────────────────────────┘
```

- Shop dashboard: QR code for the counter, gas budget left today (bar + number),
  vault headroom vs. water level, today's payments list with explorer links.
- Proof page (for judges): one row per scenario — what was tried, expected result,
  actual result, tx hash link. Numbering is fine here because it is a real sequence.

## Rules for the UI

- One orchestrated moment only: after "Pay", the button turns into a short confirmation
  ("Paid 10 USDC · gas paid by Mama Tee's") with a link to the transaction. No scattered
  fade-ins or hover effects on every element.
- Avoid: all-caps labels, eyebrow text above headings, identical rounded cards with grey
  shadows, gradient washes, "→" on buttons, monospace for labels, near-black on black.
- Copy is plain and specific. Buttons say what happens: "Activate with this shop",
  "Pay 10 USDC". Errors say what happened and what to do:
  - "You've used today's 5 free payments at this shop. Try again tomorrow."
  - "This shop's gas budget is used up for today. Ask the shop to top it up."
- Quality floor: works at 360px wide, visible keyboard focus (yellow ring),
  respects reduced motion, colour contrast AA or better.
