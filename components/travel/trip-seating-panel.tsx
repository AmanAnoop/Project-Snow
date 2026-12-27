"use client";

import { useMemo, useState } from "react";
import { Car, Trash2, Wand2 } from "lucide-react";
import toast from "react-hot-toast";
import { Badge, Button, Card, CardHeader, EmptyState, Input, Select, useConfirm } from "@/components/ui";
import { mutate } from "@/lib/client/mutate";
import { checkSeating, MAX_SEATS, parseSeats, type SeatingIssue } from "@/lib/trip-seating";

export interface TripDriverRow {
  id: string;
  member_id: string;
  seats: number;
  vehicle?: string | null;
}

export interface TripRiderRow {
  id: string;
  member_id: string;
  driver_id: string;
}

/** Cars for a trip: drivers with passenger seats, who rides with whom, and who has no seat yet. */
export function TripSeatingPanel({
  tripId,
  orgId,
  canManage,
  drivers,
  riders,
  attending,
  memberNames,
  onChanged,
}: {
  tripId: string;
  orgId: string;
  canManage: boolean;
  drivers: TripDriverRow[];
  riders: TripRiderRow[];
  /** Member ids with an "attending" RSVP. */
  attending: string[];
  memberNames: Map<string, string>;
  onChanged: () => void;
}) {
  const confirm = useConfirm();
  const [newDriver, setNewDriver] = useState({ memberId: "", seats: "3", vehicle: "" });
  const [busy, setBusy] = useState(false);

  const name = (id: string) => memberNames.get(id) ?? "Member";

  const check = useMemo(
    () =>
      checkSeating({
        drivers: drivers.map((d) => ({ id: d.id, memberId: d.member_id, seats: Number(d.seats) })),
        riders: riders.map((r) => ({ memberId: r.member_id, driverId: r.driver_id })),
        attending,
      }),
    [drivers, riders, attending],
  );

  const driverMemberIds = new Set(drivers.map((d) => d.member_id));
  const driverOptions = attending
    .filter((id) => !driverMemberIds.has(id))
    .map((id) => ({ value: id, label: name(id) }))
    .sort((a, b) => a.label.localeCompare(b.label));

  async function post(body: Record<string, unknown>, success?: string) {
    setBusy(true);
    const r = await mutate<{ message?: string }>(
      `/api/greek/travel/${tripId}/seating`,
      { method: "POST", body: { orgId, ...body } },
      { success },
    );
    setBusy(false);
    if (r.ok) onChanged();
    return r;
  }

  async function addDriver() {
    const seats = parseSeats(newDriver.seats);
    if (!newDriver.memberId || seats === null) return;
    const r = await post({ action: "add_driver", memberId: newDriver.memberId, seats, vehicle: newDriver.vehicle }, "Driver added");
    if (r.ok) setNewDriver({ memberId: "", seats: "3", vehicle: "" });
  }

  function issueText(issue: SeatingIssue): string {
    switch (issue.kind) {
      case "over_capacity": {
        const d = drivers.find((x) => x.id === issue.driverId);
        return `${d ? name(d.member_id) : "A"}'s car has ${issue.riders} riders for ${issue.seats} seats.`;
      }
      case "rider_without_driver":
        return `${name(issue.memberId)} is listed as a rider but has no driver.`;
      case "driver_also_rider":
        return `${name(issue.memberId)} is both driving and riding.`;
      case "not_attending":
        return `${name(issue.memberId)} is ${issue.role === "driver" ? "driving" : "riding"} but isn't marked as going.`;
    }
  }

  const riderOptionsFor = (driverId: string) =>
    [
      { value: "", label: "No car" },
      ...check.drivers.map((d) => ({
        value: d.driverId,
        label: `${name(d.memberId)} (${d.riders.length}/${d.seats})`,
        disabled: d.driverId !== driverId && d.open <= 0,
      })),
    ].filter((o) => !("disabled" in o) || !o.disabled || o.value === driverId);

  return (
    <div className="ds-page-stack">
      <Card>
        <CardHeader
          title="Cars"
          icon={<Car size={16} />}
          description={`${drivers.length} driver${drivers.length === 1 ? "" : "s"} · ${check.seatsTaken} of ${check.totalSeats} passenger seats taken · ${check.unassigned.length} without a seat`}
          action={
            canManage && check.unassigned.length > 0 && check.seatsOpen > 0 ? (
              <Button size="sm" variant="secondary" icon={<Wand2 size={14} />} loading={busy}
                onClick={async () => {
                  const r = await post({ action: "auto_assign" });
                  if (r.ok && r.data.message) toast.success(r.data.message);
                }}
              >
                Fill open seats
              </Button>
            ) : undefined
          }
        />

        {check.issues.length > 0 && (
          <ul role="alert" className="type-small" style={{ margin: "0 0 12px", paddingLeft: 18, color: "var(--color-danger, #b91c1c)" }}>
            {check.issues.map((i, n) => <li key={n}>{issueText(i)}</li>)}
          </ul>
        )}

        {drivers.length === 0 ? (
          <EmptyState title="No drivers yet" description={canManage ? "Add members who are driving and how many passengers they can take." : "Drivers will appear here."} />
        ) : (
          <div className="ds-page-stack" style={{ gap: 12 }}>
            {check.drivers.map((d) => {
              const row = drivers.find((x) => x.id === d.driverId)!;
              const over = d.riders.length > d.seats;
              return (
                <div key={d.driverId} className="ds-card" style={{ padding: 12 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <div>
                      <p className="type-body" style={{ margin: 0, fontWeight: 600 }}>{name(d.memberId)}</p>
                      <p className="type-small" style={{ margin: 0 }}>
                        {row.vehicle ? `${row.vehicle} · ` : ""}{d.riders.length}/{d.seats} seats
                      </p>
                    </div>
                    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                      <Badge label={over ? "Over capacity" : d.open === 0 ? "Full" : `${d.open} open`} color={over ? "red" : d.open === 0 ? "gray" : "green"} />
                      {canManage && (
                        <>
                          <Select
                            aria-label={`Passenger seats in ${name(d.memberId)}'s car`}
                            value={String(d.seats)}
                            disabled={busy}
                            onChange={(e) => post({ action: "update_driver", driverId: d.driverId, seats: Number(e.target.value), vehicle: row.vehicle ?? "" }, "Seats updated")}
                            options={Array.from({ length: MAX_SEATS + 1 }, (_, n) => ({ value: String(n), label: `${n} seats` }))}
                          />
                          <Button
                            size="sm"
                            variant="secondary"
                            aria-label={`Remove ${name(d.memberId)} as a driver`}
                            icon={<Trash2 size={14} />}
                            disabled={busy}
                            onClick={async () => {
                              if (d.riders.length === 0 || (await confirm({ title: "Remove this car?", description: d.riders.length === 1 ? "1 rider needs a new seat." : `${d.riders.length} riders need a new seat.`, confirmLabel: "Remove car", danger: true }))) {
                                void post({ action: "remove_driver", driverId: d.driverId }, "Driver removed");
                              }
                            }}
                          />
                        </>
                      )}
                    </div>
                  </div>
                  {d.riders.length > 0 && (
                    <ul style={{ margin: "8px 0 0", paddingLeft: 18 }} className="type-small">
                      {d.riders.map((id) => (
                        <li key={id}>
                          {name(id)}
                          {canManage && (
                            <button
                              type="button"
                              className="type-small"
                              style={{ marginLeft: 8, color: "var(--color-org-primary)", background: "none", border: 0, cursor: "pointer" }}
                              disabled={busy}
                              onClick={() => post({ action: "assign_rider", memberId: id, driverId: null })}
                            >
                              Remove from car
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {canManage && (
          <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 2fr auto", gap: 8, marginTop: 16, alignItems: "end" }}>
            <Select
              label="New driver"
              value={newDriver.memberId}
              onChange={(e) => setNewDriver({ ...newDriver, memberId: e.target.value })}
              placeholder="Choose someone going…"
              options={driverOptions}
            />
            <Input
              label="Passenger seats"
              type="number"
              min={0}
              max={MAX_SEATS}
              value={newDriver.seats}
              onChange={(e) => setNewDriver({ ...newDriver, seats: e.target.value })}
            />
            <Input
              label="Vehicle (optional)"
              value={newDriver.vehicle}
              onChange={(e) => setNewDriver({ ...newDriver, vehicle: e.target.value })}
              placeholder="Silver minivan"
            />
            <Button size="sm" loading={busy} disabled={!newDriver.memberId || parseSeats(newDriver.seats) === null} onClick={addDriver}>
              Add driver
            </Button>
          </div>
        )}
      </Card>

      <Card>
        <CardHeader title="Without a seat" description="Going, not driving and not in a car yet." />
        {check.unassigned.length === 0 ? (
          <p className="type-small" style={{ margin: 0 }}>Everyone going has a seat.</p>
        ) : (
          <div className="ds-table-wrap">
            <table className="ds-table">
              <thead>
                <tr>
                  <th>Member</th>
                  {canManage && <th>Car</th>}
                </tr>
              </thead>
              <tbody>
                {check.unassigned.map((id) => (
                  <tr key={id}>
                    <td>{name(id)}</td>
                    {canManage && (
                      <td>
                        <Select
                          aria-label={`Car for ${name(id)}`}
                          value=""
                          disabled={busy || check.seatsOpen === 0}
                          onChange={(e) => e.target.value && post({ action: "assign_rider", memberId: id, driverId: e.target.value })}
                          options={riderOptionsFor("")}
                        />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
