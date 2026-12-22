"use client";
import { AlertCircle, MoreVertical, PlaySquare, Shuffle } from "lucide-react";
import { Button } from "@lyricova/components/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@lyricova/components/components/ui/dropdown-menu";
import { Slider, SliderThumb } from "@lyricova/components/components/ui/slider";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@lyricova/components/components/ui/tooltip";
import { useQuery } from "@apollo/client/react";
import { graphql } from "@lyricova/components/gql";
import { NextComposedLink, useAuthContext } from "@lyricova/components";
import React, { useCallback, useMemo, useRef } from "react";
import type { GetMusicFilesQuery } from "@lyricova/components/gql/graphql";
import _ from "lodash";
import { useNamedState } from "@/hooks/useNamedState";
import ListItemTextWithTime from "@/components/public/library/ListItemTextWithTime";
import { observeElementRect, useVirtualizer } from "@tanstack/react-virtual";
import { useAppDispatch } from "@/redux/public/store";
import {
  addTrackToNext,
  loadTracks,
  playTrack,
  toggleShuffle,
} from "@/redux/public/playlist";
import {
  Alert,
  AlertDescription,
} from "@lyricova/components/components/ui/alert";
import { Skeleton } from "@lyricova/components/components/ui/skeleton";
import { virtualRowIndexToTrackIndex } from "./virtualRowIndex";

const MUSIC_FILES_COUNT_QUERY = graphql(`
  query GetMusicFiles {
    musicFiles(first: -1) {
      edges {
        node {
          ...MusicFileForPlaylistAttributes
        }
      }
    }
  }
`);

const ITEM_HEIGHT = 60;

function trackInitial(sortOrder: string | null) {
  const first = sortOrder?.codePointAt(0);
  if (first === undefined) return "?";
  return first < 65 ? "#" : String.fromCodePoint(first).toLocaleUpperCase();
}

