import type {
  ChangeEvent,
  Dispatch,
  FormEvent,
  ReactNode,
  SetStateAction,
} from "react";
import { useCallback } from "react";
import { useNamedState } from "../../hooks/useNamedState";
import {
  skipToken,
  useApolloClient,
  useLazyQuery,
  useSubscription,
} from "@apollo/client/react";
import { toast } from "sonner";
import { filesize } from "filesize";
import { ExternalLink } from "lucide-react";
import { NextComposedLink } from "@lyricova/components";
import { swapExt } from "@/frontendUtils/path";
import { graphql } from "@lyricova/components/gql";
import {
  Step,
  StepContent,
  StepLabel,
  Stepper,
} from "@lyricova/components/components/ui/stepper";
import { Badge } from "@lyricova/components/components/ui/badge";
import { Button } from "@lyricova/components/components/ui/button";
import { ProgressButton } from "@lyricova/components/components/ui/progress-button";
import { Input } from "@lyricova/components/components/ui/input";
import { Switch } from "@lyricova/components/components/ui/switch";
import {
  Alert,
  AlertDescription,
} from "@lyricova/components/components/ui/alert";
import { Progress } from "@lyricova/components/components/ui/progress";
import { Label } from "@lyricova/components/components/ui/label";
import { cn } from "@lyricova/components/utils";
import type { PVContract, SongForApiContract } from "@/types/vocadb";

const YOUTUBE_DL_INFO_QUERY = graphql(`
  query YouTubeDlInfo($url: String!) {
    youtubeDlGetInfo(url: $url)
  }
`);

const YOUTUBE_DL_DOWNLOAD_MUTATION = graphql(`
  mutation YouTubeDlDownload(
    $url: String!
    $filename: String
    $overwrite: Boolean
    $sessionId: String
  ) {
    youtubeDlDownloadAudio(
      url: $url
      options: { filename: $filename, overwrite: $overwrite }
      sessionId: $sessionId
    )
  }
`);

const YOUTUBE_DL_DOWNLOAD_PROGRESS_SUBSCRIPTION = graphql(`
  subscription YouTubeDlDownloadProgress($sessionId: String!) {
    youTubeDlDownloadProgress(sessionId: $sessionId) {
      __typename
      ... on YouTubeDlProgressDone {
        type
      }
      ... on YouTubeDlProgressError {
        type
        message
      }
      ... on YouTubeDlProgressValue {
        type
        current
        total
        speed
        eta
      }
      ... on YouTubeDlProgressMessage {
        type
        message
      }
    }
  }
`);

const SINGLE_FILE_SCAN_MUTATION = graphql(`
  mutation SingleFileScan($path: String!) {
    scanByPath(path: $path) {
      id
    }
  }
`);

// Fetch song by internal DB id (used optimistically with VocaDB id; if not found we'll enrol)
const SONG_QUERY = graphql(`
  query YouTubeDlSong($id: Int!) {
    song(id: $id) {
      id
    }
  }
`);

// Enrol a song from VocaDB
const ENROL_SONG_FROM_VOCADB_MUTATION = graphql(`
  mutation EnrolSongFromVocaDb($songId: Int!) {
    enrolSongFromVocaDB(songId: $songId) {
      id
    }
  }
`);

// Get existing tag fields for a music file
const MUSIC_FILE_FIELDS_QUERY = graphql(`
  query YouTubeDlMusicFileFields($id: Int!) {
    musicFile(id: $id) {
      id
      trackName
      trackSortOrder
      albumName
      albumSortOrder
      artistName
      artistSortOrder
    }
  }
`);

// Write tags to a music file (attach songId while preserving other fields)
const WRITE_TAGS_TO_MUSIC_FILE_MUTATION = graphql(`
  mutation WriteTagsToMusicFile($id: Int!, $data: MusicFileInput!) {
    writeTagsToMusicFile(id: $id, data: $data) {
      id
    }
  }
`);

interface YouTubeDlInfo {
  fulltitle: string;
  _filename?: string;
  filename?: string;
  uploader: string;
  thumbnail: string;
  duration: number;
  duration_string: string;
  formats?: {
    format: string;
    filesize: number;
    format_note: string;
    ext: string;
    format_id: string;
    abr?: number;
    acodec: string;
  }[];
}

interface Props {
  step: number;
  setStep: Dispatch<SetStateAction<number>>;
  firstStep: ReactNode;
}

