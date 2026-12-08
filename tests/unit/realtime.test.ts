import { describe, expect, it } from "vitest";
import { subscribeToChanges, uniqueChannelName } from "@/lib/realtime";

function fakeClient() {
  const log: string[] = [];
  const topics: string[] = [];
  const client = {
    channel(topic: string) {
      topics.push(topic);
      let subscribed = false;
      const ch = {
        on() {
          if (subscribed) throw new Error("cannot add postgres_changes callbacks after subscribe()");
          log.push("on");
          return ch;
        },
        subscribe() {
          subscribed = true;
          log.push("subscribe");
          return ch;
        },
      };
      return ch;
    },
    removeChannel() {
      log.push("remove");
      return Promise.resolve("ok");
    },
  };
  return { client, log, topics };
}

describe("realtime channels", () => {
  it("gives every subscription its own topic", () => {
    expect(uniqueChannelName("x")).not.toBe(uniqueChannelName("x"));
  });

  it("attaches every binding before subscribing and removes the channel once", () => {
    const { client, log, topics } = fakeClient();
    const handler = () => {};
    const stop = subscribeToChanges(client as never, "unread", [
      { event: "*", table: "a", handler },
      { event: "INSERT", table: "b", handler },
    ]);
    // A second mount (StrictMode) uses a different topic.
    subscribeToChanges(client as never, "unread", [{ event: "*", table: "a", handler }]);
    stop();
    stop();
    expect(log.slice(0, 3)).toEqual(["on", "on", "subscribe"]);
    expect(log.filter((l) => l === "remove")).toHaveLength(1);
    expect(new Set(topics).size).toBe(2);
  });
});
