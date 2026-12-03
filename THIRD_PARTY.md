# Third-party code

Code copied or adapted into this repository from other projects. Packages
installed from npm are listed in `package.json` and are not repeated here.

| What | Where | Source | License | Notes |
|---|---|---|---|---|
| Dialog and sheet primitives | `components/ui/dialog.tsx` | [shadcn/ui](https://github.com/shadcn-ui/ui) `dialog`, `sheet` | MIT | Adapted to this project's CSS variables; phone bottom-sheet layout added. |
| Dropdown menu primitives | `components/ui/dropdown-menu.tsx` | [shadcn/ui](https://github.com/shadcn-ui/ui) `dropdown-menu` | MIT | Trimmed to the parts in use. |

Patterns studied without copying code:

| What | Source | License |
|---|---|---|
| Membership helper functions, protect-field triggers, pgTAP identity switching (migrations 063–069, `supabase/tests`) | [usebasejump/basejump](https://github.com/usebasejump/basejump) | MIT |
