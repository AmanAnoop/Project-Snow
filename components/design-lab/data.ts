/** Seeded, made-up data for the /design-lab comparison page. Nothing here is read from the database. */

export const chapter = {
  name: "Sigma Delta",
  letters: "ΣΔ",
  school: "State University",
  primary: "#0E6B3A",
  secondary: "#F2C14E",
};

export type LabMember = { name: string; role?: string; owed: number; paid: number; status: "paid" | "due" | "overdue" };

export const members: LabMember[] = [
  { name: "Jake Morrison", owed: 600, paid: 0, status: "overdue" },
  { name: "Mason Reyes", owed: 600, paid: 0, status: "overdue" },
  { name: "Cole Barrett", owed: 350, paid: 250, status: "due" },
  { name: "Hunter Ross", owed: 350, paid: 250, status: "due" },
  { name: "Owen Foster", owed: 350, paid: 250, status: "due" },
  { name: "Wyatt Cole", owed: 350, paid: 250, status: "due" },
  { name: "Luke Hayes", owed: 350, paid: 250, status: "due" },
  { name: "Caleb Price", role: "President", owed: 0, paid: 600, status: "paid" },
  { name: "Dylan Shaw", role: "Treasurer", owed: 0, paid: 600, status: "paid" },
  { name: "Ethan Brooks", role: "Social chair", owed: 0, paid: 600, status: "paid" },
  { name: "Liam Carter", owed: 0, paid: 600, status: "paid" },
  { name: "Noah Bennett", owed: 0, paid: 600, status: "paid" },
  { name: "Ryan Wells", owed: 0, paid: 600, status: "paid" },
  { name: "Tyler Grant", owed: 0, paid: 600, status: "paid" },
];

/** The member whose phone we are looking at. */
export const me = members[2];

export const totals = {
  goal: 8400,
  collected: 5450,
  outstanding: 2950,
  paidCount: 7,
  memberCount: 14,
  overdueCount: 2,
};

export const events = [
  {
    id: "formal",
    title: "Fall Formal",
    day: "Sat",
    date: "Dec 12",
    time: "9:00 PM",
    place: "The Foundry, 214 Mill St",
    host: "Ethan Brooks",
    going: ["Caleb Price", "Dylan Shaw", "Ethan Brooks", "Liam Carter", "Noah Bennett", "Ryan Wells", "Tyler Grant", "Hunter Ross", "Owen Foster"],
    maybe: 3,
    note: "Suit up. Buses leave the house at 8:30 sharp. Dates welcome, add yours when you RSVP.",
  },
  { id: "5k", title: "Philanthropy 5K", day: "Sun", date: "Dec 14", time: "8:00 AM", place: "Campus Green", host: "Liam Carter", going: ["Liam Carter", "Noah Bennett", "Caleb Price", "Wyatt Cole"], maybe: 5, note: "" },
  { id: "chapter", title: "Chapter meeting", day: "Mon", date: "Dec 15", time: "7:00 PM", place: "The house", host: "Caleb Price", going: ["Caleb Price", "Dylan Shaw", "Ryan Wells"], maybe: 0, note: "" },
];

export const activity = [
  { who: "Tyler Grant", what: "paid fall dues", when: "2h" },
  { who: "Ethan Brooks", what: "posted Fall Formal", when: "5h" },
  { who: "Ryan Wells", what: "is going to Philanthropy 5K", when: "1d" },
  { who: "Dylan Shaw", what: "sent a dues reminder", when: "2d" },
];

export const money = (n: number) => `$${n.toLocaleString("en-US")}`;
export const first = (name: string) => name.split(" ")[0];
export const initials = (name: string) => name.split(" ").map((p) => p[0]).join("").slice(0, 2).toUpperCase();

export function hue(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360;
  return h;
}
