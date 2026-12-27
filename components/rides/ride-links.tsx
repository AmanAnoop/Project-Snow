"use client";

import { useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import toast from "react-hot-toast";
import { Button, Input, Modal, Section } from "@/components/ui";
import { mutate } from "@/lib/client/mutate";

export interface RideLink { id: string; kind: "rider" | "group" | "driver"; label: string; rider_limit: number | null; riders: number; url: string | null; counts_link_id: string | null }

const TITLE = { rider: "Get a ride home", group: "Rides home for your group", driver: "Drive tonight" };

/** The code for the door and the links for chats. A link takes two taps: New link, then who it is for. */
export function RideLinks({ eventId, code, links, onChange }: { eventId: string; code: string | null; links: RideLink[]; onChange: () => void }) {
  const [making, setMaking] = useState<"closed" | "choose" | "group" | "driver">("closed");
  const [name, setName] = useState("");
  const [limit, setLimit] = useState("");
  const [showing, setShowing] = useState<RideLink | null>(null);
  const [busy, setBusy] = useState(false);
  // The same id for every try, so a second tap never makes a second link.
  const [id, setId] = useState(() => crypto.randomUUID());
  const riderLinks = links.filter((l) => l.kind === "rider");
  const driverLinks = links.filter((l) => l.kind === "driver");
  const totals = showing?.kind === "rider" ? links.find((l) => l.counts_link_id === showing.id) : undefined;

  async function make(label: string, riderLimit: number | null, kind: RideLink["kind"] = "rider", countsLinkId: string | null = null) {
    setBusy(true);
    const r = await mutate<{ url: string }>(`/api/rides/events/${eventId}/links`, { body: { id, label, riderLimit, kind, countsLinkId } }, { failure: "The link wasn't made. Try again." });
    setBusy(false);
    if (!r.ok) return;
    setMaking("closed");
    setShowing({ id, kind, label, rider_limit: riderLimit, riders: 0, url: r.data.url, counts_link_id: countsLinkId });
    setId(crypto.randomUUID());
    setName("");
    setLimit("");
    onChange();
  }

  async function share(link: RideLink) {
    if (!link.url) return;
    // The phone's own share sheet where there is one. Closing it isn't a mistake.
    if (navigator.share) { await navigator.share({ title: TITLE[link.kind], url: link.url }).catch(() => {}); return; }
    await navigator.clipboard.writeText(link.url).then(() => toast.success("Link copied"), () => toast.error("Couldn't copy it. Hold the link to copy."));
  }

  async function turnOff(link: RideLink) {
    const r = await mutate(`/api/rides/events/${eventId}/links`, { method: "DELETE", body: { id: link.id } }, { success: "Link turned off", failure: "It is still on. Try again." });
    if (r.ok) { setShowing(null); onChange(); }
  }

  return (
    <Section title="Ways to ask" action={<Button className="min-h-11" variant="secondary" onClick={() => setMaking("choose")}>New link</Button>}>
      {code ? (
        <p className="text-sm">No link? Go to <span className="font-semibold">/ride</span> and enter <span className="font-semibold tracking-[0.2em]">{code}</span></p>
      ) : <p className="text-sm text-muted">Save the pickup point again to get a new code.</p>}
      <ul className="m-0 mt-2 list-none divide-y divide-border p-0">
        {riderLinks.map((link) => (
          <li key={link.id}>
            <button type="button" className="flex min-h-12 w-full items-center justify-between gap-3 text-left text-sm" onClick={() => setShowing(link)}>
              <span className="min-w-0 truncate font-medium">{link.label}</span>
              <span className="shrink-0 text-muted">{link.riders}{link.rider_limit ? ` of ${link.rider_limit}` : ""} {link.riders === 1 && !link.rider_limit ? "rider" : "riders"}</span>
            </button>
          </li>
        ))}
        {driverLinks.map((link) => (
          <li key={link.id}>
            <button type="button" className="flex min-h-12 w-full items-center justify-between gap-3 text-left text-sm" onClick={() => setShowing(link)}>
              <span className="min-w-0 truncate font-medium">{link.label}</span><span className="shrink-0 text-muted">drivers</span>
            </button>
          </li>
        ))}
      </ul>

      <Modal open={making !== "closed"} onClose={() => setMaking("closed")} title={making === "group" ? "Which group?" : making === "driver" ? "Which group are they from?" : "Who is this link for?"}
        footer={making === "group" || making === "driver" ? <Button loading={busy} disabled={!name.trim()} onClick={() => (making === "driver" ? make(name.trim(), null, "driver") : make(name.trim(), limit ? Number(limit) : null))}>Make the link</Button> : undefined}>
        {making === "group" || making === "driver" ? (
          <div className="space-y-3">
            <Input label="Group" placeholder="Theta" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
            {making === "driver" ? <p className="text-sm text-muted">Drivers offer with this link. You approve each one.</p>
              : <Input label="Most riders (optional)" type="number" min={1} max={1000} value={limit} onChange={(e) => setLimit(e.target.value)} hint="Anyone over it can still use the code." />}
          </div>
        ) : (
          <div className="grid gap-2">
            <Button size="lg" variant="secondary" loading={busy} onClick={() => make("Everyone here", null)}>Everyone here, as a QR code</Button>
            <Button size="lg" variant="secondary" onClick={() => setMaking("group")}>One group&apos;s chat</Button>
            <Button size="lg" variant="secondary" onClick={() => setMaking("driver")}>Drivers from another group</Button>
          </div>
        )}
      </Modal>

      <Modal open={showing !== null} onClose={() => setShowing(null)} title={showing?.label ?? ""}
        footer={showing && <><Button variant="secondary" onClick={() => turnOff(showing)}>Turn off</Button><Button disabled={!showing.url} onClick={() => share(showing)}>Share</Button></>}>
        {showing?.url ? (
          <div className="flex flex-col items-center gap-3">
            <div className="rounded-card bg-white p-3"><QRCodeSVG value={showing.url} size={220} level="M" /></div>
            <p className="text-center text-sm text-muted">{showing.kind === "group" ? "Shows only how many are waiting, on the way and home." : "Works until two hours after the event. The chat's preview doesn't say where the event is."}</p>
            {showing.kind === "rider" && showing.label !== "Everyone here" && (
              <Button variant="ghost" loading={busy} onClick={() => (totals ? setShowing(totals) : make(showing.label, null, "group", showing.id))}>Totals page for their contact</Button>
            )}
          </div>
        ) : <p className="text-sm">This link stopped working. Turn it off and make a new one.</p>}
      </Modal>
    </Section>
  );
}
