/**
 * The sentences a parent reads on a payment link. They often get the link by
 * text with no context, so the page says who is asking, for what, and who to
 * ask about it, before it shows any button.
 */
export interface ParentPayWho {
  orgName?: string;
  memberName?: string;
  title?: string;
  contactEmail?: string | null;
}

/** The server fills a missing chapter name with "Chapter"; treat that as no name. */
export function parentChapterName(who: ParentPayWho): string {
  const name = who.orgName?.trim();
  return name && name !== "Chapter" ? name : "Your student's chapter";
}

function student(who: ParentPayWho): string | undefined {
  return who.memberName?.trim() || undefined;
}

/** The server fills a missing charge title with "Chapter payment". */
export function parentChargeTitle(who: ParentPayWho): string {
  const title = who.title?.trim();
  return title && title !== "Chapter payment" ? title : "Chapter dues";
}

/** "Alpha Beta is asking you to pay Sam's Spring dues." */
export function parentAskLine(who: ParentPayWho): string {
  const name = student(who);
  const title = parentChargeTitle(who);
  const inSentence = title === "Chapter dues" ? "chapter dues" : title;
  const what = name ? `${name}'s ${inSentence}` : inSentence;
  return `${parentChapterName(who)} is asking you to pay ${what}.`;
}

/** How the link reached them, and what it can and can't do. */
export function parentLinkLine(who: ParentPayWho): string {
  return `${student(who) ?? "Your student"} or the chapter treasurer sent you this link. It shows this one charge and nothing else.`;
}

/** "Sam's payment to Alpha Beta is complete. Thank you." */
export function parentPaidLine(who: ParentPayWho): string {
  const name = student(who);
  const chapter = parentChapterName(who);
  const to = chapter === "Your student's chapter" ? "your student's chapter" : chapter;
  return `${name ? `${name}'s` : "This"} payment to ${to} is complete. Thank you.`;
}

/**
 * Who to ask. With the chapter's contact email the line has three parts so
 * the page can make the email a link: before, the email, after.
 */
export function parentContactParts(who: ParentPayWho): { before: string; email?: string; after: string } {
  const email = who.contactEmail?.trim();
  const name = student(who);
  if (email) return { before: "Questions about this charge? Email the chapter at ", email, after: `, or ask ${name ?? "your student"}.` };
  return { before: `Questions about this charge? Ask ${name ?? "your student"} or the chapter treasurer.`, after: "" };
}

/** The contact line as plain text. */
export function parentContactLine(who: ParentPayWho): string {
  const p = parentContactParts(who);
  return `${p.before}${p.email ?? ""}${p.after}`;
}
