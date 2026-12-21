import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmButton } from "@/components/ConfirmButton";

const state = vi.hoisted(() => ({ armed: false }));

// No DOM in this suite, so the hooks are stood in for and the button's click
// handler is called directly.
vi.mock("react", async (actual) => ({
  ...(await actual<typeof import("react")>()),
  useState: () => [state.armed, (next: boolean) => (state.armed = next)],
}));
vi.mock("react-dom", () => ({ useFormStatus: () => ({ pending: false }) }));

type ButtonProps = {
  type: string;
  children: string;
  onClick: (event: ReturnType<typeof click>) => void;
  onKeyDown: (event: { repeat: boolean; preventDefault: () => void }) => void;
};

const button = () =>
  (
    ConfirmButton({
      label: "Remove",
      confirmLabel: "Remove organizer",
      pendingLabel: "Removing…",
      ariaLabel: "Remove Cy",
    }) as ReactElement<ButtonProps>
  ).props;

beforeEach(() => {
  state.armed = false;
});

const click = (detail: number) => ({
  detail,
  preventDefault: vi.fn(),
  currentTarget: { focus: vi.fn() },
});

describe("ConfirmButton", () => {
  // React turns it into a submit button before the browser is done with the
  // first click, so that click has to be stopped or it submits the form.
  it("stops the first click from submitting and asks to confirm", () => {
    const first = click(1);
    button().onClick(first);
    expect(first.preventDefault).toHaveBeenCalledOnce();
    expect(button().children).toBe("Remove organizer");
  });

  // Safari doesn't focus a clicked button, and without focus there's no blur
  // to disarm it.
  it("takes focus when armed", () => {
    const first = click(1);
    button().onClick(first);
    expect(first.currentTarget.focus).toHaveBeenCalledOnce();
  });

  it("lets a separate second click, or the keyboard, submit", () => {
    state.armed = true;
    expect(button().type).toBe("submit");
    for (const detail of [1, 0]) {
      const second = click(detail);
      button().onClick(second);
      expect(second.preventDefault).not.toHaveBeenCalled();
    }
  });

  it("doesn't take a double-click as a confirmation", () => {
    state.armed = true;
    const second = click(2);
    button().onClick(second);
    expect(second.preventDefault).toHaveBeenCalledOnce();
  });

  it("doesn't take a held key as a confirmation", () => {
    for (const repeat of [true, false]) {
      const preventDefault = vi.fn();
      button().onKeyDown({ repeat, preventDefault });
      expect(preventDefault).toHaveBeenCalledTimes(repeat ? 1 : 0);
    }
  });
});
