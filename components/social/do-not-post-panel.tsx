"use client";

import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Button, Card, CardHeader, Modal, PeoplePicker, type PickerPerson } from "@/components/ui";
import { PhotoChoiceCard } from "@/components/social/photo-choice-card";
import { loadChapterPeople } from "@/components/social/photo-people-dialog";

interface Person { memberId: string; name: string; byThemselves: boolean }

/** My own choice, and for people who review photos everyone who asked not to be posted. */
export function DoNotPostPanel({ orgId }: { orgId: string }) {
  const [list, setList] = useState<Person[] | null>(null);
  const [canManage, setCanManage] = useState(false);
  const [failed, setFailed] = useState(false);
  const [adding, setAdding] = useState(false);
  const [people, setPeople] = useState<PickerPerson[]>([]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/photos/do-not-post?org_id=${encodeURIComponent(orgId)}`).catch(() => null);
    if (!res?.ok) { setFailed(true); return; }
    const data = await res.json();
    setFailed(false);
    setList(data.people);
    setCanManage(data.canManage);
  }, [orgId]);
  useEffect(() => { void load(); }, [load]);

  async function save(memberId: string, doNotPost: boolean) {
    setSaving(true);
    const res = await fetch("/api/photos/do-not-post", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId, memberId, doNotPost }),
    }).catch(() => null);
    setSaving(false);
    if (!res?.ok) {
      toast.error((await res?.json().catch(() => null))?.error ?? "That wasn't saved. Try again.");
      return;
    }
    const { photosHeldBack } = await res.json();
    toast.success(photosHeldBack > 0 ? `Saved. ${photosHeldBack} photo${photosHeldBack === 1 ? "" : "s"} held back.` : "Saved");
    setAdding(false);
    setChosen([]);
    void load();
  }

  async function openPicker() {
    setAdding(true);
    try {
      setPeople(await loadChapterPeople(orgId));
    } catch {
      toast.error("Couldn't load the roster. Try again.");
      setAdding(false);
    }
  }

  return (
    <div className="space-y-4">
      <PhotoChoiceCard orgId={orgId} />
      {failed && <p className="text-sm text-muted-foreground">Couldn&apos;t load who asked not to be posted. Refresh to try again.</p>}
      {canManage && list && (
        <Card>
          <CardHeader
            title="People who asked not to be posted"
            description="Photos they're in can't be approved, downloaded or put in a content pack or the yearbook"
            action={<Button size="sm" onClick={openPicker}>Add someone</Button>}
          />
          {list.length === 0 ? <p className="text-sm text-muted-foreground">Nobody has asked yet.</p> : (
            <ul className="divide-y divide-border">
              {list.map((p) => (
                <li key={p.memberId} className="flex min-h-11 items-center justify-between gap-3 py-2">
                  <span className="text-sm font-medium">{p.name}</span>
                  {p.byThemselves
                    ? <span className="text-xs text-muted-foreground">Their own choice</span>
                    : <Button size="sm" variant="secondary" disabled={saving} onClick={() => save(p.memberId, false)}>Remove</Button>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
      <Modal
        open={adding}
        onClose={() => setAdding(false)}
        title="Who asked not to be posted?"
        footer={<><Button variant="secondary" onClick={() => setAdding(false)}>Cancel</Button><Button loading={saving} disabled={chosen.length === 0} onClick={() => save(chosen[0], true)}>Save</Button></>}
      >
        <PeoplePicker people={people} value={chosen} onChange={setChosen} single label="Who asked not to be posted?" />
      </Modal>
    </div>
  );
}
