"use client";

import { useState, useEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";
import toast from "react-hot-toast";
import { createClient } from "@/lib/supabase/client";
import { useOrg } from "@/hooks/use-org";
import { PageHeader, Tabs } from "@/components/ui";
import type { MemberProfile } from "@/types";
import { NmeProgressBanner } from "@/components/nme/nme-progress-banner";
import { ProfileHeader } from "@/components/profile/profile-header";
import { ProfileForm } from "@/components/profile/profile-form";
import { PrivacySettings } from "@/components/profile/privacy-settings";
import { GreekMatchSettings, type GreekMatchFormData } from "@/components/profile/greekmatch-settings";
import { deleteProfile, setPaused } from "@/components/profile/greekmatch-actions";
import { aboutFields, aboutValues } from "@/components/profile/greekmatch-about";
import { GreekMatchPhotos } from "@/components/profile/greekmatch-photos";
import { AccountSettings } from "@/components/account/account-settings";

interface OrgRole { org_id: string; role: string; org_name: string; org_type: string }

const VALID_TABS = ["profile", "privacy", "security", "notifications", "orgs", "greekmatch"] as const;

export default function ProfilePage() {
  const supabase = createClient();
  const { orgId } = useOrg();
  const fileRef = useRef<HTMLInputElement>(null);
  const searchParams = useSearchParams();

  const [tab, setTab] = useState("profile");
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [memberProfile, setMemberProfile] = useState<MemberProfile | null>(null);
  const [orgRoles, setOrgRoles] = useState<OrgRole[]>([]);
  const [userId, setUserId] = useState<string | null>(null);

  const [form, setForm] = useState({
    fullName: "",
    preferredName: "",
    phone: "",
    classYear: "",
    graduationYear: "",
    major: "",
    hometown: "",
    bio: "",
    pronouns: "",
    emergencyContactName: "",
    emergencyContactPhone: "",
    instagramUrl: "",
    linkedinUrl: "",
    twitterUrl: "",
    profileVisibility: "org_members",
    interests: [] as string[],
    profilePhotoUrl: "",
  });

  const [gmSection, setGmSection] = useState<GreekMatchFormData>({
    optedIn: false,
    paused: false,
    bio: "",
    major: "",
    graduationYear: "",
    interests: "",
    displayName: "",
    birthDate: "",
    birthDateSaved: false,
    gender: "",
    interestedIn: [] as string[],
    showOrgName: true,
    showFullName: false,
    sameOrgOk: false,
    minAge: "18",
    maxAge: "30",
  });
  const [gmPhotos, setGmPhotos] = useState<string[]>([]);
  /** The chapter a saved GreekMatch profile belongs to; only a real move changes it. */
  const [gmOrgId, setGmOrgId] = useState<string | null>(null);
  const [universityId, setUniversityId] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      setUserId(user.id);

      // Your own roster row, private details included (migration 210: the
      // table no longer hands phone or emergency contacts to everyone).
      const profileQuery = supabase
        .rpc("my_member_profile", { p_org_id: orgId ?? null })
        .maybeSingle();

      const orgSettingsQuery = orgId
        ? supabase.from("organizations").select("settings").eq("id", orgId).maybeSingle()
        : Promise.resolve({ data: null });

      const [mpRes, rolesRes, gmRes, orgRes, accountRes] = await Promise.all([
        profileQuery,
        supabase.from("org_members").select("org_id, role, organizations(name, type)").eq("user_id", user.id).neq("status", "removed"),
        supabase.from("greekmatch_profiles").select("*").eq("user_id", user.id).maybeSingle(),
        orgSettingsQuery,
        // Name fields have one source: the account profile (profiles table).
        supabase.from("profiles").select("full_name, preferred_name").eq("id", user.id).maybeSingle(),
      ]);
      const account = accountRes.data as { full_name?: string | null; preferred_name?: string | null } | null;

      if (orgRes.data?.settings) {
        const settings = orgRes.data.settings as Record<string, unknown>;
        setUniversityId(typeof settings.university_id === "string" ? settings.university_id : null);
      }

      // Kept apart from the profile: only its owner can read it.
      const { data: born } = await supabase.from("greekmatch_birthdates").select("birth_date").eq("user_id", user.id).maybeSingle();
      const birth = born?.birth_date ? { birthDate: String(born.birth_date), birthDateSaved: true } : null;

      if (mpRes.data) {
        const mp = mpRes.data as MemberProfile & { bio?: string; pronouns?: string; interests?: string[]; instagram_url?: string; linkedin_url?: string; twitter_url?: string; profile_visibility?: string };
        setMemberProfile(mp);
        setForm({
          fullName: account?.full_name || mp.full_name || "",
          preferredName: account?.preferred_name ?? mp.preferred_name ?? "",
          phone: mp.phone ?? "",
          classYear: mp.class_year ?? "",
          graduationYear: String(mp.graduation_year ?? ""),
          major: mp.major ?? "",
          hometown: mp.hometown ?? "",
          bio: mp.bio ?? "",
          pronouns: mp.pronouns ?? "",
          emergencyContactName: mp.emergency_contact_name ?? "",
          emergencyContactPhone: mp.emergency_contact_phone ?? "",
          instagramUrl: mp.instagram_url ?? "",
          linkedinUrl: mp.linkedin_url ?? "",
          twitterUrl: mp.twitter_url ?? "",
          profileVisibility: mp.profile_visibility ?? "org_members",
          interests: mp.interests ?? [],
          profilePhotoUrl: mp.profile_photo_url ?? "",
        });
      }

      else if (account) {
        setForm((prev) => ({ ...prev, fullName: account.full_name ?? "", preferredName: account.preferred_name ?? "" }));
      }

      if (rolesRes.data) {
        setOrgRoles(rolesRes.data.map((r: Record<string, unknown>) => ({
          org_id: String(r.org_id),
          role: String(r.role),
          org_name: String((r.organizations as Record<string, unknown>)?.name ?? ""),
          org_type: String((r.organizations as Record<string, unknown>)?.type ?? ""),
        })));
      }

      setSavedChapter(String(gmRes.data?.org_id ?? "") || null);

      if (gmRes.data) {
        setGmOrgId(String(gmRes.data.org_id ?? "") || null);
        setGmSection({
          optedIn: true,
          paused: Boolean(gmRes.data.paused) || gmRes.data.is_active === false,
          ...aboutFields(gmRes.data),
          displayName: String(gmRes.data.display_name ?? ""),
          birthDate: "",
          birthDateSaved: false,
          gender: String(gmRes.data.gender ?? ""),
          interestedIn: (gmRes.data.interested_in as string[]) ?? [],
          showOrgName: Boolean(gmRes.data.show_org_name ?? true),
          showFullName: Boolean(gmRes.data.show_full_name ?? false),
          sameOrgOk: Boolean(gmRes.data.same_org_ok ?? false),
          minAge: String(gmRes.data.min_age ?? "18"),
          maxAge: String(gmRes.data.max_age ?? "30"),
          ...birth,
        });
        const photosRes = await fetch("/api/greekmatch/photos");
        if (photosRes.ok) {
          const photosData = await photosRes.json();
          setGmPhotos((photosData.photos as string[]) ?? []);
        }
      } else {
        setGmSection((prev) => ({
          ...prev,
          ...birth,
          displayName: (mpRes.data as MemberProfile)?.preferred_name ?? (mpRes.data as MemberProfile)?.full_name?.split(" ")[0] ?? "",
        }));
      }
    }
    load();
  }, [supabase, orgId]);

  async function saveProfile() {
    if (!userId) return;
    setSaving(true);

    // 1. The chapter roster row first, and only if nobody changed it since it
    //    loaded, so a save from another device or an officer is never
    //    silently replaced.
    if (memberProfile) {
      let update = supabase
        .from("member_profiles")
        .update({
          phone: form.phone || null,
          class_year: form.classYear || null,
          graduation_year: form.graduationYear ? parseInt(form.graduationYear) : null,
          major: form.major || null,
          hometown: form.hometown || null,
          bio: form.bio || null,
          pronouns: form.pronouns || null,
          emergency_contact_name: form.emergencyContactName || null,
          emergency_contact_phone: form.emergencyContactPhone || null,
          instagram_url: form.instagramUrl || null,
          linkedin_url: form.linkedinUrl || null,
          twitter_url: form.twitterUrl || null,
          profile_visibility: form.profileVisibility,
          interests: form.interests,
          profile_photo_url: form.profilePhotoUrl || null,
        })
        .eq("user_id", userId)
        .eq("org_id", memberProfile.org_id);
      if (memberProfile.updated_at) update = update.eq("updated_at", memberProfile.updated_at);
      const { data: saved, error } = await update.select("updated_at").maybeSingle();
      if (error) {
        setSaving(false);
        toast.error("Could not save your profile. Try again.");
        return;
      }
      if (!saved) {
        setSaving(false);
        toast.error("Your profile was changed somewhere else while you were editing. Reload the page to see the latest, then save again.");
        return;
      }
    }

    // 2. Names and phone go to the account profile; a trigger copies the names
    //    to every chapter roster row for this user (migration 075).
    const accountRes = await fetch("/api/account", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fullName: form.fullName, preferredName: form.preferredName, phone: form.phone }),
    });
    if (!accountRes.ok) {
      setSaving(false);
      const err = await accountRes.json().catch(() => ({}));
      toast.error((err as { error?: string }).error ?? "Your chapter profile saved, but your name could not be updated. Try again.");
      return;
    }

    // 3. Remember the row's new version for the next save.
    if (memberProfile) {
      const { data: latest } = await supabase
        .from("member_profiles")
        .select("updated_at")
        .eq("id", memberProfile.id)
        .maybeSingle();
      if (latest?.updated_at) setMemberProfile({ ...memberProfile, updated_at: String(latest.updated_at) });
    }
    setSaving(false);
    toast.success("Profile saved");
  }

  async function uploadAvatar(file: File) {
    if (!userId) return;
    setUploading(true);
    const path = `avatars/${userId}/${Date.now()}-${file.name}`;
    const { data, error } = await supabase.storage.from("avatars").upload(path, file, { upsert: true });
    if (error) { toast.error(error.message); setUploading(false); return; }
    const { data: urlData } = supabase.storage.from("avatars").getPublicUrl(data.path);
    setForm((prev) => ({ ...prev, profilePhotoUrl: urlData.publicUrl }));
    setUploading(false);
    toast.success("Photo updated");
  }

  async function saveGreekMatch() {
    if (!userId) return;
    setSaving(true);
    // The chapter being viewed, which is the one the tab was offered for.
    const currentOrg = orgRoles.find((r) => r.org_id === orgId && (r.org_type === "fraternity" || r.org_type === "sorority"));
    if (!currentOrg) { toast.error("GreekMatch is for Greek organizations only."); setSaving(false); return; }

    const payload = {
      user_id: userId,
      org_id: gmOrgId && orgRoles.some((r) => r.org_id === gmOrgId) ? gmOrgId : currentOrg.org_id,
      display_name: gmSection.displayName,
      gender: gmSection.gender || null,
      interested_in: gmSection.interestedIn,
      show_org_name: gmSection.showOrgName,
      show_full_name: gmSection.showFullName,
      same_org_ok: gmSection.sameOrgOk,
      min_age: parseInt(gmSection.minAge),
      max_age: parseInt(gmSection.maxAge),
      ...aboutValues(gmSection),
    };

    if (!gmSection.birthDateSaved) {
      const { error: birthError } = await supabase.rpc("greekmatch_set_birth_date", { p_birth_date: gmSection.birthDate || null });
      if (birthError) { toast.error(birthError.message); setSaving(false); return; }
      setGmSection((prev) => ({ ...prev, birthDateSaved: true }));
    }

    const { error } = await supabase.from("greekmatch_profiles").upsert(payload, { onConflict: "user_id" });
    setSaving(false);
    if (error) { toast.error(error.message); return; }
    setGmSection((prev) => ({ ...prev, optedIn: true }));
    toast.success(gmSection.paused ? "Saved. You're still paused." : "GreekMatch profile saved! You can now discover matches.");
  }

  async function pauseGreekMatch(paused = true) {
    if (!userId) return;
    const failure = await setPaused(supabase, userId, paused);
    if (failure) { toast.error(failure); return; }
    setGmSection((prev) => ({ ...prev, paused }));
    toast.success(paused ? "GreekMatch paused. You won't appear in discovery." : "You're back in discovery.");
  }

  async function deleteGreekMatch() {
    if (!userId) return;
    const failure = await deleteProfile();
    if (failure) { toast.error(failure); return; }
    setGmSection((prev) => ({ ...prev, optedIn: false, paused: false, displayName: "", gender: "", interestedIn: [], ...aboutFields({}) }));
    setGmPhotos([]);
    setGmOrgId(null);
    toast.success("Your GreekMatch profile is deleted.");
  }

  function toggleInterest(interest: string) {
    setForm((prev) => ({
      ...prev,
      interests: prev.interests.includes(interest)
        ? prev.interests.filter((i) => i !== interest)
        : [...prev.interests, interest],
    }));
  }

  function toggleGmInterest(val: string) {
    setGmSection((prev) => ({
      ...prev,
      interestedIn: prev.interestedIn.includes(val)
        ? prev.interestedIn.filter((v) => v !== val)
        : [...prev.interestedIn, val],
    }));
  }

  // The server says whether the module is on for the chapter being viewed.
  const [gmOnFor, setGmOnFor] = useState<string | null>(null);
  // A saved profile stays with its chapter while the person is still in it.
  const [savedChapter, setSavedChapter] = useState<string | null>(null);
  const savedElsewhere = savedChapter !== orgId && orgRoles.some((r) => r.org_id === savedChapter);
  const showGreekMatch = Boolean(orgId) && gmOnFor === orgId && !savedElsewhere;

  useEffect(() => {
    if (!showGreekMatch) setTab((now) => (now === "greekmatch" ? "profile" : now));
  }, [showGreekMatch]);

  useEffect(() => {
    if (!orgId) return;
    let current = true;
    setGmOnFor(null);
    fetch(`/api/greekmatch/status?org_id=${encodeURIComponent(orgId)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((status) => { if (current && status?.on === true) setGmOnFor(orgId); })
      .catch(() => {});
    return () => { current = false; };
  }, [orgId]);

  useEffect(() => {
    const t = searchParams.get("tab");
    if (t && VALID_TABS.includes(t as typeof VALID_TABS[number])) {
      if (t === "greekmatch" && !showGreekMatch) return;
      setTab(t);
    }
  }, [searchParams, showGreekMatch]);

  return (
    <div className="space-y-5 max-w-2xl mx-auto">
      <PageHeader title="My Profile" description="Your details, sign-in, notifications and chapters in one place" />

      {orgId && <NmeProgressBanner orgId={orgId} />}

      <ProfileHeader
        fullName={form.fullName || memberProfile?.full_name || "You"}
        photoUrl={form.profilePhotoUrl || null}
        orgRoles={orgRoles}
        uploading={uploading}
        onAvatarClick={() => fileRef.current?.click()}
      />
      <input ref={fileRef} type="file" className="hidden" accept="image/*" onChange={(e) => e.target.files?.[0] && uploadAvatar(e.target.files[0])} />

      <Tabs
        tabs={[
          { id: "profile", label: "Profile" },
          { id: "privacy", label: "Privacy" },
          { id: "security", label: "Sign-in" },
          { id: "notifications", label: "Notifications" },
          { id: "orgs", label: "Organizations" },
          ...(showGreekMatch ? [{ id: "greekmatch", label: "GreekMatch" }] : []),
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === "profile" && (
        <ProfileForm
          form={form}
          saving={saving}
          universityId={universityId}
          onChange={(updates) => setForm({ ...form, ...updates })}
          onToggleInterest={toggleInterest}
          onSave={saveProfile}
        />
      )}

      {tab === "privacy" && (
        <PrivacySettings
            orgId={orgId}
          profileVisibility={form.profileVisibility}
          onChange={(visibility) => setForm({ ...form, profileVisibility: visibility })}
          onSave={saveProfile}
          saving={saving}
        />
      )}

      {(tab === "security" || tab === "notifications" || tab === "orgs") && (
        <div className="space-y-4">
          <AccountSettings section={tab} />
        </div>
      )}

      {tab === "greekmatch" && showGreekMatch && (
        <div className="space-y-4">
          <GreekMatchPhotos photos={gmPhotos} onChange={setGmPhotos} />
          <GreekMatchSettings
            form={gmSection}
            saving={saving}
            onChange={(updates) => setGmSection({ ...gmSection, ...updates })}
            onToggleInterest={toggleGmInterest}
            onSave={saveGreekMatch}
            onPause={() => pauseGreekMatch(true)}
            onResume={() => pauseGreekMatch(false)}
            onDelete={deleteGreekMatch}
          />
        </div>
      )}
    </div>
  );
}
