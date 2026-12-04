"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import { chapter, events, first, me, members, money, totals } from "./data";
import { Avatar, AvatarStack, Desktop, Phone } from "./shared";

/** Direction C: money-app clarity. White, one huge number, one action per screen. */

const formal = events[0];
const owing = members.filter((m) => m.status !== "paid");

function Top({ title }: { title: string }) {
  return (
    <header className="c-top">
      <span className="c-crest">{chapter.letters}</span>
      <span className="c-top-title">{title}</span>
      <Avatar name={me.name} size={32} tone="mono" />
    </header>
  );
}

function MemberHome() {
  return (
    <div className="c-screen">
      <Top title={chapter.name} />
      <div className="c-hero lab-in">
        <span className="c-label">You owe</span>
        <span className="c-big">{money(me.owed)}</span>
        <span className="c-sub">Fall dues · due Friday</span>
      </div>
      <div className="c-next lab-in lab-in-1">
        <span className="c-next-date">
          <b>{formal.date.split(" ")[1]}</b>
          {formal.date.split(" ")[0]}
        </span>
        <span className="c-grow">
          <b>{formal.title}</b>
          <span className="c-sub">
            {formal.day} {formal.time}
          </span>
        </span>
        <AvatarStack names={formal.going} max={3} size={26} tone="mono" />
      </div>
      <div className="c-dock">
        <button type="button" className="c-btn">
          Pay {money(me.owed)}
        </button>
      </div>
    </div>
  );
}

function DuesScreen() {
  const [step, setStep] = useState<"review" | "done">("review");
  return (
    <div className="c-screen">
      <Top title="Pay dues" />
      {step === "review" ? (
        <>
          <div className="c-hero lab-in">
            <span className="c-label">To {chapter.name}</span>
            <span className="c-big">{money(me.owed)}</span>
            <span className="c-sub">Fall dues, balance</span>
          </div>
          <dl className="c-lines lab-in lab-in-1">
            <div>
              <dt>From</dt>
              <dd>Visa ending 4242</dd>
            </div>
            <div>
              <dt>Already paid</dt>
              <dd>{money(me.paid)}</dd>
            </div>
            <div>
              <dt>Card fee</dt>
              <dd>$0</dd>
            </div>
          </dl>
        </>
      ) : (
        <div className="c-hero c-hero-done lab-pop">
          <span className="c-check">
            <Check size={40} strokeWidth={3} />
          </span>
          <span className="c-big c-big-sm">Paid</span>
          <span className="c-sub">
            {money(me.owed)} to {chapter.name}. You&rsquo;re all square.
          </span>
        </div>
      )}
      <div className="c-dock">
        <button type="button" className={step === "done" ? "c-btn c-btn-quiet" : "c-btn"} onClick={() => setStep((s) => (s === "done" ? "review" : "done"))}>
          {step === "done" ? "Done" : `Pay ${money(me.owed)}`}
        </button>
      </div>
    </div>
  );
}

function EventScreen() {
  const [going, setGoing] = useState(false);
  return (
    <div className="c-screen">
      <Top title="Event" />
      <div className="c-hero c-hero-left lab-in">
        <span className="c-label">
          {formal.day} {formal.date} · {formal.time}
        </span>
        <span className="c-big c-big-title">{formal.title}</span>
        <span className="c-sub">{formal.place}</span>
      </div>
      <div className="c-going lab-in lab-in-1">
        <span className="c-count">{formal.going.length + (going ? 1 : 0)}</span>
        <span className="c-grow">
          <b>going</b>
          <span className="c-sub">{formal.maybe} maybe</span>
        </span>
        <AvatarStack names={formal.going} max={4} size={30} tone="mono" />
      </div>
      <p className="c-note lab-in lab-in-2">{formal.note}</p>
      <div className="c-dock">
        <button type="button" className={going ? "c-btn c-btn-done" : "c-btn"} onClick={() => setGoing((g) => !g)}>
          {going ? "You're going" : "I'm going"}
        </button>
      </div>
    </div>
  );
}

function Dashboard() {
  const [sent, setSent] = useState(false);
  return (
    <div className="c-desk">
      <header className="c-desk-top">
        <span className="c-crest">{chapter.letters}</span>
        <nav>
          <b>Money</b>
          <span>People</span>
          <span>Events</span>
          <span>Messages</span>
        </nav>
        <Avatar name="Dylan Shaw" size={32} tone="mono" />
      </header>
      <div className="c-desk-body">
        <section className="c-desk-hero lab-in">
          <span className="c-label">Still to collect</span>
          <span className="c-big c-big-xl">{money(totals.outstanding)}</span>
          <span className="c-sub">
            {money(totals.collected)} of {money(totals.goal)} in · {owing.length} people owe
          </span>
          <div className="c-meter">
            <i style={{ width: "65%" }} />
          </div>
          <button type="button" className={sent ? "c-btn c-btn-done c-btn-inline" : "c-btn c-btn-inline"} onClick={() => setSent(true)}>
            {sent ? "Reminders sent" : `Remind all ${owing.length}`}
          </button>
        </section>
        <section className="c-desk-list lab-in lab-in-1">
          {owing.map((m) => (
            <div className="c-row" key={m.name}>
              <Avatar name={m.name} size={40} tone="mono" />
              <span className="c-grow">
                <b>{m.name}</b>
                <span className={m.status === "overdue" ? "c-sub c-late" : "c-sub"}>{m.status === "overdue" ? "12 days late" : "Due Friday"}</span>
              </span>
              <span className="c-amt">{money(m.owed)}</span>
            </div>
          ))}
          <div className="c-row c-row-foot">
            <AvatarStack names={members.filter((m) => m.status === "paid").map((m) => m.name)} max={7} size={28} tone="mono" />
            <span className="c-sub">
              {totals.paidCount} paid in full, including {first(members[7].name)} and {first(members[8].name)}
            </span>
          </div>
        </section>
      </div>
    </div>
  );
}

export function DirectionC() {
  return (
    <div className="lab-direction lab-c">
      <Desktop label="Officer dashboard">
        <Dashboard />
      </Desktop>
      <div className="lab-phones">
        <Phone label="Member home">
          <MemberHome />
        </Phone>
        <Phone label="Dues">
          <DuesScreen />
        </Phone>
        <Phone label="Event page">
          <EventScreen />
        </Phone>
      </div>
    </div>
  );
}
