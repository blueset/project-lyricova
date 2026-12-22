import type { Track } from "./AppContext";
import { MoreVertical, GripVertical, Shuffle, Trash } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import type { CSSProperties } from "react";
import React from "react";
import { useQuery } from "@apollo/client/react";
import type {
  DropResult,
  DraggableProvided,
  DraggableStateSnapshot,
  DraggableRubric,
  DroppableProvided,
} from "@hello-pangea/dnd";
import { DragDropContext, Droppable, Draggable } from "@hello-pangea/dnd";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useAppDispatch, useAppSelector } from "../../redux/public/store";
import {
  loadTracks,
  moveTrack,
  playTrack,
  removeTrack,
  toggleShuffle,
  visualPlaylistSelector,
} from "../../redux/public/playlist";
import { cn } from "@lyricova/components/utils";
import { graphql } from "@lyricova/components/gql";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@lyricova/components/components/ui/dropdown-menu";
import { Button } from "@lyricova/components/components/ui/button";
import { shallowEqual } from "react-redux";

const ITEM_HEIGHT = 60;

const MUSIC_FILES_QUERY = graphql(`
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

function CurrentPlaylistItem({
  provided,
  track,
  index,
  style,
  isDragging,
}: {
  provided: DraggableProvided;
  index: number;
  track?: Track;
  style: CSSProperties;
  isDragging: boolean;
}) {
  const dispatch = useAppDispatch();
  const nowPlaying = useAppSelector((s) => s.playlist.nowPlaying);

  const handleRemoveFromPlaylist = () => {
    dispatch(removeTrack(index));
  };
  const isPastTrack = nowPlaying !== null && index < nowPlaying;
  return (
    <div
      ref={provided.innerRef}
      {...provided.draggableProps}
      style={{
        ...provided.draggableProps.style,
        ...style,
      }}
      className={cn(
        "flex items-center justify-between pr-2",
        isPastTrack ? "opacity-40" : "opacity-100",
        nowPlaying === index || isDragging ? "bg-secondary" : "hover:bg-muted",
      )}
    >
      <div
        className={cn("flex items-center gap-2 flex-1 p-2 cursor-pointer")}
        onClick={
          isDragging
            ? undefined
            : () => {
                dispatch(playTrack({ track: index, playNow: true }));
              }
        }
      >
        <div
          className="z-10 text-muted-foreground self-stretch place-content-center p-2 -m-2"
          {...provided.dragHandleProps}
        >
          <GripVertical className="size-4" />
        </div>
        <div className="flex-1 w-0">
          <div className="truncate text-sm font-medium">
            {track?.trackName || "No title"}
          </div>
          <div className="truncate text-sm text-muted-foreground">
            {track?.artistName || "Unknown artist"}
          </div>
        </div>
      </div>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon">
            <MoreVertical />
            <span className="sr-only">More actions</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            variant="destructive"
            onClick={handleRemoveFromPlaylist}
          >
            <Trash />
            Remove from playlist
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

CurrentPlaylistItem.defaultProps = {
  isDragging: false,
  style: {},
};

const Row = React.memo(
  ({
    item,
    draggableId,
    height,
    index,
    start,
  }: {
    item: Track;
    draggableId: string;
    height: number;
    index: number;
    start: number;
  }) => {
    return (
      <Draggable draggableId={draggableId} index={index}>
        {(provided) => (
          <CurrentPlaylistItem
            index={index}
            track={item}
            isDragging={false}
            style={{
              height,
              position: "absolute",
              top: 0,
              left: 0,
              width: "100%",
              translate: `0px ${start}px`,
            }}
            provided={provided}
          />
        )}
      </Draggable>
    );
  },
);
Row.displayName = "Row";

export default function CurrentPlaylist() {
  const dispatch = useAppDispatch();
  const nowPlaying = useAppSelector((s) => s.playlist.nowPlaying);
  const tracks = useAppSelector(visualPlaylistSelector, shallowEqual);
  const libraryTracksQuery = useQuery(MUSIC_FILES_QUERY, {
    skip: tracks.length > 0,
  });
  const libraryTracks =
    libraryTracksQuery.data?.musicFiles.edges.map(({ node }) => node) ?? [];

  function onDragEnd(result: DropResult) {
    if (!result.destination) {
      return;
    }
    if (result.source.index === result.destination.index) {
      return;
    }

    const src = result.source.index,
      dest = result.destination.index;

    dispatch(moveTrack({ from: src, to: dest }));
  }

  const parentRef = useRef<HTMLDivElement>(null);
  const getItemKey = useMemo(() => {
    // Play next can queue the same file more than once. Count occurrences
    // across the whole visual queue, not just the mounted window.
    const occurrences = new Map<number, number>();
    const keys = tracks.map(({ id }) => {
      const occurrence = occurrences.get(id) ?? 0;
      occurrences.set(id, occurrence + 1);
      return `nowPlaying-draggable-${id}-${occurrence}`;
    });
    return (index: number) => keys[index];
  }, [tracks]);
  const rowVirtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement, string>(
    {
      count: tracks.length,
      getItemKey,
      getScrollElement: () => parentRef.current,
      estimateSize: () => ITEM_HEIGHT,
      overscan: 10,
      initialOffset: (nowPlaying ?? 0) * ITEM_HEIGHT,
    },
  );

  const currentTrack = nowPlaying === null ? null : tracks[nowPlaying];
  useEffect(() => {
    if (nowPlaying !== null && currentTrack) {
      rowVirtualizer.scrollToIndex(nowPlaying, { align: "start" });
    }
  }, [nowPlaying, currentTrack, rowVirtualizer]);

  if (tracks.length === 0) {
    const shuffleAll = () => {
      dispatch(loadTracks(libraryTracks));
      dispatch(toggleShuffle());
      dispatch(playTrack({ track: 0, playNow: true }));
    };

    return (
      <div className="min-h-0 flex-1 flex flex-col items-center justify-center gap-2 p-4">
        <Button
          variant="outline"
          className="cursor-pointer"
          disabled={libraryTracksQuery.loading || libraryTracks.length === 0}
          onClick={shuffleAll}
        >
          <Shuffle />
          {libraryTracksQuery.loading ? "Loading library..." : "Shuffle all"}
        </Button>
        {libraryTracksQuery.error && (
          <p className="text-sm text-destructive" role="alert">
            Unable to load the music library.
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-hidden">
      <DragDropContext onDragEnd={onDragEnd}>
        <Droppable
          droppableId="droppable-currentPlaylist"
          mode="virtual"
          isDropDisabled={false}
          isCombineEnabled={false}
          ignoreContainerClipping={false}
          renderClone={(
            provided: DraggableProvided,
            snapshot: DraggableStateSnapshot,
            rubric: DraggableRubric,
          ) => (
            <CurrentPlaylistItem
              index={rubric.source.index}
              track={tracks[rubric.source.index]}
              isDragging={snapshot.isDragging}
              provided={provided}
            />
          )}
        >
          {(droppableProvided: DroppableProvided) => (
            <div
              className="size-full overflow-y-auto"
              {...droppableProvided.droppableProps}
              ref={(r) => {
                droppableProvided.innerRef(r);
                parentRef.current = r;
              }}
            >
              <div
                style={{
                  height: rowVirtualizer.getTotalSize(),
                  width: "100%",
                  position: "relative",
                }}
              >
                {rowVirtualizer
                  .getVirtualItems()
                  .map(({ key, index, size, start }) => (
                    <Row
                      key={key}
                      draggableId={key}
                      index={index}
                      item={tracks[index]}
                      height={size}
                      start={start}
                    />
                  ))}
              </div>
            </div>
          )}
        </Droppable>
      </DragDropContext>
    </div>
  );
}
