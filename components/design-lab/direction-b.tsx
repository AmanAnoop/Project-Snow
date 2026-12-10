"use client";

import { useState } from "react";
import { CalendarDays, ChevronRight, Home, MessageCircle, Search, Users, Wallet } from "lucide-react";
import { activity, chapter, events, first, me, members, money, totals } from "./data";
import { Avatar, AvatarStack, Desktop, Phone } from "./shared";

/** Direction B: calm and premium. Light, dense, hairlines instead of cards, one accent. */

const formal = events[0];
const owing = members.filter((m) => m.status !== "paid");

function Status({ status }: { status: "paid" | "due" | "overdue" }) {
  return <span className={`b-status b-status-${status}`}>{status === "paid" ? "Paid" : status === "due" ? "Due Fri" : "Overdue"}</span>;
}

function Nav({ active }: { active: "home" | "events" | "dues" | "chat" }) {
  const tabs = [
    { id: "home", label: "Home", Icon: Home },
    { id: "events", label: "Events", Icon: CalendarDays },
    { id: "dues", label: "Dues", Icon: Wallet },
    { id: "chat", label: "Messages", Icon: MessageCircle },
  ] as const;
  return (
    <nav className="b-tabbar">
      {tabs.map(({ id, label, Icon }) => (
        <span key={id} className={id === active ? "b-tab b-tab-on" : "b-tab"}>
          <Icon size={18} strokeWidth={1.8} />
          {label}
        </span>
      ))}
    </nav>
  );
}

function PhoneHeader({ title }: { title: string }) {
  return (
    <header className="b-top">
      <span className="b-mark">{chapter.letters}</span>
      <span className="b-title">{title}</span>
      <span className="b-spacer" />
      <Avatar name={me.name} size={26} tone="soft" />
    </header>
  );
}

function MemberHome() {
  return (
    <div className="b-screen">
      <PhoneHeader title={chapter.name} />
      <section className="b-section lab-in">
        <h3 className="b-label">For you</h3>
        <div className="b-line">
          <span className="b-dot b-dot-warn" />
          <span className="b-grow">
            Fall dues
            <small>{money(me.paid)} of $600 paid · due Friday</small>
          </span>
          <span className="b-num">{money(me.owed)}</span>
          <button type="button" className="b-btn">
            Pay
          </button>
        </div>
        <div className="b-line">
          <span className="b-dot" />
          <span className="b-grow">
            {formal.title}
            <small>
              {formal.day} {formal.date} · {formal.time}
            </small>
          </span>
          <button type="button" className="b-btn b-btn-quiet">
            RSVP
          </button>
        </div>
      </section>
      <section className="b-section lab-in lab-in-1">
        <h3 className="b-label">This week</h3>
        {events.map((e) => (
          <div className="b-line" key={e.id}>
            <span className="b-date">
              {e.day}
              <b>{e.date.split(" ")[1]}</b>
            </span>
            <span className="b-grow">
              {e.title}
              <small>
                {e.time} · {e.place.split(",")[0]}
              </small>
            </span>
            <AvatarStack names={e.going} max={3} size={20} tone="soft" />
          </div>
        ))}
      </section>
      <section className="b-section lab-in lab-in-2">
        <h3 className="b-label">Activity</h3>
        {activity.slice(0, 3).map((a) => (
          <div className="b-line b-line-sm" key={a.who}>
            <Avatar name={a.who} size={20} tone="soft" />
            <span className="b-grow">
              <b>{first(a.who)}</b> {a.what}
            </span>
            <time>{a.when}</time>
          </div>
        ))}
      </section>
      <Nav active="home" />
    </div>
  );
}

function DuesScreen() {
  const [paid, setPaid] = useState(false);
  return (
    <div className="b-screen">
      <PhoneHeader title="Dues" />
      <section className="b-section lab-in">
        <h3 className="b-label">Balance</h3>
        <div className="b-balance">
          <span className="b-balance-num">{paid ? "$0.00" : `${money(me.owed)}.00`}</span>
          <Status status={paid ? "paid" : "due"} />
        </div>
        <div className="b-meter">
          <i style={{ width: paid ? "100%" : `${Math.round((me.paid / 600) * 100)}%` }} />
        </div>
        <button type="button" className="b-btn b-btn-block" onClick={() => setPaid((p) => !p)}>
          {paid ? "Receipt sent to your email" : `Pay ${money(me.owed)}`}
        </button>
      </section>
      <section className="b-section lab-in lab-in-1">
        <h3 className="b-label">Charges</h3>
        <div className="b-line">
          <span className="b-grow">
            Fall dues
            <small>Issued Sep 1</small>
          </span>
          <span className="b-num">$600.00</span>
        </div>
        <div className="b-line">
          <span className="b-grow">
            Payment · card ending 4242
            <small>Oct 3</small>
          </span>
          <span className="b-num b-num-ok">−$250.00</span>
        </div>
        {paid && (
          <div className="b-line lab-in">
            <span className="b-grow">
              Payment · card ending 4242
              <small>Just now</small>
            </span>
            <span className="b-num b-num-ok">−$350.00</span>
          </div>
        )}
      </section>
      <section className="b-section lab-in lab-in-2">
        <h3 className="b-label">Chapter</h3>
        <div className="b-line b-line-sm">
          <AvatarStack names={members.filter((m) => m.status === "paid").map((m) => m.name)} max={5} size={20} tone="soft" />
          <span className="b-grow">
            {totals.paidCount + (paid ? 1 : 0)} of {totals.memberCount} paid in full
          </span>
        </div>
      </section>
      <Nav active="dues" />
    </div>
  );
}

