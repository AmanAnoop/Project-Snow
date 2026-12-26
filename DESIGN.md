# TouseOS design rules

The direction is **night out, one typeface** (picked 2026-12-04): a dark
background, soft rounded cards, pill buttons, Geist for every word and
number, and one accent color that belongs to the chapter. This file and
the shared pieces in `components/ui/` are the reference. Dark is the default;
light stays available in Settings.

Every screen follows this file. If a screen needs something this file does
not cover, add the rule here in the same pull request.

## 1. Principles

1. **One main action per screen.** It is the only `primary` (ink) button.
   Everything else is `secondary`, `ghost` or a text link.
2. **Lines, not boxes.** Separate rows and sections with a hairline
   (`border-b border-border`). Use `Card` only when the box is the thing:
   a form, a single record, a dialog.
3. **People have faces.** Anywhere a member appears, show `Avatar` or
   `MemberIdentity`. Groups of people use `AvatarStack` with a count.
4. **The chapter owns the accent.** Chapter color appears on the chapter
   mark, progress, links, focus rings and `accent` buttons (money actions).
   Never hard-code a brand color.
5. **No empty boxes.** An empty section is one short line and, when there
   is something to do, one action (`EmptyState`). It is never taller than
   its text.
6. **Numbers are the content.** Money and counts are large, tabular and
   never truncated. Labels are small and muted.
7. **No decoration.** No icons in tinted squares, no gradients, no shadows
   on resting surfaces, no emoji as design.

## 2. Tokens

Tokens are CSS variables in `app/globals.css`, exposed to Tailwind in
`tailwind.config.ts`. Use the Tailwind name; do not write raw hex values.

### Color

| Purpose | Tailwind | Variable | Light | Dark |
|---|---|---|---|---|
| Page background | `bg-bg` | `--color-bg` | `#FCFCFB` | `#0C0C10` |
| Subtle surface, hover | `bg-bg-subtle` | `--color-bg-subtle` | `#F5F5F3` | `#1F1F27` |
| Raised surface (card, dialog) | `bg-bg-raised` | `--color-bg-raised` | `#FFFFFF` | `#17171D` |
| Hairline | `border-border` | `--color-border` | `#E9E8E4` | `#26262F` |
| Text | `text-foreground` | `--color-text-primary` | `#1B1B1A` | `#F6F3EA` |
| Secondary text | `text-muted` | `--color-text-secondary` | `#63625D` | `#A09EAB` |
| Hints, counts | `text-tertiary` | `--color-text-tertiary` | `#77746C` | `#8E8C99` |
| Main action | `bg-ink text-ink-foreground` | `--color-ink` | `#1B1B1A` | `#F6F3EA` |
| Chapter accent | `bg-primary`, `text-[var(--color-org-text)]` | `--color-org-primary` | per chapter | per chapter |
| Success / warning / error / info | `text-success` etc. | `--color-success` etc. | see file | see file |

`--color-org-primary` is set per chapter at runtime. Use
`--color-org-text` when the accent is used as text, because it is lightened
in dark mode to stay readable. Status colors always come with a word
("Overdue", "Paid"); color is never the only signal.

### Type

One family (Geist, self-hosted through `next/font` in `app/layout.tsx`) for
everything, including money and codes. `font-mono` is kept as a class name
but now means Geist with tabular figures.

| Role | Class | Size / weight |
|---|---|---|
| Hero figure (a balance) | `text-[34px] font-semibold tracking-tight tabular-nums` | 34 / 600 |
| Figure (a stat) | `text-[26px] font-semibold tracking-tight tabular-nums` | 26 / 600 |
| Page title | `text-xl font-semibold tracking-tight` | 20 / 600 |
| Row title, body | `text-sm` (`font-medium` for titles) | 14 |
| Dense body, buttons | `text-[13px]` | 13 |
| Section label, meta | `text-xs text-muted` | 12 |
| Caption, badge | `text-[11px]` | 11, never smaller |

Sentence case everywhere. No all-caps labels. Text a person must read is
never below 12px, and inputs are 14px or larger.

### Spacing

4px base. Use Tailwind's scale: `1` (4), `2` (8), `3` (12), `4` (16),
`5` (20), `6` (24), `8` (32), `10` (40). Rows are 40–48px tall. Sections
are 24–32px apart. Page padding is 16px on a phone and 32px on desktop.

### Radius

| Use | Class | Value |
|---|---|---|
| Badges, small chips | `rounded-sm` | 8px |
| Inputs | `rounded-control` | 12px |
| Buttons | `rounded-full` | pill |
| Cards, dialogs | `rounded-card` | 20px |
| Sheets, large panels | `rounded-lg` | 24px |
| Avatars, progress | `rounded-full` | |

### Shadow

Resting surfaces have none. Only things that float above the page
(dialogs, menus, toasts) use `--shadow-md` or `--shadow-lg`.

### Motion

| Token | Class | Value | Use |
|---|---|---|---|
| `--dur-fast` | `duration-fast` | 120ms | hover, press, color |
| `--dur-base` | `duration-base` | 180ms | tabs, toggles, menus |
| `--dur-slow` | `duration-slow` | 320ms | progress, sheets, page entrance |
| `--ease-out` | `ease-out-soft` | | everything entering or moving |
| `--ease-spring` | `ease-spring` | | confirmations only (paid, RSVP) |

