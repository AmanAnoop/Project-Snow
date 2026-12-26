import { Info } from "lucide-react";

/**
 * Something that isn't set up yet says so, and says who can turn it on, so a
 * feature never fails without a word. Use it wherever a feature depends on a
 * service or a chapter setting that may be off.
 */
export type NotReadyService = "email" | "texts" | "card_payments" | "address_search" | "ai" | "bank_link";

/** Who can turn it on. Platform services are set up by the TouseOS team; chapter settings by its officers. */
export type NotReadyWho = "touseos" | "chapter_owner" | "treasurer";

const NAMES: Record<NotReadyService, string> = {
  email: "Email",
  texts: "Texting",
  card_payments: "Card payments",
  address_search: "Address search",
  ai: "The assistant",
  bank_link: "Bank linking",
};

const WHO: Record<NotReadyWho, string> = {
  touseos: "the TouseOS team",
  chapter_owner: "your chapter owner",
  treasurer: "your treasurer",
};

/**
 * Who sets each service up when nobody says otherwise. These all need keys
 * only the TouseOS team can add. Card payments can also wait on the chapter:
 * pass `cardPaymentsWho(step)` for those.
 */
const DEFAULT_WHO: Record<NotReadyService, NotReadyWho> = {
  email: "touseos",
  texts: "touseos",
  card_payments: "touseos",
  address_search: "touseos",
  ai: "touseos",
  bank_link: "touseos",
};

/** The card payment steps (lib/payments/switch.ts) that the chapter's own officers finish. */
const CHAPTER_STEPS = new Set(["chapter", "account", "onboarding", "rehearsal"]);

/** Card payments stop at a step. The chapter's steps are the treasurer's; the rest are TouseOS's. */
export function cardPaymentsWho(step: string | null | undefined): NotReadyWho {
  return step && CHAPTER_STEPS.has(step) ? "treasurer" : "touseos";
}

/** "Email isn't turned on yet. Ask the TouseOS team to turn it on." */
export function notReadyMessage(service: NotReadyService, who: NotReadyWho = DEFAULT_WHO[service]): string {
  const plural = service === "card_payments";
  return `${NAMES[service]} ${plural ? "aren't" : "isn't"} turned on yet. Ask ${WHO[who]} to turn ${plural ? "them" : "it"} on.`;
}

interface NotReadyProps {
  service: NotReadyService;
  who?: NotReadyWho;
  /** What still works meanwhile: "You can type the address yourself." */
  meanwhile?: string;
  /**
   * Announce it as it appears. Set false when it goes inside a live region the
   * page already has, so screen readers hear it once.
   */
  live?: boolean;
  className?: string;
}

export function NotReady({ service, who, meanwhile, live = true, className }: NotReadyProps) {
  return (
    <p role={live ? "status" : undefined} className={`flex items-start gap-2 text-[13px] text-muted ${className ?? ""}`}>
      <Info size={14} aria-hidden className="mt-0.5 shrink-0" />
      <span>
        {notReadyMessage(service, who)}
        {meanwhile ? ` ${meanwhile}` : ""}
      </span>
    </p>
  );
}
