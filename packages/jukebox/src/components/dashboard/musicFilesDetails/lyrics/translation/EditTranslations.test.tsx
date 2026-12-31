import { render, screen, fireEvent } from "@testing-library/react";
import { it, expect } from "vitest";
import LanguagePicker from "./LanguagePicker";
import { useLyricsStore } from "../state/editorState";
const state = useLyricsStore.getState;
const lrcx =
  "[00:01.000]A\n[00:01.000][tr]Original\n[00:01.000][tr:en]English\n[00:01.000][tr:fr]French";
it("does not rename through the unnamed language or overwrite French", () => {
  state().openDocument(1, { lrc: null, lrcx });
  state().translations.setSelectedLanguage("en");
  render(<LanguagePicker />);
  const input = screen.getByPlaceholderText("Language");
  fireEvent.change(input, { target: { value: "" } });
  fireEvent.change(input, { target: { value: "fr" } });
  fireEvent.keyDown(input, { key: "Enter" });
  state().flushPendingEdits();
  expect(state().lrcx).toBe(lrcx);
});
it("keeps unmatched translation rows across switches and persists smart quotes", () => {
  state().openDocument(1, { lrc: null, lrcx });
  const t = state().translations;
  t.setSelectedLanguage("en");
  t.setTextareaValue("one\ntwo");
  t.setSelectedLanguage("fr");
  t.setSelectedLanguage("en");
  expect(state().translations.textareaValue).toBe("one\ntwo");
  t.setTextareaValue('"One"');
  t.fixQuotes();
  state().flushPendingEdits();
  expect(state().lrcx).toContain("[tr:en]“One”");
});
