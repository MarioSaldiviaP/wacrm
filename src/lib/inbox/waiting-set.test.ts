import { describe, expect, it } from "vitest";
import { applyWaitingChange, type WaitingChat } from "./waiting-set";

const chat = (more: Partial<WaitingChat>): WaitingChat => ({ id: "c1", status: "open", ...more });
const at = (hour: number) => new Date(Date.UTC(2027, 0, 1, hour)).toISOString();

describe("applyWaitingChange", () => {
  it("counts a chat from the moment the client writes until somebody answers", () => {
    const ids = new Set<string>();
    applyWaitingChange(ids, { eventType: "INSERT", new: chat({ last_inbound_at: at(1) }) });
    expect([...ids]).toEqual(["c1"]);
    // Opening it changes nothing: they are still waiting.
    applyWaitingChange(ids, { eventType: "UPDATE", new: chat({ last_inbound_at: at(1) }) });
    expect(ids.size).toBe(1);
    applyWaitingChange(ids, { eventType: "UPDATE", new: chat({ last_inbound_at: at(1), last_reply_at: at(2) }) });
    expect(ids.size).toBe(0);
  });

  it("lets go of a closed chat", () => {
    const ids = new Set(["c1"]);
    applyWaitingChange(ids, { eventType: "UPDATE", new: chat({ status: "closed", last_inbound_at: at(1) }) });
    expect(ids.size).toBe(0);
  });

  it("lets go of a deleted chat", () => {
    const ids = new Set(["c1", "c2"]);
    applyWaitingChange(ids, { eventType: "DELETE", old: { id: "c1" } });
    expect([...ids]).toEqual(["c2"]);
  });
});
