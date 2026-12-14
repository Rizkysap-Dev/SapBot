export interface NativeInlineVideoPlayerProps {
  uri: string;
  name: string;
  headers: Record<string, string>;
  downloading?: boolean;
  onOpenVideo: () => void;
}

/**
 * Web fallback stub; Web video playback is rendered directly via `<video>` in `MobileVideoAttachmentCard`.
 */
export function NativeInlineVideoPlayer(_props: NativeInlineVideoPlayerProps) {
  return null;
}
