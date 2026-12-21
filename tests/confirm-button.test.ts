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
  onClick?: (event: { preventDefault: () => void }) => void;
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

describe("ConfirmButton", () => {
  // React turns it into a submit button before the browser is done with the
  // first click, so that click has to be stopped or it submits the form.
  it("stops the first click from submitting and asks to confirm", () => {
    const preventDefault = vi.fn();
    button().onClick?.({ preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(button().children).toBe("Remove organizer");
  });

  it("lets the second click submit", () => {
    state.armed = true;
    expect(button().type).toBe("submit");
    expect(button().onClick).toBeUndefined();
  });
});
