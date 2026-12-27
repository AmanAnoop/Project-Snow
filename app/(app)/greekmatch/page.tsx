"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import Link from "next/link";
import {
  Flag, Heart, Info, Settings, Shield, X,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Badge, Button, EmptyState, Modal, Skeleton, Textarea } from "@/components/ui";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import toast from "react-hot-toast";

interface GmProfile {
  id: string;
  user_id: string;
  display_name: string;
  age: number | null;
  bio: string | null;
  photos: string[];
  major: string | null;
  graduation_year: number | null;
  interests: string[];
  show_org_name: boolean;
  org_name?: string;
  matchScore?: number;
}

export default function GreekMatchPage() {
  const supabase = createClient();
  const [myProfile, setMyProfile] = useState<GmProfile | null>(null);
  const [candidates, setCandidates] = useState<GmProfile[]>([]);
  const [current, setCurrent] = useState(0);
  const [loading, setLoading] = useState(true);
  const [animating, setAnimating] = useState<"left" | "right" | null>(null);
  const [matchModal, setMatchModal] = useState<GmProfile | null>(null);
  const [detailModal, setDetailModal] = useState(false);
  /** The person being reported, while the report form is open. */
  const [reporting, setReporting] = useState<GmProfile | null>(null);
  const [reportReason, setReportReason] = useState("");
  const [userId, setUserId] = useState<string | null>(null);
  const [profileSuspended, setProfileSuspended] = useState(false);
  const [seenCount, setSeenCount] = useState(0);
  const cardRef = useRef<HTMLDivElement>(null);
  const dragStart = useRef<{ x: number; y: number } | null>(null);
  const [drag, setDrag] = useState({ x: 0, rotation: 0 });

  /** Each round is one page of people not yet answered. */
  const [round, setRound] = useState(0);
  const [noCampus, setNoCampus] = useState(false);
  const [paused, setPausedState] = useState(false);

  useEffect(() => {
    async function init() {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      setUserId(user.id);

      const res = await fetch("/api/greekmatch/discover");
      if (!res.ok) {
        setLoading(false);
        return;
      }
      const data = await res.json();
      if (!data.myProfile) {
        setLoading(false);
        return;
      }
      setMyProfile(data.myProfile as GmProfile);
      if (data.profileSuspended) {
        setProfileSuspended(true);
        setLoading(false);
        return;
      }
      if (data.paused) {
        setPausedState(true);
        setLoading(false);
        return;
      }
      setCandidates((data.candidates ?? []) as GmProfile[]);
      setSeenCount(data.seenCount ?? 0);
      setNoCampus(data.noCampus === true);
      setCurrent(0);
      setLoading(false);
    }
    init();
  }, [supabase, round]);

  // At the end of a page, ask for the next one before saying there is nobody left.
  useEffect(() => {
    if (loading || !candidates.length || current < candidates.length) return;
    setLoading(true);
    setCandidates([]);
    setRound((r) => r + 1);
  }, [loading, candidates.length, current]);

  const currentProfile = candidates[current];

  /** Blocks or reports. Returns why it failed, or nothing when it worked. */
  const moderate = useCallback(async (action: "block" | "report", target: GmProfile, reason?: string) => {
    const res = await fetch("/api/greekmatch/interactions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetUserId: target.user_id, action, reportReason: reason }),
    }).catch(() => null);
    if (!res?.ok) {
      const data = await res?.json().catch(() => null);
      return (data?.error as string | undefined) ?? "That didn't go through. Please try again.";
    }
    toast.success(action === "block" ? "Profile blocked" : "Report submitted. Thank you.");
    setCurrent((c) => c + 1);
    setSeenCount((s) => s + 1);
    setDetailModal(false);
  }, []);

  async function block() {
    if (!currentProfile) return;
    const failure = await moderate("block", currentProfile);
    if (failure) toast.error(failure);
  }

  function openReport() {
    if (!currentProfile) return;
    setDetailModal(false);
    setReportReason("");
    setReporting(currentProfile);
  }

  const sending = useRef(false);

  /** The card moves on only once the answer is saved, so none is lost. */
  const interact = useCallback(async (action: "like" | "pass") => {
    if (!userId || !currentProfile || sending.current) return;
    sending.current = true;

    setAnimating(action === "pass" ? "left" : "right");
    const [res] = await Promise.all([
      fetch("/api/greekmatch/interactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetUserId: currentProfile.user_id, action }),
      }).catch(() => null),
      new Promise((r) => setTimeout(r, 300)),
    ]);
    const data = await res?.json().catch(() => ({}));
    setAnimating(null);
    setDrag({ x: 0, rotation: 0 });
    sending.current = false;

    if (!res?.ok) {
      toast.error((data?.error as string | undefined) ?? "That didn't go through. Please try again.");
      return;
    }
    if (data?.isMatch) setMatchModal(currentProfile);
    setSeenCount((s) => s + 1);
    setCurrent((prev) => prev + 1);
  }, [userId, currentProfile]);

  // Drag / swipe handling
  function onPointerDown(e: React.PointerEvent) {
    dragStart.current = { x: e.clientX, y: e.clientY };
    cardRef.current?.setPointerCapture(e.pointerId);
  }

  function onPointerMove(e: React.PointerEvent) {
    if (!dragStart.current) return;
    const dx = e.clientX - dragStart.current.x;
    setDrag({ x: dx, rotation: dx * 0.08 });
  }

  function onPointerUp() {
    if (!dragStart.current) return;
    const { x } = drag;
    dragStart.current = null;
    if (Math.abs(x) > 80) {
      interact(x > 0 ? "like" : "pass");
    } else {
      setDrag({ x: 0, rotation: 0 });
    }
  }

  // Between pages there is no card to show, and it is not yet the end.
  if (loading || (candidates.length > 0 && current >= candidates.length)) {
    return (
      <div className="max-w-sm mx-auto px-4 py-8 space-y-4" aria-busy="true">
        <Skeleton style={{ height: 40, width: "100%", borderRadius: 8 }} />
        <Skeleton style={{ height: 420, width: "100%", borderRadius: 24 }} />
        <div className="flex justify-center gap-4">
          <Skeleton style={{ height: 56, width: 56, borderRadius: "50%" }} />
          <Skeleton style={{ height: 56, width: 56, borderRadius: "50%" }} />
        </div>
      </div>
    );
  }

  if (paused) {
    return (
      <div className="max-w-sm mx-auto pt-16 px-4">
        <EmptyState
          icon={<Heart size={28} className="text-rose-400" />}
          title="GreekMatch is paused"
          description="Nobody sees your profile until you resume."
          action={<Link href="/profile?tab=greekmatch"><Button>Resume in your profile</Button></Link>}
        />
      </div>
    );
  }

  if (profileSuspended) {
    return (
      <div className="max-w-sm mx-auto pt-16 px-4">
        <EmptyState
          icon={<Shield size={28} className="text-red-400" />}
          title="Profile unavailable"
          description="Your GreekMatch profile has been paused following a platform review. Contact your chapter officers or support if you believe this is an error."
        />
      </div>
    );
  }

  if (!myProfile) {
    return (
      <div className="max-w-sm mx-auto pt-16">
        <EmptyState
          icon={<Heart size={28} className="text-rose-400" />}
          title="Join GreekMatch"
          description="Set up your profile to start matching with Greek students across campus."
          action={
            <Link href="/profile">
              <Button>
                <Heart size={14} className="fill-white" />
                Set up GreekMatch
              </Button>
            </Link>
          }
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center min-h-screen max-w-sm mx-auto px-4 py-4">
      {/* Header */}
      <div className="flex items-center justify-between w-full mb-4">
        <Link href="/greekmatch/matches">
          <div className="relative w-10 h-10 rounded-full bg-surface-1 border border-border flex items-center justify-center">
            <Heart size={18} className="text-rose-500" />
          </div>
        </Link>
        <div className="flex items-center gap-2">
          <Heart size={22} className="text-rose-500 fill-rose-500" />
          <span className="text-lg font-bold text-foreground">GreekMatch</span>
        </div>
        <Link href="/profile?tab=greekmatch">
          <div className="w-10 h-10 rounded-full bg-surface-1 border border-border flex items-center justify-center">
            <Settings size={18} className="text-muted-foreground" />
          </div>
        </Link>
      </div>

      {/* Card stack */}
      <div className="relative w-full" style={{ height: "calc(100vh - 240px)", maxHeight: 520 }}>
        {/* Background cards (stack effect) */}
        {candidates.slice(current + 1, current + 3).map((_, i) => (
          <div
            key={i}
            className="absolute inset-0 rounded-3xl bg-card border border-border shadow-card"
            style={{
              transform: `translateY(${(i + 1) * 8}px) scale(${1 - (i + 1) * 0.04})`,
              zIndex: 10 - i,
            }}
          />
        ))}

        {/* Current card */}
        {currentProfile ? (
          <div
            ref={cardRef}
            className="absolute inset-0 rounded-3xl overflow-hidden shadow-card-lg cursor-grab active:cursor-grabbing select-none"
            style={{
              zIndex: 20,
              transform: `translateX(${animating === "left" ? -400 : animating === "right" ? 400 : drag.x}px) rotate(${animating ? 0 : drag.rotation}deg)`,
              opacity: animating ? 0 : 1,
              transition: animating ? "all 0.3s ease" : drag.x !== 0 ? "none" : "all 0.3s ease",
            }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          >
            {/* Photo area */}
            <div
              className="w-full h-2/3 bg-primary/90 relative flex items-end"
              style={currentProfile.photos?.[0] ? { backgroundImage: `url(${currentProfile.photos[0]})`, backgroundSize: "cover", backgroundPosition: "center" } : {}}
            >
              {/* Swipe indicators */}
              {drag.x > 40 && (
                <div className="absolute top-6 left-6 border-4 border-green-400 rounded-xl px-3 py-1 rotate-[-20deg]">
                  <span className="text-green-400 font-bold text-xl">LIKE</span>
                </div>
              )}
              {drag.x < -40 && (
                <div className="absolute top-6 right-6 border-4 border-red-400 rounded-xl px-3 py-1 rotate-[20deg]">
                  <span className="text-red-400 font-bold text-xl">NOPE</span>
                </div>
              )}

              {/* Gradient overlay */}
              <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent" />

              {/* Name / age */}
              <div className="relative p-4 text-white w-full">
                <div className="flex items-end justify-between">
                  <div>
                    <h2 className="text-2xl font-bold leading-tight">
                      {currentProfile.display_name}
                      {(currentProfile as GmProfile & { matchScore?: number }).matchScore != null && (
                        <Badge label={`${(currentProfile as GmProfile & { matchScore?: number }).matchScore}% match`} color="green" />
                      )}
                      {currentProfile.age && <span className="text-xl font-normal ml-2">{currentProfile.age}</span>}
                    </h2>
                    {currentProfile.major && (
                      <p className="text-white/80 text-sm">{currentProfile.major}</p>
                    )}
                    {currentProfile.show_org_name && currentProfile.org_name && (
                      <Badge label={currentProfile.org_name} color="green" className="mt-1 bg-white/20 text-white border-transparent" />
                    )}
                  </div>
                  <button aria-label="More about this profile"
                    onClick={(e) => { e.stopPropagation(); setDetailModal(true); }}
                    className="w-9 h-9 rounded-full bg-white/20 backdrop-blur-sm flex items-center justify-center"
                  >
                    <Info size={16} className="text-white" />
                  </button>
                </div>
              </div>
            </div>

            {/* Info area */}
            <div className="p-4 bg-card h-1/3 flex flex-col justify-between">
              {currentProfile.bio && (
                <p className="text-sm text-muted-foreground line-clamp-2">{currentProfile.bio}</p>
              )}
              {currentProfile.interests.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {currentProfile.interests.slice(0, 4).map((interest) => (
                    <span key={interest} className="text-xs bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-400 rounded-full px-2 py-0.5">
                      {interest}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          /* Empty state */
          <div className="absolute inset-0 rounded-3xl bg-card border border-border flex items-center justify-center" style={{ zIndex: 20 }}>
            <div className="text-center p-8">
              <div className="w-16 h-16 rounded-full bg-rose-50 dark:bg-rose-950/30 flex items-center justify-center mx-auto mb-4">
                <Heart size={28} className="text-rose-400" />
              </div>
              <p className="font-semibold text-foreground">{noCampus ? "Your chapter has no campus set" : "You've seen everyone!"}</p>
              <p className="text-sm text-muted-foreground mt-1">
                {noCampus ? "GreekMatch shows people on your campus. Ask an officer to add it in chapter settings." : "Check back soon for new profiles."}
              </p>
              <p className="text-xs text-muted-foreground mt-3">{seenCount} profiles seen today</p>
            </div>
          </div>
        )}
      </div>

      {/* Action buttons */}
      {currentProfile && (
        <div className="flex items-center justify-center gap-5 mt-6 w-full">
          <button aria-label="Pass"
            onClick={() => interact("pass")}
            className="w-14 h-14 rounded-full bg-bg-raised border-2 border-red-200 flex items-center justify-center shadow-card hover:scale-110 transition-transform active:scale-95"
          >
            <X size={24} className="text-red-500" />
          </button>

          <button aria-label="Like"
            onClick={() => interact("like")}
            className="w-14 h-14 rounded-full bg-bg-raised border-2 border-rose-200 flex items-center justify-center shadow-card hover:scale-110 transition-transform active:scale-95"
          >
            <Heart size={24} className="text-rose-500 fill-rose-500" />
          </button>
        </div>
      )}

      {currentProfile && (
        <div className="mt-3 flex items-center justify-center gap-4 flex-wrap">
          <button
            type="button"
            onClick={openReport}
            className="flex items-center gap-1 text-xs text-muted-foreground hover:text-amber-600"
          >
            <Flag size={12} />
            Report
          </button>
          <button
            type="button"
            onClick={block}
            className="flex items-center gap-1 text-xs text-muted-foreground hover:text-red-600"
          >
            Block
          </button>
        </div>
      )}

      {/* Profile detail modal */}
      <Modal
        open={detailModal}
        onClose={() => setDetailModal(false)}
        title={currentProfile?.display_name ?? ""}
        size="md"
        footer={
          <div className="flex gap-2 w-full">
            <Button variant="secondary" size="sm" onClick={openReport} icon={<Flag size={14} />}>Report</Button>
            <Button variant="secondary" className="flex-1" onClick={() => { interact("pass"); setDetailModal(false); }} icon={<X size={14} />}>Pass</Button>
            <Button className="flex-1 bg-rose-500 hover:bg-rose-600" onClick={() => { interact("like"); setDetailModal(false); }} icon={<Heart size={14} className="fill-white" />}>Like</Button>
          </div>
        }
      >
        {currentProfile && (
          <div className="space-y-4">
            {currentProfile.bio && (
              <div>
                <p className="text-xs text-muted-foreground font-medium mb-1">About</p>
                <p className="text-sm text-foreground">{currentProfile.bio}</p>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              {currentProfile.age && <div className="bg-surface-1 rounded-lg p-3 text-center"><p className="text-lg font-bold">{currentProfile.age}</p><p className="text-xs text-muted-foreground">Age</p></div>}
              {currentProfile.major && <div className="bg-surface-1 rounded-lg p-3 text-center"><p className="text-sm font-semibold truncate">{currentProfile.major}</p><p className="text-xs text-muted-foreground">Major</p></div>}
              {currentProfile.show_org_name && currentProfile.org_name && <div className="bg-surface-1 rounded-lg p-3 text-center"><p className="text-sm font-semibold truncate">{currentProfile.org_name}</p><p className="text-xs text-muted-foreground">Org</p></div>}
              {currentProfile.graduation_year && <div className="bg-surface-1 rounded-lg p-3 text-center"><p className="text-lg font-bold">{String(currentProfile.graduation_year).slice(-2)}</p><p className="text-xs text-muted-foreground">Class of &apos;{String(currentProfile.graduation_year).slice(-2)}</p></div>}
            </div>
            {currentProfile.interests.length > 0 && (
              <div>
                <p className="text-xs text-muted-foreground font-medium mb-2">Interests</p>
                <div className="flex flex-wrap gap-2">
                  {currentProfile.interests.map((i) => (
                    <span key={i} className="text-sm bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-400 rounded-full px-3 py-1">{i}</span>
                  ))}
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={openReport}
              className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-red-500 pt-2"
            >
              <Flag size={12} />
              Report this profile
            </button>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(reporting)}
        onClose={() => setReporting(null)}
        title={`Report ${reporting?.display_name ?? "this profile"}?`}
        description="They won't be told that you reported them."
        confirmLabel="Send report"
        onConfirm={() => (reporting ? moderate("report", reporting, reportReason.trim()) : undefined)}
      >
        <Textarea label="What happened? (optional)" rows={3} maxLength={500} value={reportReason}
          onChange={(e) => setReportReason(e.target.value)} />
      </ConfirmDialog>

      {/* It's a match! modal */}
      <Modal
        open={!!matchModal}
        onClose={() => setMatchModal(null)}
        title=""
        size="sm"
        footer={
          <div className="flex flex-col gap-2 w-full">
            <Link href="/greekmatch/matches" className="w-full" onClick={() => setMatchModal(null)}>
              <Button className="w-full">Send a message</Button>
            </Link>
            <Button variant="ghost" className="w-full" onClick={() => setMatchModal(null)}>Keep swiping</Button>
          </div>
        }
      >
        <div className="text-center py-4">
          <div className="flex items-center justify-center gap-4 mb-4">
            <div className="w-16 h-16 rounded-full bg-rose-100 dark:bg-rose-950/50 flex items-center justify-center text-2xl border-4 border-white shadow-lg">
              {matchModal?.display_name?.[0]?.toUpperCase()}
            </div>
            <div className="flex">
              <Heart size={24} className="text-rose-500 fill-rose-500 -mr-1 -mt-1 animate-bounce" />
              <Heart size={32} className="text-rose-500 fill-rose-500 animate-pulse" />
              <Heart size={24} className="text-rose-500 fill-rose-500 -ml-1 -mt-1 animate-bounce" style={{ animationDelay: "0.1s" }} />
            </div>
            <div className="w-16 h-16 rounded-full bg-greek-100 flex items-center justify-center text-2xl border-4 border-bg-raised shadow-lg font-bold text-greek-700">
              You
            </div>
          </div>
          <h2 className="text-2xl font-bold text-foreground">It&apos;s a match!</h2>
          <p className="text-sm text-muted-foreground mt-1">
            You and {matchModal?.display_name} both liked each other.
          </p>
        </div>
      </Modal>
    </div>
  );
}
