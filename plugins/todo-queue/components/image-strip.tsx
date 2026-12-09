// Images pasted into an answer or a note: a row of thumbnails that open full
// size. BB keeps the files with the thread's project; the browser reads them
// back from there, or shows the pasted copy it still holds.
import { useEffect, useState } from "react";
import { experimental_ImageLightbox as ImageLightbox, useSdk } from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import type { AttachedImage } from "../shared/model";

// One object URL per stored image, for as long as the page lives: a card
// that comes and goes must not read the file again.
const previews = new Map<string, string>();
const loading = new Map<string, Promise<string | null>>();

function previewKey(projectId: string, path: string): string {
  return `${projectId}\u0000${path}`;
}

/** Show a just-pasted image from the copy the browser holds. */
export function rememberPreview(projectId: string, path: string, blob: Blob): void {
  const key = previewKey(projectId, path);
  if (previews.has(key)) return;
  try {
    previews.set(key, URL.createObjectURL(blob));
  } catch {
    // Without object URLs the image is read back from BB instead.
  }
}

/** The image's URL in this page, read from BB the first time it is needed. */
function usePreview(projectId: string, image: AttachedImage): string | null {
  const sdk = useSdk();
  const project = image.sourceProjectId ?? projectId;
  const key = previewKey(project, image.path);
  const [url, setUrl] = useState<string | null>(() => previews.get(key) ?? null);
  useEffect(() => {
    const known = previews.get(key);
    if (known !== undefined) {
      setUrl(known);
      return;
    }
    let live = true;
    let pending = loading.get(key);
    if (pending === undefined) {
      pending = sdk.projects.attachments
        .read({ projectId: project, path: image.path })
        .then((file) => {
          const blob = new Blob([file.bytes as BlobPart], {
            type: file.mimeType || image.mimeType || "image/png",
          });
          const made = URL.createObjectURL(blob);
          previews.set(key, made);
          return made;
        })
        .catch(() => null)
        .finally(() => loading.delete(key));
      loading.set(key, pending);
    }
    void pending.then((made) => {
      if (live) setUrl(made);
    });
    return () => {
      live = false;
    };
  }, [sdk, key, project, image.path, image.mimeType]);
  return url;
}

function Thumb({
  projectId,
  image,
  position,
  onOpen,
  onRemove,
}: {
  projectId: string;
  image: AttachedImage;
  position: number;
  onOpen(): void;
  onRemove?: () => void;
}) {
  const url = usePreview(projectId, image);
  const label = image.name || `Image ${position}`;
  return (
    <li className="group relative">
      <button
        type="button"
        onClick={onOpen}
        title={label}
        aria-label={`Open ${label}`}
        className="flex size-16 cursor-zoom-in items-center justify-center overflow-hidden rounded-md border border-border bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        {url === null ? (
          <Icon name="Paperclip" className="size-5 text-muted-foreground" aria-hidden />
        ) : (
          <img src={url} alt={label} className="size-full object-cover" />
        )}
      </button>
      {onRemove === undefined ? null : (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${label}`}
          title="Remove"
          className="absolute -right-1.5 -top-1.5 flex size-5 cursor-pointer items-center justify-center rounded-full border border-border bg-background text-muted-foreground shadow-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <Icon name="X" className="size-3" aria-hidden />
        </button>
      )}
    </li>
  );
}

function Lightbox({
  projectId,
  images,
  at,
  onMove,
  onClose,
}: {
  projectId: string;
  images: readonly AttachedImage[];
  at: number;
  onMove(at: number): void;
  onClose(): void;
}) {
  const image = images[at];
  // Hooks run before the guard: the image can go away while it is open.
  const url = usePreview(projectId, image ?? { path: "", name: "", mimeType: null, sourceProjectId: null });
  if (image === undefined) return null;
  const several = images.length > 1;
  return (
    <ImageLightbox
      isOpen
      title={image.name || `Image ${at + 1}`}
      imageAlt={image.name || `Image ${at + 1}`}
      imageSrc={url}
      hasMultipleImages={several}
      previousDisabled={at === 0}
      nextDisabled={at === images.length - 1}
      navigationStatus={several ? `${at + 1} of ${images.length}` : undefined}
      onPrevious={() => onMove(Math.max(at - 1, 0))}
      onNext={() => onMove(Math.min(at + 1, images.length - 1))}
      onClose={onClose}
    />
  );
}

/**
 * Thumbnails of the images in an answer or note. With `onRemove` each one has
 * a button to take it out again; a click on one opens it full size.
 */
export function ImageStrip({
  projectId,
  images,
  onRemove,
  uploading = 0,
  label = "Images",
}: {
  projectId: string;
  images: readonly AttachedImage[];
  onRemove?: (index: number) => void;
  /** Images still on their way up, shown as placeholders. */
  uploading?: number;
  label?: string;
}) {
  const [open, setOpen] = useState<number | null>(null);
  if (images.length === 0 && uploading === 0) return null;
  return (
    <>
      <ul aria-label={label} className="flex flex-wrap gap-2 pt-1">
        {images.map((image, index) => (
          <Thumb
            key={image.path}
            projectId={projectId}
            image={image}
            position={index + 1}
            onOpen={() => setOpen(index)}
            onRemove={onRemove === undefined ? undefined : () => onRemove(index)}
          />
        ))}
        {Array.from({ length: uploading }, (_, index) => (
          <li
            key={`uploading-${index}`}
            aria-label="Uploading image"
            className="flex size-16 animate-pulse items-center justify-center rounded-md border border-dashed border-border text-muted-foreground"
          >
            <Icon name="Loading" className="size-4 animate-spin" aria-hidden />
          </li>
        ))}
      </ul>
      {open === null ? null : (
        <Lightbox
          projectId={projectId}
          images={images}
          at={open}
          onMove={setOpen}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}
