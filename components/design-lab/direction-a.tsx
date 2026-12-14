"use client";

import { useState } from "react";
import { CalendarDays, Home, MapPin, MessageCircle, Users, Wallet } from "lucide-react";
import { activity, chapter, events, first, me, members, money, totals } from "./data";
import { Avatar, AvatarStack, Desktop, Phone } from "./shared";

/** Direction A: bold and social. Dark, poster-led, big type, chapter colors loud. */

const formal = events[0];
const owing = members.filter((m) => m.status !== "paid");
const paid = members.filter((m) => m.status === "paid");

function Poster({ compact = false }: { compact?: boolean }) {
  return (
    <div className={compact ? "a-poster a-poster-compact" : "a-poster"}>
      <span className="a-poster-kicker">
        {chapter.letters} · {formal.day} {formal.date}
      </span>
      <span className="a-poster-title">
        Fall
        <br />
        Formal
      </span>
      <span className="a-poster-ring" aria-hidden />
      <span className="a-poster-ring a-poster-ring-2" aria-hidden />
    </div>
  );
}

function TabBar({ active }: { active: "home" | "events" | "dues" | "chat" }) {
  const tabs = [
    { id: "home", label: "Home", Icon: Home },
    { id: "events", label: "Events", Icon: CalendarDays },
    { id: "dues", label: "Dues", Icon: Wallet },
    { id: "chat", label: "Chat", Icon: MessageCircle },
  ] as const;
  return (
    <nav className="a-tabbar">
      {tabs.map(({ id, label, Icon }) => (
        <span key={id} className={id === active ? "a-tab a-tab-on" : "a-tab"}>
          <Icon size={20} strokeWidth={2.2} />
          {label}
        </span>
      ))}
    </nav>
  );
}

function Rsvp() {
  const [going, setGoing] = useState(false);
  return (
    <button type="button" className={going ? "a-btn a-btn-done" : "a-btn"} onClick={() => setGoing((g) => !g)}>
      {going ? "You're going" : "I'm in"}
    </button>
  );
}

function MemberHome() {
  return (
    <div className="a-screen">
      <header className="a-top">
        <span className="a-crest">{chapter.letters}</span>
        <Avatar name={me.name} size={36} />
      </header>
      <h1 className="a-h1 lab-in">
        Saturday.
        <br />
        <em>Be there.</em>
      </h1>
      <div className="lab-in lab-in-1">
        <Poster compact />
        <div className="a-row a-row-tight">
          <AvatarStack names={formal.going} size={30} />
          <span className="a-meta">{formal.going.length} going</span>
          <span className="a-spacer" />
          <Rsvp />
        </div>
      </div>
      <div className="a-owe lab-in lab-in-2">
        <div>
          <span className="a-owe-label">You owe</span>
          <span className="a-owe-amount">{money(me.owed)}</span>
        </div>
        <span className="a-chip">Due Friday</span>
      </div>
      <ul className="a-feed lab-in lab-in-3">
        {activity.slice(0, 2).map((a) => (
          <li key={a.who}>
            <Avatar name={a.who} size={32} />
            <span>
              <b>{first(a.who)}</b> {a.what}
            </span>
            <time>{a.when}</time>
          </li>
        ))}
      </ul>
      <TabBar active="home" />
    </div>
  );
}

function DuesScreen() {
  const [state, setState] = useState<"idle" | "paid">("idle");
  return (
    <div className="a-screen">
      <header className="a-top">
        <span className="a-crest">{chapter.letters}</span>
        <span className="a-meta">Fall dues</span>
      </header>
      <div className="a-amount lab-in">
        <span className="a-owe-label">{state === "paid" ? "You're square" : "You owe"}</span>
        <span className={state === "paid" ? "a-amount-num a-amount-zero" : "a-amount-num"}>{state === "paid" ? "$0" : money(me.owed)}</span>
        <span className="a-meta">{state === "paid" ? "Paid just now. Thanks, Cole." : `${money(me.paid)} of $600 paid · due Friday`}</span>
      </div>
      <div className="a-card lab-in lab-in-1">
        <div className="a-row">
          <b>
            {state === "paid" ? paid.length + 1 : paid.length} of {totals.memberCount} brothers paid
          </b>
          <span className="a-spacer" />
          <span className="a-meta">{money(totals.collected + (state === "paid" ? me.owed : 0))}</span>
        </div>
        <div className="a-bar">
          <i style={{ width: `${Math.round(((totals.collected + (state === "paid" ? me.owed : 0)) / totals.goal) * 100)}%` }} />
        </div>
        <div className="a-row a-row-tight">
          <AvatarStack names={paid.map((m) => m.name)} max={6} size={28} />
          <span className="a-meta">already in</span>
        </div>
      </div>
      <ul className="a-feed lab-in lab-in-2">
        {owing.filter((m) => m.name !== me.name).slice(0, 3).map((m) => (
          <li key={m.name}>
            <Avatar name={m.name} size={32} />
            <span>
              <b>{first(m.name)}</b> still owes {money(m.owed)}
            </span>
            {m.status === "overdue" && <time className="a-late">late</time>}
          </li>
        ))}
      </ul>
      <div className="a-dock">
        <button type="button" className={state === "paid" ? "a-btn a-btn-wide a-btn-done" : "a-btn a-btn-wide"} onClick={() => setState((s) => (s === "paid" ? "idle" : "paid"))}>
          {state === "paid" ? "Paid" : `Pay ${money(me.owed)}`}
        </button>
      </div>
    </div>
  );
}

