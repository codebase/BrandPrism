import { describe, expect, it, vi } from "vitest";
import { Input, ClickShort, InputInvalid } from "common/input";

describe("gallery taps", () => {
  it("consumes a tap even if the browser reports the same timestamp twice", () => {
    const input = new Input();
    const touch = { screenX: 202, screenY: 422 };
    input.touchStart({ timeStamp: 42, touches: [touch] }, 0);
    const event = { timeStamp: 42, type: "touchend", changedTouches: [touch], cancelable: true, preventDefault: vi.fn() };
    expect(input.eval(event, 0)).toBe(ClickShort);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(input.eval(event, 0)).toBe(InputInvalid);
    expect(event.preventDefault).toHaveBeenCalledOnce();
  });

  it("leaves scrolling and unrelated gestures alone", () => {
    const input = new Input();
    input.touchStart({ timeStamp: 42, touches: [{ screenX: 10, screenY: 25 }] }, 1);
    const event = { timeStamp: 64, type: "touchend", changedTouches: [{ screenX: 10, screenY: 80 }], cancelable: true, preventDefault: vi.fn() };
    expect(input.eval(event, 1)).toBe(InputInvalid);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });
});
