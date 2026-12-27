import { NextResponse } from "next/server";

/** The database's code when a form changed between opening and answering it (migration 331). */
export const FORM_CHANGED = "PT409";

/** For someone whose screen showed other words than the form has now. `changed` tells the page to load it again. */
export function formChanged(): NextResponse {
  return NextResponse.json({ error: "This form changed while you were filling it in. Read what is new, then fill it in again.", changed: true }, { status: 409 });
}
