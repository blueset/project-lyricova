import type { StateCreator } from "zustand";
import type { FuriganaSlice, LyricsState } from "./sliceTypes";
import { FURIGANA } from "lyrics-kit/core";
import { isEqual } from "lodash";
import {
  groupsToLabels,
  labelsToGroups,
  replaceLabels,
} from "../furigana/applyFuriganaMappings";
import { codeToFuriganaGroups } from "../furigana/furiganaCode";
import { matchRomaji } from "../furigana/romajiMatching";
import { validLabels } from "../furigana/planRubySplit";
import { toast } from "sonner";

export const createFuriganaSlice: StateCreator<
  LyricsState,
  [["zustand/immer", never], ["zustand/devtools", never]],
  [],
  FuriganaSlice
> = (set, get, _api) => {
  let romajiMatchingFrame = 0;
  return {
    furigana: {
      autoApplyIdentical: true,
      romajiMatching: [],
      vocaDbRomaji: "",
      words: [],
      setSelectedLine(line) {
        set(
          (state) => {
            state.furigana.selectedLine = line;
            if (line < 0) {
              return;
            }
          },
          false,
          "furigana/setSelectedLine",
        );
      },
      setAutoApplyIdentical(value) {
        set(
          (state) => {
            state.furigana.autoApplyIdentical = value;
          },
          false,
          "furigana/setAutoApplyIdentical",
        );
      },
      setVocaDbRomaji(romaji) {
        set(
          (state) => {
            state.furigana.vocaDbRomaji = romaji;
          },
          false,
          "furigana/setVocaDbRomaji",
        );
        get().furigana.refreshRomajiMatching();
      },
      setWords(words) {
        set(
          (state) => {
            state.furigana.words = words;
          },
          false,
          "furigana/setWords",
        );
      },
      refreshRomajiMatching() {
        // Compare once per frame, however many changes ask for it.
        cancelAnimationFrame(romajiMatchingFrame);
        romajiMatchingFrame = requestAnimationFrame(() => {
          const { lyrics, furigana } = get();
          const { vocaDbRomaji, romajiMatching: previous } = furigana;
          const lines = vocaDbRomaji ? (lyrics?.lines ?? []) : [];
          const matching = matchRomaji(
            lines.map(({ content, attachments }) =>
              labelsToGroups(
                content,
                attachments?.[FURIGANA]?.attachment ?? [],
              ),
            ),
            vocaDbRomaji,
          );
          set(
            (state) => {
              // Lines render again only if their comparison is a new object.
              state.furigana.romajiMatching = matching.map((line, i) =>
                isEqual(line, previous[i]) ? previous[i] : line,
              );
            },
            false,
            "furigana/refreshRomajiMatching",
          );
        });
      },
      setFurigana(data) {
        set(
          (state) => {
            const lyrics = state.lyrics;
            if (!lyrics) {
              return;
            }
            data.forEach((v, index) => {
              const line = lyrics.lines[index];
              if (!line) return;
              if (v.length < 1) {
                delete line.attachments[FURIGANA];
              } else {
                const labels = groupsToLabels(v);
                if (labels.length < 1) delete line.attachments[FURIGANA];
                else {
                  line.attachments[FURIGANA] = {
                    type: "range",
                    attachment: labels,
                  };
                  line.content = v.map(([base]) => base).join("");
                }
              }
            });
          },
          false,
          "furigana/setFurigana",
        );
        get().generate();
        get().furigana.refreshRomajiMatching();
      },
      applyIdenticalFurigana(sourceIndex) {
        set(
          (state) => {
            const lines = state.lyrics?.lines ?? [];
            const sourceLine = lines[sourceIndex];
            if (!sourceLine) return;
            const sourceFurigana = sourceLine.attachments?.[FURIGANA];
            if (!sourceFurigana) {
              lines.forEach((line) => {
                if (line.content === sourceLine.content) {
                  delete line.attachments[FURIGANA];
                }
              });
            } else {
              lines.forEach((line) => {
                if (line.content === sourceLine.content) {
                  line.attachments[FURIGANA] = sourceFurigana;
                }
              });
            }
          },
          false,
          "furigana/applyIdenticalFurigana",
        );
        get().debouncedGenerate();
        get().furigana.refreshRomajiMatching();
      },
      replaceFurigana(index, range, groups) {
        set(
          (state) => {
            const line = state.lyrics?.lines[index];
            if (!line) return;
            const labels = replaceLabels(
              line.attachments[FURIGANA]?.attachment ?? [],
              range,
              groups.map((group) =>
                typeof group === "string" ? [group, group] : group,
              ),
            );
            if (labels.length < 1) {
              delete line.attachments[FURIGANA];
              return;
            }
            line.attachments[FURIGANA] = { type: "range", attachment: labels };
          },
          false,
          "furigana/replaceFurigana",
        );
        if (get().furigana.autoApplyIdentical) {
          get().furigana.applyIdenticalFurigana(index);
        }
        get().debouncedGenerate();
        get().furigana.refreshRomajiMatching();
      },
      applyPatternToAllLines(baseText, furiganaText) {
        let conflicts = 0;
        get().commitEdit("Apply all readings", (doc) => {
          const lines = doc.lines;
          if (!baseText || !furiganaText || !lines.length) return;
          const groups = codeToFuriganaGroups(baseText, furiganaText);

          lines.forEach((line) => {
            const matches: number[] = [];
            let matchIdx = line.content.indexOf(baseText);
            while (matchIdx !== -1) {
              const end = matchIdx + baseText.length;
              if (
                line.attachments[FURIGANA]?.attachment.some(
                  ({ range: [l, r] }) =>
                    l < end && r > matchIdx && (l < matchIdx || r > end),
                )
              )
                conflicts++;
              else matches.push(matchIdx);
              matchIdx = line.content.indexOf(baseText, end);
            }
            if (matches.length < 1) return line;
            let furiganaAttribute =
              line?.attachments?.[FURIGANA]?.attachment || [];

            furiganaAttribute = furiganaAttribute.filter(
              ({ range: [l, r] }) =>
                !matches.some(
                  (start) => start <= l && start + baseText.length >= r,
                ),
            );

            // Add new furigana ranges for each match
            matches.forEach((start) => {
              let pos = start;
              groups.forEach((group) => {
                if (Array.isArray(group)) {
                  furiganaAttribute.push({
                    content: group[1],
                    range: [pos, pos + group[0].length],
                  });
                  pos += group[0].length;
                } else {
                  pos += group.length;
                }
              });
            });

            if (!validLabels(line.content, furiganaAttribute)) {
              conflicts++;
              return;
            }
            if (furiganaAttribute.length > 0) {
              furiganaAttribute.sort((a, b) => {
                const [aStart] = a.range;
                const [bStart] = b.range;
                return aStart - bStart;
              });
              line.attachments[FURIGANA] = {
                type: "range",
                attachment: furiganaAttribute,
              };
            } else {
              delete line.attachments[FURIGANA];
            }
          });
        });
        if (conflicts)
          toast.warning(`Skipped ${conflicts} conflicting readings.`);
        get().furigana.refreshRomajiMatching();
      },
    },
  };
};
