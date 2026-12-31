import { createRoot } from "react-dom/client";
import { useState } from "react";
import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import LyricsEditDialog from "../../../../src/components/dashboard/musicFilesDetails/LyricsEditDialog";

const feedback = new URLSearchParams(location.search).get("feedback");
const files = {
  lrc: "Plain",
  lrcx: feedback
    ? "AB\n[dots]1,1,-1"
    : "[00:01.000]ABC\n[00:01.000][tt]<0,0><500,1>\n[00:01.000][tr:en]Hello\n[00:04.000]End",
};
const client = new ApolloClient({
  cache: new InMemoryCache(),
  link: new ApolloLink(
    (operation) =>
      new Observable((observer) => {
        if (operation.operationName === "WriteLyrics") {
          const { ext, lyrics } = operation.variables;
          if (ext === "lrc" || ext === "lrcx") files[ext] = lyrics;
          observer.next({ data: { writeLyrics: true } });
          observer.complete();
        } else
          observer.error(
            new Error(`Unexpected operation: ${operation.operationName}`),
          );
      }),
  ),
});

if (feedback) {
  class Clock {
    currentTime = 0;
    createGain() {
      return { connect() {} };
    }
    createBufferSource() {
      return {
        connect() {},
        disconnect() {},
        start() {},
        stop() {},
        playbackRate: { value: 1 },
      };
    }
    decodeAudioData() {
      return Promise.resolve({ duration: 8 });
    }
    getOutputTimestamp() {
      return { contextTime: 0, performanceTime: 0 };
    }
  }
  Object.defineProperty(window, "AudioContext", { value: Clock });
}

function Fixture() {
  const [open, setOpen] = useState(true);
  return (
    <ApolloProvider client={client}>
      <button onClick={() => setOpen(true)}>Reopen</button>
      <LyricsEditDialog
        fileId={1}
        isOpen={open}
        toggleOpen={setOpen}
        initialLrc={files.lrc}
        initialLrcx={files.lrcx}
        duration={8}
        refresh={() => {}}
      />
    </ApolloProvider>
  );
}
createRoot(document.getElementById("root")!).render(<Fixture />);
