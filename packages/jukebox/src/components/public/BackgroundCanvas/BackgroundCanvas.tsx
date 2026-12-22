/**
 * Source code in this folder is adapted from Apple Music-like Lyrics by SteveXMH, licensed under GPLv3.
 * @source https://github.com/Steve-xmh/applemusic-like-lyrics
 * @author SteveXMH
 * @license GPLv3
 */

import type { CSSProperties, RefObject } from "react";
import { useEffect, useState } from "react";
import { getColorSync } from "colorthief";
import dynamic from "next/dynamic";
import { usePlayerState } from "../../../hooks/usePlayerState";
import { usePresentationWindow } from "../../../hooks/usePresentationWindow";

const BackgroundRenderNoSSR = dynamic(
  () => import("../compat/amllBackground").then((m) => m.BackgroundRender),
  {
    ssr: false,
  },
);

interface Props {
  coverUrl?: string;
  textureUrl?: string;
  playerRef: RefObject<HTMLAudioElement>;
  hasLyrics?: boolean;
}

const fallbackBackgroundStyle: CSSProperties = {
  background:
    "radial-gradient(circle at 18% 20%, hsla(var(--brand-hue, 250), 60%, 32%, 0.85), transparent 34%), radial-gradient(circle at 82% 28%, hsla(calc(var(--brand-hue, 250) + 75), 58%, 28%, 0.65), transparent 36%), linear-gradient(135deg, hsl(var(--brand-hue, 250), 42%, 13%), hsl(calc(var(--brand-hue, 250) + 35), 38%, 8%))",
};

function getSupportsWebGL2(targetDocument: Document) {
  try {
    const canvas = targetDocument.createElement("canvas");
    const gl = canvas.getContext("webgl2", {
      alpha: true,
      depth: false,
      powerPreference: "low-power",
    });
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    console.log("WebGL2 support:", Boolean(gl));
    return Boolean(gl);
  } catch (e) {
    console.error("Failed to check WebGL2 support", e);
    return false;
  }
}

export function BackgroundCanvas({ coverUrl, textureUrl, playerRef }: Props) {
  const presentationWindow = usePresentationWindow();
  const _playerState = usePlayerState(playerRef);
  const [supportsWebGL2, setSupportsWebGL2] = useState<boolean | null>(null);

  useEffect(() => {
    if (textureUrl || !presentationWindow) return;
    setSupportsWebGL2(getSupportsWebGL2(presentationWindow.document));
  }, [presentationWindow, textureUrl]);

  useEffect(() => {
    if (!presentationWindow) return;
    const { style } = presentationWindow.document.body;
    if (textureUrl || !coverUrl) {
      style.removeProperty("--brand-hue");
      return;
    }

    // Color Thief checks instanceof HTMLImageElement in the opener, not PiP.
    const image = new Image();
    image.crossOrigin = "anonymous";
    const onError = (error: unknown) => {
      console.error("Failed to extract hue", error);
      style.removeProperty("--brand-hue");
    };
    image.onload = () => {
      try {
        const dominant = getColorSync(image);
        if (dominant)
          style.setProperty("--brand-hue", String(dominant.oklch().h));
        else style.removeProperty("--brand-hue");
      } catch (error) {
        onError(error);
      }
    };
    image.onerror = onError;
    image.src = coverUrl;
    return () => {
      image.onload = null;
      image.onerror = null;
      image.removeAttribute("src");
    };
  }, [coverUrl, presentationWindow, textureUrl]);

  if (textureUrl) {
    return (
      <div
        className="fixed inset-0 size-full"
        style={{ backgroundImage: `url("/textures/${textureUrl}")` }}
      />
    );
  } else if (supportsWebGL2) {
    return (
      <div className="fixed inset-0 size-full">
        <BackgroundRenderNoSSR album={coverUrl} staticMode />
      </div>
    );
  } else {
    return (
      <div
        className="fixed inset-0 size-full"
        style={fallbackBackgroundStyle}
      />
    );
  }
}
