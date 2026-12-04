"use client";

import { useState } from "react";
import { DirectionA } from "./direction-a";
import { DirectionB } from "./direction-b";
import { DirectionC } from "./direction-c";

const directions = [
  { id: "a", name: "A · Bold and social", blurb: "Dark, poster-led, big type, chapter colors loud. Events and people come first.", View: DirectionA },
  { id: "b", name: "B · Calm and premium", blurb: "Light, dense, hairlines instead of cards, one accent. Built for officers who live in it.", View: DirectionB },
  { id: "c", name: "C · Money clarity", blurb: "White, one huge number, one action per screen. Paying takes two taps.", View: DirectionC },
] as const;

export function LabSwitcher() {
  const [show, setShow] = useState<"all" | "a" | "b" | "c">("all");
  return (
    <>
      <header className="lab-head">
        <div>
          <h1>Design lab</h1>
          <p>Three directions, same four screens, made-up data. Buttons work: try RSVP, Pay and Nudge.</p>
        </div>
        <div className="lab-tabs" role="tablist">
          {(["all", "a", "b", "c"] as const).map((id) => (
            <button type="button" role="tab" aria-selected={show === id} key={id} className={show === id ? "lab-tab lab-tab-on" : "lab-tab"} onClick={() => setShow(id)}>
              {id === "all" ? "All three" : id.toUpperCase()}
            </button>
          ))}
        </div>
      </header>
      {directions
        .filter((d) => show === "all" || show === d.id)
        .map(({ id, name, blurb, View }) => (
          <section className="lab-section" key={`${show}-${id}`} id={`direction-${id}`}>
            <div className="lab-section-head">
              <h2>{name}</h2>
              <p>{blurb}</p>
            </div>
            <View />
          </section>
        ))}
    </>
  );
}
