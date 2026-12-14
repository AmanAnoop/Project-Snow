"use client";

import { useState } from "react";
import { Bell, CalendarDays, Heart, Home, MapPin, MessageCircle, Send, Wallet } from "lucide-react";
import { chapter, events, first, me, members, money, totals } from "./data";
import { Avatar, AvatarStack, Phone } from "./shared";

/**
 * Three directions for the member-first rework. The screens are the same in
 * each; only the theme (type, colour, shape) changes, so the comparison is fair.
 * Photos and covers are placeholders drawn in CSS.
 */

type Tone = "vivid" | "soft" | "mono";
type Direction = { id: string; name: string; fonts: string; pitch: string; tone: Tone; sample: string };

const DIRECTIONS: Direction[] = [
  {
    id: "daylight",
    name: "Latest: Night out without the black",
    fonts: "Bricolage Grotesque for everything",
    pitch: "The warm paper of direction 3 with the shapes, covers and color of direction 2. One typeface throughout.",
    tone: "vivid",
    sample: "Saturday. Be there.",
  },
  {
    id: "between",
    name: "Between 1 and 3",
    fonts: "Instrument Sans for everything",
    pitch: "Light like Calm, warm like Editorial: soft paper, quiet cards, chapter green. One typeface throughout.",
    tone: "soft",
    sample: "Saturday. Be there.",
  },
  {
    id: "serif",
    name: "A. One typeface: all serif",
    fonts: "Instrument Serif for everything",
    pitch: "The Night out look with the serif used for every word, including buttons, labels and messages.",
    tone: "vivid",
    sample: "Saturday. Be there.",
  },
  {
    id: "sans",
    name: "B. One typeface: all Geist",
    fonts: "Geist for everything",
    pitch: "The same look with one clean sans for every word. Headlines get their weight from size and boldness.",
    tone: "vivid",
    sample: "Saturday. Be there.",
  },
  {
    id: "calm",
    name: "1. Calm",
    fonts: "Geist + Geist Mono",
    pitch: "What the app looks like today, with sharper type. Light, thin lines, chapter color used sparingly.",
    tone: "soft",
    sample: "Saturday. Be there.",
  },
  {
    id: "night",
    name: "2. Night out",
    fonts: "Bricolage Grotesque + Hanken Grotesk",
    pitch: "Dark, loud and social. Big rounded cards, event covers lead, chapter color everywhere.",
    tone: "vivid",
    sample: "Saturday. Be there.",
  },
  {
    id: "edit",
    name: "3. Editorial",
    fonts: "Instrument Serif + Geist",
    pitch: "Warm paper, serif headlines, photos first. Feels established rather than techy.",
    tone: "soft",
    sample: "Saturday. Be there.",
  },
];

const formal = events[0];
const paid = members.filter((m) => m.status === "paid");

const posts = [
  { who: "Ethan Brooks", when: "2h", text: "Formal buses leave the house at 8:30. Do not be the guy we wait for.", photo: false, likes: 14, replies: 6 },
  { who: "Ryan Wells", when: "5h", text: "5K route walk-through this morning.", photo: true, likes: 23, replies: 3 },
];

const chat = [
  { who: "Ethan Brooks", text: "Venue confirmed the late load-in. We can set up from 6." },
  { who: "Liam Carter", text: "I can bring the speakers. Need two people to carry." },
  { who: "Noah Bennett", text: "In. Hunter too." },
  { who: "Cole Barrett", text: "Who has the wristbands?", mine: true },
  { who: "Dylan Shaw", text: "On my desk. Bringing them Saturday." },
];

function TabBar({ active }: { active: "home" | "events" | "chat" | "dues" }) {
  const tabs = [
    { id: "home", label: "Home", Icon: Home },
    { id: "events", label: "Events", Icon: CalendarDays },
    { id: "chat", label: "Messages", Icon: MessageCircle },
    { id: "dues", label: "Dues", Icon: Wallet },
    { id: "alerts", label: "Alerts", Icon: Bell },
  ] as const;
  return (
    <nav className="d-tabbar">
      {tabs.map(({ id, label, Icon }) => (
        <span key={id} className={id === active ? "d-tab d-tab-on" : "d-tab"}>
          <Icon size={20} strokeWidth={1.9} />
          {label}
        </span>
      ))}
    </nav>
  );
}

