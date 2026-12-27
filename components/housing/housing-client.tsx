"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import Link from "next/link";
import { Building, Hammer, Home, Plus, UserX, Users } from "lucide-react";
import { useOrg } from "@/hooks/use-org";
import {
  Badge, Button, Card, CardHeader, EmptyState, Input, Modal, PageHeader, Select, StatCard, Textarea, useConfirm
} from "@/components/ui";
import { formatCurrency } from "@/lib/utils";
import { filterActiveMembers } from "@/lib/member-filters";
import toast from "react-hot-toast";
import { errorFromBody, mutate, toastResponseError } from "@/lib/client/mutate";
import { formatInZone, todayInZone } from "@/lib/datetime";
import {
  defaultTerm,
  isActiveOn,
  MAINTENANCE_STATUS_LABEL,
  occupancySummary,
  rentChangeForMove,
  stayMovedFrom,
  type RentChange,
  type RentTerms,
  type PlannedCharge,
  type SkippedAssignment,
} from "@/lib/housing-charges";
import { HouseBuilder } from "@/components/housing/house-builder";
import { REPAIR_PERMISSIONS } from "@/lib/housing-access";
import { usePermissions } from "@/hooks/use-permissions";

interface Room {
  id: string;
  room_number: string;
  capacity: number;
  floor: number | null;
  monthly_rent: number | null;
}

interface Assignment {
  id: string;
  room_id: string;
  member_id: string;
  move_in: string | null;
  move_out: string | null;
  rent_amount: number | null;
  rent_period: "monthly" | "semester" | null;
  rent_due_day: number | null;
  member_profiles: { full_name: string; user_id: string | null } | null;
}

interface Maintenance {
  id: string;
  room_id: string | null;
  submitted_by: string | null;
  description: string;
  priority: string;
  status: string;
  photo_url: string | null;
  /** Present when a photo was uploaded with the request (migration 287). */
  maintenance_photos?: { request_id: string } | Array<{ request_id: string }> | null;
  officer_note: string | null;
  created_at: string;
  resolved_at: string | null;
}

interface HousingContact {
  id: string;
  name: string;
  role_label: string | null;
  category: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
}

interface Member {
  id: string;
  full_name: string;
}

function hasUploadedPhoto(req: { maintenance_photos?: { request_id: string } | Array<{ request_id: string }> | null }): boolean {
  const p = req.maintenance_photos;
  return Array.isArray(p) ? p.length > 0 : Boolean(p);
}

/**
 * Phone photos are often bigger than an upload can carry, so a large photo is
 * redrawn as a JPEG at most 2000 px on its long side. If the browser can't, the
 * original goes, and the server says if it's too big.
 */
async function shrinkPhoto(file: File): Promise<Blob> {
  if (file.size <= 2 * 1024 * 1024 || typeof createImageBitmap !== "function") return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
    return blob && blob.size < file.size ? new File([blob], "photo.jpg", { type: "image/jpeg" }) : file;
  } catch {
    return file;
  }
}

const PRIORITY_COLOR: Record<string, "gray" | "yellow" | "orange" | "red"> = {
  low: "gray", medium: "yellow", high: "orange", urgent: "red",
};

const EMPTY_ASSIGN = { memberId: "", moveIn: "", moveOut: "", rentAmount: "", rentPeriod: "monthly", rentDueDay: "" };

