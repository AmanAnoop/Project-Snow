"use client";

import { useState, useEffect, useRef } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { CreditCard, Heart } from "lucide-react";
import toast from "react-hot-toast";
import { createClient } from "@/lib/supabase/client";
import { Button, Card, Input, PageHeader, ProgressBar, Textarea } from "@/components/ui";
import { formatCurrency, formatDate } from "@/lib/utils";
import { campaignStatus } from "@/lib/status";

export default function PublicDonatePage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const slug = params.slug as string;
  const supabase = createClient();
  // Each answer is kept with the address it was asked for, so a late one for
  // another campaign is never shown or given to.
  const [found, setFound] = useState<{ slug: string; campaign: Record<string, unknown> | null } | null>(null);
  const loading = found?.slug !== slug;
  const campaign = loading ? null : found.campaign;
  const currentSlug = useRef(slug);
  currentSlug.current = slug;
  const [form, setForm] = useState({ amount: "", donorName: "", donorEmail: "", message: "", isAnonymous: false });
  const [submitting, setSubmitting] = useState(false);
  /** Null until the server says whether this chapter takes card gifts. */
  const [cards, setCards] = useState<{ slug: string; on: boolean } | null>(null);
  // Only an answer for this campaign counts.
  const cardsOn = cards?.slug === slug ? cards.on : null;

  useEffect(() => {
    let current = true;
    setCards(null);
    fetch(`/donate/${encodeURIComponent(slug)}/card-status`)
      .then((res) => (res.ok ? res.json() : null))
      .then((status) => { if (current) setCards({ slug, on: status?.canPay === true }); })
      .catch(() => { if (current) setCards({ slug, on: false }); });
    return () => { current = false; };
  }, [slug]);

  useEffect(() => {
    if (searchParams.get("success") === "1") {
      toast.success("Thank you! Your card payment was received.");
    }
    if (searchParams.get("cancelled") === "1") {
      toast("Checkout cancelled", { icon: "ℹ️" });
    }
  }, [searchParams]);

  useEffect(() => {
    let current = true;
    setFound(null);
    async function load() {
      const { data } = await supabase
        .from("philanthropy_campaigns")
        .select("*")
        .eq("public_page_slug", slug)
        .eq("is_active", true)
        .maybeSingle();
      if (current) setFound({ slug, campaign: data });
    }
    load();
    return () => { current = false; };
  }, [supabase, slug]);

  async function donateWithCard() {
    if (!campaign || !form.amount) return;
    setSubmitting(true);
    const res = await fetch("/api/philanthropy/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        campaignId: campaign.id,
        amount: form.amount,
        donorName: form.donorName,
        donorEmail: form.donorEmail,
        message: form.message,
        isAnonymous: form.isAnonymous,
      }),
    });
    setSubmitting(false);
    const data = await res.json();
    if (currentSlug.current !== slug) return;
    if (!res.ok) {
      toast.error(data.error ?? "Checkout failed");
      return;
    }
    if (data.url) window.location.href = data.url;
  }

  async function recordManualDonation() {
    if (!campaign || !form.amount) return;
    setSubmitting(true);
    const res = await fetch("/api/philanthropy/donate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        campaignId: campaign.id,
        amount: form.amount,
        donorName: form.donorName,
        donorEmail: form.donorEmail,
        message: form.message,
        isAnonymous: form.isAnonymous,
      }),
    });
    setSubmitting(false);
    const data = await res.json();
    if (currentSlug.current !== slug) return;
    if (!res.ok) {
      toast.error(data.error ?? "Donation failed");
      return;
    }
    toast.success("Thank you for your donation!");
    setFound({ slug, campaign: { ...campaign, raised_amount: data.raisedAmount } });
    setForm({ amount: "", donorName: "", donorEmail: "", message: "", isAnonymous: false });
  }

  if (loading) return <div className="p-8 text-center text-muted-foreground">Loading...</div>;
  if (!campaign) {
    return <div className="p-8 text-center">Campaign not found.</div>;
  }

  const goal = Number(campaign.goal_amount ?? 0);
  const raised = Number(campaign.raised_amount ?? 0);
  const pct = goal > 0 ? Math.min(100, Math.round((raised / goal) * 100)) : 0;
  const lifecycle = campaignStatus(campaign as { start_date?: string | null; end_date?: string | null; is_active?: boolean | null });

  return (
    <div className="min-h-screen bg-background p-4 flex justify-center">
      <div className="w-full max-w-md space-y-5 py-8">
        <PageHeader title={String(campaign.title)} description={String(campaign.description ?? "")} />
        <Card>
          <p className="text-2xl font-bold">{formatCurrency(raised)}</p>
          {goal > 0 && (
            <ProgressBar value={pct} label={`${pct}% of ${formatCurrency(goal)} goal`} className="mt-3" />
          )}
        </Card>
        {lifecycle === "ended" ? (
          <Card>
            <p className="font-semibold text-foreground">This campaign has ended</p>
            <p className="text-sm text-muted-foreground mt-1">
              {campaign.end_date ? `It closed on ${formatDate(String(campaign.end_date))}. ` : ""}
              Thank you to everyone who gave.
            </p>
          </Card>
        ) : lifecycle === "scheduled" ? (
          <Card>
            <p className="font-semibold text-foreground">Donations open soon</p>
            <p className="text-sm text-muted-foreground mt-1">
              {campaign.start_date ? `This campaign starts on ${formatDate(String(campaign.start_date))}.` : "Check back soon."}
            </p>
          </Card>
        ) : (
        <Card className="space-y-3">
          <Input label="Amount ($)" type="number" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
          {!form.isAnonymous && (
            <>
              <Input label="Your name" value={form.donorName} onChange={(e) => setForm({ ...form, donorName: e.target.value })} />
              <Input label="Email" type="email" value={form.donorEmail} onChange={(e) => setForm({ ...form, donorEmail: e.target.value })} />
            </>
          )}
          <Textarea label="Message (optional)" value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.isAnonymous} onChange={(e) => setForm({ ...form, isAnonymous: e.target.checked })} />
            Donate anonymously
          </label>
          {cardsOn && (
            <Button className="w-full" icon={<CreditCard size={14} />} loading={submitting} onClick={donateWithCard}>
              Pay with card
            </Button>
          )}
          {cardsOn === false && (
            <p className="text-sm text-muted-foreground" role="status">Card payments are off for this chapter right now.</p>
          )}
          <Button className="w-full" variant="secondary" icon={<Heart size={14} />} loading={submitting} onClick={recordManualDonation}>
            Record cash / check (manual)
          </Button>
          <p className="text-xs text-muted-foreground text-center">
            {cardsOn && "Card payments are processed securely via Stripe. "}Manual entries are for offline gifts logged by the chapter.
          </p>
        </Card>
        )}
      </div>
    </div>
  );
}
