# The first port (reference only)

Before the rebuild, SME Lending was carried onto AppCore mechanically: SME's
services and screens kept as they were, behind a view codec and catch-all
proxy routes, with the layering rules relaxed. That version was not accepted.

This folder keeps what it was made of, for comparing behaviour and wording:

- `legacy-lending/`, `legacy-lending-ui/` — the ported backend services and
  frontend screens.
- `*.mjs` — the scripts that did the mechanical port (page splitting, view
  types, endpoint and library porting).

None of it is built, linted or shipped, and nothing imports it. Delete the
folder once nobody needs to compare with it.
