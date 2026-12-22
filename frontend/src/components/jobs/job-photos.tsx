"use client";

import { useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { useSnackbar } from "notistack";
import { Camera, ImageOff, Images } from "lucide-react";
import { fetchJobPhotos, fetchMyJobPhotos, uploadJobPhoto } from "@/lib/api/jobs";
import { formatShortDateTime } from "@/lib/format-date";
import { shrinkPhoto } from "@/lib/shrink-photo";
import type { JobPhoto } from "@/types/jobs";

const messageStyle = { fontSize: "13px", color: "#737373", padding: "16px 0" } as const;
const MAX_PER_PICK = 10;

const addButtonStyle = {
  display: "inline-flex",
  alignItems: "center",
  gap: "6px",
  border: "1px solid #E5E5E5",
  borderRadius: "8px",
  backgroundColor: "#fff",
  color: "#404040",
  padding: "9px 14px",
  fontSize: "13px",
  cursor: "pointer",
} as const;

type JobPhotosProps = {
  jobId: string;
  // A technician sees the photos of their own job and can add more; the office only views them.
  forTechnician?: boolean;
  canAdd?: boolean;
};

export function JobPhotos({ jobId, forTechnician = false, canAdd = false }: JobPhotosProps) {
  const queryClient = useQueryClient();
  const { enqueueSnackbar } = useSnackbar();
  const cameraInput = useRef<HTMLInputElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  // Reopening the tab after 5 minutes picks up photos added since.
  const photosQuery = useQuery({
    queryKey: ["job-photos", jobId],
    queryFn: () => (forTechnician ? fetchMyJobPhotos(jobId) : fetchJobPhotos(jobId)),
    staleTime: 5 * 60 * 1000,
  });

  async function sendPicked(event: ChangeEvent<HTMLInputElement>) {
    const input = event.target;
    const picked = Array.from(input.files ?? []);
    input.value = ""; // Lets the same photo be picked again.
    if (picked.length === 0) return;
    if (picked.length > MAX_PER_PICK) {
      enqueueSnackbar(`You can add up to ${MAX_PER_PICK} photos at a time. Sending the first ${MAX_PER_PICK}.`, {
        variant: "info",
      });
    }
    const files = picked.slice(0, MAX_PER_PICK);

    let sent = 0;
    let failure = "";
    setProgress({ done: 0, total: files.length });
    for (const [index, file] of files.entries()) {
      let photo: Blob | null = null;
      try {
        photo = await shrinkPhoto(file);
      } catch {
        failure = `${file.name} could not be opened as a photo.`;
      }
      if (photo) {
        try {
          const takenAt = new Date(file.lastModified || Date.now()).toISOString();
          await uploadJobPhoto(jobId, photo, crypto.randomUUID(), takenAt);
          sent += 1;
        } catch (error) {
          failure = error instanceof Error ? error.message : "The upload failed.";
        }
      }
      setProgress({ done: index + 1, total: files.length });
    }
    setProgress(null);
    await queryClient.invalidateQueries({ queryKey: ["job-photos", jobId] });

    if (sent > 0) {
      enqueueSnackbar(`${sent} photo${sent === 1 ? "" : "s"} sent to the office.`, { variant: "success" });
    }
    const missed = files.length - sent;
    if (missed > 0) {
      enqueueSnackbar(`${missed} photo${missed === 1 ? " was" : "s were"} not sent. ${failure}`, { variant: "error" });
    }
  }

  const addBar =
    forTechnician && canAdd ? (
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px", marginBottom: "16px" }}>
        <button
          type="button"
          onClick={() => cameraInput.current?.click()}
          disabled={progress !== null}
          style={addButtonStyle}
        >
          <Camera size={15} strokeWidth={1.75} />
          Take a photo
        </button>
        <button
          type="button"
          onClick={() => galleryInput.current?.click()}
          disabled={progress !== null}
          style={addButtonStyle}
        >
          <Images size={15} strokeWidth={1.75} />
          Choose from gallery
        </button>
        {progress ? (
          <span style={{ fontSize: "13px", color: "#737373" }}>
            Sending photo {Math.min(progress.done + 1, progress.total)} of {progress.total}…
          </span>
        ) : null}
        {/* On a phone, capture opens the camera; the other input opens the gallery. */}
        <input
          ref={cameraInput}
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          data-testid="photo-camera-input"
          onChange={sendPicked}
        />
        <input
          ref={galleryInput}
          type="file"
          accept="image/*"
          multiple
          hidden
          data-testid="photo-gallery-input"
          onChange={sendPicked}
        />
      </div>
    ) : null;

  return (
    <>
      {addBar}
      <PhotoGrid query={photosQuery} forTechnician={forTechnician} />
    </>
  );
}

function PhotoGrid({
  query,
  forTechnician,
}: {
  query: UseQueryResult<JobPhoto[]>;
  forTechnician: boolean;
}): ReactNode {
  if (query.isLoading) return <p style={messageStyle}>Loading photos…</p>;
  if (query.error) return <p style={{ ...messageStyle, color: "#991B1B" }}>Unable to load photos.</p>;

  const photos = query.data ?? [];
  if (photos.length === 0) {
    return (
      <p style={messageStyle}>
        {forTechnician ? "No photos yet." : "No photos yet. Photos the technician takes in the app appear here."}
      </p>
    );
  }

  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))",
        gap: "12px",
      }}
    >
      {photos.map((photo) => {
        const when = formatShortDateTime(photo.takenAt ?? photo.uploadedAt);
        const caption = (
          <div style={{ padding: "8px 10px" }}>
            <div style={{ fontSize: "12px", color: "#404040", fontWeight: 500 }}>{photo.technicianName}</div>
            <div style={{ fontSize: "12px", color: "#A3A3A3", fontVariantNumeric: "tabular-nums" }}>{when}</div>
          </div>
        );
        const frame = {
          border: "1px solid #E5E5E5",
          borderRadius: "10px",
          overflow: "hidden",
          backgroundColor: "#FAFAFA",
          display: "block",
          textDecoration: "none",
        } as const;

        if (!photo.url || !photo.thumbnailUrl) {
          return (
            <div key={photo.id} style={frame}>
              <div
                style={{
                  aspectRatio: "1 / 1",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "6px",
                  color: "#A3A3A3",
                  fontSize: "12px",
                }}
              >
                <ImageOff size={18} strokeWidth={1.5} />
                Preview not available
              </div>
              {caption}
            </div>
          );
        }

        return (
          <a
            key={photo.id}
            href={photo.url}
            target="_blank"
            rel="noopener noreferrer"
            title="Open full size"
            style={frame}
          >
            {/* Signed links to the API that serve the photo from Google Drive. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={photo.thumbnailUrl}
              alt={`Job photo by ${photo.technicianName}, ${when}`}
              loading="lazy"
              style={{ width: "100%", aspectRatio: "1 / 1", objectFit: "cover", display: "block" }}
            />
            {caption}
          </a>
        );
      })}
    </div>
  );
}