const Row = React.memo(
  ({
    height,
    index,
    data,
    start,
    isScrolling,
  }: {
    height: number;
    index: number;
    start: number;
    data: GetMusicFilesQuery["musicFiles"]["edges"][number]["node"][];
    isScrolling: boolean;
  }) => {
    const trackIndex = virtualRowIndexToTrackIndex(index);
    const dispatch = useAppDispatch();
    const { user } = useAuthContext();

    if (trackIndex === null) {
      const playAll = () => {
        dispatch(loadTracks(data.slice()));
        dispatch(playTrack({ track: 0, playNow: true }));
      };
      const shuffleAll = () => {
        dispatch(loadTracks(data.slice()));
        dispatch(toggleShuffle());
        dispatch(playTrack({ track: 0, playNow: true }));
      };
      return (
        <div
          className="py-2 flex items-center gap-2"
          style={{
            height,
            transform: `translateY(${start}px)`,
            position: "absolute",
            top: 0,
            left: 0,
            width: "100%",
          }}
        >
          <Button
            variant="outline"
            size="sm"
            disabled={data.length === 0}
            className="flex items-center gap-1 px-3 py-1.5 cursor-pointer hover:bg-secondary"
            onClick={playAll}
          >
            <PlaySquare />
            Play all
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={data.length === 0}
            className="flex items-center gap-1 px-3 py-1.5 cursor-pointer hover:bg-secondary"
            onClick={shuffleAll}
          >
            <Shuffle />
            Shuffle all
          </Button>
        </div>
      );
    }

    const item = data[trackIndex];
    const handlePlayNext = () => {
      dispatch(addTrackToNext(item));
    };
    const handlePlayInList = () => {
      dispatch(loadTracks(data.slice()));
      dispatch(playTrack({ track: trackIndex, playNow: true }));
    };

    return (
      <div
        className="flex items-center justify-between absolute top-0 left-0 w-full"
        style={{
          height,
          translate: `0 ${start}px`,
        }}
      >
        <ListItemTextWithTime
          lang="ja"
          primary={
            (isScrolling && item?.trackSortOrder
              ? item?.trackSortOrder
              : item?.trackName) || <em>No title</em>
          }
          secondary={
            <>
              {item?.artistName || <em>Various artists</em>}
              {" / "}
              {item?.albumName || <em>Unknown album</em>}
            </>
          }
          time={item?.duration ?? 0}
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon">
              <MoreVertical />
              <span className="sr-only">Actions</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={handlePlayNext}>
              Play next
            </DropdownMenuItem>
            <DropdownMenuItem onClick={handlePlayInList}>
              Play in the playlist
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <NextComposedLink href={`/info/${item.id}`}>
                Show details
              </NextComposedLink>
            </DropdownMenuItem>
            {user && (
              <DropdownMenuItem asChild>
                <NextComposedLink
                  href={`/dashboard/review/${item.id}`}
                  target="_blank"
                >
                  Edit song entry
                </NextComposedLink>
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    );
  },
);
Row.displayName = "Row";

export default function LibraryTracks() {
  const query = useQuery(MUSIC_FILES_COUNT_QUERY);
  const parentRef = useRef<HTMLDivElement>(null);

  const entries = useMemo<
    GetMusicFilesQuery["musicFiles"]["edges"][number]["node"][]
  >(() => {
    if (query.data) {
      return _.sortBy(
        query.data.musicFiles.edges.map((v) => v.node),
        (n) => n?.trackSortOrder?.toLocaleLowerCase(),
      );
    } else {
      return [];
    }
  }, [query.data]);
  const [viewportHeight, setViewportHeight] = useNamedState(
    0,
    "viewportHeight",
  );
  const [dragOffset, setDragOffset] = useNamedState<number | null>(
    null,
    "dragOffset",
  );
  // A resize can remove the slider before it receives lostpointercapture.
  const sliderRef = useCallback(
    (node: HTMLDivElement | null) => {
      if (!node) setDragOffset(null);
    },
    [setDragOffset],
  );

  const rowVirtualizer = useVirtualizer({
    count: entries.length + 1,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ITEM_HEIGHT,
    overscan: 10,
    // The scrollbar range can change without changing which rows are visible.
    observeElementRect: (instance, notify) =>
      observeElementRect(instance, (rect) => {
        setViewportHeight(rect.height);
        notify(rect);
      }),
  });

  if (query.loading)
    return (
      <div className="m-4 space-y-4">
        <div className="flex items-center gap-2">
          <Skeleton className="h-8 w-24" />
          <Skeleton className="h-8 w-24" />
        </div>
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
      </div>
    );

  if (query.error)
    return (
      <Alert variant="error" className="m-4 w-auto">
        <AlertCircle />
        <AlertDescription>Error: {`${query.error}`}</AlertDescription>
      </Alert>
    );

  const totalHeight = rowVirtualizer.getTotalSize();
  const maxOffset = Math.max(0, totalHeight - viewportHeight);
  const scrollable = viewportHeight > 0 && maxOffset > 0;
  const offset = _.clamp(
    dragOffset ?? rowVirtualizer.scrollOffset ?? 0,
    0,
    maxOffset,
  );
  const trackIndex = virtualRowIndexToTrackIndex(
    Math.floor(offset / ITEM_HEIGHT),
  );

  const scrollTo = (value: number) => {
    const next = _.clamp(value, 0, maxOffset);
    setDragOffset((current) => (current === null ? null : next));
    rowVirtualizer.scrollToOffset(next);
  };

  return (
    <div className="px-4 h-full relative overflow-hidden">
      {scrollable && (
        <TooltipProvider>
          <Tooltip delayDuration={0} open={dragOffset !== null}>
            <div
              ref={sliderRef}
              className="absolute top-1 bottom-1 right-2 z-50"
            >
              <Slider
                orientation="vertical"
                inverted
                className="h-full"
                onPointerDown={() => setDragOffset(offset)}
                onPointerUp={() => setDragOffset(null)}
                onLostPointerCapture={() => setDragOffset(null)}
                onPointerCancel={() => setDragOffset(null)}
                onValueChange={([value]) => scrollTo(value)}
                onKeyDown={(event) => {
                  const delta = {
                    ArrowUp: -ITEM_HEIGHT,
                    ArrowDown: ITEM_HEIGHT,
                    PageUp: -viewportHeight,
                    PageDown: viewportHeight,
                  }[event.key];
                  if (delta !== undefined) {
                    event.preventDefault();
                    scrollTo(offset + delta);
                  }
                }}
                value={[offset]}
                max={maxOffset}
                track={false}
                renderThumb={(index) => (
                  <TooltipTrigger asChild key={index}>
                    <SliderThumb
                      aria-label="Scroll through tracks"
                      aria-valuetext={
                        trackIndex === null
                          ? "Playback controls"
                          : `Track ${trackIndex + 1} of ${entries.length}`
                      }
                    />
                  </TooltipTrigger>
                )}
              />
            </div>
            <TooltipContent
              side="left"
              className="h-16 w-16 min-w-16 text-2xl flex items-center justify-center text-center bg-primary text-primary-foreground rounded-full"
            >
              {trackIndex === null
                ? "#"
                : trackInitial(entries[trackIndex].trackSortOrder)}
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      )}
      <div
        className="size-full overflow-y-auto"
        style={{ scrollbarWidth: "none" }}
        ref={parentRef}
      >
        <div
          style={{
            height: totalHeight,
            width: "100%",
            position: "relative",
          }}
        >
          {rowVirtualizer.getVirtualItems().map(({ index, size, start }) => (
            <Row
              key={index}
              index={index}
              height={size}
              start={start}
              data={entries}
              isScrolling={scrollable && dragOffset !== null}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