export default function YouTubeDlDownloadSteps({
  step,
  setStep,
  firstStep,
}: Props) {
  const apolloClient = useApolloClient();

  const [videoURL, setVideoURL] = useNamedState("", "videoURL");
  const [filename, setFilename] = useNamedState("", "filename");
  const [overwrite, toggleOverwrite] = useNamedState(false, "overwrite");
  const [downloadProgress, setDownloadProgress] = useNamedState<number | null>(
    null,
    "downloadProgress",
  );
  const [downloadInfo, setDownloadInfo] = useNamedState("", "downloadInfo");
  const [progressSession, setProgressSession] = useNamedState<string | null>(
    null,
    "progressSession",
  );

  useSubscription(
    YOUTUBE_DL_DOWNLOAD_PROGRESS_SUBSCRIPTION,
    progressSession && step === 3
      ? {
          variables: { sessionId: progressSession },
          fetchPolicy: "no-cache",
          onData: ({ data }) => {
            const progress = data.data?.youTubeDlDownloadProgress;
            if (progress?.__typename === "YouTubeDlProgressValue") {
              setDownloadProgress((progress.current / progress.total) * 100);
              setDownloadInfo(
                [
                  `${progress.current}/${progress.total}`,
                  progress.speed,
                  progress.eta && `ETA: ${progress.eta}`,
                ]
                  .filter(Boolean)
                  .join(", "),
              );
            } else if (progress?.__typename === "YouTubeDlProgressMessage") {
              // The wrapper also emits the raw [download] line after each percentage.
              if (!progress.message.startsWith("[download]")) {
                setDownloadProgress(null);
              }
              setDownloadInfo(progress.message);
            } else {
              setDownloadProgress(null);
              setDownloadInfo("");
            }
          },
          onError: (error) => {
            console.error("Download progress unavailable", error);
            setDownloadProgress(null);
            setDownloadInfo("Live progress unavailable. Waiting for download.");
          },
        }
      : skipToken,
  );

  const handleChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setVideoURL(event.target.value);
    },
    [setVideoURL],
  );

  const handleFilename = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setFilename(event.target.value);
    },
    [setFilename],
  );

  const handleOverwrite = useCallback(
    (checked: boolean) => {
      toggleOverwrite(checked);
    },
    [toggleOverwrite],
  );

  const [fetchInfo, fetchInfoQuery] = useLazyQuery(YOUTUBE_DL_INFO_QUERY, {
    errorPolicy: "all",
  });
  const fetchInfoQueryData = fetchInfoQuery?.data
    ?.youtubeDlGetInfo as unknown as YouTubeDlInfo | undefined;
  const handleVerify = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      const result = await fetchInfo({ variables: { url: videoURL } });
      const info = result.data?.youtubeDlGetInfo;
      const sourceName = info?._filename ?? info?.filename;
      setFilename(
        typeof sourceName === "string" ? swapExt(sourceName, ".mp3") : "",
      );
      setStep(2);
    },
    [fetchInfo, videoURL, setStep, setFilename],
  );

  /** Download state. Null = no result. >= 0, -1: Fail */
  const [downloadState, setDownloadState] = useNamedState<number | null>(
    null,
    "downloadState",
  );

  const downloadFile = useCallback(async () => {
    setStep(3);
    setDownloadState(null);
    setDownloadProgress(null);
    setDownloadInfo("");

    try {
      const sessionId = `${Math.random()}`;
      setProgressSession(sessionId);
      const outcome = await apolloClient
        .mutate({
          mutation: YOUTUBE_DL_DOWNLOAD_MUTATION,
          variables: { url: videoURL, filename, overwrite, sessionId },
        })
        .finally(() => setProgressSession(null));
      const filePath = outcome.data?.youtubeDlDownloadAudio;
      if (!filePath) {
        toast.error(`Failed to download ${videoURL} as ${filename}`);
        setDownloadState(-1);
        return;
      }

      // Scan the file downloaded.
      const scanOutcome = await apolloClient.mutate({
        mutation: SINGLE_FILE_SCAN_MUTATION,
        variables: { path: filePath },
      });
      const scanByPath = scanOutcome.data?.scanByPath;
      if (!scanByPath) {
        toast.error(`Failed to scan ${filePath}`);
        setDownloadState(-1);
        return;
      }
      setDownloadState(scanByPath.id);

      // Try to enrich metadata via VocaDB if possible.
      try {
        setDownloadProgress(null);
        setDownloadInfo("Resolving PV on VocaDB…");
        // 1) Resolve PV service/id from the original video URL
        const pvResolveResp = await fetch(
          `https://vocadb.net/api/pvs/?pvUrl=${encodeURIComponent(videoURL)}`,
        );
        if (!pvResolveResp.ok) throw new Error("PV resolve failed");
        const pvResolveJson: PVContract = await pvResolveResp.json();
        const pvService: string | undefined = pvResolveJson.service;
        const pvId: string | undefined = pvResolveJson.pvId;
        if (!pvService || !pvId) throw new Error("PV service/id not found");
        setDownloadProgress(null);
        setDownloadInfo(
          `Resolved PV: service=${pvService}, id=${pvId}. Fetching song…`,
        );

        // 2) Get song by PV to obtain VocaDB song id
        const songByPvResp = await fetch(
          `https://vocadb.net/api/songs/byPv?pvService=${encodeURIComponent(
            pvService,
          )}&pvId=${encodeURIComponent(pvId)}`,
        );
        if (!songByPvResp.ok) throw new Error("Song by PV fetch failed");
        const songByPvJson: SongForApiContract = await songByPvResp.json();
        const vocaSongId: number | undefined = songByPvJson.id;
        if (!vocaSongId) throw new Error("VocaDB song id not found");
        setDownloadProgress(null);
        setDownloadInfo(
          `VocaDB song #${vocaSongId} found. Checking local database…`,
        );

        // 3) Check if the song already exists in our DB; if not, enrol it
        let internalSongId: number | undefined;
        try {
          const existing = await apolloClient.query({
            query: SONG_QUERY,
            variables: { id: vocaSongId },
            fetchPolicy: "no-cache",
          });
          internalSongId = existing?.data?.song?.id ?? undefined;
        } catch {
          // Ignore errors; proceed to enrol
        }
        if (!internalSongId) {
          setDownloadProgress(null);
          setDownloadInfo(
            `Song not found locally. Enrolling from VocaDB (#${vocaSongId})…`,
          );
          const enrol = await apolloClient.mutate({
            mutation: ENROL_SONG_FROM_VOCADB_MUTATION,
            variables: { songId: vocaSongId },
          });
          internalSongId = enrol.data?.enrolSongFromVocaDB?.id;
        }

        // If still no internal song id, skip subsequent steps silently
        if (!internalSongId) throw new Error("Internal song id unavailable");
        setDownloadProgress(null);
        setDownloadInfo(`Using song #${internalSongId}. Reading file tags…`);

        // 4) Read existing tag fields of the music file
        const fileId = scanByPath.id;
        const fileData = await apolloClient.query({
          query: MUSIC_FILE_FIELDS_QUERY,
          variables: { id: fileId },
          fetchPolicy: "no-cache",
        });
        const mf = fileData.data?.musicFile;
        if (!mf) throw new Error("Music file not found after scan");
        setDownloadProgress(null);
        setDownloadInfo("Writing tags to file…");

        // 5) Write tags: set songId and preserve existing fields
        await apolloClient.mutate({
          mutation: WRITE_TAGS_TO_MUSIC_FILE_MUTATION,
          variables: {
            id: fileId,
            data: {
              songId: internalSongId,
              trackName: mf.trackName ?? undefined,
              trackSortOrder: mf.trackSortOrder ?? undefined,
              albumName: mf.albumName ?? undefined,
              albumSortOrder: mf.albumSortOrder ?? undefined,
              artistName: mf.artistName ?? undefined,
              artistSortOrder: mf.artistSortOrder ?? undefined,
            },
          },
        });
        setDownloadProgress(null);
        setDownloadInfo("Tags updated.");
      } catch (err) {
        // Skip everything below on failure; just log and continue
        console.debug("VocaDB enrichment skipped:", err);
        setDownloadProgress(null);
        setDownloadInfo("Skipped VocaDB enrichment.");
      }

      toast.success(
        `File downloaded with database ID ${scanByPath.id} and path ${filePath}.`,
        {
          action: {
            label: "Review file",
            onClick: () =>
              window.open(`/dashboard/review/${scanByPath.id}`, "_blank"),
          },
        },
      );
    } catch (e) {
      console.error("Error occurred while downloading file", e);
      toast.error(
        `Error occurred while downloading file: ${e instanceof Error ? e.message : String(e)}`,
      );
      setStep((current) => (current === 3 ? 2 : current));
    }
  }, [
    apolloClient,
    filename,
    overwrite,
    setDownloadInfo,
    setDownloadProgress,
    setDownloadState,
    setProgressSession,
    setStep,
    videoURL,
  ]);

  return (
    <Stepper activeStep={step} orientation="vertical" className="wrap-anywhere">
      {firstStep}
      <Step key="youtube-dl-1">
        <StepLabel>
          {step <= 1 ? (
            <>
              Download from <code>yt-dlp</code>
            </>
          ) : (
            <>
              Download from <code>{videoURL}</code>
            </>
          )}
        </StepLabel>
        <StepContent>
          <form onSubmit={handleVerify} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="url">URL</Label>
              <Input
                id="url"
                value={videoURL}
                onChange={handleChange}
                className="w-full"
              />
            </div>
            <div className="flex gap-2">
              <ProgressButton
                progress={fetchInfoQuery.loading}
                type="submit"
                variant="default"
              >
                Verify
              </ProgressButton>
              <Button
                type="button"
                disabled={fetchInfoQuery.loading}
                variant="outline"
                onClick={() => setStep((v) => v - 1)}
              >
                Back
              </Button>
            </div>
          </form>
        </StepContent>
      </Step>
      <Step key="youtube-dl-2">
        <StepLabel>Verify info</StepLabel>
        <StepContent>
          {fetchInfoQuery.loading ? (
            <Alert>
              <AlertDescription>Loading...</AlertDescription>
            </Alert>
          ) : fetchInfoQuery.error ? (
            <Alert variant="destructive">
              <AlertDescription>
                Error: {fetchInfoQuery.error.message}
              </AlertDescription>
            </Alert>
          ) : fetchInfoQueryData ? (
            <div className="space-y-4">
              <div className="flex items-center gap-4">
                <img
                  src={fetchInfoQueryData.thumbnail}
                  alt={fetchInfoQueryData.fulltitle}
                  className="h-16 rounded"
                />
                <div>
                  <p className="font-medium">
                    {fetchInfoQueryData.fulltitle} (
                    {fetchInfoQueryData.duration_string})
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {fetchInfoQueryData.uploader}
                  </p>
                </div>
              </div>
              <p>
                Filename (video):{" "}
                <code>
                  {fetchInfoQueryData._filename ?? fetchInfoQueryData.filename}
                </code>
              </p>
              <div className="flex flex-wrap gap-2">
                {fetchInfoQueryData.formats
                  ?.filter((v) => v.abr)
                  .map((v) => {
                    let badgeLabel = v.format;
                    if (v.abr) {
                      badgeLabel = `${badgeLabel}, ♪${v.abr}k@[${
                        v.acodec || "Unknown codec"
                      }]`;
                    }
                    badgeLabel = `${badgeLabel}, ${
                      v.filesize ? filesize(v.filesize) : "Unknown size"
                    }, ${v.ext}`;
                    return (
                      <Badge key={v.format_id} variant="secondary">
                        {badgeLabel}
                      </Badge>
                    );
                  })}
              </div>
            </div>
          ) : (
            "... how did you get there?"
          )}
          <div className="space-y-4 mt-4">
            <div className="space-y-2">
              <Label htmlFor="filename">Filename</Label>
              <Input id="filename" value={filename} onChange={handleFilename} />
            </div>
            <div className="flex items-center space-x-2">
              <Switch
                id="overwrite"
                checked={overwrite}
                onCheckedChange={handleOverwrite}
              />
              <Label htmlFor="overwrite">
                Overwrite existing file with same name
              </Label>
            </div>
            <div className="flex gap-2">
              <ProgressButton
                variant="default"
                onClick={downloadFile}
                progress={fetchInfoQuery.loading}
                disabled={
                  !fetchInfoQueryData ||
                  !!fetchInfoQuery.error ||
                  !!progressSession
                }
              >
                Download
              </ProgressButton>
              <Button variant="outline" onClick={() => setStep((v) => v - 1)}>
                Back
              </Button>
            </div>
          </div>
        </StepContent>
      </Step>
      <Step key="youtube-dl-3">
        <StepLabel>
          {step !== 3
            ? "Download"
            : downloadState === null
              ? "Downloading..."
              : "Download outcome"}
        </StepLabel>
        <StepContent>
          {downloadState === null && (
            <div className="space-y-2">
              <Progress
                aria-label="Download progress"
                value={downloadProgress}
                className={cn(downloadProgress === null && "animate-pulse")}
              />
              <p className="text-sm text-muted-foreground">{downloadInfo}</p>
            </div>
          )}
          <div className="flex flex-wrap gap-2 mt-4">
            {downloadState !== null && downloadState >= 0 ? (
              <Button variant="default" asChild>
                <NextComposedLink href={`/dashboard/review/${downloadState}`}>
                  <ExternalLink className="mr-2" />
                  Review file
                </NextComposedLink>
              </Button>
            ) : (
              <Button disabled variant="default">
                <ExternalLink className="mr-2" />
                Review file
              </Button>
            )}
            <Button variant="outline" onClick={() => setStep((v) => v - 1)}>
              Back
            </Button>
            <Button variant="outline" onClick={() => setStep(0)}>
              Go to first step
            </Button>
          </div>
        </StepContent>
      </Step>
    </Stepper>
  );
}
