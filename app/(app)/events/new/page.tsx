"use client";

import { useState, useEffect, useRef } from "react";
import { checklistFor, riskTier } from "@/lib/risk-model";
import { orgTerms } from "@/lib/terminology";
import { localInputToIso } from "@/lib/datetime-local";
import { useRouter, useSearchParams } from "next/navigation";
import { Calendar, ChevronLeft, DollarSign, Image as ImageIcon, Users } from "lucide-react";
import toast from "react-hot-toast";
import { useOrg } from "@/hooks/use-org";
import { LocationFields, type LocationFieldValues } from "@/components/location/location-fields";
import { Button, Input, PageHeader, PageSkeleton, Select, Textarea, Alert } from "@/components/ui";

import { eventTypesForOrgType } from "@/lib/org-product";
import { eventTemplatesForOrgType, getEventTemplateById } from "@/lib/event-templates";
import { formatCurrency } from "@/lib/utils";
import { FastNewEvent, type FastStart } from "@/components/events/fast-new-event";

/** How long /events/new waits to hear which form to show. */
const FAST_CHECK_MS = 2500;

function FullNewEventPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { orgId, orgType } = useOrg();
  const [saving, setSaving] = useState(false);
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const [coverUploading, setCoverUploading] = useState(false);
  const [coverSuggestions, setCoverSuggestions] = useState<Array<{ url: string; label: string }>>([]);
  const coverRef = useRef<HTMLInputElement>(null);

  const [form, setForm] = useState({
    title: "",
    type: "other",
    description: "",
    locationValues: {
      venueName: "",
      address: "",
      destination: "",
      departureLocation: "",
      meetingPoint: "",
    } as LocationFieldValues,
    startsAt: "",
    endsAt: "",
    repeatWeekly: false,
    repeatWeeks: "8",
    rsvpEnabled: true,
    rsvpLimit: "",
    waitlistEnabled: false,
    showGuestList: false,
    alcohol: false,
    offCampus: false,
    expectedAttendance: "",
    riskLevel: "low",
    budgetAmount: "",
    pricePerPerson: "",
    dresscode: "",
    playlistUrl: "",
    theme: "",
    isPrivate: false,
    isPointOpportunity: false,
    pointValue: "",
    pointCategory: "",
  });

  const eventTypes = eventTypesForOrgType(orgType || "general_org");
  const eventTemplates = eventTemplatesForOrgType(orgType || "general_org");
  const [templateId, setTemplateId] = useState("");

  function applyEventTemplate(id: string) {
    setTemplateId(id);
    if (!id) return;
    const tmpl = getEventTemplateById(orgType || "general_org", id);
    if (!tmpl) return;
    setForm((f) => ({
      ...f,
      title: f.title || tmpl.title,
      type: tmpl.eventType,
      description: f.description || tmpl.description,
      riskLevel: tmpl.riskLevel,
      budgetAmount: String(tmpl.budgetAmount),
      pricePerPerson: tmpl.pricePerPerson != null ? String(tmpl.pricePerPerson) : "",
      dresscode: tmpl.dresscode ?? f.dresscode,
      theme: tmpl.theme ?? f.theme,
      rsvpEnabled: tmpl.rsvpEnabled,
    }));
    toast.success(`Applied ${tmpl.label} template`);
  }

  useEffect(() => {
    const type = searchParams.get("type");
    const inviteOnly = searchParams.get("invite_only");
    const types = eventTypesForOrgType(orgType || "general_org");
    if (type) {
      const normalized = type === "brotherhood" ? "brotherhood" : type;
      if (types.some((t) => t.value === normalized)) {
        setForm((f) => ({ ...f, type: normalized }));
      }
    }
    if (inviteOnly === "true" || inviteOnly === "1") {
      setForm((f) => ({ ...f, isPrivate: true }));
    }
  }, [searchParams, orgType]);

  useEffect(() => {
    const venue = form.locationValues.venueName;
    const address = form.locationValues.address;
    const destination = form.locationValues.destination;
    if (!venue && !address && !destination) {
      setCoverSuggestions([]);
      return;
    }
    const timer = setTimeout(async () => {
      const params = new URLSearchParams();
      if (venue) params.set("venue", venue);
      if (address) params.set("address", address);
      if (destination) params.set("destination", destination);
      const res = await fetch(`/api/events/cover-suggest?${params}`);
      if (res.ok) {
        const data = await res.json();
        const suggestions = (data.suggestions ?? []).map((s: { url: string; label: string }) => ({
          url: s.url,
          label: s.label,
        }));
        setCoverSuggestions(suggestions);
        if (!coverUrl && suggestions[0]?.url) {
          setCoverUrl(suggestions[0].url);
        }
      }
    }, 500);
    return () => clearTimeout(timer);
  }, [form.locationValues.venueName, form.locationValues.address, form.locationValues.destination, coverUrl]);

  async function uploadCover(file: File) {
    if (!orgId) return;
    setCoverUploading(true);
    const body = new FormData();
    body.append("file", file);
    body.append("org_id", orgId);
    const res = await fetch("/api/events/cover-upload", { method: "POST", body });
    setCoverUploading(false);
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error ?? "Upload failed");
      return;
    }
    setCoverUrl(data.url);
    toast.success("Cover image uploaded");
  }

  async function createEvent() {
    if (!orgId || !form.title || !form.startsAt) return;
    setSaving(true);

    const res = await fetch("/api/events", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orgId,
        title: form.title,
        type: form.type,
        description: form.description || null,
        location: form.locationValues.venueName || null,
        address: form.locationValues.address || null,
        startsAt: localInputToIso(form.startsAt),
        endsAt: localInputToIso(form.endsAt),
        repeatWeeks: form.repeatWeekly ? parseInt(form.repeatWeeks, 10) || null : null,
        rsvpEnabled: form.rsvpEnabled,
        rsvpLimit: form.rsvpLimit ? parseInt(form.rsvpLimit) : null,
        waitlistEnabled: form.waitlistEnabled,
        showGuestList: form.showGuestList,
        alcohol: form.alcohol,
        offCampus: form.offCampus,
        expectedAttendance: form.expectedAttendance ? parseInt(form.expectedAttendance, 10) : null,
        riskLevel: form.riskLevel,
        budgetAmount: form.budgetAmount ? parseFloat(form.budgetAmount) : null,
        suggestedPrice: form.pricePerPerson || null,
        dresscode: form.dresscode || null,
        playlistUrl: form.playlistUrl || null,
        theme: form.theme || null,
        isPrivate: form.isPrivate,
        coverImageUrl: coverUrl,
        isPointOpportunity: form.isPointOpportunity,
        pointValue: form.pointValue ? parseInt(form.pointValue, 10) : null,
        pointCategory: form.pointCategory || null,
      }),
    });

    setSaving(false);
    if (!res.ok) {
      const err = await res.json();
      toast.error(err.error ?? "Failed to create event");
      return;
    }

    const data = await res.json();
    const made = data.blueprint?.created;
    if (data.series) {
      if (data.series.failed > 0) {
        toast.error(`Created ${data.series.created} of ${data.series.weeks} weekly events. The rest didn't save, so add them again from the first one.`, { duration: 8000 });
      } else {
        toast.success(`Created ${data.series.created} weekly events`, { duration: 5000 });
      }
    }
    if (data.heldForApproval) {
      toast.success("Event created as a draft. It goes live once its risk checklist is approved by the President.", { duration: 6000 });
    } else toast.success(
      made && (made.tasks || made.items)
        ? `Event created with ${made.tasks} tasks and a ${data.blueprint.tier}-risk checklist`
        : "Event created!",
    );
    router.push(`/events/${data.id}`);
  }

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div className="flex items-center gap-3">
        <button aria-label="Go back" onClick={() => router.back()} className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg hover:bg-surface-1 text-muted-foreground">
          <ChevronLeft size={20} />
        </button>
        <PageHeader title="Create event" description="Fill in the details for your event" />
      </div>

      {/* Basic info */}
      <div className="space-y-4">
        {eventTemplates.length > 0 && (
          <Select
            label="Start from template (optional)"
            value={templateId}
            onChange={(e) => applyEventTemplate(e.target.value)}
            options={[
              { value: "", label: "Blank event" },
              ...eventTemplates.map((t) => ({
                value: t.id,
                label: `${t.label} — budget ${formatCurrency(t.budgetAmount)}${t.pricePerPerson != null ? ` · ${formatCurrency(t.pricePerPerson)}/person` : ""}`,
              })),
            ]}
          />
        )}

        <Input label="Event title" required placeholder={`Spring Formal ${new Date().getFullYear()}`} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />

        <div className="grid sm:grid-cols-2 gap-3">
          <Select
            label="Event type"
            value={form.type}
            onChange={(e) => setForm({ ...form, type: e.target.value })}
            options={eventTypes}
          />
          <Select
            label="Risk level"
            value={form.riskLevel}
            onChange={(e) => setForm({ ...form, riskLevel: e.target.value })}
            options={[
              { value: "low", label: "Low risk" },
              { value: "medium", label: "Medium risk" },
              { value: "high", label: "High risk — requires approval" },
              { value: "critical", label: "Critical risk" },
            ]}
          />
        </div>

        <Textarea
          label="Description"
          placeholder="Tell members what to expect..."
          value={form.description}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
        />
      </div>

      {/* Date & location */}
      <div className="space-y-4">
        <h3 className="text-sm font-semibold text-foreground flex items-center gap-2"><Calendar size={15} />Date & location</h3>
        <div className="grid sm:grid-cols-2 gap-3">
          <Input label="Start date & time" type="datetime-local" required value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} />
          <Input label="End date & time" type="datetime-local" value={form.endsAt} onChange={(e) => setForm({ ...form, endsAt: e.target.value })} />
          <label className="flex items-start gap-3 cursor-pointer sm:col-span-2">
            <input
              type="checkbox"
              className="rounded mt-0.5"
              checked={form.repeatWeekly}
              onChange={(e) => setForm({ ...form, repeatWeekly: e.target.checked })}
            />
            <div>
              <p className="text-sm font-medium">Repeats every week</p>
              <p className="text-xs text-muted-foreground">Makes one event for each week, such as a weekly chapter meeting. Each one has its own RSVPs and check-in.</p>
            </div>
          </label>
          {form.repeatWeekly && (
            <Input
              label="Number of weeks, counting this one"
              type="number"
              min={2}
              max={26}
              value={form.repeatWeeks}
              onChange={(e) => setForm({ ...form, repeatWeeks: e.target.value })}
            />
          )}
        </div>
        <LocationFields
          variant="event"
          orgId={orgId ?? undefined}
          values={form.locationValues}
          onChange={(patch) => setForm({ ...form, locationValues: { ...form.locationValues, ...patch } })}
        />
      </div>

      {/* Event page customization */}
      <div className="space-y-4">
        <h3 className="text-sm font-semibold text-foreground flex items-center gap-2"><ImageIcon size={15} aria-hidden />Event page</h3>
        <div className="grid sm:grid-cols-2 gap-3">
          <Input label="Theme" placeholder="Black tie, Neon nights, Decades..." value={form.theme} onChange={(e) => setForm({ ...form, theme: e.target.value })} />
          <Input label="Dress code" placeholder="Cocktail attire, Casual, Costumes..." value={form.dresscode} onChange={(e) => setForm({ ...form, dresscode: e.target.value })} />
        </div>
        <Input label="Playlist link (Spotify, Apple Music)" placeholder="https://open.spotify.com/playlist/..." value={form.playlistUrl} onChange={(e) => setForm({ ...form, playlistUrl: e.target.value })} />

        <div className="space-y-2">
          <p className="text-sm font-medium">Cover image</p>
          {coverUrl && (
            <div
              className="h-32 rounded-xl bg-cover bg-center border border-border"
              style={{ backgroundImage: `url(${coverUrl})` }}
            />
          )}
          <div className="flex gap-2 flex-wrap">
            <Button type="button" variant="secondary" size="sm" loading={coverUploading} onClick={() => coverRef.current?.click()}>
              Upload cover
            </Button>
            {coverUrl && (
              <Button type="button" variant="secondary" size="sm" onClick={() => setCoverUrl(null)}>Remove</Button>
            )}
          </div>
          <input ref={coverRef} type="file" accept="image/*" className="hidden" onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) uploadCover(file);
          }} />
          {coverSuggestions.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">Suggested from location</p>
              <div className="flex gap-2 overflow-x-auto pb-1">
                {coverSuggestions.map((s) => (
                  <button
                    key={s.url}
                    type="button"
                    onClick={() => setCoverUrl(s.url)}
                    className={`flex-shrink-0 w-28 rounded-lg overflow-hidden border-2 ${coverUrl === s.url ? "border-greek-500" : "border-border"}`}
                    title={s.label}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={s.url} alt={s.label} className="w-full h-16 object-cover" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* RSVP settings */}
      <div className="space-y-4">
        <h3 className="text-sm font-semibold text-foreground flex items-center gap-2"><Users size={15} />RSVP settings</h3>
        <div className="space-y-3">
          {[
            { key: "rsvpEnabled", label: "Enable RSVP", description: "Members can RSVP from the event page" },
            { key: "waitlistEnabled", label: "Enable waitlist", description: "Members can join a waitlist if capacity is reached" },
            { key: "showGuestList", label: "Show guest list", description: "Attendees can see who else is going" },
            { key: "isPrivate", label: "Private event", description: "Only visible to members in this org" },
          ].map((opt) => (
            <label key={opt.key} className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                className="rounded mt-0.5"
                checked={Boolean(form[opt.key as keyof typeof form])}
                onChange={(e) => setForm({ ...form, [opt.key]: e.target.checked })}
              />
              <div>
                <p className="text-sm font-medium">{opt.label}</p>
                <p className="text-xs text-muted-foreground">{opt.description}</p>
              </div>
            </label>
          ))}
        </div>
        <Input label="RSVP capacity (optional)" type="number" placeholder="Leave blank for unlimited" value={form.rsvpLimit} onChange={(e) => setForm({ ...form, rsvpLimit: e.target.value })} />
      </div>

      {/* Points */}
      <div className="space-y-4">
        <h3 className="text-sm font-semibold text-foreground">Points</h3>
        <label className="flex items-start gap-3 cursor-pointer p-3 rounded-lg bg-surface-1 border border-border">
          <input
            type="checkbox"
            className="rounded mt-0.5"
            checked={form.isPointOpportunity}
            onChange={(e) => setForm({ ...form, isPointOpportunity: e.target.checked })}
          />
          <div>
            <p className="text-sm font-medium">Counts toward member points</p>
            <p className="text-xs text-muted-foreground">Members earn credit when they check in at this event.</p>
          </div>
        </label>
        {form.isPointOpportunity && (
          <div className="grid sm:grid-cols-2 gap-3">
            <Input
              label="Points to award (optional)"
              type="number"
              placeholder="Uses your chapter default if blank"
              value={form.pointValue}
              onChange={(e) => setForm({ ...form, pointValue: e.target.value })}
            />
            <Input
              label="Category (optional)"
              placeholder={`Philanthropy, service, ${orgTerms(orgType).bond.toLowerCase()}...`}
              value={form.pointCategory}
              onChange={(e) => setForm({ ...form, pointCategory: e.target.value })}
            />
          </div>
        )}
      </div>

      {/* Finance */}
      <div className="space-y-4">
        <h3 className="text-sm font-semibold text-foreground flex items-center gap-2"><DollarSign size={15} />Finance</h3>
        <div className="grid sm:grid-cols-2 gap-3">
          <Input label="Event budget ($)" type="number" placeholder="500.00" value={form.budgetAmount} onChange={(e) => setForm({ ...form, budgetAmount: e.target.value })} />
          <Input
            label="Suggested price per person ($)"
            type="number"
            min={0}
            step="0.01"
            hint="Shown on the event page. It doesn't charge anyone."
            placeholder="25.00"
            value={form.pricePerPerson}
            onChange={(e) => setForm({ ...form, pricePerPerson: e.target.value })}
          />
        </div>
        {form.budgetAmount && form.pricePerPerson && (
          <p className="text-xs text-muted-foreground">
            That&apos;s {formatCurrency(parseFloat(form.pricePerPerson) || 0)} per person against a {formatCurrency(parseFloat(form.budgetAmount) || 0)} total budget.
          </p>
        )}

        <label className="flex items-start gap-3 cursor-pointer p-3 rounded-lg bg-yellow-50 dark:bg-yellow-950/20 border border-yellow-200 dark:border-yellow-800">
          <input
            type="checkbox"
            className="rounded mt-0.5"
            checked={form.alcohol}
            onChange={(e) => setForm({ ...form, alcohol: e.target.checked })}
          />
          <div>
            <p className="text-sm font-medium text-yellow-800 dark:text-yellow-300">Alcohol will be present</p>
            <p className="text-xs text-yellow-700 dark:text-yellow-400">A risk management checklist will be required before this event can be approved.</p>
          </div>
        </label>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input
            label="Expected guests"
            type="number"
            min={0}
            placeholder="e.g. 120"
            value={form.expectedAttendance}
            onChange={(e) => setForm({ ...form, expectedAttendance: e.target.value })}
          />
          <label className="flex items-center gap-3 cursor-pointer p-3 rounded-lg border border-border self-end">
            <input
              type="checkbox"
              className="rounded"
              checked={form.offCampus}
              onChange={(e) => setForm({ ...form, offCampus: e.target.checked })}
            />
            <span className="text-sm font-medium text-foreground">Off campus</span>
          </label>
        </div>

        {(() => {
          const tier = riskTier({
            eventType: form.type,
            alcohol: form.alcohol,
            offCampus: form.offCampus,
            expectedAttendance: parseInt(form.expectedAttendance || "0", 10) || 0,
          });
          const sections = [...new Set(checklistFor({
            eventType: form.type,
            alcohol: form.alcohol,
            offCampus: form.offCampus,
            expectedAttendance: parseInt(form.expectedAttendance || "0", 10) || 0,
          }).map((i) => i.sectionTitle))];
          return (
            <Alert
              type={tier === "high" ? "warning" : "info"}
              title={tier === "high" ? "High-risk event: needs President (and Advisor) approval" : "Low-risk event: the Risk Chair approves"}
              description={`Creating it sets up a risk checklist (${sections.join(", ")}), tasks with deadlines, the forms attendees sign and a starting budget.`}
            />
          );
        })()}
      </div>

      <div className="flex gap-3 pt-2">
        <Button variant="secondary" onClick={() => router.back()} className="flex-1 officer-touch">Cancel</Button>
        <Button onClick={createEvent} loading={saving} disabled={!form.title || !form.startsAt} className="flex-1 officer-touch">
          Create event
        </Button>
      </div>
    </div>
  );
}

/**
 * /events/new: the fast page when this chapter has `fast_events` and the
 * person can manage events (the server decides), otherwise the full form.
 * "?full=1" always opens the full form, and so does a switch check that takes
 * longer than FAST_CHECK_MS. An answer after that is ignored, so the form never
 * changes under someone who has started typing.
 */
export default function NewEventPage() {
  const searchParams = useSearchParams();
  const { orgId, orgType, orgTimeZone, loading } = useOrg();
  const wantsFull = searchParams.get("full") === "1" || searchParams.has("type") || searchParams.has("invite_only");
  // Kept with the chapter it was read for, so switching chapters never shows another chapter's start.
  const [fast, setFast] = useState<{ orgId: string; start: FastStart | null } | null>(null);

  useEffect(() => {
    if (wantsFull || !orgId) return;
    let current = true;
    const stalled = setTimeout(() => {
      if (current) setFast({ orgId, start: null });
      current = false;
    }, FAST_CHECK_MS);
    fetch(`/api/events/fast?org_id=${encodeURIComponent(orgId)}`)
      .then((res) => (res.ok ? res.json() : { enabled: false }))
      .then((data: { enabled?: boolean } & Partial<FastStart>) => {
        if (current) setFast({ orgId, start: data.enabled ? { usualPlace: data.usualPlace ?? null, last: data.last ?? null, coHosts: data.coHosts === true } : null });
      })
      .catch(() => { if (current) setFast({ orgId, start: null }); })
      .finally(() => clearTimeout(stalled));
    return () => { current = false; clearTimeout(stalled); };
  }, [orgId, wantsFull]);

  if (wantsFull || (!loading && !orgId)) return <FullNewEventPage />;
  const ready = fast && fast.orgId === orgId ? fast : null;
  if (!ready || !orgId) return <PageSkeleton />;
  if (!ready.start) return <FullNewEventPage />;
  return <FastNewEvent key={orgId} orgId={orgId} orgType={orgType || "general_org"} timeZone={orgTimeZone} start={ready.start} />;
}