function Top({ title, tone }: { title: string; tone: Tone }) {
  return (
    <header className="d-top">
      <span className="d-mark">{chapter.letters}</span>
      <span className="d-top-title">{title}</span>
      <Avatar name={me.name} size={30} tone={tone} />
    </header>
  );
}

function Like({ count }: { count: number }) {
  const [on, setOn] = useState(false);
  return (
    <button type="button" className={on ? "d-act d-act-on" : "d-act"} onClick={() => setOn((v) => !v)} aria-pressed={on}>
      <Heart size={16} fill={on ? "currentColor" : "none"} /> {count + (on ? 1 : 0)}
    </button>
  );
}

function HomeScreen({ tone }: { tone: Tone }) {
  return (
    <div className="d-screen">
      <Top title={chapter.name} tone={tone} />
      <div className="d-scroll">
        <div className="d-owe">
          <span>
            <span className="d-label">You owe</span>
            <span className="d-owe-num">{money(me.owed)}</span>
            <span className="d-sub">Fall dues · due Friday</span>
          </span>
          <button type="button" className="d-btn d-btn-accent">
            Pay now
          </button>
        </div>
        <div className="d-event">
          <div className="d-cover d-cover-sm">
            <span className="d-cover-date">
              {formal.day} {formal.date}
            </span>
          </div>
          <div className="d-event-body">
            <span className="d-h3">{formal.title}</span>
            <span className="d-sub">
              {formal.time} · {formal.place.split(",")[0]}
            </span>
            <div className="d-row">
              <AvatarStack names={formal.going} max={4} size={24} tone={tone} />
              <span className="d-sub">{formal.going.length} going</span>
              <span className="d-grow" />
              <button type="button" className="d-btn d-btn-sm">
                RSVP
              </button>
            </div>
          </div>
        </div>
        {posts.map((p) => (
          <article className="d-post" key={p.who}>
            <Avatar name={p.who} size={36} tone={tone} />
            <div className="d-post-body">
              <span className="d-post-head">
                <b>{p.who}</b> <time>{p.when}</time>
              </span>
              <p>{p.text}</p>
              {p.photo && <div className="d-photo" role="img" aria-label="Photo placeholder" />}
              <div className="d-acts">
                <Like count={p.likes} />
                <span className="d-act">
                  <MessageCircle size={16} /> {p.replies}
                </span>
              </div>
            </div>
          </article>
        ))}
      </div>
      <TabBar active="home" />
    </div>
  );
}

function EventScreen({ tone }: { tone: Tone }) {
  const [answer, setAnswer] = useState<"going" | "maybe" | "no" | null>(null);
  return (
    <div className="d-screen d-screen-flush">
      <div className="d-cover d-cover-lg">
        <span className="d-cover-date">
          {formal.day} {formal.date} · {formal.time}
        </span>
        <h2 className="d-cover-title">{formal.title}</h2>
      </div>
      <div className="d-scroll d-pad">
        <span className="d-fact">
          <MapPin size={15} /> {formal.place}
        </span>
        <span className="d-fact">
          <Avatar name={formal.host} size={20} tone={tone} /> Hosted by {formal.host}
        </span>
        <div className="d-seg" role="group" aria-label="RSVP">
          {(["going", "maybe", "no"] as const).map((v) => (
            <button type="button" key={v} className={answer === v ? "d-seg-on" : ""} onClick={() => setAnswer(v)}>
              {v === "going" ? "Going" : v === "maybe" ? "Maybe" : "Can't go"}
            </button>
          ))}
        </div>
        <p className="d-note">{formal.note}</p>
        <span className="d-label">
          {formal.going.length + (answer === "going" ? 1 : 0)} going · {formal.maybe} maybe
        </span>
        <div className="d-guests">
          {formal.going.slice(0, 5).map((n) => (
            <span key={n}>
              <Avatar name={n} size={46} tone={tone} />
              {first(n)}
            </span>
          ))}
        </div>
        <span className="d-label">Comments</span>
        <div className="d-comment">
          <Avatar name="Hunter Ross" size={26} tone={tone} />
          <span>
            <b>Hunter</b> Is there a coat check?
          </span>
        </div>
        <div className="d-comment">
          <Avatar name="Ethan Brooks" size={26} tone={tone} />
          <span>
            <b>Ethan</b> Yes, by the front door.
          </span>
        </div>
      </div>
    </div>
  );
}

