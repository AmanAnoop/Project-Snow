# Third-party code

Code copied or adapted into this repository from other projects. Packages
installed from npm are listed in `package.json` and are not repeated here.

| What | Where | Source | License | Notes |
|---|---|---|---|---|
| Dialog and sheet primitives | `components/ui/dialog.tsx` | [shadcn/ui](https://github.com/shadcn-ui/ui) `dialog`, `sheet` | MIT | Adapted to this project's CSS variables; phone bottom-sheet layout added. |
| Button structure (variants with `cva`, `asChild` through Radix `Slot`) | `components/ui/button.tsx` | [shadcn/ui](https://github.com/shadcn-ui/ui) `button` | MIT | Variants, sizes and tokens are this project's. The other files in `components/ui` follow shadcn conventions but were written for this project. |
| Dropdown menu primitives | `components/ui/dropdown-menu.tsx` | [shadcn/ui](https://github.com/shadcn-ui/ui) `dropdown-menu` | MIT | Trimmed to the parts in use. |
| Typefaces on `/design-lab`: Bricolage Grotesque, Hanken Grotesk, JetBrains Mono, Inter | `app/design-lab/page.tsx` (loaded through `next/font/google`) | Google Fonts | SIL Open Font License 1.1 | Fonts only, self-hosted by Next.js at build time. No component code was copied for the design lab. |

Patterns studied without copying code:

| What | Source | License |
|---|---|---|
| Membership helper functions, protect-field triggers, pgTAP identity switching (migrations 063–069, `supabase/tests`) | [usebasejump/basejump](https://github.com/usebasejump/basejump) | MIT |
| Event page, guest list, payment and chat layouts (design lab research; no code or assets taken) | Partiful, Luma, Cash App, Venmo, Linear, GroupMe, iMessage | Proprietary; studied only |