Buttons press to 97% scale. Animate only `transform` and `opacity` (and
`width` on progress bars). Motion is switched off under
`prefers-reduced-motion`.

## 3. Components

Import everything from `@/components/ui`. The files follow shadcn/ui's
structure (variants with `class-variance-authority`, `cn()` to merge
classes), so more shadcn components can be added with
`npx shadcn@2.3.0 add <name>` (that version targets Tailwind 3).

| Component | Use it for | Notes |
|---|---|---|
| `Button` | Actions | `primary` once per screen; `accent` for money; `danger` only for destructive confirms. `loading` shows a spinner and disables. |
| `Section` | A titled group of rows | Label, optional count, hairline. The default way to group. |
| `Card`, `CardHeader` | A box that is the thing | Not for layout. |
| `Input`, `Textarea`, `Select`, `SearchInput` | Forms | Always pass `label`. Errors go in `error`, next to the field. 44px tall. |
| `Avatar`, `AvatarStack`, `MemberIdentity` | People | Initials get a stable soft color per name; pass `src` when a photo exists. |
| `Badge` | Status | A word plus a tone. Not for decoration or categories nobody set. |
| `StatCard` | A figure with a label | No box; lay several in a row with hairlines between. |
| `Tabs` | Switching views of one thing | |
| `Table` | Records on desktop | Pass `mobileRow` so phones get a compact row, not a card per record. |
| `Modal` | A focused task | Becomes a bottom sheet on phones. |
| `QuickSheet`, `QuickChoices` | Create anything | One question at a time, from the bottom of a phone. Closing keeps the answers. Before using the sheet to create a record, use an endpoint that enforces `client_key` for retries. Send the sheet's `clientKey` as that key. For money, access and messages the last step is a review. |
| `PeoplePicker` | Choosing people or an audience | Faces, then groups, then search. Always shows the final count. Pass only people the viewer may choose. |
| `undoToast` | Taking back something that just saved | Five seconds. Only where undoing is truly possible. |
| `SavedMark`, `useSavedValue` | Editing the thing itself | The screen changes on the tap. "Saved" appears only after the server said so. A failed save goes back and says why. |
| `NotSaved`, `useSaveQueue` | Work on a bad connection | Lists what has not reached the server and sends it in order. The server must ignore a repeated `client_key`. |
| `CardStack` | Approving things one at a time | Swipe or tap, five seconds to undo, a plain list one tap away. The decision is sent when those seconds end. Pass `swipe={false}` for cases, injuries, hardship and votes on people. |
| `SentenceEditor` | Rules | Reads as a sentence. Use `sentenceText` for the review and the log. |
| `LivePreview` | Rules, messages, charges, access | Who it affects, before saving. Keep the save button off until `onReady` gives a count. |
| `LiveCount`, `useLiveCount` | Door, check-in, safety, fundraising | The server counts. Says so when the number may be old. |
| `ProgressRing` | Points, hours, dues plans | Say what gets the person there in `next`. |
| `Alert` | Something the person must know | Says what happened and what to do. |
| `PageSkeleton`, `Skeleton` | Loading | Shaped like the content that is coming. |
| `EmptyState` | Nothing here yet | One line, one action. |
| `LoadView` | Loading, failed, empty or the content | One wrapper, so a failed load never looks empty. |
| `RowsSkeleton`, `CardsSkeleton` | Loading part of a page | Rows or a grid. |
| `ErrorState` | Loading failed | Always offers "Try again". |
| `RouteError` | An `error.tsx` file | Asks the server again on "Try again". |

## 4. Every screen must have

- **Loading:** a skeleton in the shape of the content. No spinners on a
  blank page.
- **Empty:** `EmptyState` with the next step.
- **Error:** `ErrorState` with retry. Never a blank area or a raw message
  from the server.
- **390px wide:** no sideways scrolling, tap targets at least 44px, the
  main action reachable with a thumb. One exception: a grid of 44px squares
  that can't fit (a floor plan, a seating chart) may scroll sideways inside
  its own box. The page never does, and every action outside the grid stays
  in view.
- **Dark mode:** check it; tokens handle most of it.
- **Keyboard:** everything reachable with Tab, with a visible focus ring.
- **Not set up:** a feature that depends on something switched off (email,
  texting, card payments, address search) says so with `NotReady`, which
  names who can turn it on. It never fails without a word.

## 5. Writing

Sentence case. Buttons say what happens ("Send reminders to 7", not
"Submit"). Say the plain thing: "2 charges are overdue", not "Attention
needed". No exclamation marks.

## 6. What is left

The shell, home, members, dues, events, messages, sign-in, settings and the
public landing page follow this file. Still to do:

- Lower panels of the event page (polls, discussion, photos, QR cards).
- Less-used screens under More still have some tinted icon tiles and
  stacked cards.
- A dark-mode pass on every screen.

`app/globals.css` still holds the earlier `ds-*` classes. Do not add new
`ds-*` classes or new inline `style={{}}` colors.

The landing page (`components/marketing/landing.tsx`) uses real product
screenshots in `public/marketing/`, taken from the local demo chapter.
Retake them when a screen in them changes. It must only claim things the
product does today.
