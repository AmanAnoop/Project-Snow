"use client";

import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Button, Modal, PeoplePicker, type PickerPerson } from "@/components/ui";
import type { Photo, PhotoStatus } from "@/types";

export async function loadChapterPeople(orgId: string): Promise<PickerPerson[]> {
  const res = await fetch(`/api/members?org_id=${encodeURIComponent(orgId)}&scope=roster`);
  if (!res.ok) throw new Error();
  return ((await res.json()) as Array<{ id: string; full_name: string; profile_photo_url?: string | null }>)
    .map((m) => ({ id: m.id, name: m.full_name, src: m.profile_photo_url ?? null }));
}

interface PhotoPeopleDialogProps {
  orgId: string;
  photo: Photo;
  onClose: () => void;
  onStatus: (photoId: string, status: PhotoStatus) => void;
}

/** Who is in a photo. Adding someone who asked not to be posted holds the photo back. */
export function PhotoPeopleDialog({ orgId, photo, onClose, onStatus }: PhotoPeopleDialogProps) {
  const [people, setPeople] = useState<PickerPerson[] | null>(null);
  const [saved, setSaved] = useState<string[]>([]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let current = true;
    (async () => {
      const [everyone, res] = await Promise.all([loadChapterPeople(orgId), fetch(`/api/photos/people?photo_id=${encodeURIComponent(photo.id)}`)]);
      if (!res.ok) throw new Error();
      const inPhoto = (await res.json()) as Array<{ memberId: string; name: string }>;
      if (!current) return;
      // Someone who has left the roster since stays in the list.
      const known = new Set(everyone.map((p) => p.id));
      setPeople([...everyone, ...inPhoto.filter((p) => !known.has(p.memberId)).map((p) => ({ id: p.memberId, name: p.name }))]);
      setSaved(inPhoto.map((p) => p.memberId));
      setChosen(inPhoto.map((p) => p.memberId));
    })().catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [orgId, photo.id]);

  async function save() {
    setSaving(true);
    const changes = [
      ...chosen.filter((id) => !saved.includes(id)).map((memberId) => ({ memberId, inPhoto: true })),
      ...saved.filter((id) => !chosen.includes(id)).map((memberId) => ({ memberId, inPhoto: false })),
    ];
    let now = saved;
    let status: PhotoStatus = photo.status;
    for (const change of changes) {
      const res = await fetch("/api/photos/people", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ photoId: photo.id, ...change }),
      }).catch(() => null);
      if (!res?.ok) {
        toast.error((await res?.json().catch(() => null))?.error ?? "Not everyone was saved. Try again.");
        setSaved(now);
        setSaving(false);
        onStatus(photo.id, status);
        return;
      }
      status = ((await res.json()) as { status: PhotoStatus }).status;
      now = change.inPhoto ? [...now, change.memberId] : now.filter((id) => id !== change.memberId);
    }
    setSaving(false);
    onStatus(photo.id, status);
    if (status === "do_not_post" && photo.status !== "do_not_post") toast("Someone in this photo asked not to be posted, so it's now marked do not post.");
    else toast.success("Saved");
    onClose();
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Who's in this photo?"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={saving} disabled={!people} onClick={save}>Save</Button></>}
    >
      {failed ? <p className="text-sm text-muted-foreground">Couldn&apos;t load the people. Close this and try again.</p>
        : people ? <PeoplePicker people={people} value={chosen} onChange={setChosen} suggested={saved} label="Who's in this photo?" />
        : <p className="text-sm text-muted-foreground">Loading...</p>}
    </Modal>
  );
}