function EventScreen() {
  return (
    <div className="a-screen a-screen-flush">
      <Poster />
      <div className="a-event-body">
        <div className="a-row lab-in">
          <span className="a-fact">
            <CalendarDays size={16} /> {formal.day} {formal.date} · {formal.time}
          </span>
        </div>
        <div className="a-row lab-in">
          <span className="a-fact">
            <MapPin size={16} /> {formal.place}
          </span>
        </div>
        <div className="a-row a-row-tight lab-in lab-in-1">
          <Avatar name={formal.host} size={28} />
          <span className="a-meta">
            Hosted by <b>{formal.host}</b>
          </span>
        </div>
        <p className="a-note lab-in lab-in-1">{formal.note}</p>
        <div className="a-card lab-in lab-in-2">
          <div className="a-row">
            <b>{formal.going.length} going</b>
            <span className="a-meta">· {formal.maybe} maybe</span>
          </div>
          <div className="a-guests">
            {formal.going.slice(0, 6).map((n) => (
              <span key={n}>
                <Avatar name={n} size={44} />
                {first(n)}
              </span>
            ))}
          </div>
        </div>
      </div>
      <div className="a-dock">
        <Rsvp />
        <button type="button" className="a-btn a-btn-ghost">
          Maybe
        </button>
      </div>
    </div>
  );
}

function Dashboard() {
  const [nudged, setNudged] = useState<string[]>([]);
  return (
    <div className="a-desk">
      <aside className="a-rail">
        <span className="a-crest a-crest-lg">{chapter.letters}</span>
        <span className="a-rail-on">
          <Home size={20} />
        </span>
        <span>
          <Users size={20} />
        </span>
        <span>
          <CalendarDays size={20} />
        </span>
        <span>
          <Wallet size={20} />
        </span>
        <span>
          <MessageCircle size={20} />
        </span>
        <span className="a-spacer" />
        <Avatar name="Dylan Shaw" size={34} />
      </aside>
      <main className="a-desk-main">
        <div className="a-desk-hero lab-in">
          <div>
            <span className="a-owe-label">
              {chapter.name} · {chapter.school}
            </span>
            <h1 className="a-h1 a-h1-desk">
              {money(totals.outstanding)} <em>still out.</em>
            </h1>
            <span className="a-meta">
              {money(totals.collected)} of {money(totals.goal)} collected · {totals.paidCount} of {totals.memberCount} paid
            </span>
            <div className="a-bar a-bar-lg">
              <i style={{ width: "65%" }} />
            </div>
          </div>
          <button type="button" className="a-btn">
            Remind all {owing.length}
          </button>
        </div>
        <div className="a-desk-grid">
          <section className="a-card lab-in lab-in-1">
            <h2 className="a-h2">Who still owes</h2>
            <ul className="a-owers">
              {owing.map((m) => (
                <li key={m.name}>
                  <Avatar name={m.name} size={36} />
                  <span className="a-ower-name">
                    <b>{m.name}</b>
                    <span className={m.status === "overdue" ? "a-late" : "a-meta"}>{m.status === "overdue" ? "12 days late" : "due Friday"}</span>
                  </span>
                  <span className="a-ower-amt">{money(m.owed)}</span>
                  <button
                    type="button"
                    className={nudged.includes(m.name) ? "a-pill a-pill-done" : "a-pill"}
                    onClick={() => setNudged((n) => (n.includes(m.name) ? n : [...n, m.name]))}
                  >
                    {nudged.includes(m.name) ? "Sent" : "Nudge"}
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <div className="a-desk-side">
            <section className="lab-in lab-in-2">
              <Poster compact />
              <div className="a-row a-row-tight">
                <AvatarStack names={formal.going} size={28} />
                <span className="a-meta">
                  {formal.going.length} going · {formal.maybe} maybe
                </span>
              </div>
            </section>
            <section className="a-card lab-in lab-in-3">
              <h2 className="a-h2">Today</h2>
              <ul className="a-feed">
                {activity.map((a) => (
                  <li key={a.who}>
                    <Avatar name={a.who} size={30} />
                    <span>
                      <b>{first(a.who)}</b> {a.what}
                    </span>
                    <time>{a.when}</time>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}

export function DirectionA() {
  return (
    <div className="lab-direction lab-a">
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