export function HousingClient() {
  const confirm = useConfirm();
  const { orgId, orgTimeZone } = useOrg();
  const { can } = usePermissions();
  // Rooms, stays and rent stay with the officers who run the house. A housing seat alone handles repairs here.
  const canManageHousing = can("manage_housing") && can("handle_repairs");
  const canHandleMaintenance = REPAIR_PERMISSIONS.some((p) => can(p));
  const [today, setToday] = useState(() => todayInZone(orgTimeZone));
  const [rooms, setRooms] = useState<Room[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [maintenance, setMaintenance] = useState<Maintenance[]>([]);
  const [contacts, setContacts] = useState<HousingContact[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [myMemberId, setMyMemberId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [roomOpen, setRoomOpen] = useState(false);
  const [assignRoomId, setAssignRoomId] = useState<string | null>(null);
  const [editAssignment, setEditAssignment] = useState<Assignment | null>(null);
  const [moveOutFor, setMoveOutFor] = useState<Assignment | null>(null);
  const [moveOutDate, setMoveOutDate] = useState("");
  const [maintOpen, setMaintOpen] = useState(false);
  const [contactOpen, setContactOpen] = useState(false);
  const [editContact, setEditContact] = useState<HousingContact | null>(null);
  const [roomForm, setRoomForm] = useState({ roomNumber: "", capacity: "1", floor: "1", monthlyRent: "" });
  const [assignForm, setAssignForm] = useState(EMPTY_ASSIGN);
  /** A move's new rent, checked by the officer ("" until they choose). */
  const [rentConfirmed, setRentConfirmed] = useState(false);
  /** The rents the server just worked out, when the page's were missing or out of date. */
  const [serverRent, setServerRent] = useState<Pick<RentChange, "from" | "to"> | null>(null);
  const assignSaveRef = useRef<HTMLButtonElement>(null);
  const useNewRentRef = useRef<HTMLButtonElement>(null);
  const [maintForm, setMaintForm] = useState({ description: "", priority: "medium", roomId: "", photoUrl: "" });
  /** The photo picked for a new repair request; uploaded when the request is sent. */
  const [maintPhoto, setMaintPhoto] = useState<File | null>(null);
  const [maintLinkInstead, setMaintLinkInstead] = useState(false);
  const [maintStep, setMaintStep] = useState<"" | "photo" | "request">("");
  /** The picked photo's upload, kept so a retry doesn't upload it again. */
  const [maintPhotoPath, setMaintPhotoPath] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [contactForm, setContactForm] = useState({
    name: "", roleLabel: "", category: "general", phone: "", email: "", notes: "",
  });
  const [savingRentConfig, setSavingRentConfig] = useState(false);
  const [rentOpen, setRentOpen] = useState(false);
  const [rentRecurring, setRentRecurring] = useState({ enabled: false, dueDay: 1 });
  const [term, setTerm] = useState(() => defaultTerm(todayInZone(orgTimeZone)));
  const [rentPlan, setRentPlan] = useState<{ planned: PlannedCharge[]; notCharged: SkippedAssignment[]; skipped: number } | null>(null);

  const CONTACT_STARTERS = [
    { name: "House manager", roleLabel: "On-call", category: "general" },
    { name: "Chapter landlord", roleLabel: "Lease contact", category: "landlord" },
    { name: "Campus facilities", roleLabel: "After-hours", category: "campus" },
    { name: "Preferred plumber", roleLabel: "Emergency", category: "plumber" },
    { name: "HVAC service", roleLabel: "Maintenance", category: "hvac" },
  ] as const;

  const load = useCallback(async (oid: string) => {
    setLoading(true);
    const [housingRes, membersRes] = await Promise.all([
      fetch(`/api/housing?org_id=${encodeURIComponent(oid)}`),
      fetch(`/api/members?org_id=${encodeURIComponent(oid)}&scope=roster`),
    ]);
    if (housingRes.ok) {
      const data = await housingRes.json();
      if (data.today) setToday(String(data.today));
      setRooms((data.rooms ?? []) as Room[]);
      setAssignments((data.assignments ?? []) as Assignment[]);
      setMaintenance((data.maintenance ?? []) as Maintenance[]);
      setContacts((data.contacts ?? []) as HousingContact[]);
      setMyMemberId((data.myMemberId as string | null) ?? null);
    } else {
      await toastResponseError(housingRes, "Failed to load housing data");
    }
    if (membersRes.ok) {
      const mems = (await membersRes.json()) as Array<{ id: string; full_name: string; membership_status: string }>;
      setMembers(filterActiveMembers(mems).map((m) => ({ id: m.id, full_name: m.full_name })));
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (orgId) load(orgId);
  }, [orgId, load]);

  useEffect(() => {
    setTerm(defaultTerm(todayInZone(orgTimeZone)));
  }, [orgTimeZone]);

  useEffect(() => {
    if (!orgId || !canManageHousing) return;
    fetch(`/api/org/settings?org_id=${encodeURIComponent(orgId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const cfg = ((data?.org?.settings ?? {}) as Record<string, unknown>).housing_rent as Record<string, unknown> | undefined;
        if (cfg) setRentRecurring({ enabled: Boolean(cfg.recurring_enabled), dueDay: Number(cfg.due_day ?? 1) });
      });
  }, [orgId, canManageHousing]);

  const occupancy = useMemo(
    () => occupancySummary(rooms, assignments, members.map((m) => m.id), today),
    [rooms, assignments, members, today],
  );
  const memberName = useMemo(() => new Map(members.map((m) => [m.id, m.full_name])), [members]);
  const myRoomIds = useMemo(
    () => new Set(assignments.filter((a) => a.member_id === myMemberId && isActiveOn(a, today)).map((a) => a.room_id)),
    [assignments, myMemberId, today],
  );
  const roomOptionsForRequest = canHandleMaintenance ? rooms : rooms.filter((r) => myRoomIds.has(r.id));

  const fmt = (d: string | null) => (d ? formatInZone(d, "date", orgTimeZone) : "");

  async function saveRentRecurring() {
    if (!orgId) return;
    setSavingRentConfig(true);
    await mutate("/api/org/settings", {
      method: "PATCH",
      body: { orgId, settingsPatch: { housing_rent: { recurring_enabled: rentRecurring.enabled, due_day: rentRecurring.dueDay } } },
    }, { success: "Recurring rent settings saved", failure: "Could not save rent schedule" });
    setSavingRentConfig(false);
  }

  async function addRoom() {
    if (!orgId || !roomForm.roomNumber) return;
    setBusy(true);
    const r = await mutate("/api/housing/rooms", {
      body: {
        orgId,
        roomNumber: roomForm.roomNumber,
        capacity: Number(roomForm.capacity) || 1,
        floor: Number(roomForm.floor) || 1,
        monthlyRent: roomForm.monthlyRent ? Number(roomForm.monthlyRent) : null,
      },
    }, { success: "Room added" });
    setBusy(false);
    if (!r.ok) return;
    setRoomOpen(false);
    setRoomForm({ roomNumber: "", capacity: "1", floor: "1", monthlyRent: "" });
    load(orgId);
  }

  function openAssign(roomId: string) {
    setAssignForm({ ...EMPTY_ASSIGN, moveIn: today });
    setRentConfirmed(false);
    setServerRent(null);
    setAssignRoomId(roomId);
  }

  /** Any change to who, when or what rent asks again whether the new rent is right. */
  function changeAssign(patch: Partial<typeof EMPTY_ASSIGN>) {
    setAssignForm((f) => ({ ...f, ...patch }));
    setRentConfirmed(false);
    // Who or when decides which room they left; the rent box doesn't.
    if (patch.memberId !== undefined || patch.moveIn !== undefined) setServerRent(null);
  }

  function openEdit(a: Assignment) {
    setRentConfirmed(false);
    setServerRent(null);
    setAssignForm({
      memberId: a.member_id,
      moveIn: a.move_in ?? "",
      moveOut: a.move_out ?? "",
      rentAmount: a.rent_amount != null ? String(a.rent_amount) : "",
      rentPeriod: a.rent_period ?? "monthly",
      rentDueDay: a.rent_due_day != null ? String(a.rent_due_day) : "",
    });
    setEditAssignment(a);
  }

  async function saveAssignment() {
    if (!orgId) return;
    const shared = {
      orgId,
      moveIn: assignForm.moveIn || null,
      moveOut: assignForm.moveOut || null,
      rentAmount: assignForm.rentAmount === "" ? null : Number(assignForm.rentAmount),
      rentPeriod: assignForm.rentPeriod as "monthly" | "semester",
    };
    setBusy(true);
    // Exactly the rents on the screen. The server asks again if they aren't right any more.
    const confirmedRent = rentConfirmed && rentChange ? { from: rentChange.from, to: rentChange.to } : null;
    const res = await fetch("/api/housing/assignments", {
      method: editAssignment ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(editAssignment
        ? { ...shared, id: editAssignment.id, rentDueDay: assignForm.rentDueDay === "" ? null : Number(assignForm.rentDueDay), confirmedRent }
        : { ...shared, roomId: assignRoomId, memberId: assignForm.memberId, confirmedRent }),
    }).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    setBusy(false);
    if (!res?.ok) {
      if (res?.status === 409 && body?.rentChange) {
        setServerRent(body.rentChange as Pick<RentChange, "from" | "to">);
        setRentConfirmed(false);
        setTimeout(() => useNewRentRef.current?.focus(), 0);
        return;
      }
      toast.error(res ? errorFromBody(body, "Couldn't save. Try again.") : "Couldn't reach the server. Check your connection and try again.");
      return;
    }
    toast.success(editAssignment ? "Assignment updated" : "Member assigned");
    setAssignRoomId(null);
    setEditAssignment(null);
    load(orgId);
  }

  async function confirmMoveOut() {
    if (!orgId || !moveOutFor) return;
    setBusy(true);
    const qs = new URLSearchParams({ org_id: orgId, id: moveOutFor.id });
    if (moveOutDate) qs.set("move_out", moveOutDate);
    const r = await mutate(`/api/housing/assignments?${qs}`, { method: "DELETE" }, { success: "Move-out recorded" });
    setBusy(false);
    if (!r.ok) return;
    setMoveOutFor(null);
    load(orgId);
  }

  function openRepairForm(roomId: string) {
    setMaintForm({ description: "", priority: "medium", roomId, photoUrl: "" });
    setMaintPhoto(null);
    setMaintPhotoPath(null);
    setMaintLinkInstead(false);
    setMaintOpen(true);
  }

  async function submitMaintenance() {
    if (!orgId || !maintForm.description.trim()) return;
    setBusy(true);
    let photoPath: string | null = maintLinkInstead ? null : maintPhotoPath;
    if (maintPhoto && !maintLinkInstead && !photoPath) {
      setMaintStep("photo");
      const form = new FormData();
      form.set("org_id", orgId);
      form.set("file", await shrinkPhoto(maintPhoto));
      const up = await fetch("/api/housing/maintenance/photo", { method: "POST", body: form }).catch(() => null);
      const upBody = up ? await up.json().catch(() => null) : null;
      if (!up?.ok || !upBody?.photoPath) {
        setBusy(false);
        setMaintStep("");
        toast.error(upBody?.error ?? "The photo didn't upload, so the request wasn't sent. Try again, or send it without the photo.");
        return;
      }
      photoPath = String(upBody.photoPath);
      setMaintPhotoPath(photoPath);
    }
    setMaintStep("request");
    const r = await mutate<{ photoAttached?: boolean }>("/api/housing/maintenance", {
      body: {
        orgId,
        description: maintForm.description,
        priority: maintForm.priority,
        roomId: maintForm.roomId || null,
        photoUrl: maintLinkInstead ? maintForm.photoUrl || null : null,
        photoPath,
      },
    }, photoPath ? {} : { success: "Maintenance request submitted" });
    setBusy(false);
    setMaintStep("");
    if (!r.ok) return;
    // Only the server knows whether the photo was attached, so say so after it answers.
    if (photoPath && r.data.photoAttached === true) toast.success("Maintenance request sent with the photo");
    else if (photoPath) toast.error("The request was sent, but the photo didn't attach. Tell the house manager about it, or send the photo another way.");
    setMaintPhotoPath(null);
    setMaintOpen(false);
    setMaintForm({ description: "", priority: "medium", roomId: "", photoUrl: "" });
    setMaintPhoto(null);
    setMaintLinkInstead(false);
    load(orgId);
  }

  /** Opens a repair photo through a short link made after checking who's asking. */
  async function openRepairPhoto(id: string) {
    if (!orgId) return;
    // Opened first, so the browser doesn't block it as a pop-up.
    const tab = window.open("", "_blank");
    const res = await fetch(`/api/housing/maintenance/photo?org_id=${encodeURIComponent(orgId)}&id=${encodeURIComponent(id)}`).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    if (res?.ok && typeof body?.url === "string" && /^https:\/\//.test(body.url)) {
      if (tab) {
        tab.opener = null;
        tab.location.href = body.url;
      } else {
        window.location.href = body.url;
      }
      return;
    }
    tab?.close();
    toast.error(body?.error ?? "Couldn't open the photo. Try again.");
  }

  async function updateMaintenance(id: string, patch: { status?: string; officerNote?: string | null }) {
    if (!orgId) return;
    const r = await mutate("/api/housing/maintenance", { method: "PATCH", body: { id, orgId, ...patch } }, { success: "Request updated" });
    if (r.ok) load(orgId);
  }

  async function saveContact() {
    if (!orgId || !contactForm.name.trim()) return;
    const payload = { orgId, ...contactForm, roleLabel: contactForm.roleLabel };
    const r = editContact
      ? await mutate("/api/housing/contacts", { method: "PATCH", body: { id: editContact.id, ...payload } }, { success: "Contact updated", failure: "Failed to save contact" })
      : await mutate("/api/housing/contacts", { body: payload }, { success: "Contact added", failure: "Failed to save contact" });
    if (!r.ok) return;
    setContactOpen(false);
    setEditContact(null);
    setContactForm({ name: "", roleLabel: "", category: "general", phone: "", email: "", notes: "" });
    load(orgId);
  }

  async function deleteContact(id: string) {
    if (!orgId || !(await confirm({ title: "Remove this contact?", confirmLabel: "Remove contact", danger: true }))) return;
    const r = await mutate(`/api/housing/contacts?id=${id}&org_id=${encodeURIComponent(orgId)}`, { method: "DELETE" }, { failure: "Could not delete contact" });
    if (r.ok) load(orgId);
  }

  function openEditContact(c: HousingContact) {
    setEditContact(c);
    setContactForm({
      name: c.name, roleLabel: c.role_label ?? "", category: c.category,
      phone: c.phone ?? "", email: c.email ?? "", notes: c.notes ?? "",
    });
    setContactOpen(true);
  }

  function applyContactStarter(starter: typeof CONTACT_STARTERS[number]) {
    setEditContact(null);
    setContactForm({ name: starter.name, roleLabel: starter.roleLabel, category: starter.category, phone: "", email: "", notes: "" });
    setContactOpen(true);
  }

  async function runRent(preview: boolean) {
    if (!orgId) return;
    setBusy(true);
    const r = await mutate<{ planned: PlannedCharge[]; notCharged: SkippedAssignment[]; skipped: number; message: string }>(
      "/api/housing/rent-charges",
      { body: { orgId, term, preview } },
      { silent: preview, failure: "Failed to create rent charges" },
    );
    setBusy(false);
    if (!r.ok) {
      if (preview) setRentPlan(null);
      return;
    }
    if (preview) {
      setRentPlan({ planned: r.data.planned, notCharged: r.data.notCharged, skipped: r.data.skipped });
      return;
    }
    toast.success(r.data.message);
    setRentOpen(false);
    setRentPlan(null);
    load(orgId);
  }

  const openMaintenance = maintenance.filter((m) => m.status === "open" || m.status === "in_progress").length;
  // Pins on the drawing: open repairs per room, from the requests this viewer may see.
  const repairPins: Record<string, number> = {};
  for (const m of maintenance) {
    if (m.room_id && (m.status === "open" || m.status === "in_progress")) repairPins[m.room_id] = (repairPins[m.room_id] ?? 0) + 1;
  }
  const planTotal = rentPlan?.planned.reduce((s, c) => s + c.amount, 0) ?? 0;
  const assignmentById = new Map(assignments.map((a) => [a.id, a]));

  // Assigning someone who just left another room is a move: show how rent changes.
  const roomRent = (roomId: string | null) => rooms.find((r) => r.id === roomId)?.monthly_rent ?? null;
  const movedFrom = !editAssignment && assignForm.memberId && assignForm.moveIn
    ? stayMovedFrom(
      assignments.filter((a) => a.member_id === assignForm.memberId).map((a) => ({
        moveIn: a.move_in, moveOut: a.move_out, rentAmount: a.rent_amount, rentPeriod: a.rent_period, roomRent: roomRent(a.room_id),
      })),
      assignForm.moveIn,
    )
    : null;
  const asStay = (t: RentTerms) => ({ rentAmount: t.fromRoom ? null : t.amount, rentPeriod: t.period, roomRent: t.fromRoom ? t.amount : null });
  const rentChange = rentChangeForMove(serverRent ? asStay(serverRent.from) : movedFrom, {
    rentAmount: assignForm.rentAmount === "" ? null : Number(assignForm.rentAmount),
    rentPeriod: assignForm.rentPeriod as "monthly" | "semester",
    roomRent: serverRent?.to.fromRoom ? serverRent.to.amount : roomRent(editAssignment?.room_id ?? assignRoomId),
  });
  const rentChangeMessage = rentChange?.message ?? null;
  // The old rent can be kept as is unless it was room rent charged per semester.
  const keepable = rentChange && rentChange.from.amount != null
    && (rentChange.from.period === "monthly" || !rentChange.from.fromRoom)
    ? rentChange.from
    : null;

  return (
    <div className="ds-page-stack">
      <PageHeader
        title="Housing"
        description="Rooms, occupancy, rent and maintenance"
        action={
          <div className="payments-action-bar flex gap-2 flex-wrap justify-end items-center">
            <Link href="/payments"><Button size="sm" variant="secondary">Payments</Button></Link>
            <Link href="/finance"><Button size="sm" variant="secondary">Budget</Button></Link>
            {canManageHousing && (
              <>
                <Button size="sm" icon={<Plus size={14} />} onClick={() => { setRentPlan(null); setRentOpen(true); }}>
                  Generate rent
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setEditContact(null);
                    setContactForm({ name: "", roleLabel: "", category: "general", phone: "", email: "", notes: "" });
                    setContactOpen(true);
                  }}
                >
                  Add contact
                </Button>
                <Button size="sm" icon={<Plus size={14} />} onClick={() => setRoomOpen(true)}>Add room</Button>
              </>
            )}
          </div>
        }
      />

      {orgId && (
        <HouseBuilder
          key={orgId}
          orgId={orgId}
          rooms={rooms.map((r) => ({ id: r.id, room_number: r.room_number, capacity: r.capacity }))}
          onRoomsChanged={() => load(orgId)}
          people={canManageHousing ? {
            living: assignments
              .filter((a) => isActiveOn(a, today))
              .map((a) => ({ roomId: a.room_id, memberId: a.member_id, name: a.member_profiles?.full_name ?? memberName.get(a.member_id) ?? "" })),
            upcoming: assignments
              .filter((a) => a.move_in != null && a.move_in > today)
              .map((a) => ({ roomId: a.room_id, memberId: a.member_id, name: a.member_profiles?.full_name ?? memberName.get(a.member_id) ?? "", moveIn: fmt(a.move_in) })),
            waiting: occupancy.membersWithoutRoom.map((id) => ({ memberId: id, name: memberName.get(id) ?? "" })),
            today,
          } : undefined}
          repairs={repairPins}
          myRoomIds={[...myRoomIds]}
          onReport={(roomId) => openRepairForm(roomId)}
        />
      )}

      <div className="ds-stat-grid">
        <StatCard title="Beds filled" value={`${occupancy.assigned}/${occupancy.capacity}`} icon={<Users size={18} />} delta={occupancy.upcomingMoveIns > 0 ? `${occupancy.upcomingMoveIns} moving in soon` : undefined} />
        <StatCard title="Vacancies" value={occupancy.vacancies} icon={<Home size={18} />} />
        {canManageHousing && (
          <StatCard title="Members without a room" value={occupancy.membersWithoutRoom.length} icon={<UserX size={18} />} />
        )}
        <StatCard title="Open maintenance" value={openMaintenance} deltaType={openMaintenance > 0 ? "down" : "neutral"} icon={<Hammer size={18} />} />
      </div>

      {canManageHousing && (
        <Card padding="sm">
          <CardHeader title="Recurring rent" description="Post each month's rent automatically on the due day (chapter time zone)" />
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-end gap-4">
            <label className="flex items-center gap-2 cursor-pointer sm:pb-2">
              <input
                type="checkbox"
                className="rounded"
                checked={rentRecurring.enabled}
                onChange={(e) => setRentRecurring({ ...rentRecurring, enabled: e.target.checked })}
              />
              <span className="text-sm">Enable auto-posting</span>
            </label>
            <Input
              label="Default due day of month"
              type="number"
              min={1}
              max={28}
              className="w-full sm:w-32"
              value={String(rentRecurring.dueDay)}
              onChange={(e) => setRentRecurring({ ...rentRecurring, dueDay: Math.min(28, Math.max(1, Number(e.target.value) || 1)) })}
            />
            <Button size="sm" variant="secondary" loading={savingRentConfig} onClick={saveRentRecurring} className="sm:mb-0.5">
              Save schedule
            </Button>
          </div>
        </Card>
      )}

      <div className="grid lg:grid-cols-2 gap-5">
        <Card>
          <CardHeader title="Rooms and occupancy" icon={<Home size={16} />} />
          {loading ? (
            <p className="text-sm text-muted-foreground">Loading...</p>
          ) : rooms.length === 0 ? (
            <EmptyState
              icon={<Building size={20} />}
              title="No rooms configured"
              description="Add your chapter house rooms to start tracking assignments."
              action={canManageHousing ? <Button size="sm" onClick={() => setRoomOpen(true)}>Add room</Button> : undefined}
            />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {rooms.map((room) => {
                const occ = occupancy.rooms.find((o) => o.roomId === room.id);
                const people = assignments.filter((a) => a.room_id === room.id);
                const full = (occ?.vacancies ?? 0) === 0;
                return (
                  <div
                    key={room.id}
                    className={`p-4 rounded-xl border text-left ${full ? "bg-greek-50 border-greek-200 dark:bg-greek-950/20 dark:border-greek-800" : "bg-surface-1 border-border"}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-bold text-foreground">#{room.room_number}</p>
                        <p className="text-xs text-muted-foreground">Floor {room.floor ?? 1}</p>
                      </div>
                      <Badge
                        label={occ?.overCapacity ? "Over capacity" : full ? "Full" : `${occ?.vacancies ?? 0} open`}
                        color={occ?.overCapacity ? "red" : full ? "gray" : "green"}
                      />
                    </div>
                    <p className="text-xs text-muted-foreground">{occ?.assigned ?? 0}/{room.capacity ?? 1} living here</p>
                    {room.monthly_rent != null && (
                      <p className="text-xs font-medium text-greek-600">{formatCurrency(Number(room.monthly_rent))}/mo</p>
                    )}
                    {people.map((a) => {
                      const upcoming = a.move_in != null && a.move_in > today;
                      const name = a.member_profiles?.full_name ?? memberName.get(a.member_id) ?? "Member";
                      const rent = a.rent_amount != null
                        ? `${formatCurrency(Number(a.rent_amount))}/${a.rent_period === "semester" ? "semester" : "mo"}`
                        : a.rent_period === "semester" ? "Semester rent" : null;
                      return (
                        <div key={a.id} className="mt-2 pt-2 border-t border-border space-y-0.5">
                          <p className="text-xs font-medium truncate">
                            {name}{upcoming ? " (moving in)" : ""}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {a.move_in ? `In ${fmt(a.move_in)}` : "Move-in not set"}
                            {a.move_out ? ` · Out ${fmt(a.move_out)}` : ""}
                            {rent ? ` · ${rent}` : ""}
                            {a.rent_due_day ? ` · due day ${a.rent_due_day}` : ""}
                          </p>
                          {canManageHousing && (
                            <div className="flex gap-1 pt-1">
                              <Button size="sm" variant="secondary" onClick={() => openEdit(a)} aria-label={`Edit ${name}'s assignment`}>Edit</Button>
                              {!a.move_out && (
                                <Button size="sm" variant="secondary" onClick={() => { setMoveOutDate(today); setMoveOutFor(a); }} aria-label={`Move out ${name}`}>Move out</Button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                    {canManageHousing && (occ?.vacancies ?? 0) > 0 && (
                      <Button size="sm" variant="secondary" className="w-full mt-2" onClick={() => openAssign(room.id)}>
                        Assign
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {canManageHousing && occupancy.membersWithoutRoom.length > 0 && rooms.length > 0 && (
            <div className="mt-4">
              <p className="text-xs font-medium text-muted-foreground mb-1">Members without a room ({occupancy.membersWithoutRoom.length})</p>
              <p className="text-xs text-muted-foreground">
                {occupancy.membersWithoutRoom.slice(0, 30).map((id) => memberName.get(id) ?? "Member").join(", ")}
                {occupancy.membersWithoutRoom.length > 30 ? ` and ${occupancy.membersWithoutRoom.length - 30} more` : ""}
              </p>
            </div>
          )}
        </Card>

        <Card>
          <CardHeader
            title="Maintenance requests"
            icon={<Hammer size={16} />}
            description={canHandleMaintenance ? "Everything filed in the chapter" : "Requests you've filed"}
          />
          {maintenance.length === 0 ? (
            <EmptyState icon={<Hammer size={20} />} title="No maintenance requests" />
          ) : (
            <div className="space-y-2">
              {maintenance.map((req) => {
                const room = rooms.find((r) => r.id === req.room_id);
                const done = req.status === "resolved" || req.status === "closed";
                return (
                  <div key={req.id} className="p-3 rounded-lg border border-border space-y-2">
                    <div className="flex items-start gap-2 flex-wrap">
                      <Badge
                        label={MAINTENANCE_STATUS_LABEL[req.status] ?? req.status}
                        color={req.status === "open" ? "red" : req.status === "in_progress" ? "yellow" : "green"}
                      />
                      <Badge label={req.priority} color={PRIORITY_COLOR[req.priority] ?? "gray"} />
                      <div className="flex-1 min-w-[180px]">
                        <p className="text-sm">{req.description}</p>
                        <p className="text-xs text-muted-foreground">
                          {room ? `Room #${room.room_number}` : "Common area"} · {formatInZone(req.created_at, "date", orgTimeZone)}
                          {req.resolved_at ? ` · done ${formatInZone(req.resolved_at, "date", orgTimeZone)}` : ""}
                        </p>
                        {(req.photo_url || hasUploadedPhoto(req)) && (
                          <button type="button" onClick={() => void openRepairPhoto(req.id)} className="inline-flex min-h-11 items-center text-xs text-primary hover:underline">View photo</button>
                        )}
                        {req.officer_note && !canHandleMaintenance && (
                          <p className="text-xs mt-1"><span className="text-muted-foreground">House note:</span> {req.officer_note}</p>
                        )}
                      </div>
                    </div>
                    {canHandleMaintenance && (
                      <div className="flex gap-2 flex-wrap items-end">
                        <div className="flex-1 min-w-[180px]">
                          <Input
                            label="Note for the requester"
                            value={notes[req.id] ?? req.officer_note ?? ""}
                            onChange={(e) => setNotes({ ...notes, [req.id]: e.target.value })}
                            onBlur={() => {
                              const v = notes[req.id];
                              if (v !== undefined && v !== (req.officer_note ?? "")) updateMaintenance(req.id, { officerNote: v || null });
                            }}
                          />
                        </div>
                        {req.status === "open" && (
                          <Button size="sm" variant="secondary" onClick={() => updateMaintenance(req.id, { status: "in_progress" })}>Start</Button>
                        )}
                        {!done && <Button size="sm" onClick={() => updateMaintenance(req.id, { status: "resolved" })}>Done</Button>}
                        {done && <Button size="sm" variant="secondary" onClick={() => updateMaintenance(req.id, { status: "open" })}>Reopen</Button>}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          <Button
            variant="secondary"
            size="sm"
            className="w-full mt-3"
            onClick={() => openRepairForm([...myRoomIds][0] ?? "")}
          >
            Submit maintenance request
          </Button>
        </Card>
      </div>

      <Card>
        <CardHeader title="Local contacts" description="House manager, plumber, landlord, campus facilities" />
        {canManageHousing && contacts.length === 0 && (
          <div className="flex flex-wrap gap-2 mb-4">
            {CONTACT_STARTERS.map((starter) => (
              <Button key={starter.name} size="sm" variant="secondary" onClick={() => applyContactStarter(starter)}>
                + {starter.name}
              </Button>
            ))}
          </div>
        )}
        {contacts.length === 0 ? (
          <EmptyState
            title="No contacts yet"
            description={canManageHousing
              ? "Add contacts your chapter uses for housing emergencies and repairs."
              : "Housing officers maintain emergency contacts for the chapter house."}
          />
        ) : (
          <div className="space-y-2">
            {contacts.map((c) => (
              <div key={c.id} className="flex items-start justify-between gap-3 p-3 rounded-lg border border-border">
                <div>
                  <p className="font-medium text-sm">{c.name}</p>
                  <p className="text-xs text-muted-foreground">{[c.role_label, c.category].filter(Boolean).join(" · ")}</p>
                  {(c.phone || c.email) && (
                    <p className="text-xs mt-1">{c.phone}{c.phone && c.email ? " · " : ""}{c.email}</p>
                  )}
                  {c.notes && <p className="text-xs text-muted-foreground mt-1">{c.notes}</p>}
                </div>
                {canManageHousing && (
                  <div className="flex gap-1 flex-shrink-0">
                    <Button size="sm" variant="secondary" onClick={() => openEditContact(c)}>Edit</Button>
                    <Button size="sm" variant="secondary" onClick={() => deleteContact(c.id)}>Remove</Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      <Modal open={roomOpen} onClose={() => setRoomOpen(false)} title="Add room" footer={
        <>
          <Button variant="secondary" onClick={() => setRoomOpen(false)}>Cancel</Button>
          <Button loading={busy} onClick={addRoom}>Save</Button>
        </>
      }>
        <div className="space-y-3">
          <Input label="Room number" value={roomForm.roomNumber} onChange={(e) => setRoomForm({ ...roomForm, roomNumber: e.target.value })} placeholder="101" />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Capacity" type="number" value={roomForm.capacity} onChange={(e) => setRoomForm({ ...roomForm, capacity: e.target.value })} />
            <Input label="Floor" type="number" value={roomForm.floor} onChange={(e) => setRoomForm({ ...roomForm, floor: e.target.value })} />
          </div>
          <Input label="Monthly rent ($)" type="number" value={roomForm.monthlyRent} onChange={(e) => setRoomForm({ ...roomForm, monthlyRent: e.target.value })} />
        </div>
      </Modal>

      <Modal
        open={assignRoomId != null || editAssignment != null}
        onClose={() => { setAssignRoomId(null); setEditAssignment(null); }}
        title={editAssignment ? `Edit ${editAssignment.member_profiles?.full_name ?? "assignment"}` : "Assign member"}
        footer={
          <>
            <Button variant="secondary" onClick={() => { setAssignRoomId(null); setEditAssignment(null); }}>Cancel</Button>
            <Button
              ref={assignSaveRef}
              loading={busy}
              onClick={saveAssignment}
              disabled={(!editAssignment && !assignForm.memberId) || (Boolean(rentChangeMessage) && !rentConfirmed)}
            >
              Save
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {!editAssignment && (
            <Select
              label="Member"
              value={assignForm.memberId}
              onChange={(e) => changeAssign({ memberId: e.target.value })}
              placeholder="Select member"
              options={[
                ...members.filter((m) => occupancy.membersWithoutRoom.includes(m.id)).map((m) => ({ value: m.id, label: m.full_name })),
                ...members.filter((m) => !occupancy.membersWithoutRoom.includes(m.id)).map((m) => ({ value: m.id, label: `${m.full_name} (has a room)` })),
              ]}
            />
          )}
          <div className="grid grid-cols-2 gap-3">
            <Input label="Move-in" type="date" value={assignForm.moveIn} onChange={(e) => changeAssign({ moveIn: e.target.value })} />
            <Input label="Move-out (optional)" type="date" value={assignForm.moveOut} onChange={(e) => changeAssign({ moveOut: e.target.value })} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Select
              label="Rent is charged"
              value={assignForm.rentPeriod}
              onChange={(e) => changeAssign({ rentPeriod: e.target.value })}
              options={[{ value: "monthly", label: "Monthly" }, { value: "semester", label: "Once per semester" }]}
            />
            <Input
              label={assignForm.rentPeriod === "semester" ? "Rent per semester ($)" : "Rent per month ($)"}
              type="number"
              min={0}
              placeholder="Room rent"
              value={assignForm.rentAmount}
              onChange={(e) => changeAssign({ rentAmount: e.target.value })}
            />
          </div>
          {editAssignment && assignForm.rentPeriod === "monthly" && (
            <Select
              label="Due day"
              value={assignForm.rentDueDay}
              onChange={(e) => setAssignForm({ ...assignForm, rentDueDay: e.target.value })}
              placeholder="Chapter default"
              options={Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: `Day ${i + 1}` }))}
            />
          )}
          <p className="text-xs text-muted-foreground">
            Leave rent blank to use the room&apos;s monthly rent (for semester rent: monthly rent × months stayed).
          </p>
          <div role="status" className="sr-only">
            {rentChangeMessage ? (rentConfirmed ? `${rentChangeMessage} New rent checked.` : rentChangeMessage) : ""}
          </div>
          {rentChangeMessage && (
            <div className="space-y-2 rounded-md border border-border bg-bg-subtle p-3" role="group" aria-label="Rent for this move">
              <p className="text-sm font-medium">{rentChangeMessage}</p>
              {rentConfirmed ? (
                <p className="text-sm text-muted-foreground">New rent checked. Save to finish.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {keepable && (
                    <Button
                      size="lg"
                      variant="secondary"
                      onClick={() => {
                        changeAssign({ rentAmount: String(keepable.amount), rentPeriod: keepable.period });
                        setTimeout(() => assignSaveRef.current?.focus(), 0);
                      }}
                    >
                      Keep the old rent
                    </Button>
                  )}
                  <Button
                    ref={useNewRentRef}
                    size="lg"
                    variant="secondary"
                    onClick={() => {
                      setRentConfirmed(true);
                      setTimeout(() => assignSaveRef.current?.focus(), 0);
                    }}
                  >
                    Use the new rent
                  </Button>
                </div>
              )}
              {!keepable && !rentConfirmed && (
                <p className="text-xs text-muted-foreground">To keep the old rent instead, type it in the rent box above.</p>
              )}
            </div>
          )}
        </div>
      </Modal>

      <Modal open={moveOutFor != null} onClose={() => setMoveOutFor(null)} title="Record move-out" footer={
        <>
          <Button variant="secondary" onClick={() => setMoveOutFor(null)}>Cancel</Button>
          <Button loading={busy} onClick={confirmMoveOut}>Save</Button>
        </>
      }>
        <div className="space-y-3">
          <p className="text-sm">{moveOutFor?.member_profiles?.full_name} leaves the room on this date. Rent isn&apos;t charged for months after it.</p>
          <Input label="Move-out date" type="date" value={moveOutDate} onChange={(e) => setMoveOutDate(e.target.value)} />
        </div>
      </Modal>

      <Modal open={maintOpen} onClose={() => setMaintOpen(false)} title="Maintenance request" footer={
        <>
          <Button variant="secondary" onClick={() => setMaintOpen(false)}>Cancel</Button>
          <Button loading={busy} onClick={submitMaintenance} disabled={!maintForm.description.trim()}>
            {maintStep === "photo" ? "Uploading photo…" : maintStep === "request" ? "Sending…" : "Send request"}
          </Button>
        </>
      }>
        <div className="space-y-3">
          <Select
            label="Room"
            value={maintForm.roomId}
            onChange={(e) => setMaintForm({ ...maintForm, roomId: e.target.value })}
            placeholder="Common area"
            options={roomOptionsForRequest.map((r) => ({ value: r.id, label: `#${r.room_number}` }))}
          />
          <Textarea label="What's wrong?" value={maintForm.description} onChange={(e) => setMaintForm({ ...maintForm, description: e.target.value })} />
          <Select
            label="Urgency"
            value={maintForm.priority}
            onChange={(e) => setMaintForm({ ...maintForm, priority: e.target.value })}
            options={[
              { value: "low", label: "Low — whenever" },
              { value: "medium", label: "Medium — this week" },
              { value: "high", label: "High — in the next day or two" },
              { value: "urgent", label: "Urgent — leak, no heat, safety" },
            ]}
          />
          {maintLinkInstead ? (
            <Input
              label="Photo link (optional)"
              type="url"
              placeholder="https://…"
              value={maintForm.photoUrl}
              onChange={(e) => setMaintForm({ ...maintForm, photoUrl: e.target.value })}
            />
          ) : (
            <div className="space-y-1">
              <label htmlFor="repair-photo" className="text-sm font-medium">Photo (optional)</label>
              <input
                id="repair-photo"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="block min-h-11 w-full text-sm file:mr-3 file:min-h-11 file:rounded-control file:border file:border-border file:bg-bg-raised file:px-3"
                onChange={(e) => { setMaintPhoto(e.target.files?.[0] ?? null); setMaintPhotoPath(null); }}
              />
              <p className="text-xs text-muted">Only you and the officers who handle repairs can see it.</p>
            </div>
          )}
          <button
            type="button"
            className="inline-flex min-h-11 items-center text-xs text-muted underline"
            onClick={() => { setMaintLinkInstead(!maintLinkInstead); setMaintPhoto(null); setMaintPhotoPath(null); setMaintForm({ ...maintForm, photoUrl: "" }); }}
          >
            {maintLinkInstead ? "Add a photo from this device instead" : "Paste a link instead"}
          </button>
        </div>
      </Modal>

      <Modal open={rentOpen} onClose={() => setRentOpen(false)} title="Generate semester rent" size="md" footer={
        <>
          <Button variant="secondary" onClick={() => setRentOpen(false)}>Cancel</Button>
          <Button variant="secondary" loading={busy} onClick={() => runRent(true)}>Preview</Button>
          <Button loading={busy} onClick={() => runRent(false)} disabled={!rentPlan || rentPlan.planned.length === 0}>
            Create {rentPlan ? rentPlan.planned.length : ""} charges
          </Button>
        </>
      }>
        <div className="space-y-3">
          <div className="grid sm:grid-cols-3 gap-3">
            <Input label="Semester" value={term.label} onChange={(e) => { setTerm({ ...term, label: e.target.value }); setRentPlan(null); }} />
            <Input label="Starts" type="date" value={term.start} onChange={(e) => { setTerm({ ...term, start: e.target.value }); setRentPlan(null); }} />
            <Input label="Ends" type="date" value={term.end} onChange={(e) => { setTerm({ ...term, end: e.target.value }); setRentPlan(null); }} />
          </div>
          <p className="text-xs text-muted-foreground">
            One charge per resident per month (or one per semester for semester rent), from move-in to move-out,
            due on each resident&apos;s due day. Charges already posted are skipped, so you can run this again safely.
            They show on Payments / Dues as &quot;Housing rent&quot;.
          </p>
          {rentPlan && (
            <div className="p-3 rounded-lg border border-border space-y-1 text-sm">
              <p className="font-medium">
                {rentPlan.planned.length} new charge{rentPlan.planned.length === 1 ? "" : "s"} · {formatCurrency(planTotal)}
                {rentPlan.skipped > 0 ? ` · ${rentPlan.skipped} already posted` : ""}
              </p>
              {rentPlan.planned.slice(0, 8).map((c) => (
                <p key={`${c.assignmentId}-${c.period}`} className="text-xs text-muted-foreground">
                  {assignmentById.get(c.assignmentId)?.member_profiles?.full_name ?? memberName.get(c.memberId) ?? "Member"} · {c.note} · due {fmt(c.dueDate)} · {formatCurrency(c.amount)}
                </p>
              ))}
              {rentPlan.planned.length > 8 && <p className="text-xs text-muted-foreground">…and {rentPlan.planned.length - 8} more</p>}
              {rentPlan.notCharged.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  Not charged: {rentPlan.notCharged.map((s) => `${assignmentById.get(s.assignmentId)?.member_profiles?.full_name ?? "a resident"} (${s.reason.charAt(0).toLowerCase()}${s.reason.slice(1)})`).join(", ")}
                </p>
              )}
            </div>
          )}
        </div>
      </Modal>

      <Modal open={contactOpen} onClose={() => { setContactOpen(false); setEditContact(null); }} title={editContact ? "Edit contact" : "Add local contact"} footer={
        <>
          <Button variant="secondary" onClick={() => { setContactOpen(false); setEditContact(null); }}>Cancel</Button>
          <Button onClick={saveContact} disabled={!contactForm.name.trim()}>Save</Button>
        </>
      }>
        <div className="space-y-3">
          <Input label="Name *" value={contactForm.name} onChange={(e) => setContactForm({ ...contactForm, name: e.target.value })} placeholder="Campus maintenance" />
          <Input label="Role" value={contactForm.roleLabel} onChange={(e) => setContactForm({ ...contactForm, roleLabel: e.target.value })} placeholder="Facilities after-hours" />
          <Select
            label="Category"
            value={contactForm.category}
            onChange={(e) => setContactForm({ ...contactForm, category: e.target.value })}
            options={[
              { value: "general", label: "General" },
              { value: "plumber", label: "Plumber" },
              { value: "electrician", label: "Electrician" },
              { value: "landlord", label: "Landlord" },
              { value: "campus", label: "Campus" },
              { value: "hvac", label: "HVAC" },
            ]}
          />
          <Input label="Phone" type="tel" value={contactForm.phone} onChange={(e) => setContactForm({ ...contactForm, phone: e.target.value })} />
          <Input label="Email" type="email" value={contactForm.email} onChange={(e) => setContactForm({ ...contactForm, email: e.target.value })} />
          <Textarea label="Notes" value={contactForm.notes} onChange={(e) => setContactForm({ ...contactForm, notes: e.target.value })} />
        </div>
      </Modal>
    </div>
  );
}
