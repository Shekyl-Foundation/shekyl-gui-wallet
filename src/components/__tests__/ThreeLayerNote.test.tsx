import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import ThreeLayerNote from "../ThreeLayerNote";

function renderNote() {
  render(
    <ThreeLayerNote>
      {(noteId) => <button aria-describedby={noteId}>3-layer</button>}
    </ThreeLayerNote>,
  );
  return {
    button: screen.getByRole("button", { name: "3-layer" }),
    note: screen.getByRole("tooltip", { hidden: true }),
  };
}

describe("ThreeLayerNote", () => {
  /**
   * The focused trigger is described by the note, which is in the page
   * before it opens (Copilot on GUI #130). Red edit: render the note only
   * while open, with no id (the trigger names no description).
   */
  it("describes its trigger by the note", () => {
    const { button, note } = renderNote();
    expect(note).not.toBeVisible();
    expect(note.id).not.toBe("");
    expect(button).toHaveAttribute("aria-describedby", note.id);
    expect(button).toHaveAccessibleDescription(/Three protections on every spend/);
  });

  /** Focus opens it; Escape hides it and focus stays. Red edit: no Escape. */
  it("opens on focus and hides on Escape without moving focus", () => {
    const { button, note } = renderNote();
    act(() => button.focus());
    expect(note).toBeVisible();
    fireEvent.keyDown(button, { key: "Escape" });
    expect(note).not.toBeVisible();
    expect(button).toHaveFocus();
  });
});