function EventScreen() {
  const [answer, setAnswer] = useState<"going" | "maybe" | "no" | null>(null);
  return (
    <div className="b-screen">
      <PhoneHeader title="Events" />
      <section className="b-section lab-in">
        <span className="b-crumb">
          {formal.day} {formal.date} · {formal.time}
        </span>
        <h2 className="b-h2">{formal.title}</h2>
        <p className="b-body">{formal.note}</p>
        <div className="b-seg" role="group" aria-label="RSVP">
          {(["going", "maybe", "no"] as const).map((v) => (
            <button type="button" key={v} className={answer === v ? "b-seg-on" : ""} onClick={() => setAnswer(v)}>
              {v === "going" ? "Going" : v === "maybe" ? "Maybe" : "Can't go"}
            </button>
          ))}
        </div>
      </section>
      <section className="b-section lab-in lab-in-1">
        <h3 className="b-label">Details</h3>
        <div className="b-kv">
          <span>Where</span>
          <span>{formal.place}</span>
        </div>
        <div className="b-kv">
          <span>Host</span>
          <span className="b-kv-person">
            <Avatar name={formal.host} size={18} tone="soft" /> {formal.host}
          </span>
        </div>
        <div className="b-kv">
          <span>Dress</span>
          <span>Formal</span>
        </div>
      </section>
      <section className="b-section lab-in lab-in-2">
        <h3 className="b-label">
          Going <span>{formal.going.length + (answer === "going" ? 1 : 0)}</span>
        </h3>
        {formal.going.slice(0, 4).map((n) => (
          <div className="b-line b-line-sm" key={n}>
            <Avatar name={n} size={20} tone="soft" />
            <span className="b-grow">{n}</span>
          </div>
        ))}
        <div className="b-line b-line-sm b-more">
          <span className="b-grow">{formal.going.length - 4} more</span>
          <ChevronRight size={14} />
        </div>
      </section>
      <Nav active="events" />
    </div>
  );
}

function Dashboard() {
  const [sent, setSent] = useState(false);
  return (
    <div className="b-desk">
      <aside className="b-side">
        <div className="b-side-org">
          <span className="b-mark">{chapter.letters}</span>
          <span>
            {chapter.name}
            <small>{chapter.school}</small>
          </span>
        </div>
        <div className="b-search">
          <Search size={14} /> Search <kbd>⌘K</kbd>
        </div>
        <nav>
          <span className="b-side-on">
            <Home size={15} /> Home
          </span>
          <span>
            <Users size={15} /> Members <i>{totals.memberCount}</i>
          </span>
          <span>
            <CalendarDays size={15} /> Events <i>{events.length}</i>
          </span>
          <span>
            <Wallet size={15} /> Dues <i className="b-side-warn">{owing.length}</i>
          </span>
          <span>
            <MessageCircle size={15} /> Messages
          </span>
        </nav>
        <span className="b-spacer" />
        <div className="b-side-me">
          <Avatar name="Dylan Shaw" size={22} tone="soft" /> Dylan Shaw
          <small>Treasurer</small>
        </div>
      </aside>
      <main className="b-main">
        <header className="b-main-head lab-in">
          <h1 className="b-h1">Home</h1>
          <span className="b-crumb">Fall 2026 · week 14</span>
          <span className="b-spacer" />
          <button type="button" className="b-btn" onClick={() => setSent(true)}>
            {sent ? `Reminders sent to ${owing.length}` : `Remind ${owing.length} members`}
          </button>
        </header>
        <div className="b-stats lab-in">
          <div>
            <span className="b-label">Collected</span>
            <span className="b-stat">{money(totals.collected)}</span>
            <div className="b-meter">
              <i style={{ width: "65%" }} />
            </div>
            <small>65% of {money(totals.goal)}</small>
          </div>
          <div>
            <span className="b-label">Outstanding</span>
            <span className="b-stat">{money(totals.outstanding)}</span>
            <small>
              {owing.length} members · {totals.overdueCount} overdue
            </small>
          </div>
          <div>
            <span className="b-label">Next event</span>
            <span className="b-stat b-stat-text">{formal.title}</span>
            <small>
              {formal.day} {formal.date} · {formal.going.length} going
            </small>
          </div>
        </div>
        <div className="b-cols">
          <section className="lab-in lab-in-1">
            <h3 className="b-label">
              Needs attention <span>{owing.length}</span>
            </h3>
            <div className="b-table">
              {owing.map((m) => (
                <div className="b-tr" key={m.name}>
                  <Avatar name={m.name} size={22} tone="soft" />
                  <span className="b-grow">{m.name}</span>
                  <Status status={m.status} />
                  <span className="b-num">{money(m.owed)}.00</span>
                  <ChevronRight size={14} className="b-chev" />
                </div>
              ))}
            </div>
          </section>
          <section className="lab-in lab-in-2">
            <h3 className="b-label">Upcoming</h3>
            {events.map((e) => (
              <div className="b-line" key={e.id}>
                <span className="b-date">
                  {e.day}
                  <b>{e.date.split(" ")[1]}</b>
                </span>
                <span className="b-grow">
                  {e.title}
                  <small>
                    {e.time} · {e.place.split(",")[0]}
                  </small>
                </span>
                <AvatarStack names={e.going} max={3} size={20} tone="soft" />
              </div>
            ))}
            <h3 className="b-label b-label-gap">Activity</h3>
            {activity.map((a) => (
              <div className="b-line b-line-sm" key={a.who}>
                <Avatar name={a.who} size={20} tone="soft" />
                <span className="b-grow">
                  <b>{first(a.who)}</b> {a.what}
                </span>
                <time>{a.when}</time>
              </div>
            ))}
          </section>
        </div>
      </main>
    </div>
  );
}

export function DirectionB() {
  return (
    <div className="lab-direction lab-b">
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