function ChatScreen({ tone }: { tone: Tone }) {
  return (
    <div className="d-screen">
      <Top title="Messages" tone={tone} />
      <div className="d-channels">
        <span># general</span>
        <span className="d-channel-on"># formal</span>
        <span># rides</span>
        <span># intramurals</span>
      </div>
      <div className="d-scroll d-chat">
        {chat.map((m, i) => (
          <div className={m.mine ? "d-msg d-msg-mine" : "d-msg"} key={i}>
            {!m.mine && <Avatar name={m.who} size={30} tone={tone} />}
            <span className="d-bubble">
              {!m.mine && <b>{first(m.who)}</b>}
              {m.text}
            </span>
          </div>
        ))}
      </div>
      <div className="d-composer">
        <span>Message # formal</span>
        <i>
          <Send size={16} />
        </i>
      </div>
      <TabBar active="chat" />
    </div>
  );
}

function DuesScreen({ tone }: { tone: Tone }) {
  const [done, setDone] = useState(false);
  return (
    <div className="d-screen">
      <Top title="Dues" tone={tone} />
      <div className="d-scroll">
        <div className="d-balance">
          <span className="d-label">{done ? "You are all paid up" : "You owe"}</span>
          <span className="d-balance-num">{done ? "$0" : money(me.owed)}</span>
          <span className="d-sub">{done ? "Receipt sent to your email" : `${money(me.paid)} of $600 paid · due Friday`}</span>
          <div className="d-meter">
            <i style={{ width: done ? "100%" : `${Math.round((me.paid / 600) * 100)}%` }} />
          </div>
          <button type="button" className={done ? "d-btn d-btn-block" : "d-btn d-btn-accent d-btn-block"} onClick={() => setDone((v) => !v)}>
            {done ? "Paid" : `Pay ${money(me.owed)}`}
          </button>
        </div>
        <span className="d-label">History</span>
        <div className="d-line">
          <span>
            Fall dues<small>Issued Sep 1</small>
          </span>
          <span className="d-num">$600.00</span>
        </div>
        <div className="d-line">
          <span>
            Card payment<small>Oct 3</small>
          </span>
          <span className="d-num d-num-ok">−$250.00</span>
        </div>
        <span className="d-label">Chapter</span>
        <div className="d-row">
          <AvatarStack names={paid.map((m) => m.name)} max={5} size={26} tone={tone} />
          <span className="d-sub">
            {totals.paidCount + (done ? 1 : 0)} of {totals.memberCount} paid in full
          </span>
        </div>
      </div>
      <TabBar active="dues" />
    </div>
  );
}

export function DirectionsV2() {
  return (
    <>
      <header className="lab-head">
        <div>
          <h1>Directions and fonts</h1>
          <p>The same four member screens in three looks. Tap RSVP, the hearts and Pay. All names and numbers are made up; photos and covers are placeholders.</p>
        </div>
      </header>
      {DIRECTIONS.map((d) => (
        <section className={`lab-section d-theme d-${d.id}`} key={d.id}>
          <div className="d-intro">
            <div>
              <h2>{d.name}</h2>
              <p className="d-intro-fonts">{d.fonts}</p>
              <p>{d.pitch}</p>
            </div>
            <div className="d-specimen">
              <span className="d-specimen-head">{d.sample}</span>
              <span className="d-specimen-body">Buses leave the house at 8:30 sharp. 9 going, 3 maybe.</span>
              <span className="d-specimen-num">$2,950.00</span>
            </div>
          </div>
          <div className="lab-direction">
            <div className="lab-phones">
              <Phone label="Member home">
                <HomeScreen tone={d.tone} />
              </Phone>
              <Phone label="Event page">
                <EventScreen tone={d.tone} />
              </Phone>
              <Phone label="Chat">
                <ChatScreen tone={d.tone} />
              </Phone>
              <Phone label="Dues">
                <DuesScreen tone={d.tone} />
              </Phone>
            </div>
          </div>
        </section>
      ))}
    </>
  );
}
